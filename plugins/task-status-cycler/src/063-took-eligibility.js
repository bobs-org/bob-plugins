// Took eligibility (plan:202612/took_ctrl_enter.md, phase eligibility).
// Mirrors bob-cli `src/native/capture/took.rs::check_eligibility`, including
// refusal precedence, custom status, already-Done-today mode, and unique
// (vault-relative path, block ID) resolution. The predicate is pure over a
// lossless Today snapshot, task text, settings, clock, and an injected
// resolver. bob-cli owns `tests/fixtures/took/eligibility.json`; the copy
// under `plugins/task-status-cycler/scripts/fixtures/took/` is byte-for-byte
// identical and is never hand-edited. Every case not marked `rust_only`
// applies here.

const TOOK_DEFAULT_STATUS_TYPES = Object.freeze({
  " ": "todo",
  "/": "in_progress",
  "*": "on_hold",
  x: "done",
  X: "done",
  "-": "cancelled",
});
const TOOK_COMPLETABLE_SYMBOLS = new Set([" ", "?", "*", "/"]);
const TOOK_OPEN_STATUS_TYPES = new Set(["todo", "in_progress", "on_hold", "empty"]);
const TOOK_COMPLETION_FIELD_RE = /\[completion::\s*([^\]]*)\]/gi;
const TOOK_TYPE_FIELD_RE = /\[(?:type|theme)::\s*([^\]]*?)\s*\]/i;
const TOOK_CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TOOK_FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function tookLogicalLines(text) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}

