// Recurring Done and reopen reversal through ledger-tools commitClose
// (bob-cli-105.8). Active-editor managed closes never fall through to the
// Tasks command or a local `[x]` rewrite.
const CYCLER_RECURRING_UNAVAILABLE =
  "Repeating tasks need Bob Ledger Tools to close — edit the [repeat::] field";
const CYCLER_RECURRING_OPEN_SYMBOLS = new Set([" ", "*", "/", "?"]);

class TaskStatusCyclerTaskRecurCloseMixin {
  resolveTaskRecurApi() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const holder = plugins && plugins["bob-ledger-tools"];
      const api = holder && holder.api && holder.api.taskRecur;
      if (!api || api.version !== 1) return null;
      if (typeof api.commitClose !== "function") return null;
      return api;
    } catch (_error) {
      return null;
    }
  }

  cyclerRecurringCommitClock() {
    const clock = typeof this.getWitnessClock === "function" ? this.getWitnessClock() : null;
    return clock && clock.minute ? String(clock.minute) : null;
  }

  cyclerShowRecurringNotice(message, options = {}) {
    const text = String(message || "").trim();
    if (!text) return;
    if (options && options.successorNoticeBox && typeof options.successorNoticeBox === "object") {
      const prior = options.successorNoticeBox.text ? String(options.successorNoticeBox.text) : "";
      options.successorNoticeBox.text = prior ? `${text} · ${prior}` : text;
      return;
    }
    if (options && options.successorNoticeTarget === "return") return;
    try {
      new Notice(text);
    } catch (_error) {
      // Notices are best-effort in tests without the Obsidian Notice stub.
    }
  }

  cyclerIsRecurringManagedClose(taskStatus, nextSymbol) {
    if (!taskStatus || !isRecurringTaskLine(taskStatus.lineText)) return false;
    return nextSymbol === "x" && CYCLER_RECURRING_OPEN_SYMBOLS.has(taskStatus.symbol);
  }

  cyclerIsRecurringManagedReopen(taskStatus, nextSymbol) {
    if (!taskStatus || !isRecurringTaskLine(taskStatus.lineText)) return false;
    if (taskStatus.symbol !== "x" && taskStatus.symbol !== "-") return false;
    return CYCLER_RECURRING_OPEN_SYMBOLS.has(nextSymbol);
  }

  async cyclerRunRecurringCommitClose(editor, file, taskStatus, kind, options = {}) {
    const api = this.resolveTaskRecurApi();
    if (!api) {
      this.cyclerShowRecurringNotice(CYCLER_RECURRING_UNAVAILABLE, options);
      return { ok: false, code: "recurring_unavailable", message: CYCLER_RECURRING_UNAVAILABLE };
    }
    const result = await api.commitClose({
      editor,
      file,
      line: taskStatus.line,
      kind,
      clock: this.cyclerRecurringCommitClock(),
    });
    if (!result || result.ok !== true) {
      this.cyclerShowRecurringNotice(result && result.message ? result.message : CYCLER_RECURRING_UNAVAILABLE, options);
      return result || { ok: false, code: "recurring_unavailable", message: CYCLER_RECURRING_UNAVAILABLE };
    }
    if (result.notice && !result.swallowed) this.cyclerShowRecurringNotice(result.notice, options);
    return result;
  }

  async cyclerRunRecurringReopen(editor, file, taskStatus, options = {}) {
    const api = this.resolveTaskRecurApi();
    if (!api || typeof api.commitReopenReversal !== "function") {
      this.cyclerShowRecurringNotice(CYCLER_RECURRING_UNAVAILABLE, options);
      return { ok: false, code: "recurring_unavailable", message: CYCLER_RECURRING_UNAVAILABLE };
    }
    const result = await api.commitReopenReversal({
      editor,
      file,
      line: taskStatus.line,
      clock: this.cyclerRecurringCommitClock(),
    });
    if (!result || result.ok !== true) {
      this.cyclerShowRecurringNotice(result && result.message ? result.message : CYCLER_RECURRING_UNAVAILABLE, options);
      return result || { ok: false, code: "recurring_unavailable", message: CYCLER_RECURRING_UNAVAILABLE };
    }
    if (result.notice && !result.swallowed) this.cyclerShowRecurringNotice(result.notice, options);
    return result;
  }

  async cyclerFinalizeRecurringClose(editor, activePath, taskStatus, options = {}) {
    const identity = closedTaskIdentity(activePath, taskStatus.lineText);
    const reqCloseOwners = this.captureReqCloseOwnersAtEditorLine(
      editor, activePath, taskStatus.line, taskStatus.lineText,
    );
    if (!identity && !(reqCloseOwners && reqCloseOwners.length > 0)) return { successorNotice: null };
    const context = { editor, activePath, reqCloseOwners };
    const active = options && typeof options === "object" ? options : {};
    if (active.successorNoticeTarget === "return") {
      context.successorNoticeTarget = "return";
      if (active.successorNoticeBox && typeof active.successorNoticeBox === "object") {
        context.successorNoticeBox = active.successorNoticeBox;
      }
    }
    if (active.successorJumpTarget === "return") {
      context.successorJumpTarget = "return";
      if (active.successorJumpBox && typeof active.successorJumpBox === "object") {
        context.successorJumpBox = active.successorJumpBox;
      }
    }
    return this.finalizeClosedTasks(identity ? [identity] : [], context);
  }

  async cyclerCompleteRecurringTaskAtCursor(editor, options = {}) {
    const taskStatus =
      editor && typeof editor.getCursor === "function"
        ? this.getActiveTaskStatus(editor)
        : null;
    if (!taskStatus || !isRecurringTaskLine(taskStatus.lineText)) return null;
    if (this.cyclerBankInfoAtCursor(editor)) return { ok: false, reason: "bank-row" };
    if (this.cyclerReqInfoAtCursor(editor)) return { ok: false, reason: "requirement" };
    if (!this.lineMatchesTasksGlobalFilter(taskStatus.lineText)) {
      return { ok: false, reason: "not-task" };
    }
    if (!COMPLETE_AT_CURSOR_OPEN_SYMBOLS.has(taskStatus.symbol)) {
      return { ok: false, reason: "not-open" };
    }
    const activeFile =
      this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null;
    const activePath = activeFile && activeFile.path;
    const mail = await this.confirmCyclerMailCloseForEditorClose(
      editor, activePath, taskStatus, "x", options,
    );
    if (!mail || mail.confirmed !== true) {
      return { ok: false, reason: "mail-close-kept" };
    }
    const beforeLineCount = this.getEditorLineCount(editor);
    const result = await this.cyclerRunRecurringCommitClose(
      editor, activeFile, taskStatus, "done", options,
    );
    if (!result || result.ok !== true) {
      return { ok: false, reason: result && result.code || "not-closed", message: result && result.message };
    }
    const lineDelta = Number.isInteger(result.lineDelta)
      ? result.lineDelta
      : this.getEditorLineCount(editor) - beforeLineCount;
    const finalized = await this.cyclerFinalizeRecurringClose(editor, activePath, taskStatus, options);
    return {
      ok: true,
      lineDelta,
      notice: result.notice || null,
      successorNotice: finalized && finalized.successorNotice
        ? String(finalized.successorNotice)
        : null,
      ...(finalized && finalized.jump ? { jump: finalized.jump } : {}),
    };
  }

  async cyclerToggleRecurringOpenDone(editor, activeFile, taskStatus, options = {}) {
    if (!taskStatus || !isRecurringTaskLine(taskStatus.lineText)) return null;
    const blockedRoot = !!(options && options.blockedRoot);
    const nextSymbol = blockedRoot
      ? getNextCtrlEnterRootCloseSymbol(taskStatus)
      : getNextOpenDoneSymbol(taskStatus);
    if (this.cyclerIsRecurringManagedClose(taskStatus, nextSymbol)) {
      const result = await this.cyclerRunRecurringCommitClose(
        editor, activeFile, taskStatus, "done", options,
      );
      if (!result || result.ok !== true) return false;
      await this.cyclerFinalizeRecurringClose(editor, activeFile && activeFile.path, taskStatus, options);
      return true;
    }
    if (this.cyclerIsRecurringManagedReopen(taskStatus, nextSymbol)) {
      const result = await this.cyclerRunRecurringReopen(editor, activeFile, taskStatus, options);
      if (!result || result.ok !== true) return false;
      const identity = closedTaskIdentity(activeFile && activeFile.path, taskStatus.lineText);
      if (identity) {
        const context = { editor, activePath: activeFile && activeFile.path };
        try {
          await this.restoreReopenedTaskReferences([identity], context);
        } catch (_error) {
          // Best effort: the reopen already landed.
        }
        try {
          await this.consumeSuccessorReopenReceipt([identity], context);
        } catch (_error) {
          // Best effort: the reopen already landed.
        }
      }
      return true;
    }
    return null;
  }

  cyclerMaybeCommitRecurringCycle(editor, view, taskStatus, nextSymbol) {
    if (this.cyclerIsRecurringManagedClose(taskStatus, nextSymbol)) {
      const file = view && view.file ||
        (this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
          ? this.app.workspace.getActiveFile()
          : null);
      void this.cyclerRunRecurringCommitClose(editor, file, taskStatus, "done", {}).then((result) => {
        if (result && result.ok === true) {
          const path = file && file.path;
          void this.cyclerFinalizeRecurringClose(editor, path, taskStatus, {});
        }
      });
      return true;
    }
    if (this.cyclerIsRecurringManagedReopen(taskStatus, nextSymbol)) {
      const file = view && view.file ||
        (this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
          ? this.app.workspace.getActiveFile()
          : null);
      void this.cyclerRunRecurringReopen(editor, file, taskStatus, {});
      return true;
    }
    return false;
  }
}
