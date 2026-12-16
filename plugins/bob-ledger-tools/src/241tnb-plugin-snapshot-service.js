// Shared SnapshotService, reads half (writes: 241tnc). One cached background
// `bob snapshots list -f json` answers every card, sheet, and strip. It
// refreshes after a keep, on window focus, when a reference under `ref/`
// appears or changes, and (debounced) when a file of a subject with history
// changes. Stale data stays visible while a refresh runs. Reading the cache
// never starts bob, so no paint spawns. `snapshots_v1` and `snapshot_write_v1`
// gate everything: an older bob answers `unsupported` and nothing new appears.
class BobLedgerToolsSnapshotServiceMixin {
  snapshotServiceTimerApi() {
    if (this.snapshotServiceTimers && typeof this.snapshotServiceTimers === "object") return this.snapshotServiceTimers;
    return typeof window !== "undefined" && window ? window : globalThis;
  }

  snapshotServiceSetTimeout(callback, delay) {
    const timers = this.snapshotServiceTimerApi();
    const schedule = timers && typeof timers.setTimeout === "function" ? timers.setTimeout.bind(timers) : setTimeout;
    return schedule(callback, delay);
  }

  snapshotServiceClearTimeout(timer) {
    if (timer === null || timer === undefined) return;
    const timers = this.snapshotServiceTimerApi();
    const clear = timers && typeof timers.clearTimeout === "function" ? timers.clearTimeout.bind(timers) : clearTimeout;
    clear(timer);
  }

  snapshotServiceNow() {
    return typeof this.snapshotServiceClock === "function" ? this.snapshotServiceClock() : Date.now();
  }

  // Desktop only: mobile has no bob to run.
  snapshotServiceCanSpawn() {
    if (this.snapshotServiceActive !== true) return false;
    try {
      if (typeof Platform !== "undefined" && Platform && Platform.isDesktopApp === false) return false;
    } catch (_) {}
    return true;
  }

  // `true` when this bob keeps every eligible kind, `false` when it can't (an
  // older bob, or mobile), and `null` until bob has answered once.
  snapshotServiceAvailable() {
    if (!this.snapshotServiceCanSpawn()) return false;
    const report = this.snapshotServiceReport;
    if (report) return snapshotServiceSupported(report.capabilities);
    return this.snapshotServiceUnsupported === true ? false : null;
  }

  snapshotServiceState() {
    const report = this.snapshotServiceReport || null;
    return Object.freeze({
      report,
      revision: this.snapshotServiceRevision || 0,
      available: this.snapshotServiceAvailable(),
      stale: Boolean(report && (this.snapshotServiceReportGeneration || 0) < (this.snapshotServiceGeneration || 0)),
      refreshing: Boolean(this.snapshotServiceFlight),
      unsupported: this.snapshotServiceUnsupported === true,
      error: this.snapshotServiceError || null,
      generation: this.snapshotServiceGeneration || 0,
    });
  }

  // The gated, cached report, or null. Never spawns.
  snapshotServiceReadable() {
    return this.snapshotServiceAvailable() === true ? this.snapshotServiceReport : null;
  }

  snapshotServiceSubject(path) {
    try {
      return snapshotServiceSubjectFor(this.snapshotServiceReadable(), path);
    } catch (_) {
      return null;
    }
  }

  snapshotServiceReading(path) {
    try {
      return snapshotServiceReadingFor(this.snapshotServiceReadable(), path);
    } catch (_) {
      return null;
    }
  }

  snapshotServiceNotify(reason = "report") {
    if (this.snapshotServiceActive !== true || !(this.snapshotServiceSubscribers instanceof Set)) return;
    const state = this.snapshotServiceState();
    for (const subscriber of [...this.snapshotServiceSubscribers]) {
      try {
        subscriber(state, reason);
      } catch (_) {
        // One mounted surface can't break the others.
      }
    }
  }

  // Calls `fn(state, reason)` after the report changes and when a reading copy
  // starts or stops printing. Subscribing never starts bob.
  snapshotServiceSubscribe(fn) {
    if (typeof fn !== "function" || this.snapshotServiceActive !== true) return () => {};
    if (!(this.snapshotServiceSubscribers instanceof Set)) this.snapshotServiceSubscribers = new Set();
    this.snapshotServiceSubscribers.add(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.snapshotServiceSubscribers?.delete?.(fn);
    };
  }

  // An older bob was asked recently; don't ask again yet.
  snapshotServiceUnsupportedQuiet() {
    return this.snapshotServiceUnsupported === true
      && this.snapshotServiceNow() - (this.snapshotServiceCheckedAt || 0) < SNAPSHOT_SERVICE_UNSUPPORTED_RETRY_MS;
  }

