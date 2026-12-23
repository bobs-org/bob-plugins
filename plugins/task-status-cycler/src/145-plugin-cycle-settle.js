// Cycle writes and delayed settle bridge (bob-cli-q4.9.1.4).
// Status changes stay on the current line during the cycle burst. One pending
// note settle follows the completed gesture, including counted ranges.
class TaskStatusCyclerCycleSettleMixin {
  writeCycledLocalTask(editor, view, taskStatus, nextSymbol) {
    if (this.cyclerMaybeCommitRecurringCycle(editor, view, taskStatus, nextSymbol)) {
      return true;
    }
    const cycleFile = view && view.file ||
      (this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null);
    const cyclePath = cycleFile && cycleFile.path;
    const activePath = cyclePath || "";
    if (activePath && taskStatus && typeof this.cyclerHandlePrjCycle === "function") {
      try {
        if (this.cyclerHandlePrjCycle(editor, view, activePath, taskStatus, nextSymbol) === true) {
          return true;
        }
      } catch (_error) {
        // Fall through to the local write on helper failure.
      }
    }
    if (this.deferCycleReopen(editor, activePath, taskStatus, nextSymbol)) return true;
    if (this.deferQuestionCycle(editor, activePath, taskStatus, nextSymbol)) return true;
    return this.applyCycledLocalTask(editor, activePath, taskStatus, nextSymbol);
  }

  applyCycledLocalTask(editor, cyclePath, taskStatus, nextSymbol) {
    let rescueSource = null;
    let rescueBlockId = null;
    try {
      if (taskStatus && taskStatus.symbol === "-" &&
        (nextSymbol === " " || nextSymbol === "/" || nextSymbol === "*") &&
        editor && typeof editor.getValue === "function" &&
        typeof getTrailingBlockId === "function") {
        rescueSource = String(editor.getValue() || "");
        rescueBlockId = getTrailingBlockId(taskStatus.lineText || "");
      }
    } catch (_error) {
      rescueSource = null;
    }
    const cycleIdentity = cyclePath
      ? closedTaskIdentity(cyclePath, taskStatus.lineText)
      : null;
    const reqCloseOwners = nextSymbol === "x" && cyclePath && editor &&
        typeof editor.getValue === "function"
      ? this.captureReqCloseOwnersAtEditorLine(editor, cyclePath, taskStatus.line, taskStatus.lineText)
      : [];
    const wrote = this.setActiveCheckboxStatus(editor, taskStatus, nextSymbol, {
      settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred,
    });
    if (wrote && taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL && nextSymbol !== "-") {
      this.applyBlockedStatusRetirementInEditor(editor, taskStatus.line, this.getTaskLogStamp());
      void this.recoverProjectResidentsAfterPrjUnblock(editor, cyclePath);
    }
    // A cycle into Done joins the existing recover-and-link pass; a cycle into
    // Cancelled recovers only. Neither transition settles through the
    // immediate-close policy.
    if (wrote && (nextSymbol === "x" || nextSymbol === "-")) {
      if (cyclePath) {
        const identity = cycleIdentity;
        if (identity || (nextSymbol === "x" && reqCloseOwners.length > 0)) {
          const cycleContext = { activePath: cyclePath };
          if (nextSymbol === "x") cycleContext.reqCloseOwners = reqCloseOwners;
          if (editor && typeof editor.getValue === "function") {
            cycleContext.editor = editor;
          }
          void this.finalizeCycledClosedTasks(
            identity ? [{ identity, symbol: nextSymbol }] : [],
            cycleContext,
          );
        }
      }
    }
    if (wrote && cyclePath) {
      const identity = this.taskSettleIdentityAtEditorLine(
        editor,
        taskStatus.line,
      );
      this.scheduleTaskCycleSettle(editor, cyclePath, identity);
    }
    if (wrote && rescueSource != null && typeof this.cyclerMaybeRescueAfterLocalWrite === "function") {
      try {
        this.cyclerMaybeRescueAfterLocalWrite(rescueSource, taskStatus.line, rescueBlockId);
      } catch (_error) {
        // Rescue settle is best-effort; the local reopen stands.
      }
    }
    return wrote;
  }

  getCountedTaskCycleKeydownDirection(event) {
    return getOptionBracketTaskCycleDirection(event);
  }
}
