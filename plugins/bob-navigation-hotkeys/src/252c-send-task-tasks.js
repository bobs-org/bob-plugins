// Send task to… (252) inside a note's tasks: `+` lists them, and `#` on one
// lists its drawers. Pure, like 252. `bob capture-complete` lists the rows,
// and `bob task merge` decides what merging into one does.
//
// A merge into a task links both tasks, so both need a block ID. A task
// without one is still listed, and Enter asks for the ID first.

// What the picker looks through, inside a note or a task.
const SEND_TASK_PLACE_WORDS = Object.freeze({
  section: Object.freeze({ one: "section", many: "sections", placeholder: "Filter or name a section" }),
  task: Object.freeze({ one: "task", many: "tasks", placeholder: "Filter tasks, or type # for a drawer" }),
  note: Object.freeze({ one: "note", many: "notes", placeholder: "Filter the notes of this notebook" }),
  drawer: Object.freeze({ one: "drawer", many: "drawers", placeholder: "Filter or name a drawer" }),
  id: Object.freeze({ one: "block ID", many: "block IDs", placeholder: "Letters, numbers, and hyphens" }),
});

// A notebook holds notes, not tasks. A filed task goes beneath one of them.
function sendTaskPlaceWords(place) {
  const kind = place.kind === "task" && place.note.kind === "notebook" ? "note" : place.kind;
  return SEND_TASK_PLACE_WORDS[kind];
}

// Why `+` finds nothing in a note, or "".
function sendTaskNoTasksReason(note) {
  return note.kind === "prose" || note.kind === "record"
    ? `${note.name} holds no tasks. Type # for a section.`
    : "";
}

// `upg#ideas` is the task `upg` and its drawer `ideas`. `drawer` is null
// without a `#`.
function readSendTaskTaskBox(text) {
  const raw = String(text || "");
  const at = raw.indexOf("#");
  return at === -1
    ? Object.freeze({ task: raw.trim(), drawer: null })
    : Object.freeze({ task: raw.slice(0, at).trim(), drawer: raw.slice(at + 1).trim() });
}

// The rows of one place. `message` takes their spot when there are none.
function sendTaskScreen(rows, message = "", ready = true) {
  return Object.freeze({
    rows: Object.freeze(rows),
    message: rows.length > 0 ? "" : sendTaskPlainMessage(message),
    ready,
  });
}

function sendTaskTaskRow(candidate) {
  const isNote = candidate.item_kind === "note";
  const blockId = candidate.block_id || "";
  const refused = candidate.disabled_reason || "";
  const [line, digest] = String(candidate.ref || "").split(":");
  const section = candidate.section && candidate.section !== "Tasks" ? candidate.section : "";
  return Object.freeze({
    id: `task:${candidate.ref}`,
    action: "file",
    // Bob's own reading of the task's agents, best first.
    agentIds: Array.isArray(candidate.agent_ids) ? candidate.agent_ids.filter((id) => typeof id === "string") : [],
    title: sendTaskPlainText(String(candidate.text || "")
      .replace(PROJECT_LIFECYCLE_TAG_GLOBAL_RE, "$1").trim()),
    icon: isNote ? "minus" : "square",
    isNote,
    blockId,
    // Where the line is, and how it started, so a changed note can be told.
    line: Number(line) - 1,
    digest: digest || "",
    detail: [blockId ? `^${blockId}` : "no block ID yet", section].filter(Boolean).join(" · "),
    outcome: refused ? "can't file here" : isNote ? "file here" : "merge",
    disabled: Boolean(refused),
    reason: refused,
  });
}

// How a row matches the typed text, or null: `{ exact, strong, rank, agent }`.
// The block ID that was typed comes first, then a strong agent-ID match, then
// a start (1) and any other match (2). A weaker agent ID joins the starts.
function sendTaskTaskMatch(row, query) {
  const [id, title] = [row.blockId.toLowerCase(), row.title.toLowerCase()];
  if (id && id === query) {
    return { exact: true, strong: 0, rank: 0, agent: null };
  }
  const text = `${title} ${row.detail.toLowerCase()}`;
  const match = matchTaskAgentQuery(row.agentIds, query, (typed) => {
    if (id.startsWith(typed) || title.startsWith(typed)) return 1;
    return typed.split(/\s+/).every((word) => text.includes(word)) ? 2 : null;
  }, () => 1);
  return match ? { exact: false, ...match } : null;
}

function compareSendTaskMatches(left, right) {
  return Number(right.exact) - Number(left.exact) || compareTaskAgentMatches(left, right);
}

