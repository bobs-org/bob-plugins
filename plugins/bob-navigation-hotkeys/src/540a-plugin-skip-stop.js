// Task Card Skip / Stop write (bob-cli-105.10). One recurring target goes
// through api.taskRecur.commitClose so Skip and Stop share Done's one-write
// undo. Batch and roll paths never reach this method.
class BobNavigationHotkeysSkipStopMixin {
  async applySkipStopFromPicker(picker, options = {}) {
    if (!picker) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
    const kind = options.kind === "stop" ? "stop" : "skip";
    const reason = String(options.reason || "").trim();
    const api = relationTaskRecurApi(this.app);
    if (!relationTaskRecurApiAvailable(api) || typeof api.commitClose !== "function") {
      new Notice(RECURRING_LEDGER_TOOLS_NOTICE);
      return false;
    }
    const targets = skipStopOpenRecurringTargets(picker);
    if (targets.length !== 1) {
      new Notice(RECURRING_SKIP_STOP_NOTICE);
      return false;
    }
    const target = targets[0];
    const path = normalizeVaultRelativePath(target.path || picker.filePath || "");
    if (!path || !Number.isInteger(target.line)) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
    const file =
      this.app && this.app.vault && typeof this.app.vault.getAbstractFileByPath === "function"
        ? this.app.vault.getAbstractFileByPath(path)
        : { path };
    const sameEditor =
      picker.editor &&
      normalizeVaultRelativePath(picker.filePath || "") === path;
    const clock = skipStopCommitClock(picker, options);
    const result = await api.commitClose({
      editor: sameEditor ? picker.editor : null,
      file: file || { path },
      line: target.line,
      kind: reason ? { type: kind, reason } : kind,
      clock,
    });
    if (!result || result.ok !== true) {
      new Notice(
        (result && result.message) || RECURRING_LEDGER_TOOLS_NOTICE,
      );
      return false;
    }
    if (result.notice && result.swallowed !== true) {
      new Notice(result.notice);
    }
    const cycler = relationTaskStatusCyclerApi(this.app);
    if (relationCompleteCyclerApiAvailable(cycler)) {
      const identity = Object.freeze({
        path,
        blockId: getTrailingBlockId(String(target.rawLine || "")) || null,
        line: Number.isInteger(result.closedLine) ? result.closedLine : target.line,
      });
      try {
        await cycler.finalizeClosedTasks([identity], {
          closeAfterBatch: picker.reviewOrigin ? (picker.closeAfterBatch ||= {}) : null,
          editor: sameEditor ? picker.editor : null,
          activePath: path,
        });
      } catch (_error) {
        // The skip/stop write already landed; recovery is best-effort.
      }
    }
    try {
      const recall = getNavigationLogRecallApi(this.app);
      if (reason && recall) recall.noteUsed("cancel", reason);
    } catch (_error) {}
    return true;
  }
}
