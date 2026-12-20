// --- Requirement birth minutes: the req-mode `created_at` resolver -----------
// bob-req-instants-twin-v1
// The JavaScript twin of bob-cli `src/native/req_instants.rs`. Owned by
// bob-cli `docs/task-instants.md` §Requirements; both sides run the shared
// vectors in `tests/fixtures/req_instants/vectors.json`, copied byte for byte
// into each plugin's `scripts/fixtures/req_instants/`. Update bob-cli first,
// then this file, then its copies. The cycler owns this file;
// bob-navigation-hotkeys, Block ID Prompt, and bob-ledger-tools copy it byte
// for byte (`scripts/test-req-instants-twin.cjs`).
//
// A req added to its task after the task's creation session may carry one
// trailing `[created_at:: YYYY-MM-DDTHH:MM]`: the minute Bob witnessed the
// line become a requirement of that task. It never has a `created` partner,
// never sits beside `closed_at`, and lives in the trailing slot directly
// before any trailing `^anchor`. Readers judge one line at a time and never
// infer a minute; only a valid field yields one. `reqBirthPlace` writes
// through the resolver, and `reqBirthStamp` is the one write gate.
//
// Plugin-agnostic: pure functions and constants only (no `this`, no Obsidian
// or CodeMirror, no clock, no plugin helpers), so the RQ twin's semantic
// text (`taskReqKeyText`) peels a valid field the same way in every bundle,
// with or without bob-ledger-tools. Whether a plugin may write a field at
// all is the writer's call. Minutes are strict `YYYY-MM-DDTHH:MM` strings,
// so two minutes compare by string equality. Offsets are UTF-16 code units;
// Rust uses bytes, which agree on every boundary the grammar can produce.

const REQ_INSTANTS_KEY = "created_at";
// The global filter a line-level judgement assumes, matched as a whole
// whitespace-separated token.
const REQ_INSTANTS_GLOBAL_FILTER = "#task";
// Issue codes in rule order: the first failing rule wins.
const REQ_INSTANTS_ISSUE = Object.freeze({
  duplicate: "req_time_duplicate",
  malformed: "req_time_malformed",
  misplaced: "req_time_misplaced",
  withCreated: "req_time_with_created",
  withClosedAt: "req_time_with_closed_at",
});
// Rust `char::is_whitespace` (Unicode White_Space); JS `\s` differs on
// U+0085 and U+FEFF, so this twin never uses `\s` or `String#trim`.
const REQ_INSTANTS_WHITESPACE_CLASS =
  "\\t\\n\\u000b\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const REQ_INSTANTS_WHITESPACE_RE = new RegExp(`^[${REQ_INSTANTS_WHITESPACE_CLASS}]$`);
const REQ_INSTANTS_LEADING_WHITESPACE_RE = new RegExp(`^[${REQ_INSTANTS_WHITESPACE_CLASS}]+`);
const REQ_INSTANTS_TRAILING_WHITESPACE_RE = new RegExp(`[${REQ_INSTANTS_WHITESPACE_CLASS}]+$`);
const REQ_INSTANTS_WHITESPACE_RUN_RE = new RegExp(`[${REQ_INSTANTS_WHITESPACE_CLASS}]+`);
// The cheap pre-check: text without it has no gated occurrence, because
// masking only ever removes matches.
const REQ_INSTANTS_PRECHECK_RE = new RegExp(`created_at[${REQ_INSTANTS_WHITESPACE_CLASS}]*::`, "i");
// `task_fields::all_inline_fields`: `[k:: v]` or `(k:: v)` with any value.
const REQ_INSTANTS_INLINE_FIELD_SOURCE =
  `\\[([A-Za-z][A-Za-z0-9_-]*)[${REQ_INSTANTS_WHITESPACE_CLASS}]*::[${REQ_INSTANTS_WHITESPACE_CLASS}]*([^\\]\\n]*)\\]` +
  `|\\(([A-Za-z][A-Za-z0-9_-]*)[${REQ_INSTANTS_WHITESPACE_CLASS}]*::[${REQ_INSTANTS_WHITESPACE_CLASS}]*([^)\\n]*)\\)`;
