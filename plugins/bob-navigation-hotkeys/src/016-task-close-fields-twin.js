// --- Task close fields: `[completion::]` / `[cancelled::]` ------------------
// The one place bob-plugins writes or strips a task's close date. The cycler
// owns this file; bob-navigation-hotkeys copies it byte for byte (checked by
// `scripts/test-task-close-fields-twin.cjs`). It is the plugin side of
// bob-cli's Rust close-field pair helper (task birth and close minutes,
// bob-cli-y6). Pure: line text in, line text out; no plugin state, no clock.
//
// `taskCloseSet` writes the date a close status implies (`x` → `completion`,
// `-` → `cancelled`). Done also strips any `cancelled`; Cancelled keeps any
// `completion`. `taskCloseClear` strips the close dates of the statuses it is
// given, in that order. `minute` is reserved for the `[closed_at::]`
// companion: every caller passes `null` until the plugin close writers land,
// and the date is written alone, which is always valid day-precision history.
//
// Two placements keep each caller's bytes exactly as they were:
// - "reappend" (default; the cycler dispatcher): strip every `[key:: …]`,
//   then append `  [key:: date]` (two spaces) before the trailing block ID.
// - "upsert" (the nav cancel batch): rewrite the first `[key:: …]` in place,
//   or insert ` [key:: date]` (one space) before the trailing block ID; the
//   date is trimmed, and a line that is not a list item is left unchanged.
// Today's bytes, quirks included, are pinned by
// `plugins/task-status-cycler/scripts/fixtures/task_close_fields/`.

const TASK_CLOSE_DATE_KEYS = Object.freeze({ x: "completion", "-": "cancelled" });
const TASK_CLOSE_STATUSES = Object.freeze(["x", "-"]);
const TASK_CLOSE_STRIP_RES = Object.freeze({
  completion: /[ \t]*\[completion::\s*[^\]\n]*\]/g,
  cancelled: /[ \t]*\[cancelled::\s*[^\]\n]*\]/g,
});
const TASK_CLOSE_TRAILING_BLOCK_ID_RE = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/;
const TASK_CLOSE_INLINE_FIELD_RE = /\[([^\[\]\n]+?)::([^\]\n]*)\]/g;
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
  // `minute` is reserved for `[closed_at::]` (see the header); never read yet.
  const line = String(lineText || "");
  const written = placement === "upsert"
    ? taskCloseUpsert(line, key, date)
    : taskCloseReappend(line, key, date);
  return status === "x" ? taskCloseStripKey(written, "cancelled") : written;
}

function taskCloseClear(lineText, statuses = TASK_CLOSE_STATUSES) {
  let line = String(lineText || "");
  for (const status of statuses) {
    line = taskCloseStripKey(line, taskCloseNeedDateKey(status));
  }
  return line;
}
