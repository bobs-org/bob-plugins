function snippetsResolveCmApis(overrides = {}) {
  const stateMod = overrides.state || {};
  const viewMod = overrides.view || {};
  const StateField = stateMod.StateField || SnippetsStateField;
  const StateEffect = stateMod.StateEffect || SnippetsStateEffect;
  const Prec = stateMod.Prec || SnippetsPrec;
  const EditorView = viewMod.EditorView || SnippetsEditorView;
  const Decoration = viewMod.Decoration || SnippetsDecoration;
  const WidgetType = viewMod.WidgetType || SnippetsWidgetType;
  const keymap = viewMod.keymap || SnippetsKeymap;
  if (
    !StateField ||
    typeof StateField.define !== "function" ||
    !StateEffect ||
    typeof StateEffect.define !== "function" ||
    !Prec ||
    typeof Prec.high !== "function" ||
    !EditorView ||
    !EditorView.decorations ||
    typeof EditorView.decorations.from !== "function" ||
    !Decoration ||
    typeof Decoration.mark !== "function" ||
    typeof Decoration.set !== "function" ||
    !keymap ||
    typeof keymap.of !== "function"
  ) {
    return null;
  }
  return {
    StateField,
    StateEffect,
    Prec,
    EditorView,
    Decoration,
    WidgetType,
    keymap,
  };
}

function snippetsResolveApp(appOrGetter) {
  if (typeof appOrGetter === "function") {
    try {
      return appOrGetter() || null;
    } catch (error) {
      return null;
    }
  }
  return appOrGetter || null;
}

function snippetsFindMarkdownViewForCm(cmView, app) {
  const workspace = app && app.workspace;
  if (!workspace) return null;
  if (typeof workspace.getActiveViewOfType === "function" && SnippetsMarkdownView) {
    try {
      const active = workspace.getActiveViewOfType(SnippetsMarkdownView);
      if (active && active.editor && (!active.editor.cm || active.editor.cm === cmView)) {
        return active;
      }
    } catch (error) {
      // Fall through.
    }
  }
  if (typeof workspace.iterateAllLeaves === "function") {
    let matched = null;
    try {
      workspace.iterateAllLeaves((leaf) => {
        if (matched) return;
        const view = leaf && leaf.view;
        if (view && view.editor && view.editor.cm === cmView) {
          matched = view;
        }
      });
    } catch (error) {
      matched = null;
    }
    if (matched) return matched;
  }
  return null;
}

function snippetsResolveEditorContext(cmView, app, options = {}) {
  if (typeof options.getEditorContext === "function") {
    try {
      const ctx = options.getEditorContext(cmView);
      if (ctx && typeof ctx === "object") return ctx;
    } catch (error) {
      // Fall through.
    }
  }
  const mdView = snippetsFindMarkdownViewForCm(cmView, app);
  const path = mdView && mdView.file && typeof mdView.file.path === "string"
    ? mdView.file.path
    : (cmView && typeof cmView._bobPath === "string" ? cmView._bobPath : "");
  const editor = (mdView && mdView.editor) || (cmView && cmView._bobEditor) || null;
  return { path, editor };
}

function snippetsResolveVimState(cmView, app) {
  if (cmView && cmView.cm && cmView.cm.state && cmView.cm.state.vim) {
    return cmView.cm.state.vim;
  }
  if (cmView && cmView.state && cmView.state.vim) {
    return cmView.state.vim;
  }
  try {
    if (
      typeof window !== "undefined" &&
      window.CodeMirrorAdapter &&
      typeof window.CodeMirrorAdapter.getCM === "function"
    ) {
      const cm = window.CodeMirrorAdapter.getCM(cmView);
      if (cm && cm.state && cm.state.vim) return cm.state.vim;
    }
  } catch (error) {
    // Best-effort adapter lookup.
  }
  const mdView = snippetsFindMarkdownViewForCm(cmView, app);
  const editorCm = mdView && mdView.editor && mdView.editor.cm && mdView.editor.cm.cm;
  if (editorCm && editorCm.state && editorCm.state.vim) return editorCm.state.vim;
  const editModeCm = mdView &&
    mdView.editMode &&
    mdView.editMode.editor &&
    mdView.editMode.editor.cm &&
    mdView.editMode.editor.cm.cm;
  if (editModeCm && editModeCm.state && editModeCm.state.vim) return editModeCm.state.vim;
  return null;
}