const REQ_INSTANTS_GATES = new Map();

function reqInstantsIsWhitespaceChar(character) {
  return typeof character === "string" && REQ_INSTANTS_WHITESPACE_RE.test(character);
}

function reqInstantsTrimEnd(text) {
  return String(text).replace(REQ_INSTANTS_TRAILING_WHITESPACE_RE, "");
}

function reqInstantsTrimStart(text) {
  return String(text).replace(REQ_INSTANTS_LEADING_WHITESPACE_RE, "");
}

// Split one trailing `\r\n` or `\n` off `line`: `{ body, eol }`.
function reqInstantsSplitEol(line) {
  const text = String(line == null ? "" : line);
  if (text.endsWith("\r\n")) return { body: text.slice(0, -2), eol: "\r\n" };
  if (text.endsWith("\n")) return { body: text.slice(0, -1), eol: "\n" };
  return { body: text, eol: "" };
}

// A strict `YYYY-MM-DDTHH:MM` local minute (`parse_strict_local_minute`):
// 16 characters, zero-padded, a capital `T`, hour `00`-`23`, minute
// `00`-`59`, and a real calendar day. Returns the canonical string or null.
// `T00:00` is real midnight, never a "no time" sentinel.
function reqInstantsParseMinute(value) {
  if (typeof value !== "string" || value.length !== 16) return null;
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day > days || Number(match[4]) > 23 || Number(match[5]) > 59) return null;
  return value;
}

// Replace every inline code span with NUL characters, keeping offsets. A
// run of N backticks opens a span that the next run of exactly N backticks
// closes; an unmatched run is literal text. NUL is neither a key
// character, a bracket, nor padding, so masked text never forms or
// completes a field.
function reqInstantsMaskInlineCode(line) {
  const text = String(line == null ? "" : line);
  if (text.indexOf("`") === -1) return text;
  const runLength = (at) => {
    let end = at;
    while (text[end] === "`") end += 1;
    return end - at;
  };
  const masked = text.split("");
  let cursor = 0;
  for (;;) {
    const open = text.indexOf("`", cursor);
    if (open === -1) break;
    const width = runLength(open);
    let search = open + width;
    let closeEnd = null;
    for (;;) {
      const tick = text.indexOf("`", search);
      if (tick === -1) break;
      const run = runLength(tick);
      if (run === width) {
        closeEnd = tick + run;
        break;
      }
      search = tick + run;
    }
    if (closeEnd === null) {
      cursor = open + width;
    } else {
      masked.fill("\0", open, closeEnd);
      cursor = closeEnd;
    }
  }
  return masked.join("");
}

// The occurrence gate `(^|[^A-Za-z0-9_-])key\s*::`, ASCII case-insensitive
// on the key, so `created\s*::` never matches `created_at::`. Group 1 is
// the key as written and group 2 the spacing before `::`.
function reqInstantsGate(key) {
  let gate = REQ_INSTANTS_GATES.get(key);
  if (!gate) {
    const pattern = key
      .split("")
      .map((ch) => (/[A-Za-z]/.test(ch) ? `[${ch.toLowerCase()}${ch.toUpperCase()}]` : ch))
      .join("");
    gate = new RegExp(`(?:^|[^A-Za-z0-9_-])(${pattern})([${REQ_INSTANTS_WHITESPACE_CLASS}]*)::`, "g");
    REQ_INSTANTS_GATES.set(key, gate);
  }
  gate.lastIndex = 0;
  return gate;
}

function reqInstantsGateCount(masked, key) {
  const gate = reqInstantsGate(key);
  let count = 0;
  while (gate.exec(masked) !== null) count += 1;
  return count;
}

