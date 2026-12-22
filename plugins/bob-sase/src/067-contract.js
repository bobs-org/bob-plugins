// The completion rules Bob Mac Capture follows too. Both clients run
// sase-completion-contract.json through their own copy of these decisions.
const SASE_ACCEPT_MS = 250;

// The token is the run of non-whitespace before the caret on its payload line.
function saseToken(before) {
  let from = before.length;
  while (from && !/\s/.test(before[from - 1])) from--;
  return before.slice(from);
}

// `active` includes a request still running or a hidden reply in this token.
function saseRequestFor({ before, cause, active = false, silenced = false }, triggers) {
  if (cause === "explicit") return { request: "explicit", shows: true };
  const token = saseToken(before);
  let request = null;
  if (!silenced && (cause === "typed" || (cause === "deleted" && active))) {
    for (const character of token) if (triggers.includes(character)) request = character;
  }
  // A bare # starts most macros. Prefetch, but wait for a letter to show rows.
  return { request, shows: request != null && token !== "#" };
}

// A null span means there are no visible rows. Return goes to the editor
// when the selected row would leave the live text as it is.
function saseKeyChoice({ span, insert, pending, snippet = true, extra = false }) {
  if (span == null) return { return: "host", tab: "host" };
  const tab = pending ? "wait" : "accept";
  const { text } = saseSnippet(insert, "", snippet);
  return { return: !extra && (text === span || text === span + " ") ? "host" : tab, tab };
}

function saseReplyApplies({ current, matches, elapsedMs }) {
  return current && matches === 1 && elapsedMs <= SASE_ACCEPT_MS;
}

function saseName(text) {
  return text.replace(/^[#%+@!/]/, "").toLowerCase();
}

function saseTemplate(item) {
  return item.textEdit?.newText ?? item.insertText ?? item.label;
}

// Rows that arrive complete skip resolve, for their edit and their docs.
function saseDeferred(item) {
  return !item.textEdit || item.data != null;
}

// Offsets move with every edit, so they can't identify a row.
function saseSameRow({ item: a }, { item: b }) {
  return a === b || (a.label === b.label && a.kind === b.kind && a.detail === b.detail &&
    saseTemplate(a) === saseTemplate(b));
}

// Drop rows whose edits leave the payload or miss the caret. Most rows share
// one replacement range, so map each distinct range just once per edit.
function saseRows(fence, position, from, items) {
  const pos = saseOffset(fence, position);
  // Rows without an edit wait for resolve. Until then they match the token.
  const spans = [{ from, to: pos }];
  const known = new Map();
  const rows = [];
  for (const item of items) {
    if (typeof item?.label !== "string") continue;
    let span = 0;
    if (item.textEdit) {
      const { start, end } = item.textEdit.range ?? item.textEdit.replace ?? {};
      if (!start || !end || typeof item.textEdit.newText !== "string") continue;
      const range = { from: saseOffset(fence, start), to: saseOffset(fence, end) };
      if (range.from == null || range.to == null || range.from > pos || range.to < pos) continue;
      const key = range.from + ":" + range.to;
      span = known.get(key);
      if (span == null) known.set(key, span = spans.push(range) - 1);
    }
    const extra = item.additionalTextEdits ?? [];
    if (!Array.isArray(extra) || (extra.length && !saseEdits(fence, extra))) continue;
    const names = [saseName(item.label)];
    if (typeof item.filterText === "string" && item.filterText !== item.label) names.push(saseName(item.filterText));
    rows.push({ item, label: item.label, span, names, order: item.sortText ?? item.label });
  }
  rows.sort((a, b) => a.order < b.order ? -1 : a.order > b.order ? 1 : 0);
  return { rows, spans };
}

// What the user has typed over each range so far.
function saseQueries(doc, spans, pos) {
  return spans.map(({ from }) => from <= pos ? saseName(doc.sliceString(from, pos)) : null);
}

function saseNarrow(rows, queries) {
  return rows.filter(({ span, names }) => queries[span] != null &&
    names.some(name => name.startsWith(queries[span])));
}

function saseChoose(rows, queries, previous, chosen) {
  const survivor = previous && rows.find(row => saseSameRow(row, previous));
  if (chosen && survivor) return { selected: survivor, chosen: true };
  const exact = rows.find(({ span, names }) => queries[span] && names.includes(queries[span]));
  return {
    selected: exact ?? survivor ?? rows.find(row => row.item.preselect) ?? rows[0] ?? null,
    chosen: false,
  };
}
