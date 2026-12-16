// Shared incremental update policy for task-line mark providers.
// Used by freshness, date, task-tag, task-theme, root (selection sensitive)
// and progress, unblocked, Today, snooze, snooze-row, snooze-woken
// (selection independent). Mirrors `265a-priority-marks-incremental.js`
// but is parameterized so each provider keeps its own grammar, refresh
// effect, and selection contract. Document facts, visible spans, and syntax
// state come from `015-editor-facts.js`; providers keep their existing
// ShouldRebuild predicates and only replace full rebuilds with
// `updateTaskMarkDecorations`.
function taskMarkRefreshEffectPresent(update, refresh) {
  try {
    if (!update || typeof update !== "object" || !refresh) return false;
    for (const transaction of update.transactions || []) {
      const effects = transaction && transaction.effects;
      const list = Array.isArray(effects) ? effects : effects ? [effects] : [];
      for (const effect of list) {
        try {
          if (!effect) continue;
          if (effect === refresh) return true;
          if (typeof effect.is === "function" && effect.is(refresh)) return true;
        } catch (error) {
          continue;
        }
      }
    }
    return false;
  } catch (error) {
    return false;
  }
}

function taskMarkViewIdentityChanged(update) {
  try {
    if (!update || typeof update !== "object") return false;
    if (editorLivePreviewField && update.startState && update.state) {
      let before = null;
      let after = null;
      try { before = update.startState.field(editorLivePreviewField); } catch (error) { before = null; }
      try { after = update.state.field(editorLivePreviewField); } catch (error) { after = null; }
      if (before !== after) return true;
    }
    if (editorInfoField && update.startState && update.state) {
      let beforePath = null;
      let afterPath = null;
      try {
        const beforeInfo = update.startState.field(editorInfoField);
        beforePath = beforeInfo && beforeInfo.file ? beforeInfo.file.path : null;
      } catch (error) { beforePath = null; }
      try {
        const afterInfo = update.state.field(editorInfoField);
        afterPath = afterInfo && afterInfo.file ? afterInfo.file.path : null;
      } catch (error) { afterPath = null; }
      if (beforePath !== afterPath) return true;
    }
    return false;
  } catch (error) {
    return false;
  }
}

