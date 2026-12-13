// Lifecycle-owned gate for expensive refresh lanes during closely spaced
// Markdown writes. File-specific invalidation stays in the event handlers;
// only the derived work is coalesced here.
function createBurstRefreshCoordinator(options = {}) {
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const schedule = typeof options.setTimeout === "function" ? options.setTimeout : (fn, ms) => setTimeout(fn, ms);
  const clear = typeof options.clearTimeout === "function" ? options.clearTimeout : (id) => clearTimeout(id);
  const windowMs = Number.isFinite(Number(options.windowMs)) && Number(options.windowMs) >= 0 ? Number(options.windowMs) : 100;
  const quietMs = Number.isFinite(Number(options.quietMs)) && Number(options.quietMs) >= 0 ? Number(options.quietMs) : 150;
  const maxDeferralMs = Number.isFinite(Number(options.maxDeferralMs)) && Number(options.maxDeferralMs) > 0 ? Number(options.maxDeferralMs) : 2000;
  const queued = new Map();
  const slices = new Map();
  let candidatePaths = new Set();
  let candidateStartedAt = null;
  let active = false;
  let disposed = false;
  let quietTimer = null;
  let maxTimer = null;
  let sliceTimer = null;
  let sliceRunning = false;
  let flushedLanes = null;
  let flushingLanes = null;

  function safeCall(work) {
    try {
      const result = work();
      if (result && typeof result.then === "function") result.catch(() => {});
      return result;
    } catch (_error) {
      return undefined;
    }
  }

  function clearTimer(timer) {
    if (timer === null || timer === undefined) return;
    try { clear(timer); } catch (_error) {}
  }

  function absorbQueued() {
    for (const [lane, work] of queued) slices.set(lane, work);
    queued.clear();
  }

  function scheduleNextSlice() {
    if (disposed || sliceRunning || sliceTimer !== null || slices.size === 0) return;
    sliceTimer = schedule(() => {
      sliceTimer = null;
      runNextSlice();
    }, 0);
  }

  function runNextSlice() {
    if (disposed || sliceRunning) return;
    sliceTimer = null;
    absorbQueued();
    const first = slices.entries().next();
    if (first.done) {
      flushedLanes = null;
      return;
    }
    const [lane, work] = first.value;
    slices.delete(lane);
    if (!flushedLanes) flushedLanes = new Set();
    flushedLanes.add(lane);
    const previous = flushingLanes;
    flushingLanes = flushedLanes;
    sliceRunning = true;
    try {
      safeCall(work);
    } finally {
      flushingLanes = previous;
      sliceRunning = false;
    }
    absorbQueued();
    if (slices.size === 0) flushedLanes = null;
    scheduleNextSlice();
  }

  function flushQueued() {
    absorbQueued();
    if (sliceRunning || sliceTimer !== null) return;
    runNextSlice();
  }

  function scheduleQuietRelease() {
    clearTimer(quietTimer);
    quietTimer = schedule(() => {
      quietTimer = null;
      if (!active || disposed) return;
      active = false;
      clearTimer(maxTimer);
      maxTimer = null;
      candidatePaths = new Set();
      candidateStartedAt = null;
      if (typeof options.onModeChange === "function") safeCall(() => options.onModeChange(false));
      flushQueued();
    }, quietMs);
  }

  function scheduleMaximumFlush() {
    clearTimer(maxTimer);
    maxTimer = schedule(() => {
      maxTimer = null;
      if (!active || disposed) return;
      flushQueued();
      // A continuous stream gets another bounded interval in which to make
      // progress; the quiet timer still releases the burst as usual.
      scheduleMaximumFlush();
    }, maxDeferralMs);
  }

  return {
    observe(path) {
      if (disposed || typeof path !== "string" || !path) return false;
      const timestamp = Number(now());
      if (!Number.isFinite(timestamp)) return false;
      if (!active) {
        if (candidateStartedAt === null || timestamp < candidateStartedAt || timestamp - candidateStartedAt > windowMs) {
          candidateStartedAt = timestamp;
          candidatePaths = new Set();
        }
        candidatePaths.add(path);
        if (candidatePaths.size >= 2) {
          active = true;
          if (typeof options.onModeChange === "function") safeCall(() => options.onModeChange(true));
          scheduleMaximumFlush();
        } else {
          return false;
        }
      }
      // Same-path vault and metadata notifications do not increase the
      // distinct-path count, but they do mean the vault is still changing.
      scheduleQuietRelease();
      return active;
    },
    run(key, work, runOptions = {}) {
      if (disposed || typeof work !== "function") return false;
      const lane = String(key || "");
      if (!lane) return false;
      if (runOptions && runOptions.continuation === true) {
        safeCall(work);
        return true;
      }
      if (runOptions && runOptions.freshFacts === true) {
        if (flushedLanes) flushedLanes.delete(lane);
        if (flushingLanes && flushingLanes !== flushedLanes) flushingLanes.delete(lane);
      }
      if (flushingLanes) {
        if (flushingLanes.has(lane)) return true;
        if (runOptions.bypass === true) {
          queued.delete(lane);
          slices.delete(lane);
          flushingLanes.add(lane);
          safeCall(work);
          return true;
        }
        if (slices.has(lane)) slices.set(lane, work);
        else queued.set(lane, work);
        return false;
      }
      const slicedFlushPending = sliceRunning || sliceTimer !== null || slices.size > 0 || queued.size > 0;
      if (slicedFlushPending && flushedLanes) {
        if (flushedLanes.has(lane)) return true;
        if (runOptions.bypass === true || slices.has(lane)) {
          queued.delete(lane);
          slices.delete(lane);
          flushedLanes.add(lane);
          safeCall(work);
          return true;
        }
        queued.set(lane, work);
        return false;
      }
      if (runOptions.bypass === true || !active) {
        queued.delete(lane);
        slices.delete(lane);
        safeCall(work);
        if (!sliceRunning && slices.size === 0 && queued.size === 0) flushedLanes = null;
        return true;
      }
      if (slices.has(lane)) slices.set(lane, work);
      else queued.set(lane, work);
      return false;
    },
    cancel(key) {
      const lane = String(key || "");
      const removedQueued = queued.delete(lane);
      const removedSlice = slices.delete(lane);
      if (slices.size === 0 && queued.size === 0 && sliceTimer !== null) {
        clearTimer(sliceTimer);
        sliceTimer = null;
      }
      if (!sliceRunning && slices.size === 0 && queued.size === 0) flushedLanes = null;
      return removedQueued || removedSlice;
    },
    hasQueued(key) {
      const lane = String(key || "");
      return queued.has(lane) || slices.has(lane);
    },
    isActive() {
      return active;
    },
    pendingLanes() {
      return [...slices.keys(), ...Array.from(queued.keys()).filter((lane) => !slices.has(lane))];
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      active = false;
      clearTimer(quietTimer);
      clearTimer(maxTimer);
      clearTimer(sliceTimer);
      quietTimer = null;
      maxTimer = null;
      sliceTimer = null;
      candidatePaths.clear();
      candidateStartedAt = null;
      queued.clear();
      slices.clear();
      flushedLanes = null;
      if (typeof options.onModeChange === "function") safeCall(() => options.onModeChange(false));
    },
  };
}

