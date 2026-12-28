// Task Link Ctrl+Enter lives here so 160 stays under the 1000-line cap.
class TaskStatusCyclerCompletionLinksMixin {
  handleCtrlEnterTaskLinkCommand(checking, editor, view) {
    const path = (view.file || this.app.workspace?.getActiveFile?.())?.path;
    if (!this.getActiveLineTaskBlockLinkTarget(editor, path)) return false;
    if (!checking) this.dispatchCtrlEnterAfterReq(view);
    return true;
  }

  async handleActiveTaskBlockLinkOpenDone(editor, activeFile, options = {}) {
    // A repeated press must never signal "unresolved" to the Pomodoro caller.
    if (!this.beginCtrlEnterTaskGesture()) return { resolved: true, changed: false };
    const gesture = {
      ...options,
      todayLinksPath: this.todayLinksGesturePath(),
      closeAfterBatch: {},
      successorNoticeBox: options.successorNoticeBox || {},
      successorJumpBox: options.successorJumpBox || {},
      ...(options.reviewOrigin ? {
        successorNoticeTarget: "return",
        successorJumpTarget: "return",
      } : {}),
    };
    try {
      let result;
      try {
        result = await this.toggleSelectedTaskLink(editor, activeFile, gesture);
      } catch (_error) {
        // A failed write or prompt cannot delegate to the owning Pomodoro.
        result = { resolved: true, changed: false };
      }
      await this.finishCtrlEnterTaskGesture(
        { editor, activeFile, walk: options.walk, reviewOrigin: options.reviewOrigin },
        gesture, gesture.rootClosed === true,
      );
      return result;
    } finally {
      this.endCtrlEnterTaskGesture();
    }
  }

  async prepareSelectedTaskLinkTook(candidate, target, context, targetContext, options) {
    if (isRecurringTaskLine(target.taskStatus.lineText) ||
      this.cyclerBankTransclusionIsBank(target) ||
      this.cyclerReqTargetIsReq(target.sourceText, target.line)) return true;
    const path = target.file.path;
    const { editor, activePath } = context;
    const result = await this.openTookCaptureBeforeClose({
      identity: { path, block_id: target.blockId },
      taskPath: path,
      originPath: activePath,
      editor,
      view: options.view,
      selectedLink: candidate,
      settings: cyclerTookTaskSettings(this.app),
      resolver: cyclerTookMetadataResolver(this.app),
      isCurrent: async () => {
        const file = this.resolveTranscludedTargetFile(candidate, activePath);
        if (!file || file.path !== path) return false;
        const views = cyclerTookCaptureViews(this.app, { taskPath: path, view: options.view });
        if (!views.ok) return false;
        const live = views.byPath.get(cyclerTookCaptureNormalizePath(path));
        if (targetContext !== context && !live?.some(({ editor }) => editor === targetContext.editor)) return false;
        if (targetContext === context && path !== activePath && live?.length) return false;
        const text = await this.readTranscludedTargetSourceText(file, targetContext);
        return text === target.sourceText;
      },
    });
    if (result?.status === "cancelled") return false;
    if (result?.status === "accepted") options.tookChoice = result;
    return true;
  }

