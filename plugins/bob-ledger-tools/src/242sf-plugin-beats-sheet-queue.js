// Beats sheet write queue, one per album. Gestures wait as descriptions and
// run one at a time. Each is resolved against the plan of its own turn, and a
// write's answer carries the next plan, so quick repeats build on each other.
// Closing the sheet does not cancel anything here.
const beatsSheetQueues = new Map();
const BEATS_SHEET_SAVE_RETRIES = 2;

function beatsSheetQueue(plugin, plan) {
  const key = plan?.album?.stem || "";
  let state = beatsSheetQueues.get(key);
  if (!state) {
    state = {
      key, plugin, plan, pending: [], running: null, pumping: false, nextId: 1,
      refusal: null, notice: null, undo: null, session: null, listeners: new Set(),
    };
    beatsSheetQueues.set(key, state);
  }
  state.plugin = plugin;
  return state;
}

function beatsSheetListen(state, listener) {
  if (typeof listener === "function") state.listeners.add(listener);
  return () => { try { state.listeners.delete(listener); } catch (_) {} };
}

function beatsSheetPaintQueue(state) {
  for (const listener of Array.from(state.listeners)) {
    try { listener(state); } catch (_) {}
  }
}

// The plan in the cached report. The last one stays in use while there is none.
function beatsSheetPlanNow(state) {
  const report = state.plugin?.albumReport || state.plugin?.albumReportState?.()?.report;
  const plan = beatsPlanForAlbum(report?.albumsByStem?.get?.(state.key));
  if (plan) state.plan = plan;
  return state.plan;
}

// What the sheet paints: the cached plan with every pending gesture applied
// in turn. `touched` holds the beats whose own change is still on its way.
function beatsSheetShown(state) {
  let plan = beatsSheetPlanNow(state);
  let last = state.undo ? { id: state.undo.id, before: state.undo.before, stems: state.undo.stems } : null;
  const touched = new Set();
  for (const gesture of state.pending) {
    let change = null;
    if (gesture === state.running) change = gesture.write;
    else if (gesture.kind === "undo") change = last?.id === gesture.of ? { patch: last.before, stems: last.stems } : null;
    else change = beatsSheetResolveGesture(plan, gesture);
    if (!change?.patch) continue;
    last = gesture.kind === "undo" ? null
      : { id: gesture.id, before: gesture.before || beatsSheetFactsBefore(plan, change.patch), stems: change.stems };
    plan = beatsSheetProject(plan, change.patch);
    for (const stem of change.stems) touched.add(stem);
  }
  return { plan, touched };
}

// The gesture `u` would take back: the last one to run once the queue is
// empty. There is one level, so nothing after an undo.
function beatsSheetUndoTarget(state) {
  let target = state.undo?.id ?? null;
  for (const gesture of state.pending) target = gesture.kind === "undo" ? null : gesture.id;
  return target;
}

function beatsSheetWaitNotice(state) {
  return (snapshot) => {
    const wait = snapshot?.lockWait;
    if (!wait || beatsSheetQueues.get(state.key) !== state) return;
    const seconds = Math.floor((wait.elapsedMs || 0) / 1000);
    state.notice = wait.stopping
      ? { text: "Stopping after this try…" }
      : { text: `Waiting for another bob run… ${seconds}s`, action: "Stop waiting", actionKey: "stop" };
    beatsSheetPaintQueue(state);
  };
}

async function beatsSheetRunBatch(state, plan, envelope, primary) {
  const paths = Object.keys(envelope.expect_records).map((stem) => plan.byStem.get(stem)?.path).filter(Boolean);
  return await state.plugin.recordRunBatchEnvelope?.(envelope, {
    type: plan.album.stem,
    recordPath: plan.byStem.get(primary)?.path || paths[0] || plan.album.path,
    albumPath: plan.album.path,
    savePaths: paths,
    retries: BEATS_SHEET_SAVE_RETRIES,
    onChange: beatsSheetWaitNotice(state),
    onSession: (session) => { state.session = session; },
  }) || { ok: false, code: "needs-bob", message: "Update Bob to support record_batch_v1." };
}

