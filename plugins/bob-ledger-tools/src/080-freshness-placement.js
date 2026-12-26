// --- Task freshness: placement ----------------------------------------------
// Owned by `docs/freshness.md` in bob-cli; the Rust half is
// `src/native/freshness/placement.rs`. Both sides run the placement (P)
// conformance vectors in that doc verbatim.
//
// Placement is the exception to the copy-small-helpers rule: nav,
// task-status-cycler and block-id-prompt call
// `api?.freshness?.stampLine?.(line, dateText) ?? line` (api
// `version >= 3`) instead of placing `fresh` themselves. A missing stamp
// only means Bryan sees the task once more; a misplaced stamp hides
// Tasks fields — so the risky part lives here, and when ledger-tools is
// absent or old the gesture simply doesn't stamp.
//
// The minute companions `closed_at` / `created_at` (bob-cli
// `docs/task-instants.md`) also extend the trailing run without joining
// the Tasks suffix. The canonical order is `[fresh::] [refresh::]
// [keeps::] [unblocked::] [closed_at::] [created_at::]`, then the suffix,
// so a stamp or an `[unblocked::]` write lands left of any trailing
// companions and re-emits them with their text and relative order kept.
// Companions inside the suffix or in the description stay put; freshness
// never repairs them. The scan itself lives in `080a`, shared with the
// `taskInstants` resolver in `081`.

// Tasks keys recognized at the end of a Dataview task line, in the order
// `docs/freshness.md` pins them.
const FRESHNESS_TASKS_KEYS = [
  "priority",
  "start",
  "created",
  "scheduled",
  "due",
  "completion",
  "cancelled",
  "repeat",
  "onCompletion",
  "id",
  "dependsOn",
];

// Any `[key:: value]` or `(key:: value)` field, with the key matched
// case-sensitively and any spacing allowed around `::`. Mirrors the Rust
// `INLINE_FIELD_RE` in `task_fields.rs`.
const FRESHNESS_INLINE_FIELD_SOURCE =
  "\\[([A-Za-z][A-Za-z0-9_-]*)\\s*::\\s*([^\\]\n]*)\]|\\(([A-Za-z][A-Za-z0-9_-]*)\\s*::\\s*([^)\n]*)\\)";

// Every `key` field on `line`, in line order: `{ start, end, value }`
// with UTF-16 offsets into `line`. The key match is case-sensitive and
// the value is trimmed of spaces/tabs only, like the Rust scanner.
function freshnessInlineFields(line, key) {
  const text = String(line || "");
  const pattern = new RegExp(FRESHNESS_INLINE_FIELD_SOURCE, "g");
  const out = [];
  let match = pattern.exec(text);
  while (match !== null) {
    const matchedKey = match[1] !== undefined ? match[1] : match[3];
    const raw = match[1] !== undefined ? match[2] : match[4];
    if (matchedKey === key) {
      const value = raw.replace(/^[ \t]+|[ \t]+$/g, "");
      out.push({ start: match.index, end: match.index + match[0].length, value });
    }
    match = pattern.exec(text);
  }
  return out;
}

function freshnessIsLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

// A strict `YYYY-MM-DD` calendar date, else null. Anything else —
// including out-of-range months and days — is rejected, like the Rust
// `parse_strict_calendar_date`.
function parseFreshDateStrict(value) {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return null;
  }
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) {
    return null;
  }
  const daysInMonth = [
    31,
    freshnessIsLeapYear(year) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
  ][month - 1];
  if (day > daysInMonth) {
    return null;
  }
  return text;
}

function freshDateToUtc(text) {
  return Date.UTC(
    Number(text.slice(0, 4)),
    Number(text.slice(5, 7)) - 1,
    Number(text.slice(8, 10)),
  );
}

function freshPad2(number) {
  return String(number).padStart(2, "0");
}

// Add `days` to a canonical date. DST-safe via UTC noon arithmetic.
function freshDateAddDays(text, days) {
  const shifted = new Date(freshDateToUtc(text) + days * 86400000);
  return (
    String(shifted.getUTCFullYear()).padStart(4, "0") +
    "-" +
    freshPad2(shifted.getUTCMonth() + 1) +
    "-" +
    freshPad2(shifted.getUTCDate())
  );
}

// Whole days from `from` to `to` (both canonical dates).
function freshDateDiffDays(from, to) {
  return Math.round((freshDateToUtc(to) - freshDateToUtc(from)) / 86400000);
}

