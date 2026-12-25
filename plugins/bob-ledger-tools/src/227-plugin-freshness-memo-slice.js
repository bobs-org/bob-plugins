const FRESHNESS_MEMO_SLICE_LANE = "freshness-memo-slice";
const FRESHNESS_MEMO_MAX_STALE_MS = 1000;

class BobLedgerToolsFreshnessMemoSliceMixin {
  freshnessMemoCaptureInputs(now = new Date()) {
    const tasks = planBlockTasks(this.app);
    const dateText = this.freshnessTodayText(now);
    const snapshot = this.freshnessConfigSnapshot(now);
    const configKey = JSON.stringify([snapshot.config, snapshot.invalid]);
    const todayStamp = this.freshnessTodayStamp();
    return {
      tasks,
      dateText,
      snapshot,
      configKey,
      todayStamp: todayStamp || null,
      tasksGen: this.freshnessTasksGen || 0,
      noteCacheGen: this.freshnessNoteCacheGen || 0,
      frontGen: this.freshnessFrontGen || 0,
      mailGen: this.freshnessMailGen || 0,
      agentGen: this.freshnessAgentGen || 0,
    };
  }

  freshnessMemoCoversInputs(memo, inputs) {
    try {
      if (!memo || !inputs) {
        return false;
      }
      return (
        memo.dateText === inputs.dateText &&
        (memo.frontGen || 0) === (inputs.frontGen || 0) &&
        (memo.mailGen || 0) === (inputs.mailGen || 0) &&
        (memo.agentGen || 0) === (inputs.agentGen || 0) &&
        memo.configKey === inputs.configKey &&
        (memo.todayStamp || null) === (inputs.todayStamp || null) &&
        (memo.tasksGen || 0) === inputs.tasksGen &&
        (memo.noteCacheGen || 0) === inputs.noteCacheGen &&
        (memo.tasks === inputs.tasks ||
          this.freshnessTasksShallowEqual(memo.tasks, inputs.tasks))
      );
    } catch (error) {
      return false;
    }
  }

  freshnessMemoPublishKey(inputs) {
    return [
      inputs.tasksGen || 0,
      inputs.noteCacheGen || 0,
      inputs.frontGen || 0,
      inputs.mailGen || 0,
      inputs.agentGen || 0,
      inputs.dateText,
      inputs.configKey,
      inputs.todayStamp || "",
      Array.isArray(inputs.tasks) ? "t" : "m",
    ].join("\0");
  }

  freshnessMemoApplyEpoch(inputs) {
    const epoch = this.freshnessNoteCacheEpoch;
    const globalInputsChanged =
      !epoch ||
      epoch.dateText !== inputs.dateText ||
      epoch.configKey !== inputs.configKey ||
      (epoch.todayStamp || null) !== (inputs.todayStamp || null);
    if (globalInputsChanged && typeof this.freshnessClearNoteCache === "function") {
      this.freshnessClearNoteCache();
    }
    this.freshnessNoteCacheEpoch = {
      dateText: inputs.dateText,
      configKey: inputs.configKey,
      todayStamp: inputs.todayStamp || null,
    };
    return globalInputsChanged;
  }

  freshnessJobMatchesInputs(job, inputs) {
    if (!job || !job.inputs) {
      return false;
    }
    return this.freshnessMemoCoversInputs(
      {
        dateText: job.inputs.dateText,
        frontGen: job.inputs.frontGen,
        mailGen: job.inputs.mailGen,
        agentGen: job.inputs.agentGen,
        configKey: job.inputs.configKey,
        todayStamp: job.inputs.todayStamp,
        tasksGen: job.inputs.tasksGen,
        noteCacheGen: job.inputs.noteCacheGen,
        tasks: job.inputs.tasks,
      },
      inputs,
    );
  }

  // The mail and agent generations are left out: such a change keeps every
  // signed note and evaluation of the job, and only the GMAIL and REVIEW
  // overlays run again.
  freshnessJobGlobalMatches(job, inputs) {
    return Boolean(
      job &&
        job.inputs &&
        job.inputs.dateText === inputs.dateText &&
        (job.inputs.frontGen || 0) === (inputs.frontGen || 0) &&
        job.inputs.configKey === inputs.configKey &&
        (job.inputs.todayStamp || null) === (inputs.todayStamp || null),
    );
  }

  freshnessClearSliceTimer() {
    this.freshnessSliceScheduled = false;
    const timer = this.freshnessSliceTimer;
    this.freshnessSliceTimer = null;
    if (timer === null || timer === undefined) {
      return;
    }
    try {
      const cancel =
        this.freshnessSliceClearTimeout ||
        (typeof window !== "undefined" &&
        typeof window.clearTimeout === "function"
          ? window.clearTimeout
          : clearTimeout);
      cancel(timer);
    } catch (error) {
      // Timer cleanup is best-effort.
    }
  }

