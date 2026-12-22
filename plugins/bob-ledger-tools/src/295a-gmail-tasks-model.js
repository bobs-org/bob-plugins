// --- Gmail task indicator: pure model --------------------------------------
// Owned by bob-cli `docs/mail-link-marks.md`, "Gmail task indicator". Turns
// the published freshness memo plus each row's mail wires into one immutable
// snapshot. The counts, tooltips and click targets all come from it, so the
// pill can never count one thing and open another. No vault, no DOM.

const GMAIL_TASKS_OPEN_STATUSES = Object.freeze([" ", "*", "/", "?"]);
const GMAIL_TASKS_TOOLTIP_ROWS = 3;
const GMAIL_TASKS_UNAVAILABLE = "Email task count unavailable";

// Open `#task` rows outside `_conflicts`/`_templates` and without `#hide`,
// under the same path and tag rules as the lanes (`planLaneVisible`).
function gmailTasksRowEligible(row) {
  if (!row || typeof row !== "object" || !row.path) return false;
  const path = String(row.path).toLowerCase();
  if (path.includes("_conflicts") || path.includes("_templates")) return false;
  const tags = Array.isArray(row.tags) ? row.tags : [];
  if (tags.some((tag) => String(tag).toLowerCase().includes("#hide"))) return false;
  return GMAIL_TASKS_OPEN_STATUSES.includes(freshnessManagedTaskStatus(row.rawLine));
}

// Which list one wired row belongs to: `{ kind: "news"|"due", wire, reply }`
// or null. `state` is the row's freshness state.
function gmailTasksClassify(rawLine, state, wires, today) {
  if (!Array.isArray(wires) || !wires.length) return null;
  const reply = gmailTaskReplyWire(rawLine, wires, today);
  if (state === "new" || reply) {
    return { kind: "news", wire: reply || wires[0], reply: state !== "new" };
  }
  if (state === "resurfaced" || state === "rotten") {
    return { kind: "due", wire: wires[0], reply: false };
  }
  return null;
}

// When the turn began; Infinity when that is missing or unreadable.
function gmailTasksTurnTime(facts) {
  const time = Date.parse(String(facts && facts.turnSince || "").trim().replace(" ", "T"));
  return Number.isFinite(time) ? time : Infinity;
}