function snippetsIsVimInsertOnly(vimState) {
  if (!vimState) return true;
  return vimState.insertMode === true &&
    vimState.visualMode !== true &&
    vimState.visualLine !== true &&
    vimState.visualBlock !== true &&
    vimState.replaceMode !== true;
}

function snippetsIsVimNormal(vimState) {
  if (!vimState) return false;
  return vimState.insertMode !== true &&
    vimState.visualMode !== true &&
    vimState.visualLine !== true &&
    vimState.visualBlock !== true &&
    vimState.replaceMode !== true;
}

function snippetsHasPendingVimInput(vimState) {
  if (!vimState) return false;
  if (vimState.operator) return true;
  const input = vimState.inputState;
  if (!input) return false;
  if (input.operator || input.operatorArgs) return true;
  if (Array.isArray(input.keyBuffer) && input.keyBuffer.length > 0) return true;
  if (typeof input.keyBuffer === "string" && input.keyBuffer.length > 0) return true;
  if (Array.isArray(input.prefixRepeat) && input.prefixRepeat.length > 0) return true;
  if (Array.isArray(input.motionRepeat) && input.motionRepeat.length > 0) return true;
  if (typeof input.getRepeat === "function") {
    const repeat = Number(input.getRepeat());
    if (Number.isFinite(repeat) && repeat > 0) return true;
  }
  if (input.repeat != null && Number(input.repeat) > 0) return true;
  return false;
}

function snippetsDomElementVisible(el) {
  if (!el) return false;
  if (el.hidden === true) return false;
  if (el.isConnected === false) return false;
  if (el.style && el.style.display === "none") return false;
  return true;
}

function snippetsOwnerDocument(cmView) {
  if (cmView && cmView.dom && cmView.dom.ownerDocument) return cmView.dom.ownerDocument;
  return typeof document !== "undefined" ? document : null;
}

function snippetsHasBlockingPopupOrIme(cmView, app) {
  if (cmView && cmView.composing === true) return true;
  if (app?.plugins?.plugins?.["bob-sase"]?.api?.isCompletionOpen?.(cmView)) return true;
  const currentSuggest = app &&
    app.workspace &&
    app.workspace.editorSuggest &&
    app.workspace.editorSuggest.currentSuggest;
  if (currentSuggest && currentSuggest.isOpen !== false) {
    if (!currentSuggest.suggestEl || snippetsDomElementVisible(currentSuggest.suggestEl)) {
      return true;
    }
  }
  const doc = snippetsOwnerDocument(cmView);
  if (doc && typeof doc.querySelector === "function") {
    const popup = doc.querySelector(".suggestion-container, .cm-tooltip-autocomplete, .bob-sase-completion");
    if (snippetsDomElementVisible(popup)) return true;
  }
  return false;
}

function snippetsHasOpenModalOrMenu(cmView) {
  const doc = snippetsOwnerDocument(cmView);
  if (!doc || typeof doc.querySelector !== "function") return false;
  const overlay = doc.querySelector(".modal-container, .modal, .prompt, .menu");
  return snippetsDomElementVisible(overlay);
}

function snippetsPrefersReducedMotion(override) {
  if (typeof override === "function") {
    try {
      return Boolean(override());
    } catch (error) {
      return false;
    }
  }
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
    }
  } catch (error) {
    return false;
  }
  return false;
}

function snippetsLineLeadingIndent(lineText) {
  const match = String(lineText || "").match(/^[ \t]*/);
  return match ? match[0] : "";
}

function snippetsCloneCheckpoints(ring) {
  const cloned = snippetsCheckpointRing();
  if (!ring || !Array.isArray(ring.items)) return cloned;
  cloned.limit = ring.limit || SNIPPETS_UNDO_CHECKPOINT_LIMIT;
  for (const item of ring.items) {
    cloned.items.push({
      key: item.key,
      revision: item.revision,
      session: snippetsSessionClone(item.session),
      trigger: item.trigger,
      rangeStart: item.rangeStart,
      rangeEnd: item.rangeEnd,
    });
  }
  return cloned;
}

function snippetsRemapCheckpoints(ring, editStart, editEnd, insertedLen) {
  if (!ring || !Array.isArray(ring.items)) return ring;
  for (const item of ring.items) {
    if (Number.isInteger(item.rangeStart) && Number.isInteger(item.rangeEnd)) {
      item.rangeStart = snippetsRemapStickyLeft(item.rangeStart, editStart, editEnd, insertedLen);
      item.rangeEnd = snippetsRemapStickyRight(item.rangeEnd, editStart, editEnd, insertedLen);
    }
  }
  return ring;
}