  async toggleSelectedTaskLink(editor, activeFile, options) {
    const activePath = activeFile && activeFile.path;
    const candidate = this.getActiveLineTaskBlockLinkTarget(editor, activePath);
    if (!candidate) {
      return { resolved: false, changed: false };
    }

    // A link on a managed dependency line closes or reopens its target
    // root-only: the Blocked-dependent recovery in finalizeClosedTasks still
    // runs, but nothing is ever struck, restored, or embedded on the line and
    // no transcluded tree is closed. On a BLOCKS line this is the dependent
    // under the cursor (Rule 8).
    const onDependencyLine = isTaskLinkGestureLine(candidate.activeLineText);

    const originDay = getDailyNoteDateFromPath(activePath);
    const context = {
      editor,
      activePath,
      originPath: activePath,
      ctrlEnterLink: !originDay || originDay === readTookTodaySnapshot(this.tookCaptureApi())?.day,
    };
    this.addTodayLinksContext(context, options);
    // The today-links pass keeps this row current when it moves lines above it.
    const selection = { editor, candidate };
    context.todayLinksSelection = selection;
    // Resolve from the agreed live target when open in another pane.
    // Saving an old buffer after a vault-only close could undo the close.
    let targetContext = context;
    if (context.ctrlEnterLink && this.tookCaptureApi() && candidate.pathPart) {
      const target = this.resolveTranscludedTargetFile(candidate, activePath);
      if (target && target.path !== activePath) {
        const views = cyclerTookCaptureViews(this.app, { taskPath: target.path });
        const entries = views.ok && views.byPath.get(cyclerTookCaptureNormalizePath(target.path));
        if (entries?.length) {
          targetContext = { ...context, activePath: target.path, editor: entries[0].editor };
        }
      }
    }
    // Resolve once. Plain links to Blocked or non-task blocks retain
    // the existing Pomodoro fallback. Cancelled tasks consume the key.
    const resolvedTarget = await this.resolveTranscludedBlockTarget(
      candidate, targetContext,
      { taskStatusPredicate: (status) => isOpenDoneTaskStatus(status) || isCancelledTaskStatus(status) },
    );
    if (!resolvedTarget?.file) return { resolved: false, changed: false };
    if (isCancelledTaskStatus(resolvedTarget.taskStatus)) {
      new Notice("Task is cancelled; reopen it with ⌥] first");
      return { resolved: true, changed: false };
    }

    // A live plain link under a closed Pomodoro whose target is already Done
    // is retired in place as `🍅 ~~[[X]]~~`. No task write, post-close pass,
    // or successor offers. A second press hits the struck form and reopens.
    if (
      !onDependencyLine &&
      staleDoneLinkShouldRetire(
        candidate,
        resolvedTarget,
        this.getEditorLineTexts(editor),
      )
    ) {
      const wrote = await this.strikeActiveSelectedTaskBlockLink(
        editor,
        activePath,
        candidate,
        { keepPomodoroMarker: true },
      );
      return { resolved: true, changed: !!wrote };
    }

    // Reopen always wins after resolution and is deliberately root-only, even
    // for an embedded child beneath a Pomodoro.
    if (isTranscludedReopenableStatus(resolvedTarget.taskStatus)) {
      const reopenResult = await this.reopenResolvedTranscludedTaskTarget(
        resolvedTarget,
        targetContext,
      );
      if (reopenResult.changed && !onDependencyLine) {
        try {
          await this.unstrikeActiveSelectedTaskBlockLink(
            editor,
            activePath,
            selection.candidate,
          );
        } catch (error) {
          // Best effort: the reopen already landed; a missed unstrike is cosmetic.
        }
      }
      if (reopenResult.changed) {
        // `cycler_polish`: the struck-link reopen takes back this pass's
        // untouched successor links the same day.
        try {
          await this.consumeSuccessorReopenReceipt(
            [{
              path: resolvedTarget.file.path,
              blockId: resolvedTarget.blockId,
            }],
            context,
          );
        } catch (error) {
          // Best effort: the reopen already landed.
        }
      }
      return { resolved: true, changed: reopenResult.changed };
    }

    const pomodoroTransclusion = candidate.embedded && !onDependencyLine
      ? this.getActivePomodoroTranscludedTaskLineTarget(editor, activePath)
      : null;
    const mail = pomodoroTransclusion
      ? await this.confirmCyclerMailCloseForResolvedTree(resolvedTarget, targetContext)
      : await this.confirmCyclerMailCloseForResolvedClose(resolvedTarget, targetContext, "x");
    const question = mail && mail.confirmed === true && await this.askQuestionClose(
      mail.closes, { context: targetContext, openingKeys: TODO_GUARD_TOGGLE_KEYS },
    );
    if (!question ||
      !(await this.prepareSelectedTaskLinkTook(candidate, resolvedTarget, context, targetContext, options)) ||
      !(await this.fileQuestionForTarget(question, resolvedTarget, targetContext))) {
      return { resolved: true, changed: false };
    }

    const identity = this.reqCloseIdentityForResolvedTarget(resolvedTarget);
    let result;
    if (pomodoroTransclusion) {
      result = await this.completeResolvedTranscludedTaskTargetTree(
        resolvedTarget, targetContext, new Set(),
      );
    } else {
      const reqCloseOwners = this.captureReqCloseOwnersForResolvedTarget(resolvedTarget, targetContext);
      const wrote = await this.replaceResolvedTranscludedTaskLine(
        resolvedTarget, targetContext, options.tookChoice ? "x" : null,
      );
      if (!wrote) return { resolved: true, changed: false };
      result = { changed: true, closed: [identity], reqCloseOwners };
    }

    // Children can succeed even when the explicit root refused its write.
    // They still get ordinary recovery and retirement, never a Took record.
    options.rootClosed = result.closed.some((item) =>
      item && item.path === resolvedTarget.file.path && item.blockId === resolvedTarget.blockId,
    );
    const choice = options.rootClosed && options.tookChoice;
    this.addTodayLinksContext(context, options, resolvedTarget.file.path);
    // The today-links pass owns a planned link, even when it refuses to write.
    const planned = activePath === context.todayLinksPath &&
      !(choice && choice.dayPath === activePath) &&
      todayTaskLinkIsPlanned(
        editor.getValue(), this.findActiveSelectedTaskBlockLinkLine(editor, candidate).targetLine,
      );
    const order = await finalizeTaskLinkCloseForJump(this, result.closed, {
      ...context,
      closeAfterBatch: options.closeAfterBatch,
      reqCloseOwners: result.reqCloseOwners || [],
      ...(choice ? { tookDayPath: choice.dayPath, tookRetirementIdentity: identity } : {}),
    }, options);
    options.linkOrder = order;
    if (order.finalized?.successorNotice) options.successorNoticeBox.text = order.finalized.successorNotice;
    if (order.finalized?.successors?.resolved) options.successorNoticeBox.excludeRefs = order.finalized.successors.resolved;

    const handedBullet = choice && choice.dayPath === activePath && choice.bulletLine === candidate.activeLine;
    if (options.rootClosed && !planned && !handedBullet && !onDependencyLine && !candidate.snoozedRow) {
      try {
        await this.strikeActiveSelectedTaskBlockLink(editor, activePath, selection.candidate);
      } catch (_error) {
        // Best effort: the close already landed; a missed strike is cosmetic.
      }
    }
    return taskLinkCloseJumpResult(order, result.changed);
  }
}
