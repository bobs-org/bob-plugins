// Second half of the task-line-tags twin (`018-task-line-tags-twin.js`
// holds `read`/`apply`). Same script scope: this fragment must load after
// 018 and reuses its character helpers (`taskTagsTrim*`,
// `taskTagsIsWhitespace`, code-point readers).
//
// `hide_owner`: project-sync ownership of `#hide`, ported from
// `projects::task_hide_owner` via the scan, model, and sync helpers it
// calls. The ownership answer never depends on today's date: the schedule
// policy's `ordinary_hide_needs_removal` only asks whether the target is an
// ordinary task with fewer than two `[scheduled::]` fields, and
// `project_schedule_for_sync` only asks whether an open `^prj` (frontmatter
// `scheduled` first, else its inline date) yields a schedule. So the twin
// takes no clock.

function taskTagsStripCR(text) {
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

function taskTagsTrimYamlScalar(value) {
  const trimmed = taskTagsTrim(String(value));
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if (
      (first === '"' && last === '"') ||
      (first === "'" && last === "'")
    ) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function taskTagsAsciiLower(value) {
  return String(value).replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function taskTagsWikilinkTypeName(value) {
  if (value.startsWith("[[") && value.endsWith("]]")) {
    return value.slice(2, -2);
  }
  return null;
}

function taskTagsYamlTypeName(item) {
  const unquoted = taskTagsTrim(taskTagsTrimYamlScalar(taskTagsTrim(item)));
  if (unquoted === "") return null;
  const wiki = taskTagsWikilinkTypeName(unquoted);
  if (wiki != null) return wiki;
  const inner = taskTagsTrim(unquoted.replace(/^[\[\]"']+|[\[\]"']+$/g, ""));
  if (inner === "") return null;
  return inner;
}

function taskTagsParseFrontmatter(contents) {
  const lines = String(contents).split("\n");
  if (lines.length === 0) return null;
  let first = taskTagsStripCR(lines[0]);
  if (first.startsWith("﻿")) first = first.slice(1);
  if (first !== "---") return null;
  const frontmatterLines = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = taskTagsStripCR(lines[i]);
    if (line === "---") return { lines: frontmatterLines, bodyStartLine: i + 1 };
    frontmatterLines.push(line);
  }
  return null;
}

function taskTagsFrontmatterValue(frontmatter, key) {
  for (const line of frontmatter.lines) {
    if (!line.startsWith(key)) continue;
    const rest = line.slice(key.length);
    if (!rest.startsWith(":")) continue;
    return taskTagsTrim(rest.slice(1));
  }
  return null;
}

function taskTagsFrontmatterTopLevelValue(frontmatter, key) {
  for (const line of frontmatter.lines) {
    if (line[0] === " " || line[0] === "\t") continue;
    if (!line.startsWith(key)) continue;
    const rest = line.slice(key.length);
    if (!rest.startsWith(":")) continue;
    return taskTagsTrim(rest.slice(1));
  }
  return null;
}

function taskTagsFrontmatterTypeNames(frontmatter) {
  const raw = taskTagsFrontmatterTopLevelValue(frontmatter, "type");
  if (raw != null) {
    const trimmed = taskTagsTrim(raw);
    if (trimmed !== "") {
      if (trimmed.startsWith("[")) {
        let inner = trimmed.slice(1);
        if (inner.endsWith("]")) inner = inner.slice(0, -1);
        const names = [];
        for (const part of inner.split(",")) {
          const name = taskTagsYamlTypeName(part);
          if (name != null) names.push(name);
        }
        return names;
      }
      const single = taskTagsYamlTypeName(trimmed);
      return single == null ? [] : [single];
    }
  }
  const names = [];
  let inList = false;
  for (const line of frontmatter.lines) {
    if (!inList) {
      if (!line.startsWith("type")) continue;
      const rest = line.slice("type".length);
      if (!rest.startsWith(":")) continue;
      if (taskTagsTrim(rest.slice(1)) !== "") return names;
      inList = true;
      continue;
    }
    const trimmed = taskTagsTrimStart(line);
    if (trimmed === "") continue;
    let item = null;
    if (trimmed.startsWith("- ")) item = trimmed.slice(2);
    else if (trimmed.startsWith("-")) item = trimmed.slice(1);
    else break;
    const name = taskTagsYamlTypeName(item);
    if (name != null) names.push(name);
  }
  return names;
}

function taskTagsFrontmatterHasType(frontmatter, expected) {
  const inner = taskTagsWikilinkTypeName(expected);
  const wanted = inner == null ? expected : inner;
  return taskTagsFrontmatterTypeNames(frontmatter).some(
    (name) => name === wanted,
  );
}

function taskTagsParseProjectStatus(value) {
  if (value == null) return "wip";
  const key = taskTagsAsciiLower(taskTagsTrimYamlScalar(value));
  if (key === "" || key === "wip") return "wip";
  if (key === "waiting") return "waiting";
  if (key === "done") return "done";
  if (key === "canceled" || key === "cancelled") return "canceled";
  return `other:${key}`;
}

// Physical line spans (`line_spans`): 1-based numbers, `end` excluding the
// `\n` but keeping a `\r` for the caller to strip.
function taskTagsLineSpans(contents) {
  const spans = [];
  let start = 0;
  let lineNumber = 1;
  for (let index = 0; index < contents.length; index += 1) {
    if (contents[index] !== "\n") continue;
    spans.push({ lineNumber, start, end: index });
    start = index + 1;
    lineNumber += 1;
  }
  if (start < contents.length) {
    spans.push({ lineNumber, start, end: contents.length });
  }
  return spans;
}

// Whole-token `#tag` scan with the Tasks-plugin boundaries, like
// `projects::tags::tag_span`. Case-sensitive, like sync.
function taskTagsTagSpanFrom(text, tag, offset) {
  let cursor = offset;
  while (true) {
    const found = text.indexOf(tag, cursor);
    if (found === -1) return null;
    const start = found;
    const end = found + tag.length;
    const before = start === 0 ? null : taskTagsPrevCodePoint(text, start);
    const after =
      end >= text.length ? null : taskTagsNextCodePoint(text, end);
    if (
      (before == null || taskTagsIsTaskTagLeftBoundary(before)) &&
      (after == null || taskTagsIsTagRightBoundary(after))
    ) {
      return { start, end };
    }
    cursor = start + 1;
  }
}

function taskTagsTagSpans(text, tag) {
  const spans = [];
  let offset = 0;
  while (offset < text.length) {
    const found = taskTagsTagSpanFrom(text, tag, offset);
    if (found == null) break;
    spans.push(found);
    offset = found.end;
  }
  return spans;
}

function taskTagsHasTrailingPrjAnchor(line) {
  const trimmed = taskTagsTrimEnd(line);
  if (!trimmed.endsWith("^prj")) return false;
  const before = trimmed.slice(0, -"^prj".length);
  return (
    before === "" ||
    taskTagsIsWhitespace(taskTagsPrevCodePoint(trimmed, before.length))
  );
}

// Fenced-code tracking for the project scan: `markdown_fence_line` with
// mutable `{ open }` state. Returns true for lines the scan skips.
function taskTagsMarkdownFenceLine(line, fence) {
  let spaces = 0;
  while (line[spaces] === " ") spaces += 1;
  if (spaces > 3) return fence.open != null;
  if (fence.open != null) {
    const code = line.charCodeAt(spaces);
    if (code === fence.open.marker) {
      let length = 0;
      while (line.charCodeAt(spaces + length) === code) length += 1;
      if (
        length >= fence.open.length &&
        taskTagsTrim(line.slice(spaces + length)) === ""
      ) {
        fence.open = null;
      }
    }
    return true;
  }
  const code = line.charCodeAt(spaces);
  if (code !== 0x60 && code !== 0x7e) return false;
  let length = 0;
  while (line.charCodeAt(spaces + length) === code) length += 1;
  if (length < 3) return false;
  fence.open = { marker: code, length };
  return true;
}

// One parsed task line: `{ mark, status, text }`, or null. Mirrors
// `parse_task_line`, including `>` quote stripping.
function taskTagsParseTaskLine(line) {
  let trimmed = taskTagsTrimStart(line);
  while (trimmed.startsWith(">")) {
    trimmed = trimmed.slice(1).replace(/^[ \t]+/, "");
  }
  let markerEnd = -1;
  const first = trimmed[0];
  if (first === "-" || first === "*" || first === "+") {
    markerEnd = 1;
  } else {
    let index = 0;
    while (
      index < trimmed.length &&
      trimmed.charCodeAt(index) >= 0x30 &&
      trimmed.charCodeAt(index) <= 0x39
    ) {
      index += 1;
    }
    if (index > 0 && (trimmed[index] === "." || trimmed[index] === ")")) {
      markerEnd = index + 1;
    } else {
      return null;
    }
  }
  const afterMarker = trimmed.slice(markerEnd);
  const nextAfter = taskTagsNextCodePoint(afterMarker, 0);
  if (nextAfter == null || !taskTagsIsWhitespace(nextAfter)) return null;
  const afterSpaces = taskTagsTrimStart(afterMarker);
  if (!afterSpaces.startsWith("[")) return null;
  const rest = afterSpaces.slice(1);
  if (rest === "") return null;
  const mark = rest.codePointAt(0);
  const afterMark = rest.slice(mark > 0xffff ? 2 : 1);
  if (!afterMark.startsWith("]")) return null;
  const afterClose = afterMark.slice(1);
  if (afterClose !== "") {
    const code = afterClose.codePointAt(0);
    if (!taskTagsIsWhitespace(code)) return null;
  }
  const text = taskTagsTrimStart(afterClose);
  if (taskTagsTagSpanFrom(text, "#task", 0) == null) return null;
  let status = "open";
  if (mark === 0x78 || mark === 0x58) status = "done";
  else if (mark === 0x2d) status = "canceled";
  return { mark: String.fromCodePoint(mark), status, text };
}

// `[scheduled:: ...]` spans on task text: `inline_field_spans` for the
// `scheduled` key (case-sensitive, like sync).
function taskTagsInlineScheduledSpans(text) {
  const fields = [];
  let offset = 0;
  while (offset < text.length) {
    const square = text.indexOf("[", offset);
    const paren = text.indexOf("(", offset);
    let open = -1;
    if (square === -1) open = paren;
    else if (paren === -1) open = square;
    else open = Math.min(square, paren);
    if (open === -1) break;
    const closing = text[open] === "[" ? "]" : ")";
    const close = text.indexOf(closing, open + 1);
    if (close === -1) {
      offset = open + 1;
      continue;
    }
    const inner = text.slice(open + 1, close);
    const sep = inner.indexOf("::");
    if (sep !== -1 && taskTagsTrim(inner.slice(0, sep)) === "scheduled") {
      const keyRaw = inner.slice(0, sep);
      const valueStart = open + 1 + keyRaw.length + 2;
      const valueEnd = valueStart + inner.slice(sep + 2).length;
      fields.push({ start: open, end: close + 1, valueStart, valueEnd });
    }
    offset = close + 1;
  }
  return fields;
}

function taskTagsIsExactDateShape(value) {
  if (value.length !== 10) return false;
  for (let i = 0; i < 10; i += 1) {
    const code = value.charCodeAt(i);
    if (i === 4 || i === 7) {
      if (code !== 0x2d) return false;
    } else if (code < 0x30 || code > 0x39) {
      return false;
    }
  }
  return true;
}

// Strict `YYYY-MM-DD` calendar date: `parse_inline_schedule_date`. Rolls
// over nothing, unlike the `Date` constructor.
function taskTagsParseInlineScheduleDate(value) {
  if (!taskTagsIsExactDateShape(value)) return null;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
    month - 1
  ];
  if (day < 1 || day > days) return null;
  return { year, month, day, raw: value };
}

function taskLineTagsHideOwner(noteText, lineIndex) {
  const note = String(noteText == null ? "" : noteText);
  const frontmatter = taskTagsParseFrontmatter(note);
  if (frontmatter == null) return null;
  if (taskTagsFrontmatterHasType(frontmatter, "[[album]]")) return null;
  if (!taskTagsFrontmatterHasType(frontmatter, "[[project]]")) return null;
  const status = taskTagsParseProjectStatus(
    taskTagsFrontmatterValue(frontmatter, "status"),
  );
  if (status === "done" || status === "canceled") return null;

  const scheduledLines = [];
  for (let i = 0; i < frontmatter.lines.length; i += 1) {
    const frontLine = frontmatter.lines[i];
    if (!frontLine.startsWith("scheduled")) continue;
    const rest = frontLine.slice("scheduled".length);
    if (!rest.startsWith(":")) continue;
    scheduledLines.push(taskTagsTrim(rest.slice(1)));
  }
  let frontScheduled = null;
  if (scheduledLines.length === 1) {
    frontScheduled = taskTagsParseInlineScheduleDate(
      taskTagsTrimYamlScalar(scheduledLines[0]),
    );
  }

  const fence = { open: null };
  const taskLines = [];
  const prjCandidates = [];
  for (const span of taskTagsLineSpans(note)) {
    if (span.lineNumber <= frontmatter.bodyStartLine) continue;
    const line = taskTagsStripCR(note.slice(span.start, span.end));
    if (taskTagsMarkdownFenceLine(line, fence)) continue;
    if (taskTagsHasTrailingPrjAnchor(line)) {
      prjCandidates.push({ lineNumber: span.lineNumber, line });
    }
    const parsed = taskTagsParseTaskLine(line);
    if (parsed == null) continue;
    const scheduledSpans = taskTagsInlineScheduledSpans(parsed.text);
    let scheduledDate = null;
    if (scheduledSpans.length === 1) {
      const field = scheduledSpans[0];
      scheduledDate = taskTagsParseInlineScheduleDate(
        taskTagsTrim(parsed.text.slice(field.valueStart, field.valueEnd)),
      );
    }
    taskLines.push({
      lineNumber: span.lineNumber,
      hideTagCount: taskTagsTagSpans(parsed.text, "#hide").length,
      isPrj:
        taskTagsHasTrailingPrjAnchor(line) &&
        taskTagsTagSpanFrom(parsed.text, "#task", 0) != null,
      scheduledFieldCount: scheduledSpans.length,
      scheduledDate,
    });
  }

  const task = taskLines.find((row) => row.lineNumber === lineIndex + 1);
  if (task == null) return null;

  let prjState = "missing";
  if (prjCandidates.length > 1) {
    prjState = "multiple";
  } else if (prjCandidates.length === 1) {
    const parsed = taskTagsParseTaskLine(prjCandidates[0].line);
    if (
      parsed == null ||
      taskTagsTagSpanFrom(parsed.text, "#task", 0) == null
    ) {
      prjState = "malformed";
    } else {
      prjState = parsed.status;
    }
  }

  if (task.isPrj && prjState === "open") return "Prj";

  let schedule = null;
  if (prjState === "open" && frontScheduled != null) {
    schedule = frontScheduled;
  } else {
    const prjLine = taskLines.find((row) => row.isPrj);
    if (prjLine != null && prjLine.scheduledDate != null) {
      schedule = prjLine.scheduledDate;
    }
  }
  if (schedule == null) return null;
  if (!task.isPrj && task.scheduledFieldCount < 2) return "DatedProject";
  return null;
}