function snippetsCollectTransactionHunks(tr) {
  const hunks = [];
  if (!tr || !tr.changes || typeof tr.changes.iterChanges !== "function") return hunks;
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    hunks.push({
      fromA,
      toA,
      fromB,
      toB,
      insertedLen: toB - fromB,
      inserted,
    });
  });
  return hunks;
}

function snippetsIsFullDocReplacement(tr, hunks) {
  const docLen = tr && tr.startState && tr.startState.doc ? tr.startState.doc.length : 0;
  if (docLen <= 0 || hunks.length !== 1) return false;
  const hunk = hunks[0];
  return hunk.fromA === 0 && hunk.toA === docLen;
}

function snippetsFindMatchingUndoCheckpoint(ring, hunks) {
  if (!ring || !Array.isArray(ring.items) || ring.items.length === 0) return null;
  if (hunks.length !== 1) return null;
  const hunk = hunks[0];
  const insertedText = hunk.inserted && typeof hunk.inserted.toString === "function"
    ? hunk.inserted.toString()
    : "";
  return snippetsCheckpointRestore(ring, (item) => (
    item.rangeStart === hunk.fromA &&
    item.rangeEnd === hunk.toA &&
    item.trigger === insertedText
  ));
}

function snippetsCreateTickWidgetClass(WidgetType) {
  if (typeof WidgetType !== "function") return null;
  return class SnippetsStopTickWidget extends WidgetType {
    constructor(kind) {
      super();
      this.kind = kind;
    }
    eq(other) {
      return Boolean(other && other.kind === this.kind);
    }
    toDOM(view) {
      const doc = snippetsOwnerDocument(view);
      const el = doc.createElement("span");
      el.className = this.kind === "exit"
        ? "bob-snippets-stop-exit-tick"
        : "bob-snippets-stop-tick";
      el.setAttribute("aria-hidden", "true");
      return el;
    }
    ignoreEvent() {
      return true;
    }
  };
}

function snippetsBuildTabstopDecorations(sessionState, docLength, apis, settings, widgets) {
  const { Decoration } = apis;
  if (!sessionState || !snippetsSessionIsActive(sessionState.session)) {
    return Decoration.none;
  }
  if (settings && settings.showTabstopHints === false) {
    return Decoration.none;
  }
  const session = sessionState.session;
  const limit = Number.isInteger(docLength) && docLength >= 0 ? docLength : 0;
  const ranges = [];
  const tickedPositions = new Set();
  const markActive = Decoration.mark({ class: "bob-snippets-stop-active" });
  const markUpcoming = Decoration.mark({ class: "bob-snippets-stop-upcoming" });
  const lastIndex = session.stops.length - 1;

  for (let i = session.index; i < session.stops.length; i += 1) {
    const stop = session.stops[i];
    const from = Math.max(0, Math.min(stop.offset, limit));
    const to = Math.max(from, Math.min(stop.offset + stop.length, limit));
    if (i === session.index) {
      if (to > from) ranges.push(markActive.range(from, to));
      continue;
    }
    if (stop.stopIndex === 0) {
      if (i === lastIndex && to === from && widgets && widgets.exitTick && !tickedPositions.has(from)) {
        tickedPositions.add(from);
        ranges.push(widgets.exitTick.range(from));
      }
      continue;
    }
    if (to > from) {
      ranges.push(markUpcoming.range(from, to));
    } else if (widgets && widgets.upcomingTick && !tickedPositions.has(from)) {
      tickedPositions.add(from);
      ranges.push(widgets.upcomingTick.range(from));
    }
  }

  if (ranges.length === 0) return Decoration.none;
  return Decoration.set(ranges, true);
}

function snippetsBuildShimmerDecorations(shimmerState, docLength, apis) {
  const { Decoration } = apis;
  if (!shimmerState) return Decoration.none;
  const limit = Number.isInteger(docLength) && docLength >= 0 ? docLength : 0;
  const from = Math.max(0, Math.min(shimmerState.from, limit));
  const to = Math.max(from, Math.min(shimmerState.to, limit));
  if (to <= from) return Decoration.none;
  return Decoration.set([Decoration.mark({ class: "bob-snippets-shimmer" }).range(from, to)]);
}