  // Marks the report stale and schedules one background read.
  snapshotServiceInvalidate(reason = "vault", options = {}) {
    if (this.snapshotServiceActive !== true) return this.snapshotServiceState();
    this.snapshotServiceGeneration = (this.snapshotServiceGeneration || 0) + 1;
    this.snapshotServiceReason = String(reason || "vault");
    if (options.schedule !== false) {
      this.snapshotServiceSchedule(Number.isFinite(options.delay) ? options.delay : SNAPSHOT_SERVICE_REFRESH_DELAY_MS);
    }
    return this.snapshotServiceState();
  }

  snapshotServiceSchedule(delay = SNAPSHOT_SERVICE_REFRESH_DELAY_MS) {
    if (this.snapshotServiceActive !== true || this.snapshotServiceLayoutReady !== true) return false;
    this.snapshotServiceClearTimeout(this.snapshotServiceTimer);
    this.snapshotServiceTimer = this.snapshotServiceSetTimeout(() => {
      this.snapshotServiceTimer = null;
      void this.snapshotServiceFetch();
    }, Math.max(0, delay));
    return true;
  }

  // Reads the list now, after any read already running. For writers and
  // explicit refreshes, not for paint.
  snapshotServiceRefreshNow(reason = "manual") {
    this.snapshotServiceInvalidate(reason, { schedule: false });
    this.snapshotServiceClearTimeout(this.snapshotServiceTimer);
    this.snapshotServiceTimer = null;
    return this.snapshotServiceFetch({ force: true });
  }

  // Resolves once bob has answered at least once (or can't be asked).
  snapshotServiceEnsure() {
    if (this.snapshotServiceReport || this.snapshotServiceUnsupportedQuiet() || !this.snapshotServiceCanSpawn()) {
      return Promise.resolve(this.snapshotServiceState());
    }
    return this.snapshotServiceFetch({ force: true });
  }

  // Starts or joins a list read that covers every change so far.
  snapshotServiceFetch(options = {}) {
    if (!this.snapshotServiceCanSpawn()) return Promise.resolve(this.snapshotServiceState());
    if (options.force !== true && this.snapshotServiceUnsupportedQuiet()) return Promise.resolve(this.snapshotServiceState());
    const target = this.snapshotServiceGeneration || 0;
    const flight = this.snapshotServiceFlight;
    if (flight) {
      if (flight.generation >= target) return flight.promise;
      this.snapshotServiceQueued = Math.max(this.snapshotServiceQueued || 0, target);
      return this.snapshotServiceWaitFor(target);
    }
    if (options.force !== true && this.snapshotServiceReport && (this.snapshotServiceReportGeneration || 0) >= target) {
      return Promise.resolve(this.snapshotServiceState());
    }
    return this.snapshotServiceStartFetch(target).promise;
  }

  snapshotServiceWaitFor(generation) {
    return new Promise((resolve) => {
      if (!Array.isArray(this.snapshotServiceWaiters)) this.snapshotServiceWaiters = [];
      this.snapshotServiceWaiters.push({ generation, resolve });
    });
  }

  snapshotServiceResolveWaiters(generation = Number.POSITIVE_INFINITY) {
    const waiters = Array.isArray(this.snapshotServiceWaiters) ? this.snapshotServiceWaiters : [];
    const keep = [];
    const state = this.snapshotServiceState();
    for (const waiter of waiters) {
      if (waiter.generation <= generation || this.snapshotServiceActive !== true) {
        try { waiter.resolve(state); } catch (_) {}
      } else {
        keep.push(waiter);
      }
    }
    this.snapshotServiceWaiters = keep;
  }

