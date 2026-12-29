// --- Task requirements twin (RQ), part 1: lines, managed lines, task scan --
// Twin of the bob-cli helpers `src/native/task_reqs.rs` reads
// (`capture::{line_spans, list_item_body}`,
// `markdown::MarkdownIndex` through the standalone `task-fences-twin.js`, the
// `note_tasks` scan, `collect_done::trailing_block_id_in_line`, and the
// managed-line and drawer-title predicates). Rust is the authority: the
// shared RQ vectors in `scripts/fixtures/task_reqs/` are copied byte for byte
// from bob-cli, and a behavior difference is a twin bug.
//
// The RQ twin is two fragments (this one and `task-reqs-twin.js`). Both are
// plugin-agnostic and copied byte for byte into every plugin that
// recognizes requirement lines: pure functions and constants only (no
// `this`, no Obsidian or CodeMirror, no clock, no plugin helpers).
// Update bob-cli first, then this file, then its copies.
//
// Text offsets are UTF-16 code units (the editor's unit); indentation
// comparisons that Rust makes in UTF-8 bytes use `taskReqUtf8Length` so
// they agree.

const TASK_REQ_MAX_DEPTH = 16;
const TASK_REQ_GLOBAL_FILTER = "#task";
// Rust `char::is_whitespace` (Unicode White_Space); JS `\s` differs on
// U+0085 and U+FEFF, so the twin never uses `\s` or `String#trim`.
const TASK_REQ_WHITESPACE_CLASS =
  "\\t\\n\\u000b\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const TASK_REQ_WHITESPACE_RE = new RegExp(`^[${TASK_REQ_WHITESPACE_CLASS}]$`);
const TASK_REQ_LEADING_WHITESPACE_RE = new RegExp(`^[${TASK_REQ_WHITESPACE_CLASS}]+`);
const TASK_REQ_TRAILING_WHITESPACE_RE = new RegExp(`[${TASK_REQ_WHITESPACE_CLASS}]+$`);
const TASK_REQ_WHITESPACE_RUN_RE = new RegExp(`[${TASK_REQ_WHITESPACE_CLASS}]+`);
const TASK_REQ_NONBLANK_RE = new RegExp(`[^${TASK_REQ_WHITESPACE_CLASS}]`);
const TASK_REQ_INLINE_FIELD_RE = new RegExp(
  `\\[[A-Za-z][A-Za-z0-9_-]*::[${TASK_REQ_WHITESPACE_CLASS}]*[^\\]]*\\]`,
  "g",
);
// `task_status_hooks::parse_tasks_settings` defaults; configured statuses
// are layered on top, unknown symbols read as TODO.
const TASK_REQ_DEFAULT_STATUS_TYPES = Object.freeze({
  " ": "TODO",
  x: "DONE",
  X: "DONE",
  "/": "IN_PROGRESS",
  "*": "ON_HOLD",
  "-": "CANCELLED",
});
const TASK_REQ_DEPENDS_ON_EMOJI = ["⛓️", "⛓", "\u{1f517}"];
const TASK_REQ_DEPENDS_ON_LABELS = ["DEPENDS ON", "DEPENDENCIES"];
const TASK_REQ_BLOCKS_EMOJI = ["\u{1f9f1}", "\u{1f6a7}", "⛓️", "⛓"];
const TASK_REQ_BLOCKS_LABELS = ["BLOCKS", "BLOCKING"];
const TASK_REQ_MOVED_EMOJI = "\u{1f9f1}";
const TASK_REQ_RELATION_EMOJI = ["\u{1faa2}", "\u{1f517}"];
const TASK_REQ_LINKS_LABELS = ["LINKS", "LINKS TO"];
const TASK_REQ_LINKED_FROM_LABELS = ["LINKED FROM", "BACKLINKS"];
const TASK_REQ_SCHEDULE_LOG_EMOJI = "\u{1f5d3}️";
const TASK_REQ_WORK_LOG_EMOJI = "\u{1f6e0}️";
const TASK_REQ_ROTTEN_LOG_EMOJI = "\u{1f940}";
const TASK_REQ_REOPEN_LOG_EMOJI = "\u{1f4ec}";
const TASK_REQ_AGENT_LOG_EMOJI = "\u{1f916}";
const TASK_REQ_MANAGED_LOG_LABELS = [
  ["SCHEDULE LOG", "schedule"],
  ["Schedule log", "schedule"],
  ["WORK LOG", "work"],
  ["Work log", "work"],
  ["ROTTEN LOG", "rotten"],
  ["Rotten log", "rotten"],
  ["REOPEN LOG", "reopen"],
  ["Reopen log", "reopen"],
  ["AGENT LOG", "agent"],
  ["Agent log", "agent"],
];
// `gmail::config::DEFAULT_FOLDER`: the mail-note folder the pure wire rule
// matches under. Threaded through `taskReqOptions` like bob-cli's
// `NoteTaskSettings::gmail_folder`.
const TASK_REQ_DEFAULT_GMAIL_FOLDER = "mail";

