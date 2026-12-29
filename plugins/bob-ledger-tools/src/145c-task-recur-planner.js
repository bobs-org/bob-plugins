// Pure close and reopen planners mirroring bob-cli's task_recur::spawn.
function taskRecurRawLines(contents) { return String(contents || "").match(/[^\n]*\n|[^\n]+$/gu) || []; }
function taskRecurLogical(raw) { return String(raw || "").replace(/\r?\n$/u, ""); }
function taskRecurEol(raw) { return String(raw || "").endsWith("\r\n") ? "\r\n" : String(raw || "").endsWith("\n") ? "\n" : ""; }
function taskRecurIndent(line) { return (String(line || "").match(/^[ \t]*/u) || [""])[0].length; }
function taskRecurListItem(line) {
  const match = String(line || "").match(/^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(.*)$/u);
  return match ? { indent: match[1].length, body: match[2] } : null;
}
function taskRecurCheckbox(line) {
  const item = taskRecurListItem(line); if (!item) return null;
  const match = item.body.match(/^\[([ xX>?*/-])\][ \t]*(.*)$/u);
  return match ? { indent: item.indent, mark: match[1], body: match[2], prefix: String(line).slice(0, String(line).indexOf("[")) + "[" } : null;
}
function taskRecurSetCheckbox(line, mark) {
  return String(line || "").replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)[ xX>?*/-](\])/u, `$1${mark}$2`);
}
function taskRecurInlineFields(line) {
  const fields = {};
  const re = /\[([A-Za-z][\w-]*)::\s*([^\]]*?)\s*\]/gu;
  for (const match of String(line || "").matchAll(re)) fields[match[1]] = match[2];
  return fields;
}
function taskRecurRemoveField(line, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return String(line || "").replace(new RegExp(`\\s*\\[${escaped}::[^\\]]*\\]`, "giu"), "");
}
function taskRecurRemoveFields(line, keys) { return keys.reduce((value, key) => taskRecurRemoveField(value, key), String(line || "")); }
function taskRecurBlockId(line) {
  const match = String(line || "").match(/\s+\^([A-Za-z0-9-]+)\s*$/u);
  return match ? match[1] : null;
}
function taskRecurStripTrailingId(line) {
  return String(line || "").replace(/\s+\^[A-Za-z0-9-]+\s*$/u, "").trimEnd();
}
// A raw row without the block ID it ends in. The line ending stays, and a row
// that held only the ID goes with it.
function taskRecurDropRowId(raw) {
  const line = taskRecurLogical(raw);
  if (blockIdsTrailing(line) === null) return raw;
  const kept = line.slice(0, line.lastIndexOf("^")).trimEnd();
  return kept.trim() ? `${kept}${taskRecurEol(raw)}` : "";
}
function taskRecurAppendId(line, id) { return `${String(line || "").trimEnd()} ^${id}`; }
function taskRecurTags(line) { return [...String(line || "").matchAll(/(^|\s)#([\p{L}\p{N}_-]+)/gu)].map((match) => match[2].toLowerCase()); }
function taskRecurIsChecklist(line) {
  const tags = new Set(taskRecurTags(line));
  return tags.has("gtd") && (tags.has("pre") || tags.has("post"));
}
function taskRecurIsTaskLine(line) { return Boolean(taskRecurCheckbox(line)); }
function taskRecurTaskDescription(line) {
  let body = taskRecurCheckbox(line)?.body || "";
  body = taskRecurRemoveFields(body, Object.keys(taskRecurInlineFields(body)));
  body = taskRecurStripTrailingId(body);
  body = body.replace(/(^|\s)#[\p{L}\p{N}_-]+/gu, " ");
  return body.replace(/\s+/gu, " ").trim();
}
function taskRecurOccurrenceIdDescription(line, description) {
  const tags = taskRecurTags(line).filter((tag) => !["task", "pre", "post"].includes(tag));
  return [description, ...tags.map((tag) => `#${tag}`)].filter(Boolean).join(" ");
}
function taskRecurDatesFromLine(line) {
  const fields = taskRecurInlineFields(line);
  const valid = (key) => taskRecurDateParts(fields[key]) ? fields[key] : null;
  return { start: valid("start"), scheduled: valid("scheduled"), due: valid("due") };
}
function taskRecurRuleFromLine(line) {
  const fields = taskRecurInlineFields(line);
  if (fields.repeat !== undefined) return fields.repeat;
  const emoji = String(line || "").match(/🔁\s*([^\[]*?)(?=\s+\[|\s+\^|$)/u);
  return emoji ? emoji[1].trim() : null;
}
// The last row of the block at `start`, as bob-cli bounds a task: the first
// filled line indented no deeper ends it, a heading included, and blank lines
// after the last row stay outside.
function taskRecurBlockEnd(lines, start, indent) {
  let end = start;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    if (taskRecurIndent(lines[i]) <= indent) break;
    end = i;
  }
  return end;
}
function taskRecurChildren(lines, ownerIndex) {
  const ownerItem = taskRecurListItem(lines[ownerIndex]);
  if (!ownerItem) return [];
  const end = taskRecurBlockEnd(lines, ownerIndex, ownerItem.indent);
  const stack = [{ line: ownerIndex, indent: ownerItem.indent, parent: null }];
  const all = [];
  for (let i = ownerIndex + 1; i <= end; i += 1) {
    const item = taskRecurListItem(lines[i]);
    if (!item) continue;
    while (stack.length && stack.at(-1).indent >= item.indent) stack.pop();
    const parent = stack.at(-1);
    if (!parent) continue;
    const node = { line: i, indent: item.indent, parent: parent.line };
    all.push(node); stack.push(node);
  }
  const direct = all.filter((node) => node.parent === ownerIndex);
  return direct.map((node) => {
    let childEnd = end;
    for (let i = node.line + 1; i <= end; i += 1) {
      const item = taskRecurListItem(lines[i]);
      if (item && item.indent <= node.indent) { childEnd = i - 1; break; }
    }
    return { line: node.line, end: childEnd, indent: node.indent, zone: taskRecurZone(lines[node.line]) };
  });
}
function taskRecurZone(line) {
  const logical = String(line || "");
  if (/\*\*LINKS(?: TO)?:\*\*/iu.test(logical)) return "links";
  if (/\*\*LINKED FROM:\*\*/iu.test(logical)) return "linkedFrom";
  if (/\*\*(?:CANCEL|SCHEDULE|REOPEN|WORK|ROTTEN|AGENT) LOG\*\*/iu.test(logical)) return "log";
  const drawer = logical.match(/^\s*(?:[-*+]|\d+[.)])\s+\*\*([^*]+)\*\*\s*$/u);
  if (drawer) return drawer[1].trim().toLowerCase() === "notes" ? "notes" : "drawer";
  const checkbox = taskRecurCheckbox(logical);
  if (checkbox && /(?:^|\s)#task(?:\s|$)/u.test(logical)) return "task";
  if (checkbox) return "req";
  if (/\b(?:DEPENDS-ON|BLOCKS|MOVED):/iu.test(logical)) return "links";
  return "note";
}
function taskRecurChildRows(raw, child) { return raw.slice(child.line, child.end + 1); }
function taskRecurReqNodes(lines, child) {
  const nodes = [];
  for (let i = child.line; i <= child.end; i += 1) {
    const checkbox = taskRecurCheckbox(lines[i]);
    if (checkbox) nodes.push({ line: i, mark: checkbox.mark, once: taskRecurTags(lines[i]).includes("once") });
  }
  return nodes;
}
function taskRecurInsideOnce(node, nodes) {
  return nodes.some((once) => once.once && node.line > once.line && node.line <= once.end);
}
function taskRecurReqBranch(lines, child) {
  const nodes = taskRecurReqNodes(lines, child);
  for (const node of nodes) {
    node.end = child.end;
    for (let i = node.line + 1; i <= child.end; i += 1) {
      const next = taskRecurCheckbox(lines[i]);
      if (next && taskRecurIndent(lines[i]) <= taskRecurIndent(lines[node.line])) { node.end = i - 1; break; }
    }
  }
  return nodes;
}
// Copy a branch that stays behind as the record, with its requirements open
// again. The closed occurrence keeps every row's ID, so the copy drops them
// all: `idLines` are the note's live lines that end in one.
function taskRecurResetReqChunk(rawChunk, child, nodes, idLines) {
  const output = rawChunk.map((row, index) => idLines.has(child.line + index) ? taskRecurDropRowId(row) : row);
  const onceRoots = nodes.filter((node) => node.once);
  let reset = 0;
  for (const node of nodes) {
    if (onceRoots.some((once) => node.line >= once.line && node.line <= once.end)) continue;
    reset += 1;
    const index = node.line - child.line;
    // An ID that stood before the field is at the end once the field is gone.
    if (output[index] !== undefined) output[index] = taskRecurDropRowId(taskRecurRemoveField(taskRecurSetCheckbox(output[index], " "), "created_at"));
  }
  let once = 0;
  for (const root of onceRoots) {
    once += nodes.filter((node) => node.line === root.line).length;
    for (let i = root.line; i <= root.end; i += 1) if (output[i - child.line] !== undefined) output[i - child.line] = "";
  }
  return { output, reset, once };
}
function taskRecurCountKept(lines, child) {
  let notes = 0; let logs = 0;
  if (taskRecurZone(lines[child.line]) === "log") {
    // A logged SASE block belongs to its entry and is no row of its own.
    const { live } = taskMarkdownIndex(lines, null);
    for (let i = child.line; i <= child.end; i += 1) if (live[i] && lines[i].trim()) logs += 1;
    return { notes, logs };
  }
  for (let i = child.line; i <= child.end; i += 1) {
    // Bob's warning on the task is no note.
    if (i === child.line && taskAnatomyWarningKind(lines[i]) !== null) continue;
    const zone = taskRecurZone(lines[i]);
    if (zone === "note" && (i > child.line || taskRecurZone(lines[child.line]) !== "notes")) notes += 1;
  }
  return { notes, logs };
}
function taskRecurUsedIds(text) {
  const ids = [];
  for (const match of String(text || "").matchAll(/(?:^|\s)\^([A-Za-z0-9-]+)(?=\s|$)/gmu)) ids.push(match[1]);
  return ids;
}
function taskRecurCloseKind(input) {
  const value = input.kind;
  if (typeof value === "string") return { type: value.toLowerCase(), reason: input.reason || null };
  if (value && typeof value === "object") return { type: String(value.type || value.kind || "done").toLowerCase(), reason: value.reason || null };
  return { type: "done", reason: input.reason || null };
}
function taskRecurClock(input) {
  const nested = input && input.clock && typeof input.clock === "object" ? input.clock : null;
  const value = (nested && typeof nested.at === "string" && nested.at)
    || (nested && typeof nested.minute === "string" && nested.minute)
    || (typeof (input && input.clock) === "string" && input.clock)
    || (typeof (input && input.at) === "string" && input.at)
    || "";
  const text = String(value);
  const match = text.match(/^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?/u);
  return match ? { day: match[1], minute: `${match[1]}T${match[2]}:${match[3]}`, stamp: `${match[1]} ${match[2]}:${match[3]}` } : null;
}
function taskRecurSetCloseFields(line, type, clock) {
  const id = taskRecurBlockId(line);
  let result = taskRecurRemoveFields(taskRecurStripTrailingId(line), ["completion", "cancelled", "closed_at"]);
  result += type === "done" ? ` [completion:: ${clock.day}]` : ` [cancelled:: ${clock.day}]`;
  if (id) result = `${result} ^${id}`;
  const placed = typeof taskInstantsPlace === "function"
    ? taskInstantsPlace(result, "closed_at", clock.minute)
    : null;
  if (placed && !placed.refused && placed.line) return placed.line;
  const field = ` [closed_at:: ${clock.minute}]`;
  if (/\s\[repeat::/u.test(result)) return result.replace(/(\s\[repeat::)/u, `${field}$1`);
  return id ? result.replace(/(\s\^[A-Za-z0-9-]+\s*$)/u, `${field}$1`) : `${result}${field}`;
}
function taskRecurMakeSpawnLine(original, dates, today, status, id) {
  let line = taskRecurStripTrailingId(original);
  line = taskRecurRemoveFields(line, ["fresh", "keeps", "unblocked", "created_at", "closed_at", "completion", "cancelled", "id", "dependsOn", "snooze", "snoozed", "snoozed_until", "created", "start", "scheduled", "due"]);
  line = line.replace(/(^|[ \t])#(?:prj_is_blocked|awaiting_reply)(?=[ \t]|$)/gu, "$1").replace(/ {2,}/gu, " ").trimEnd();
  line = taskRecurSetCheckbox(line, status);
  const fields = [];
  if (dates.start) fields.push(`[start:: ${dates.start}]`);
  if (dates.scheduled) fields.push(`[scheduled:: ${dates.scheduled}]`);
  if (dates.due) fields.push(`[due:: ${dates.due}]`);
  fields.push(`[created:: ${today}]`);
  if (id) fields.push(`^${id}`);
  return `${line} ${fields.join(" ")}`.trim();
}
function taskRecurFormatLink(id) { return `[[#^${id}]]`; }
function taskRecurRelationLine(indent, label, target, inverse = false) {
  return `${indent}- 🪢 **${inverse ? "LINKED FROM" : "LINKS"}:** ${label} ${taskRecurFormatLink(target)}`;
}
function taskRecurRelationEntries(line) {
  if (!/\*\*LINKED FROM:\*\*/iu.test(line)) return null;
  if (/\*\*LINKED FROM:\*\*[^\[]*\[\[/iu.test(line) && !/\]\](?:\s+\([^)]*\))?(?:,\s*\[\[|\s*$)/u.test(line)) return null;
  const result = [];
  const marker = "**LINKED FROM:**";
  const tail = String(line).slice(String(line).indexOf(marker) + marker.length).replace(/^\s*/u, "");
  const re = /\[\[([^\]]+)\]\](?:\s+\(([^)]*)\))?/gu;
  let match;
  let consumed = "";
  while ((match = re.exec(tail))) {
    const before = tail.slice(consumed.length, match.index).replace(/^[,\s]+|[,\s]+$/gu, "");
    if (before) return null;
    result.push({ target: `[[${match[1].split("|")[0]}]]`, label: match[2] || null });
    consumed = tail.slice(0, re.lastIndex);
  }
  if (!result.length || tail.slice(consumed.length).replace(/^[,\s]+|[,\s]+$/gu, "")) return null;
  return result;
}
function taskRecurFormatLinkedFrom(indent, entries) {
  const rendered = entries.slice().sort((a, b) => a.target.localeCompare(b.target) || String(a.label || "").localeCompare(String(b.label || ""))).map((entry) => `${entry.target}${entry.label ? ` (${entry.label})` : ""}`);
  return `${indent}- 🪢 **LINKED FROM:** ${rendered.join(", ")}`;
}
function taskRecurDirectChildrenForOwner(lines, ownerIndex) { return taskRecurChildren(lines, ownerIndex); }
function taskRecurCreateMirror(lines, ownerIndex, spawnId) {
  const children = taskRecurDirectChildrenForOwner(lines, ownerIndex).filter((child) => taskRecurZone(lines[child.line]) === "linkedFrom");
  const entries = [];
  for (const child of children) {
    const parsed = taskRecurRelationEntries(lines[child.line]);
    if (!parsed) return { error: { kind: "malformed_relation", message: "malformed LINKED FROM relation on recurring task" } };
    entries.push(...parsed);
  }
  const source = taskRecurFormatLink(spawnId);
  if (!entries.some((entry) => entry.target === source && entry.label === "recurred from")) entries.push({ target: source, label: "recurred from" });
  if (children.length) {
    const first = children[0]; const indent = (String(lines[first.line]).match(/^[ \t]*/u) || [""])[0];
    return { replacements: [[first.line, taskRecurFormatLinkedFrom(indent, entries)], ...children.slice(1).map((child) => [child.line, ""])] };
  }
  const indent = `${" ".repeat(taskRecurIndent(lines[ownerIndex]))}\t`;
  // Below a leading Cancel Log and answer, where every link writer puts it.
  let at = ownerIndex + 1;
  for (const child of taskRecurDirectChildrenForOwner(lines, ownerIndex)) {
    if (!taskAnatomyIsCancelLog(lines[child.line]) && !taskAnatomyAnswerRange(lines[child.line])) break;
    at = child.end + 1;
    while (at > child.line + 1 && !String(lines[at - 1]).trim()) at -= 1;
  }
  return { insertion: [at, taskRecurFormatLinkedFrom(indent, [{ target: source, label: "recurred from" }])] };
}
function taskRecurTaskRows(lines) {
  const tasks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const checkbox = taskRecurCheckbox(lines[i]);
    if (!checkbox) continue;
    tasks.push({ line: i, status: checkbox.mark, indent: checkbox.indent, description: taskRecurTaskDescription(lines[i]), rule: taskRecurRuleFromLine(lines[i]) });
  }
  return tasks;
}
function taskRecurInsertCancelLog(contents, taskLine, stamp, reason) {
  const raw = taskRecurRawLines(contents); const logical = raw.map(taskRecurLogical);
  const children = taskRecurChildren(logical, taskLine);
  const existing = children.find((child) => taskRecurZone(logical[child.line]) === "log" && /CANCEL LOG/iu.test(logical[child.line]));
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";
  if (existing) {
    const headerIndent = (logical[existing.line].match(/^[ \t]*/u) || [""])[0];
    let entryIndent = `${headerIndent}\t`;
    const firstEntry = logical.slice(existing.line + 1, existing.end + 1).find((line) => line.trim());
    if (firstEntry && taskRecurIndent(firstEntry) > taskRecurIndent(logical[existing.line])) entryIndent = (firstEntry.match(/^[ \t]*/u) || [entryIndent])[0];
    raw.splice(existing.line + 1, 0, `${entryIndent}- *${stamp}* — ${reason}${eol}`);
    return raw.join("");
  }
  const parentIndent = (logical[taskLine].match(/^[ \t]*/u) || [""])[0];
  const firstChild = children.length ? logical[children[0].line] : "";
  const headIndent = firstChild ? (firstChild.match(/^[ \t]*/u) || [`${parentIndent}\t`])[0] : `${parentIndent}\t`;
  const entryIndent = `${headIndent}\t`;
  raw.splice(taskLine + 1, 0, `${headIndent}- ❌ **CANCEL LOG**${eol}`, `${entryIndent}- *${stamp}* — ${reason}${eol}`);
  return raw.join("");
}
function taskRecurShouldChain(autoLink, checklist, leftRecord, authoredId) {
  const scope = String(autoLink || "smart").toLowerCase().replace(/-/gu, "_");
  if (scope === "all") return true;
  if (scope === "non_checklist") return !checklist;
  if (scope === "off") return false;
  return !checklist || leftRecord || authoredId;
}
function taskRecurRefusal(kind, message) { return { ok: false, kind, message }; }

function taskRecurPlanClose(input = {}) {
  const contents = String(input.contents || "");
  const raw = taskRecurRawLines(contents); const lines = raw.map(taskRecurLogical);
  const taskLine = Number.isInteger(input.taskLine) ? input.taskLine : Number.isInteger(input.task_line) ? input.task_line : 0;
  const task = taskRecurTaskRows(lines).find((row) => row.line === taskLine);
  if (!task) return taskRecurRefusal("task_missing", "recurring task line was not found");
  if (["x", "X", "-"].includes(task.status)) return taskRecurRefusal("task_not_open", "recurring task is already closed");
  const original = lines[taskLine];
  const kind = taskRecurCloseKind(input);
  if (!task.rule) return taskRecurRefusal("not_recurring", "task has no recurrence rule");
  const clock = taskRecurClock(input);
  if (!clock) return taskRecurRefusal("invalid_clock", "recurring task close requires a YYYY-MM-DDTHH:mm clock");
  if (kind.type === "stop") {
    const closed = taskRecurSetCloseFields(taskRecurSetCheckbox(original, "-"), "skip", clock);
    const output = raw.slice(); output[taskLine] = `${closed}${taskRecurEol(raw[taskLine])}`;
    const reason = kind.reason && String(kind.reason).trim() ? `🛑 series ended · ${String(kind.reason).trim()}` : "🛑 series ended";
    const postimage = taskRecurInsertCancelLog(output.join(""), taskLine, clock.stamp, reason);
    return { ok: true, postimage, summary: { spawn_line: "", next_dates: null, still_due: false, skipped: false, stopped: true, moved_requirements: 0, moved_drawers: [], moved_subtasks: 0, reset_requirements: 0, kept_notes: 0, kept_logs: 0, kept_stubs: 0, kept_once: 0, chain_target: null, minted_ids: [] } };
  }
  if (!["done", "skip"].includes(kind.type)) return taskRecurRefusal("unsupported_close_kind", "unsupported recurring close kind");
  const rule = taskRecurParseRule(task.rule);
  if (!rule) return taskRecurRefusal("invalid_rule", `unsupported recurrence rule: '${task.rule.trim()}'`);
  const dates = taskRecurDatesFromLine(original);
  let nextResult = taskRecurNextDates(rule, dates, clock.day);
  if (!nextResult.ok) return taskRecurRefusal(nextResult.kind === "undated" ? "undated" : "invalid_rule", nextResult.message);
  let next = nextResult.dates; let stillDue = false;
  const nextReference = taskRecurReference(next);
  if (!rule.whenDone && nextReference && nextReference <= clock.day) {
    stillDue = true;
    nextResult = taskRecurNextDates(rule, next, clock.day);
    if (!nextResult.ok) return taskRecurRefusal("invalid_rule", nextResult.message);
    next = nextResult.dates;
  }
  const children = taskRecurChildren(lines, taskLine);
  const idLines = new Set(blockIdsLiveRows(lines).map((row) => row.line));
  const summary = { spawn_line: "", next_dates: next, still_due: stillDue, skipped: kind.type === "skip", stopped: false, moved_requirements: 0, moved_drawers: [], moved_subtasks: 0, reset_requirements: 0, kept_notes: 0, kept_logs: 0, kept_stubs: 0, kept_once: 0, chain_target: null, minted_ids: [] };
  const moved = new Map(); const removeRanges = [];
  const addMoved = (zone, rows) => { if (!moved.has(zone)) moved.set(zone, []); moved.get(zone).push(rows); };
  for (const child of children) {
    const zone = taskRecurZone(lines[child.line]);
    const chunk = taskRecurChildRows(raw, child);
    if (zone === "req") {
      const nodes = taskRecurReqBranch(lines, child);
      const hasOnce = nodes.some((node) => node.once);
      const allOpen = nodes.every((node) => node.mark === " ");
      if (nodes[0] && nodes[0].once) summary.kept_once += nodes.filter((node) => node.once).length;
      else if (allOpen && !hasOnce) {
        summary.moved_requirements += nodes.length; addMoved("reqs", chunk); removeRanges.push([child.line, child.end]);
      } else {
        const copy = taskRecurResetReqChunk(chunk, child, nodes, idLines);
        summary.reset_requirements += copy.reset; summary.kept_once += copy.once; summary.moved_requirements += copy.reset;
        if (copy.output.some((line) => line.trim())) addMoved("reqs", copy.output);
      }
      summary.kept_stubs += nodes.filter((node) => ["-", ">"].includes(node.mark)).length;
    } else if (zone === "drawer") {
      const title = lines[child.line].match(/^\s*(?:[-*+]|\d+[.)])\s+\*\*([^*]+)\*\*/u)?.[1]?.trim();
      summary.moved_drawers.push(title || ""); addMoved("drawers", chunk); removeRanges.push([child.line, child.end]);
    } else if (zone === "task" && taskRecurCheckbox(lines[child.line]) && !["x", "X", "-"].includes(taskRecurCheckbox(lines[child.line]).mark)) {
      summary.moved_subtasks += 1; addMoved("authored", chunk); removeRanges.push([child.line, child.end]);
    } else {
      const counts = taskRecurCountKept(lines, child); summary.kept_notes += counts.notes; summary.kept_logs += counts.logs;
    }
  }
  const currentRef = taskRecurReference(dates);
  if (!currentRef) return taskRecurRefusal("undated", `recurring task has no due, scheduled, or start date for rule '${task.rule}'`);
  const originalId = taskRecurBlockId(original);
  if (originalId && taskRecurUsedIds(contents).filter((id) => id === originalId).length > 1) return taskRecurRefusal("duplicate_block_id", `block ID ^${originalId} is duplicated in this note`);
  const leftRecord = children.some((child) => !removeRanges.some(([start, end]) => child.line >= start && child.line <= end));
  const authoredId = Boolean(originalId && !taskRecurIsMintedOccurrenceId(originalId, currentRef));
  const makeChain = taskRecurShouldChain(input.autoLink ?? input.auto_link ?? "smart", taskRecurIsChecklist(original), leftRecord, authoredId);
  const used = new Set([...(Array.isArray(input.usedIds) ? input.usedIds : Array.isArray(input.used_ids) ? input.used_ids : []), ...taskRecurUsedIds(contents)]);
  let closedLine = taskRecurSetCheckbox(original, kind.type === "done" ? "x" : "-");
  let spawnId = null; let mirror = null;
  if (makeChain) {
    const idDescription = taskRecurOccurrenceIdDescription(original, task.description);
    const ownerId = originalId || taskRecurMintOccurrenceId(idDescription, null, currentRef, used);
    if (!originalId) { used.add(ownerId); closedLine = taskRecurAppendId(closedLine, ownerId); summary.minted_ids.push(ownerId); }
    const minted = taskRecurMintOccurrenceId(idDescription, originalId || ownerId, taskRecurReference(next), used);
    used.add(minted); spawnId = minted; summary.minted_ids.push(minted); summary.chain_target = ownerId;
    mirror = taskRecurCreateMirror(lines, taskLine, minted);
    if (mirror.error) return taskRecurRefusal(mirror.error.kind, mirror.error.message);
  }
  closedLine = taskRecurSetCloseFields(closedLine, kind.type, clock);
  const earliest = [next.start, next.scheduled, next.due].filter(Boolean).sort()[0] || null;
  const spawnStatus = earliest && earliest > clock.day ? "?" : " ";
  const spawnLine = taskRecurMakeSpawnLine(original, next, clock.day, spawnStatus, spawnId);
  summary.spawn_line = spawnLine;
  if (spawnId) {
    const childIndent = `${" ".repeat(taskRecurIndent(original))}\t`;
    addMoved("managed", [`${taskRecurRelationLine(childIndent, "recurred from", summary.chain_target)}${raw[taskLine].endsWith("\r\n") ? "\r\n" : "\n"}`]);
  }
  const zoneOrder = ["reqs", "drawers", "authored", "managed"];
  const spawnRows = [];
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";
  // A row that was last in a note with no final newline is not last any more.
  for (const zone of zoneOrder) for (const chunk of moved.get(zone) || []) {
    spawnRows.push(...chunk.map((row) => row && !taskRecurEol(row) ? `${row}${eol}` : row));
  }
  const insertion = [`${spawnLine}${eol}`, ...spawnRows];
  const output = raw.slice();
  for (const [start, end] of removeRanges) for (let i = start; i <= Math.min(end, output.length - 1); i += 1) output[i] = "";
  output[taskLine] = `${closedLine}${taskRecurEol(raw[taskLine]) || eol}`;
  if (mirror && mirror.replacements) for (const [index, replacement] of mirror.replacements) output[index] = replacement ? `${replacement}${raw[index].endsWith("\r\n") ? "\r\n" : raw[index].endsWith("\n") ? "\n" : ""}` : "";
  if (mirror && mirror.insertion) {
    const [at, line] = mirror.insertion; output.splice(at, 0, `${line}${eol}`);
  }
  const insertionLength = insertion.length;
  output.splice(taskLine, 0, ...insertion);
  let postimage = output.join("");
  if (kind.type === "skip") {
    const reason = kind.reason && String(kind.reason).trim() ? String(kind.reason).trim() : "skipped this occurrence";
    postimage = taskRecurInsertCancelLog(postimage, taskLine + insertionLength, clock.stamp, reason);
  }
  return { ok: true, postimage, summary };
}

function taskRecurReopenLine(line) {
  return taskRecurRemoveFields(taskRecurSetCheckbox(line, " "), ["completion", "cancelled", "closed_at"]);
}
function taskRecurParseRelationId(line, label) {
  const parsed = taskRecurRelationEntries(line);
  if (!parsed) return null;
  const entry = parsed.find((item) => item.label === label);
  const match = entry && entry.target.match(/^\[\[#\^([A-Za-z0-9-]+)\]\]$/u);
  return match ? match[1] : null;
}
function taskRecurWithoutLinkedFromTarget(line, targetId) {
  const entries = taskRecurRelationEntries(line);
  if (!entries) return null;
  const target = taskRecurFormatLink(targetId);
  const kept = entries.filter((entry) => !(entry.label === "recurred from" && entry.target === target));
  return kept;
}
function taskRecurRelationTargets(line, label, targetId) {
  const target = `[[#^${String(targetId || "")}]]`;
  const text = String(line || "");
  return text.includes(`${label} ${target}`) || text.includes(`(${label}) ${target}`);
}
function taskRecurReopenLog(contents, rootLine, stamp) {
  const raw = taskRecurRawLines(contents); const logical = raw.map(taskRecurLogical);
  const children = taskRecurChildren(logical, rootLine);
  const marker = children.find((child) => /REOPEN LOG/iu.test(logical[child.line]));
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";
  if (marker) {
    const indent = `${(logical[marker.line].match(/^[ \t]*/u) || [""])[0]}\t`;
    raw.splice(marker.line + 1, 0, `${indent}- *${stamp}* — reopened${eol}`);
  } else {
    const parentIndent = (logical[rootLine].match(/^[ \t]*/u) || [""])[0];
    raw.splice(rootLine + 1, 0, `${parentIndent}\t- 📬 **REOPEN LOG**${eol}`, `${parentIndent}\t\t- *${stamp}* — reopened${eol}`);
  }
  return raw.join("");
}
// The requirement copies that closing wrote for the branches still on the
// closed row. A copy that was edited since does not match, and is kept.
function taskRecurResetCopies(raw, lines, closedChildren) {
  const idLines = new Set(blockIdsLiveRows(lines).map((row) => row.line));
  const copies = new Set();
  for (const child of closedChildren) {
    if (taskRecurZone(lines[child.line]) !== "req") continue;
    const nodes = taskRecurReqBranch(lines, child);
    if (nodes[0] && nodes[0].once) continue;
    copies.add(taskRecurResetReqChunk(taskRecurChildRows(raw, child), child, nodes, idLines).output.join("").trimEnd());
  }
  return copies;
}
function taskRecurPlanReopenReversal(input = {}) {
  const contents = String(input.contents || ""); const raw = taskRecurRawLines(contents); const lines = raw.map(taskRecurLogical);
  const closedLine = Number.isInteger(input.closedLine) ? input.closedLine : Number.isInteger(input.closed_line) ? input.closed_line : 0;
  const closed = taskRecurTaskRows(lines).find((task) => task.line === closedLine);
  if (!closed || !["x", "X", "-"].includes(closed.status)) return { state: "no_spawn" };
  const closedId = taskRecurBlockId(lines[closedLine]);
  const closedChildren = taskRecurChildren(lines, closedLine);
  const linked = closedChildren.find((child) => taskRecurZone(lines[child.line]) === "linkedFrom");
  const spawnId = linked ? taskRecurParseRelationId(lines[linked.line], "recurred from") : null;
  let spawn = null;
  const tasks = taskRecurTaskRows(lines);
  if (spawnId) spawn = tasks.find((task) => task.line < closedLine && taskRecurBlockId(lines[task.line]) === spawnId && !["x", "X", "-"].includes(task.status)) || null;
  if (!spawn) {
    spawn = tasks.slice().reverse().find((task) => task.line < closedLine && task.indent === closed.indent && !["x", "X", "-"].includes(task.status) && task.description === closed.description && task.rule === closed.rule && lines.slice(taskRecurBlockEnd(lines, task.line, task.indent) + 1, closedLine).every((line) => !line.trim())) || null;
  }
  if (!spawn) return { state: "no_spawn" };
  if (spawn.description !== closed.description || spawn.rule !== closed.rule) return { state: "spawn_edited" };
  const clock = taskRecurClock(input);
  if (!clock) return { state: "no_spawn" };
  const spawnChildren = taskRecurChildren(lines, spawn.line);
  const reopened = taskRecurReopenLine(lines[closedLine]);
  const ownerId = closedId;
  const closedBlockEnd = taskRecurBlockEnd(lines, closedLine, closed.indent);
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";

  // Pull the recipe from the next occurrence, dropping only the two halves of
  // the edge being reversed. Any other relation rows on either occurrence stay.
  const movingRows = [];
  const copies = taskRecurResetCopies(raw, lines, closedChildren);
  for (const child of spawnChildren) {
    const zone = taskRecurZone(lines[child.line]);
    const rows = raw.slice(child.line, child.end + 1);
    if (zone === "req" && copies.has(rows.join("").trimEnd())) continue;
    if (zone === "links" && ownerId && taskRecurRelationTargets(lines[child.line], "recurred from", ownerId)) continue;
    if (zone === "linkedFrom" && ownerId) {
      const remaining = taskRecurWithoutLinkedFromTarget(lines[child.line], ownerId);
      if (remaining) {
        if (!remaining.length) continue;
        const indent = (lines[child.line].match(/^[ \t]*/u) || [""])[0];
        rows[0] = `${taskRecurFormatLinkedFrom(indent, remaining)}${taskRecurEol(raw[child.line]) || eol}`;
      }
    }
    movingRows.push(...rows);
  }

  const stayingRows = [];
  for (const child of closedChildren) {
    const zone = taskRecurZone(lines[child.line]);
    const rows = raw.slice(child.line, child.end + 1);
    if (zone === "linkedFrom" && taskRecurParseRelationId(lines[child.line], "recurred from") === taskRecurBlockId(lines[spawn.line])) {
      const remaining = taskRecurWithoutLinkedFromTarget(lines[child.line], taskRecurBlockId(lines[spawn.line]));
      if (remaining) {
        if (!remaining.length) continue;
        const indent = (lines[child.line].match(/^[ \t]*/u) || [""])[0];
        rows[0] = `${taskRecurFormatLinkedFrom(indent, remaining)}${taskRecurEol(raw[child.line]) || eol}`;
      }
    }
    stayingRows.push(...rows);
  }

  const rootRaw = `${reopened}${taskRecurEol(raw[closedLine]) || eol}`;
  const mergedBlock = [rootRaw, ...movingRows, ...stayingRows];
  if (mergedBlock.length > 1 && mergedBlock.at(-1) && !taskRecurEol(mergedBlock.at(-1))) mergedBlock[mergedBlock.length - 1] += eol;
  const reconstructed = [
    ...raw.slice(0, spawn.line),
    ...mergedBlock,
    ...raw.slice(closedBlockEnd + 1),
  ];
  let postimage = reconstructed.join("");
  // The original closed row retains its Cancel Log; the reversal adds a
  // separate REOPEN LOG entry after that row's remaining anatomy.
  const refreshedLines = taskRecurRawLines(postimage).map(taskRecurLogical);
  const reopenedIndex = refreshedLines.findIndex((line) => taskRecurCheckbox(line) && taskRecurCheckbox(line).mark === " " && taskRecurBlockId(line) === closedId);
  if (reopenedIndex < 0) return { state: "spawn_edited" };
  postimage = taskRecurReopenLog(postimage, reopenedIndex, clock.stamp);
  return { state: "pristine", postimage };
}