class BobLedgerToolsBurstRefreshMixin {
  setupBurstRefreshCoordinator(options = {}) {
    this.teardownBurstRefreshCoordinator();
    this.burstRefreshWasTornDown = false;
    const coordinator = createBurstRefreshCoordinator(options);
    this.burstRefreshCoordinator = coordinator;
    const observePath = (path) => {
      try {
        if (typeof path !== "string" || !/\.md$/i.test(path)) return;
        const normalized = path.replace(/\\/g, "/").replace(/^\.\//, "");
        coordinator.observe(normalized);
      } catch (_error) {}
    };
    const observeRename = (file, oldPath) => {
      observePath(typeof oldPath === "string" ? oldPath : "");
      observePath(file && typeof file.path === "string" ? file.path : "");
    };
    const vault = this.app && this.app.vault;
    if (vault && typeof vault.on === "function") {
      for (const event of ["create", "modify", "delete"]) {
        try { this.registerEvent(vault.on(event, (file) => observePath(file && file.path))); } catch (_error) {}
      }
      try { this.registerEvent(vault.on("rename", observeRename)); } catch (_error) {}
    }
    const metadata = this.app && this.app.metadataCache;
    if (metadata && typeof metadata.on === "function") {
      for (const event of ["changed", "deleted"]) {
        try { this.registerEvent(metadata.on(event, (file) => observePath(file && file.path))); } catch (_error) {}
      }
    }
    return coordinator;
  }

  teardownBurstRefreshCoordinator() {
    const coordinator = this.burstRefreshCoordinator;
    this.burstRefreshCoordinator = null;
    this.burstRefreshWasTornDown = true;
    try { if (coordinator && typeof coordinator.dispose === "function") coordinator.dispose(); } catch (_error) {}
  }

  burstRefreshWrapLaneWork(key, work) {
    const self = this;
    return function wrappedLaneWork() {
      const previous = self.burstRefreshActiveLane;
      self.burstRefreshActiveLane = key;
      try {
        return work();
      } finally {
        self.burstRefreshActiveLane = previous;
      }
    };
  }

  burstRefreshRunLane(key, work, options = {}) {
    const wrapped = this.burstRefreshWrapLaneWork(key, work);
    const coordinator = this.burstRefreshCoordinator;
    if (!coordinator) {
      if (this.burstRefreshWasTornDown) return false;
      try { wrapped(); } catch (_error) {}
      return true;
    }
    return coordinator.run(key, wrapped, options);
  }

  burstRefreshScheduleLane(key, timerProperty, work, options = {}) {
    const coordinator = this.burstRefreshCoordinator;
    const passThrough = {};
    if (options.bypass === true) passThrough.bypass = true;
    if (options.continuation === true) passThrough.continuation = true;
    if (options.freshFacts === true) passThrough.freshFacts = true;
    if (!coordinator || (!coordinator.isActive() && !passThrough.bypass && !passThrough.continuation && !passThrough.freshFacts && !coordinator.hasQueued(key))) return false;
    const timer = this[timerProperty];
    if (timer !== null && timer !== undefined) {
      try {
        const cancel = typeof window !== "undefined" && typeof window.clearTimeout === "function" ? window.clearTimeout : clearTimeout;
        cancel(timer);
      } catch (_error) {}
      this[timerProperty] = null;
    }
    const wrapped = this.burstRefreshWrapLaneWork(key, work);
    if (passThrough.continuation === true || passThrough.bypass === true) {
      coordinator.run(key, wrapped, passThrough);
      return true;
    }
    coordinator.run(key, wrapped, passThrough);
    return true;
  }

  burstRefreshIsActive() {
    try { return Boolean(this.burstRefreshCoordinator && this.burstRefreshCoordinator.isActive()); } catch (_error) { return false; }
  }
}
