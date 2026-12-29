// What the note says about the task the Agent stage opened on, and the one
// guarded write that changes it.

// The task's own `sase` block: its exact payload, its machine, and where the
// caret goes to edit it.
function taskCardAgentSavedRecipe(contents, target) {
  const spans = taskReqLineSpans(contents);
  const owner = spans[target.line];
  if (!owner || owner.text !== target.rawLine) {
    return { ok: false, message: "Task changed. Reopen the card." };
  }
  const fence = taskSaseFences(spans.map((span) => span.text))
    .find((candidate) => candidate.ownerIndex === target.line);
  const start = owner.start;
  if (!fence) {
    // The slot writer also rejects duplicate, ambiguous and unclosed fences.
    const slot = taskSaseBlockSlot(contents, target.line);
    if (!slot.ok) return slot;
    return { ok: true, start, payload: "", machine: null, slot };
  }

  const first = fence.openIndex + 1;
  if (first === fence.closeIndex) {
    // Adjacent markers need one editable line, with the closer's indentation
    // (including the extra columns of a tolerated list-item opener).
    const close = spans[first];
    const indent = close.text.slice(0, taskFenceIndent(close.text).offset);
    const insert = indent + taskBlockDocumentLineEnding(contents);
    const slot = { offset: close.start, insert, caret: close.start + indent.length };
    return { ok: true, start, payload: "", machine: fence.machine || null, slot };
  }

  const payload = fence.payloadLines.map((line, i) => {
    if (i === fence.payloadLines.length - 1) return line;
    const span = spans[first + i];
    return contents.slice(span.start + fence.payloadOffsets[i], span.end);
  }).join("");
  return { ok: true, start, payload, machine: fence.machine || null, cursor: { line: first, ch: fence.payloadOffsets[0] } };
}

function taskCardAgentCaret(contents, recipe) {
  if (!recipe.ok) return recipe;
  const { slot, cursor } = recipe;
  if (!slot) return { ok: true, updated: contents, cursor };
  const updated = contents.slice(0, slot.offset) + slot.insert + contents.slice(slot.offset);
  return { ok: true, updated, cursor: positionFromTextOffset(updated, slot.caret) };
}

