// Delegate edits just one local, open task. Keep its editor snapshot through
// destination lookup, merge review and any deferred inbox routing prompt.
function taskCardDelegateRecipe(contents, target) {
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

function taskCardDelegateEditRecipe(contents, recipe) {
  if (!recipe.ok) return recipe;
  const { slot, cursor } = recipe;
  if (!slot) return { ok: true, updated: contents, cursor };
  const updated = contents.slice(0, slot.offset) + slot.insert + contents.slice(slot.offset);
  return { ok: true, updated, cursor: positionFromTextOffset(updated, slot.caret) };
}

// The bridge supplies mode and permission decisions. Limit text changes
// to a single literal preset marker and its optional argument list.
// Never guess the end of a nested argument or choose among competing markers.
function taskCardDelegateMergeRecipe(before, macro, recipeMode = "") {
  const unchanged = { ok: true, before, after: before, confirm: false };
  if (!macro) return unchanged;
  const ambiguous = { ok: false, message: "Cannot safely change this recipe. Use Edit sase block." };
  const markers = [...before.matchAll(/(?:^|\s)(#(?:plan|tale|epic|if_so_plan|research_swarm))(?=\s|$|\(|:)/gu)];
  if (markers.length > 1) return ambiguous;
  const marker = markers[0];
  if (!marker) {
    if (recipeMode === "plan" || recipeMode === "research") return ambiguous;
    // Insert before the prompt while keeping the leading project first.
    const prefix = /^\s*(?:\+\S+\s*)?/u.exec(before)[0];
    const tail = before.slice(prefix.length);
    const space = prefix && !/\s$/u.test(prefix) ? " " : "";
    const after = prefix + space + macro + (tail ? " " + tail : "");
    return { ok: true, before, after, confirm: false };
  }
  const name = marker[1];
  const mode = name === "#research_swarm" ? "research" : "plan";
  if (recipeMode && recipeMode !== mode) return ambiguous;
  if (name === macro) return unchanged;
  const end = marker.index + marker[0].length;
  const head = before.slice(0, end - name.length);
  let tail = before.slice(end);
  let hasArgs = false;
  if (tail.startsWith("(")) {
    const args = /^\([^()]*\)(?=\s|$|:)/u.exec(tail);
    if (!args) return ambiguous;
    hasArgs = true;
    tail = tail.slice(args[0].length);
  }
  // Preserve framing (including ::), whitespace and all other text. Only
  // simple project/directive tokens can accompany a one-gesture swap.
  const framed = (head + " " + tail).split(/\s+/u)
    .some((word) => word && !/^[+%]\S+$/u.test(word));
  return { ok: true, before, after: head + macro + tail, confirm: hasArgs || framed };
}

function taskCardDelegatePlanPreset({ contents, target, recipe, mode, recipeMode, report }) {
  if (!recipe.ok) return recipe;
  const tags = taskCardDelegatePlanTagEdit({
    report, target: { ...target, noteText: contents, closed: false }, mode,
  });
  if (!tags.ok) return { ok: false, message: tags.reason };
  const spec = TASK_CARD_DELEGATE_MODE_SPECS.find((item) => item.mode === mode);
  const merge = taskCardDelegateMergeRecipe(recipe.payload, spec.macro, recipeMode);
  if (!merge.ok) return merge;
  let updated = contents;
  if (!tags.alreadyPresent) {
    const { before, after } = tags.plan[0];
    updated = contents.slice(0, recipe.start) + after + contents.slice(recipe.start + before.length);
  }
  // Leave a matching fence byte-for-byte intact, including tolerant syntax.
  // A preset swap keeps the fence's machine: the Delegate arms the task, it
  // never re-addresses it.
  if (merge.before !== merge.after) {
    const write = taskSaseBlockSet(updated, target.line, merge.after, { machine: recipe.machine });
    if (!write.ok) return write;
    updated = write.updated;
  }
  return { ...merge, updated };
}

// Obsidian can group two adjacent editor.transaction() calls, e.g. a
// preset immediately followed by Tags → disarm. Isolate both boundaries
// of this one operation when the editor exposes its CodeMirror view.
function taskCardDelegateWrite(editor, contents, { updated, cursor }) {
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
      changes: changes.map(({ from, to, text }) => ({ from: offset(from), to: offset(to), insert: text })),
      selection: { anchor },
      userEvent: "bob.delegate",
      annotations: isolate ? [isolate.of("full")] : [],
    });
    return true;
  }
  // Older adapters without transaction() still need one undo for both edits.
  return typeof editor.transaction === "function"
    ? applyEditorContentTransaction(editor, contents, updated, cursor)
    : replaceEditorContent(editor, contents, updated);
}