  snapshotServiceSpawnList() {
    return bobSpawnJson(snapshotServiceListArgs(), snapshotServiceDecodeList, {
      commandLabel: "bob snapshots list",
      execFile: this.snapshotServiceExecFile || undefined,
      resolveBobPath: () => (typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" }),
      getVaultPath: () => (typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null),
      timeout: SNAPSHOT_SERVICE_LIST_TIMEOUT_MS,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  snapshotServiceStartFetch(generation) {
    const epoch = this.snapshotServiceEpoch || 0;
    if ((this.snapshotServiceQueued || 0) <= generation) this.snapshotServiceQueued = 0;
    const flight = { generation, epoch, promise: null };
    this.snapshotServiceFlight = flight;
    this.snapshotServiceCheckedAt = this.snapshotServiceNow();
    flight.promise = Promise.resolve()
      .then(() => this.snapshotServiceSpawnList())
      .catch((error) => ({ ok: false, code: "failed", message: String((error && error.message) || error || "bob snapshots list failed.") }))
      .then((result) => {
        if (this.snapshotServiceActive === true && this.snapshotServiceEpoch === epoch) this.snapshotServiceApplyList(result, generation);
        return this.snapshotServiceState();
      })
      .finally(() => {
        if (this.snapshotServiceFlight === flight) this.snapshotServiceFlight = null;
        this.snapshotServiceResolveWaiters(generation);
        const queued = this.snapshotServiceQueued || 0;
        if (this.snapshotServiceActive === true && this.snapshotServiceEpoch === epoch && queued > generation) {
          this.snapshotServiceQueued = 0;
          this.snapshotServiceStartFetch(queued);
        }
      });
    return flight;
  }

  snapshotServiceApplyList(result, generation) {
    const before = [this.snapshotServiceRevision || 0, this.snapshotServiceUnsupported === true, this.snapshotServiceError?.code || ""];
    if (result && result.ok && result.report) {
      const raw = typeof result.raw === "string" ? result.raw : null;
      // Byte-identical output keeps the same report object, so surfaces that
      // key on it don't repaint.
      if (!(raw !== null && raw === this.snapshotServiceRaw && this.snapshotServiceReport)) {
        this.snapshotServiceReport = result.report;
        this.snapshotServiceRaw = raw;
        this.snapshotServiceRevision = (this.snapshotServiceRevision || 0) + 1;
      }
      this.snapshotServiceReportGeneration = generation;
      this.snapshotServiceUnsupported = false;
      this.snapshotServiceError = null;
    } else if (result && result.code === "unsupported") {
      this.snapshotServiceUnsupported = true;
      this.snapshotServiceError = null;
      if (this.snapshotServiceReport) {
        this.snapshotServiceReport = null;
        this.snapshotServiceRaw = null;
        this.snapshotServiceRevision = (this.snapshotServiceRevision || 0) + 1;
      }
    } else {
      // Keep the last good report on screen, marked stale.
      const failure = result && typeof result === "object" ? result : {};
      this.snapshotServiceError = Object.freeze({
        code: typeof failure.code === "string" && failure.code ? failure.code : "failed",
        message: typeof failure.message === "string" && failure.message ? failure.message : "bob snapshots list failed.",
        detail: typeof failure.detail === "string" ? failure.detail : "",
      });
    }
    const after = [this.snapshotServiceRevision || 0, this.snapshotServiceUnsupported === true, this.snapshotServiceError?.code || ""];
    if (after.some((value, index) => value !== before[index])) this.snapshotServiceNotify("report");
  }

  // A reference change can move a reading copy: a new copy, a status, a
  // `source_note`. Other references can't, so their edits read nothing.
  snapshotServiceReferenceMatters(path) {
    if (this.snapshotServiceReading(path)) return true;
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      const frontmatter = file ? this.app?.metadataCache?.getFileCache?.(file)?.frontmatter : null;
      if (!frontmatter || typeof frontmatter !== "object") return true;
      return frontmatter.source_note !== undefined || String(frontmatter.ref_type || "").trim().toLowerCase() === "notes";
    } catch (_) {
      return true;
    }
  }

  snapshotServiceHandleVaultEvent(event, file, oldPath) {
    if (this.snapshotServiceActive !== true || this.snapshotServiceLayoutReady !== true) return false;
    const path = snapshotServicePath(typeof file === "string" ? file : file?.path);
    const old = snapshotServicePath(oldPath);
    if (snapshotServiceIsReferencePath(path) || snapshotServiceIsReferencePath(old)) {
      if (event === "modify" && !this.snapshotServiceReferenceMatters(path)) return false;
      this.snapshotServiceInvalidate(`reference-${event}`);
      return true;
    }
    const report = this.snapshotServiceReadable();
    if (!report) return false;
    const belongs = [path, old].some((candidate) => /\.md$/i.test(candidate) && snapshotServiceSubjectFor(report, candidate));
    if (!belongs) return false;
    this.snapshotServiceInvalidate(`source-${event}`, { delay: SNAPSHOT_SERVICE_SOURCE_DELAY_MS });
    return true;
  }

  snapshotServiceMarkLayoutReady() {
    if (this.snapshotServiceActive !== true || this.snapshotServiceLayoutReady === true) return false;
    this.snapshotServiceLayoutReady = true;
    this.snapshotServiceSchedule(SNAPSHOT_SERVICE_START_DELAY_MS);
    return true;
  }

  setupSnapshotService() {
    this.snapshotServiceActive = true;
    this.snapshotServiceEpoch = (this.snapshotServiceEpoch || 0) + 1;
    this.snapshotServiceLayoutReady = false;
    this.snapshotServiceReport = null;
    this.snapshotServiceRaw = null;
    this.snapshotServiceRevision = 0;
    this.snapshotServiceGeneration = 0;
    this.snapshotServiceReportGeneration = -1;
    this.snapshotServiceUnsupported = false;
    this.snapshotServiceCheckedAt = 0;
    this.snapshotServiceError = null;
    this.snapshotServiceFlight = null;
    this.snapshotServiceQueued = 0;
    this.snapshotServiceWaiters = [];
    this.snapshotServiceTimer = null;
    this.snapshotServiceSubscribers = new Set();
    if (!(this.snapshotServiceQueues instanceof Map)) this.snapshotServiceQueues = new Map();
    if (!(this.snapshotServicePrintingIds instanceof Map)) this.snapshotServicePrintingIds = new Map();
    if (!this.snapshotServiceCanSpawn()) return;
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function" && typeof this.registerEvent === "function") {
        for (const event of ["create", "modify", "delete", "rename"]) {
          this.registerEvent(vault.on(event, (file, oldPath) => this.snapshotServiceHandleVaultEvent(event, file, oldPath)));
        }
      }
    } catch (_) {
      // Vault events are optional on partial hosts.
    }
    try {
      if (typeof this.registerDomEvent === "function" && typeof window !== "undefined" && window) {
        this.registerDomEvent(window, "focus", () => this.snapshotServiceInvalidate("window-focus"));
      }
    } catch (_) {
      // Focus is best-effort.
    }
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.onLayoutReady === "function") {
        workspace.onLayoutReady(() => this.snapshotServiceMarkLayoutReady());
      } else {
        this.snapshotServiceMarkLayoutReady();
      }
    } catch (_) {
      this.snapshotServiceMarkLayoutReady();
    }
  }

  // Requests already running finish on their own; only the cache stops.
  teardownSnapshotService() {
    this.snapshotServiceActive = false;
    this.snapshotServiceEpoch = (this.snapshotServiceEpoch || 0) + 1;
    this.snapshotServiceClearTimeout(this.snapshotServiceTimer);
    this.snapshotServiceTimer = null;
    this.snapshotServiceResolveWaiters();
    this.snapshotServiceSubscribers?.clear?.();
    this.snapshotServiceReport = null;
    this.snapshotServiceRaw = null;
    this.snapshotServiceFlight = null;
    this.snapshotServiceError = null;
  }

  // `api.snapshots`, namespace v1. Every reader is synchronous, never throws,
  // and never starts bob; `refresh`, `keep`, `retry`, `preview`, `show`,
  // `diff`, and the prose writers do.
  snapshotServiceApi() {
    const plugin = this;
    const safe = (read, fallback) => (...args) => {
      try {
        return read(...args);
      } catch (_) {
        return fallback;
      }
    };
    return Object.freeze({
      version: 1,
      available: safe(() => plugin.snapshotServiceAvailable(), false),
      capabilities: safe(() => plugin.snapshotServiceReport?.capabilities || null, null),
      state: safe(() => plugin.snapshotServiceState(), null),
      subject: safe((path) => plugin.snapshotServiceSubject(path), null),
      reading: safe((path) => plugin.snapshotServiceReading(path), null),
      albumFor: safe((path) => plugin.snapshotServiceAlbumFor(path), ""),
      subscribe: safe((fn) => plugin.snapshotServiceSubscribe(fn), () => {}),
      busy: safe((path) => plugin.snapshotServiceBusy(path), false),
      printing: safe((path) => plugin.snapshotServicePrinting(path), []),
      refresh: (reason) => plugin.snapshotServiceRefreshNow(reason || "api"),
      keep: (note, options) => plugin.snapshotServiceKeep(note, options || {}),
      retry: (note, versionId, options) => plugin.snapshotServiceRetry(note, versionId, options || {}),
      preview: (note, options) => plugin.snapshotServicePreview(note, options || {}),
      // Version-sheet reads: kept bytes and `snapshot_diff_v1`, on demand.
      canCompare: safe(() => plugin.snapshotServiceCanCompare(), false),
      show: (note, versionId, options) => plugin.snapshotServiceShow(note, versionId, options || {}),
      diff: (note, options) => plugin.snapshotServiceDiff(note, options || {}),
      // Bob Prose's `api.prose.snapshot*` run here, on `bob prose snapshot`,
      // with its own bob path and its plan refresh.
      prose: Object.freeze({
        version: 1,
        preview: (path, options) => plugin.snapshotServiceProsePreview(path, options || {}),
        write: (path, options) => plugin.snapshotServiceProseWrite(path, options || {}),
      }),
    });
  }
}
