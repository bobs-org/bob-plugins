// Pure JS twin of bob-cli `src/native/task_line_tags.rs`: the task-line tag
// contract the Task Card Tags stage commits through (task_card_tags epic,
// phase nav-twin). Ports `read`, `apply`, the refusals, and `hide_owner`.
// Later phases call these through the plugin helpers; this fragment uses no
// Obsidian APIs.
//
// Catalog shape: `{ entries: [{ name, tag, group }] }` with group `"clock"`,
// `"agent"`, or `null`. Lookup is first-match ignoring ASCII case, like
// `TaskTagCatalog::lookup`. `taskLineTagsBuiltinCatalog()` builds the
// six-entry built-in catalog (`agent`, `agent_plan`, `agent_research`,
// `off`, `on`, ungrouped `hide`).
//
// Spans are `{ start, end }` JS string indices covering `#name` only. They
// equal the Rust byte offsets whenever the line is ASCII. Whitespace,
// token-boundary, and case rules match the Rust contract exactly
// (`char::is_whitespace`, Tasks-plugin boundaries, ASCII-only folding), so
// `read`/`apply` agree with bob-cli byte for byte on every vector.
//
// `taskLineTagsApply` returns `{ ok: true, line }` or
// `{ ok: false, code, message }` with the Rust refusal codes
// (`unfamiliar_layout`, `unknown_tag`, `bob_owned_tag`, `protected_tag`).
// `taskLineTagsHideOwner` returns `"Prj"`, `"DatedProject"`, or `null`.

const TASK_LINE_TAGS_CLOCK_GROUP = "clock";
const TASK_LINE_TAGS_AGENT_GROUP = "agent";

const TASK_LINE_TAGS_DEPRECATED_OFF = Object.freeze([
  "offclock",
  "off-clock",
  "untracked",
]);

const TASK_LINE_TAGS_BOB_OWNED = Object.freeze([
  "task",
  "prj",
  "prj_is_blocked",
  "ref",
  "chapter",
  "awaiting_reply",
  "unacked",
  "now",
  "offclock",
  "off-clock",
  "untracked",
]);

const TASK_LINE_TAGS_INSERT_MARKERS = Object.freeze([
  "⏫",
  "🔼",
  "🔽",
  "🔺",
  "🔻",
  "📅",
  "⏳",
  "🛫",
  "➕",
  "✅",
  "❌",
  "🔁",
  "🆔",
  "🏁",
]);

// Complete run-extending set from bob-cli `src/native/freshness/placement.rs`:
// the freshness group plus the minute companions. These extend the trailing
// run without starting the Tasks suffix, so new tags land after them.
const TASK_LINE_TAGS_RUN_EXTENDING_KEYS = Object.freeze([
  "fresh",
  "refresh",
  "keeps",
  "unblocked",
  "closed_at",
  "created_at",
]);

// Rust `char::is_whitespace` (Unicode White_Space), as a code point test.
// JS `\s` differs on U+0085 and U+FEFF, so the twin tests the set itself.
function taskTagsIsWhitespace(code) {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0x85 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

function taskTagsIsAsciiSpace(code) {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0c ||
    code === 0x0d
  );
}

// Rust `char::is_ascii_alphanumeric` plus `_`, `-`, `/`: the `#tag` name
// alphabet shared with `hash_tags`.
function taskTagsIsNameCode(code) {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code === 0x2d ||
    code === 0x2f
  );
}

function taskTagsPrevCodePoint(text, index) {
  if (index <= 0) return null;
  const trail = text.charCodeAt(index - 1);
  if (trail >= 0xdc00 && trail <= 0xdfff && index >= 2) {
    const lead = text.charCodeAt(index - 2);
    if (lead >= 0xd800 && lead <= 0xdbff) {
      return (lead - 0xd800) * 0x400 + (trail - 0xdc00) + 0x10000;
    }
  }
  return trail;
}

function taskTagsNextCodePoint(text, index) {
  if (index < 0 || index >= text.length) return null;
  return text.codePointAt(index);
}