// The canonical form of the first gated occurrence of `key` on the masked
// text: a matching bracket pair, ASCII-space padding only, and the
// lowercase key touching `::`. Returns `{ start, end, value }` (`start` is
// the opener, `end` sits just past the closer, the value unparsed) or null.
function reqInstantsCanonicalField(masked, key) {
  const match = reqInstantsGate(key).exec(masked);
  if (match === null) return null;
  const keyStart = match.index + match[0].length - 2 - match[2].length - match[1].length;
  if (match[1] !== key || match[2] !== "") return null;
  const before = masked.slice(0, keyStart).replace(/ +$/, "");
  const opener = before[before.length - 1];
  const close = opener === "[" ? "]" : opener === "(" ? ")" : null;
  if (close === null) return null;
  const valueStart = keyStart + key.length + 2;
  const closeAt = masked.indexOf(close, valueStart);
  if (closeAt === -1) return null;
  return {
    start: before.length - 1,
    end: closeAt + 1,
    value: masked.slice(valueStart, closeAt).replace(/^ +| +$/g, ""),
  };
}

// `collect_done::trailing_block_id_in_line`: the trailing `^anchor` id
// (ASCII letters, digits, `-`) after whitespace or at the start, or null.
function reqInstantsTrailingAnchor(text) {
  const trimmed = reqInstantsTrimEnd(text);
  const start = trimmed.lastIndexOf("^");
  if (start === -1) return null;
  const id = trimmed.slice(start + 1);
  if (!id || !/^[A-Za-z0-9-]+$/.test(id)) return null;
  if (start > 0 && !reqInstantsIsWhitespaceChar(trimmed[start - 1])) return null;
  return id;
}

// `task_reqs::req_head_rest`: the text after a req-shaped line's checkbox
// (a checkbox list item without the global filter token, never a quote
// line), trailing `^anchor` included, or null. Position is not checked.
function reqInstantsHeadRest(line, globalFilter) {
  const text = String(line == null ? "" : line);
  let index = 0;
  while (text[index] === " " || text[index] === "\t") index += 1;
  const after = text.slice(index);
  let markerLength = 0;
  if (after[0] === "-" || after[0] === "*" || after[0] === "+") {
    markerLength = 1;
  } else {
    const ordered = /^[0-9]+[.)]/.exec(after);
    if (!ordered) return null;
    markerLength = ordered[0].length;
  }
  let cursor = index + markerLength;
  const gapStart = cursor;
  while (text[cursor] === " " || text[cursor] === "\t") cursor += 1;
  if (cursor === gapStart) return null;
  const body = text.slice(cursor);
  if (body[0] !== "[") return null;
  const point = body.codePointAt(1);
  if (point === undefined) return null;
  const mark = String.fromCodePoint(point);
  const afterMark = body.slice(1 + mark.length);
  if (afterMark[0] !== "]") return null;
  const afterClose = afterMark.slice(1);
  let rest = "";
  if (afterClose !== "") {
    if (afterClose[0] !== " " && afterClose[0] !== "\t") return null;
    rest = afterClose.replace(/^[ \t]+/, "");
  }
  const filter = globalFilter === undefined ? REQ_INSTANTS_GLOBAL_FILTER : String(globalFilter);
  const trimmed = reqInstantsTrimEnd(reqInstantsTrimStart(rest));
  const tokens = trimmed === "" ? [] : trimmed.split(REQ_INSTANTS_WHITESPACE_RUN_RE);
  if (filter !== "" && tokens.includes(filter)) return null;
  return rest;
}

// Whether `after` (the masked text after a field) is only whitespace, or
// whitespace, one `^anchor`, and whitespace. The caller also refuses a
// field right after a `^anchor` token: there it would break the anchor.
function reqInstantsInTrailingSlot(after) {
  const trimmed = reqInstantsTrimEnd(after);
  if (trimmed === "") return true;
  if (!reqInstantsIsWhitespaceChar(trimmed[0])) return false;
  const anchor = reqInstantsTrailingAnchor(trimmed);
  return anchor !== null && reqInstantsTrimStart(trimmed) === `^${anchor}`;
}