// The reason and fix of the task's own `⚠️ AGENT:` row, or null. Dispatch
// writes that row when it refuses a request. One in code, or under a child
// task, belongs to something else.
function taskCardAgentRefusalRow(contents, line) {
  const task = taskBlockFindTask(contents, line);
  if (!task) return null;
  const child = taskBlockRead(contents, task).children
    .find(({ kind }) => kind.type === "warning" && kind.warning === "agent");
  if (!child) return null;
  const row = contents.split(/\r?\n/)[child.lineIndex];
  const text = row.slice(row.indexOf("AGENT:") + 6).trim().replace(/\\([!-\/:-@[-`{-~])/g, "$1");
  const at = text.indexOf(TASK_WARNING_REASON_FIX_SEPARATOR);
  return Object.freeze(at < 0
    ? { reason: text || "Dispatch refused this task", fix: "" }
    : { reason: text.slice(0, at).trim(), fix: text.slice(at + TASK_WARNING_REASON_FIX_SEPARATOR.length).trim() });
}

// The configured name of the machine a task runs on, or "". A fence may use a
// machine's old name. The default machine runs a task whose fence names none.
function taskCardAgentMachineName(machine, machines) {
  const row = taskSaseMachineRow(machine, machines);
  return (row && row.name) || machine || (machines && machines.defaultName) || "";
}

// Whether two written names, or two nulls, mean the same machine.
function taskCardAgentSameMachine(one, other, machines) {
  if (one === other) return true;
  const row = taskSaseMachineRow(one, machines);
  return Boolean(row) && row === taskSaseMachineRow(other, machines);
}

// The note cut down to one unindented task and what is under it. The card
// opens on every kind of note, and a long one is slow to read whole.
function taskCardAgentOwnLines(note, target) {
  const lines = note.split("\n");
  if (!/^\S/.test(target.rawLine) || !String(lines[target.line]).startsWith(target.rawLine)) return { note, target };
  let end = target.line + 1;
  while (end < lines.length && !/^\S/.test(lines[end])) end += 1;
  return { note: lines.slice(target.line, end).join("\n"), target: { ...target, line: 0 } };
}

// The Agent row's detail on the card's first screen. Most tasks have neither
// a request nor a recipe, so they are answered without reading the note. A
// request that waits comes before the agents of earlier runs.
function taskCardAgentRowDetail(note, opened, machines, runs = null, readWaits = () => null) {
  const fresh = "Launch an agent";
  const armed = taskSaseOwnerArmed(opened.rawLine);
  const linked = Boolean(runs && runs.list.length);
  if (!armed && linked) return taskCardAgentRunLine(runs);
  if (!armed && !/(?:`{3}|~{3})[ \t]*sase/i.test(note)) return fresh;
  const { note: contents, target } = taskCardAgentOwnLines(note, opened);
  const saved = taskCardAgentSavedRecipe(contents, target);
  if (armed) {
    const refusal = taskCardAgentRefusalRow(contents, target.line);
    if (refusal) return `⚠ Refused · ${refusal.reason}`;
    const machine = taskCardAgentMachineName(saved.ok ? saved.machine : null, machines);
    const waits = readWaits(opened);
    return `${(waits && waits.chip) || (linked ? "◌ Armed again" : "◌ Waiting")}${machine ? ` · @${machine}` : ""}`;
  }
  if (!saved.ok) return saved.code === "sase_invalid" ? "⚠ The sase block needs fixing" : fresh;
  const [first, ...rest] = saved.payload.trim().split(/\r?\n/);
  if (first) return `Recipe ready · ${first.length > 60 || rest.length ? `${first.slice(0, 59).trimEnd()}…` : first}`;
  return saved.machine ? `Recipe ready · @${taskCardAgentMachineName(saved.machine, machines)}` : fresh;
}

// Find the task again after its note changed. A block ID that names one line
// is certain. Without one, only a single line with the very same text is. Never
// trust the old line number: it can hold a different task now.
function taskCardAgentRelocate(contents, target) {
  const lines = contents.split(/\r?\n/);
  const hits = [];
  lines.forEach((line, index) => {
    if (target.blockId ? getTrailingBlockId(line) === target.blockId : line === target.rawLine) hits.push(index);
  });
  if (hits.length !== 1) return null;
  const [line] = hits;
  if (!taskBlockFindTask(contents, line)) return null;
  return Object.freeze({ ...target, line, rawLine: lines[line] });
}

// Only the characters that differ. Obsidian rewrites a note's first character
// after its first code fence of a session, outside the undo history. Undoing a
// change that covered that character would leave a copy of it behind.
function taskCardAgentTrimChange(before, { from, to, insert }) {
  let start = 0;
  let end = 0;
  const shortest = Math.min(before.length, insert.length);
  while (start < shortest && before[start] === insert[start]) start += 1;
  while (end < shortest - start && before.at(-1 - end) === insert.at(-1 - end)) end += 1;
  return { from: from + start, to: to - end, insert: insert.slice(start, insert.length - end) };
}

// Obsidian can group two adjacent editor.transaction() calls, e.g. a launch
// immediately followed by Tags → disarm. Isolate both boundaries
// of this one operation when the editor exposes its CodeMirror view.
function taskCardAgentWrite(editor, contents, { updated, cursor }) {
  if (contents === updated) return true;
  const view = editor.cm;
  const doc = view?.state?.doc;
  if (doc && typeof view.dispatch === "function" && doc.toString() === contents) {
    const isolate = requireOptionalNodeModule("@codemirror/commands")?.isolateHistory ||
      requireOptionalNodeModule("@codemirror/history")?.isolateHistory;
    const before = contents.split("\n");
    const after = updated.split("\n");
    const pairs = alignEditorLines(before, after);
    const changes = planAlignedEditorChanges(before, after, pairs);
    const offset = ({ line, ch }) => doc.line(line + 1).from + ch;
    const caret = cursor || mapEditorPositionThroughLineAlignment(editor.getCursor(), before, after, pairs);
    const anchor = dependencyMirrorOffsetOfLine(updated, caret.line) + caret.ch;
    view.dispatch({
      changes: changes.map(({ from, to, text }) => {
        const change = { from: offset(from), to: offset(to), insert: text };
        return taskCardAgentTrimChange(contents.slice(change.from, change.to), change);
      }),
      selection: { anchor },
      userEvent: "bob.agent",
      annotations: isolate ? [isolate.of("full")] : [],
    });
    return true;
  }
  // Older adapters without transaction() still need one undo for both edits.
  return typeof editor.transaction === "function"
    ? applyEditorContentTransaction(editor, contents, updated, cursor)
    : replaceEditorContent(editor, contents, updated);
}