// Drop leading `>` quote markers the way the vault scanner does (up to
// three spaces, `>`, one optional space, repeated). Quoted tasks are
// still tasks; the `>` bytes stay in place on write.
function freshnessStripBlockquotePrefix(line) {
  let rest = String(line || "");
  for (;;) {
    const spaces = rest.match(/^ */)[0].length;
    if (spaces > 3 || rest[spaces] !== ">") {
      return rest;
    }
    rest = rest.slice(spaces + 1);
    if (rest.startsWith(" ")) {
      rest = rest.slice(1);
    }
  }
}

function freshnessAfterListMarker(line, index) {
  if (line[index] === "-" || line[index] === "*" || line[index] === "+") {
    return line[index + 1] !== undefined &&
      /\s/.test(line[index + 1])
      ? index + 1
      : null;
  }
  const digits = (line.slice(index).match(/^\d+/) || [""])[0].length;
  if (
    digits === 0 ||
    (line[index + digits] !== "." && line[index + digits] !== ")")
  ) {
    return null;
  }
  return line[index + digits + 1] !== undefined &&
    /\s/.test(line[index + digits + 1])
    ? index + digits + 1
    : null;
}

// The checkbox status and text after it, or null when `line` is not a
// checkbox list item. This shape helper does not decide whether the row
// carries Tasks' global filter.
function freshnessCheckboxInfo(line) {
  const stripped = freshnessStripBlockquotePrefix(line);
  let index = 0;
  while (stripped[index] === " " || stripped[index] === "\t") {
    index += 1;
  }
  const after = freshnessAfterListMarker(stripped, index);
  if (after === null) {
    return null;
  }
  index = after;
  while (stripped[index] !== undefined && /\s/.test(stripped[index])) {
    index += 1;
  }
  if (stripped[index] !== "[") {
    return null;
  }
  const close = stripped.indexOf("]", index + 1);
  if (close === -1) {
    return null;
  }
  const inner = stripped.slice(index + 1, close);
  if ([...inner].length !== 1) {
    return null;
  }
  const trailing = stripped.slice(close + 1);
  if (trailing !== "" && !/^\s/.test(trailing)) {
    return null;
  }
  return { status: inner, body: trailing };
}

// Any checkbox list-item status, for consumers that only need to recognize
// Markdown task rows (including display-only rows without Tasks' filter).
function freshnessCheckboxStatus(line) {
  const parsed = freshnessCheckboxInfo(line);
  return parsed ? parsed.status : null;
}

// The checkbox status char on any checkbox list item. Several visual marks
// intentionally apply to native checklists outside the Tasks global filter.
function freshnessTaskStatus(line) {
  return freshnessCheckboxStatus(line);
}

// Freshness writers operate on Tasks-managed rows only; require the exact,
// whitespace-separated global filter token at each mutation boundary.
function freshnessManagedTaskStatus(line) {
  const parsed = freshnessCheckboxInfo(line);
  if (!parsed) return null;
  if (!parsed.body.trim().split(/\s+/).includes("#task")) return null;
  return parsed.status;
}

// Pomodoro headlines are recognizable without their daily-note context:
// the checkbox body starts with `()` or a compact/colon time range. Keep
// this check anchored immediately after the checkbox so ordinary task prose
// that mentions a time range remains eligible for freshness.
function freshnessIsPomodoroLedgerLine(line) {
  const body = freshnessTaskBody(line);
  if (body === null) {
    return false;
  }
  if (/^\(\s*\)/.test(body)) {
    return true;
  }
  const match = body.match(
    /^\((\*\*)?(\d{4}|\d{2}:\d{2})\s*-\s*(\d{4}|\d{2}:\d{2})(\*\*)?(?:\s+[^)]*)?\)/,
  );
  return Boolean(
    match &&
      Boolean(match[1]) === Boolean(match[4]) &&
      match[2].includes(":") === match[3].includes(":"),
  );
}

