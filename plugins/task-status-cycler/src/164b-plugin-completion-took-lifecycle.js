// Ctrl+Enter task rows and selected links share settlement across Vim and the
// editor command. The Took prompt runs inside the established close pipeline
// after the Mail guard; this coordinator settles Bob and navigation afterward.

function cyclerTookMetadataResolver(app) {
  const metadata = app && app.metadataCache;
  return {
    resolve(sourcePath, linkPath) {
      try {
        if (!linkPath) return sourcePath;
        const file = metadata && typeof metadata.getFirstLinkpathDest === "function"
          ? metadata.getFirstLinkpathDest(String(linkPath || ""), String(sourcePath || ""))
          : null;
        return file && typeof file.path === "string" ? file.path : null;
      } catch (_error) {
        return null;
      }
    },
  };
}

function cyclerTookTaskSettings(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const tasks = plugins && plugins["obsidian-tasks-plugin"];
    const source = tasks && tasks.settings && typeof tasks.settings === "object"
      ? tasks.settings
      : {};
    return {
      statusTypes: source.statusTypes || source.status_types || {},
    };
  } catch (_error) {
    return {};
  }
}

// What a successful Took answer did, for its notice and the walk's.
function cyclerTookResultNotice(result) {
  if (!result) return "";
  if (result.status === "recorded") return `Took ${result.window} recorded`;
  if (result.status === "joined") return `Done · joined ${cyclerTookCaptureJoinedName(result.joined)} · no new session`;
  if (result.status === "consumed") return "Took link consumed · no session recorded";
  return "";
}

class TaskStatusCyclerTookLifecycleMixin {
  startCtrlEnterTaskGestureFromCommand(editor, view, activeFile, taskStatus) {
    if (this.ctrlEnterGestureBusy || this.ctrlEnterGesturePendingKeyup) return true;
    if (this.claimReviewWalkCtrlEnter(editor)) return true;
    const walk = this.getReviewWalkApi();
    let reviewOrigin = null;
    if (walk) {
      try { reviewOrigin = walk.capture(editor); } catch (_error) { reviewOrigin = null; }
      if (reviewOrigin && reviewOrigin.busy) return true;
    }
    void this.runCtrlEnterTaskRowGesture({
      editor, activeFile, view, taskStatus, walk, reviewOrigin, walkCaptured: true,
    }).catch(() => false);
    return true;
  }

  async openCtrlEnterTookBeforeWrite(editor, activeFile, taskStatus, transclusionCandidate, options) {
    if (isRecurringTaskLine(taskStatus && taskStatus.lineText) || transclusionCandidate) return true;
    const input = this.ctrlEnterTookInput(editor, activeFile, taskStatus, options);
    const result = await this.openTookCaptureBeforeClose(input);
    if (result && result.status === "cancelled") return false;
    if (result && result.status === "accepted") options.tookChoice = result;
    return true;
  }

  async prepareCtrlEnterTookClose(editor, activeFile, taskStatus, candidate, options, closing) {
    if (!closing || !options || options.ctrlEnterGesture !== true) return true;
    return this.openCtrlEnterTookBeforeWrite(editor, activeFile, taskStatus, candidate, options);
  }

  addTookFinalizationContext(context, options, localIdentity, closing) {
    this.addTodayLinksContext(context, options, context.activePath);
    if (!closing || !options || options.ctrlEnterGesture !== true ||
      !options.tookChoice || options.tookChoice.status !== "accepted") return;
    context.successorNoticeTarget = "return";
    context.successorNoticeBox = options.successorNoticeBox || {};
    context.successorJumpTarget = "return";
    context.successorJumpBox = options.successorJumpBox || {};
    if (localIdentity && localIdentity.blockId) {
      context.tookDayPath = options.tookChoice.dayPath;
      context.tookRetirementIdentity = {
        path: localIdentity.path,
        blockId: localIdentity.blockId,
      };
    }
  }

  async takeBackCtrlEnterTookReceipt(identity, taskPath) {
    try {
      const run = () => this.takeBackTookCaptureOnReopen({
        identity,
        taskPath,
        vaultPath: cyclerVaultBasePath(this.app),
      });
      const result = await this.enqueueTaskReferenceMutation(run);
      if (result && result.status === "kept-recorded" && result.message) new Notice(result.message);
    } catch (_error) {
      // The task reopen is already committed; take-back stays best-effort.
    }
  }

  closedTaskRetirementIdentities(closed, context, originPath) {
    if (originPath && originPath !== context?.tookDayPath) return closed;
    const skip = context && context.tookRetirementIdentity;
    const path = skip && String(skip.path || "");
    const blockId = skip && String(skip.blockId || skip.block_id || "");
    return normalizeTaskReferenceIdentities(closed).filter((identity) =>
      !(path && blockId && identity.path === path && identity.blockId === blockId),
    );
  }

