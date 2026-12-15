// Beats cabinet: the bound album's beat plan, in story order, on the Prose
// Card of the note it feeds. Derived from the cached album report. Painting
// never spawns bob and never reads the vault; a status gesture is one guarded
// `bob records update` envelope for one record. Nothing here touches the note.
// Where bob reports `prose_align_v1`, the merged Outline (249pa/249pb) paints
// these rows under its sections instead, and this cabinet does not mount.
const CABINET_BEATS_KIND = "beats";
const CABINET_BEATS_FOCUS_MS = 8000;
const CABINET_BEATS_PRUNE_MS = 5000;

// Session view state by note path. `expanded` is null until the cabinet's
// first paint after it opens. `overlay` maps a stem to the status just chosen,
// shown until bob's next report carries that write.
const cabinetBeatsStates = new Map();
const cabinetBeatsBodies = new Map();

function cabinetBeatsState(path) {
  let state = cabinetBeatsStates.get(path);
  if (!state) {
    state = {
      expanded: null, finished: null, overlay: new Map(), busy: false, session: null,
      refusal: null, notice: null, undo: null, allAttention: false, focusKey: "", focusAt: 0, stem: "",
    };
    cabinetBeatsStates.set(path, state);
  }
  return state;
}

function cabinetBeatsCaretSection(plugin, path, plan, view = null) {
  try {
    const pane = proseNoteCardFindView(plugin, path);
    const cursor = pane?.editor?.getCursor?.();
    if (Number.isInteger(cursor?.line)) return beatsCaretSection(plan, pane.editor.getValue(), cursor.line);
    const doc = view?.state?.doc;
    const head = view?.state?.selection?.main?.head;
    if (!doc || !Number.isInteger(head)) return null;
    return beatsCaretSection(plan, doc.toString(), doc.lineAt(head).number - 1);
  } catch (_) {
    return null;
  }
}

// Opening shows the caret's section and no other.
function cabinetBeatsResetExpanded(plugin, path, plan, view) {
  const state = cabinetBeatsState(path);
  const value = cabinetBeatsCaretSection(plugin, path, plan, view);
  state.expanded = new Set(value === null ? [] : [value]);
  state.finished = null;
  state.allAttention = false;
  return state;
}

// A chosen status stays on screen until the report shows that write, or shows
// that someone else changed the record.
function cabinetBeatsSettleOverlay(state, plan) {
  for (const [stem, entry] of state.overlay) {
    const fingerprint = plan.byStem.get(stem)?.fingerprint;
    if (fingerprint === undefined || fingerprint === entry.after || !entry.seen.has(fingerprint)) {
      state.overlay.delete(stem);
    }
  }
}

function cabinetBeatsFocusedKey(container) {
  try {
    const active = container.ownerDocument?.activeElement;
    return active && container.contains?.(active) ? active.getAttribute?.("data-beats-key") || "" : "";
  } catch (_) {
    return "";
  }
}