function freshnessTaskBody(line) {
  const stripped = freshnessStripBlockquotePrefix(line);
  let index = 0;
  while (stripped[index] === " " || stripped[index] === "\t") {
    index += 1;
  }
  const after = freshnessAfterListMarker(stripped, index);
  if (after === null) {
    return null;
  }
  index = after;
  while (stripped[index] !== undefined && /\s/.test(stripped[index])) {
    index += 1;
  }
  if (stripped[index] !== "[") {
    return null;
  }
  const close = stripped.indexOf("]", index + 1);
  if (close === -1 || [...stripped.slice(index + 1, close)].length !== 1) {
    return null;
  }
  const trailing = stripped.slice(close + 1);
  if (trailing !== "" && !/^\s/.test(trailing)) {
    return null;
  }
  let bodyStart = close + 1;
  while (stripped[bodyStart] === " " || stripped[bodyStart] === "\t") {
    bodyStart += 1;
  }
  return stripped.slice(bodyStart);
}

function freshnessIsClosedStatus(status) {
  return status === "x" || status === "X" || status === "-";
}

function freshnessHasRepeatField(line) {
  return freshnessInlineFields(line, "repeat").length > 0;
}

// A `[refresh:: N]` value: an integer 1-365, nothing else.
function freshnessParseRefreshValue(value) {
  const trimmed = String(value || "").trim();
  if (!/^[+-]?\d+$/.test(trimmed)) {
    return null;
  }
  const number = Number(trimmed);
  if (!Number.isSafeInteger(number) || number < 1 || number > 365) {
    return null;
  }
  return number;
}

function freshnessFirstValidRefresh(line) {
  const fields = freshnessInlineFields(line, "refresh");
  for (const field of fields) {
    const days = freshnessParseRefreshValue(field.value);
    if (days !== null) {
      return days;
    }
  }
  return null;
}

// A `[keeps:: N]` value: a decimal integer 1-999, nothing else.
// Absence means 0 and writers omit zero. Mirrors `parse_keeps_value`
// in `src/native/freshness/placement.rs`.
function freshnessParseKeepsValue(value) {
  const trimmed = String(value || "").trim();
  if (trimmed === "" || !/^[0-9]+$/.test(trimmed)) {
    return null;
  }
  const number = Number(trimmed);
  if (!Number.isSafeInteger(number) || number < 1 || number > 999) {
    return null;
  }
  return number;
}

function freshnessFirstValidKeeps(line) {
  const fields = freshnessInlineFields(line, "keeps");
  for (const field of fields) {
    const count = freshnessParseKeepsValue(field.value);
    if (count !== null) {
      return count;
    }
  }
  return null;
}

// Remove selected freshness fields from `text`, collapsing the
// whitespace each removal leaves to a single space.
function freshnessRemoveNamedFields(text, names) {
  const ranges = [];
  for (const name of names) {
    for (const field of freshnessInlineFields(text, name)) {
      ranges.push([field.start, field.end]);
    }
  }
  if (ranges.length === 0) {
    return text;
  }
  ranges.sort((left, right) => left[0] - right[0] || left[1] - right[1]);

  let output = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    const before = text.slice(cursor, start).replace(/[ \t]+$/, "");
    output += before;
    let next = end;
    while (text[next] === " " || text[next] === "\t") {
      next += 1;
    }
    if (output !== "" && next < text.length) {
      output += " ";
    }
    cursor = next;
  }
  output += text.slice(cursor);
  return output;
}

function freshnessRemoveFields(text) {
  return freshnessRemoveNamedFields(text, FRESHNESS_RUN_KEYS);
}

// Rebuild `line` with `[fresh:: dateText]` (plus `[refresh:: N]` and
// `[keeps:: N]` when kept) immediately before the Tasks suffix.
// Output order is `fresh`, optional `refresh`, optional `keeps`, the
// trailing `closed_at` / `created_at` companions peeled off the head
// (text and relative order kept), then the existing Tasks suffix, tags,
// and block ID. The suffix bytes themselves are never changed, and a
// companion inside the suffix or in the description stays put:
// freshness never repairs companions (P25, P26).
function freshnessRebuildWithoutFields(
  line,
  dateText,
  keptRefresh,
  keptKeeps,
) {
  const text = String(line || "");
  const trimmedLen = text.replace(/[ \t\n\r]+$/, "").length;
  const suffixStart = Math.min(freshnessTasksSuffixStart(text), trimmedLen);
  const headClean = freshnessRemoveFields(text.slice(0, suffixStart));
  const suffixClean = freshnessRemoveFields(text.slice(suffixStart, trimmedLen));
  const { head, companions } = freshnessPeelTrailingCompanions(
    headClean.replace(/[ \t\n\r]+$/, ""),
  );
  const suffix = suffixClean.trim().replace(/^[ \t]+/, "");

  let output = head + " [fresh:: " + dateText + "]";
  if (keptRefresh !== null && keptRefresh !== undefined) {
    output += " [refresh:: " + keptRefresh + "]";
  }
  if (keptKeeps !== null && keptKeeps !== undefined) {
    output += " [keeps:: " + keptKeeps + "]";
  }
  for (const companion of companions) {
    output += " " + companion;
  }
  if (suffix !== "") {
    output += " " + suffix;
  }
  return output;
}