// Judge `text`, the text after a req's checkbox (`isReq`) or a whole line
// that is not req-shaped: `{ found: null }` absent, `{ found: { start,
// end, minute } }` valid, or `{ issue }` the first failing rule.
function reqInstantsJudge(text, isReq) {
  const value = String(text == null ? "" : text);
  if (!REQ_INSTANTS_PRECHECK_RE.test(value)) return { found: null };
  const masked = reqInstantsMaskInlineCode(value);
  const count = reqInstantsGateCount(masked, REQ_INSTANTS_KEY);
  if (count === 0) return { found: null };
  if (count > 1) return { issue: REQ_INSTANTS_ISSUE.duplicate };
  const field = reqInstantsCanonicalField(masked, REQ_INSTANTS_KEY);
  const minute = field !== null && masked[field.start] === "[" ? reqInstantsParseMinute(field.value) : null;
  if (minute === null) return { issue: REQ_INSTANTS_ISSUE.malformed };
  if (!isReq
    || !reqInstantsInTrailingSlot(masked.slice(field.end))
    || reqInstantsTrailingAnchor(masked.slice(0, field.start)) !== null) {
    return { issue: REQ_INSTANTS_ISSUE.misplaced };
  }
  if (reqInstantsGateCount(masked, "created") > 0) return { issue: REQ_INSTANTS_ISSUE.withCreated };
  if (reqInstantsGateCount(masked, "closed_at") > 0) return { issue: REQ_INSTANTS_ISSUE.withClosedAt };
  return { found: { start: field.start, end: field.end, minute } };
}

function reqInstantsResult(judged) {
  if (judged.issue) return { minute: null, issue: judged.issue };
  return { minute: judged.found ? judged.found.minute : null, issue: null };
}

// `req_birth`: resolve the birth minute on one req line, judged on its own
// (a checkbox list item without `#task`, outside a quote; whether its
// structural parent makes it a req is the forest's call). A line that is
// not req-shaped reports any occurrence as `req_time_misplaced`. One
// trailing `\n` or `\r\n` is ignored. Returns `{ minute, issue }`.
function reqBirth(line) {
  const body = reqInstantsSplitEol(line).body;
  const rest = reqInstantsHeadRest(body, REQ_INSTANTS_GLOBAL_FILTER);
  return reqInstantsResult(rest === null ? reqInstantsJudge(body, false) : reqInstantsJudge(rest, true));
}

// `req_birth_in_text`: judge the text after a recognized req's checkbox
// (trailing `^anchor` included); the forest calls this with the vault's own
// global filter already applied. Returns `{ minute, issue }`.
function reqBirthInRest(rest) {
  return reqInstantsResult(reqInstantsJudge(rest, true));
}

// The valid minute in a recognized req's rest, or null.
function reqBirthInText(rest) {
  return reqBirthInRest(rest).minute;
}

// `peel_req_birth`: peel a valid field from a req's node text (checkbox
// and trailing `^anchor` already removed), trimming the space before it.
// Anything else, an invalid field included, comes back unchanged: it is
// what the line says.
function reqBirthPeel(text) {
  const value = String(text == null ? "" : text);
  const judged = reqInstantsJudge(value, true);
  return judged.found ? reqInstantsTrimEnd(value.slice(0, judged.found.start)) : value;
}

// `freshness::remove_ranges_collapsing`: remove each range, collapsing the
// spaces and tabs around it to one space (none at the end).
function reqInstantsRemoveRangesCollapsing(text, ranges) {
  if (!ranges.length) return text;
  const sorted = ranges.slice().sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let output = "";
  let cursor = 0;
  for (const [start, end] of sorted) {
    output = (output + text.slice(cursor, start)).replace(/[ \t]+$/, "");
    let next = end;
    while (text[next] === " " || text[next] === "\t") next += 1;
    if (output !== "" && next < text.length) output += " ";
    cursor = next;
  }
  output += text.slice(cursor);
  if (/^[ \t]*$/.test(text.slice(cursor))) output = output.replace(/[ \t]+$/, "");
  return output;
}