function taskMarkChangeTouchesFence(update) {
  try {
    const changes = update && update.changes;
    if (!changes || typeof changes.iterChangedRanges !== "function") return false;
    const oldDoc = update.startState && update.startState.doc;
    const newDoc = update.state && update.state.doc;
    let touchesFence = false;
    const isFence = (doc, from, to) => {
      if (!doc) return false;
      const first = editorLineAt(doc, from);
      const last = editorLineAt(doc, to);
      if (!first || !last) return false;
      for (let number = first.number; number <= last.number; number += 1) {
        const line = typeof doc.line === "function" ? doc.line(number) : editorLineAt(doc, first.from);
        if (line && /^\s{0,3}(?:`{3,}|~{3,})/.test(line.text || "")) return true;
      }
      return false;
    };
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (isFence(oldDoc, fromA, toA) || isFence(newDoc, fromB, toB)) touchesFence = true;
    });
    return touchesFence;
  } catch (error) {
    return false;
  }
}

// Extra visible lines a provider re-plans on a doc change because its plan
// reads other lines (the date-mark provider's req marks read their owner's
// forest row). `extraDirtyLines(update, currentSet)` is called only on a
// non-full doc change; anything outside `currentSet` is dropped. Providers
// without the hook get nothing, so their dirty set is unchanged.
function taskMarkExtraDirtyLines(update, currentSet, extraDirtyLines) {
  try {
    if (typeof extraDirtyLines !== "function") return [];
    const numbers = extraDirtyLines(update, currentSet);
    return Array.isArray(numbers) ? numbers.filter((number) => currentSet.has(number)) : [];
  } catch (error) {
    return [];
  }
}

function taskMarkDirtyLineNumbers(update, instance, options = {}) {
  const selectionSensitive = options.selectionSensitive !== false;
  const refresh = options.refresh || null;
  try {
    const view = update && update.view;
    const doc = view && view.state && view.state.doc;
    if (!view || !doc) return { dirty: [], currentSpans: [], currentSet: new Set(), oldSet: new Set(), full: false };
    const currentSpans = editorVisibleLineSpans(doc, view.visibleRanges);
    const currentLines = editorSpanLineNumbers(currentSpans);
    const currentSet = new Set(currentLines);
    const changes = update.docChanged ? update.changes : null;
    const oldSpans = update.docChanged
      ? editorMapLineSpans(instance ? instance.visibleSpans : [], changes, doc)
      : ((instance && instance.visibleSpans) || []);
    const oldSet = new Set(editorSpanLineNumbers(oldSpans));
    const dirty = new Set();
    const full = Boolean(
      (refresh && taskMarkRefreshEffectPresent(update, refresh)) ||
      taskMarkViewIdentityChanged(update),
    );
    if (full) {
      for (const number of oldSet) dirty.add(number);
      for (const number of currentSet) dirty.add(number);
    } else if (update.docChanged) {
      for (const number of editorChangedLineNumbers(update, true)) dirty.add(number);
      if (selectionSensitive) {
        for (const number of editorSelectionDirtyLineNumbers(update)) dirty.add(number);
      }
      for (const number of oldSet) if (!currentSet.has(number)) dirty.add(number);
      for (const number of currentSet) if (!oldSet.has(number)) dirty.add(number);
      if (taskMarkChangeTouchesFence(update)) {
        for (const number of oldSet) dirty.add(number);
        for (const number of currentSet) dirty.add(number);
      } else {
        for (const number of taskMarkExtraDirtyLines(update, currentSet, options.extraDirtyLines)) dirty.add(number);
      }
    } else if (update.viewportChanged) {
      for (const number of oldSet) if (!currentSet.has(number)) dirty.add(number);
      for (const number of currentSet) if (!oldSet.has(number)) dirty.add(number);
      let nextTree = null;
      let prevTree = instance ? instance.syntaxTree : null;
      try { nextTree = editorSyntaxTree(view, update); } catch (error) { nextTree = null; }
      if (nextTree !== prevTree) {
        for (const number of currentSet) dirty.add(number);
      }
      if (instance) instance.syntaxTree = nextTree;
    } else if (update.selectionSet) {
      if (!selectionSensitive) return { dirty: [], currentSpans, currentSet, oldSet, full: false };
      for (const number of editorSelectionDirtyLineNumbers(update)) dirty.add(number);
    }
    return { dirty: Array.from(dirty).sort((a, b) => a - b), currentSpans, currentSet, oldSet, full };
  } catch (error) {
    return { dirty: [], currentSpans: [], currentSet: new Set(), oldSet: new Set(), full: false };
  }
}

// Generic bounded update: recompute only dirty visible lines through the
// provider's own builder, then map retained decorations. `buildMethod` is
// the plugin method name invoked as
// `plugin[buildMethod](view, { updateToken: update, lineNumbers, additions })`.
// Selection-independent providers pass `{ selectionSensitive: false }` so
// pure cursor movement reuses every decoration object. A provider whose plan
// reads other lines passes `extraDirtyLines` (see `taskMarkExtraDirtyLines`).
function updateTaskMarkDecorations(plugin, previous, update, instance, buildMethod, options = {}) {
  try {
    const view = update && update.view;
    const doc = view && view.state && view.state.doc;
    if (!view || !doc || !instance || !plugin || typeof plugin[buildMethod] !== "function") {
      return previous;
    }
    if (update && update.selectionSet && !update.docChanged && !update.viewportChanged && options.selectionSensitive === false) {
      return previous;
    }
    if (!previous || typeof previous.map !== "function" || typeof previous.update !== "function") {
      // Legacy stub decoration sets expose neither RangeSet mapping: a
      // full rebuild preserves their native shape instead of dropping
      // provider output. Production and harness sets always map.
      try {
        const rebuilt = plugin[buildMethod](view);
        instance.visibleSpans = editorVisibleLineSpans(doc, view.visibleRanges);
        return rebuilt;
      } catch (error) {
        return previous;
      }
    }
    const computed = taskMarkDirtyLineNumbers(update, instance, options);
    const dirtyLines = computed.dirty;
    const currentSet = computed.currentSet;
    if (dirtyLines.length === 0) {
      instance.visibleSpans = computed.currentSpans;
      return previous;
    }
    const replacementSpans = editorLineSpansForNumbers(doc, dirtyLines);
    const recomputeLines = dirtyLines.filter((number) => currentSet.has(number));
    const additions = [];
    plugin[buildMethod](view, { updateToken: update, lineNumbers: recomputeLines, additions });
    const changes = update.docChanged ? update.changes : null;
    const next = mapAndReplaceEditorDecorations(previous, changes, replacementSpans, additions);
    instance.visibleSpans = computed.currentSpans;
    if (!update.docChanged && update.viewportChanged) {
      try { instance.syntaxTree = editorSyntaxTree(view, update); } catch (error) {}
    }
    return next;
  } catch (error) {
    return previous;
  }
}
