// What each row of the Send task to… picker (Ctrl+Shift+M) says and does.
// Pure: nothing here reads a note, runs bob, or writes. Obsidian lists the
// notes, `bob capture-complete` lists the places inside one, and
// `bob task merge` decides where a bullet goes and what filing it changes.
//
// A move keeps the task a task and stays in the plugin. Filing makes it a
// note bullet and goes through bob. Moves are listed first, in the order they
// had before the picker could file, so Enter on a name still does what it did.
const SEND_TASK_GROUP_TITLES = Object.freeze({
  task: "Stays a task",
  note: "Becomes a note",
});
// The order of the notes a task can be filed in, after this note.
const SEND_TASK_KIND_ORDER = Object.freeze([
  "area",
  "project",
  "notebook",
  "prose",
  "record",
]);
// Bob gives a bullet with no section a home in these. The others need one: a
// bare area or project is a move, and bob refuses a bare prose note.
const SEND_TASK_WHOLE_NOTE_KINDS = new Set(["notebook", "record"]);
const SEND_TASK_KIND_LABELS = Object.freeze({
  notebook: "Notebook",
  prose: "Prose",
  record: "Record",
});
// A letter or two can match every record, and each row costs a render.
const SEND_TASK_RECORD_LIMIT = 50;
const SEND_TASK_USUAL_SECTIONS = Object.freeze(["Future Work", "Notes"]);
// Bob reads these without quotes, as Title Case. It lowercases the rest of a
// word, so `#iOS` would become `Ios`, and it splits other text at a space.
const SEND_TASK_PLAIN_SECTION_RE = /^[a-z0-9 -]+$/;

function sendTaskRoute(path) {
  return normalizeVaultRelativePath(path).replace(MARKDOWN_EXTENSION_RE, "");
}

// ---------------------------------------------------------------------------
// The box

// Split the typed text at the first `#` (look for a section) or `+` (look for
// a task). `names` are the notes on offer: a `+` that is part of one of their
// names, as in `c++`, stays in the name. A `#` never is, because Obsidian
// cannot link to such a note.
function readSendTaskBox(text, names = []) {
  const raw = String(text || "");
  const typed = raw.trimStart().toLowerCase();
  const offset = raw.length - raw.trimStart().length;
  const inName = (index) => {
    const start = typed.slice(0, index - offset + 1);
    return start.length > 1 && names.some((name) =>
      String(name || "").toLowerCase().startsWith(start));
  };
  let at = -1;
  for (let index = 0; index < raw.length; index += 1) {
    if (raw[index] === "#" || (raw[index] === "+" && !inName(index))) {
      at = index;
      break;
    }
  }
  if (at === -1) {
    return Object.freeze({ note: raw.trim(), place: null, inside: "" });
  }
  return Object.freeze({
    note: raw.slice(0, at).trim(),
    place: raw[at] === "#" ? "section" : "task",
    inside: raw.slice(at + 1).trim(),
  });
}

// ---------------------------------------------------------------------------
// The notes

function sendTaskNoteKind(noteInfo, frontmatter, inAlbum) {
  if (noteInfo && (noteInfo.kind === "area" || noteInfo.kind === "project")) {
    return noteInfo.kind;
  }
  const kind = parentRuleKindOf(frontmatter);
  // Bob takes any other note in an album's folder for one of its records.
  if (inAlbum) {
    return kind === "record" ? "record" : null;
  }
  return kind === "notebook" || kind === "prose" ? kind : null;
}