function freshnessTodayFallback() {
  return formatLocalDate(new Date());
}

function freshnessNormalizeDateText(dateText) {
  return parseFreshDateStrict(dateText) || freshnessTodayFallback();
}

// Stamp `line` with `dateText`, keeping the first valid existing
// `[refresh:: N]` if there is one. Every generic human stamp clears
// `keeps`: the line is rewritten without any `keeps` field, even when
// `dateText` already equals today. Refusals (not a task, recurring,
// done/cancelled) return the line unchanged with a reason. A line
// already stamped with `dateText` in canonical position — and with no
// `keeps` to clear — is byte-identical with `changed: false`.
function freshnessStampLine(line, dateText) {
  const text = String(line || "");
  const day = freshnessNormalizeDateText(dateText);
  const status = freshnessManagedTaskStatus(text);
  if (status === null) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsPomodoroLedgerLine(text)) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsClosedStatus(status)) {
    return { line: text, changed: false, refused: "closed" };
  }
  if (freshnessHasRepeatField(text)) {
    return { line: text, changed: false, refused: "recurring" };
  }
  const output = freshnessRebuildWithoutFields(
    text,
    day,
    freshnessFirstValidRefresh(text),
    null,
  );
  return { line: output, changed: output !== text, refused: null };
}

function freshnessHasHiddenTag(line) {
  return /(?:^|[ \t])#hide(?=$|[ \t])/i.test(String(line || ""));
}

function freshnessFirstValidDate(line, name) {
  for (const field of freshnessInlineFields(line, name)) {
    const date = parseFreshDateStrict(field.value);
    if (date !== null) {
      return date;
    }
  }
  return null;
}

// Return the source of a due Ready resurfacing, if this line is in the
// freshness scope. Scheduled wins a tie with an unblock date. keepLine uses
// this so an unblock review does not alter the keep streak.
function freshnessReturnedByFromLine(line, todayText, options = {}) {
  try {
    const text = String(line || "");
    const today = freshnessNormalizeDateText(todayText);
    const settings = options && typeof options === "object" ? options : {};
    if (freshnessManagedTaskStatus(text) !== " ") {
      return null;
    }
    if (
      freshnessHasRepeatField(text) ||
      freshnessHasHiddenTag(text) ||
      Boolean(settings.recurring) ||
      Boolean(settings.hidden) ||
      Boolean(settings.isDailyNote) ||
      Boolean(settings.isToday)
    ) {
      return null;
    }
    const read = readFreshness(text, today);
    if (read.fresh === null) {
      return null;
    }
    const scheduled = freshnessFirstValidDate(text, "scheduled");
    const scheduledReturn =
      scheduled !== null && read.fresh < scheduled && scheduled <= today
        ? scheduled
        : null;
    const unblockedReturn =
      read.unblocked !== null &&
      read.fresh <= read.unblocked &&
      read.unblocked <= today
        ? read.unblocked
        : null;
    if (
      scheduledReturn !== null &&
      (unblockedReturn === null || scheduledReturn >= unblockedReturn)
    ) {
      return "scheduled";
    }
    return unblockedReturn === null ? null : "unblocked";
  } catch (error) {
    return null;
  }
}

