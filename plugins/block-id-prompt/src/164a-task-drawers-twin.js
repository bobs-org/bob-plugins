// Shared task-drawer reader twin. The bob-cli fixtures are authoritative;
// copy this fragment byte for byte to every plugin that reads task blocks.
// Marker for the bold-only reader contract: bob-task-drawer-bold-only-v1

const DRAWER_RESERVED_KEYS = new Set([
  "SCHEDULE LOG", "WORK LOG", "ROTTEN LOG", "REOPEN LOG", "AGENT LOG", "CANCEL LOG",
  "DEPENDS ON", "BLOCKS", "LINKS", "LINKS TO", "LINKED FROM", "BACKLINKS",
  "TASKS", "NEXT & IN PROGRESS", "BLOCKED", "DONE & CANCELED",
  "POMODOROS", "EVENTS", "HIGHLIGHTS", "AREAS", "NOTEBOOKS", "ALBUMS", "PROJECTS",
]);
const DRAWER_STRUCTURAL_H2_KEYS = new Set([
  "TASKS", "NEXT & IN PROGRESS", "BLOCKED", "DONE & CANCELED", "POMODOROS",
  "EVENTS", "HIGHLIGHTS", "AREAS", "NOTEBOOKS", "ALBUMS", "PROJECTS",
]);

function drawer_key(title) {
  return String(title == null ? "" : title).trim().replace(/\s+/gu, " ").toUpperCase();
}

function drawer_body_title(body) {
  const value = String(body == null ? "" : body);
  if (/^\[[^\]\r\n]\][ \t]+/u.test(value)) return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("**") || !trimmed.endsWith("**")) return null;
  const title = trimmed.slice(2, -2);
  if (!title || /[\r\n*]/u.test(title) || title.trim() !== title || title.endsWith(":")) return null;
  if (!Array.from(title).some((character) => /[\p{L}\p{N}]/u.test(character))) return null;
  return { title, marker: "bold" };
}

function drawer_is_reserved_key(key) {
  return DRAWER_RESERVED_KEYS.has(String(key || ""));
}

function drawer_is_structural_h2_key(key) {
  return DRAWER_STRUCTURAL_H2_KEYS.has(String(key || ""));
}

function drawer_title_refusal(title) {
  if (!title) return "not_a_drawer_title";
  if (title.trim() !== title || /[\r\n*]/u.test(title) || title.endsWith(":")) return "not_a_drawer_title";
  if (!Array.from(title).some((character) => /[\p{L}\p{N}]/u.test(character))) return "not_a_drawer_title";
  return drawer_is_reserved_key(drawer_key(title)) ? "reserved" : null;
}

function can_create_drawer(title, hasContent) {
  const value = String(title == null ? "" : title);
  const refusal = drawer_title_refusal(value);
  if (refusal) return { ok: false, refusal };
  if (!hasContent) return { ok: false, refusal: "empty_drawer" };
  return { ok: true };
}

function heading_for_drawer(title) {
  return String(title || "");
}

function drawer_for_heading(title) {
  const value = String(title == null ? "" : title);
  if (value === "") return { ok: true, title: "" };
  const refusal = drawer_title_refusal(value);
  return refusal ? { ok: false, refusal } : { ok: true, title: value };
}

function drawer_utf8_length(text) {
  let bytes = 0;
  for (const character of String(text)) {
    const point = character.codePointAt(0);
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function drawer_line_spans(contents) {
  const text = String(contents == null ? "" : contents);
  const spans = [];
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline < 0 ? text.length : newline;
    let bodyEnd = end;
    if (bodyEnd > start && text[bodyEnd - 1] === "\r") bodyEnd -= 1;
    spans.push({ start, end: bodyEnd, text: text.slice(start, bodyEnd) });
    start = newline < 0 ? text.length : newline + 1;
  }
  if (text === "" || text.endsWith("\n")) spans.push({ start: text.length, end: text.length, text: "" });
  return spans;
}

function drawer_list_item(line) {
  const text = String(line || "");
  const indent = (text.match(/^[ \t]*/) || [""])[0];
  const rest = text.slice(indent.length);
  let markerLength = 0;
  if (/^[-*+]/u.test(rest)) markerLength = 1;
  else {
    const ordered = /^\d+[.)]/u.exec(rest);
    if (ordered) markerLength = ordered[0].length;
  }
  if (!markerLength) return null;
  const after = indent.length + markerLength;
  const gap = (text.slice(after).match(/^[ \t]+/u) || [""])[0].length;
  if (!gap) return null;
  const bodyFrom = after + gap;
  return {
    indent: indent.length,
    indentColumns: drawer_indent_columns(text),
    body: text.slice(bodyFrom),
    bodyFrom,
  };
}