// --- Text primitives ------------------------------------------------------

function taskReqIsWhitespaceChar(character) {
  return typeof character === "string" && TASK_REQ_WHITESPACE_RE.test(character);
}

function taskReqIsBlank(text) {
  return !TASK_REQ_NONBLANK_RE.test(String(text));
}

function taskReqTrimStart(text) {
  return String(text).replace(TASK_REQ_LEADING_WHITESPACE_RE, "");
}

function taskReqTrimEnd(text) {
  return String(text).replace(TASK_REQ_TRAILING_WHITESPACE_RE, "");
}

function taskReqTrim(text) {
  return taskReqTrimEnd(taskReqTrimStart(text));
}

function taskReqSplitWhitespace(text) {
  const trimmed = taskReqTrim(text);
  return trimmed === "" ? [] : trimmed.split(TASK_REQ_WHITESPACE_RUN_RE);
}

// The leading Unicode whitespace of a line (`capture::leading_whitespace`).
function taskReqLeadingWhitespace(text) {
  const match = TASK_REQ_LEADING_WHITESPACE_RE.exec(String(text));
  return match ? match[0] : "";
}

// UTF-8 byte length, for the indentation comparisons Rust makes in bytes.
function taskReqUtf8Length(text) {
  let length = 0;
  for (const character of String(text)) {
    const point = character.codePointAt(0);
    length += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  }
  return length;
}

// `capture::leading_spaces_or_tabs_len`.
function taskReqIndentLength(text) {
  const value = String(text);
  let index = 0;
  while (index < value.length && (value[index] === " " || value[index] === "\t")) index += 1;
  return index;
}

function taskReqIsAsciiDigit(character) {
  return typeof character === "string" && character.length === 1 && character >= "0" && character <= "9";
}

function taskReqIsAsciiWhitespace(character) {
  return character === " " || character === "\t" || character === "\n" || character === "\f" || character === "\r";
}

// `capture::line_spans`: physical lines without their `\n` / `\r\n`, each
// with the offset just past its ending.
function taskReqLineSpans(contents) {
  const text = String(contents == null ? "" : contents);
  const spans = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline + 1;
    let line = text.slice(start, newline === -1 ? end : newline);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    spans.push({ start, end, text: line });
    start = end;
  }
  return spans;
}

// `capture::list_marker_len`.
function taskReqListMarkerLength(afterIndent) {
  const first = afterIndent[0];
  if (first === "-" || first === "*" || first === "+") return 1;
  if (!taskReqIsAsciiDigit(first)) return null;
  let digits = 0;
  while (taskReqIsAsciiDigit(afterIndent[digits])) digits += 1;
  const next = afterIndent[digits];
  return next === "." || next === ")" ? digits + 1 : null;
}

// `capture::list_item_body` with its position: only list markers followed by
// spaces or tabs count.
function taskReqListItem(line) {
  const text = String(line == null ? "" : line);
  const indent = taskReqIndentLength(text);
  const afterIndent = text.slice(indent);
  const markerLength = taskReqListMarkerLength(afterIndent);
  if (markerLength === null) return null;
  const afterMarker = afterIndent.slice(markerLength);
  const gap = taskReqIndentLength(afterMarker);
  if (gap === 0) return null;
  const bodyFrom = indent + markerLength + gap;
  return { body: text.slice(bodyFrom), bodyFrom, indent };
}