// Record an automatic Blocked → Ready recovery when it needs to re-enter
// review. The existing freshness group is kept exactly as written and this
// never creates a fresh stamp. Extra scope flags let callers exclude daily
// notes, Today-linked, and snoozed-today tasks, which cannot be inferred
// from a line alone. A snoozed Blocked-to-Ready row takes no automatic
// field (`docs/freshness.md` SP14).
function freshnessMarkUnblockedLine(line, options = {}) {
  try {
    const text = String(line || "");
    const settings = options && typeof options === "object" ? options : {};
    const today = freshnessNormalizeDateText(settings.today);
    const status =
      settings.status === undefined || settings.status === null
        ? freshnessManagedTaskStatus(text)
        : String(settings.status)[0];
    if (
      status !== " " ||
      freshnessManagedTaskStatus(text) === null ||
      freshnessIsClosedStatus(status) ||
      freshnessHasRepeatField(text) ||
      freshnessHasHiddenTag(text) ||
      Boolean(settings.recurring) ||
      Boolean(settings.hidden) ||
      Boolean(settings.isDailyNote) ||
      Boolean(settings.isToday) ||
      Boolean(settings.isSnoozedToday)
    ) {
      return text;
    }

    const read = readFreshness(text, today);
    if (read.fresh === null) {
      return text;
    }
    const scheduled = freshnessFirstValidDate(text, "scheduled");
    if (
      scheduled !== null &&
      read.fresh < scheduled &&
      scheduled <= today
    ) {
      return text;
    }

    const withoutUnblocked = freshnessRemoveRangesCollapsing(
      text,
      freshnessInlineFields(text, "unblocked").map((field) => [
        field.start,
        field.end,
      ]),
    );
    const trimmedLen = withoutUnblocked.replace(/[ \t\n\r]+$/, "").length;
    const suffixStart = Math.min(
      freshnessTasksSuffixStart(withoutUnblocked),
      trimmedLen,
    );
    // `[unblocked::]` lands left of the trailing companions (UB20).
    const { head, companions } = freshnessPeelTrailingCompanions(
      withoutUnblocked.slice(0, suffixStart).replace(/[ \t\n\r]+$/, ""),
    );
    const suffix = withoutUnblocked
      .slice(suffixStart, trimmedLen)
      .trim()
      .replace(/^[ \t]+/, "");
    return (
      head +
      " [unblocked:: " +
      today +
      "]" +
      companions.map((companion) => " " + companion).join("") +
      (suffix === "" ? "" : " " + suffix)
    );
  } catch (error) {
    return String(line || "");
  }
}

// The sole increment helper (`docs/freshness.md` §2a): stamp `line`
// with `dateText` while counting one due-Ready bare keep. `options`
// carries `{ counted }`: a counted keep increments the valid semantic
// streak by one (saturating at 999; absence means 0 so the first
// counted keep writes 1), while an uncounted keep preserves the valid
// semantic value. Both paths canonicalize and repair
// malformed/duplicate placement. The line itself must also allow the
// increment, even when `counted` is true: a readable stamp must be before
// today, and a line with no readable stamp (none, or only malformed or
// future dates) counts only as WIP or Next, whose lanes are due without
// one (§4). NEW and same-day lines therefore never inflate under stale
// caches or repeated events — those stamp and preserve instead. Refusals
// match the generic stamper. Rust reads, clears, and reports `keeps`; it
// has no increment path.
function freshnessKeepLine(line, dateText, options) {
  const text = String(line || "");
  const day = freshnessNormalizeDateText(dateText);
  const status = freshnessManagedTaskStatus(text);
  if (status === null) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsPomodoroLedgerLine(text)) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsClosedStatus(status)) {
    return { line: text, changed: false, refused: "closed" };
  }
  if (freshnessHasRepeatField(text)) {
    return { line: text, changed: false, refused: "recurring" };
  }
  const counted =
    options !== null &&
    options !== undefined &&
    typeof options === "object" &&
    Boolean(options.counted);
  const read = readFreshness(text, day);
  const countable =
    read.fresh === null ? status === "/" || status === "*" : read.fresh < day;
  const returnedBy = freshnessReturnedByFromLine(text, day, options);
  let keptKeeps = null;
  if (counted && countable && returnedBy !== "unblocked") {
    keptKeeps = Math.min(read.keeps + 1, 999);
  } else if (read.keeps > 0) {
    keptKeeps = read.keeps;
  }
  const output = freshnessRebuildWithoutFields(
    text,
    day,
    freshnessFirstValidRefresh(text),
    keptKeeps,
  );
  return { line: output, changed: output !== text, refused: null };
}