function drawer_indent_columns(line) {
  let columns = 0;
  for (const character of String(line || "")) {
    if (character === " ") columns += 1;
    else if (character === "\t") columns += 2;
    else break;
  }
  return columns;
}

// Index the physical lines once so a literal bullet cannot become a
// drawer parent, a header, or a note (or hide the next real sibling).
function drawer_index(spans) {
  const markdown = taskMarkdownIndex(spans.map((span) => span.text), null);
  const children = new Map();
  for (let i = 0; i < spans.length; i += 1) {
    const parent = markdown.parents[i];
    if (parent === null || !markdown.live[i] || !drawer_list_item(spans[i].text)) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(i);
  }
  return { spans, markdown, children };
}

function drawer_direct_child_indexes(contents, task, index = drawer_index(drawer_line_spans(contents))) {
  const taskIndex = task && Number.isInteger(task.lineIndex) ? task.lineIndex
    : task && Number.isInteger(task.line_index) ? task.line_index : -1;
  const children = index.children.get(taskIndex) || [];
  return Number.isFinite(task?.blockEnd)
    ? children.filter((i) => index.spans[i].start < task.blockEnd)
    : children;
}

function drawer_is_managed_line(line, body) {
  const text = String(body || "").trim();
  if (/^(?:🧩\s*)?\*\*SUB-PROJECTS(?::)?\*\*/iu.test(text)) return true;
  if (/^🧱\s*\*\*MOVED:\*\*/u.test(text)) return true;
  if (/^(?:⛓️|🧱|🔗|🪢)\s*\*\*(?:DEPENDS ON|BLOCKS|LINKS|LINKS TO|LINKED FROM|BACKLINKS)(?::)?\*\*/iu.test(text)
    || /^\*\*(?:DEPENDS ON|BLOCKS|LINKS|LINKS TO|LINKED FROM|BACKLINKS)(?::)?\*\*/iu.test(text)) return true;
  if (text.startsWith("❌") && text.includes("CANCEL LOG")) return true;
  if (/^(?:🗓️?\s*|🛠️\s*|🥀\uFE0F?\s*|📬\s*)?\*\*(?:SCHEDULE|WORK|ROTTEN|REOPEN) LOG(?::)?\*\*/u.test(text)) return true;
  return /\*\*(?:SCHEDULE|WORK|ROTTEN|REOPEN) LOG(?::)?\*\*$/u.test(text);
}

function drawer_is_task_line(line) {
  const item = drawer_list_item(line);
  return Boolean(item && /^\[[^\]\r\n]\][ \t]+/u.test(item.body)
    && /(?:^|\s)#task(?:\s|$)/u.test(item.body));
}

// Contextual counterpart to drawer_body_title. `task` is a task-reader
// adapter with zero-based lineIndex and a UTF-16 blockEnd; ranges returned
// here are half-open UTF-8 byte offsets like bob-cli's DrawerHeader.
function recognize_drawer_header(contents, task, line_index, index = drawer_index(drawer_line_spans(contents))) {
  const text = String(contents == null ? "" : contents);
  const { spans, markdown } = index;
  const taskIndex = task && Number.isInteger(task.lineIndex) ? task.lineIndex
    : task && Number.isInteger(task.line_index) ? task.line_index : -1;
  const lineIndex = Number(line_index);
  if (taskIndex < 0 || lineIndex <= taskIndex || lineIndex >= spans.length) return null;
  const ownerLine = spans[taskIndex] && spans[taskIndex].text;
  const candidate = spans[lineIndex];
  if (!ownerLine || !drawer_is_task_line(ownerLine) || !candidate) return null;
  if (Number.isFinite(task.blockEnd) && candidate.start >= task.blockEnd) return null;
  const item = drawer_list_item(candidate.text);
  if (!item) return null;
  if (!markdown.live[taskIndex] || !markdown.live[lineIndex] || markdown.parents[lineIndex] !== taskIndex) return null;
  if (/^\s*>/u.test(item.body) || drawer_is_managed_line(candidate.text, item.body)) return null;
  const parsed = drawer_body_title(item.body);
  if (!parsed) return null;
  const key = drawer_key(parsed.title);
  if (drawer_is_reserved_key(key) || drawer_is_structural_h2_key(key)) return null;
  const titleWithinBody = item.body.indexOf(parsed.title) + item.bodyFrom;
  const linePrefix = text.slice(0, candidate.start);
  const titlePrefix = text.slice(0, candidate.start + titleWithinBody);
  const header = candidate.text;
  return {
    title: parsed.title,
    key,
    marker: parsed.marker,
    line: lineIndex + 1,
    header_range: [drawer_utf8_length(linePrefix), drawer_utf8_length(linePrefix) + drawer_utf8_length(header)],
    title_range: [drawer_utf8_length(titlePrefix), drawer_utf8_length(titlePrefix) + drawer_utf8_length(parsed.title)],
  };
}