// Right boundary shared with the Tasks plugin: `is_tag_right_boundary`.
function taskTagsIsTagRightBoundary(code) {
  return (
    taskTagsIsWhitespace(code) ||
    code === 0x5d ||
    code === 0x29 ||
    code === 0x7d ||
    code === 0x3a ||
    code === 0x2e ||
    code === 0x2c ||
    code === 0x3b ||
    code === 0x21 ||
    code === 0x3f
  );
}

// Left boundary for the project-sync tag scan: `is_task_tag_left_boundary`.
function taskTagsIsTaskTagLeftBoundary(code) {
  return (
    taskTagsIsWhitespace(code) ||
    code === 0x28 ||
    code === 0x5b ||
    code === 0x7b
  );
}

function taskTagsTrimStart(text) {
  let start = 0;
  while (start < text.length) {
    const code = text.codePointAt(start);
    if (!taskTagsIsWhitespace(code)) break;
    start += code > 0xffff ? 2 : 1;
  }
  return text.slice(start);
}

function taskTagsTrimEnd(text) {
  let end = text.length;
  while (end > 0) {
    const code = taskTagsPrevCodePoint(text, end);
    if (code == null || !taskTagsIsWhitespace(code)) break;
    end -= code > 0xffff ? 2 : 1;
  }
  return text.slice(0, end);
}

function taskTagsTrim(text) {
  return taskTagsTrimEnd(taskTagsTrimStart(text));
}

function taskTagsWithoutCR(line) {
  const text = String(line == null ? "" : line);
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

function taskTagsEqualsAsciiCaseInsensitive(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    let a = left.charCodeAt(index);
    let b = right.charCodeAt(index);
    if (a >= 0x41 && a <= 0x5a) a += 0x20;
    if (b >= 0x41 && b <= 0x5a) b += 0x20;
    if (a !== b) return false;
  }
  return true;
}

function taskTagsCatalogLookup(catalog, raw) {
  const entries = (catalog && catalog.entries) || [];
  for (const entry of entries) {
    if (taskTagsEqualsAsciiCaseInsensitive(entry.name, raw)) return entry;
  }
  return null;
}

function taskTagsIsDeprecatedOff(name) {
  return TASK_LINE_TAGS_DEPRECATED_OFF.some((tag) =>
    taskTagsEqualsAsciiCaseInsensitive(tag, name),
  );
}

function taskTagsIsBobOwned(name) {
  return TASK_LINE_TAGS_BOB_OWNED.some((tag) =>
    taskTagsEqualsAsciiCaseInsensitive(tag, name),
  );
}

function taskTagsGroupForName(name, catalog) {
  const entry = taskTagsCatalogLookup(catalog, name);
  if (entry) return entry.group == null ? null : entry.group;
  if (taskTagsIsDeprecatedOff(name)) return TASK_LINE_TAGS_CLOCK_GROUP;
  return null;
}

function taskLineTagsBuiltinCatalog() {
  return {
    entries: [
      { name: "agent", tag: "#agent", group: TASK_LINE_TAGS_AGENT_GROUP },
      {
        name: "agent_plan",
        tag: "#agent_plan",
        group: TASK_LINE_TAGS_AGENT_GROUP,
      },
      {
        name: "agent_research",
        tag: "#agent_research",
        group: TASK_LINE_TAGS_AGENT_GROUP,
      },
      { name: "off", tag: "#off", group: TASK_LINE_TAGS_CLOCK_GROUP },
      { name: "on", tag: "#on", group: TASK_LINE_TAGS_CLOCK_GROUP },
      { name: "hide", tag: "#hide", group: null },
    ],
  };
}

// Every `#name` token on the line: `hash_tags`. Name bytes are ASCII, so
// UTF-16 scanning matches the Rust byte scan.
function taskTagsHashTags(line) {
  const tags = [];
  let index = 0;
  while (index < line.length) {
    if (line.charCodeAt(index) !== 0x23) {
      index += 1;
      continue;
    }
    const start = index;
    index += 1;
    const nameStart = index;
    while (index < line.length && taskTagsIsNameCode(line.charCodeAt(index))) {
      index += 1;
    }
    if (index === nameStart) continue;
    tags.push({ start, end: index, name: line.slice(nameStart, index) });
  }
  return tags;
}