  freshnessClearAnnounceTimer() {
    this.freshnessMemoAnnounceScheduled = false;
    const timer = this.freshnessMemoAnnounceTimer;
    this.freshnessMemoAnnounceTimer = null;
    if (timer === null || timer === undefined) {
      return;
    }
    try {
      const cancel =
        this.freshnessSliceClearTimeout ||
        (typeof window !== "undefined" &&
        typeof window.clearTimeout === "function"
          ? window.clearTimeout
          : clearTimeout);
      cancel(timer);
    } catch (error) {
      // Timer cleanup is best-effort.
    }
  }

  freshnessAnnounceMemo() {
    if (this.burstRefreshWasTornDown) {
      return;
    }
    if (this.freshnessMemoAnnounceTimer !== null && this.freshnessMemoAnnounceTimer !== undefined) {
      return;
    }
    const schedule =
      this.freshnessSliceSetTimeout ||
      (typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout);
    const self = this;
    this.freshnessMemoAnnounceScheduled = true;
    this.freshnessMemoAnnounceTimer = schedule(() => {
      self.freshnessMemoAnnounceTimer = null;
      self.freshnessMemoAnnounceScheduled = false;
      if (self.burstRefreshWasTornDown) {
        return;
      }
      try {
        if (typeof self.burstRefreshRunLane === "function") {
          self.burstRefreshRunLane(
            "freshness-status-bar",
            () => {
              try {
                self.updateFreshnessStatusBar();
              } catch (error) {
                // Status-bar paint is best-effort after publication.
              }
            },
            { continuation: true },
          );
        } else if (typeof self.updateFreshnessStatusBar === "function") {
          try {
            self.updateFreshnessStatusBar();
          } catch (error) {
            // Status-bar paint is best-effort after publication.
          }
        }
      } catch (error) {
        // Status-bar paint is best-effort after publication.
      }
      try {
        if (typeof self.scheduleFreshnessMarksRefresh === "function") {
          self.scheduleFreshnessMarksRefresh({ freshFacts: true });
        }
      } catch (error) {
        // Marks paint is best-effort after publication.
      }
      if (typeof self.scheduleGmailTasksStatusBar === "function") {
        self.scheduleGmailTasksStatusBar();
      }
    }, 0);
  }

  freshnessMemoMarkStale() {
    try {
      if (this.freshnessMemoStaleSince === null || this.freshnessMemoStaleSince === undefined) {
        this.freshnessMemoStaleSince = Date.now();
      }
    } catch (error) {
      // Staleness tracking is best-effort.
    }
  }

  freshnessCancelMemoSlice() {
    const job = this.freshnessSliceJob;
    if (job && !job.cancelled) {
      job.cancelled = true;
      this.freshnessSliceCancelCount = (this.freshnessSliceCancelCount || 0) + 1;
    }
    this.freshnessSliceJob = null;
    this.freshnessClearSliceTimer();
    this.freshnessClearAnnounceTimer();
  }

  freshnessMemoFoldJob(job, inputs) {
    const previousCache = job.nextCache;
    const created = this.freshnessMemoCreateJob(inputs);
    created.nextCache = previousCache instanceof Map ? previousCache : new Map();
    created.sliceCount = job.sliceCount;
    created.maxNotesInSlice = job.maxNotesInSlice;
    created.maxTasksInSlice = job.maxTasksInSlice;
    if (job.timings) {
      created.timings = job.timings;
    }
    this.freshnessSliceJob = created;
    this.freshnessSliceFoldCount = (this.freshnessSliceFoldCount || 0) + 1;
    return created;
  }

  freshnessMemoEnsureJob(inputs) {
    const job = this.freshnessSliceJob;
    if (job && !job.cancelled && job.phase !== "done") {
      if (this.freshnessJobMatchesInputs(job, inputs)) {
        return job;
      }
      if (this.freshnessJobGlobalMatches(job, inputs)) {
        this.freshnessMemoMarkStale();
        return this.freshnessMemoFoldJob(job, inputs);
      }
      this.freshnessCancelMemoSlice();
    }
    this.freshnessMemoMarkStale();
    this.freshnessMemoApplyEpoch(inputs);
    const created = this.freshnessMemoCreateJob(inputs);
    this.freshnessSliceJob = created;
    return created;
  }

