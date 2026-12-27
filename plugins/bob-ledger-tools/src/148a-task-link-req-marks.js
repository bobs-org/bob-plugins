// --- Task link marks: links to requirements -------------------------------
// Owned by the "Links to requirements" section of bob-cli's
// `docs/task-link-marks.md`. A link whose target is a requirement wears the
// requirement's own diamond where a link to a task wears a ring. The states
// are the ones `139-task-reqs.js` derives, so this fragment only decides which
// block IDs name a requirement. Pure helpers.

const TASK_LINK_REQ_LABELS = Object.freeze({
  pending: "Pending",
  met: "Met",
  moot: "Moot",
  excluded: "Excluded",
  dropped: "Dropped",
  carried: "Carried",
});
const TASK_LINK_REQ_NONE = new Map();
const TASK_LINK_REQ_CHECKBOX_RE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[^\]\n]\]/u;

// `Requirement · Pending`, or "" for a state that is not a requirement's.
function taskLinkReqStateLabel(state) {
  return Object.hasOwn(TASK_LINK_REQ_LABELS, state)
    ? `Requirement · ${TASK_LINK_REQ_LABELS[state]}`
    : "";
}

// Whether `line` can be a requirement at all: a checkbox without `#task`.
// Only its place in the note says whether it is one.
function taskLinkReqLineMayBe(line) {
  return TASK_LINK_REQ_CHECKBOX_RE.test(line) && !taskLinkMarkParseTaskLine(line).hasTask;
}

// The requirements a link can name in one note: block ID → `{ state, title }`.
// `model` is the note's `taskLinkMarkLiveDocModel`. Obsidian resolves IDs
// ignoring case, so an ID that two rows share in any case names neither.
// `rowsOf()` gives the note's `taskReqForest`; it runs once per model, and only
// when a checkbox without `#task` carries an ID, so other notes cost no scan.
const TASK_LINK_REQ_INDEXES = new WeakMap();
function taskLinkReqIndex(model, rowsOf) {
  const known = TASK_LINK_REQ_INDEXES.get(model);
  if (known) return known;
  let index = TASK_LINK_REQ_NONE;
  const named = [];
  for (const [id, hits] of model.blocks) {
    if (hits.length === 1 && taskLinkReqLineMayBe(model.lines[hits[0]])) named.push([id, hits[0]]);
  }
  if (named.length) {
    const spellings = new Map();
    for (const id of model.blocks.keys()) {
      const folded = id.toLowerCase();
      spellings.set(folded, (spellings.get(folded) || 0) + 1);
    }
    const rows = new Map(rowsOf().map((row) => [row.lineIndex, row]));
    index = new Map();
    for (const [id, line] of named) {
      const row = rows.get(line);
      if (!row || spellings.get(id.toLowerCase()) !== 1) continue;
      index.set(id, Object.freeze({ state: row.state, title: model.lines[line] }));
    }
  }
  TASK_LINK_REQ_INDEXES.set(model, index);
  return index;
}

// Everything the diamonds of links into one note show. Equal signatures need
// no repaint.
function taskLinkReqSignature(index) {
  return Array.from(index, ([id, { state, title }]) => `${id}\n${state}\n${title}`).join("\u0000");
}