  registerCtrlEnterGestureGuard() {
    if (this.ctrlEnterGestureGuardRegistered) return true;
    const target = typeof window !== "undefined" ? window : null;
    if (!target || typeof target.addEventListener !== "function") return false;
    const suppress = (event) => {
      const key = String(event && event.key || "");
      if (event && event.type === "keydown") {
        if (key === "Enter" && event.ctrlKey) {
          this.ctrlEnterGestureHeld = new Set(["Control", "Enter"]);
          if (this.ctrlEnterGestureBusy || this.ctrlEnterGesturePendingKeyup) {
            this.ctrlEnterStopKeyEvent(event);
          }
        } else if (key === "Control" && this.ctrlEnterGestureHeld && this.ctrlEnterGestureHeld.has("Enter")) {
          if (this.ctrlEnterGestureBusy || this.ctrlEnterGesturePendingKeyup) {
            this.ctrlEnterStopKeyEvent(event);
          }
        }
        return;
      }
      if (event && event.type === "keyup" && this.ctrlEnterGestureHeld instanceof Set) {
        if ((key === "Enter" || key === "Control") &&
          (this.ctrlEnterGestureBusy || this.ctrlEnterGesturePendingKeyup)) {
          this.ctrlEnterStopKeyEvent(event);
        }
        this.ctrlEnterGestureHeld.delete(key);
        if (this.ctrlEnterGestureHeld.size === 0) {
          this.ctrlEnterGesturePendingKeyup = false;
          this.ctrlEnterGestureHeld = null;
        }
      }
    };
    const clearHeldChord = () => {
      this.ctrlEnterGestureHeld = null;
      this.ctrlEnterGesturePendingKeyup = false;
    };
    target.addEventListener("keydown", suppress, true);
    target.addEventListener("keyup", suppress, true);
    target.addEventListener("blur", clearHeldChord, true);
    this.ctrlEnterGestureGuardCleanup = () => {
      target.removeEventListener("keydown", suppress, true);
      target.removeEventListener("keyup", suppress, true);
      target.removeEventListener("blur", clearHeldChord, true);
    };
    if (typeof this.register === "function") this.register(this.ctrlEnterGestureGuardCleanup);
    this.ctrlEnterGestureGuardRegistered = true;
    return true;
  }

  ctrlEnterStopKeyEvent(event) {
    try {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    } catch (_error) {}
  }

  beginCtrlEnterTaskGesture() {
    this.registerCtrlEnterGestureGuard();
    if (this.ctrlEnterGestureBusy || this.ctrlEnterGesturePendingKeyup) return false;
    this.ctrlEnterGestureBusy = true;
    return true;
  }

  endCtrlEnterTaskGesture() {
    this.ctrlEnterGestureBusy = false;
    this.ctrlEnterGesturePendingKeyup = this.ctrlEnterGestureHeld instanceof Set && this.ctrlEnterGestureHeld.size > 0;
  }

  ctrlEnterTookInput(editor, activeFile, taskStatus, options = {}) {
    const path = String(activeFile && activeFile.path || "");
    const identity = closedTaskIdentity(path, taskStatus && taskStatus.lineText);
    if (!identity || !identity.blockId) return { identity: null };
    const lineText = String(taskStatus.lineText || "");
    return {
      identity: { path, block_id: identity.blockId },
      taskPath: path,
      originPath: path,
      editor,
      view: options.ctrlEnterView || null,
      settings: cyclerTookTaskSettings(this.app),
      resolver: cyclerTookMetadataResolver(this.app),
      isCurrent: () => {
        try {
          const file = this.app && this.app.workspace && this.app.workspace.getActiveFile
            ? this.app.workspace.getActiveFile()
            : activeFile;
          const live = this.getActiveTaskStatus(editor);
          return Boolean(
            file && file.path === path && live && live.line === taskStatus.line &&
            live.lineText === lineText && live.symbol === taskStatus.symbol &&
            lineContainsStandaloneBlockId(live.lineText, identity.blockId)
          );
        } catch (_error) {
          return false;
        }
      },
    };
  }