  freshnessScheduleMemoSlice() {
    if (this.freshnessSliceScheduled || this.burstRefreshWasTornDown) {
      return;
    }
    this.freshnessSliceScheduled = true;
    const schedule =
      this.freshnessSliceSetTimeout ||
      (typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout);
    const self = this;
    this.freshnessSliceTimer = schedule(() => {
      self.freshnessSliceTimer = null;
      self.freshnessSliceScheduled = false;
      self.freshnessMemoRunScheduledSlice();
    }, 0);
  }

  freshnessRequestBackgroundMemo() {
    if (this.burstRefreshWasTornDown) {
      return false;
    }
    try {
      const inputs = this.freshnessMemoCaptureInputs();
      if (this.freshnessMemoCoversInputs(this.freshnessMemo, inputs)) {
        return false;
      }
      this.freshnessMemoMarkStale();
      this.freshnessMemoEnsureJob(inputs);
      this.freshnessScheduleMemoSlice();
      return true;
    } catch (error) {
      return false;
    }
  }

  // A mail note's thread facts or a task's mail wires changed, so rows may
  // enter or leave GMAIL. With no memo yet, the next one reads them anyway.
  freshnessMailChanged() {
    this.freshnessMailGen = (this.freshnessMailGen || 0) + 1;
    if (this.freshnessMemo) this.freshnessRequestBackgroundMemo();
  }

  // The agent facts changed. Rebuilds only when that enters, leaves, reorders
  // or rewords a REVIEW row, and says whether a rebuild is on its way. One that
  // already is reads the newest facts when it assembles, so a burst of returns
  // never restarts it.
  freshnessAgentsChanged() {
    try {
      const memo = this.freshnessMemo;
      if (!memo) return false;
      if ((memo.agentGen || 0) === (this.freshnessAgentGen || 0)) {
        if (!freshnessReviewAgentsMoved(memo, this.reviewLaneWaitingOf())) return false;
        this.freshnessAgentGen = (this.freshnessAgentGen || 0) + 1;
      }
      return this.freshnessRequestBackgroundMemo();
    } catch (error) {
      return false;
    }
  }

  freshnessMemoRunScheduledSlice() {
    if (this.burstRefreshWasTornDown) {
      return;
    }
    const run = () => {
      this.freshnessMemoRunOneBackgroundSlice();
    };
    if (typeof this.burstRefreshRunLane === "function") {
      this.burstRefreshRunLane(FRESHNESS_MEMO_SLICE_LANE, run, { continuation: true });
      return;
    }
    run();
  }

  freshnessMemoRunOneBackgroundSlice() {
    if (this.burstRefreshWasTornDown) {
      return;
    }
    let inputs;
    try {
      inputs = this.freshnessMemoCaptureInputs();
    } catch (error) {
      return;
    }
    if (this.freshnessMemoCoversInputs(this.freshnessMemo, inputs)) {
      this.freshnessMemoStaleSince = null;
      this.freshnessCancelMemoSlice();
      return;
    }
    this.freshnessMemoMarkStale();
    const staleSince = this.freshnessMemoStaleSince;
    try {
      const nowMs = Date.now();
      if (
        Number.isFinite(nowMs) &&
        Number.isFinite(staleSince) &&
        nowMs - staleSince >= FRESHNESS_MEMO_MAX_STALE_MS
      ) {
        try {
          this.freshnessMemoDrainToCurrent();
        } catch (error) {
          // A failed drain still leaves the slice job to retry.
        }
        return;
      }
    } catch (error) {
      // Staleness deadline is best-effort.
    }
    const job = this.freshnessMemoEnsureJob(inputs);
    if (!job || job.cancelled) {
      return;
    }
    this.freshnessMemoAdvanceJob(job);
    if (job.cancelled) {
      return;
    }
    if (job.phase === "done" && job.memo) {
      this.freshnessMemoPublishJob(job, inputs);
      return;
    }
    this.freshnessScheduleMemoSlice();
  }

