// Complete public task settle provider (bob-cli-q4.8.1.3 pending-api).
// Follows the versioned-namespace shape of `174-plugin-task-merge-api.js`.
// The complete frozen taskSettle v1 namespace is published by the root API.

const TASK_SETTLE_API_VERSION = 1;
const TASK_SETTLE_CONFIG_TICK = "task-settle-config";

class BobLedgerToolsTaskSettleMixin {
  taskSettleCaptureContext(options = {}) {
    return taskSettleCaptureContext(this.app, options);
  }

  taskSettleApplyToEditor(editor, path, options = {}) {
    return taskSettleApplyToEditor(editor, path, options, this);
  }

  setupTaskSettleConfig() {
    this.taskSettleRefreshConfig();
    const unsubscribe = this.subscribeMinuteTick(
      TASK_SETTLE_CONFIG_TICK,
      () => this.taskSettleRefreshConfig(),
    );
    if (typeof this.register === "function") this.register(unsubscribe);
  }

  // Re-reads the config a settle follows: at load, every minute, and before a
  // delayed settle's timer applies. The settle calls only use what this left,
  // so none of them touches the disk.
  taskSettleRefreshConfig() {
    let next = { layout: null, warning: null };
    try {
      this.agentWalkRefreshConfig();
      next = taskSettleLayoutFromConfig();
    } catch (_error) {
      // Unreadable: every task keeps its section until the next refresh.
    }
    if (next.warning && next.warning !== this.taskSettleConfigWarning) {
      console.warn(`[bob-ledger-tools] ${next.warning}`);
    }
    // An unreadable moment does not make the same bad value news again.
    if (next.layout) this.taskSettleConfigWarning = next.warning;
    this.taskSettleLayout = next.layout;
  }

  // The layout and agent answers for one note's settle. Until the config has
  // been read, and whenever it cannot be, tasks keep the sections they have.
  taskSettleGrouping(path) {
    if (!this.taskSettleLayout) return TASK_SETTLE_KEEP;
    const notePath = normalizeVaultPath(path);
    return {
      layout: this.taskSettleLayout,
      agents: (line) => this.reviewLanePlacement(line, notePath),
    };
  }

  taskSettleApi() {
    if (!this.taskSettleApiValue) {
      const plugin = this;
      this.taskSettleApiValue = Object.freeze({
        version: TASK_SETTLE_API_VERSION,
        applyToEditor: (editor, path, options) =>
          plugin.taskSettleApplyToEditor(editor, path, options),
        settleNote: (request) => plugin.taskSettleNote(request),
        schedulePending: (request) => plugin.taskSettleSchedulePending(request),
        flushPending: () => plugin.taskSettleFlushPending(),
      });
    }
    return this.taskSettleApiValue;
  }

  taskSettleNote(request) {
    const req = request && typeof request === "object" ? request : {};
    const context = this.taskSettleCaptureContext({
      today: req.today,
      dailyPath: req.dailyPath,
      tasksSettings: req.tasksSettings,
      now: req.now,
    });
    return taskSettleNote(
      normalizeVaultPath(req.path),
      String(req.contents == null ? "" : req.contents),
      context.today,
      context.classification,
      context.dailyPath,
      this.taskSettleGrouping(req.path),
    );
  }
}