function snippetsIsEscapeObserverKey(event) {
  if (!event) return false;
  if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    return true;
  }
  return Boolean(
    event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    (event.key === "[" || event.code === "BracketLeft")
  );
}

function snippetsCreateCm6Extension(options = {}) {
  const apis = snippetsResolveCmApis(options.cm);
  if (!apis) return null;

  const { StateField, StateEffect, Prec, EditorView, Decoration, WidgetType, keymap } = apis;
  const getSnapshot = typeof options.getSnapshot === "function"
    ? options.getSnapshot
    : () => options.snapshot || snippetsBuildFallbackSnapshot();
  const getSettings = typeof options.getSettings === "function"
    ? options.getSettings
    : () => options.settings || snippetsDefaultSettings();
  const getSyntaxTree = () => {
    if (typeof options.syntaxTree === "function") return options.syntaxTree;
    return SnippetsSyntaxTree;
  };
  const getIsolateHistory = () => options.isolateHistory || SnippetsIsolateHistory;
  const onSessionStateChange = typeof options.onSessionStateChange === "function"
    ? options.onSessionStateChange
    : null;
  const scheduleTimer = options.setTimeout || (typeof setTimeout === "function" ? setTimeout : null);
  const cancelTimer = options.clearTimeout || (typeof clearTimeout === "function" ? clearTimeout : null);

  const setSessionEffect = StateEffect.define();
  const refreshSettingsEffect = StateEffect.define();
  const setPausedEffect = StateEffect.define();
  const setShimmerEffect = StateEffect.define();
  const clearShimmerEffect = StateEffect.define();

  const TickWidget = snippetsCreateTickWidgetClass(WidgetType);
  const widgets = TickWidget
    ? {
        upcomingTick: Decoration.widget({ widget: new TickWidget("upcoming"), side: 1 }),
        exitTick: Decoration.widget({ widget: new TickWidget("exit"), side: 1 }),
      }
    : null;

  let shimmerSeq = 0;
  let checkpointSeq = 0;
  const shimmerTimers = new Map();
  const escObserverViews = typeof WeakSet === "function" ? new WeakSet() : null;
  const scheduleMicrotask = typeof queueMicrotask === "function"
    ? queueMicrotask
    : (fn) => Promise.resolve().then(fn);

  function markEscObserverView(view) {
    if (!escObserverViews || !view) return;
    escObserverViews.add(view);
    scheduleMicrotask(() => {
      escObserverViews.delete(view);
    });
  }

  function clearShimmerTimerForView(view) {
    if (!view) return;
    const timer = shimmerTimers.get(view);
    if (timer != null && cancelTimer) {
      cancelTimer(timer);
    }
    shimmerTimers.delete(view);
  }

  function scheduleShimmerClear(view, token) {
    clearShimmerTimerForView(view);
    if (!scheduleTimer || !view || typeof view.dispatch !== "function") return;
    const timer = scheduleTimer(() => {
      shimmerTimers.delete(view);
      try {
        const current = view.state && view.state.field(shimmerField, false);
        if (current && current.token === token) {
          view.dispatch({ effects: [clearShimmerEffect.of(token)] });
        }
      } catch (error) {
        // View may already be destroyed.
      }
    }, SNIPPETS_SHIMMER_DURATION_MS);
    if (timer && typeof timer.unref === "function") timer.unref();
    shimmerTimers.set(view, timer);
  }

  const shimmerField = StateField.define({
    create: () => null,
    update(value, tr) {
      let next = value;
      let sawSet = false;
      for (const effect of tr.effects) {
        if (effect.is(setShimmerEffect)) {
          next = effect.value || null;
          sawSet = true;
        } else if (effect.is(clearShimmerEffect)) {
          if (!next || effect.value == null || next.token === effect.value) {
            next = null;
          }
        }
      }
      if (next === null) return null;
      if (!sawSet && tr.docChanged) return null;
      return next;
    },
    provide: (field) => EditorView.decorations.from(field, (value) => {
      if (!value) return Decoration.none;
      return snippetsBuildShimmerDecorations(value, value.docLength, apis);
    }),
  });

  const snippetSessionField = StateField.define({
    create: () => null,
    update(value, tr) {
      let sessionEffect = null;
      let sawSessionEffect = false;
      let refreshSettings = false;
      let pausedOverride = null;
      let shimmerOverride = undefined;

      for (const effect of tr.effects) {
        if (effect.is(setSessionEffect)) {
          sessionEffect = effect.value;
          sawSessionEffect = true;
        } else if (effect.is(refreshSettingsEffect)) {
          refreshSettings = true;
        } else if (effect.is(setPausedEffect)) {
          pausedOverride = Boolean(effect.value);
        } else if (effect.is(setShimmerEffect)) {
          shimmerOverride = effect.value || null;
        } else if (effect.is(clearShimmerEffect)) {
          shimmerOverride = null;
        }
      }

      if (value === null && !sawSessionEffect) {
        return null;
      }
      // A new field identity recomputes decorations without changing the session.
      if (refreshSettings && tr.effects.length === 1 && !tr.docChanged && !tr.selection) {
        return { ...value };
      }

      const docLen = tr.state.doc.length;
      if (sawSessionEffect) {
        if (!sessionEffect || !snippetsSessionIsActive(sessionEffect.session)) {
          return null;
        }
        return {
          session: sessionEffect.session,
          checkpoints: sessionEffect.checkpoints || snippetsCheckpointRing(),
          paused: pausedOverride != null ? pausedOverride : Boolean(sessionEffect.paused),
          shimmerRange: shimmerOverride !== undefined ? shimmerOverride : (sessionEffect.shimmerRange || null),
          triggerNames: Array.isArray(sessionEffect.triggerNames)
            ? sessionEffect.triggerNames
            : sessionEffect.session.sessions.map((span) => span.trigger || ""),
          docLength: docLen,
        };
      }

      const sel = tr.state.selection;
      if (!sel || !Array.isArray(sel.ranges) || sel.ranges.length !== 1) {
        return null;
      }

      const hunks = tr.docChanged ? snippetsCollectTransactionHunks(tr) : [];
      if (tr.docChanged && tr.isUserEvent("undo")) {
        const undoRing = snippetsCloneCheckpoints(value.checkpoints);
        const restored = snippetsFindMatchingUndoCheckpoint(undoRing, hunks);
        if (restored) {
          if (!snippetsSessionIsActive(restored.session)) return null;
          return {
            session: snippetsSessionClone(restored.session),
            checkpoints: undoRing,
            paused: false,
            shimmerRange: null,
            triggerNames: restored.session.sessions.map((span) => span.trigger || ""),
            docLength: docLen,
          };
        }
      }

      if (tr.docChanged && !tr.isUserEvent("undo") && snippetsIsFullDocReplacement(tr, hunks)) {
        return null;
      }

      let nextSession = value.session;
      let nextCheckpoints = value.checkpoints;
      let nextPaused = pausedOverride != null ? pausedOverride : Boolean(value.paused);
      let nextShimmer = shimmerOverride !== undefined ? shimmerOverride : value.shimmerRange;

      if (tr.docChanged) {
        nextSession = snippetsSessionClone(value.session);
        nextCheckpoints = snippetsCloneCheckpoints(value.checkpoints);
        for (const hunk of hunks) {
          const editStart = hunk.fromB;
          const editEnd = hunk.fromB + (hunk.toA - hunk.fromA);
          snippetsApplyEdit(nextSession, editStart, editEnd, hunk.insertedLen);
          snippetsRemapCheckpoints(nextCheckpoints, editStart, editEnd, hunk.insertedLen);
          if (!snippetsSessionIsActive(nextSession)) return null;
        }
        nextShimmer = null;
        if (pausedOverride == null) nextPaused = false;
      }

      const outer = nextSession.sessions[0];
      if (!outer || outer.end <= outer.start) return null;
      let minAllowed = outer.start;
      if (nextPaused) {
        const clamped = Math.max(0, Math.min(outer.start, docLen));
        const line = tr.state.doc.lineAt(clamped);
        minAllowed = Math.max(line.from, outer.start - 1);
      }
      const range = sel.main;
      if (range.from < minAllowed || range.to > outer.end) {
        return null;
      }

      return {
        session: nextSession,
        checkpoints: nextCheckpoints,
        paused: nextPaused,
        shimmerRange: nextShimmer,
        triggerNames: nextSession.sessions.map((span) => span.trigger || ""),
        docLength: docLen,
      };
    },
    provide: (field) => EditorView.decorations.from(field, (value) => {
      if (!value) return Decoration.none;
      return snippetsBuildTabstopDecorations(value, value.docLength, apis, getSettings(), widgets);
    }),
  });

  function buildExpandTransaction(view, entry, rangeStart, rangeEnd, lineText, snapshot, triggerRaw) {
    const settings = getSettings();
    const state = view.state;
    const prevState = state.field(snippetSessionField, false);
    const hasMultiline = Boolean(entry.text && entry.text.includes("\n"));
    const indentedEntry = hasMultiline
      ? snippetsApplyContinuationIndent(entry, snippetsLineLeadingIndent(lineText))
      : entry;
    const renderedText = indentedEntry.text || "";
    const stops = Array.isArray(indentedEntry.stops_utf16) ? indentedEntry.stops_utf16 : [];
    const hasNumberedStops = stops.some((stop) => stop.index >= 1);
    const newRangeEnd = rangeStart + renderedText.length;
    const newDocLen = state.doc.length - (rangeEnd - rangeStart) + renderedText.length;

    const shimmerEnabled = settings.showExpansionShimmer !== false &&
      !snippetsPrefersReducedMotion(options.prefersReducedMotion) &&
      newRangeEnd > rangeStart;
    const shimmerRange = shimmerEnabled
      ? {
          from: rangeStart,
          to: newRangeEnd,
          token: ++shimmerSeq,
          docLength: newDocLen,
        }
      : null;

    const effects = [];
    let selection;
    if (hasNumberedStops) {
      const prevSession = prevState && snippetsSessionIsActive(prevState.session)
        ? snippetsSessionClone(prevState.session)
        : snippetsSessionEmpty();
      const nextCheckpoints = prevState && prevState.checkpoints
        ? snippetsCloneCheckpoints(prevState.checkpoints)
        : snippetsCheckpointRing();
      snippetsCheckpointPush(nextCheckpoints, {
        key: "cp-" + (++checkpointSeq),
        revision: (snapshot && snapshot.revision) || "",
        session: prevSession,
        trigger: triggerRaw,
        rangeStart,
        rangeEnd: newRangeEnd,
      });
      const nextSession = snippetsSessionClone(prevSession);
      snippetsExpandRich(nextSession, rangeStart, newRangeEnd, stops, {
        trigger: indentedEntry.canonical || indentedEntry.trigger,
      });
      const currentStop = snippetsSessionCurrentStop(nextSession);
      selection = {
        anchor: currentStop.offset,
        head: currentStop.offset + currentStop.length,
      };
      effects.push(setSessionEffect.of({
        session: nextSession,
        checkpoints: nextCheckpoints,
        paused: false,
        shimmerRange,
        triggerNames: nextSession.sessions.map((span) => span.trigger || ""),
      }));
    } else {
      const exitOffset = Number.isInteger(indentedEntry.exit_utf16)
        ? indentedEntry.exit_utf16
        : renderedText.length;
      selection = { anchor: rangeStart + exitOffset };
    }

    if (shimmerRange) {
      effects.push(setShimmerEffect.of(shimmerRange));
    }

    const isolateHistory = getIsolateHistory();
    const spec = {
      changes: { from: rangeStart, to: rangeEnd, insert: renderedText },
      selection,
      scrollIntoView: true,
      userEvent: "input.complete",
      effects,
    };
    if (isolateHistory && typeof isolateHistory.of === "function") {
      spec.annotations = [isolateHistory.of("full")];
    }
    return { spec, shimmerToken: shimmerRange ? shimmerRange.token : null };
  }

  function dispatchExpand(view, entry, rangeStart, rangeEnd, lineText, snapshot, triggerRaw) {
    const { spec, shimmerToken } = buildExpandTransaction(
      view,
      entry,
      rangeStart,
      rangeEnd,
      lineText,
      snapshot,
      triggerRaw,
    );
    view.dispatch(spec);
    if (shimmerToken != null) {
      scheduleShimmerClear(view, shimmerToken);
    }
    return true;
  }

  function handleTab(view) {
    const app = snippetsResolveApp(options.app);
    if (snippetsHasBlockingPopupOrIme(view, app)) return false;
    const vimState = snippetsResolveVimState(view, app);
    if (!snippetsIsVimInsertOnly(vimState)) return false;

    const state = view.state;
    const sel = state.selection;
    if (!sel || !Array.isArray(sel.ranges) || sel.ranges.length !== 1) return false;
    const range = sel.main;
    const prevState = state.field(snippetSessionField, false);
    const prevSession = prevState && snippetsSessionIsActive(prevState.session)
      ? prevState.session
      : null;

    if (range.empty) {
      const line = state.doc.lineAt(range.head);
      const caretCh = range.head - line.from;
      const settings = getSettings();
      const editorCtx = snippetsResolveEditorContext(view, app, options);
      const sase = snippetsSaseCatalogAt(options.getStore?.(), app, view, editorCtx.path, range.head);
      const snapshot = sase?.snapshot ?? getSnapshot();
      const context = {
        sasePayload: Boolean(sase),
        settings,
        syntaxTree: getSyntaxTree(),
        state,
        lineFrom: line.from,
        path: editorCtx.path,
        editor: editorCtx.editor,
        app,
      };
      const match = snippetsResolveTriggerAt(snapshot, line.text, caretCh, context);
      if (!match && snapshot?.requiresProject &&
          snippetsResolveTriggerAt(snapshot.requiresProject, line.text, caretCh, context)) {
        onSessionStateChange?.(view, prevState, { vimState, hint: SNIPPETS_PROJECT_HINT });
      }
      if (match) {
        const rangeStart = line.from + match.triggerStart;
        const rangeEnd = line.from + match.triggerEnd;
        const stops = Array.isArray(match.entry.stops_utf16) ? match.entry.stops_utf16 : [];
        const hasNumberedStops = stops.some((stop) => stop.index >= 1);
        let canExpand = true;
        if (prevSession) {
          const outer = prevSession.sessions[0];
          const innermost = prevSession.sessions[prevSession.sessions.length - 1];
          if (hasNumberedStops) {
            const inInnermost = Boolean(
              innermost && rangeStart >= innermost.start && rangeEnd <= innermost.end,
            );
            if (!inInnermost || prevSession.sessions.length >= SNIPPETS_MAX_SESSION_DEPTH) {
              canExpand = false;
            }
          } else if (outer && (rangeStart < outer.start || rangeEnd > outer.end)) {
            canExpand = false;
          }
        }
        if (canExpand) {
          const triggerRaw = line.text.slice(match.triggerStart, match.triggerEnd);
          return dispatchExpand(view, match.entry, rangeStart, rangeEnd, line.text, snapshot, triggerRaw);
        }
      }
    }

    if (!prevSession) return false;
    const currentStop = snippetsSessionCurrentStop(prevSession);
    if (!currentStop) return false;
    const canAdvance = range.empty || (
      range.from >= currentStop.offset &&
      range.to <= currentStop.offset + currentStop.length
    );
    if (!canAdvance) return false;

    const nextSession = snippetsSessionClone(prevSession);
    const nextOffset = snippetsAdvanceForEditor(nextSession);
    if (!snippetsSessionIsActive(nextSession)) {
      const exitPos = Math.max(0, Math.min(
        Number.isInteger(nextOffset) ? nextOffset : range.head,
        state.doc.length,
      ));
      view.dispatch({
        selection: { anchor: exitPos },
        scrollIntoView: true,
        effects: [setSessionEffect.of(null)],
      });
      return true;
    }

    const nextStop = snippetsSessionCurrentStop(nextSession);
    view.dispatch({
      selection: {
        anchor: nextStop.offset,
        head: nextStop.offset + nextStop.length,
      },
      scrollIntoView: true,
      effects: [setSessionEffect.of({
        session: nextSession,
        checkpoints: snippetsCloneCheckpoints(prevState.checkpoints),
        paused: false,
        shimmerRange: null,
        triggerNames: nextSession.sessions.map((span) => span.trigger || ""),
      })],
    });
    return true;
  }

  function handleShiftTab(view) {
    const app = snippetsResolveApp(options.app);
    const state = view.state;
    const prevState = state.field(snippetSessionField, false);
    const prevSession = prevState && snippetsSessionIsActive(prevState.session)
      ? prevState.session
      : null;
    if (!prevSession) return false;
    if (snippetsHasBlockingPopupOrIme(view, app)) return false;
    const vimState = snippetsResolveVimState(view, app);
    if (!snippetsIsVimInsertOnly(vimState)) return false;
    const sel = state.selection;
    if (!sel || !Array.isArray(sel.ranges) || sel.ranges.length !== 1) return false;

    const nextSession = snippetsSessionClone(prevSession);
    snippetsRetreat(nextSession);
    const targetStop = snippetsSessionCurrentStop(nextSession);
    if (!targetStop) return false;

    view.dispatch({
      selection: {
        anchor: targetStop.offset,
        head: targetStop.offset + targetStop.length,
      },
      scrollIntoView: true,
      effects: [setSessionEffect.of({
        session: nextSession,
        checkpoints: snippetsCloneCheckpoints(prevState.checkpoints),
        paused: false,
        shimmerRange: null,
        triggerNames: nextSession.sessions.map((span) => span.trigger || ""),
      })],
    });
    return true;
  }

  function handleEscape(view) {
    if (escObserverViews && view && escObserverViews.has(view)) {
      escObserverViews.delete(view);
      return false;
    }
    const app = snippetsResolveApp(options.app);
    const prevState = view.state.field(snippetSessionField, false);
    if (!prevState || !snippetsSessionIsActive(prevState.session)) return false;
    if (snippetsHasBlockingPopupOrIme(view, app) || snippetsHasOpenModalOrMenu(view)) {
      return false;
    }
    const vimState = snippetsResolveVimState(view, app);
    if (vimState) {
      if (snippetsIsVimInsertOnly(vimState)) {
        view.dispatch({ effects: [setPausedEffect.of(true)] });
        return false;
      }
      if (snippetsIsVimNormal(vimState)) {
        if (snippetsHasPendingVimInput(vimState)) return false;
        view.dispatch({ effects: [setSessionEffect.of(null)] });
        return false;
      }
      return false;
    }
    view.dispatch({ effects: [setSessionEffect.of(null)] });
    return true;
  }

  const keymapExtension = Prec.high(keymap.of([
    { key: "Tab", run: (view) => handleTab(view) },
    { key: "Shift-Tab", run: (view) => handleShiftTab(view) },
    { key: "Escape", run: (view) => handleEscape(view) },
    { key: "Ctrl-[", run: (view) => handleEscape(view) },
  ]));

  const extensions = [
    snippetSessionField,
    shimmerField,
    keymapExtension,
  ];

  if (typeof Prec.highest === "function" && typeof EditorView.domEventObservers === "function") {
    extensions.push(Prec.highest(EditorView.domEventObservers({
      keydown(event, view) {
        if (!snippetsIsEscapeObserverKey(event)) return;
        const prevState = view && view.state && view.state.field(snippetSessionField, false);
        if (!prevState || !snippetsSessionIsActive(prevState.session)) return;
        const app = snippetsResolveApp(options.app);
        if (snippetsHasBlockingPopupOrIme(view, app) || snippetsHasOpenModalOrMenu(view)) return;
        const vimState = snippetsResolveVimState(view, app);
        if (!vimState) return;
        if (snippetsIsVimInsertOnly(vimState)) {
          markEscObserverView(view);
          view.dispatch({ effects: [setPausedEffect.of(true)] });
        } else if (snippetsIsVimNormal(vimState) && !snippetsHasPendingVimInput(vimState)) {
          markEscObserverView(view);
          view.dispatch({ effects: [setSessionEffect.of(null)] });
        }
      },
    })));
  }

  if (EditorView.updateListener && typeof EditorView.updateListener.of === "function") {
    extensions.push(EditorView.updateListener.of((update) => {
      if (!onSessionStateChange || !update || !update.state || !update.startState) return;
      const nextState = update.state.field(snippetSessionField, false);
      const prevState = update.startState.field(snippetSessionField, false);
      if (!nextState && !prevState) return;
      const app = snippetsResolveApp(options.app);
      const vimState = snippetsResolveVimState(update.view, app);
      onSessionStateChange(update.view, nextState, { vimState });
    }));
  }

  function clearSession(view, clearOpts = {}) {
    if (!view || !view.state || typeof view.dispatch !== "function") return false;
    const current = view.state.field(snippetSessionField, false);
    if (!current) {
      if (clearOpts.restoreFocus && typeof view.focus === "function") view.focus();
      return false;
    }
    view.dispatch({ effects: [setSessionEffect.of(null)] });
    if (clearOpts.restoreFocus && typeof view.focus === "function") {
      view.focus();
    }
    return true;
  }

  function refreshView(view) {
    if (!view?.state?.field(snippetSessionField, false)) return;
    view.dispatch({ effects: [refreshSettingsEffect.of(null)] });
  }

  function dispose() {
    for (const timer of shimmerTimers.values()) {
      if (cancelTimer) cancelTimer(timer);
    }
    shimmerTimers.clear();
  }

  return {
    snippetSessionField,
    shimmerField,
    setSessionEffect,
    setPausedEffect,
    setShimmerEffect,
    clearShimmerEffect,
    keymapExtension,
    extensions,
    handleTab,
    handleShiftTab,
    handleEscape,
    dispatchExpand,
    clearSession,
    refreshView,
    dispose,
  };
}
