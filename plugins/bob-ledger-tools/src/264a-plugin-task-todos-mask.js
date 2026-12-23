// --- Task TODOs: inline exclusions for one physical line --------------------
// Pure twin of bob-cli `src/native/task_todos/mask.rs` (contract
// `docs/task-todos.md`). A TODO inside code, a comment, a link, a URL, an
// inline field, or struck text is not a marker. A masked line keeps the raw
// line beside a copy of the same length whose excluded characters are
// overwritten, so every offset is an offset in the source. The passes and
// their order are part of the contract: change them only with bob-cli's
// vectors. Offsets here are UTF-16, the unit CodeMirror and the DOM use; the
// vectors store UTF-8 bytes and the vector driver converts.

const TASK_TODO_WORD = "TODO";
// Excluded text that still reads as text: code, links, embeds, and URLs.
const TASK_TODO_OPAQUE = "\u0000";
// Excluded text nobody reads: comments, fields, and the block ID.
const TASK_TODO_HIDDEN = "\u0001";
// A backslash escape: ordinary text that opens and closes nothing.
const TASK_TODO_INERT = "\u0002";
const TASK_TODO_STRUCK = "\u0003";

const TASK_TODO_HTML_OPEN = "<!--";
const TASK_TODO_HTML_CLOSE = "-->";
const TASK_TODO_PERCENT = "%%";
const TASK_TODO_ESCAPE_RE = /^\\[!-/:-@[-`{-~]/;
const TASK_TODO_BLANK_ENDS_RE = /^[\p{White_Space}\u0001]+|[\p{White_Space}\u0001]+$/gu;

// The comment still open at the end of a line is its closing token, or null.
function taskTodoCommentTouches(comment, line) {
  return (
    comment !== null ||
    line.includes(TASK_TODO_PERCENT) ||
    line.includes(TASK_TODO_HTML_OPEN)
  );
}

// A stronger exclusion is never weakened, so a comment inside struck text
// stays hidden.
function taskTodoFill(masked, from, to, code) {
  const kept = code === TASK_TODO_OPAQUE ? /[^\u0001\u0003]/g : /[^\u0001]/g;
  masked.work =
    masked.work.slice(0, from) +
    masked.work.slice(from, to).replace(kept, code) +
    masked.work.slice(to);
}

function taskTodoRunLength(text, at, character) {
  let end = at;
  while (text[end] === character) end += 1;
  return end - at;
}

// The end of the next backtick run of exactly `width`, from `at`, or -1.
function taskTodoCodeClose(text, at, width) {
  let cursor = text.indexOf("`", at);
  while (cursor !== -1) {
    const run = taskTodoRunLength(text, cursor, "`");
    if (run === width) return cursor + run;
    cursor = text.indexOf("`", cursor + run);
  }
  return -1;
}

// Code spans and comments, whichever opens first, plus backslash escapes.
// Only a comment continues on the next line: returns the one left open.
function taskTodoMaskCodeAndComments(masked, comment) {
  const { line } = masked;
  let at = 0;
  if (comment !== null) {
    const end = line.indexOf(comment);
    if (end === -1) {
      taskTodoFill(masked, 0, line.length, TASK_TODO_HIDDEN);
      return comment;
    }
    at = end + comment.length;
    taskTodoFill(masked, 0, at, TASK_TODO_HIDDEN);
  }
  while (at < line.length) {
    const character = line[at];
    if (character === "\\" && TASK_TODO_ESCAPE_RE.test(line.slice(at, at + 2))) {
      taskTodoFill(masked, at, at + 2, TASK_TODO_INERT);
      at += 2;
      continue;
    }
    if (character === "`") {
      const run = taskTodoRunLength(line, at, "`");
      const end = taskTodoCodeClose(line, at + run, run);
      if (end === -1) {
        at += run;
      } else {
        taskTodoFill(masked, at, end, TASK_TODO_OPAQUE);
        at = end;
      }
      continue;
    }
    const open = line.startsWith(TASK_TODO_PERCENT, at)
      ? TASK_TODO_PERCENT
      : line.startsWith(TASK_TODO_HTML_OPEN, at)
        ? TASK_TODO_HTML_OPEN
        : null;
    if (open === null) {
      at += 1;
      continue;
    }
    const close = open === TASK_TODO_PERCENT ? TASK_TODO_PERCENT : TASK_TODO_HTML_CLOSE;
    const found = line.indexOf(close, at + open.length);
    if (found === -1) {
      taskTodoFill(masked, at, line.length, TASK_TODO_HIDDEN);
      return close;
    }
    taskTodoFill(masked, at, found + close.length, TASK_TODO_HIDDEN);
    at = found + close.length;
  }
  return null;
}

// `collect_done::trailing_block_id_in_line`: the last thing on the line, and
// on its own. Returns its `^` offset and end, or null.
function taskTodoTrailingBlockId(line) {
  const end = line.replace(/\p{White_Space}+$/u, "").length;
  const start = line.lastIndexOf("^", end - 1);
  if (end === 0 || start === -1) return null;
  if (!/^[A-Za-z0-9-]+$/.test(line.slice(start + 1, end))) return null;
  if (start > 0 && !/\p{White_Space}/u.test(line[start - 1])) return null;
  return { from: start, to: end, id: line.slice(start + 1, end) };
}

// `daily_headline::markdown_link_span`: labels may nest brackets, and
// destinations may hold balanced parentheses and backslash escapes.
function taskTodoMarkdownLink(text, start) {
  const balanced = (from, open, close) => {
    let depth = 0;
    for (let at = from; at < text.length; at += 1) {
      const character = text[at];
      if (character === "\\") at += 1;
      else if (character === open) depth += 1;
      else if (character === close) {
        if (depth === 0) return at;
        depth -= 1;
      }
    }
    return -1;
  };
  const labelEnd = balanced(start + 1, "[", "]");
  if (labelEnd === -1 || text[labelEnd + 1] !== "(") return null;
  const close = balanced(labelEnd + 2, "(", ")");
  return close === -1 ? null : { labelEnd, end: close + 1 };
}

// An embed's `!` belongs to the embed.
function taskTodoWithBang(masked, open) {
  return open > 0 && masked.work[open - 1] === "!" ? open - 1 : open;
}

function taskTodoMaskLinks(masked) {
  for (let at = 0; ; ) {
    const open = masked.work.indexOf("[[", at);
    const close = open === -1 ? -1 : masked.work.indexOf("]]", open + 2);
    if (close === -1) break;
    at = close + 2;
    taskTodoFill(masked, taskTodoWithBang(masked, open), at, TASK_TODO_OPAQUE);
  }
  for (let at = 0; ; ) {
    const open = masked.work.indexOf("[", at);
    if (open === -1) break;
    const link = taskTodoMarkdownLink(masked.work, open);
    at = link ? link.end : open + 1;
    if (link) taskTodoFill(masked, taskTodoWithBang(masked, open), at, TASK_TODO_OPAQUE);
  }
}

// The end of the inline field that opens at `at` (`[key:: value]` or
// `(key:: value)`, same-shape brackets balanced inside), or -1.
function taskTodoFieldEnd(text, at) {
  const open = text[at];
  const close = open === "[" ? "]" : ")";
  const key = /^[A-Za-z][A-Za-z0-9_-]*::/.exec(text.slice(at + 1));
  if (!key) return -1;
  let depth = 0;
  for (let cursor = at + 1 + key[0].length; cursor < text.length; cursor += 1) {
    if (text[cursor] === open) depth += 1;
    else if (text[cursor] === close) {
      if (depth === 0) return cursor + 1;
      depth -= 1;
    }
  }
  return -1;
}

function taskTodoMaskFields(masked) {
  const opener = /[[(]/g;
  for (let match = opener.exec(masked.work); match; match = opener.exec(masked.work)) {
    const end = taskTodoFieldEnd(masked.work, match.index);
    if (end === -1) continue;
    taskTodoFill(masked, match.index, end, TASK_TODO_HIDDEN);
    opener.lastIndex = end;
  }
}

function taskTodoMaskStruck(masked) {
  for (let at = 0; ; ) {
    const open = masked.work.indexOf("~~", at);
    const close = open === -1 ? -1 : masked.work.indexOf("~~", open + 2);
    if (close === -1) return;
    at = close + 2;
    taskTodoFill(masked, open, at, TASK_TODO_STRUCK);
  }
}

// `scheme://…` up to whitespace or an angle bracket.
function taskTodoMaskUrls(masked) {
  for (let at = 0; ; ) {
    const colon = masked.work.indexOf("://", at);
    if (colon === -1) return;
    at = colon + 3;
    let start = colon;
    while (start > 0 && /[A-Za-z0-9+.-]/.test(masked.work[start - 1])) start -= 1;
    if (!/[A-Za-z]/.test(masked.work[start])) continue;
    const length = masked.work.slice(at).search(/[\p{White_Space}<>]/u);
    const end = length === -1 ? masked.work.length : at + length;
    taskTodoFill(masked, start, end, TASK_TODO_OPAQUE);
    at = end;
  }
}

// Mask `line`, carrying an open comment in, and out through `.comment`.
// `anchored` lines may end in a block ID; recipe lines may not.
function taskTodoMaskLine(line, comment, anchored) {
  const masked = { line, work: line, comment: null };
  masked.comment = taskTodoMaskCodeAndComments(masked, comment);
  const block = anchored ? taskTodoTrailingBlockId(line) : null;
  if (block) taskTodoFill(masked, block.from, block.to, TASK_TODO_HIDDEN);
  taskTodoMaskLinks(masked);
  taskTodoMaskFields(masked);
  taskTodoMaskStruck(masked);
  taskTodoMaskUrls(masked);
  return masked;
}

// --- Markers on a masked line ----------------------------------------------

// The end of `TODO` or `TODO(owner)` at `at`, whose word is unmasked, or -1.
function taskTodoWordEnd(masked, at) {
  const end = at + TASK_TODO_WORD.length;
  if (masked.work[end] !== "(") return end;
  const owner = end + 1;
  const length = masked.line.slice(owner).search(/[()]/);
  return length > 0 && masked.work[owner + length] === ")" ? owner + length + 1 : -1;
}

// Every header on the line, in order, as `[from, to]` ranges.
function taskTodoHeaders(masked) {
  const { line, work } = masked;
  const found = [];
  for (
    let at = work.indexOf(TASK_TODO_WORD);
    at !== -1;
    at = work.indexOf(TASK_TODO_WORD, at + TASK_TODO_WORD.length)
  ) {
    const last = found[found.length - 1];
    if (last && at < last[1]) continue;
    if (/[\p{Alphabetic}\p{N}_#@]$/u.test(line.slice(Math.max(0, at - 2), at))) continue;
    const colon = taskTodoWordEnd(masked, at);
    if (colon === -1 || work[colon] !== ":" || line[colon + 1] === ":") continue;
    found.push([at, colon + 1]);
  }
  return found;
}

// `[from, to]` without the whitespace and hidden text around it. An empty
// result sits at the start of the range.
function taskTodoTrim(masked, from, to) {
  const text = masked.work.slice(from, to);
  const ends = text.match(TASK_TODO_BLANK_ENDS_RE);
  if (!ends) return [from, to];
  if (ends[0].length === text.length) return [from, from];
  const lead = text.startsWith(ends[0]) ? ends[0].length : 0;
  const tail = ends.length > 1 || lead === 0 ? ends[ends.length - 1].length : 0;
  return [from + lead, to - tail];
}

// The marker of a row whose whole text, from `from`, is `TODO` or
// `TODO(owner)` with at most one closing `.`, `!`, `?`, or `…`.
function taskTodoStub(masked, from) {
  const [start, end] = taskTodoTrim(masked, from, masked.line.length);
  if (!masked.work.slice(start, end).startsWith(TASK_TODO_WORD)) return null;
  const wordEnd = taskTodoWordEnd(masked, start);
  if (wordEnd === -1 || wordEnd > end) return null;
  return /^[.!?…]?$/.test(masked.work.slice(wordEnd, end)) ? [start, wordEnd] : null;
}

// The unmasked runs of a range, each without surrounding whitespace.
function taskTodoPaint(masked, from, to) {
  const spans = [];
  for (const run of masked.work.slice(from, to).matchAll(/[^\u0000\u0001\u0003]+/g)) {
    const text = run[0].replace(/^\p{White_Space}+/u, "");
    const start = from + run.index + run[0].length - text.length;
    const length = text.replace(/\p{White_Space}+$/u, "").length;
    if (length > 0) spans.push([start, start + length]);
  }
  return spans;
}

// --- Plain text ------------------------------------------------------------

function taskTodoWikilinkDisplay(inner) {
  const pipe = inner.indexOf("|");
  if (pipe !== -1) return inner.slice(pipe + 1).trim();
  const target = inner.split("#")[0];
  return target.slice(target.lastIndexOf("/") + 1).trim();
}

function taskTodoWithoutMarkdownLinks(text) {
  let out = "";
  let cursor = 0;
  for (;;) {
    const start = text.indexOf("[", cursor);
    if (start === -1) return out + text.slice(cursor);
    if (/(?:^|[^\\])(?:\\\\)*\\$/.test(text.slice(0, start))) {
      out += text.slice(cursor, start + 1);
      cursor = start + 1;
      continue;
    }
    const link = taskTodoMarkdownLink(text, start);
    // A malformed link leaves itself and the remainder readable.
    if (!link) return out + text.slice(cursor);
    out += text.slice(cursor, start) + text.slice(start + 1, link.labelEnd);
    cursor = link.end;
  }
}

// `daily_headline::display_text`, then any `*` or `_` left at either end:
// hidden and struck text dropped, links shown by their alias or name,
// emphasis and code marks removed, whitespace collapsed.
function taskTodoPlainText(masked, from, to) {
  let kept = "";
  for (let at = from; at < to; at += 1) {
    const code = masked.work[at];
    kept += code === TASK_TODO_HIDDEN || code === TASK_TODO_STRUCK ? " " : masked.line[at];
  }
  const text = kept.replace(/\[\[([\s\S]*?)\]\]/g, (_link, inner) => taskTodoWikilinkDisplay(inner));
  return taskTodoWithoutMarkdownLinks(text)
    .replace(/\*\*/g, "")
    .replace(/__/g, "")
    .replace(/~~/g, "")
    .replace(/==/g, "")
    .replace(/`/g, "")
    .replace(/\p{White_Space}+/gu, " ")
    .replace(/^[ *_]+|[ *_]+$/g, "");
}

// Cut `text` to `max` characters, ending in `…` when anything was cut.
function taskTodoClip(text, max) {
  const characters = Array.from(text);
  if (characters.length <= max) return text;
  return `${characters.slice(0, max - 1).join("").replace(/\p{White_Space}+$/u, "")}…`;
}