// Put focus back on the control that had it. After a cut its row is gone, so
// the Undo takes it; after an Undo the row it brought back does. Never steals
// focus from anything else.
function cabinetBeatsRestoreFocus(container, state) {
  try {
    if (!state.focusKey || Date.now() - state.focusAt > CABINET_BEATS_FOCUS_MS) return false;
    const doc = container.ownerDocument;
    const active = doc?.activeElement;
    if (container.isConnected === false || (active && active !== doc.body)) return false;
    const nodes = Array.from(container.querySelectorAll?.("[data-beats-key]") || []);
    const target = [state.focusKey, "notice:undo", `beat:${state.stem}:placed`]
      .map((key) => nodes.find((node) => node.getAttribute("data-beats-key") === key && node.disabled !== true))
      .find(Boolean);
    if (!target) return false;
    target.focus?.({ preventScroll: true });
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetBeatsRender(plugin, path, container, view = null) {
  const plan = beatsPlanForNote(plugin, path);
  if (!plan) return false;
  const doc = container.ownerDocument;
  const state = cabinetBeatsState(path);
  if (state.expanded === null) cabinetBeatsResetExpanded(plugin, path, plan, view);
  cabinetBeatsSettleOverlay(state, plan);
  // Placing a section's last beat folds it to its tick.
  const finished = new Set(plan.sections.filter((section) => section.finished).map((section) => section.value));
  if (state.finished) {
    for (const value of finished) if (!state.finished.has(value)) state.expanded.delete(value);
  }
  state.finished = finished;

  const focused = cabinetBeatsFocusedKey(container);
  if (focused) {
    state.focusKey = focused;
    state.focusAt = Date.now();
  }
  const repaint = () => cabinetBeatsRepaint(plugin, path);
  beatsBuildPlan(doc, container, plan, {
    expanded: state.expanded,
    overlay: new Map(Array.from(state.overlay, ([stem, entry]) => [stem, entry.status])),
    busy: state.busy,
    refusal: state.refusal,
    notice: state.notice,
    allAttention: state.allAttention,
    onToggle: (value) => {
      if (!state.expanded.delete(value)) state.expanded.add(value);
      repaint();
    },
    onJump: (section) => cabinetBeatsJump(plugin, path, section),
    onStatus: (beat, status) => { void cabinetBeatsSetStatus(plugin, path, beat, status); },
    onOpen: (beat, event) => { void plugin.homeCardOpenPath?.(beat.path, path, event); },
    onMoreAttention: () => {
      state.allAttention = true;
      repaint();
    },
    onNotice: (key) => {
      if (key === "stop") state.session?.stopWaiting?.();
      else void cabinetBeatsUndo(plugin, path);
    },
  });
  propertyCardCabinetBindBodyLinks(container, path, plugin);
  if (focused) cabinetBeatsRestoreFocus(container, state);
  return true;
}

// View state changed but the plan did not: repaint every mounted body of this
// note in place, without rebuilding its card. A merged Outline body brings
// its own renderer (`__bobBeatsRender`); every other body is this cabinet's.
function cabinetBeatsRepaint(plugin, path) {
  let count = 0;
  for (const container of Array.from(cabinetBeatsBodies.get(path)?.keys() || [])) {
    try {
      const render = container.__bobBeatsRender;
      if (typeof render === "function" ? render() : cabinetBeatsRender(plugin, path, container)) count += 1;
    } catch (_) {}
  }
  return count;
}

function cabinetBeatsTrackBody(path, container) {
  let bodies = cabinetBeatsBodies.get(path);
  if (!bodies) {
    bodies = new Map();
    cabinetBeatsBodies.set(path, bodies);
  }
  const now = Date.now();
  for (const [node, at] of Array.from(bodies)) {
    if (node === container || node.isConnected !== false || now - at < CABINET_BEATS_PRUNE_MS) continue;
    // An emptied body is rebuilt by the cabinet kit if its pane comes back.
    // A merged Outline body belongs to its card, which may come back as is.
    if (typeof node.__bobBeatsRender !== "function") {
      while (node.firstChild) node.removeChild(node.firstChild);
    }
    bodies.delete(node);
  }
  bodies.set(container, now);
}

function cabinetBeatsBuildBody(plugin, context = {}) {
  const path = propertyCardCabinetPath(context.path);
  const container = context.container;
  if (!container || !cabinetBeatsRender(plugin, path, container, context.view || null)) {
    throw new Error("The Beats cabinet has no plan.");
  }
  cabinetBeatsTrackBody(path, container);
  const state = cabinetBeatsState(path);
  if (state.focusKey && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => cabinetBeatsRestoreFocus(container, state));
  }
}

function cabinetBeatsJump(plugin, path, section) {
  try {
    const pane = proseNoteCardFindView(plugin, path);
    if (!pane) return false;
    const lines = pane.editor.getValue().split(/\r?\n/);
    const line = beatsSectionLine(section, beatsBufferHeadings(lines), lines.length);
    return line === null ? false : proseNoteCardSetEditorLine(pane, line);
  } catch (_) {
    return false;
  }
}

const CABINET_BEATS_DONE = Object.freeze({
  to_write: (title) => `✍️ “${title}” is back to To write`,
  placed: (title) => `📌 Placed “${title}”`,
  later: (title) => `⏭️ Kept “${title}” for later`,
  cut: (title) => `✂️ Cut “${title}”`,
});

// One record, one guarded envelope, through the Record Card's own service.
async function cabinetBeatsWrite(plugin, path, { album, stem, recordPath, expect, ops }) {
  const state = cabinetBeatsState(path);
  const target = { type: album.stem, stem, recordPath, albumPath: album.path };
  const session = createRecordUpdateSession({ ...target, expect }, recordUpdateServiceDeps(plugin, {
    ...target,
    onChange: (snapshot) => {
      const wait = snapshot?.lockWait;
      if (!wait || cabinetBeatsStates.get(path) !== state) return;
      const seconds = Math.floor((wait.elapsedMs || 0) / 1000);
      state.notice = wait.stopping
        ? { text: "Stopping after this try…" }
        : { text: `Waiting for another bob run… ${seconds}s`, action: "Stop waiting", actionKey: "stop" };
      cabinetBeatsRepaint(plugin, path);
    },
  }));
  state.session = session;
  try {
    let result = await session.applyOps(ops);
    // Saving an open pane moved the vault first. The fingerprint still guards
    // the record, so one more try is safe.
    if (result?.ok !== true && (result?.code === "save-invalidated" || result?.code === "superseded-during-save")) {
      result = await session.applyOps(ops);
    }
    return { ...result, syncWarning: session.getState().syncWarning };
  } catch (error) {
    return { ok: false, code: "failed", message: String(error?.message || error) };
  } finally {
    session.close();
    if (state.session === session) state.session = null;
  }
}

// Show the new status at once, then write it. A refusal puts the row back and
// shows bob's sentence. Resolves to the write's result, or null when it was
// not started.
async function cabinetBeatsGesture(plugin, path, gesture) {
  const plan = beatsPlanForNote(plugin, path);
  const state = cabinetBeatsState(path);
  const beat = plan?.byStem.get(gesture.stem);
  if (state.busy || !beat) return null;
  const previous = state.overlay.get(beat.stem);
  const expect = gesture.expect || previous?.after || beat.fingerprint;
  if (!expect) return null;
  const entry = {
    status: gesture.status, after: "",
    seen: new Set([...(previous?.seen || []), beat.fingerprint, expect]),
  };
  state.overlay.set(beat.stem, entry);
  state.busy = true;
  state.stem = beat.stem;
  state.refusal = null;
  state.notice = null;
  cabinetBeatsRepaint(plugin, path);

  let result = await cabinetBeatsWrite(plugin, path, {
    album: plan.album, stem: beat.stem, recordPath: beat.path, expect, ops: gesture.ops,
  });
  const affected = recordStrandedAffected(result);
  let foldsDone = "";
  if (affected.length && typeof plugin.openStrandedFoldsSheet === "function") {
    const envelope = await plugin.openStrandedFoldsSheet({
      type: plan.album.stem,
      albumStem: plan.album.stem,
      albumPath: plan.album.path,
      plan,
      affected,
      primary: { stem: beat.stem, expect, ops: gesture.ops },
    });
    if (envelope) {
      const paths = [beat.path, ...affected.map((row) => row.path)].filter(Boolean);
      result = await plugin.recordRunBatchEnvelope?.(envelope, {
        type: plan.album.stem,
        recordPath: beat.path,
        albumPath: plan.album.path,
        savePaths: paths,
      }) || result;
      if (result?.ok === true) foldsDone = recordStrandedDone(envelope, beat.stem, plan);
    }
  }
  // The plugin unloaded, or the note went away, while bob was writing.
  if (cabinetBeatsStates.get(path) !== state) return result;
  state.busy = false;
  state.notice = null;
  if (result.ok === true) {
    const report = result.report || {};
    const primaryAfter = report.fingerprint_after
      || report.records?.find?.((row) => row?.stem === beat.stem)?.fingerprint_after
      || "";
    if (result.changed === true && primaryAfter) {
      entry.after = primaryAfter;
      entry.seen.add(entry.after);
      state.undo = gesture.undoes ? null : (foldsDone && report.inverse
        ? { batchEnvelope: report.inverse, stem: beat.stem }
        : { stem: beat.stem, ops: report.inverse_ops, expect: entry.after, status: previous?.status || beat.status });
    } else {
      // The record already said so; only the report is behind.
      state.overlay.delete(beat.stem);
      state.undo = null;
      plugin.apiAlbumInvalidate?.("beats-unchanged");
    }
    const done = gesture.undoes ? `Put “${beat.title}” back`
      : `${CABINET_BEATS_DONE[gesture.status](beat.title)}${foldsDone}`;
    const undoable = Boolean(
      (Array.isArray(state.undo?.ops) && state.undo.ops.length > 0)
      || (state.undo?.batchEnvelope && Array.isArray(state.undo.batchEnvelope.ops)),
    );
    state.notice = {
      text: result.syncWarning ? `${done}. ${result.syncWarning.message}` : done,
      ...(undoable ? { action: "Undo", actionKey: "undo" } : {}),
    };
  } else {
    if (previous) state.overlay.set(beat.stem, previous);
    else state.overlay.delete(beat.stem);
    state.refusal = {
      stem: beat.stem,
      text: result.message || "bob couldn't update this record.",
      // bob's stale hint names a CLI command; here the list re-reads itself.
      hint: result.kind === "stale" ? "try again once this list refreshes" : result.hint || "",
      code: result.code || "",
    };
    if (result.kind === "stale") plugin.apiAlbumInvalidate?.("beats-stale");
  }
  cabinetBeatsRepaint(plugin, path);
  return result;
}

function cabinetBeatsSetStatus(plugin, path, beat, status) {
  return cabinetBeatsGesture(plugin, path, {
    stem: beat.stem, status, ops: [{ op: "field.set", field: "status", value: status }],
  });
}

function cabinetBeatsUndo(plugin, path) {
  const undo = cabinetBeatsState(path).undo;
  if (!undo) return Promise.resolve(null);
  if (undo.batchEnvelope) {
    const plan = beatsPlanForNote(plugin, path);
    const state = cabinetBeatsState(path);
    if (!plan || state.busy) return Promise.resolve(null);
    state.busy = true;
    state.notice = { text: "Undoing the beat and fold changes…" };
    cabinetBeatsRepaint(plugin, path);
    const savePaths = Object.keys(undo.batchEnvelope.expect_records || {})
      .map((stem) => plan.byStem.get(stem)?.path)
      .filter(Boolean);
    return plugin.recordRunBatchEnvelope?.(undo.batchEnvelope, {
      type: plan.album.stem,
      recordPath: plan.album.path,
      albumPath: plan.album.path,
      savePaths,
    }).then((result) => {
      state.busy = false;
      if (result?.ok === true && result.changed === true) {
        // The record is back where its row started, so the row lets go of the cut.
        state.overlay.delete(undo.stem);
        state.undo = null;
        state.notice = { text: "Undid the beat and fold changes" };
        plugin.apiAlbumInvalidate?.("beats-batch-undo");
      } else {
        state.notice = { text: result?.message || "The beat changes could not be undone." };
      }
      cabinetBeatsRepaint(plugin, path);
      return result;
    }) || Promise.resolve(null);
  }
  return cabinetBeatsGesture(plugin, path, { ...undo, undoes: true });
}

function cabinetBeatsSheetReady(plugin) {
  return typeof plugin?.openBeatsSheet === "function";
}

// The pill opens the Beats sheet. Without one it opens this cabinet, or the
// merged Outline that took its place.
function cabinetBeatsOpen(plugin, path, card) {
  try {
    if (cabinetBeatsSheetReady(plugin)) {
      void plugin.openBeatsSheet({ path });
      return true;
    }
    if (proseOutlineMergedActive(plugin, path) && typeof plugin.proseNoteCardSetExpanded === "function") {
      return plugin.proseNoteCardSetExpanded(path, true) === true;
    }
    const panel = card?.querySelector?.(`.bob-cabinet-panel-${CABINET_BEATS_KIND}`);
    const toggle = panel?.querySelector?.(".bob-cabinet-toggle");
    if (!toggle) return false;
    if (toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    panel.scrollIntoView?.({ block: "nearest" });
    toggle.focus?.({ preventScroll: true });
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetBeatsApplies(plugin, context) {
  if (context.species !== "prose") return null;
  const path = propertyCardCabinetPath(context.path);
  const plan = beatsPlanForNote(plugin, path);
  // A host that paints the merged Outline retires this cabinet: its rows live
  // under Outline's sections, so the spine is never painted twice.
  if (!plan || proseOutlineMergedActive(plugin, path)) return null;
  return {
    summary: beatsProgressText(plan),
    count: plan.active,
    attention: beatsAttentionChip(plan),
    problems: plan.attention.length ? `beats:${plan.attention.length}` : "",
    actions: cabinetBeatsSheetReady(plugin)
      ? [{ label: "Open sheet", title: "Work these beats in the Beats sheet", onClick: () => plugin.openBeatsSheet({ path }) }]
      : [],
  };
}

function cabinetBeatsPaintKey(plugin, path) {
  return beatsPlanForNote(plugin, propertyCardCabinetPath(path))?.digest || "";
}

// Repaint prose cards only when some bound note's plan changed. Every other
// report change costs one map comparison.
function cabinetBeatsOnReport(plugin, report) {
  if (!report || report === plugin.cabinetBeatsReport) return false;
  plugin.cabinetBeatsReport = report;
  const next = new Map();
  for (const [path, album] of report.albumsByProseNote || []) {
    next.set(path, beatsPlanForAlbum(album)?.digest || "");
  }
  const before = plugin.cabinetBeatsDigests || new Map();
  plugin.cabinetBeatsDigests = next;
  if (before.size === next.size && Array.from(next).every(([path, digest]) => before.get(path) === digest)) return false;
  plugin.scheduleProseNoteCardRefresh?.();
  return true;
}

function cabinetBeatsOnOpenChange(plugin, change) {
  if (change?.kind !== CABINET_BEATS_KIND) return;
  const state = cabinetBeatsStates.get(change.path);
  if (change.open !== true) {
    if (!state) return;
    state.expanded = null;
    state.focusKey = "";
    state.refusal = null;
    if (!state.busy) state.notice = null;
    return;
  }
  const plan = beatsPlanForNote(plugin, change.path);
  if (!plan) return;
  cabinetBeatsResetExpanded(plugin, change.path, plan, null);
  cabinetBeatsRepaint(plugin, change.path);
}

function cabinetBeatsResetForTests() {
  cabinetBeatsStates.clear();
  cabinetBeatsBodies.clear();
  return true;
}

class BobLedgerToolsCabinetBeatsMixin {
  setupCabinetBeats() {
    if (Array.isArray(this.cabinetBeatsReleases)) return false;
    this.cabinetBeatsReleases = [
      propertyCardRegisterCabinetProvider(this, CABINET_BEATS_KIND, {
        // Derived: no stored catalog backs it, so card signatures fold in its
        // paint key (propertyCardCabinetDerivedDigest).
        derived: true,
        deferWhileHidden: true,
        applies: (context) => cabinetBeatsApplies(this, context || {}),
        paintKey: (path) => cabinetBeatsPaintKey(this, path),
        buildBody: (context) => cabinetBeatsBuildBody(this, context || {}),
      }),
      propertyCardCabinetOnStateChange((change) => cabinetBeatsOnOpenChange(this, change)),
    ];
    const unsubscribe = this.apiAlbumSubscribe?.((state) => cabinetBeatsOnReport(this, state?.report));
    if (typeof unsubscribe === "function") this.cabinetBeatsReleases.push(unsubscribe);
    return true;
  }

  teardownCabinetBeats() {
    for (const release of this.cabinetBeatsReleases || []) {
      try { release(); } catch (_) {}
    }
    this.cabinetBeatsReleases = null;
    this.cabinetBeatsReport = null;
    this.cabinetBeatsDigests = null;
    for (const state of cabinetBeatsStates.values()) state.session?.close?.();
    cabinetBeatsResetForTests();
    return true;
  }
}
