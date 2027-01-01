// Mint-confirm picker stage (phases bob-cli-vu.2 / vu.3).
// Interactive Depends-On, Blocks, and relation commits ask before appending
// a ^block-id to an existing task. The New block ID stage is pre-filled with
// the SB mint; ↵ accepts; Esc/q/Ctrl+[ / modal close cancel the whole
// gesture with nothing written. batch_accept = each: one prompt per task.
function mintConfirmSubtitle(request, position, total, ownerPath) {
  const glyph =
    request && request.reason === "relation"
      ? "\ud83e\udea2 LINKED FROM"
      : "\ud83e\uddf1 BLOCKS";
  const line = Number.isInteger(request && request.line)
    ? request.line + 1
    : 1;
  const path = normalizeVaultRelativePath(
    (request && (request.path || request.note)) || "",
  );
  const owner = normalizeVaultRelativePath(ownerPath || "");
  const sameNote = Boolean(path && owner && path === owner);
  const noteName = ideaNoteLabel(path) ||
    (typeof getVaultPathBasenameWithoutExtension === "function"
      ? getVaultPathBasenameWithoutExtension(path)
      : path.replace(/\.md$/i, "").split("/").pop());
  const loc =
    sameNote || !path
      ? `line ${line}`
      : `${noteName || path} \u00b7 line ${line}`;
  const prefix =
    Number(total) > 1
      ? `ID ${Math.max(1, Math.floor(Number(position) || 1))} of ${Math.floor(Number(total))} \u00b7 `
      : "";
  return `${prefix}Name this task for its ${glyph} link \u00b7 ${loc}`;
}

function mintConfirmDisplayText(rawLine) {
  if (typeof blocksDependentDescription === "function") {
    return blocksDependentDescription(rawLine) || String(rawLine || "");
  }
  return String(rawLine || "");
}

function resolvePickerMintConfirmFn(plugin, options) {
  if (options && typeof options.confirmMintedIds === "function") {
    return options.confirmMintedIds;
  }
  const picker = plugin && plugin.activeBulletPropertyPicker;
  if (picker && typeof picker.confirmMintedIds === "function") {
    return picker.confirmMintedIds;
  }
  return undefined;
}

function isMintConfirmCancelled(outcome) {
  return Boolean(
    outcome && outcome.ok === false && outcome.reason === "block-id-cancelled",
  );
}

async function mintConfirmCountedPlan(plan, confirmMintedIds, replan, revalidate) {
  const requests =
    plan && Array.isArray(plan.mintedDependents) ? plan.mintedDependents : [];
  if (!requests.length) return { ok: true, plan };
  if (typeof confirmMintedIds !== "function") return { ok: true, plan };
  const decided = await runMintConfirmCallback(requests, confirmMintedIds);
  if (decided.status === "cancelled") {
    return { ok: false, result: mintConfirmCancelledResult() };
  }
  if (decided.status !== "confirmed") {
    return { ok: false, result: mintConfirmStaleResult() };
  }
  if (typeof revalidate !== "function") return { ok: false, result: mintConfirmStaleResult() };
  let fresh = null;
  try { fresh = await revalidate(requests, decided.overrides); } catch (_error) { fresh = null; }
  if (!fresh || fresh.ok !== true || !validateMintConfirmOverridesAgainstFiles(requests, decided.overrides, fresh.files)) {
    return { ok: false, result: mintConfirmStaleResult() };
  }
  let next;
  try {
    const freshPlan = replan(new Map());
    if (!freshPlan || freshPlan.valid !== true) return { ok: false, result: mintConfirmStaleResult() };
    const freshRequests = Array.isArray(freshPlan.mintedDependents)
      ? freshPlan.mintedDependents
      : freshPlan.mintedDependent ? [freshPlan.mintedDependent] : [];
    if (freshRequests.length !== requests.length || freshRequests.some((entry, index) => entry.key !== requests[index].key || entry.rawLine !== requests[index].rawLine)) {
      return { ok: false, result: mintConfirmStaleResult() };
    }
    next = replan(decided.overrides);
  } catch (_error) {
    return { ok: false, result: mintConfirmStaleResult() };
  }
  if (!next || next.valid !== true) {
    return { ok: false, result: mintConfirmStaleResult() };
  }
  if (Array.isArray(next.mintedDependents) && next.mintedDependents.length > 0) {
    return { ok: false, result: mintConfirmStaleResult() };
  }
  return { ok: true, plan: next };
}

async function confirmCountedLocalTaskMint(plugin, plan, options, replan, revalidate) {
  const confirmFn = resolvePickerMintConfirmFn(plugin, options);
  const result = await mintConfirmCountedPlan(plan, confirmFn, replan, revalidate);
  if (result.ok) return result;
  if (isMintConfirmCancelled(result.result)) {
    return { ok: false, cancelled: true, plan };
  }
  return {
    ok: false,
    cancelled: false,
    notice: (result.result && result.result.notice) || "changed — reopen",
    plan,
  };
}