// `task_instants::remove_instant` for the req key: every exact-key field
// outside inline code goes; a field that overlaps a code span stays, so a
// removal never re-pairs backticks.
function reqInstantsRemoveKey(line) {
  const masked = reqInstantsMaskInlineCode(line);
  const pattern = new RegExp(REQ_INSTANTS_INLINE_FIELD_SOURCE, "g");
  const ranges = [];
  let match = pattern.exec(masked);
  while (match !== null) {
    const key = match[1] !== undefined ? match[1] : match[3];
    const start = match.index;
    const end = start + match[0].length;
    if (key === REQ_INSTANTS_KEY && line.slice(start, end) === masked.slice(start, end)) {
      ranges.push([start, end]);
    }
    match = pattern.exec(masked);
  }
  return reqInstantsRemoveRangesCollapsing(line, ranges);
}

// `remove_req_birth`: remove every exact-key `created_at` field outside
// inline code from one req line. One trailing `\n` or `\r\n` is preserved.
function reqBirthRemove(line) {
  const { body, eol } = reqInstantsSplitEol(line);
  return reqInstantsRemoveKey(body) + eol;
}

// `place_req_birth`: write `[created_at:: minute]` in the trailing slot of
// one req line, directly before a trailing `^anchor` or at the end
// (trailing whitespace dropped), after removing every existing occurrence.
// Returns `{ line, changed, refused }`; if the resolver would not accept
// the result with that minute, the input comes back unchanged with
// `refused` set to its code. A `minute` that is not strict is refused as
// malformed. One trailing `\n` or `\r\n` is preserved.
function reqBirthPlace(line, minute) {
  const text = String(line == null ? "" : line);
  const refuse = (code) => ({ line: text, changed: false, refused: code });
  const canonical = reqInstantsParseMinute(minute);
  if (canonical === null) return refuse(REQ_INSTANTS_ISSUE.malformed);
  const { body, eol } = reqInstantsSplitEol(text);
  const field = `[${REQ_INSTANTS_KEY}:: ${canonical}]`;
  const trimmed = reqInstantsTrimEnd(reqInstantsRemoveKey(body));
  const anchor = reqInstantsTrailingAnchor(trimmed);
  let candidate = `${trimmed} ${field}`;
  if (anchor !== null) {
    const anchorStart = trimmed.length - anchor.length - 1;
    candidate = `${reqInstantsTrimEnd(trimmed.slice(0, anchorStart))} ${field} ${trimmed.slice(anchorStart)}`;
  }
  const judged = reqBirth(candidate);
  if (judged.issue) return refuse(judged.issue);
  // The field never lands inside inline code and always carries the minute
  // it was asked for; refuse rather than write if that ever stops holding.
  if (judged.minute !== canonical) return refuse(REQ_INSTANTS_ISSUE.misplaced);
  candidate += eol;
  return { line: candidate, changed: candidate !== text, refused: null };
}

// `note_stamp::is_birth_minute`: true iff `minute` is exactly the known
// `birth` minute. An unknown birth never matches.
function reqBirthIsSameMinute(birth, minute) {
  return reqInstantsParseMinute(birth) !== null && birth === minute;
}

// `task_instants::is_recurring_line`: a gated `repeat` occurrence outside
// inline code. A head under a recurring owner is never stamped.
function reqBirthIsRecurringLine(line) {
  return reqInstantsGateCount(reqInstantsMaskInlineCode(line), "repeat") > 0;
}

// Whether the head line carries any gated `created_at` occurrence outside
// inline code, valid or not.
function reqInstantsCarriesCandidate(line) {
  return reqInstantsGateCount(reqInstantsMaskInlineCode(line), REQ_INSTANTS_KEY) > 0;
}