  freshnessMemoPublishJob(job, inputs, options = {}) {
    void options;
    if (!job || !job.memo || job.cancelled) {
      return;
    }
    const captured = inputs || job.inputs;
    const publishKey = this.freshnessMemoPublishKey(captured);
    if (
      this.freshnessMemoLastPublishedKey === publishKey &&
      this.freshnessMemoCoversInputs(this.freshnessMemo, captured)
    ) {
      this.freshnessSliceJob = null;
      this.freshnessClearSliceTimer();
      return;
    }
    const previous = this.freshnessMemo;
    const previousDueKeys =
      previous && Array.isArray(previous.dueKeys) ? previous.dueKeys : null;
    const previousEvaluated =
      previous && previous.evaluatedByKey instanceof Map
        ? previous.evaluatedByKey
        : null;
    const next = job.memo;
    const tasksOnlyChange =
      Boolean(previous) &&
      previousDueKeys !== null &&
      (previous.tasks !== next.tasks ||
        (previous.tasksGen || 0) !== (next.tasksGen || 0)) &&
      previous.dateText === next.dateText &&
      (previous.frontGen || 0) === (next.frontGen || 0) &&
      (previous.mailGen || 0) === (next.mailGen || 0) &&
      (previous.agentGen || 0) === (next.agentGen || 0) &&
      previous.configKey === next.configKey &&
      (previous.todayStamp || null) === (next.todayStamp || null);
    // An agent moves rows between PENDING and REVIEW and changes no count a
    // badge shows, so only the lists and the footer follow it.
    const agentsOnlyChange =
      Boolean(previous) &&
      (previous.agentGen || 0) !== (next.agentGen || 0) &&
      this.freshnessMemoCoversInputs(
        { ...previous, agentGen: next.agentGen, noteCacheGen: next.noteCacheGen },
        next,
      );
    this.freshnessMemo = next;
    this.freshnessMemoLastPublishedKey = publishKey;
    this.freshnessMemoPublishCount = (this.freshnessMemoPublishCount || 0) + 1;
    job.publications += 1;
    this.freshnessSliceJob = null;
    this.freshnessMemoStaleSince = null;
    this.freshnessClearSliceTimer();
    const reloadOwed = this.freshnessReloadOwed === true;
    this.freshnessReloadOwed = false;
    if (
      reloadOwed ||
      (!tasksOnlyChange &&
        previousDueKeys !== null &&
        freshnessMemoReviewChanged(previousDueKeys, previousEvaluated, next))
    ) {
      try {
        const workspace = this.app && this.app.workspace;
        if (workspace && typeof workspace.trigger === "function") {
          workspace.trigger(TODAY_RELOAD_EVENT);
        }
      } catch (error) {
        // The memo is still correct; only the live refresh is skipped.
      }
      try {
        if (!agentsOnlyChange) this.scheduleLiveWidgetRefresh();
      } catch (error) {
        // One missed schedule never breaks the memo.
      }
    }
    try {
      this.freshnessAnnounceMemo();
    } catch (error) {
      // Status-bar paint is best-effort after publication.
    }
  }

  freshnessMemoDrainToCurrent(now = new Date()) {
    const inputs = this.freshnessMemoCaptureInputs(now);
    this.freshnessMemoApplyEpoch(inputs);
    if (this.freshnessMemoCoversInputs(this.freshnessMemo, inputs)) {
      return this.freshnessMemo;
    }
    let job = this.freshnessSliceJob;
    if (job && !job.cancelled && job.phase !== "done") {
      if (!this.freshnessJobMatchesInputs(job, inputs)) {
        if (this.freshnessJobGlobalMatches(job, inputs)) {
          job = this.freshnessMemoFoldJob(job, inputs);
        } else {
          this.freshnessCancelMemoSlice();
          job = null;
        }
      }
    }
    if (!job || job.cancelled || job.phase === "done") {
      job = this.freshnessMemoCreateJob(inputs);
      this.freshnessSliceJob = job;
    }
    this.freshnessMemoAdvanceJob(job, { unbounded: true });
    if (job.memo) {
      this.freshnessMemoPublishJob(job, inputs);
    }
    return this.freshnessMemo || job.memo || null;
  }

  freshnessMemoLooksCurrentForPaint() {
    const memo = this.freshnessMemo;
    if (!memo) {
      return false;
    }
    return (
      (memo.tasksGen || 0) === (this.freshnessTasksGen || 0) &&
      (memo.noteCacheGen || 0) === (this.freshnessNoteCacheGen || 0) &&
      (memo.frontGen || 0) === (this.freshnessFrontGen || 0) &&
      (memo.mailGen || 0) === (this.freshnessMailGen || 0) &&
      (memo.agentGen || 0) === (this.freshnessAgentGen || 0) &&
      this.freshnessConfigCache != null
    );
  }

  freshnessMemoForPaint() {
    try {
      const lane = this.burstRefreshActiveLane;
      if (lane === "freshness-status-bar" || lane === "freshness-marks") {
        if (!this.freshnessMemoLooksCurrentForPaint()) {
          this.freshnessScheduleMemoSlice();
        }
        return this.freshnessMemo || null;
      }
      const inputs = this.freshnessMemoCaptureInputs();
      if (this.freshnessMemoCoversInputs(this.freshnessMemo, inputs)) {
        return this.freshnessMemo;
      }
      return this.freshnessMemoDrainToCurrent();
    } catch (error) {
      return this.freshnessMemo || null;
    }
  }
}