function tookVaultRelative(path) {
  let text = String(path || "").replace(/\\/g, "/");
  while (text.startsWith("./")) {
    text = text.slice(2);
  }
  const parts = [];
  for (const part of text.split("/")) {
    if (!part || part === ".") {
      continue;
    }
    if (part === "..") {
      if (parts.length) {
        parts.pop();
      } else {
        parts.push(part);
      }
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

function tookWithMarkdownExtension(path) {
  const relative = tookVaultRelative(path);
  if (!relative) {
    return "";
  }
  return MARKDOWN_EXTENSION_RE.test(relative) ? relative : `${relative}.md`;
}

function tookIndentLen(line) {
  const text = String(line || "");
  let indent = 0;
  while (text[indent] === " " || text[indent] === "\t") {
    indent += 1;
  }
  return indent;
}

function tookContainsTag(line, tag) {
  const text = String(line || "");
  const needle = String(tag || "");
  if (!needle) {
    return false;
  }
  let search = 0;
  while (search <= text.length) {
    const at = text.indexOf(needle, search);
    if (at < 0) {
      return false;
    }
    const end = at + needle.length;
    if (isPlainStandaloneTaskTagAt(text, at, end)) {
      return true;
    }
    search = at + 1;
  }
  return false;
}

function tookStatusTypes(settings) {
  const source = settings && typeof settings === "object" ? settings : {};
  const extra = source.status_types || source.statusTypes || {};
  return { ...TOOK_DEFAULT_STATUS_TYPES, ...extra };
}

function tookStatusType(symbol, settings) {
  const types = tookStatusTypes(settings);
  if (Object.prototype.hasOwnProperty.call(types, symbol)) {
    return types[symbol];
  }
  const normalized = normalizeTaskStatusSymbol(symbol);
  if (Object.prototype.hasOwnProperty.call(types, normalized)) {
    return types[normalized];
  }
  return "todo";
}

function tookIsOpenType(type) {
  return TOOK_OPEN_STATUS_TYPES.has(type);
}

function tookCompletionDates(line) {
  const dates = [];
  TOOK_COMPLETION_FIELD_RE.lastIndex = 0;
  let match;
  const text = String(line || "");
  while ((match = TOOK_COMPLETION_FIELD_RE.exec(text)) !== null) {
    dates.push(String(match[1] || "").trim());
  }
  return dates;
}

function tookStrictCalendarDate(value) {
  const match = TOOK_CALENDAR_DATE_RE.exec(String(value || ""));
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function tookCompletionIsToday(line, today) {
  const dates = tookCompletionDates(line);
  return dates.length === 1 && tookStrictCalendarDate(dates[0]) === today;
}

function tookLookupTask(taskText, blockId) {
  const id = String(blockId || "");
  if (!id || !BLOCK_ID_RE.test(id)) {
    return null;
  }
  const lines = tookLogicalLines(taskText);
  const hits = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lineContainsStandaloneBlockId(lines[index], id)) {
      hits.push(index);
    }
  }
  if (hits.length !== 1) {
    return null;
  }
  const lineIndex = hits[0];
  const line = lines[lineIndex];
  const status = getTaskStatusForLine(line, lineIndex);
  if (!status) {
    return null;
  }
  return { lineIndex, line, status };
}

function tookEventTaskAt(path, contents, lineIndex) {
  if (!isDailyNotePath(path)) {
    return false;
  }
  const lines = tookLogicalLines(contents);
  const scan = scanEventTaskClockLines(lines);
  if (scan.start === null) {
    return false;
  }
  if (lineIndex < scan.start || lineIndex >= scan.end) {
    return false;
  }
  if (scan.fenced.has(lineIndex)) {
    return false;
  }
  return parseEventTaskClockSpan(lines[lineIndex]) !== null;
}

function tookListItemBody(lineText) {
  const line = String(lineText || "");
  const listMatch = line.match(LIST_ITEM_MARKER_RE);
  if (!listMatch) {
    return null;
  }
  const body = listMatch[2] || "";
  const leadingWhitespace = (body.match(/^[ \t]*/) || [""])[0].length;
  const trailingWhitespace = (body.match(/[ \t]*$/) || [""])[0].length;
  const bodyStart = listMatch[1].length;
  const trimmedStart = bodyStart + leadingWhitespace;
  const trimmedEnd = bodyStart + body.length - trailingWhitespace;
  if (trimmedStart >= trimmedEnd) {
    return null;
  }
  return {
    body: line.slice(trimmedStart, trimmedEnd),
  };
}

function tookBareLink(body) {
  const text = String(body || "");
  const embedded = parseEmbeddedBlockTransclusions(text);
  const plain = parseNonEmbeddedBlockLinks(text);
  const candidates = embedded.length ? embedded : plain;
  if (candidates.length !== 1) {
    return null;
  }
  const candidate = candidates[0];
  if (candidate.startIndex !== 0 || candidate.endIndex !== text.length) {
    return null;
  }
  return {
    embedded: embedded.length === 1,
    pathPart: candidate.pathPart,
    blockId: candidate.blockId,
  };
}

function tookDedicatedLinkFromLine(lineText, includeStruck) {
  const item = tookListItemBody(lineText);
  if (!item) {
    return null;
  }
  const stripped = String(item.body || "").replace(/^(?:🍅[ \t]*)+/u, "");
  if (!stripped) {
    return null;
  }
  const direct = tookBareLink(stripped);
  if (direct) {
    const spans = getStrikethroughSpans(stripped);
    if (rangeIsStruck(0, stripped.length, spans) && !includeStruck) {
      return null;
    }
    return direct;
  }
  if (!includeStruck) {
    return null;
  }
  if (
    stripped.length < 5 ||
    !stripped.startsWith("~~") ||
    !stripped.endsWith("~~")
  ) {
    return null;
  }
  return tookBareLink(stripped.slice(2, -2));
}

function tookBulletRange(lines, bulletLine) {
  const indent = tookIndentLen(lines[bulletLine]);
  let end = bulletLine + 1;
  while (end < lines.length) {
    const line = String(lines[end] || "");
    if (line.trim() === "") {
      break;
    }
    if (tookIndentLen(line) <= indent) {
      break;
    }
    end += 1;
  }
  return { start: bulletLine, end };
}

function tookScanLedgerEntries(contents) {
  const lines = tookLogicalLines(contents);
  const section = findPomodorosSectionInLines(lines);
  if (!section) {
    return { lines, section: null, fenced: new Set(), entries: [] };
  }
  const fenced = getFencedLineNumbers(lines);
  const entries = [];
  for (let index = section.startLine; index <= section.endLine; index += 1) {
    if (fenced.has(index)) {
      continue;
    }
    const line = String(lines[index] || "");
    if (tookIndentLen(line) > 0) {
      continue;
    }
    const parsed = parsePomodoroEntryLineParts(line);
    if (!parsed) {
      continue;
    }
    const status = getTaskStatusForLine(line, index);
    if (!status) {
      continue;
    }
    entries.push({
      lineIndex: index,
      line: index + 1,
      status,
      parsed,
      open: status.symbol !== "x" && status.symbol !== "-" && status.symbol !== "X",
    });
  }
  return { lines, section, fenced, entries };
}

function tookIsOpenTimedEntry(entry) {
  return Boolean(entry && entry.open && !entry.parsed.placeholder);
}

// Whether any of these copies of the day has an open Pomodoro with a time
// range, including a future one or one with no children.
function tookDayHasOpenTimer(...texts) {
  return texts.some((text) =>
    typeof text === "string" && tookScanLedgerEntries(text).entries.some(tookIsOpenTimedEntry),
  );
}

function tookChildRange(lines, section, entryLine, fenced) {
  const endLine = section ? Math.min(section.endLine, lines.length - 1) : lines.length - 1;
  const range = [];
  for (let index = entryLine + 1; index <= endLine; index += 1) {
    if (fenced.has(index)) {
      continue;
    }
    const line = String(lines[index] || "");
    if (!line.trim() || !INDENTED_LIST_LINE_RE.test(line)) {
      break;
    }
    range.push(index);
  }
  return range;
}

function tookSessionLinks(scan, entryLine, includeStruck) {
  const range = tookChildRange(scan.lines, scan.section, entryLine, scan.fenced);
  if (!range.length) {
    return [];
  }
  const childIndent = tookIndentLen(scan.lines[range[0]]);
  const links = [];
  for (const index of range) {
    if (scan.fenced.has(index)) {
      continue;
    }
    if (tookIndentLen(scan.lines[index]) !== childIndent) {
      continue;
    }
    const link = tookDedicatedLinkFromLine(scan.lines[index], includeStruck);
    if (!link) {
      continue;
    }
    links.push({
      ...link,
      lineIndex: index,
      ledgerLine: index + 1,
    });
  }
  return links;
}

function tookTypeFromLine(line) {
  const match = String(line || "").match(TOOK_TYPE_FIELD_RE);
  const name = match ? String(match[1] || "").trim() : "";
  return name || null;
}

function tookNormalizeTypeKey(name) {
  return String(name || "").trim().toLowerCase();
}

function tookParseNoteFrontmatter(text) {
  const match = TOOK_FRONTMATTER_RE.exec(String(text || ""));
  if (!match) {
    return {};
  }
  const out = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (!field) {
      continue;
    }
    let value = field[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value === "true") {
      out[field[1]] = true;
    } else if (value === "false") {
      out[field[1]] = false;
    } else if (value.startsWith("[") && value.endsWith("]")) {
      out[field[1]] = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    } else {
      out[field[1]] = value;
    }
  }
  return out;
}

function tookNoteText(notes, path) {
  const relative = tookVaultRelative(path);
  const withMd = tookWithMarkdownExtension(relative);
  if (notes && Object.prototype.hasOwnProperty.call(notes, relative)) {
    return notes[relative];
  }
  if (notes && Object.prototype.hasOwnProperty.call(notes, withMd)) {
    return notes[withMd];
  }
  const stripped = relative.replace(MARKDOWN_EXTENSION_RE, "");
  if (notes && Object.prototype.hasOwnProperty.call(notes, stripped)) {
    return notes[stripped];
  }
  return "";
}

function tookIsHomeKind(frontmatter) {
  const type = String(frontmatter && frontmatter.type ? frontmatter.type : "");
  return /area/i.test(type) || /project/i.test(type);
}

function createTookNotesResolver(notes, options = {}) {
  const catalog = new Map(
    (Array.isArray(options.catalog) ? options.catalog : []).map((pair) => [
      tookNormalizeTypeKey(pair[0]),
      pair[1],
    ]),
  );
  const plan = options.plan && typeof options.plan === "object" ? options.plan : {};
  const source = notes && typeof notes === "object" ? notes : {};

  function resolve(fromPath, pathPart) {
    const from = tookWithMarkdownExtension(fromPath);
    const part = String(pathPart || "")
      .replace(/\\/g, "/")
      .replace(MARKDOWN_EXTENSION_RE, "");
    if (!part) {
      return from || null;
    }
    const keys = Object.keys(source);
    const exact = keys.find((key) => {
      const relative = tookVaultRelative(key);
      const noMd = relative.replace(MARKDOWN_EXTENSION_RE, "");
      return noMd === part || relative === part || relative === `${part}.md`;
    });
    if (exact) {
      return tookWithMarkdownExtension(exact);
    }
    const base = part.split("/").pop().toLowerCase();
    const matches = keys.filter((key) => {
      const name = tookVaultRelative(key)
        .split("/")
        .pop()
        .replace(MARKDOWN_EXTENSION_RE, "");
      return name.toLowerCase() === base;
    });
    if (matches.length === 1) {
      return tookWithMarkdownExtension(matches[0]);
    }
    return null;
  }

  function typeKey(path, line) {
    const field = tookTypeFromLine(line);
    if (field) {
      return tookNormalizeTypeKey(field);
    }
    const frontmatter = tookParseNoteFrontmatter(tookNoteText(source, path));
    if (frontmatter.task_type != null && tookIsHomeKind(frontmatter)) {
      const value = String(frontmatter.task_type).replace(/^\[\[|\]\]$/g, "");
      if (/^off$/i.test(value)) {
        return null;
      }
      if (value) {
        return tookNormalizeTypeKey(value);
      }
    }
    if (plan.default_type) {
      return tookNormalizeTypeKey(plan.default_type);
    }
    if (plan.reading_theme && tookContainsTag(line, "#reading")) {
      return tookNormalizeTypeKey(plan.reading_theme);
    }
    return null;
  }

  function type(path, line) {
    const key = typeKey(path, line);
    if (!key) {
      return { key: null, display: null };
    }
    return {
      key,
      display: catalog.has(key) ? catalog.get(key) : key,
    };
  }

  function clock(path, line) {
    const tagged = pomodoroClockLineTagResolution(line);
    if (tagged.source !== "default") {
      return {
        offClock: tagged.offClock,
        source: tagged.source,
        conflict: tagged.conflict,
      };
    }
    const frontmatter = tookParseNoteFrontmatter(tookNoteText(source, path));
    if (!tookIsHomeKind(frontmatter)) {
      return { offClock: false, source: "default", conflict: false };
    }
    const key = typeKey(path, line);
    const types = Array.isArray(frontmatter.offclock_types)
      ? frontmatter.offclock_types
      : [];
    if (key && types.some((item) => tookNormalizeTypeKey(item) === key)) {
      return { offClock: true, source: "note", conflict: false };
    }
    if (frontmatter.offclock === true) {
      return { offClock: true, source: "note", conflict: false };
    }
    return { offClock: false, source: "default", conflict: false };
  }

  return { resolve, type, clock };
}

function readTookTodaySnapshot(api, now) {
  try {
    if (!api || typeof api.snapshot !== "function") {
      return null;
    }
    const snapshot = api.snapshot(now);
    if (
      !snapshot ||
      typeof snapshot.path !== "string" ||
      typeof snapshot.day !== "string" ||
      typeof snapshot.text !== "string"
    ) {
      return null;
    }
    return snapshot;
  } catch (_error) {
    return null;
  }
}

function checkTookEligibility(input) {
  const request = input && typeof input === "object" ? input : {};
  const identity = request.identity && typeof request.identity === "object"
    ? request.identity
    : {};
  const identityPath = tookVaultRelative(identity.path || "");
  const sourcePath = tookVaultRelative(request.taskPath || "");
  if (!identityPath || identityPath !== sourcePath) {
    return { ok: false, reason: "not_task" };
  }
  const task = tookLookupTask(request.taskText, identity.block_id || identity.blockId);
  if (!task) {
    return { ok: false, reason: "not_task" };
  }
  if (!tookContainsTag(task.line, "#task")) {
    return { ok: false, reason: "not_task" };
  }

  const statusType = tookStatusType(task.status.symbol, request.settings);
  if (statusType === "cancelled" || task.status.symbol === "-") {
    return { ok: false, reason: "canceled" };
  }
  if (tookEventTaskAt(sourcePath, request.taskText, task.lineIndex)) {
    return { ok: false, reason: "event_task" };
  }
  if (isRecurringTaskLine(task.line)) {
    return { ok: false, reason: "recurring" };
  }
  if (
    tookContainsTag(task.line, "#gtd") &&
    (tookContainsTag(task.line, "#pre") || tookContainsTag(task.line, "#post"))
  ) {
    return { ok: false, reason: "checklist" };
  }

  const snapshot = request.snapshot;
  const today = String(request.today || "");
  if (
    !snapshot ||
    typeof snapshot.path !== "string" ||
    typeof snapshot.text !== "string"
  ) {
    return { ok: false, reason: "not_today" };
  }
  const dayPath = tookVaultRelative(snapshot.path);
  if (getDailyNoteDateFromPath(dayPath) !== today) {
    return { ok: false, reason: "not_today" };
  }
  const mode = request.mode === "already_done_today" ? "already_done_today" : "open_close";
  if (mode === "open_close") {
    if (
      !tookIsOpenType(statusType) ||
      !TOOK_COMPLETABLE_SYMBOLS.has(task.status.symbol)
    ) {
      return { ok: false, reason: "not_today" };
    }
  } else if (statusType !== "done" || !tookCompletionIsToday(task.line, today)) {
    return { ok: false, reason: "not_today" };
  }

  const scan = tookScanLedgerEntries(snapshot.text);
  const resolver = request.resolver && typeof request.resolver === "object"
    ? request.resolver
    : {};
  const matches = [];
  for (const entry of scan.entries) {
    if (!entry.open) {
      continue;
    }
    const links = tookSessionLinks(scan, entry.lineIndex, false);
    for (const link of links) {
      if (link.blockId !== (identity.block_id || identity.blockId)) {
        continue;
      }
      let resolved = null;
      try {
        resolved = typeof resolver.resolve === "function"
          ? resolver.resolve(dayPath, link.pathPart)
          : null;
      } catch (_error) {
        resolved = null;
      }
      if (resolved && tookVaultRelative(resolved) === identityPath) {
        matches.push({ entry, link });
      }
    }
  }
  // A link already under an open timed Pomodoro stays with that session, even
  // when a placeholder also holds one.
  if (matches.some((match) => tookIsOpenTimedEntry(match.entry))) {
    return { ok: false, reason: "running_session" };
  }
  if (matches.length === 0) {
    return { ok: false, reason: "no_placeholder_link" };
  }
  if (matches.length > 1) {
    return { ok: false, reason: "duplicate_link" };
  }

  const matched = matches[0];
  const placeholderOrdinal = scan.entries.findIndex(
    (entry) => entry.line === matched.entry.line,
  );
  if (placeholderOrdinal < 0) {
    return { ok: false, reason: "no_placeholder_link" };
  }
  const counted = tookSessionLinks(scan, matched.entry.lineIndex, true);
  const bulletRange = tookBulletRange(scan.lines, matched.link.lineIndex);
  let typeInfo = { key: null, display: null };
  try {
    if (typeof resolver.type === "function") {
      typeInfo = resolver.type(sourcePath, task.line) || typeInfo;
    }
  } catch (_error) {
    typeInfo = { key: null, display: null };
  }
  let clock = { offClock: false, source: "default", conflict: false };
  try {
    if (typeof resolver.clock === "function") {
      clock = resolver.clock(sourcePath, task.line) || clock;
    } else {
      const tagged = pomodoroClockLineTagResolution(task.line);
      clock = {
        offClock: tagged.offClock,
        source: tagged.source,
        conflict: tagged.conflict,
      };
    }
  } catch (_error) {
    clock = pomodoroClockLineTagResolution(task.line);
  }

  return {
    ok: true,
    identity: {
      path: identityPath,
      block_id: identity.block_id || identity.blockId,
    },
    source_line: task.lineIndex + 1,
    name: matched.entry.parsed.name,
    sibling_link_count: Math.max(0, counted.length - 1),
    bullet_range: [bulletRange.start, bulletRange.end],
    effective_type: typeInfo.display || null,
    effective_type_key: typeInfo.key || null,
    clock: {
      off_clock: Boolean(clock.offClock),
      source: clock.source || "default",
      conflict: Boolean(clock.conflict),
    },
    ledger_line: matched.entry.line,
    placeholder_ordinal: placeholderOrdinal,
  };
}