// `req_birth_stamp`, the write gate for one newly created req head with the
// gesture's minute M:
// 1. a head written in its owner's creation session stays plain;
// 2. a head under a recurring (`[repeat::]`) owner stays plain;
// 3. a head that already carries any `created_at` occurrence keeps its
//    bytes (a writer adds the field, it never rewrites one);
// 4. a known `reference` (the structural parent's effective birth minute,
//    `reqBirthReferenceMinute`) equal to M keeps the head plain;
// 5. otherwise `[created_at:: M]` is placed once through `reqBirthPlace`;
//    a refusal keeps the head plain.
// `head` is the head line, optionally followed by the subtree the same
// gesture writes under it. Only the head line is gated: children inherit
// its birth and every character after the first line break is kept.
function reqBirthStamp(head, minute, reference, ownerRecurring, inCreationSession) {
  const text = String(head == null ? "" : head);
  const newline = text.indexOf("\n");
  const split = newline === -1 ? text.length : newline + 1;
  const headLine = text.slice(0, split);
  if (inCreationSession
    || ownerRecurring
    || reqInstantsCarriesCandidate(reqInstantsSplitEol(headLine).body)
    || reqBirthIsSameMinute(reference, minute)) {
    return text;
  }
  const placed = reqBirthPlace(headLine, minute);
  return placed.refused ? text : placed.line + text.slice(split);
}

// Resolve a write parent through the same physical index as the forest.
// A checkbox in a fence can look like a task (even with a real task's ID)
// but cannot supply a birth minute or authorize a stamp.
function reqInstantsParentOwner(markdown, rows, parentIndex) {
  if (!markdown.live[parentIndex]) return null;
  if (markdown.tasks.has(parentIndex)) return parentIndex;
  const parent = rows.find((row) => row && row.lineIndex === parentIndex);
  const owner = parent && parent.ownerLine - 1;
  return markdown.tasks.has(owner) ? owner : null;
}

// A forest row's 0-based structural parent req line, or null for the owner.
// Rows carry `parentIndex` (RQ twin, bob-ledger-tools) or a 1-based
// `parent`.
function reqInstantsParentIndex(row) {
  if (Number.isInteger(row.parentIndex)) return row.parentIndex;
  return Number.isInteger(row.parent) ? row.parent - 1 : null;
}

// `req_reference_minute`: R for a new req head whose structural parent is
// the req at 0-based `parentIndex` (null when the parent is the owner
// task): the parent's effective birth minute, ending at `ownerBirth` (the
// owner's valid `created_at`). `rows` are forest rows with `lineIndex` and
// `createdAt`; a parent line that is not a row is unknown (null).
function reqBirthReferenceMinute(rows, ownerBirth, parentIndex) {
  const list = Array.isArray(rows) ? rows : [];
  let cursor = Number.isInteger(parentIndex) ? parentIndex : null;
  let guard = 0;
  while (cursor !== null && guard <= list.length) {
    guard += 1;
    const line = cursor;
    const node = list.find((row) => row && row.lineIndex === line);
    if (!node) return null;
    if (reqInstantsParseMinute(node.createdAt) !== null) return node.createdAt;
    cursor = reqInstantsParentIndex(node);
  }
  return reqInstantsParseMinute(ownerBirth);
}

// `req_effective_birth`: a req's own valid `createdAt`, else its structural
// parent's effective birth minute, ending at `ownerBirth`. A plain req was
// born with its parent. A line that is not a row is unknown (null).
function reqBirthEffective(rows, ownerBirth, lineIndex) {
  const list = Array.isArray(rows) ? rows : [];
  const node = list.find((row) => row && row.lineIndex === lineIndex);
  if (!node) return null;
  if (reqInstantsParseMinute(node.createdAt) !== null) return node.createdAt;
  return reqBirthReferenceMinute(list, ownerBirth, reqInstantsParentIndex(node));
}
