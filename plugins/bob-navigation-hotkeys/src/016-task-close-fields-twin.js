// --- Task close fields: `[completion::]` / `[cancelled::]` ------------------
// The one place bob-plugins writes or strips a task's close date. The cycler
// owns this file; bob-navigation-hotkeys copies it byte for byte (checked by
// `scripts/test-task-close-fields-twin.cjs`). It is the plugin side of
// bob-cli's Rust close-field pair helper (task birth and close minutes,
// bob-cli-y6). Pure: line text in, line text out; no plugin state, no clock.
//
// `taskCloseSet` writes the date a close status implies (`x` → `completion`,
// `-` → `cancelled`). Each close first strips the opposite date field, so
// Done drops `[cancelled::]` and Cancelled drops `[completion::]` (and the
// shared `[closed_at::]` companion already went with the first strip).
// An unclosed `[key::` is authored text: the scanner never reads into the
// next `[` or off the line, and the new close field is written as if that
// prefix were absent. `taskCloseClear` strips the close dates of the
// statuses it is given, in that order. Both first strip every
// `[closed_at::]` minute companion, so a re-close or a reopen never keeps
// a stale minute.
//
// `minute` is the gesture's one clock sample (`YYYY-MM-DDTHH:MM`, or null).
// `taskCloseSet` writes `[closed_at:: minute]` only when the minute falls on
// `date` (`taskInstantWitness`, from `023-task-instant-writers-twin.js`),
// the line is not recurring (the plugin never witnesses a spawn here), and
// the caller injects `options.placeInstant(line, "closed_at", minute)`, the
// bob-ledger-tools resolver's placer; the placer's refusal (an open or
// non-`#task` line, a partner mismatch) keeps the date-only line. Without a
// minute or a placer the date is written alone, byte for byte as before,
// which is always valid day-precision history.
//
// Two placements keep each caller's bytes exactly as they were:
// - "reappend" (default; the cycler dispatcher): strip every `[key:: …]`,
//   then append `  [key:: date]` (two spaces) before the trailing block ID.
// - "upsert" (the nav cancel batch): rewrite the first `[key:: …]` in place,
//   or insert ` [key:: date]` (one space) before the trailing block ID; the
//   date is trimmed, and a line that is not a list item is left unchanged.
// Today's bytes, quirks included, are pinned by
// `plugins/task-status-cycler/scripts/fixtures/task_close_fields/`, whose
// `minute_cases` pin the companion through the real resolver.