function taskReqListItemBody(line) {
  const item = taskReqListItem(line);
  return item ? item.body : null;
}

// `task_status_hooks::after_list_marker`: the index just past the marker
// when an ASCII whitespace byte follows it.
function taskReqAfterListMarker(line, index) {
  const character = line[index];
  if (character === "-" || character === "*" || character === "+") {
    return taskReqIsAsciiWhitespace(line[index + 1]) ? index + 1 : null;
  }
  let digits = 0;
  while (taskReqIsAsciiDigit(line[index + digits])) digits += 1;
  if (digits === 0) return null;
  const after = line[index + digits];
  if (after !== "." && after !== ")") return null;
  return taskReqIsAsciiWhitespace(line[index + digits + 1]) ? index + digits + 1 : null;
}

function taskReqFencedLines(lines, start, end) {
  const range = end < lines.length ? lines.slice(0, end) : lines;
  return taskMarkdownIndex(range, null, start || undefined).fenced;
}

function taskReqFrontmatterEnd(lines) {
  return taskFenceFrontmatterEnd(lines);
}

// `collect_done::trailing_block_id_in_line`.
function taskReqTrailingBlockId(text) {
  const trimmed = taskReqTrimEnd(text);
  const start = trimmed.lastIndexOf("^");
  if (start === -1) return null;
  const id = trimmed.slice(start + 1);
  if (!id || !/^[A-Za-z0-9-]+$/.test(id)) return null;
  if (start > 0 && !taskReqIsWhitespaceChar(trimmed[start - 1])) return null;
  return id;
}

// --- Managed lines and drawer titles ---------------------------------------

// The shared head of the Depends-On, Blocks, and relation parsers: list
// marker, optional tolerated emoji, `**LABEL**` with an optional colon.
// Every recognized label is a managed line, malformed or not.
function taskReqManagedHeader(line, emojis, labels) {
  const text = String(line);
  const markerEnd = taskReqAfterListMarker(text, taskReqIndentLength(text));
  if (markerEnd === null) return null;
  let rest = taskReqTrimStart(text.slice(markerEnd));
  for (const emoji of emojis) {
    if (rest.startsWith(emoji)) {
      rest = taskReqTrimStart(rest.slice(emoji.length));
      break;
    }
  }
  if (!rest.startsWith("**")) return null;
  const body = rest.slice(2);
  const close = body.indexOf("**");
  if (close === -1) return null;
  const raw = body.slice(0, close);
  const label = raw.endsWith(":") ? raw.slice(0, -1) : raw;
  if (!labels.includes(label)) return null;
  let after = body.slice(close + 2);
  if (after.startsWith(":")) after = after.slice(1);
  return { label, malformed: after !== "" && after[0] !== " " && after[0] !== "\t" };
}

function taskReqIsDependencyLine(line) {
  return taskReqManagedHeader(line, TASK_REQ_DEPENDS_ON_EMOJI, TASK_REQ_DEPENDS_ON_LABELS) !== null;
}

function taskReqIsBlocksLine(line) {
  return taskReqManagedHeader(line, TASK_REQ_BLOCKS_EMOJI, TASK_REQ_BLOCKS_LABELS) !== null;
}

// MOVED is a managed frozen record only in its writer glyph-and-label form.
// A user drawer titled “Moved” remains an ordinary drawer.
function taskReqIsMovedLine(line) {
  const text = String(line);
  const markerEnd = taskReqAfterListMarker(text, taskReqIndentLength(text));
  if (markerEnd === null) return false;
  return new RegExp(`^[ \\t]*${TASK_REQ_MOVED_EMOJI}[ \\t]+\\*\\*MOVED:\\*\\*`, "u")
    .test(taskReqTrimStart(text.slice(markerEnd)));
}

// A malformed relation header reads as both a LINKS and a LINKED FROM line,
// as `task_relations::parse_header` returns `Err` before the kind check.
function taskReqRelationHeader(line) {
  return taskReqManagedHeader(
    line,
    TASK_REQ_RELATION_EMOJI,
    TASK_REQ_LINKS_LABELS.concat(TASK_REQ_LINKED_FROM_LABELS),
  );
}