// Every note a task can be filed in, this note first. `moves` are today's
// move destinations: an area or project is offered here only when it is one,
// or when it is this note, which a move never offers.
function collectSendTaskNotes(options = {}) {
  const files = Array.isArray(options.files) ? options.files : [];
  const frontmatterOf = options.getFrontmatter || (() => null);
  const infoOf = options.getNoteInfo || ((file) => getChildNoteInfo(frontmatterOf(file)));
  const source = normalizeVaultRelativePath(options.sourcePath);
  const moves = new Map(
    (Array.isArray(options.moves) ? options.moves : []).map((entry) => [
      normalizeVaultRelativePath(entry.file.path),
      entry,
    ]),
  );
  // Bob reads an album only at the vault root, as capture does.
  const albums = new Set();
  for (const file of files) {
    const route = sendTaskRoute(file && file.path);
    if (route && !route.includes("/") && parentRuleKindOf(frontmatterOf(file)) === "album") {
      albums.add(route);
    }
  }

  const notes = [];
  for (const file of files) {
    const path = normalizeVaultRelativePath(file && file.path);
    if (
      !MARKDOWN_EXTENSION_RE.test(path) ||
      path.startsWith("_templates/") ||
      isDoneArchivePath(path) ||
      isConflictsNotePath(path)
    ) {
      continue;
    }
    const thisNote = path === source;
    const route = sendTaskRoute(path);
    const parts = route.split("/");
    const inAlbum = parts.length === 2 && albums.has(parts[0]);
    const move = moves.get(path);
    const noteInfo = move ? move.noteInfo : infoOf(file);
    const kind = sendTaskNoteKind(noteInfo, frontmatterOf(file), inAlbum);
    if (!kind || ((kind === "area" || kind === "project") && !move && !thisNote)) {
      continue;
    }
    notes.push(Object.freeze({
      file,
      path,
      route,
      name: kind === "record" ? route : parts[parts.length - 1],
      kind,
      noteInfo,
      thisNote,
    }));
  }
  const rank = (note) => (note.thisNote ? -1 : SEND_TASK_KIND_ORDER.indexOf(note.kind));
  notes.sort((left, right) =>
    rank(left) - rank(right) ||
    (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return Object.freeze(notes);
}

function sendTaskNoteDetail(note) {
  if (note.thisNote) {
    return "this note";
  }
  return SEND_TASK_KIND_LABELS[note.kind] || (note.noteInfo && note.noteInfo.label) || "";
}

// 0 for a note whose name is the text, 1 for one that starts with it, 2 for
// any other match, null for none. A record matches on `album/record` alone.
function sendTaskNoteMatch(note, query) {
  const names = [note.name.toLowerCase(), note.route.toLowerCase()];
  if (names.includes(query)) {
    return 0;
  }
  if (names.some((name) => name.startsWith(query))) {
    return 1;
  }
  const matches = note.kind === "record"
    ? names[1].includes(query)
    : childNoteMatchesQuery(note.file, note.noteInfo, query) ||
      sendTaskNoteDetail(note).toLowerCase().includes(query);
  return matches ? 2 : null;
}

function sendTaskNoteRow(note) {
  const whole = SEND_TASK_WHOLE_NOTE_KINDS.has(note.kind);
  return Object.freeze({
    id: `note:${note.path}`,
    group: "note",
    // What Enter does: file it here, or look inside for a section first.
    action: whole ? "file" : "open",
    path: note.path,
    name: note.name,
    detail: sendTaskNoteDetail(note),
    outcome: whole ? "note" : "pick a section",
    note,
  });
}

// The first screen. `moves` keep their order and their matching, both owned by
// the move picker, and each row carries the entry a move commits.
function buildSendTaskNoteRows(options = {}) {
  const query = String(options.query || "").trim().toLowerCase();
  const moveRows = (Array.isArray(options.moves) ? options.moves : [])
    .filter((entry) => !query || childNoteMatchesQuery(entry.file, entry.noteInfo, query))
    .map((entry) => Object.freeze({
      id: `move:${entry.file.path}`,
      group: "task",
      action: "move",
      path: entry.file.path,
      name: entry.file.basename,
      detail: (entry.noteInfo && entry.noteInfo.label) || "",
      outcome: "move",
      entry,
    }));

  const matched = (Array.isArray(options.notes) ? options.notes : [])
    .filter((note) => query || note.kind !== "record" || note.thisNote)
    .map((note, index) => ({ note, index, match: query ? sendTaskNoteMatch(note, query) : 0 }))
    .filter(({ match }) => match !== null)
    // The kinds keep their order. Inside one, the closest name comes first.
    .sort((left, right) => {
      const tier = ({ note }) =>
        note.thisNote ? -1 : SEND_TASK_KIND_ORDER.indexOf(note.kind);
      return tier(left) - tier(right) || left.match - right.match || left.index - right.index;
    });
  let records = 0;
  const shown = matched.filter(({ note }) => {
    if (note.kind !== "record" || note.thisNote) {
      return true;
    }
    records += 1;
    return records <= SEND_TASK_RECORD_LIMIT;
  });
  const noteRows = shown.map(({ note }) => sendTaskNoteRow(note));

  const groups = [["task", moveRows], ["note", noteRows]]
    .filter(([, rows]) => rows.length > 0)
    .map(([id, rows]) => Object.freeze({
      id,
      title: SEND_TASK_GROUP_TITLES[id],
      rows: Object.freeze(rows),
    }));
  return Object.freeze({
    groups: Object.freeze(groups),
    rows: Object.freeze([...moveRows, ...noteRows]),
    moreRecords: matched.length - shown.length,
  });
}

// The note that `#`, `+`, or Tab looks inside. `row` is the highlighted row.
// An empty box means this note for `#` and `+`; Tab has nothing typed to go
// by, so it always takes the highlight. A full name beats the highlight,
// unless the arrow keys put it there and Tab was pressed.
function resolveSendTaskNote(options = {}) {
  const notes = Array.isArray(options.notes) ? options.notes : [];
  const text = String(options.text || "").trim();
  const row = options.row || null;
  const tab = options.key === "Tab";
  const found = (note) => Object.freeze({ ok: true, note, message: "" });
  const refused = (code, message) =>
    Object.freeze({ ok: false, note: null, code, message });

  if (!text && !tab) {
    const here = notes.find((note) => note.thisNote);
    return here
      ? found(here)
      : refused(
          "this_note_unsupported",
          "This note can't take a filed task. Name an area, project, notebook, prose note, or record.",
        );
  }
  if (text && !(tab && options.moved === true)) {
    const query = text.toLowerCase();
    const exact =
      notes.find((note) => note.route === text || note.name === text) ||
      notes.find((note) => note.route.toLowerCase() === query) ||
      notes.find((note) => note.name.toLowerCase() === query);
    if (exact) {
      return found(exact);
    }
  }
  const picked = row && notes.find((note) => note.path === row.path);
  return picked
    ? found(picked)
    : refused("no_note", text ? `No note matches “${text}”` : "No note is highlighted");
}

// ---------------------------------------------------------------------------
// The sections of one note

// Two spellings of one heading, or a heading and its slug, share a key.
function sendTaskSectionKey(text) {
  return String(text || "").trim().toLowerCase().replace(/[\s-]+/g, "-");
}

function sendTaskQuotedSelector(text) {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// How to ask bob for the typed text. Quotes mean this exact heading, as they
// do in capture, and an open quote is closed for the user. `selector` is what
// goes after `#` in the draft.
function readSendTaskSection(text) {
  const raw = String(text || "").trim();
  const quoted = raw.startsWith('"');
  const title = (quoted ? raw.slice(1).replace(/"$/, "") : raw).trim();
  const plain = !quoted && SEND_TASK_PLAIN_SECTION_RE.test(title);
  const slug = SEND_TASK_PLAIN_SECTION_RE.test(title.toLowerCase())
    ? title.toLowerCase().replace(/\s+/g, "-")
    : null;
  const exactSelector = title ? sendTaskQuotedSelector(title) : "";
  return Object.freeze({
    title,
    quoted,
    selector: plain ? slug : exactSelector,
    exactSelector,
    // Bob looks for a near miss only without quotes. Text that needed them
    // for its capitals can still be checked this way.
    checkSelector: quoted ? null : slug,
  });
}

function sendTaskReplyRows(reply) {
  return reply && reply.ok !== false && Array.isArray(reply.candidates)
    ? reply.candidates.filter((row) => row && typeof row.title === "string")
    : [];
}

function sendTaskReplyWarning(reply) {
  const warnings = reply && Array.isArray(reply.warnings) ? reply.warnings : [];
  return typeof warnings[0] === "string" ? warnings[0] : "";
}

// The heading bob thinks was meant, from its own "did you mean" wording.
function sendTaskNearTitle(reply) {
  const create = sendTaskReplyRows(reply).find((row) => row.creates === true);
  const detail = /^did you mean (.+)\?$/i.exec((create && create.detail) || "");
  const warning = /did you mean `([^`]+)`/i.exec(sendTaskReplyWarning(reply));
  const title = detail ? detail[1] : warning ? warning[1] : "";
  return title.replace(/^#+\s*/, "").replace(/^"(.*)"$/, "$1");
}

// What bob's replies say about the typed text. `replies` maps a selector to
// its `capture-complete` response; "" holds every section of the note.
function readSendTaskReplies(section, replies) {
  const main = replies.get(section.selector);
  const exact = section.exactSelector ? replies.get(section.exactSelector) : undefined;
  const check = section.checkSelector ? replies.get(section.checkSelector) : undefined;
  const key = sendTaskSectionKey(section.title);
  const existing = sendTaskReplyRows(main).filter((row) => row.creates !== true);
  const names = (row, wanted) =>
    sendTaskSectionKey(row.title) === wanted || sendTaskSectionKey(row.replacement) === wanted;
  const hit = existing.some((row) => names(row, key));
  const create = [main, exact]
    .flatMap(sendTaskReplyRows)
    .find((row) => row.creates === true) || null;
  const near = sendTaskNearTitle(main) || sendTaskNearTitle(check);
  const warning = sendTaskReplyWarning(main);
  // Any other warning is a refusal: a heading bob owns, or two that match.
  const refusal = !hit && warning && !near ? warning : "";
  const nearKey = sendTaskSectionKey(near);
  const nearRows = near ? existing.filter((row) => names(row, nearKey)) : [];
  return { main, exact, check, existing, hit, create, near, nearKey, refusal, nearRows, names };
}

// The next selector to ask bob about, or null when the rows are complete. Ask
// one at a time: each reply decides whether another is needed.
function nextSendTaskSectionRequest(section, replies) {
  if (!replies.has(section.selector)) {
    return section.selector;
  }
  if (!section.title) {
    return null;
  }
  const seen = readSendTaskReplies(section, replies);
  if ((seen.main && seen.main.ok === false) || seen.hit || seen.refusal) {
    return null;
  }
  if (!seen.create && !replies.has(section.exactSelector)) {
    return section.exactSelector;
  }
  // Quoted text with no match may still be one letter off a real heading.
  if (seen.existing.length === 0 && section.checkSelector && !replies.has(section.checkSelector)) {
    return section.checkSelector;
  }
  return seen.near && seen.nearRows.length === 0 && !replies.has("") ? "" : null;
}

function sendTaskSectionRow(row) {
  const creates = row.creates === true;
  const refused = typeof row.refused === "string" ? row.refused : "";
  return Object.freeze({
    id: `${creates ? "new" : "section"}:${row.title}${row.line ? `:${row.line}` : ""}`,
    action: "file",
    title: row.title,
    creates,
    // The merge takes the heading in quotes, so bob keeps this spelling.
    section: `"${row.title}"`,
    // A prose note has sections at any level, and bob adds new ones as H2s.
    level: Number.isInteger(row.level) ? row.level : 2,
    detail: creates ? "" : row.detail || "",
    outcome: refused ? "can't file here" : creates ? "new section" : "file here",
    consequence: row.consequence || "",
    disabled: Boolean(refused),
    reason: refused,
  });
}

// The rows for the typed section. Real headings come first and the new one
// last, so a typo lands on the heading it missed. `ready` is false while a
// request is still owed: the rows so far can be shown, but Enter should wait,
// because the next reply may put a real heading above a new one.
function buildSendTaskSectionRows(section, replies) {
  const done = (rows, message = "") => Object.freeze({
    rows: Object.freeze(rows),
    message: message.replace(/`/g, ""),
    ready: nextSendTaskSectionRequest(section, replies) === null,
  });
  const main = replies.get(section.selector);
  if (!main) {
    return done([]);
  }
  if (main.ok === false) {
    return done([], String(main.message || "Bob couldn't list the sections"));
  }
  if (!section.title) {
    const rows = sendTaskReplyRows(main).map(sendTaskSectionRow);
    return done(rows.length > 0
      ? rows
      : SEND_TASK_USUAL_SECTIONS.map((title) => sendTaskSectionRow({ title, creates: true })));
  }
  const seen = readSendTaskReplies(section, replies);
  let existing = seen.existing;
  if (seen.near && !seen.hit && seen.nearRows.length === 0) {
    const all = sendTaskReplyRows(replies.get(""));
    const meant = all.filter((row) => seen.names(row, seen.nearKey));
    // If bob's wording ever changes, showing every heading is still safe.
    const missed = meant.length > 0 ? meant : all;
    existing = [...missed, ...existing.filter((row) => !missed.some(
      (other) => other.title === row.title))];
  }
  // Until the missed heading is listed, the new one would be on top.
  const typo = Boolean(seen.near) && existing.length === 0;
  const create = seen.create && !seen.hit && !seen.refusal && !typo ? [seen.create] : [];
  const rows = [...existing, ...create].map(sendTaskSectionRow);
  // Say so when bob offers nothing, rather than show an empty list.
  const silent = rows.length === 0 && !seen.refusal &&
    nextSendTaskSectionRequest(section, replies) === null;
  return done(rows, silent ? `Bob can't file under “${section.title}” here` : seen.refusal);
}