// Every `[...]` / `(...)` span whose inner text contains `::`:
// `inline_fields`. Only ASCII brackets are structural, so UTF-16 indices
// behave like the Rust byte scan.
function taskTagsInlineFields(line) {
  const spans = [];
  let offset = 0;
  while (offset < line.length) {
    const square = line.indexOf("[", offset);
    const paren = line.indexOf("(", offset);
    let open = -1;
    if (square === -1) open = paren;
    else if (paren === -1) open = square;
    else open = Math.min(square, paren);
    if (open === -1) break;
    const closing = line[open] === "[" ? "]" : ")";
    const close = line.indexOf(closing, open + 1);
    if (close === -1) {
      offset = open + 1;
      continue;
    }
    if (line.slice(open + 1, close).includes("::")) {
      spans.push({ start: open, end: close + 1 });
      offset = close + 1;
    } else {
      offset = open + 1;
    }
  }
  return spans;
}

function taskTagsFindTicks(line, index, width) {
  let cursor = index;
  while (cursor < line.length) {
    if (line[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    const start = cursor;
    while (cursor < line.length && line[cursor] === "`") cursor += 1;
    if (cursor - start === width) return cursor;
  }
  return null;
}

// Flags every index inside code spans, wikilinks/embeds, Markdown links, or
// inline fields: `protected_mask`.
function taskTagsProtectedMask(line) {
  const masked = new Array(line.length).fill(false);
  const mark = (start, end) => {
    for (let i = start; i < end && i < masked.length; i += 1) masked[i] = true;
  };
  for (const field of taskTagsInlineFields(line)) mark(field.start, field.end);
  let index = 0;
  while (index < line.length) {
    if (line[index] === "`") {
      const start = index;
      while (index < line.length && line[index] === "`") index += 1;
      const close = taskTagsFindTicks(line, index, index - start);
      if (close != null) {
        mark(start, close);
        index = close;
      }
      continue;
    }
    const embed = line.startsWith("![[", index);
    if (embed || line.startsWith("[[", index)) {
      const open = index + (embed ? 3 : 2);
      const relative = line.indexOf("]]", open);
      if (relative !== -1) {
        const end = relative + 2;
        mark(index, end);
        index = end;
        continue;
      }
    }
    if (line[index] === "[") {
      const closeText = line.indexOf("]", index + 1);
      if (closeText !== -1) {
        const after = closeText + 1;
        if (line[after] === "(") {
          const closeUrl = line.indexOf(")", after + 1);
          if (closeUrl !== -1) {
            const end = closeUrl + 1;
            mark(index, end);
            index = end;
            continue;
          }
        }
      }
    }
    index += 1;
  }
  return masked;
}

function taskLineTagsRead(line, catalog) {
  const body = taskTagsWithoutCR(line);
  const masked = taskTagsProtectedMask(body);
  const result = {
    present: [],
    groupMembers: [],
    foreign: [],
    bobOwned: [],
    protected: [],
  };
  for (const tag of taskTagsHashTags(body)) {
    const group = taskTagsGroupForName(tag.name, catalog);
    const span = { start: tag.start, end: tag.end };
    if (masked[tag.start]) {
      result.protected.push({ name: tag.name, span, group });
      continue;
    }
    if (
      tag.start > 0 &&
      !taskTagsIsWhitespace(taskTagsPrevCodePoint(body, tag.start))
    ) {
      continue;
    }
    const after = taskTagsNextCodePoint(body, tag.end);
    if (after != null && !taskTagsIsTagRightBoundary(after)) continue;
    const entry = taskTagsCatalogLookup(catalog, tag.name);
    if (entry) {
      const entryGroup = entry.group == null ? null : entry.group;
      if (entry.group != null) {
        result.groupMembers.push({ name: tag.name, span, group: entry.group });
      }
      result.present.push({ name: tag.name, span, group: entryGroup });
    } else if (taskTagsIsDeprecatedOff(tag.name)) {
      result.groupMembers.push({
        name: tag.name,
        span,
        group: TASK_LINE_TAGS_CLOCK_GROUP,
      });
      result.bobOwned.push({
        name: tag.name,
        span,
        group: TASK_LINE_TAGS_CLOCK_GROUP,
      });
    } else if (taskTagsIsBobOwned(tag.name)) {
      result.bobOwned.push({ name: tag.name, span, group: null });
    } else {
      result.foreign.push({ name: tag.name, span, group: null });
    }
  }
  return result;
}

// Leading checkbox run (`- [ ] `, `1. [x] `, Event Task rows): like
// `checkbox_prefix`, ASCII-only so UTF-16 checks match the Rust bytes.
function taskTagsCheckboxPrefix(line) {
  let index = 0;
  const first = line.charCodeAt(0);
  if (first >= 0x30 && first <= 0x39) {
    while (
      index < line.length &&
      line.charCodeAt(index) >= 0x30 &&
      line.charCodeAt(index) <= 0x39
    ) {
      index += 1;
    }
    const dot = line.charCodeAt(index);
    if (dot !== 0x2e && dot !== 0x29) return null;
    index += 1;
  } else if (first === 0x2d || first === 0x2b || first === 0x2a) {
    index = 1;
  } else {
    return null;
  }
  if (!taskTagsIsAsciiSpace(line.charCodeAt(index))) return null;
  while (
    index < line.length &&
    taskTagsIsAsciiSpace(line.charCodeAt(index))
  ) {
    index += 1;
  }
  if (line.charCodeAt(index) !== 0x5b) return null;
  const mark = line.charCodeAt(index + 1);
  if (line.charCodeAt(index + 2) !== 0x5d) return null;
  if (
    mark !== 0x20 &&
    mark !== 0x2a &&
    mark !== 0x2f &&
    mark !== 0x3f &&
    mark !== 0x78 &&
    mark !== 0x58 &&
    mark !== 0x2d &&
    mark !== 0x21
  ) {
    return null;
  }
  index += 3;
  if (!taskTagsIsAsciiSpace(line.charCodeAt(index))) return null;
  while (
    index < line.length &&
    taskTagsIsAsciiSpace(line.charCodeAt(index))
  ) {
    index += 1;
  }
  return line.slice(0, index);
}

// Trailing `^id` anchor: `block_id_start`. The id alphabet is ASCII, so the
// UTF-16 scan matches the Rust byte scan.
function taskTagsBlockIdStart(line) {
  const trimmedEnd = taskTagsTrimEnd(line);
  const start = trimmedEnd.lastIndexOf("^");
  if (start === -1) return null;
  if (
    start === 0 ||
    !taskTagsIsWhitespace(taskTagsPrevCodePoint(line, start))
  ) {
    return null;
  }
  const id = trimmedEnd.slice(start + 1);
  if (id === "") return null;
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i);
    const ok =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      code === 0x2d ||
      code === 0x5f;
    if (!ok) return null;
  }
  return start;
}