// Set or clear `[refresh:: N]` and stamp with `dateText`. A value
// outside 1-365 clears the field instead of writing an invalid one,
// like the Rust `set_refresh`.
function freshnessSetRefreshLine(line, days, dateText) {
  const text = String(line || "");
  const day = freshnessNormalizeDateText(dateText);
  let normalized = days;
  if (typeof normalized === "string" && /^[+-]?\d+$/.test(normalized.trim())) {
    normalized = Number(normalized.trim());
  }
  const edit =
    Number.isSafeInteger(normalized) && normalized >= 1 && normalized <= 365
      ? normalized
      : null;
  const status = freshnessManagedTaskStatus(text);
  if (status === null) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsPomodoroLedgerLine(text)) {
    return { line: text, changed: false, refused: "not_task" };
  }
  if (freshnessIsClosedStatus(status)) {
    return { line: text, changed: false, refused: "closed" };
  }
  if (freshnessHasRepeatField(text)) {
    return { line: text, changed: false, refused: "recurring" };
  }
  const output = freshnessRebuildWithoutFields(text, day, edit, null);
  return { line: output, changed: output !== text, refused: null };
}

function freshnessPushLint(lints, code) {
  if (!lints.includes(code)) {
    lints.push(code);
  }
}

// Read the `fresh` / `refresh` / `keeps` / `unblocked` fields on `line`: the latest
// valid `fresh` date not after `todayText` (a future date is treated
// as none), the first valid `[refresh:: N]`, the first valid
// `[keeps:: N]` semantic count (0 when absent or when no value is
// valid), the latest valid `[unblocked:: YYYY-MM-DD]`, and lint codes
// in first-seen order. Mirrors `read_freshness`
// in `src/native/freshness/placement.rs`.
function readFreshness(line, todayText) {
  const text = String(line || "");
  const today = freshnessNormalizeDateText(todayText);
  const freshFields = freshnessInlineFields(text, "fresh");
  const refreshFields = freshnessInlineFields(text, "refresh");
  const keepsFields = freshnessInlineFields(text, "keeps");
  const unblockedFields = freshnessInlineFields(text, "unblocked");
  const lints = [];

  let best = null;
  for (const field of freshFields) {
    const date = parseFreshDateStrict(field.value.trim());
    if (date === null) {
      freshnessPushLint(lints, "fresh_malformed");
    } else if (date > today) {
      freshnessPushLint(lints, "fresh_future");
    } else if (best === null || date > best) {
      best = date;
    }
  }
  if (freshFields.length > 1) {
    freshnessPushLint(lints, "fresh_duplicate");
  }

  let refresh = null;
  let refreshInvalidSeen = false;
  for (const field of refreshFields) {
    const days = freshnessParseRefreshValue(field.value);
    if (days === null) {
      refreshInvalidSeen = true;
    } else if (refresh === null) {
      refresh = days;
    }
  }
  if (refreshInvalidSeen) {
    freshnessPushLint(lints, "refresh_invalid");
  }

  let keeps = null;
  let keepsInvalidSeen = false;
  for (const field of keepsFields) {
    const count = freshnessParseKeepsValue(field.value);
    if (count === null) {
      keepsInvalidSeen = true;
    } else if (keeps === null) {
      keeps = count;
    }
  }
  if (keepsInvalidSeen) {
    freshnessPushLint(lints, "keeps_invalid");
  }
  if (keepsFields.length > 1) {
    freshnessPushLint(lints, "keeps_duplicate");
  }

  let unblocked = null;
  let unblockedInvalidSeen = false;
  for (const field of unblockedFields) {
    const date = parseFreshDateStrict(field.value);
    if (date === null) {
      unblockedInvalidSeen = true;
    } else if (unblocked === null || date > unblocked) {
      unblocked = date;
    }
  }
  if (unblockedInvalidSeen) {
    freshnessPushLint(lints, "unblocked_malformed");
  }
  if (unblockedFields.length > 1) {
    freshnessPushLint(lints, "unblocked_duplicate");
  }

  const suffixStart = freshnessTasksSuffixStart(text);
  const trimmedLen = text.replace(/[ \t\n\r]+$/, "").length;
  if (suffixStart < trimmedLen) {
    const misplaced = (name) =>
      freshnessInlineFields(text, name).some(
        (field) => field.start >= suffixStart,
      );
    if (
      misplaced("fresh") ||
      misplaced("refresh") ||
      misplaced("keeps") ||
      misplaced("unblocked")
    ) {
      freshnessPushLint(lints, "fresh_misplaced");
    }
  }

  return {
    fresh: best,
    refresh,
    keeps: keeps === null ? 0 : keeps,
    unblocked,
    lints,
  };
}

