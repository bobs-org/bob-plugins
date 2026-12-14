// Beats sheet write queue: optimistic overlay, one envelope at a time,
// fingerprints from the previous response, rollback on refusal, and a
// per-gesture undo. Closing the modal does not cancel an in-flight write.
const beatsSheetQueues = new Map();

function beatsSheetQueueKey(plan) {
  return plan?.album?.stem || "";
}

function beatsSheetQueue(plugin, plan) {
  const key = beatsSheetQueueKey(plan);
  let state = beatsSheetQueues.get(key);
  if (!state) {
    state = {
      key, plugin, album: plan.album, overlay: new Map(), queue: [],
      pumping: false, busy: false, refusal: null, notice: null, undo: null,
      listeners: new Set(),
    };
    beatsSheetQueues.set(key, state);
  }
  state.plugin = plugin;
  state.album = plan.album;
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

function beatsSheetOverlayMap(state) {
  return new Map(Array.from(state.overlay, ([stem, entry]) => [stem, entry.status]));
}

function beatsSheetSettleOverlay(state, plan) {
  for (const [stem, entry] of state.overlay) {
    const fingerprint = plan.byStem.get(stem)?.fingerprint;
    if (fingerprint === undefined || fingerprint === entry.after || !entry.seen.has(fingerprint)) {
      state.overlay.delete(stem);
    }
  }
}

function beatsSheetExpectNow(state, plan, stem) {
  const entry = state.overlay.get(stem);
  // The report trails each write, so a pending row trusts the fingerprint its
  // previous write returned before the one the list still shows.
  if (entry?.after || entry?.expect) return entry.after || entry.expect;
  return plan.byStem.get(stem)?.fingerprint || "";
}

function beatsSheetSetOverlay(state, plan, stems, status) {
  for (const stem of stems) {
    const beat = plan.byStem.get(stem);
    const previous = state.overlay.get(stem);
    const expect = previous?.after || beat?.fingerprint || "";
    state.overlay.set(stem, {
      status,
      expect,
      after: "",
      seen: new Set([...(previous?.seen || []), beat?.fingerprint, expect].filter(Boolean)),
      previous: previous ? { ...previous } : (beat ? { status: beat.status, after: beat.fingerprint, seen: new Set([beat.fingerprint]) } : null),
    });
  }
}

function beatsSheetRestoreOverlay(state, stems) {
  for (const stem of stems) {
    const entry = state.overlay.get(stem);
    if (!entry) continue;
    if (entry.previous) state.overlay.set(stem, entry.previous);
    else state.overlay.delete(stem);
  }
}

function beatsSheetDoneText(gesture, plan) {
  const beat = plan.byStem.get(gesture.stem) || plan.byStem.get(gesture.stems?.[0]) || { title: gesture.title || "beat" };
  if (gesture.doneText) return gesture.doneText;
  if (gesture.undoes) return `Put “${beat.title}” back`;
  if (gesture.kind === "batch") {
    const count = gesture.stems?.length || 0;
    return count > 1 ? `📌 Placed “${beat.title}” and ${count - 1} fold${count - 1 === 1 ? "" : "s"}` : `📌 Placed “${beat.title}”`;
  }
  const status = gesture.status;
  const done = typeof CABINET_BEATS_DONE === "object" ? CABINET_BEATS_DONE[status] : null;
  return done ? done(beat.title) : `Updated “${beat.title}”`;
}

async function beatsSheetWrite(state, plan, gesture) {
  const plugin = state.plugin;
  const album = plan.album;
  if (gesture.kind === "batch") {
    const envelope = { ...gesture.envelope, expect_records: { ...gesture.envelope.expect_records } };
    for (const stem of Object.keys(envelope.expect_records)) {
      envelope.expect_records[stem] = beatsSheetExpectNow(state, plan, stem) || envelope.expect_records[stem];
    }
    envelope.ops = envelope.ops.map((op) => ({ ...op }));
    const savePaths = Object.keys(envelope.expect_records)
      .map((stem) => plan.byStem.get(stem)?.path)
      .filter(Boolean);
    return plugin.recordRunBatchEnvelope?.(envelope, {
      type: album.stem,
      recordPath: savePaths[0] || album.path,
      albumPath: album.path,
      savePaths,
    }) || { ok: false, code: "needs-bob", message: "Update Bob to support record_batch_v1." };
  }
  const beat = plan.byStem.get(gesture.stem);
  const expect = beatsSheetExpectNow(state, plan, gesture.stem);
  if (!beat || !expect) return { ok: false, code: "missing", message: "Bob can't read this record, so it can't be changed here." };
  const target = { type: album.stem, stem: beat.stem, recordPath: beat.path, albumPath: album.path };
  const session = createRecordUpdateSession({ ...target, expect }, recordUpdateServiceDeps(plugin, {
    ...target,
    onChange: (snapshot) => {
      const wait = snapshot?.lockWait;
      if (!wait || beatsSheetQueues.get(state.key) !== state) return;
      const seconds = Math.floor((wait.elapsedMs || 0) / 1000);
      state.notice = wait.stopping
        ? { text: "Stopping after this try…" }
        : { text: `Waiting for another bob run… ${seconds}s`, action: "Stop waiting", actionKey: "stop" };
      beatsSheetPaintQueue(state);
    },
  }));
  state.session = session;
  try {
    let result = await session.applyOps(gesture.ops);
    if (result?.ok !== true && (result?.code === "save-invalidated" || result?.code === "superseded-during-save")) {
      result = await session.applyOps(gesture.ops);
    }
    return { ...result, syncWarning: session.getState().syncWarning };
  } catch (error) {
    return { ok: false, code: "failed", message: String(error?.message || error) };
  } finally {
    session.close();
    if (state.session === session) state.session = null;
  }
}

function beatsSheetAffected(result) {
  if (Array.isArray(result?.affected)) return result.affected;
  if (Array.isArray(result?.report?.error?.affected)) return result.report.error.affected;
  return [];
}

async function beatsSheetResolveStranded(state, plan, gesture, result) {
  const plugin = state.plugin;
  const affected = beatsSheetAffected(result);
  if (result?.ok !== false || result.code !== "prose_anchor_has_folds" || !affected.length
      || typeof plugin.openStrandedFoldsSheet !== "function") return result;
  const beat = plan.byStem.get(gesture.stem);
  const envelope = await plugin.openStrandedFoldsSheet({
    type: plan.album.stem,
    albumStem: plan.album.stem,
    albumPath: plan.album.path,
    plan,
    affected,
    primary: {
      stem: gesture.stem,
      expect: beatsSheetExpectNow(state, plan, gesture.stem),
      ops: gesture.ops,
    },
  });
  if (!envelope) return result;
  const paths = [beat?.path, ...affected.map((row) => row.path)].filter(Boolean);
  const next = await plugin.recordRunBatchEnvelope?.(envelope, {
    type: plan.album.stem,
    recordPath: beat?.path || plan.album.path,
    albumPath: plan.album.path,
    savePaths: paths,
  });
  return next ? { ...next, resolvedStranded: next.ok === true } : result;
}

function beatsSheetAfterFingerprints(result, stems, primary) {
  const records = Array.isArray(result?.report?.records) ? result.report.records : [];
  const map = new Map();
  for (const stem of stems) {
    const row = records.find((item) => item?.stem === stem);
    const after = row?.fingerprint_after
      || (stem === primary ? result?.report?.fingerprint_after : "");
    if (after) map.set(stem, after);
  }
  return map;
}

async function beatsSheetRun(state, plan, gesture) {
  const stems = gesture.kind === "batch" ? gesture.stems : [gesture.stem];
  state.busy = true;
  state.refusal = null;
  state.notice = null;
  beatsSheetPaintQueue(state);

  let result = await beatsSheetWrite(state, plan, gesture);
  if (gesture.kind !== "batch") result = await beatsSheetResolveStranded(state, plan, gesture, result);
  if (beatsSheetQueues.get(state.key) !== state) return result;
  state.busy = state.queue.length > 0;
  state.notice = null;
  if (result?.ok === true) {
    const after = beatsSheetAfterFingerprints(result, stems, gesture.stem);
    const changed = result.changed !== false && (after.size > 0 || result.changed === true);
    if (changed) {
      for (const stem of stems) {
        const entry = state.overlay.get(stem);
        if (!entry) continue;
        const fingerprint = after.get(stem) || "";
        if (fingerprint) {
          entry.after = fingerprint;
          entry.seen.add(fingerprint);
        }
      }
      const inverse = result.report?.inverse;
      const inverseOps = result.report?.inverse_ops;
      const previousStatuses = Object.fromEntries(stems.map((stem) => [
        stem,
        state.overlay.get(stem)?.previous?.status || plan.byStem.get(stem)?.status || "to_write",
      ]));
      if (result.resolvedStranded && inverse) {
        state.undo = { kind: "batch", envelope: inverse, stems, undoes: true, statuses: previousStatuses };
      } else if (gesture.kind === "batch" && inverse) {
        state.undo = gesture.undoes ? null : { kind: "batch", envelope: inverse, stems, undoes: true, statuses: previousStatuses };
      } else if (Array.isArray(inverseOps) && inverseOps.length && !gesture.undoes) {
        const primary = gesture.stem;
        const fingerprint = after.get(primary) || result.report?.fingerprint_after || "";
        state.undo = {
          kind: "single", stem: primary, ops: inverseOps, expect: fingerprint,
          status: previousStatuses[primary] || "to_write",
        };
      } else {
        state.undo = null;
      }
    } else {
      for (const stem of stems) state.overlay.delete(stem);
      state.undo = null;
      state.plugin.apiAlbumInvalidate?.("beats-unchanged");
    }
    const done = beatsSheetDoneText(gesture, plan);
    const undoable = Boolean(state.undo?.ops?.length || state.undo?.envelope);
    state.notice = {
      text: result.syncWarning ? `${done}. ${result.syncWarning.message}` : done,
      ...(undoable ? { action: "Undo", actionKey: "undo" } : {}),
    };
  } else {
    beatsSheetRestoreOverlay(state, stems);
    const beat = plan.byStem.get(gesture.stem) || plan.byStem.get(stems[0]);
    state.refusal = {
      stem: beat?.stem || stems[0] || "",
      text: result?.message || "bob couldn't update this record.",
      hint: result?.kind === "stale" ? "try again once this list refreshes" : result?.hint || "",
      code: result?.code || "",
    };
    if (result?.kind === "stale") state.plugin.apiAlbumInvalidate?.("beats-stale");
  }
  beatsSheetPaintQueue(state);
  return result;
}

async function beatsSheetPump(state, plan) {
  if (state.pumping) return;
  state.pumping = true;
  try {
    while (state.queue.length) {
      if (state.plugin?.beatsSheetActive === false) break;
      const gesture = state.queue.shift();
      await beatsSheetRun(state, plan, gesture);
    }
  } finally {
    state.pumping = false;
    state.busy = false;
    beatsSheetPaintQueue(state);
  }
}

function beatsSheetEnqueue(plugin, plan, gesture) {
  const state = beatsSheetQueue(plugin, plan);
  state.queue.push(gesture);
  const stems = gesture.kind === "batch" ? gesture.stems : [gesture.stem];
  const statuses = gesture.kind === "batch" ? gesture.statuses : { [gesture.stem]: gesture.status };
  for (const stem of stems) beatsSheetSetOverlay(state, plan, [stem], statuses[stem]);
  state.refusal = null;
  beatsSheetPaintQueue(state);
  void beatsSheetPump(state, plan);
  return state;
}

function beatsSheetEnqueueStatus(plugin, plan, beat, status) {
  if (!beat?.fingerprint && !beatsSheetQueue(plugin, plan).overlay.get(beat.stem)?.after) return null;
  return beatsSheetEnqueue(plugin, plan, {
    kind: "single",
    stem: beat.stem,
    status,
    ops: [{ op: "field.set", field: "status", value: status }],
    title: beat.title,
  });
}

function beatsSheetEnqueuePlaceAll(plugin, plan, gesture) {
  if (gesture.kind === "empty") return null;
  if (gesture.kind === "single") {
    const beat = plan.byStem.get(gesture.stem);
    return beat ? beatsSheetEnqueueStatus(plugin, plan, beat, gesture.status) : null;
  }
  return beatsSheetEnqueue(plugin, plan, {
    kind: "batch",
    envelope: gesture.envelope,
    stems: gesture.stems,
    statuses: gesture.statuses,
    title: gesture.title,
  });
}

function beatsSheetEnqueueBatch(plugin, plan, gesture) {
  if (!gesture?.envelope?.expect_records || !Array.isArray(gesture.envelope.ops)) return null;
  const stems = Array.isArray(gesture.stems) ? gesture.stems : Object.keys(gesture.envelope.expect_records);
  const statuses = gesture.statuses || Object.fromEntries(stems.map((stem) => [
    stem, plan.byStem.get(stem)?.status || "seed",
  ]));
  return beatsSheetEnqueue(plugin, plan, {
    ...gesture,
    kind: "batch",
    stems,
    statuses,
  });
}

function beatsSheetUndo(plugin, plan) {
  const state = beatsSheetQueue(plugin, plan);
  const undo = state.undo;
  if (!undo) return null;
  if (undo.kind === "batch" && undo.envelope) {
    const statuses = undo.statuses || Object.fromEntries((undo.stems || []).map((stem) => [
      stem, plan.byStem.get(stem)?.status || "to_write",
    ]));
    return beatsSheetEnqueueBatch(plugin, plan, {
      kind: "batch",
      envelope: undo.envelope,
      stems: undo.stems,
      statuses,
      title: plan.byStem.get(undo.stems?.[0])?.title || "",
      undoes: true,
    });
  }
  const beat = plan.byStem.get(undo.stem);
  if (!beat) return null;
  return beatsSheetEnqueue(plugin, plan, {
    kind: "single", stem: undo.stem, status: undo.status, ops: undo.ops, title: beat.title, undoes: true,
  });
}

function beatsSheetStopWaiting(plugin, plan) {
  const state = beatsSheetQueues.get(beatsSheetQueueKey(plan));
  try { state?.session?.stopWaiting?.(); } catch (_) {}
}

function beatsSheetResetForTests() {
  for (const state of beatsSheetQueues.values()) {
    try { state.session?.close?.(); } catch (_) {}
  }
  beatsSheetQueues.clear();
  return true;
}