// The identity `apply` refuses to change: checkbox run, `#task` presence,
// every inline field, and the block id. Compared as JSON; the Rust side
// compares the tuple directly.
function taskTagsSignature(line) {
  const prefix = taskTagsCheckboxPrefix(line) || "";
  const hasTask = taskLineTagsRead(line, taskLineTagsBuiltinCatalog()).bobOwned.some(
    (tag) => taskTagsEqualsAsciiCaseInsensitive(tag.name, "task"),
  );
  const fields = taskTagsInlineFields(line).map((span) =>
    line.slice(span.start, span.end),
  );
  const blockStart = taskTagsBlockIdStart(line);
  const blockId =
    blockStart == null ? null : taskTagsTrim(line.slice(blockStart));
  return JSON.stringify([prefix, hasTask, fields, blockId]);
}

// First whitespace-separated token at or after `from` equal to `marker`
// with whitespace on its left: `token_marker` (emoji priority/schedule
// stamps that new tags precede).
function taskTagsTokenMarker(line, marker) {
  let from = 0;
  while (true) {
    const at = line.indexOf(marker, from);
    if (at === -1) return null;
    if (at > 0 && taskTagsIsWhitespace(taskTagsPrevCodePoint(line, at))) {
      return at;
    }
    from = at + marker.length;
  }
}