function taskReqIsLinksLine(line) {
  const header = taskReqRelationHeader(line);
  return header !== null && (header.malformed || TASK_REQ_LINKS_LABELS.includes(header.label));
}

function taskReqIsLinkedFromLine(line) {
  const header = taskReqRelationHeader(line);
  return header !== null && (header.malformed || TASK_REQ_LINKED_FROM_LABELS.includes(header.label));
}

// `task_dependencies::is_managed_link_line`.
function taskReqIsManagedLinkLine(line) {
  return taskReqIsDependencyLine(line) || taskReqIsBlocksLine(line) || taskReqIsMovedLine(line) || taskReqRelationHeader(line) !== null;
}

function taskReqIsSubprojectsLine(line) {
  const text = String(line);
  const markerEnd = taskReqAfterListMarker(text, taskReqIndentLength(text));
  if (markerEnd === null) return false;
  let body = taskReqTrimStart(text.slice(markerEnd));
  if (body.startsWith("\u{1f9e9}")) body = taskReqTrimStart(body.slice("\u{1f9e9}".length));
  return body.includes("**Sub-projects:**") || body.includes("**Sub-projects**");
}

function taskReqIsCancelLog(line) {
  const text = String(line);
  const markerEnd = taskReqAfterListMarker(text, taskReqIndentLength(text));
  if (markerEnd === null) return false;
  const body = taskReqTrimStart(text.slice(markerEnd));
  return body.startsWith("❌") && body.includes("CANCEL LOG");
}

// --- The answer row (`task_answer.rs`, `docs/task-anatomy.md` §Answer rows) --

const TASK_ANSWER_MARKER_RE = /^\u{1f170}\ufe0f?[ \t]*\*\*ANSWER:\*\*[ \t]*/u;

// The marker's UTF-16 range in `line`, `{from, to}`: from the emoji through
// the label and the blanks after it. Null for any other line. Only a direct
// child of a task is an answer; the same text anywhere deeper is a note.
function taskAnswerMarkerRange(line) {
  const text = String(line == null ? "" : line);
  const body = taskReqListItemBody(text);
  const marker = body === null ? null : TASK_ANSWER_MARKER_RE.exec(body);
  if (!marker) return null;
  const from = text.length - body.length;
  return { from, to: from + marker[0].length };
}

function taskAnswerIsLine(line) {
  return taskAnswerMarkerRange(line) !== null;
}

// The direct children that stay above the managed links: the Cancel Log and
// the answer. Link writers land after them.
function taskAnswerLeadsManagedLinks(line) {
  return taskReqIsCancelLog(line) || taskAnswerIsLine(line);
}

function taskReqManagedLogLabel(rest) {
  if (!rest.startsWith("**")) return null;
  const afterOpen = rest.slice(2);
  for (const [label, kind] of TASK_REQ_MANAGED_LOG_LABELS) {
    if (!afterOpen.startsWith(label)) continue;
    let afterLabel = afterOpen.slice(label.length);
    if (afterLabel.startsWith(":")) afterLabel = afterLabel.slice(1);
    if (!afterLabel.startsWith("**")) continue;
    if (/^[ \t]*$/.test(afterLabel.slice(2))) return kind;
  }
  return null;
}

function taskReqStripLogEmoji(rest, emoji, optionalVariation) {
  if (!rest.startsWith(emoji)) return null;
  let after = rest.slice(emoji.length);
  if (optionalVariation && after.startsWith("️")) after = after.slice(1);
  const gap = taskReqIndentLength(after);
  return gap > 0 ? after.slice(gap) : null;
}

// `capture::parse_managed_task_log_marker`: `schedule`, `work`, `rotten`,
// `reopen`, `agent`, or null. A present emoji must agree with the label.
// Cancel Log is separate.
function taskReqManagedLogKind(line) {
  const rest = taskReqListItemBody(line);
  if (rest === null) return null;
  const pairs = [
    [TASK_REQ_SCHEDULE_LOG_EMOJI, "schedule", false],
    [TASK_REQ_WORK_LOG_EMOJI, "work", false],
    [TASK_REQ_ROTTEN_LOG_EMOJI, "rotten", true],
    [TASK_REQ_REOPEN_LOG_EMOJI, "reopen", false],
    [TASK_REQ_AGENT_LOG_EMOJI, "agent", false],
  ];
  for (const [emoji, expected, optionalVariation] of pairs) {
    const after = taskReqStripLogEmoji(rest, emoji, optionalVariation);
    if (after !== null) {
      const kind = taskReqManagedLogLabel(after);
      return kind === expected ? kind : null;
    }
  }
  return taskReqManagedLogLabel(rest);
}