  async runCtrlEnterTaskRowGesture(input = {}) {
    if (!this.beginCtrlEnterTaskGesture()) return false;
    const editor = input.editor;
    const activeFile = input.activeFile;
    const view = input.view;
    const taskStatus = input.taskStatus;
    const reviewOrigin = input.reviewOrigin || null;
    const closing = isCtrlEnterRootClosingStatus(taskStatus);
    const successorNoticeBox = {};
    const successorJumpBox = {};
    const options = {
      ctrlEnterGesture: true,
      closeAfterBatch: {},
      ctrlEnterView: view,
      todayLinksPath: this.todayLinksGesturePath(),
      openingKeys: ["Control", "Enter"],
      blockedRoot: true,
      successorNoticeBox,
      successorJumpBox,
      ...(reviewOrigin ? {
        successorNoticeTarget: "return",
        successorJumpTarget: "return",
      } : {}),
    };
    let wrote = false;
    try {
      try {
        wrote = await this.toggleActiveCheckboxOpenDoneAndPropagate(
          editor,
          activeFile,
          taskStatus,
          options,
        ) === true;
      } catch (_error) {
        wrote = false;
      }
      await this.finishCtrlEnterTaskGesture(input, options, wrote && closing);
      return wrote;
    } finally {
      this.endCtrlEnterTaskGesture();
    }
  }

  async finishCtrlEnterTaskGesture(input, options, completed) {
    const { editor, activeFile, walk, reviewOrigin } = input;
    const { successorNoticeBox, successorJumpBox } = options;
    let tookResult = null;
    if (completed && options.tookChoice?.status === "accepted") {
      const settle = () => this.settleTookCaptureAfterClose(options.tookChoice);
      try {
        tookResult = await this.enqueueTaskReferenceMutation(settle);
      } catch (_error) {
        tookResult = {
          status: "failed",
          error: { message: "The task closed, but Bob could not finish the Took write." },
          ...(options.tookChoice.manual ? { manual: options.tookChoice.manual } : {}),
        };
      }
      this.presentTookCaptureResult(tookResult, Boolean(reviewOrigin));
    }

    if (reviewOrigin && walk) {
      const noticeParts = [];
      if (successorNoticeBox.text) noticeParts.push(String(successorNoticeBox.text));
      const tookNotice = cyclerTookResultNotice(tookResult);
      if (tookNotice) noticeParts.push(tookNotice);
      const outcome = completed
        ? {
          kind: "complete",
          ...(noticeParts.length ? { notice: noticeParts.join("\n") } : {}),
          ...(successorJumpBox.jump ? { follow: successorJumpBox.jump } : {}),
          ...(Array.isArray(successorNoticeBox.excludeRefs) && successorNoticeBox.excludeRefs.length
            ? { excludeRefs: successorNoticeBox.excludeRefs }
            : {}),
        }
        : null;
      try { await walk.continue(reviewOrigin, outcome); } catch (_error) {}
    } else if (options.linkOrder) {
      await landTaskLinkCloseJump(this, options.linkOrder, { editor, activePath: activeFile?.path });
    } else if (completed && options.tookChoice?.status === "accepted") {
      if (successorNoticeBox.text) {
        try { new Notice(String(successorNoticeBox.text)); } catch (_error) {}
      }
      if (successorJumpBox.jump) {
        try {
          await this.landSuccessorJump({ jump: successorJumpBox.jump }, { editor, activePath: activeFile && activeFile.path });
        } catch (_error) {}
      }
    }

    // Release the walk gesture lock immediately. The reference queue keeps
    // a following reopen behind the pending write and its receipt.
    const finish = options.closeAfterBatch?.run?.();
    if (!reviewOrigin) await finish;
    const gapOffer = tookResult && tookResult.gap_note && tookResult.gap_note.offer;
    if (gapOffer) await this.openCtrlEnterGapNoteOffer(gapOffer);
  }

  presentTookCaptureResult(result, quietSuccess = false) {
    if (!result || result.status === "bypass") return;
    if (result.status === "failed") {
      const message = result.error && result.error.message || "Bob could not record the selected Took window.";
      let notice = null;
      try { notice = new Notice(message, 0); } catch (_error) {}
      if (typeof result.manual !== "string" || !result.manual || !notice || !notice.noticeEl) return;
      try {
        const button = notice.noticeEl.createEl("button", { text: "Copy manual", cls: "bob-copy-chip" });
        button.type = "button";
        button.addEventListener("click", async () => {
          try {
            const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
            const chips = plugins && plugins["bob-chips"] && plugins["bob-chips"].api && plugins["bob-chips"].api.copyChips;
            if (chips && Number(chips.version) >= 1 && typeof chips.copy === "function") await chips.copy(result.manual);
            else if (typeof navigator !== "undefined" && navigator.clipboard) await navigator.clipboard.writeText(result.manual);
          } catch (_error) {}
        });
      } catch (_error) {}
      return;
    }
    if (quietSuccess) return;
    const notice = cyclerTookResultNotice(result);
    if (notice) {
      try { new Notice(notice); } catch (_error) {}
    }
  }

  async openCtrlEnterGapNoteOffer(offer) {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const holder = plugins && plugins["bob-ledger-tools"];
      const api = holder && holder.api && holder.api.gapNotes;
      if (!api || typeof api.open !== "function") return false;
      await api.open({ offer });
      return true;
    } catch (_error) {
      return false;
    }
  }
}