// Key of an inline field span (`[k:: v]` or `(k:: v)`): leading brackets
// stripped, text before the first `::`, trimmed. Null when there is no key.
function taskTagsInlineFieldKey(field) {
  let keep = 0;
  while (
    keep < field.length &&
    (field[keep] === "[" || field[keep] === "(")
  ) {
    keep += 1;
  }
  const inner = field.slice(keep);
  const sep = inner.indexOf("::");
  if (sep === -1) return null;
  return taskTagsTrim(inner.slice(0, sep));
}

// Byte-preserving insert slot: after the task text, the intact
// `[fresh::] [refresh::] [keeps::] [unblocked::] [closed_at::]`
// `[created_at::]` run (absent fields omitted), and any catalog tags already
// clustered there; before every other field, emoji stamp, and the block id.
function taskTagsIsRunExtendingKey(key) {
  const trimmed = taskTagsTrim(key == null ? "" : String(key));
  return TASK_LINE_TAGS_RUN_EXTENDING_KEYS.some((name) =>
    taskTagsEqualsAsciiCaseInsensitive(trimmed, name),
  );
}

function taskTagsInsertionSlot(line) {
  let boundary = line.length;
  for (const field of taskTagsInlineFields(line)) {
    const key = taskTagsInlineFieldKey(line.slice(field.start, field.end));
    if (key == null) continue;
    if (taskTagsIsRunExtendingKey(key)) {
      continue;
    }
    boundary = Math.min(boundary, field.start);
  }
  for (const marker of TASK_LINE_TAGS_INSERT_MARKERS) {
    const at = taskTagsTokenMarker(line, marker);
    if (at != null) boundary = Math.min(boundary, at);
  }
  const blockStart = taskTagsBlockIdStart(line);
  if (blockStart != null) boundary = Math.min(boundary, blockStart);
  const contentEnd = taskTagsTrimEnd(line).length;
  return Math.min(boundary, contentEnd);
}

function taskTagsInsertTag(line, tag) {
  const body = taskTagsWithoutCR(line);
  const at = taskTagsInsertionSlot(body);
  let out = line.slice(0, at);
  if (at > 0 && !taskTagsIsWhitespace(taskTagsPrevCodePoint(line, at))) {
    out += " ";
  }
  out += tag;
  if (
    at < body.length &&
    !taskTagsIsWhitespace(taskTagsNextCodePoint(line, at))
  ) {
    out += " ";
  }
  out += line.slice(at);
  return out;
}

// Delete the token plus at most one adjacent space, like `remove_span`:
// a space before the token wins over one after it.
function taskTagsRemoveSpan(line, span) {
  const body = taskTagsWithoutCR(line);
  let start = span.start;
  let end = span.end;
  if (start > 0 && body[start - 1] === " ") start -= 1;
  else if (end < body.length && body[end] === " ") end += 1;
  return line.slice(0, start) + line.slice(end);
}

function taskTagsReplaceSpan(line, span, replacement) {
  return line.slice(0, span.start) + replacement + line.slice(span.end);
}

function taskTagsRefuse(code, message) {
  return { ok: false, code, message };
}

function taskTagsAddOne(line, catalog, name) {
  const entry = taskTagsCatalogLookup(catalog, name);
  if (entry == null) {
    if (taskTagsIsBobOwned(name)) {
      return taskTagsRefuse("bob_owned_tag", "Bob owns this tag");
    }
    return taskTagsRefuse("unknown_tag", "tag is not in the catalog");
  }
  if (taskTagsIsBobOwned(entry.name)) {
    return taskTagsRefuse("bob_owned_tag", "Bob owns this tag");
  }
  const tags = taskLineTagsRead(taskTagsWithoutCR(line), catalog);
  if (entry.group != null) {
    const old = tags.groupMembers.filter((tag) => tag.group === entry.group);
    const target = old.filter((tag) =>
      taskTagsEqualsAsciiCaseInsensitive(tag.name, entry.name),
    ).length;
    if (target === 1 && old.length === 1) return { ok: true, line };
    if (target === 1) {
      let next = line;
      for (let i = old.length - 1; i >= 0; i -= 1) {
        if (taskTagsEqualsAsciiCaseInsensitive(old[i].name, entry.name)) {
          continue;
        }
        next = taskTagsRemoveSpan(next, old[i].span);
      }
      return { ok: true, line: next };
    }
    if (old.length === 1) {
      return {
        ok: true,
        line: taskTagsReplaceSpan(line, old[0].span, entry.tag),
      };
    }
    if (old.length > 0) {
      let next = line;
      for (let i = old.length - 1; i >= 0; i -= 1) {
        next = taskTagsRemoveSpan(next, old[i].span);
      }
      return { ok: true, line: taskTagsInsertTag(next, entry.tag) };
    }
  } else if (
    tags.present.some((tag) =>
      taskTagsEqualsAsciiCaseInsensitive(tag.name, entry.name),
    )
  ) {
    return { ok: true, line };
  }
  return { ok: true, line: taskTagsInsertTag(line, entry.tag) };
}