// The configured Gmail folder, defaulting to `gmail::config::DEFAULT_FOLDER`.
// An empty folder reaches `taskReqIsGmailWireBullet` as-is and never matches.
function taskReqGmailFolder(value) {
  return typeof value === "string" ? value : TASK_REQ_DEFAULT_GMAIL_FOLDER;
}

// `gmail::sync::scan::link_only_bullet`: the inner text of a bullet that
// holds exactly one wikilink. Only `-`, `*`, `+` bullets count, and the
// marker must be followed by a space or tab.
function taskReqLinkOnlyBullet(line) {
  const text = String(line == null ? "" : line);
  const trimmed = taskReqTrimStart(text);
  const marker = trimmed[0];
  if (marker !== "-" && marker !== "*" && marker !== "+") return null;
  const after = trimmed.slice(1);
  if (after === "" || (after[0] !== " " && after[0] !== "\t")) return null;
  const content = taskReqTrim(after);
  if (!content.startsWith("[[") || !content.endsWith("]]")) return null;
  const inner = content.slice(2, -2);
  return !inner.includes("[[") && !inner.includes("]]") ? inner : null;
}

// `gmail::sync::scan::link_target`: the note a wikilink's inner text points
// at. The alias, any `#heading` or `#^block` subpath, a table-escaped pipe,
// and a vault-root `/` are dropped. Same-note links name no other note.
function taskReqWikilinkTarget(inner) {
  const beforePipe = String(inner).split("|")[0];
  const unescaped = beforePipe.endsWith("\\") ? beforePipe.slice(0, -1) : beforePipe;
  const beforeHash = unescaped.split("#")[0];
  const trimmed = taskReqTrim(beforeHash);
  const rooted = trimmed.startsWith("/") ? trimmed.slice(1) : trimmed;
  const target = taskReqTrim(rooted);
  return target === "" ? null : target;
}

// `task_children::is_gmail_wire_bullet_in_folder`: a direct link-only child
// whose single wikilink target sits under the Gmail folder. The pure rule
// knows the canonical writer form; a hand-written basename link the folder
// cannot see stays an honest note.
function taskReqIsGmailWireBullet(line, gmailFolder) {
  const folder = typeof gmailFolder === "string" ? gmailFolder : TASK_REQ_DEFAULT_GMAIL_FOLDER;
  if (folder === "") return false;
  const inner = taskReqLinkOnlyBullet(line);
  if (inner === null) return false;
  const target = taskReqWikilinkTarget(inner);
  if (target === null) return false;
  return target.startsWith(`${folder}/`);
}

// Body-shape compatibility name; context-aware readers call the shared
// `recognize_drawer_header` adapter before treating this as a drawer.
function taskReqIsDrawerTitle(title) {
  return drawer_body_title(title) !== null;
}

// `capture_drawers::drawer_key`: whitespace collapsed, Unicode uppercase.
function taskReqDrawerKey(title) {
  return drawer_key(title);
}

// Lines that can never be a req or a req parent by shape: drawer titles,
// managed link/log lines, and Gmail wire bullets.
function taskReqIsStructuralContainer(line, gmailFolder) {
  const body = taskReqListItemBody(line);
  if (body !== null && taskReqIsDrawerTitle(taskReqTrim(body))) return true;
  return taskReqIsSubprojectsLine(line)
    || taskReqIsManagedLinkLine(line)
    || taskReqIsCancelLog(line)
    || taskReqManagedLogKind(line) !== null
    || taskReqIsGmailWireBullet(line, gmailFolder);
}

// --- Note document and task scan --------------------------------------------

