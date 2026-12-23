// Bob's list, decoded. A newer bob may add fields, kinds and choices, so
// everything here is drawn from the row's own words and nothing is refused
// for being unknown.

const conflictsText = (value) => (typeof value === "string" && value ? value : null);
const conflictsList = (value) => (Array.isArray(value) ? value : []);
const conflictsCount = (value) => (Number.isInteger(value) && value > 0 ? value : 0);

function conflictsRows(value) {
  return conflictsList(value).map((row) => ({
    mark: row?.mark === "+" || row?.mark === "-" ? row.mark : " ",
    text: typeof row?.text === "string" ? row.text : "",
    spans: conflictsList(row?.spans),
  }));
}

function conflictsItem(value) {
  if (!conflictsText(value?.id)) return null;
  const choices = conflictsList(value.choices).filter((choice) => conflictsText(choice?.key)).map((choice) => ({
    key: choice.key,
    label: conflictsText(choice.label) || choice.key,
    destructive: choice.destructive === true,
    warning: conflictsText(choice.warning),
  }));
  return {
    id: value.id,
    kind: conflictsText(value.kind),
    label: conflictsText(value.label) || "Conflict",
    change: conflictsText(value.change),
    cause: conflictsText(value.cause),
    path: conflictsText(value.path) || "",
    title: conflictsText(value.title) || conflictsText(value.path) || value.id,
    where: conflictsText(value.where),
    parent: conflictsText(value.parent),
    line: conflictsCount(value.line) || null,
    insert: value.line_role === "insert",
    noteRevision: conflictsText(value.note_revision),
    at: conflictsText(value.at),
    host: conflictsText(value.host),
    kept: conflictsText(value.kept),
    copy: conflictsText(value.copy),
    inspect: conflictsText(value.inspect),
    bulkSafe: value.bulk_safe === true,
    rows: conflictsRows(value.rows),
    before: conflictsText(value.before),
    current: conflictsText(value.current),
    setAside: conflictsText(value.set_aside),
    setAsideWhere: conflictsText(value.set_aside_where),
    linkedFrom: conflictsList(value.linked_from).filter(conflictsText),
    choices,
    default: choices.some((choice) => choice.key === value.default) ? value.default : null,
    reason: conflictsText(value.reason),
  };
}

function conflictsReport(json) {
  const items = conflictsList(json.items).map(conflictsItem).filter(Boolean);
  const { sync, undo } = json;
  return {
    revision: conflictsText(json.revision) || "",
    open: conflictsCount(json.counts?.open) || items.length,
    removedCount: conflictsCount(json.counts?.removed),
    halted: sync?.state === "halted",
    haltReason: conflictsText(sync?.reason),
    runbook: /^https:\/\//.test(sync?.runbook || "") ? sync.runbook : null,
    undo: conflictsText(undo?.receipt)
      ? { receipt: undo.receipt, label: conflictsText(undo.label) || "The last answer" }
      : null,
    items,
    removed: conflictsList(json.removed).map(conflictsItem).filter(Boolean),
  };
}

// What `resolve` or `undo` did.
function conflictsAnswer(json) {
  return {
    label: conflictsText(json.label) || "Done",
    receipt: conflictsText(json.receipt),
    remaining: conflictsCount(json.remaining),
    answered: conflictsList(json.answered).filter((entry) => conflictsText(entry?.id)).map((entry) => ({
      id: entry.id, path: conflictsText(entry.path) || "", line: conflictsCount(entry.line) || null,
    })),
    files: conflictsList(json.files).map((file) => ({
      path: conflictsText(file?.path) || "",
      action: conflictsText(file?.action) || "update",
      rows: conflictsRows(file?.rows),
    })),
  };
}

// A row's text in pieces, `{ text, changed }`. Spans count UTF-8 bytes.
function conflictsPieces({ text, spans }) {
  const bytes = new TextEncoder().encode(text);
  const slice = (start, end) => new TextDecoder().decode(bytes.subarray(start, end));
  const pieces = [];
  let at = 0;
  for (const span of spans) {
    const { start, end } = span || {};
    if (!(Number.isInteger(start) && Number.isInteger(end) && start >= at && end > start && end <= bytes.length)) {
      return [{ text, changed: false }];
    }
    if (start > at) pieces.push({ text: slice(at, start), changed: false });
    pieces.push({ text: slice(start, end), changed: true });
    at = end;
  }
  if (at < bytes.length || !pieces.length) pieces.push({ text: slice(at), changed: false });
  return pieces;
}

const conflictsNoteName = (path) => path.replace(/\.md$/, "");
const conflictsPlural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const conflictsJoin = (parts) => [parts.slice(0, -1).join(", "), ...parts.slice(-1)].filter(Boolean).join(" and ");

function conflictsClock(date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

// "today 09:32", "yesterday 23:10", "Dec 3 08:00", in this machine's time.
function conflictsWhen(at, now) {
  const date = new Date(at || NaN);
  if (Number.isNaN(date.getTime())) return "";
  const day = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const days = Math.round((day(now) - day(date)) / 86400000);
  const name = days === 0 ? "today" : days === 1 ? "yesterday"
    : date.toLocaleDateString("en-US", {
      month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }),
    });
  return `${name} ${conflictsClock(date)}`;
}