function taskTagsRemoveOne(line, catalog, name) {
  const entry = taskTagsCatalogLookup(catalog, name);
  const owned = taskTagsIsBobOwned(name);
  if (entry == null && !owned && !taskTagsIsDeprecatedOff(name)) {
    return taskTagsRefuse("unknown_tag", "tag is not in the catalog");
  }
  if (owned && !taskTagsIsDeprecatedOff(name)) {
    return taskTagsRefuse("bob_owned_tag", "Bob owns this tag");
  }
  const tags = taskLineTagsRead(taskTagsWithoutCR(line), catalog);
  const targetGroup =
    entry != null && entry.group != null
      ? entry.group
      : taskTagsIsDeprecatedOff(name)
        ? TASK_LINE_TAGS_CLOCK_GROUP
        : null;
  const isOff =
    taskTagsEqualsAsciiCaseInsensitive(name, "off") ||
    taskTagsIsDeprecatedOff(name);
  let occurrences;
  if (isOff) {
    occurrences = tags.groupMembers.filter(
      (tag) => tag.group === TASK_LINE_TAGS_CLOCK_GROUP,
    );
  } else if (targetGroup != null) {
    occurrences = tags.groupMembers.filter(
      (tag) =>
        tag.group === targetGroup &&
        taskTagsEqualsAsciiCaseInsensitive(tag.name, name),
    );
  } else {
    occurrences = tags.present.filter((tag) =>
      taskTagsEqualsAsciiCaseInsensitive(tag.name, name),
    );
  }
  if (occurrences.length === 0) {
    const shielded = tags.protected.some(
      (tag) =>
        (isOff && tag.group === TASK_LINE_TAGS_CLOCK_GROUP) ||
        taskTagsEqualsAsciiCaseInsensitive(tag.name, name),
    );
    if (shielded) {
      return taskTagsRefuse(
        "protected_tag",
        "inside a link or field · edit the source",
      );
    }
    return { ok: true, line };
  }
  let next = line;
  for (let i = occurrences.length - 1; i >= 0; i -= 1) {
    next = taskTagsRemoveSpan(next, occurrences[i].span);
  }
  return { ok: true, line: next };
}

function taskLineTagsApply(line, catalog, edits) {
  const original = String(line == null ? "" : line);
  const list = Array.isArray(edits) ? edits : [];
  if (taskTagsCheckboxPrefix(taskTagsWithoutCR(original)) == null) {
    return taskTagsRefuse("unfamiliar_layout", "edit the line by hand");
  }
  const before = taskTagsSignature(taskTagsWithoutCR(original));
  let current = original;
  for (const edit of list) {
    let next = null;
    if (edit != null && typeof edit.add === "string") {
      next = taskTagsAddOne(current, catalog, edit.add);
    } else if (edit != null && typeof edit.remove === "string") {
      next = taskTagsRemoveOne(current, catalog, edit.remove);
    } else {
      throw new TypeError("taskLineTagsApply edits need { add } or { remove }");
    }
    if (!next.ok) return next;
    current = next.line;
  }
  if (taskTagsSignature(taskTagsWithoutCR(current)) !== before) {
    return taskTagsRefuse("unfamiliar_layout", "edit the line by hand");
  }
  if (list.length === 0) return { ok: true, line: original };
  return { ok: true, line: current };
}