function taskReqOptions(options) {
  const source = options && typeof options === "object" ? options : {};
  const globalFilter = typeof source.globalFilter === "string" ? source.globalFilter : TASK_REQ_GLOBAL_FILTER;
  const statusTypes = Object.assign({}, TASK_REQ_DEFAULT_STATUS_TYPES, source.statusTypes || {});
  return { globalFilter, statusTypes, gmailFolder: taskReqGmailFolder(source.gmailFolder) };
}

function taskReqStatusType(statusSymbol, options) {
  const type = options.statusTypes[statusSymbol];
  return typeof type === "string" ? type : "TODO";
}

function taskReqStatusIsOpen(statusType) {
  return statusType === "TODO" || statusType === "IN_PROGRESS" || statusType === "ON_HOLD";
}

// One parsed note: spans plus per-line facts the readers share.
function taskReqDocument(contents) {
  const text = String(contents == null ? "" : contents);
  const spans = taskReqLineSpans(text);
  const texts = spans.map((span) => span.text);
  const bodies = texts.map((line) => taskReqListItemBody(line));
  return {
    contents: text,
    spans,
    texts,
    bodies,
    indents: texts.map((line) => taskReqIndentLength(line)),
    blank: texts.map((line) => taskReqIsBlank(line)),
    memo: new Map(),
  };
}

function taskReqDocMemo(doc, key, build) {
  if (!doc.memo.has(key)) doc.memo.set(key, build());
  return doc.memo.get(key);
}

// One physical scan per document and filter. A fence has one parent on
// its opener, and none of its payload can become a parent.
function taskReqMarkdown(doc, filter = TASK_REQ_GLOBAL_FILTER) {
  return taskReqDocMemo(doc, `markdown:${filter}`, () => taskMarkdownIndex(doc.texts, filter));
}

function taskReqDocParent(doc, childIndex) {
  return taskReqMarkdown(doc).parents[childIndex] ?? null;
}

function taskReqDocListFenced(doc) {
  return taskReqMarkdown(doc).fenced;
}

// `note_tasks::clean_description`.
function taskReqCleanDescription(body, globalFilter, blockId) {
  let withoutBlock = String(body);
  if (blockId != null) {
    const trimmed = taskReqTrimEnd(withoutBlock);
    const suffix = `^${blockId}`;
    if (trimmed.endsWith(suffix)) withoutBlock = trimmed.slice(0, trimmed.length - suffix.length);
  }
  const tokens = taskReqSplitWhitespace(withoutBlock.replace(TASK_REQ_INLINE_FIELD_RE, " "));
  const out = [];
  let previousDroppedFilter = false;
  for (const token of tokens) {
    if (globalFilter !== "" && token === globalFilter) {
      previousDroppedFilter = true;
      continue;
    }
    if (previousDroppedFilter && token.replace(/[A-Z]/g, (letter) => letter.toLowerCase()) === "#ref") {
      previousDroppedFilter = false;
      continue;
    }
    previousDroppedFilter = false;
    out.push(token);
  }
  return out.join(" ");
}

// `note_tasks::scan`, reduced to what the requirement and layout readers
// use. Tasks come back in document order. The physical index counts each
// fence as one child row but keeps its entire span in the task extent.
function taskReqScanIn(doc, options) {
  return taskReqDocMemo(doc, `scan:${options.globalFilter}:${JSON.stringify(options.statusTypes)}`, () => {
    const tasks = [];
    for (const [lineIndex, parsed] of taskReqMarkdown(doc, options.globalFilter).tasks) {
      const blockId = taskReqTrailingBlockId(doc.texts[lineIndex]);
      const statusType = taskReqStatusType(parsed.statusSymbol, options);
      tasks.push({
        lineIndex,
        indentation: parsed.indentation,
        statusSymbol: parsed.statusSymbol,
        statusType,
        open: taskReqStatusIsOpen(statusType),
        description: taskReqCleanDescription(parsed.body, options.globalFilter, blockId),
        blockId,
        childCount: parsed.childCount,
        blockEnd: doc.spans[parsed.lastIndex].end,
      });
    }
    return tasks;
  });
}

function taskReqNoteTasks(contents, options) {
  return taskReqScanIn(taskReqDocument(contents), taskReqOptions(options));
}
