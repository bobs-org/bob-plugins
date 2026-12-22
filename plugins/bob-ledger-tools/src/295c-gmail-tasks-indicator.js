// --- Gmail task indicator: status-bar item and recount lane ----------------
// The `bob-gmail-tasks` item sits between the review footer and the Keep
// item. It counts facts `bob tick` already synced: no Gmail call, no
// subprocess, no polling and no vault write. Desktop only. The child-wire
// index is `295d`, the clicks and commands `295e`.

const GMAIL_TASKS_LANE = "gmail-tasks-status-bar";
const GMAIL_TASKS_DEBOUNCE_MS = 150;

class BobLedgerToolsGmailTasksMixin {
  setupGmailTasksIndicator() {
    if (!keepInboxIsDesktop() || typeof this.addStatusBarItem !== "function" || this.gmailTasksEl) {
      return;
    }
    const el = this.addStatusBarItem();
    if (!el) return;
    keepInboxToggleClass(el, "bob-gmail-tasks", true);
    this.gmailTasksEl = el;
    this.gmailTasksParts = gmailTasksCreateDom(el);
    this.gmailTasksTimer = null;
    this.gmailTasksSnapshot = null;
    this.gmailTasksFailed = false;
    this.gmailTasksSucceeded = false;
    if (typeof this.gmailTasksEnabled !== "boolean") this.gmailTasksEnabled = true;
    this.gmailTasksIndexReset();
    this.setupGmailTasksActions();
    this.gmailTasksUpdateView();
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.onLayoutReady === "function") {
      workspace.onLayoutReady(() => this.gmailTasksOnLayoutReady());
    }
    if (typeof this.subscribeMinuteTick === "function") {
      // Keeps ages honest and rolls the counts over at midnight. The shared
      // ticker also catches up when Obsidian becomes visible again.
      this.subscribeMinuteTick(GMAIL_TASKS_LANE, () => {
        this.gmailTasksIndexRetryFailed();
        this.scheduleGmailTasksStatusBar();
      });
    }
  }

  gmailTasksOnLayoutReady() {
    if (!this.gmailTasksEl) return;
    this.gmailTasksIndexSubscribe();
    this.scheduleGmailTasksStatusBar();
  }

  scheduleGmailTasksStatusBar(options = {}) {
    try {
      if (!this.gmailTasksEl || this.burstRefreshWasTornDown) return;
      const refresh = () => this.gmailTasksRecount();
      // Within a burst the lane may already have run on older facts, so ask
      // for another turn instead of being dropped as a repeat.
      const active = this.burstRefreshIsActive();
      const lane = active ? { ...options, freshFacts: true } : { bypass: options.bypass === true };
      if (this.burstRefreshScheduleLane(GMAIL_TASKS_LANE, "gmailTasksTimer", refresh, lane)) return;
      if (this.gmailTasksTimer !== null && this.gmailTasksTimer !== undefined) return;
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout.bind(window)
        : setTimeout;
      this.gmailTasksTimer = schedule(() => {
        this.gmailTasksTimer = null;
        this.burstRefreshRunLane(GMAIL_TASKS_LANE, refresh, { freshFacts: true });
      }, GMAIL_TASKS_DEBOUNCE_MS);
    } catch (error) {
      // The next trigger schedules again.
    }
  }

  // Recounts and paints. While the memo or a child read is still catching
  // up the last complete view stays, so no partial total ever shows.
  gmailTasksRecount() {
    if (!this.gmailTasksEl) return null;
    let result = null;
    try {
      result = this.gmailTasksCount(new Date());
    } catch (error) {
      result = { status: "failed" };
    }
    if (result.status === "pending") return this.gmailTasksSnapshot;
    this.gmailTasksFailed = result.status === "failed";
    this.gmailTasksSnapshot = result.snapshot || null;
    if (result.snapshot) this.gmailTasksSucceeded = true;
    this.gmailTasksUpdateView();
    return this.gmailTasksSnapshot;
  }

  // `{ status: "cold"|"pending"|"failed"|"ready", snapshot }`.
  gmailTasksCount(now) {
    if (this.tasksCacheState() !== "Warm" || !this.isTodayCacheReady(now)) return { status: "cold" };
    const index = this.gmailTasksIndexSync();
    // Never build the memo here: that is a synchronous whole-vault pass.
    // A stale one is rebuilt in slices and announces itself when done.
    const rebuilding = this.freshnessRequestBackgroundMemo();
    const memo = this.freshnessMemo;
    if (index === "failed") return { status: "failed" };
    if (index !== "ready" || rebuilding || !memo || !memo.tasksAvailable) return { status: "pending" };
    return {
      status: "ready",
      snapshot: gmailTasksSnapshot({
        rows: memo.rows,
        evaluated: memo.evaluatedFullByIndex,
        rank: memo.rank,
        wiresOf: (row) => this.gmailTasksWiresOf(row),
        today: memo.dateText,
        now,
      }),
    };
  }

  gmailTasksWiresOf(row) {
    const children = this.gmailTasksChildren(row);
    if (!children.length && row.rawLine.indexOf("[[") === -1) return [];
    return gmailTaskWires(row.rawLine, children, (target) => this.gmailTaskResolveMail(target, row.path));
  }

  gmailTasksUpdateView() {
    try {
      const view = gmailTasksView({
        snapshot: this.gmailTasksSnapshot,
        failed: this.gmailTasksFailed,
        succeeded: this.gmailTasksSucceeded,
        enabled: this.gmailTasksEnabled,
      });
      gmailTasksPaint(this.gmailTasksEl, this.gmailTasksParts, view);
    } catch (error) {
      // The status bar never throws.
    }
  }

  teardownGmailTasksIndicator() {
    try {
      if (this.gmailTasksTimer !== null && this.gmailTasksTimer !== undefined) {
        clearTimeout(this.gmailTasksTimer);
      }
      this.unsubscribeMinuteTick(GMAIL_TASKS_LANE);
    } catch (error) {
      // Best-effort.
    }
    this.gmailTasksTimer = null;
    this.gmailTasksIndexReset();
    this.gmailTasksSnapshot = null;
    this.gmailTasksEl = null;
    this.gmailTasksParts = null;
  }
}
