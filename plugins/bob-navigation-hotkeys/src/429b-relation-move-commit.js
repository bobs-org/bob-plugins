// Moving-label commit through `bob task relate` (`docs/task-relations.md`
// §23 MD8, phase commit of plan:202612/obsidian_moving_relations.md).
// Delegates explicit add/relabel into a moving cancel/complete on open
// sources with a positive candidate count (or a retained authoritative
// preview). Verified zero candidates keep the JS close path. Capability
// refusals never fall through to a plain close-and-free.
const RELATION_MOVE_MISSING_ID_MESSAGE =
  "Moving dependents needs a ^block-id on every source and the target";
const RELATION_MOVE_UNDO_ACTION = "Undo relate";
const RELATION_MOVE_UNDO_SUCCESS = "Undid relate";
const RELATION_MOVE_UNDO_FAILURE = "Could not undo relate";
const RELATION_MOVE_PREVIEW_FAILED = "bob task relate preview failed.";
const RELATION_MOVE_APPLY_FAILED = "bob task relate failed.";

function relationMoveMissingIdRefs(sources, target) {
  const list = [...(Array.isArray(sources) ? sources : []), target].filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const ref of list) {
    if (normalizeBulletPropertyValue((ref && ref.blockId) || "")) continue;
    const path = normalizeVaultRelativePath((ref && ref.path) || "");
    const line = ref && ref.line;
    const key = `${path}\x00${String(line)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      path,
      line,
      rawLine: ref.rawLine,
      displayText: ref.displayText || ref.text || path,
    });
  }
  return out;
}

function relationMoveBlockIdSubtitle(position, total, lineIndex) {
  const linePart = `line ${lineIndex}`;
  if (Number(total) > 1) {
    return `⛓ Moving dependents needs an ID · ${position} of ${total} · ${linePart}`;
  }
  return `⛓ Moving dependents needs an ID · ${linePart}`;
}

function relationMoveOfferPickerModel(summary) {
  const offers = summary && Array.isArray(summary.offers) ? summary.offers : [];
  const groups = new Map();
  const seen = new Set();
  for (const offer of offers) {
    const key = offer && typeof offer.key === "string" ? offer.key : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const groupName = String((offer && offer.group) || "hand_off") || "hand_off";
    const meta = offer && offer.groupMeta && typeof offer.groupMeta === "object" ? offer.groupMeta : {};
    if (!groups.has(groupName)) {
      groups.set(groupName, {
        group: groupName,
        header: String(meta.header || (groupName === "hand_off" ? "Hand off" : groupName.replace(/_/g, " "))),
        caption: String(meta.caption || ""),
        tag: String(meta.tag || ""),
        project: String(meta.project || ""),
        rows: [],
        folded: meta.folded && typeof meta.folded === "object" ? { ...meta.folded } : {},
      });
    }
    const row = offer.row && typeof offer.row === "object" ? offer.row : {};
    const dest = offer.destination && typeof offer.destination === "object" ? offer.destination : {};
    const entryName = String(dest.entry_name || offer.entry_name || "");
    groups.get(groupName).rows.push({
      key,
      text: String(offer.text || row.text || offer.title || "that task"),
      notePath: String(offer.note_path || offer.notePath || offer.path || row.note_path || row.path || ""),
      line: Number.isInteger(offer.line) ? offer.line : (Number.isInteger(row.line) ? row.line : null),
      blockId: String(offer.block_id || offer.blockId || row.block_id || row.blockId || ""),
      rawLine: typeof offer.rawLine === "string" ? offer.rawLine : (typeof row.rawLine === "string" ? row.rawLine : ""),
      status: String(offer.status || row.status_symbol || row.status || ""),
      lane: String(offer.lane || row.lane || ""),
      destinationLabel: entryName,
      needsBlockId: offer.block_id_needed === true || offer.needsBlockId === true,
      selectable: true,
      suffix: entryName ? `under ${entryName}` : "",
      reason: String(offer.reason || row.reason || ""),
    });
  }
  return {
    title: "Link a successor?",
    predecessors: [],
    groups: [...groups.values()],
    jump: { supported: true },
  };
}

function relationMoveSourceTitle(summary) {
  const reports = summary && Array.isArray(summary.sourceReports) ? summary.sourceReports : [];
  if (reports.length === 1) {
    const source = reports[0].source || {};
    return String(source.text || source.title || "task");
  }
  if (reports.length > 1) return `${reports.length} tasks`;
  const sources = summary && Array.isArray(summary.sources) ? summary.sources : [];
  if (sources.length === 1) {
    return String(sources[0].text || sources[0].displayText || "task");
  }
  if (sources.length > 1) return `${sources.length} tasks`;
  return "task";
}

function relationMoveTargetTitle(summary) {
  const target = summary && summary.target ? summary.target : {};
  if (target.text || target.displayText || target.title) {
    return String(target.text || target.displayText || target.title);
  }
  const reports = summary && Array.isArray(summary.sourceReports) ? summary.sourceReports : [];
  if (reports[0] && reports[0].target) {
    return String(reports[0].target.text || reports[0].target.title || "that task");
  }
  return "that task";
}

function formatRelationMoveSuccessNotice(summary, label) {
  const name = String(label || (summary && summary.label) || "").trim() || "that relation";
  const source = relationMoveSourceTitle(summary);
  const target = relationMoveTargetTitle(summary);
  const effect = summary && summary.effect === "complete" ? "✓ completed" : "⊘ cancelled";
  const moved = summary && Array.isArray(summary.moved) ? summary.moved.length : 0;
  const warnings = summary && Array.isArray(summary.warnings)
    ? summary.warnings.map((warning) => String((warning && warning.message) || warning || "")).filter(Boolean)
    : [];
  const parts = [`🪢 ${source} — ${name} → ${target} · ${effect}`];
  if (moved > 0) parts.push(`⛓ moved ${moved} to “${target}”`);
  parts.push(...warnings);
  return parts.filter(Boolean).join(" · ");
}

function relationMoveApiFailure(result, fallback) {
  const code = result && result.code ? String(result.code) : "";
  if (code === "desktop_only") return RELATION_MOVE_MOBILE_MESSAGE;
  if (["unsupported", "bad-shape", "bad-version"].includes(code)) {
    return RELATION_MOVE_UPDATE_BOB_MESSAGE;
  }
  return (result && result.message) || fallback;
}

function relationMoveAppliedPaths(report) {
  const body = report && typeof report === "object" ? report : {};
  const raw = Array.isArray(body.applied) ? body.applied
    : (Array.isArray(body.applied_paths) ? body.applied_paths : []);
  const strict = typeof relationDiskWantedPathsStrict === "function"
    ? relationDiskWantedPathsStrict(raw)
    : { ok: true, wanted: relationDiskWantedPaths(raw) };
  return strict && strict.ok === true ? strict.wanted : null;
}

function relationMoveWriteImageMap(report) {
  const map = new Map();
  const images = report && Array.isArray(report.write_images) ? report.write_images : [];
  for (const image of images) {
    const path = normalizeVaultRelativePath(String((image && image.path) || ""));
    if (!path) continue;
    map.set(path, image);
  }
  return map;
}

function relationMoveHashEquals(expected, actual) {
  const left = expected == null ? null : String(expected).toLowerCase();
  const right = actual == null ? null : String(actual).toLowerCase();
  return left === right;
}

function relationMoveJumpFollow(summary, jumpKey) {
  const wanted = typeof jumpKey === "string" ? jumpKey.trim() : "";
  if (!wanted) return null;
  const offers = summary && Array.isArray(summary.offers) ? summary.offers : [];
  const offer = offers.find((row) => row && String(row.key || "") === wanted) || null;
  if (!offer) return null;
  const row = offer.row && typeof offer.row === "object" ? offer.row : {};
  const path = normalizeVaultRelativePath(String(
    offer.note_path || offer.notePath || offer.path || row.note_path || row.path || "",
  ));
  if (!path) return null;
  const blockId = String(offer.block_id || offer.blockId || row.block_id || row.blockId || "");
  const description = String(offer.text || offer.title || row.text || "task").trim() || "task";
  const line = Number.isInteger(offer.line) ? offer.line
    : (Number.isInteger(row.line) ? row.line : null);
  return {
    path,
    ...(blockId ? { blockId } : {}),
    ...(Number.isInteger(line) ? { line } : {}),
    description,
    label: description,
    key: wanted,
  };
}

async function relationMoveBuildUndoRestores(app, snapshots, report) {
  const applied = relationMoveAppliedPaths(report);
  if (!applied) return { ok: false, restores: [] };
  const images = relationMoveWriteImageMap(report);
  const byPath = new Map(
    (Array.isArray(snapshots) ? snapshots : []).map((row) => [row.path, row]),
  );
  const restores = [];
  for (const path of applied) {
    const image = images.get(path);
    const before = byPath.get(path);
    if (!image || !before) return { ok: false, restores: [] };
    const beforeMissing = before.missing === true;
    if (!beforeMissing && (before.text == null || !before.sha256)) {
      return { ok: false, restores: [] };
    }
    if (!relationMoveHashEquals(image.before_sha256, beforeMissing ? null : before.sha256)) {
      return { ok: false, restores: [] };
    }
    const after = typeof readVaultDiskImage === "function"
      ? await readVaultDiskImage(app, path)
      : null;
    if (!after || after.ok !== true) return { ok: false, restores: [] };
    const afterHash = after.missing ? null : after.sha256;
    if (!relationMoveHashEquals(image.after_sha256, afterHash)) {
      return { ok: false, restores: [] };
    }
    const afterText = after.missing ? null : after.text;
    if (afterText === before.text) continue;
    let file = null;
    try {
      const vault = app && app.vault;
      file = vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
    } catch (_fileError) {
      file = null;
    }
    const created = beforeMissing;
    restores.push({
      path,
      file,
      before: created ? "" : String(before.text || ""),
      after: typeof afterText === "string" ? afterText : "",
      ...(created ? { created: true } : {}),
    });
  }
  return { ok: true, restores };
}

class BulletPropertyPickerRelationMoveCommitMixin {
  resetRelationMoveCommit() {
    this.relationMovePendingPicks = null;
    this.relationMovePendingJump = null;
  }

  relationMoveFillMissingRawLines(refs) {
    const list = Array.isArray(refs) ? refs : [];
    for (const ref of list) {
      if (typeof ref.rawLine === "string" && ref.rawLine) continue;
      try {
        const content = typeof this.relationCancelContentForRef === "function"
          ? this.relationCancelContentForRef(ref)
          : "";
        const lines = String(content || "").split(/\r?\n/);
        if (Number.isInteger(ref.line) && typeof lines[ref.line] === "string" && lines[ref.line]) {
          ref.rawLine = lines[ref.line];
          if (!ref.displayText || ref.displayText === ref.path) {
            try {
              ref.displayText = cleanTaskDisplayText(ref.rawLine) || ref.displayText;
            } catch (_displayError) {
              // Keep the path fallback.
            }
          }
        }
      } catch (_contentError) {
        // The caller refuses without prompting when rawLine is still missing.
      }
    }
    return list;
  }

  async previewRelationMove(sources, target, label, picks) {
    const api = typeof this.relationMoveLedgerApi === "function"
      ? this.relationMoveLedgerApi()
      : null;
    if (!api) {
      return { ok: false, error: RELATION_MOVE_UPDATE_LEDGER_MESSAGE };
    }
    let result;
    try {
      result = await api.preview(sources, target, label, picks);
    } catch (_error) {
      return { ok: false, error: RELATION_MOVE_PREVIEW_FAILED };
    }
    if (!result || result.ok !== true) {
      return {
        ok: false,
        error: relationMoveApiFailure(result, RELATION_MOVE_PREVIEW_FAILED),
        result,
      };
    }
    return { ok: true, report: result.report, result };
  }

  async applyRelationMove(sources, target, label, picks) {
    const api = typeof this.relationMoveLedgerApi === "function"
      ? this.relationMoveLedgerApi()
      : null;
    if (!api) {
      return { ok: false, error: RELATION_MOVE_UPDATE_LEDGER_MESSAGE };
    }
    let result;
    try {
      result = await api.apply(sources, target, label, picks);
    } catch (_error) {
      return { ok: false, error: RELATION_MOVE_APPLY_FAILED };
    }
    if (!result || result.ok !== true) {
      return {
        ok: false,
        error: relationMoveApiFailure(result, RELATION_MOVE_APPLY_FAILED),
        result,
      };
    }
    return { ok: true, report: result.report, result };
  }

  async hideRelationMoveOneOff(label) {
    if (!label || this.relationLabelOneOff !== true) return;
    try {
      const api = typeof this.relationLabelsApi === "function" ? this.relationLabelsApi() : null;
      const hidden = api && typeof api.hide === "function"
        ? await api.hide(label, { allowUnused: true })
        : { ok: false };
      if (!hidden || hidden.ok !== true) {
        const quoted = `'${String(label).replace(/'/gu, "'\\''")}'`;
        new Notice(`Relation saved, but it could not be hidden. Retry: bob relations hide ${quoted}`);
      }
    } catch (_error) {
      const quoted = `'${String(label).replace(/'/gu, "'\\''")}'`;
      new Notice(`Relation saved, but it could not be hidden. Retry: bob relations hide ${quoted}`);
    }
  }

  async settleRelationMoveWalk(notice, jump) {
    try {
      const walkOrigin = this.reviewOrigin || null;
      if (walkOrigin && typeof this.settleReviewOrigin === "function") {
        await this.settleReviewOrigin("complete", {
          notice,
          ...(jump ? { follow: jump } : {}),
        });
        return true;
      }
      if (jump && this.plugin && typeof this.plugin.landOnTask === "function") {
        const receipt = typeof formatSuccessorJumpReceipt === "function"
          ? formatSuccessorJumpReceipt(String(jump.label || jump.description || ""))
          : "";
        const text = [notice, receipt].filter(Boolean).join("\n");
        if (text) new Notice(text);
        try {
          await this.plugin.landOnTask(jump);
        } catch (_landError) {
          // The relate already landed; navigation is best-effort.
        }
        return true;
      }
    } catch (_walkError) {
      return false;
    }
    return false;
  }

  async commitRelationMoveLabel(item, label, withLabel, options = {}) {
    const resumed = Boolean(options && options.resumed === true);
    if (this.relationMoveBusy === true) return false;
    const targets = Array.isArray(this.relationLabelTargets) ? this.relationLabelTargets : [];
    const linkedFrom = typeof this.isLinkedFromSession === "function" && this.isLinkedFromSession();
    const stageSources = typeof this.relationStageSourceRefs === "function"
      ? this.relationStageSourceRefs()
      : [];
    const closePreview = item && (item.closePreview || item.cancelPreview)
      && relationCancelLabelKey((item && item.label) || "") === relationCancelLabelKey(label || "")
      ? (item.closePreview || item.cancelPreview)
      : (typeof this.relationCancelPreviewForLabel === "function"
        ? this.relationCancelPreviewForLabel(label)
        : null);
    const state = typeof this.relationMoveStateForLabel === "function"
      ? this.relationMoveStateForLabel(label, closePreview)
      : null;
    if (!state || state.configured !== true) return "legacy";
    if (state.refusal) {
      new Notice(state.refusal);
      return false;
    }
    const resolved = relationMoveResolveGesture({
      linkedFrom,
      sources: linkedFrom ? stageSources : (state.sources || stageSources),
      targets,
    });
    if (!resolved.ok) {
      new Notice(resolved.error || RELATION_MOVE_MULTI_TARGET_MESSAGE);
      return false;
    }
    const sources = Array.isArray(resolved.sources) ? resolved.sources : [];
    const target = resolved.target;
    let allClosed = false;
    try {
      allClosed = typeof relationMovingCloseAllClosed === "function"
        ? relationMovingCloseAllClosed(this)
        : false;
    } catch (_closedError) {
      allClosed = false;
    }
    if (typeof this.refreshRelationMoveDependencyIndex === "function") {
      this.refreshRelationMoveDependencyIndex({ invalidate: false });
    }
    const refreshed = typeof this.relationMoveStateForLabel === "function"
      ? this.relationMoveStateForLabel(label, closePreview)
      : state;
    const liveState = refreshed && refreshed.configured === true ? refreshed : state;
    if (liveState.refusal) {
      new Notice(liveState.refusal);
      return false;
    }
    const retained = this.relationMoveAuthoritativePreview;
    const retainedAuthoritative = Boolean(retained && retained.summary);
    const verifiedZero = Boolean(
      liveState.estimate && liveState.estimate.available === true && liveState.estimate.count === 0,
    );
    if (allClosed || (!retainedAuthoritative && verifiedZero)) return "legacy";

    const missingRefs = this.relationMoveFillMissingRawLines(
      relationMoveMissingIdRefs(sources, target),
    );
    if (missingRefs.some((ref) => !Number.isInteger(ref.line) || typeof ref.rawLine !== "string" || !ref.rawLine)) {
      new Notice(RELATION_MOVE_MISSING_ID_MESSAGE);
      return false;
    }
    if (missingRefs.length > 0) {
      if (resumed) {
        new Notice(RELATION_MOVE_MISSING_ID_MESSAGE);
        return false;
      }
      let rawQuery = "";
      try {
        rawQuery = typeof this.getRawQuery === "function" ? String(this.getRawQuery() || "") : "";
      } catch (_queryError) {
        rawQuery = "";
      }
      const queue = missingRefs.map((ref) => ({
        path: ref.path,
        line: ref.line,
        rawLine: ref.rawLine,
        displayText: ref.displayText || ref.path,
      }));
      this.pendingRelation = {
        add: [],
        remove: [],
        relabel: [],
        overrides: new Map(),
        queue,
        reservedIds: new Set(),
        reverseOwner: null,
        move: {
          label: String(label || ""),
          mode: this.relationLabelMode,
          targets: targets.slice(),
          query: rawQuery,
          total: queue.length,
        },
      };
      return this.promptNextRelationTargetId();
    }

    const txn = typeof this.beginRelationMoveTransaction === "function"
      ? this.beginRelationMoveTransaction()
      : { id: 1, generation: this.relationMoveGeneration || 0 };
    this.relationMoveBusy = true;
    this.relationMoveInFlight = "preview";
    const refreshProgress = () => {
      try {
        if (typeof this.refreshRelationConsequenceStrip === "function") {
          this.refreshRelationConsequenceStrip();
        }
      } catch (_stripError) {
        // Progress feedback must not interfere with the transaction.
      }
      try {
        if (typeof this.getRelationLabelFooterHints === "function") {
          this.footerHints = this.getRelationLabelFooterHints();
        }
        if (typeof this.renderFooter === "function") this.renderFooter();
      } catch (_footerError) {
        // Progress feedback must not interfere with the transaction.
      }
    };
    refreshProgress();
    const stale = () => typeof this.relationMoveTxnStillCurrent === "function"
      ? !this.relationMoveTxnStillCurrent(txn)
      : false;
    const review = (nextSummary) => {
      if (typeof this.armRelationMoveConfirmation === "function" && nextSummary) {
        this.armRelationMoveConfirmation(nextSummary, nextSummary.inputKey || liveState.inputKey);
      }
      try {
        if (typeof this.renderResults === "function") this.renderResults();
        if (typeof this.refreshRelationConsequenceStrip === "function") {
          this.refreshRelationConsequenceStrip();
        }
      } catch (_renderError) {
        // The next Return still confirms.
      }
    };
    try {
      const savedOpen = await snapshotVaultDiskPaths(this.app, [], { save: true });
      if (stale()) return false;
      if (!savedOpen || savedOpen.ok !== true) {
        new Notice((savedOpen && savedOpen.message) || RELATION_DISK_SAVE_FAILED_MESSAGE);
        return false;
      }
      const capabilityKey = `${liveState.capability.status}:${liveState.capability.code || ""}`;
      const summaryContext = {
        label,
        effect: liveState.effect,
        sources,
        target,
        direction: linkedFrom ? "from" : "to",
        inputKey: liveState.inputKey,
        capabilityKey,
      };
      let picks = this.relationMovePendingPicks != null ? this.relationMovePendingPicks : "none";
      let jump = this.relationMovePendingJump || null;
      const preview = await this.previewRelationMove(sources, target, label, picks);
      if (stale()) return false;
      if (!preview.ok) {
        new Notice(preview.error);
        return false;
      }
      const previous = this.relationMoveAuthoritativePreview;
      const previousNonce = this.relationMoveConfirmNonce;
      const previousKey = this.relationMoveArmedInputKey;
      let summary = typeof this.rememberRelationMovePreview === "function"
        ? this.rememberRelationMovePreview(preview.report, label, closePreview)
        : relationMovePreviewSummary(preview.report, summaryContext);
      if (!summary) {
        new Notice(preview.error || RELATION_MOVE_PREVIEW_FAILED);
        return false;
      }
      if (
        this.relationMovePendingPicks != null &&
        this.relationMovePendingPicks !== "none" &&
        typeof relationMovePicksMatchOffers === "function" &&
        !relationMovePicksMatchOffers(this.relationMovePendingPicks, summary.offers)
      ) {
        this.relationMovePendingPicks = null;
        this.relationMovePendingJump = null;
        picks = "none";
        jump = null;
        review(summary);
        return false;
      }
      const sameConsequence = Boolean(
        previous && previous.summary && previous.summary.nonce === summary.nonce &&
        previous.inputKey === summary.inputKey &&
        previousNonce === summary.nonce && previousKey === summary.inputKey,
      );
      const estimateCount = liveState.estimate && liveState.estimate.available === true
        ? liveState.estimate.count
        : null;
      const movedCount = Array.isArray(summary.moved) ? summary.moved.length : 0;
      const closingCount = sources.length;
      const hadAuthoritative = Boolean(previous && previous.summary);
      const firstPreviewNeedsConfirm = closingCount >= 2 ||
        (estimateCount !== null && movedCount !== estimateCount);
      const needsConfirm = !sameConsequence && (hadAuthoritative || firstPreviewNeedsConfirm);
      if (needsConfirm) {
        review(summary);
        return false;
      }
      if (sameConsequence && typeof this.armRelationMoveConfirmation === "function") {
        this.armRelationMoveConfirmation(summary, summary.inputKey);
      }

      if (
        liveState.effect === "complete" &&
        Array.isArray(summary.offers) &&
        summary.offers.length > 0 &&
        this.relationMovePendingPicks == null
      ) {
        let picked = null;
        try {
          const model = relationMoveOfferPickerModel(summary);
          const result = this.plugin && typeof this.plugin.pickSuccessorOffers === "function"
            ? await this.plugin.pickSuccessorOffers(model, { retarget: false })
            : null;
          if (stale()) return false;
          picked = result;
        } catch (_pickerError) {
          picked = null;
        }
        picks = "none";
        jump = null;
        if (picked && Array.isArray(picked.picks) && picked.picks.length > 0) {
          picks = picked.picks;
        }
        if (picked && picked.jump && typeof picked.jump.key === "string") {
          jump = relationMoveJumpFollow(summary, picked.jump.key);
        }
        this.relationMovePendingPicks = picks;
        this.relationMovePendingJump = jump;
        const pickedPreview = await this.previewRelationMove(sources, target, label, picks);
        if (stale()) return false;
        if (!pickedPreview.ok) {
          new Notice(pickedPreview.error);
          return false;
        }
        const pickedSummary = typeof this.rememberRelationMovePreview === "function"
          ? this.rememberRelationMovePreview(pickedPreview.report, label, closePreview)
          : relationMovePreviewSummary(pickedPreview.report, summaryContext);
        if (!pickedSummary) {
          new Notice(RELATION_MOVE_PREVIEW_FAILED);
          return false;
        }
        if (pickedSummary.nonce !== summary.nonce) {
          review(pickedSummary);
          return false;
        }
        summary = pickedSummary;
      }

      const RELATION_MOVE_DRIFT_BOUND = 3;
      let working = summary;
      let settled = false;
      for (let attempt = 0; attempt < RELATION_MOVE_DRIFT_BOUND; attempt += 1) {
        const plannedPaths = Array.isArray(working.plannedPaths) ? working.plannedPaths : [];
        const saveAgain = await snapshotVaultDiskPaths(this.app, plannedPaths, { save: true });
        if (stale()) return false;
        if (!saveAgain || saveAgain.ok !== true) {
          new Notice((saveAgain && saveAgain.message) || RELATION_DISK_SAVE_FAILED_MESSAGE);
          return false;
        }
        const nextPreview = await this.previewRelationMove(sources, target, label, picks);
        if (stale()) return false;
        if (!nextPreview.ok) {
          new Notice(nextPreview.error);
          return false;
        }
        const nextSummary = relationMovePreviewSummary(nextPreview.report, summaryContext);
        if (!nextSummary) {
          new Notice(RELATION_MOVE_PREVIEW_FAILED);
          return false;
        }
        if (nextSummary.nonce === working.nonce) {
          working = nextSummary;
          settled = true;
          break;
        }
        if (typeof this.rememberRelationMovePreview === "function") {
          this.rememberRelationMovePreview(nextPreview.report, label, closePreview);
        }
        working = nextSummary;
      }
      if (!settled) {
        review(working);
        return false;
      }
      const preimages = await snapshotVaultDiskPaths(
        this.app,
        Array.isArray(working.plannedPaths) ? working.plannedPaths : [],
      );
      if (stale()) return false;
      if (!preimages || preimages.ok !== true) {
        new Notice((preimages && preimages.message) || RELATION_DISK_SAVE_FAILED_MESSAGE);
        return false;
      }
      if (stale()) return false;
      this.relationMoveInFlight = "apply";
      refreshProgress();
      const applied = await this.applyRelationMove(sources, target, label, picks);
      if (!applied.ok) {
        new Notice(applied.error);
        return false;
      }
      const appliedSummary = relationMovePreviewSummary(applied.report, summaryContext);
      const closed = typeof relationMoveHasAppliedClose === "function"
        ? relationMoveHasAppliedClose(applied.report)
        : true;
      if (closed) {
        const landedJump = jump && jump.key
          ? (relationMoveJumpFollow(appliedSummary, jump.key) || jump)
          : jump;
        const undo = await relationMoveBuildUndoRestores(
          this.app,
          preimages.snapshots,
          applied.report,
        );
        const notice = formatRelationMoveSuccessNotice(appliedSummary, label);
        let shown = false;
        if (undo.ok === true && this.plugin && typeof this.plugin.showGuardedUndoNotice === "function") {
          try {
            this.plugin.showGuardedUndoNotice(notice, undo.restores, {
              actionLabel: RELATION_MOVE_UNDO_ACTION,
              successMessage: RELATION_MOVE_UNDO_SUCCESS,
              failureLabel: RELATION_MOVE_UNDO_FAILURE,
            });
            shown = true;
          } catch (_undoError) {
            shown = false;
          }
        }
        shown = await this.settleRelationMoveWalk(notice, landedJump) || shown;
        if (!shown) new Notice(notice);
      }
      await this.hideRelationMoveOneOff(label);
      try {
        if (typeof this.clearPendingBatch === "function") this.clearPendingBatch();
      } catch (_batchError) {
        // The picker closes with no pending batch either way.
      }
      this.pendingRelation = null;
      if (typeof this.clearRelationMoveConfirmation === "function") {
        this.clearRelationMoveConfirmation();
      }
      this.resetRelationMoveCommit();
      return true;
    } finally {
      if (this.relationMoveTxnId === txn.id) {
        this.relationMoveBusy = false;
        this.relationMoveInFlight = null;
        refreshProgress();
      }
    }
  }

  async resumeRelationMoveAfterIds(pending) {
    const move = pending && pending.move ? pending.move : null;
    const overrides = pending && pending.overrides instanceof Map
      ? pending.overrides
      : new Map();
    const label = move && move.label ? String(move.label) : "";
    const mode = move && move.mode ? move.mode : "add";
    const query = move && typeof move.query === "string" ? move.query : "";
    this.pendingRelation = null;
    try {
      const stage = this.vaultStage;
      const sources = stage && Array.isArray(stage.sources) ? stage.sources : [];
      const updatedSources = sources.map((source) => {
        const key = `${normalizeVaultRelativePath(source.path || "")}\x00${source.line}`;
        const extra = overrides.get(key);
        if (!extra) return source;
        return {
          ...source,
          blockId: extra.blockId || source.blockId,
          rawLine: typeof extra.rawLine === "string" ? extra.rawLine : source.rawLine,
        };
      });
      if (stage) this.vaultStage = { ...stage, sources: Object.freeze(updatedSources) };
    } catch (_sourcesError) {
      // The commit below re-reads the session and refuses on stale state.
    }
    let updatedTargets = [];
    try {
      const baseTargets = move && Array.isArray(move.targets) ? move.targets : [];
      updatedTargets = baseTargets.map((row) => {
        const key = `${normalizeVaultRelativePath(row.path || "")}\x00${row.line}`;
        const extra = overrides.get(key);
        if (!extra) return { ...row };
        return {
          ...row,
          blockId: extra.blockId || row.blockId,
          rawLine: typeof extra.rawLine === "string" ? extra.rawLine : row.rawLine,
        };
      });
    } catch (_targetsError) {
      updatedTargets = [];
    }
    try {
      this.showRelationLabelStage(updatedTargets, { mode });
    } catch (_stageError) {
      // The commit below still runs against the updated session.
    }
    try {
      const want = query || label;
      if (this.inputEl && typeof want === "string") this.inputEl.value = want;
      if (!this.inputEl) {
        try {
          this.getRawQuery = () => want;
        } catch (_queryError) {
          // The stored query still drives the commit label.
        }
      }
      if (typeof this.renderResults === "function") {
        try {
          this.renderResults();
        } catch (_renderError) {
          // Selection below is best effort.
        }
      }
      try {
        const items = Array.isArray(this.visibleItems)
          ? this.visibleItems
          : (Array.isArray(this.items) ? this.items : []);
        const wantKey = relationCancelLabelKey(label);
        const index = items.findIndex(
          (row) => row && typeof row.label === "string" && relationCancelLabelKey(row.label) === wantKey,
        );
        if (index >= 0) this.selectedIndex = index;
      } catch (_selectError) {
        // Keep the current selection.
      }
    } catch (_restoreError) {
      // The commit below carries the label explicitly.
    }
    return this.commitRelationMoveLabel(
      null,
      label,
      updatedTargets.map((row) => ({ ...row, label })),
      { resumed: true },
    );
  }
}