const TASK_CLOSE_DATE_KEYS = Object.freeze({ x: "completion", "-": "cancelled" });
const TASK_CLOSE_STATUSES = Object.freeze(["x", "-"]);
const TASK_CLOSE_STRIP_RES = Object.freeze({
  completion: /[ \t]*\[completion::\s*[^\[\]\n]*\]/g,
  cancelled: /[ \t]*\[cancelled::\s*[^\[\]\n]*\]/g,
});
const TASK_CLOSE_MINUTE_STRIP_RE = /[ \t]*\[closed_at::\s*[^\[\]\n]*\]/g;
const TASK_CLOSE_RECURRING_RE = /\[repeat\s*::|\(repeat\s*::|🔁/i;
const TASK_CLOSE_TRAILING_BLOCK_ID_RE = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/;
const TASK_CLOSE_INLINE_FIELD_RE = /\[([^\[\]\n]+?)::([^\[\]\n]*)\]/g;
const TASK_CLOSE_LIST_ITEM_RE = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s/;

function taskCloseDateKey(status) {
  return Object.prototype.hasOwnProperty.call(TASK_CLOSE_DATE_KEYS, status)
    ? TASK_CLOSE_DATE_KEYS[status]
    : null;
}

function taskCloseNeedDateKey(status) {
  const key = taskCloseDateKey(status);
  if (!key) {
    throw new Error(`taskClose: ${JSON.stringify(status)} is not a close status`);
  }
  return key;
}

// Trailing whitespace goes; exactly one space stays before a trailing block ID.
function taskCloseTidyTail(line) {
  const blockIdMatch = line.match(TASK_CLOSE_TRAILING_BLOCK_ID_RE);
  if (!blockIdMatch) {
    return line.replace(/[ \t]+$/, "");
  }
  const beforeBlockId = line.slice(0, blockIdMatch.index).replace(/[ \t]+$/, "");
  return `${beforeBlockId} ${blockIdMatch[0].trim()}`;
}

function taskCloseStripKey(line, key) {
  return taskCloseTidyTail(line.replace(TASK_CLOSE_STRIP_RES[key], ""));
}

// Opposite close date only. Tidies when a field actually left, so an
// upsert on a line with no opposite field keeps its trailing whitespace.
function taskCloseStripOpposite(line, status) {
  const opposite = status === "x" ? "cancelled" : "completion";
  const stripped = line.replace(TASK_CLOSE_STRIP_RES[opposite], "");
  return stripped === line ? line : taskCloseTidyTail(stripped);
}

// Every `[closed_at::]` goes, the date keys' way; a line without one keeps
// every byte (the "upsert" placement never trims trailing whitespace).
function taskCloseStripMinute(line) {
  const stripped = line.replace(TASK_CLOSE_MINUTE_STRIP_RE, "");
  return stripped === line ? line : taskCloseTidyTail(stripped);
}

// The witnessed `[closed_at::]` through the injected placer, or `line`.
function taskClosePlaceMinute(line, date, minute, placeInstant) {
  const witnessed = taskInstantWitness(minute, date == null ? "" : String(date).trim());
  if (!witnessed || typeof placeInstant !== "function" || TASK_CLOSE_RECURRING_RE.test(line)) {
    return line;
  }
  try {
    const placed = placeInstant(line, "closed_at", witnessed);
    return typeof placed === "string" && placed ? placed : line;
  } catch (_error) {
    return line;
  }
}

function taskCloseReappend(line, key, date) {
  const field = `[${key}:: ${date}]`;
  const stripped = taskCloseStripKey(line, key);
  const blockIdMatch = stripped.match(TASK_CLOSE_TRAILING_BLOCK_ID_RE);
  if (!blockIdMatch) {
    return `${stripped}  ${field}`;
  }
  const beforeBlockId = stripped.slice(0, blockIdMatch.index).replace(/[ \t]+$/, "");
  return `${beforeBlockId}  ${field} ${blockIdMatch[0].trim()}`;
}

function taskCloseUpsert(line, key, date) {
  if (!TASK_CLOSE_LIST_ITEM_RE.test(line)) {
    return line;
  }
  const field = `[${key}:: ${date == null ? "" : String(date).trim()}]`;
  for (const match of line.matchAll(TASK_CLOSE_INLINE_FIELD_RE)) {
    if (match[1].trim() === key) {
      return line.slice(0, match.index) + field + line.slice(match.index + match[0].length);
    }
  }
  const blockIdMatch = line.match(TASK_CLOSE_TRAILING_BLOCK_ID_RE);
  const appendIndex = blockIdMatch ? blockIdMatch.index : line.length;
  const before = line.slice(0, appendIndex).replace(/[ \t]+$/, "");
  const after = line.slice(appendIndex).replace(/^[ \t]+/, " ");
  return `${before} ${field}${after}`;
}

function taskCloseSet(lineText, status, date, minute = null, options = {}) {
  const key = taskCloseNeedDateKey(status);
  const placement = (options && options.placement) || "reappend";
  if (placement !== "reappend" && placement !== "upsert") {
    throw new Error(`taskCloseSet: unknown placement ${JSON.stringify(placement)}`);
  }
  const line = taskCloseStripOpposite(
    taskCloseStripMinute(String(lineText || "")),
    status,
  );
  const written = placement === "upsert"
    ? taskCloseUpsert(line, key, date)
    : taskCloseReappend(line, key, date);
  return taskClosePlaceMinute(written, date, minute, options && options.placeInstant);
}

function taskCloseClear(lineText, statuses = TASK_CLOSE_STATUSES) {
  let line = taskCloseStripMinute(String(lineText || ""));
  for (const status of statuses) {
    line = taskCloseStripKey(line, taskCloseNeedDateKey(status));
  }
  return line;
}