async function beatsSheetRunSingle(state, plan, write) {
  const beat = plan.byStem.get(write.stems[0]);
  if (!beat) return { ok: false, code: "missing", message: `“${write.title}” is no longer in this album` };
  const target = { type: plan.album.stem, stem: beat.stem, recordPath: beat.path, albumPath: plan.album.path };
  const session = createRecordUpdateSession(
    { ...target, expect: write.expect || beat.fingerprint },
    recordUpdateServiceDeps(state.plugin, { ...target, onChange: beatsSheetWaitNotice(state) }),
  );
  state.session = session;
  try {
    const ops = write.ops.map(({ stem, ...op }) => op);
    return await recordUpdateApplyWithRetries(session, ops, BEATS_SHEET_SAVE_RETRIES);
  } catch (error) {
    return { ok: false, code: "failed", message: String(error?.message || error) };
  } finally {
    session.close();
    if (state.session === session) state.session = null;
  }
}

function beatsSheetSend(state, plan, write) {
  if (write.envelope) return beatsSheetRunBatch(state, plan, write.envelope, write.stems[0]);
  if (write.single) return beatsSheetRunSingle(state, plan, write);
  return beatsSheetRunBatch(state, plan, {
    schema_version: RECORD_UPDATE_SCHEMA_VERSION,
    expect_records: Object.fromEntries(write.records.map((row) => [row.stem, row.fingerprint])),
    ops: write.ops.map((op) => ({ ...op })),
  }, write.stems[0]);
}

// Parking an anchor that still carries folds asks what happens to them, then
// sends the anchor's change and every answer as one write.
async function beatsSheetResolveStranded(state, plan, gesture, result) {
  const { write } = gesture;
  const affected = recordStrandedAffected(result);
  if (!write.single || !affected.length || state.plugin.apiRecordBatchUpdateCapable?.() !== true) return result;
  const beat = plan.byStem.get(write.stems[0]);
  const ops = write.ops.map(({ stem, ...op }) => op);
  const envelope = await state.plugin.openStrandedFoldsSheet({
    type: plan.album.stem, albumStem: plan.album.stem, albumPath: plan.album.path, plan, affected,
    primary: { stem: beat.stem, expect: beat.fingerprint, ops },
  });
  if (!envelope) return { ok: false, cancelled: true };
  // The folds' answers are part of this gesture now, in the preview too.
  gesture.write = {
    ...write,
    single: false,
    envelope,
    stems: Object.keys(envelope.expect_records),
    patch: beatsSheetPatchFromOps(plan, envelope.ops),
    done: `${write.done}${recordStrandedDone(envelope, beat.stem, plan)}`,
  };
  gesture.before = beatsSheetFactsBefore(plan, gesture.write.patch);
  beatsSheetPaintQueue(state);
  return await beatsSheetRunBatch(state, plan, envelope, beat.stem);
}

// An older bob returns no plan with its answer. The gesture stays on screen,
// and the next one waits, until a list has the write.
async function beatsSheetRefresh(state) {
  try { await state.plugin.apiAlbumReport?.({ force: true, wait: true }); } catch (_) {}
}

function beatsSheetUndoWrite(state, gesture) {
  const { undo } = state;
  if (!undo || undo.id !== gesture.of) return { skip: "Nothing to undo: that change was never written" };
  const more = undo.stems.length - 1;
  return {
    ...undo.inverse, title: undo.title, stems: undo.stems, patch: undo.before, undoes: true,
    done: `↩️ Put “${undo.title}”${more > 0 ? ` and ${beatsSheetCount(more, "other beat")}` : ""} back`,
  };
}

function beatsSheetRememberUndo(state, gesture, report) {
  const { write } = gesture;
  let inverse = null;
  if (write.single && report.inverse_ops?.length) {
    inverse = { single: true, ops: report.inverse_ops, expect: report.fingerprint_after };
  } else if (recordJsonObject(report.inverse) && report.inverse.ops?.length) inverse = { envelope: report.inverse };
  if (write.undoes) inverse = null;
  state.undo = inverse
    ? { id: gesture.id, title: write.title, stems: write.stems, before: gesture.before, inverse }
    : null;
}