// ---------------------------------------------------------------------------
// Asking twice

// Why Enter should ask once more, from the `bob task merge` dry run and the
// agents that stop with the tasks it cancels (`agentStopsForTasks`). Empty for
// a single, ordinary task. A link that leaves Today and a checkbox that turns
// plain are normal, and bob marks them as information, not warnings. It does so
// for a waiting task that now waits on the target too, but that one is a change
// to a task that nobody picked.
function sendTaskConfirmReasons(report, agentStops = []) {
  const merges = report && Array.isArray(report.merges) ? report.merges : [];
  const filed = merges.filter((merge) =>
    merge && (merge.outcome === "merged" || merge.outcome === "linked"));
  const cancelled = filed.filter((merge) => merge.outcome === "merged");
  const reasons = [];
  const add = (kind, text) => {
    if (text && !reasons.some((reason) => reason.text === text)) {
      reasons.push(Object.freeze({ kind, text }));
    }
  };
  if (filed.length > 1) {
    add("several", `files ${formatCountLabel(filed.length, "task")}`);
  }
  const stops = cancelled.length > 0 ? formatAgentStops(agentStops) : "";
  add("agent", stops && `stops ${stops}`);
  for (const merge of cancelled) {
    if (merge.source && merge.source.block_id === "prj") {
      const title = String(merge.source.title || "")
        .replace(PROJECT_LIFECYCLE_TAG_GLOBAL_RE, "$1").trim();
      add("project", `cancels the project “${title || sendTaskRoute(merge.source.path)}”`);
    }
  }
  for (const merge of filed) {
    for (const note of Array.isArray(merge.consequences) ? merge.consequences : []) {
      if (note && (note.tone === "warning" || note.kind === "dependent")) {
        add(note.kind === "dependent" ? "waiting" : "warning", String(note.text || ""));
      }
    }
  }
  for (const warning of report && Array.isArray(report.warnings) ? report.warnings : []) {
    add("warning", String((warning && warning.message) || ""));
  }
  return Object.freeze(reasons);
}

// The prompt that replaces the Enter hint, or "" when Enter files at once.
function formatSendTaskConfirm(reasons, verb = "file") {
  const list = (Array.isArray(reasons) ? reasons : []).map((reason) => reason.text);
  return list.length > 0 ? `Enter again to ${verb}: ${list.join(" · ")}` : "";
}