// `a - b` is NaN for two Infinities; both unknown means a tie.
function gmailTasksCompareNumbers(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

// Why this row is listed, for one tooltip line: `↩ Ada · 9d`,
// `New · Ada`, `Follow-up due · Ada`, `Returned today · Ada`, `Stale 2d · Ada`.
function gmailTasksPhrase(row, evaluated, classified, today, now) {
  const { wire, kind, reply } = classified;
  const who = blockMarkAwaitingWho(wire.facts.who);
  if (kind === "news" && reply) {
    return mailReplyBadgeText(who, mailLinkMarkAge(wire.facts.turnSince, now));
  }
  let why = "New";
  if (kind === "due" && evaluated.state === "resurfaced") {
    const days = evaluated.dueOn ? freshDateDiffDays(evaluated.dueOn, today) : 0;
    if (evaluated.returnedBy === "scheduled" && blockMarkAwaitingTagSource(row.rawLine)) {
      why = "Follow-up due";
    } else {
      why = days > 0 ? `Returned ${days}d ago` : "Returned today";
    }
  } else if (kind === "due") {
    why = evaluated.daysOverdue > 0 ? `Stale ${evaluated.daysOverdue}d` : "Stale";
  }
  return who ? `${why} · ${who}` : why;
}

function gmailTasksNoteName(path) {
  const text = String(path || "");
  return text.slice(text.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

function gmailTasksLabel(kind, count) {
  const noun = count === 1 ? "email task" : "email tasks";
  return kind === "news" ? `${count} new or replied ${noun}` : `${count} ${noun} due again`;
}

function gmailTasksTooltip(kind, items) {
  if (!items.length) return "";
  const lines = [gmailTasksLabel(kind, items.length)];
  for (const item of items.slice(0, GMAIL_TASKS_TOOLTIP_ROWS)) {
    lines.push(`${item.phrase} — ${gmailTasksNoteName(item.path)}`);
  }
  if (items.length > GMAIL_TASKS_TOOLTIP_ROWS) {
    lines.push(`+${items.length - GMAIL_TASKS_TOOLTIP_ROWS} more`);
  }
  return lines.join("\n");
}

// `input` is `{ rows, evaluated, rank, wiresOf(row), today, now }`, with
// `evaluated` and `rows` sharing indexes as they do in the memo.
function gmailTasksSnapshot(input) {
  const { rows, evaluated, rank, wiresOf, today, now } = input;
  const found = [];
  rows.forEach((row, index) => {
    if (!gmailTasksRowEligible(row)) return;
    const state = evaluated[index] && typeof evaluated[index] === "object" ? evaluated[index] : {};
    const classified = gmailTasksClassify(row.rawLine, state.state, wiresOf(row), today);
    if (!classified) return;
    const order = rank instanceof Map ? rank.get(freshnessRowKey(row)) : undefined;
    found.push({
      row,
      turn: gmailTasksTurnTime(classified.wire.facts),
      rank: Number.isFinite(order) ? order : Infinity,
      item: {
        kind: classified.kind,
        path: row.path,
        line: Number.isInteger(row.lineNumber) ? row.lineNumber : row.line - 1,
        rawLine: String(row.rawLine),
        blockId: todayMarkTrailingBlockId(row.rawLine),
        phrase: gmailTasksPhrase(row, state, classified, today, now),
        state: state.state || null,
        row,
      },
    });
  });
  const news = found.filter(({ item }) => item.kind === "news").sort((a, b) =>
    gmailTasksCompareNumbers(a.turn, b.turn) ||
    freshnessCompareCreated(a.row.created, b.row.created, false) ||
    freshnessComparePathLine(a.row, b.row));
  const due = found.filter(({ item }) => item.kind === "due").sort((a, b) =>
    gmailTasksCompareNumbers(a.rank, b.rank) || freshnessComparePathLine(a.row, b.row));
  // An item keeps its identity while its note is edited around it: by block
  // ID, else by its exact text and which copy of that text it is.
  const copies = new Map();
  const freeze = (entries) => Object.freeze(entries.map(({ item }) => {
    const base = item.blockId ? `${item.path}#${item.blockId}` : `${item.path}\0${item.rawLine}`;
    const copy = copies.get(base) || 0;
    copies.set(base, copy + 1);
    return Object.freeze({ ...item, key: copy ? `${base}\0${copy}` : base });
  }));
  const lists = { news: freeze(news), due: freeze(due) };
  const segment = (kind) => Object.freeze({
    count: lists[kind].length,
    label: gmailTasksLabel(kind, lists[kind].length),
    tooltip: gmailTasksTooltip(kind, lists[kind]),
  });
  return Object.freeze({
    ...lists,
    segments: Object.freeze({ news: segment("news"), due: segment("due") }),
  });
}

// What the status bar paints: `{ visible, news, due, paintKey }`. A failed
// recount shows a muted dash only once a count has been shown to work.
function gmailTasksView({ snapshot, failed, succeeded, enabled }) {
  const hidden = { visible: false, paintKey: "hidden", news: null, due: null };
  if (enabled === false) return hidden;
  if (failed) {
    if (!succeeded) return hidden;
    const news = { text: "–", label: GMAIL_TASKS_UNAVAILABLE, tooltip: GMAIL_TASKS_UNAVAILABLE, muted: true };
    return { visible: true, paintKey: "unavailable", news, due: null };
  }
  if (!snapshot) return hidden;
  const segment = ({ count, label, tooltip }) =>
    count ? { text: String(count), label, tooltip, muted: false } : null;
  const news = segment(snapshot.segments.news);
  const due = segment(snapshot.segments.due);
  if (!news && !due) return hidden;
  return { visible: true, paintKey: JSON.stringify([news, due]), news, due };
}

// The item after `lastKey`, wrapping; the first when that one has left.
function gmailTasksNextItem(items, lastKey) {
  if (!items.length) return null;
  const at = lastKey ? items.findIndex((item) => item.key === lastKey) : -1;
  return items[(at + 1) % items.length];
}

// The `#task` rows of a note as `{ indexes, fenced }`, leaving out fenced
// and frontmatter lines.
function gmailTasksNoteRows(lines) {
  const start = (taskFenceFrontmatterEnd(lines) ?? -1) + 1;
  const { fenced } = taskMarkdownIndex(lines, "#task", start);
  const indexes = [];
  for (let index = start; index < lines.length; index += 1) {
    if (!fenced.has(index) && freshnessManagedTaskStatus(lines[index]) !== null) indexes.push(index);
  }
  return { indexes, fenced };
}

// Where `item` is among the note's live rows, or -1 when it is gone or
// could be more than one line.
function gmailTasksLocate(lines, indexes, item) {
  const hits = indexes.filter((index) =>
    item.blockId
      ? todayMarkTrailingBlockId(lines[index]) === item.blockId
      : lines[index].trimEnd() === item.rawLine.trimEnd());
  if (hits.length === 1) return hits[0];
  return hits.includes(item.line) ? item.line : -1;
}

// The kind (`news`, `due` or null) of `item`'s row as its note reads now.
function gmailTasksLiveKind(liveLine, item, wires, today, config) {
  const row = { ...item.row, rawLine: liveLine };
  if (/(?:^|\s)#hide/i.test(liveLine)) row.tags = ["#hide"];
  if (!gmailTasksRowEligible(row)) return null;
  let state = item.state;
  if (liveLine.trimEnd() !== item.rawLine.trimEnd()) {
    row.statusSymbol = freshnessManagedTaskStatus(liveLine);
    row.isTodo = row.statusSymbol === " ";
    row.scheduled = freshnessInlineFields(liveLine, "scheduled")
      .map((field) => parseFreshDateStrict(field.value.trim()))
      .find((date) => date !== null) || null;
    if (row.scheduled && row.scheduled > today) row.laneVisible = false;
    state = freshnessEvaluate(row, today, config).state;
  }
  const classified = gmailTasksClassify(liveLine, state, wires, today);
  return classified ? classified.kind : null;
}

// Every open `#task` row of a note with its direct link-only child bullets,
// for the child-wire index.
function gmailTasksChildRows(contents) {
  const lines = String(contents || "").split(/\r?\n/);
  const { indexes, fenced } = gmailTasksNoteRows(lines);
  const rows = [];
  for (const line of indexes) {
    const text = lines[line];
    if (!GMAIL_TASKS_OPEN_STATUSES.includes(freshnessManagedTaskStatus(text))) continue;
    rows.push(Object.freeze({
      line,
      text: text.trimEnd(),
      blockId: todayMarkTrailingBlockId(text),
      children: Object.freeze(gmailTaskLinkChildren(lines, line, fenced)),
    }));
  }
  return rows;
}

// The indexed children of a Tasks row. The two caches can be a moment
// apart, so an exact line wins, then the block ID, then the nearest row
// with the same text, then the same position.
function gmailTasksChildrenOf(row, indexed) {
  if (!Array.isArray(indexed) || !indexed.length) return [];
  const line = Number.isInteger(row.lineNumber) ? row.lineNumber : row.line - 1;
  const text = String(row.rawLine || "").trimEnd();
  const blockId = todayMarkTrailingBlockId(text);
  const nearest = (entries) => entries.reduce((best, entry) =>
    !best || Math.abs(entry.line - line) < Math.abs(best.line - line) ? entry : best, null);
  const here = indexed.find((entry) => entry.line === line);
  const match = (here && here.text === text && here) ||
    (blockId && nearest(indexed.filter((entry) => entry.blockId === blockId))) ||
    nearest(indexed.filter((entry) => entry.text === text)) ||
    here;
  return match ? match.children : [];
}