async function beatsSheetRun(state, gesture) {
  const plan = beatsSheetPlanNow(state);
  const write = gesture.kind === "undo" ? beatsSheetUndoWrite(state, gesture) : beatsSheetResolveGesture(plan, gesture);
  if (write.skip !== undefined) return write;
  Object.assign(gesture, { write, before: beatsSheetFactsBefore(plan, write.patch) });
  state.running = gesture;
  state.notice = null;
  beatsSheetPaintQueue(state);
  let result = await beatsSheetSend(state, plan, write);
  if (!write.undoes) result = await beatsSheetResolveStranded(state, plan, gesture, result);
  const live = () => beatsSheetQueues.get(state.key) === state;
  if (!live()) return result;
  if (result?.ok === true && !result.report?.prose) await beatsSheetRefresh(state);
  else if (result?.ok !== true && !result?.cancelled) {
    if (result?.kind === "stale") state.plugin.apiAlbumInvalidate?.("beats-stale");
    // What is still queued needs the plan as it is now. A plain refusal
    // changed nothing, so that one is still good.
    if (result?.kind !== "refused" && state.pending.length > 1) await beatsSheetRefresh(state);
  }
  return result;
}

function beatsSheetSettle(state, gesture, result) {
  state.pending = state.pending.filter((item) => item !== gesture);
  state.running = null;
  if (result?.skip !== undefined) {
    state.skipped = [...(state.skipped || []), result.skip].filter(Boolean);
    state.notice = state.skipped.length ? { text: state.skipped.join(". ") } : null;
    return;
  }
  if (result?.cancelled) {
    state.notice = null;
    return;
  }
  if (result?.ok !== true) {
    state.notice = null;
    state.refusal = {
      stem: gesture.write.stems[0] || "",
      text: result?.message || "bob couldn't update this record.",
      // bob's stale hint names a CLI command; here the list re-reads itself.
      hint: result?.kind === "stale" ? "try again once this list refreshes" : result?.hint || "",
      code: result?.code || "",
    };
    return;
  }
  if (result.changed !== false) beatsSheetRememberUndo(state, gesture, result.report || {});
  else state.undo = null;
  const warning = result.syncWarning?.message || "";
  state.notice = {
    text: [gesture.write.done, warning, ...(state.skipped || [])].filter(Boolean).join(". "),
    ...(state.undo ? { action: "Undo", actionKey: "undo" } : {}),
  };
}

async function beatsSheetPump(state) {
  if (state.pumping) return;
  state.pumping = true;
  try {
    while (state.pending.length && state.plugin?.beatsSheetActive !== false) {
      const gesture = state.pending[0];
      let result;
      try {
        result = await beatsSheetRun(state, gesture);
      } catch (error) {
        gesture.write = gesture.write || { stems: [gesture.stem] };
        result = { ok: false, code: "failed", message: String(error?.message || error) };
      }
      if (beatsSheetQueues.get(state.key) !== state) return;
      beatsSheetSettle(state, gesture, result);
      beatsSheetPaintQueue(state);
    }
  } finally {
    state.pumping = false;
    state.pending = state.plugin?.beatsSheetActive === false ? [] : state.pending;
    state.skipped = null;
  }
}

// Queue one gesture. One that already can't apply is answered here and now:
// `{ skip }` says why.
function beatsSheetEnqueue(plugin, plan, gesture) {
  const state = beatsSheetQueue(plugin, plan);
  const check = gesture.kind === "undo" ? null : beatsSheetResolveGesture(beatsSheetShown(state).plan, gesture);
  if (check?.skip !== undefined) {
    if (check.skip) state.notice = { text: check.skip };
    beatsSheetPaintQueue(state);
    return { skip: check.skip };
  }
  const queued = { ...gesture, title: check?.title || gesture.title || "", id: state.nextId };
  state.nextId += 1;
  state.pending.push(queued);
  state.refusal = null;
  state.notice = null;
  beatsSheetPaintQueue(state);
  void beatsSheetPump(state);
  return queued;
}

function beatsSheetUndo(plugin, plan) {
  const state = beatsSheetQueue(plugin, plan);
  const target = beatsSheetUndoTarget(state);
  if (target !== null) return beatsSheetEnqueue(plugin, plan, { kind: "undo", of: target });
  state.notice = { text: "Nothing to undo" };
  beatsSheetPaintQueue(state);
  return { skip: state.notice.text };
}

function beatsSheetStopWaiting(plugin, plan) {
  const state = beatsSheetQueues.get(plan?.album?.stem || "");
  try { state?.session?.stopWaiting?.(); } catch (_) {}
}

function beatsSheetResetForTests() {
  for (const state of beatsSheetQueues.values()) {
    try { state.session?.close?.(); } catch (_) {}
  }
  beatsSheetQueues.clear();
  return true;
}
