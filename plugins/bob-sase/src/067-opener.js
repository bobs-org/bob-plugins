// Enter at the end of a new recipe opener. Obsidian pairs ``` with a closer
// on the next line, and its own Enter then leaves a recipe ready to type.
// This covers what it leaves open: tildes, longer runs and pairing turned off.

// The fence line being typed, and the closer Obsidian paired with it. Only the
// edit that made them proves they are new, so text that merely looks like a
// closer never counts. Leaving the line or an edit below it ends that.
function saseTypedFence(last, tr) {
  if (!tr.docChanged && (!last || !tr.selection)) return last;
  const { changes, newDoc, newSelection: { main: { head } } } = tr;
  const line = newDoc.lineAt(head);
  if (last) {
    const end = last.pair?.from ?? tr.startState.doc.lineAt(last.at).to;
    let kept = true;
    changes.iterChanges((_from, to, _start, _end, insert) => {
      if (to > end || (to > last.at && insert.lines > 1)) kept = false;
    });
    const at = changes.mapPos(last.at, 1);
    if (!kept || at < line.from || at > line.to) return null;
    const pair = last.pair && { from: changes.mapPos(last.pair.from, 1), to: changes.mapPos(last.pair.to, -1) };
    const text = newDoc.sliceString(line.from, pair ? pair.from : line.to);
    return taskFenceMarker(text) ? { at, pair } : null;
  }

  if (saseCause(tr) !== "typed") return null;
  const open = taskFenceMarker(newDoc.sliceString(line.from, head));
  if (!open) return null;
  const edits = [];
  changes.iterChanges((from, to, _start, end) => edits.push({ from, to, end }));
  const [edit] = edits;
  const old = tr.startState.doc.lineAt(edit.from);
  if (edits.length !== 1 || edit.to > old.to || taskFenceMarker(old.text)) return null;
  const tail = newDoc.sliceString(head, edit.end);
  if (!tail) return { at: line.from, pair: null };
  const closer = tail.endsWith(open.marker) && /^(?:\n[ \t]*)?$/.test(tail.slice(0, -open.marker.length)) &&
    newDoc.lineAt(edit.end).to === edit.end;
  return closer ? { at: line.from, pair: { from: head, to: edit.end } } : null;
}

// Obsidian attaches the Vim adapter only while Vim is on, and replace mode
// also reports insertMode. Anything unconfirmed belongs to the host.
function saseInserting({ app }, { cm }) {
  const vim = cm?.state?.vim;
  if (!vim) return !app.vault.getConfig?.("vimMode");
  return vim.insertMode === true && !vim.visualMode && vim.mode !== "replace" && !cm.state.overwrite;
}

function saseHostBusy({ app }, view) {
  const suggest = app.workspace.editorSuggest?.currentSuggest;
  return (!!suggest && suggest.isOpen !== false) ||
    !!app.plugins?.plugins?.["bob-snippets"]?.api?.snippets?.isSessionActive?.(view);
}

// True when Enter was taken. Every doubt leaves the key to Obsidian.
function saseStartRecipe(plugin, view, field, event) {
  if (event.key !== "Enter" || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const { state } = view;
  const { doc, selection: { main, ranges } } = state;
  if (ranges.length !== 1 || !main.empty || state.readOnly || !view.hasFocus) return false;
  const { head } = main;
  const typed = state.field(field, false);
  const pair = typed?.pair;
  const line = doc.lineAt(head);
  if (head !== (pair ? pair.from : line.to)) return false;
  const opener = taskSaseOpenerInfo(taskFenceMarker(doc.sliceString(line.from, head))?.info);
  if (!opener.sase || opener.invalid || !saseInserting(plugin, view) || saseHostBusy(plugin, view)) return false;

  const openIndex = line.number - 1;
  const inspect = text => {
    const lines = text.split("\n");
    return { lines, fence: taskMarkdownIndex(lines).fences.find(fence => fence.openIndex === openIndex) };
  };
  const now = inspect(doc.toString());
  // A fence that has its closer is ready for the host's own Enter.
  if (now.fence && now.fence.closeIndex !== null) return false;
  const { lines, fence } = pair ? inspect(doc.sliceString(0, head) + doc.sliceString(pair.to)) : now;
  if (!fence?.direct || fence.ambiguousIndent || fence.closeIndex !== null) return false;
  // Without a closer, the fence claims the lines below. They predate an
  // opener typed just now. Under an older one they can be an unfinished body.
  if (!typed && lines.slice(openIndex + 1, fence.endIndex).some(text => /\S/.test(text))) return false;

  const prefix = saseContentPrefix(fence);
  const tr = state.update({
    changes: { from: head, to: pair ? pair.to : head, insert: "\n" + prefix + "\n" + prefix + fence.marker },
    selection: { anchor: head + 1 + prefix.length },
    annotations: saseIsolated(), userEvent: "input.recipe", scrollIntoView: true,
  });
  // Closing this fence can uncover another recipe the task already owns.
  const recipe = plugin.fences(tr.newDoc).find(span => span.openIndex === openIndex);
  if (recipe?.closeIndex !== openIndex + 2 || recipe.text || recipe.payloadStarts[0] !== tr.newSelection.main.head) return false;
  view.dispatch(tr);
  return true;
}