async function confirmLocalLinkMint(plugin, plan, options, ctx) {
  const confirmFn = resolvePickerMintConfirmFn(plugin, options);
  if (!plan || !plan.mintedDependent || typeof confirmFn !== "function") {
    return { ok: true, plan };
  }
  const mc = await mintConfirmDependencyPlans({
    plan,
    confirmMintedIds: confirmFn,
    ctx,
  });
  if (mc.ok) return { ok: true, plan: mc.plan };
  if (isMintConfirmCancelled(mc.result)) {
    return { ok: false, cancelled: true };
  }
  return {
    ok: false,
    cancelled: false,
    notice:
      (mc.result && mc.result.notice) ||
      dependencyPlanFailureNotice(
        (mc.result && mc.result.reason) || "update",
        "add",
      ),
  };
}

class BulletPropertyPickerMintConfirmMixin extends FilteredPickerModal {
  promptMintedBlockIds(requests) {
    const list = (Array.isArray(requests) ? requests : []).filter(
      (entry) => entry && entry.key && entry.suggestedId,
    );
    if (list.length === 0) {
      return Promise.resolve(new Map());
    }
    this.cancelMintConfirm();
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        this.pendingMintConfirm = null;
        resolve(value);
      };
      const reservedIds = this.collectMintConfirmSharedReservations();
      this.pendingMintConfirm = {
        requests: list,
        index: 0,
        overrides: new Map(),
        reservedIds,
        finish,
      };
      this.showMintConfirmCurrent();
    });
  }

  collectMintConfirmSharedReservations() {
    const reserved = new Set();
    const addAll = (value) => {
      if (!(value instanceof Set)) return;
      for (const id of value) {
        const normalized = normalizeBulletPropertyValue(id);
        if (normalized) reserved.add(normalized);
      }
    };
    addAll(this.pendingBatch && this.pendingBatch.reservedIds);
    addAll(this.pendingVaultSingle && this.pendingVaultSingle.reservedIds);
    addAll(this.pendingVaultCounted && this.pendingVaultCounted.reservedIds);
    addAll(this.pendingBlocks && this.pendingBlocks.reservedIds);
    addAll(this.pendingRelation && this.pendingRelation.reservedIds);
    addAll(this.pendingTieChange && this.pendingTieChange.reservedIds);
    addAll(this.pendingCountedDependency && this.pendingCountedDependency.reservedIds);
    return reserved;
  }

  showMintConfirmCurrent() {
    const pending = this.pendingMintConfirm;
    if (!pending || !Array.isArray(pending.requests)) {
      return false;
    }
    const request = pending.requests[pending.index];
    if (!request) {
      return false;
    }
    const used = new Set([
      ...(pending.reservedIds || []),
      ...ideaNoteReservedIds(request.path),
    ]);
    const content = this.mintConfirmNoteContent(request);
    if (typeof content === "string") {
      for (const match of String(content).matchAll(
        /\^([A-Za-z0-9-]+)(?=\s|$)/g,
      )) {
        used.add(match[1]);
      }
    }
    let suggestedId = normalizeBulletPropertyValue(request.suggestedId || "");
    const collision =
      !suggestedId ||
      used.has(suggestedId) ||
      (typeof content === "string" &&
        typeof validateBlockIdCandidate === "function" &&
        !validateBlockIdCandidate(suggestedId, content, {
          reservedIds: pending.reservedIds,
          path: request.path,
        }).valid);
    if (collision && typeof mintDependentBlockId === "function") {
      suggestedId = mintDependentBlockId(request.rawLine, used);
    }
    const task = {
      path: request.path,
      line: request.line,
      rawLine: request.rawLine,
      displayText: mintConfirmDisplayText(request.rawLine),
      existingIdField: null,
    };
    this.showBlockIdStage(task, {
      mode: "mint-confirm",
      suggestedId,
      position: pending.index + 1,
      total: pending.requests.length,
      reason: request.reason,
      note: request.note || request.path,
    });
    return false;
  }

  mintConfirmNoteContent(request) {
    const path = normalizeVaultRelativePath((request && request.path) || "");
    const owner = normalizeVaultRelativePath(this.filePath || "");
    if (path && owner && path === owner && typeof this.getEditorContent === "function") {
      return this.getEditorContent();
    }
    if (
      path &&
      this.vaultStage &&
      this.vaultStage.files instanceof Map &&
      this.vaultStage.files.has(path)
    ) {
      return String(this.vaultStage.files.get(path) || "");
    }
    if (typeof this.getOpenTargetNoteContent === "function") {
      const openContent = this.getOpenTargetNoteContent(path);
      if (typeof openContent === "string") return openContent;
    }
    return typeof this.getEditorContent === "function"
      ? this.getEditorContent()
      : "";
  }

  confirmMintConfirmBlockId(item) {
    const pending = this.pendingMintConfirm;
    if (!pending || !item || !item.valid) {
      return false;
    }
    const request = pending.requests[pending.index];
    if (!request) {
      return false;
    }
    const id = normalizeBulletPropertyValue(item.id);
    if (!id) {
      return false;
    }
    pending.overrides.set(request.key, id);
    pending.reservedIds.add(id);
    pending.index += 1;
    if (pending.index >= pending.requests.length) {
      const overrides = pending.overrides;
      pending.finish(overrides);
      return false;
    }
    this.showMintConfirmCurrent();
    return false;
  }

  cancelMintConfirm() {
    const pending = this.pendingMintConfirm;
    if (!pending || typeof pending.finish !== "function") {
      this.pendingMintConfirm = null;
      return;
    }
    pending.finish(null);
  }
}