// The tasks of `place.note` for the typed text, in bob's order. `reply` is
// bob's list of all of them. `sources` are the tasks being sent, as `{ line,
// blockId }`, when they are in this note: a task can't go into itself.
function buildSendTaskTaskRows(options = {}) {
  const { note, reply } = options;
  const sources = Array.isArray(options.sources) ? options.sources : [];
  const query = String(options.query || "").trim().toLowerCase();
  const words = sendTaskPlaceWords({ kind: "task", note });
  if (!reply || reply.ok === false) {
    return sendTaskScreen([], reply && reply.message, Boolean(reply));
  }
  const all = (Array.isArray(reply.candidates) ? reply.candidates : [])
    .filter((row) => row && typeof row.text === "string")
    .map(sendTaskTaskRow)
    .filter((row) => !sources.some((source) =>
      source.blockId || row.blockId ? source.blockId === row.blockId : source.line === row.line));
  const rows = all
    .map((row) => ({ row, match: query ? sendTaskTaskMatch(row, query) : null }))
    .filter(({ match }) => !query || match !== null)
    .sort((left, right) => (query ? compareSendTaskMatches(left.match, right.match) : 0))
    .map(({ row, match }) => (match && match.agent ? Object.freeze({ ...row, agent: match.agent }) : row));
  return sendTaskScreen(rows, all.length > 0
    ? `No ${words.one} matches “${String(options.query).trim()}”`
    : words.one === "note" ? `${note.name} has no notes to file under`
      : `${note.name} has no other open tasks`);
}

// Why `#` can't list the drawers of a task row, or "".
function sendTaskNoDrawersReason(row, text) {
  if (!row) {
    return text ? `No task matches “${text}”` : "No task is highlighted";
  }
  if (row.isNote) {
    return "Only a task has drawers";
  }
  return row.blockId
    ? ""
    : `“${row.title}” has no block ID yet, so bob can't list its drawers. Enter merges into the task.`;
}

// The drawers of a task for the typed text. Bob's one answer is complete: the
// task's own drawers, names that other tasks use, and a new one. A new name
// close to a drawer of the task is refused unless it is quoted, and `bob task
// merge` takes that exact name.
function buildSendTaskDrawerRows(text, reply) {
  if (!reply || reply.ok === false) {
    return sendTaskScreen([], reply && reply.message, Boolean(reply));
  }
  const { quoted } = readSendTaskSection(text);
  const rows = sendTaskReplyRows(reply).map((row) => {
    const refused = row.refused && !quoted ? row.refused : "";
    return Object.freeze({
      id: `drawer:${row.title}`,
      action: "file",
      title: row.title,
      icon: "archive",
      creates: row.creates === true,
      detail: row.detail || "",
      outcome: refused ? "can't file here" : row.creates === true ? "new drawer" : "file here",
      disabled: Boolean(refused),
      reason: sendTaskPlainMessage(refused),
    });
  });
  return sendTaskScreen(rows,
    sendTaskReplyWarning(reply) || "No drawers yet. Type a name for a new one.");
}

// ---------------------------------------------------------------------------
// Block IDs

// The strip of a row that can't be tried out yet. `sources` counts the tasks
// being sent without an ID, and `into` says that the row has none either.
function formatSendTaskIdNote(sources, into, canDemote = false) {
  const count = sources + (into ? 1 : 0);
  if (count === 0) return "";
  const which = count > 1 ? `${count} tasks here have` : into ? "This one has" : "The task you send has";
  const keys = canDemote ? "Enter or ⌥↵" : "Enter";
  return `${which} no block ID yet. ${keys} suggests ${count > 1 ? "them" : "one"}, and then bob checks.`;
}

// The one row of the ID step: what Enter would add, or what is wrong with it.
function buildSendTaskIdRows(text, request, reservedIds) {
  const check = validateBlockIdCandidate(text, request.content, { reservedIds, path: request.path });
  return sendTaskScreen([Object.freeze({
    id: "id",
    action: "name",
    title: check.id ? `^${check.id}` : "No ID",
    icon: check.valid ? "hash" : "alert-triangle",
    blockId: check.id,
    detail: `“${request.title}”, line ${request.line + 1} of ${sendTaskRoute(request.path)}`,
    outcome: check.valid ? "add this ID" : "can't use this",
    reason: check.valid ? "" : check.message,
  })]);
}

// A note's text without the IDs that this picker added to it. `written` holds
// `{ path, line, from, text }`. A line that is no longer the picker's stays.
function withoutSendTaskIds(text, path, written) {
  const lines = String(text || "").split("\n");
  for (const row of written) {
    if (row.path !== path || lines[row.line] === undefined) continue;
    const end = lines[row.line].endsWith("\r") ? "\r" : "";
    if (lines[row.line] === row.text + end) lines[row.line] = row.from + end;
  }
  return lines.join("\n");
}
