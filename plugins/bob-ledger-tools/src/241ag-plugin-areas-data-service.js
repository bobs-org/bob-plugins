// One stale-while-revalidate Areas report shared by rendered notes. Vault
// changes only refresh the read-only list; catalog writes happen only from
// the explicit Sync action.
class BobLedgerToolsAreasDataMixin {
  areasTimerApi() {
    if (this.areasTimers && typeof this.areasTimers === "object") return this.areasTimers;
    return typeof window !== "undefined" && window ? window : globalThis;
  }

  areasSetTimeout(callback, delay) {
    const timers = this.areasTimerApi();
    const schedule = timers && typeof timers.setTimeout === "function" ? timers.setTimeout.bind(timers) : setTimeout;
    return schedule(callback, delay);
  }

  areasClearTimeout(timer) {
    if (timer === null || timer === undefined) return;
    const timers = this.areasTimerApi();
    const clear = timers && typeof timers.clearTimeout === "function" ? timers.clearTimeout.bind(timers) : clearTimeout;
    clear(timer);
  }

  areasReportState() {
    const report = this.areasReport || null;
    return reportDisplayState({
      report,
      stale: Boolean(report && (this.areasReportStale || this.areasReportGeneration < this.areasVaultGeneration)),
      unavailable: !report,
      refreshing: Boolean(this.areasListFlight),
      error: this.areasReportError || null,
      errorModel: this.areasReportError ? areasErrorModel(this.areasReportError) : null,
      generation: this.areasVaultGeneration || 0,
      reportGeneration: this.areasReportGeneration,
      today: this.areasLocalDay || areasLocalDate(),
      syncBusy: Boolean(this.areasSyncBusy),
      syncError: this.areasSyncError || null,
      syncErrorModel: this.areasSyncError ? areasErrorModel(this.areasSyncError) : null,
    });
  }

  areasNotify(options = {}) {
    reportRecheckNotify(this, AREAS_RECHECK, options);
  }

  areasSpawnCommand(args, decoder) {
    return bobSpawnJson(args, decoder, {
      commandLabel: args && args[1] === "sync" ? "bob areas sync" : "bob areas list",
      resolveBobPath: () => typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" },
      getVaultPath: () => typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null,
      timeout: AREAS_LIST_TIMEOUT_MS,
      maxBuffer: AREAS_LIST_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  areasSpawnList() {
    return this.areasSpawnCommand(areasListArgs(), areasDecodeListReport);
  }

  areasSpawnSync() {
    return this.areasSpawnCommand(areasSyncArgs(), areasDecodeSyncReport);
  }

  areasStartListFetch(generation, options = {}) {
    const flight = reportRecheckBegin(this, AREAS_RECHECK, generation, options);
    const { epoch } = flight;
    const run = async () => {
      try {
        const result = await this.areasSpawnList();
        if (this.areasDataActive === false || this.areasDataEpoch !== epoch) return this.areasReportState();
        if (result && result.ok && result.report) {
          // Identical output keeps the report object, so nothing repaints.
          if (!reportOutputUnchanged(this.areasReport, this.areasReportRaw, result.raw)) {
            this.areasReport = result.report;
            this.areasReportRaw = typeof result.raw === "string" ? result.raw : null;
          }
          this.areasReportCheckedAt = flight.startedAt;
          this.areasReportGeneration = generation;
          this.areasReportStale = generation < (this.areasVaultGeneration || 0);
          this.areasReportError = null;
          for (const entry of result.report.areas || []) this.areasKnownPaths.add(areasReportPath(entry.path));
          if (result.report.root && result.report.root.path) this.areasKnownPaths.add(areasReportPath(result.report.root.path));
        } else {
          this.areasReportStale = Boolean(this.areasReport);
          this.areasReportError = result || { code: "failed", message: "bob areas list failed." };
        }
      } catch (error) {
        if (this.areasDataActive !== false && this.areasDataEpoch === epoch) {
          this.areasReportStale = Boolean(this.areasReport);
          this.areasReportError = { code: "failed", message: error && error.message ? String(error.message) : "bob areas list failed." };
        }
      }
      return this.areasReportState();
    };
    flight.promise = Promise.resolve().then(run).finally(() => {
      if (this.areasListFlight !== flight) return;
      this.areasListFlight = null;
      // Only changes newer than this attempt need another fetch. A failed
      // attempt leaves the last good report stale until new demand or Retry.
      reportRecheckFollowUp(this, AREAS_RECHECK, flight);
      this.areasNotify({ bypass: flight.urgent });
    });
    return flight;
  }

  apiAreasReport(options = {}) {
    const opts = areasJsonObject(options) ? options : {};
    if (this.areasDataActive === false) return Promise.resolve(this.areasReportState());
    if (this.areasListFlight) {
      const flight = this.areasListFlight;
      reportRecheckJoin(this, AREAS_RECHECK, this.areasVaultGeneration || 0, opts);
      if (!opts.wait) return Promise.resolve(this.areasReportState());
      return flight.promise.then(() => {
        if (this.areasDataActive !== false && this.areasDataEpoch === flight.epoch && flight.generation < (this.areasVaultGeneration || 0)) {
          return this.apiAreasReport({ force: true, wait: true, quiet: opts.quiet === true });
        }
        return this.areasReportState();
      });
    }
    if (!opts.force && this.areasReport && !this.areasReportStale && this.areasReportGeneration >= this.areasVaultGeneration) {
      return Promise.resolve(this.areasReportState());
    }
    if (opts.force && this.areasReport) this.areasReportStale = true;
    const generation = this.areasVaultGeneration || 0;
    const flight = this.areasStartListFetch(generation, opts);
    if (this.areasReport && !opts.wait) return Promise.resolve(this.areasReportState());
    return flight.promise;
  }

  apiAreasSubscribe(subscriber, options = {}) {
    return reportRecheckSubscribe(this, AREAS_RECHECK, subscriber, options);
  }

  // Vault events pass `passive`: they mark the report out of date and wait for
  // the writes to go quiet. A direct call follows Bob's own write.
  apiAreasInvalidate(reason = "manual", options = {}) {
    if (this.areasDataActive === false) return this.areasReportState();
    this.areasVaultGeneration = (this.areasVaultGeneration || 0) + 1;
    this.areasInvalidationReason = String(reason || "vault");
    if (this.areasReport) this.areasReportStale = true;
    if (this.areasListFlight) {
      this.areasQueuedGeneration = Math.max(this.areasQueuedGeneration || 0, this.areasVaultGeneration);
    }
    const passive = options?.passive === true;
    this.areasNotify({ bypass: !passive });
    this.areasScheduleRevalidate(passive ? "write" : "prompt");
    return this.areasReportState();
  }

  areasScheduleRevalidate(cause = "prompt") {
    reportRecheckSchedule(this, AREAS_RECHECK, cause);
  }

  areasFrontmatterFor(file, eventData) {
    if (eventData && areasJsonObject(eventData.frontmatter)) return eventData.frontmatter;
    try {
      const cache = this.app?.metadataCache?.getFileCache?.(file);
      return cache && areasJsonObject(cache.frontmatter) ? cache.frontmatter : {};
    } catch (_error) { return {}; }
  }

  areasDailyPath() {
    try { return typeof this.currentTodayDailyPath === "function" ? areasReportPath(this.currentTodayDailyPath(new Date())) : ""; }
    catch (_error) { return ""; }
  }

  areasIsRelevant(fileOrPath, frontmatter = null) {
    const path = areasReportPath(fileOrPath);
    if (!path) return false;
    if (this.areasKnownPaths instanceof Set && this.areasKnownPaths.has(path)) return true;
    const rootPath = this.areasReport?.root?.path || areasVaultRootPath();
    return areasRelevantPath(fileOrPath, {
      rootPath,
      dailyPath: this.areasDailyPath(),
      frontmatter: frontmatter || (fileOrPath && typeof fileOrPath === "object" ? this.areasFrontmatterFor(fileOrPath) : null),
    });
  }

  areasRememberFile(file, eventData, reason) {
    const path = areasReportPath(file);
    if (!path) return false;
    const wasRelevant = this.areasKnownPaths.has(path) || this.areasIsRelevant(path);
    const frontmatter = this.areasFrontmatterFor(file, eventData);
    const relevant = areasRelevantPath(file, {
      rootPath: this.areasReport?.root?.path || areasVaultRootPath(),
      dailyPath: this.areasDailyPath(),
      frontmatter,
    });
    if (relevant) this.areasKnownPaths.add(path);
    else this.areasKnownPaths.delete(path);
    if (wasRelevant || relevant) this.apiAreasInvalidate(reason, { passive: true });
    return wasRelevant || relevant;
  }

  areasHandleMetadataChanged(file, data) {
    if (this.areasDataActive === false) return;
    this.areasRememberFile(file, data, "metadata-change");
  }

  areasHandleVaultEvent(event, file, oldPath) {
    if (this.areasDataActive === false) return;
    const path = areasReportPath(file);
    const oldKey = areasReportPath(oldPath);
    if (event === "delete") {
      const relevant = this.areasKnownPaths.has(path) || this.areasIsRelevant(path);
      this.areasKnownPaths.delete(path);
      if (relevant) this.apiAreasInvalidate("markdown-delete", { passive: true });
      return;
    }
    const oldRelevant = Boolean(oldKey && (this.areasKnownPaths.has(oldKey) || this.areasIsRelevant(oldKey)));
    if (event === "rename" && oldKey) this.areasKnownPaths.delete(oldKey);
    const frontmatter = this.areasFrontmatterFor(file);
    const currentRelevant = areasRelevantPath(file, {
      rootPath: this.areasReport?.root?.path || areasVaultRootPath(),
      dailyPath: this.areasDailyPath(),
      frontmatter,
    });
    if (currentRelevant) this.areasKnownPaths.add(path);
    else this.areasKnownPaths.delete(path);
    if (oldRelevant || currentRelevant) this.apiAreasInvalidate(`markdown-${event}`, { passive: true });
  }

  areasSeedRelevantPaths(files = null) {
    if (this.areasDataActive === false) return;
    const paths = new Set();
    try {
      const sourceFiles = Array.isArray(files) ? files : this.app?.vault?.getMarkdownFiles?.() || [];
      const rootPath = this.areasReport?.root?.path || areasVaultRootPath();
      const dailyPath = this.areasDailyPath();
      for (const file of sourceFiles) {
        if (areasRelevantPath(file, { rootPath, dailyPath, frontmatter: this.areasFrontmatterFor(file) })) paths.add(areasReportPath(file));
      }
    } catch (_error) { /* later events populate the set */ }
    this.areasKnownPaths = paths;
  }

  areasRefreshRollover(now = new Date()) {
    const day = areasLocalDate(now);
    if (!day || day === this.areasLocalDay) return false;
    this.areasLocalDay = day;
    this.apiAreasInvalidate("day-rollover", { passive: true });
    return true;
  }

  async apiAreasSync() {
    if (this.areasDataActive === false) return { ok: false, error: { code: "unloaded", message: "Areas data has unloaded." } };
    if (this.areasSyncFlight) return this.areasSyncFlight;
    const epoch = this.areasDataEpoch || 0;
    this.areasSyncBusy = true;
    this.areasSyncError = null;
    this.areasNotify({ bypass: true });
    let flight;
    const run = async () => {
      let result;
      try { result = await this.areasSpawnSync(); }
      catch (error) { result = { ok: false, code: "failed", message: error && error.message ? String(error.message) : "bob areas sync failed." }; }
      let operation;
      if (!result || !result.ok || !result.report) operation = { ok: false, error: result || { code: "failed", message: "bob areas sync failed." }, report: null };
      else if (result.report.ok !== true) {
        const error = result.report.error || {};
        operation = { ok: false, error: { code: error.code || "sync-refused", message: error.message || "bob areas sync could not complete.", detail: error.detail || error.hint || "" }, report: result.report };
      } else operation = { ok: true, error: null, report: result.report };
      if (this.areasDataActive === false || this.areasDataEpoch !== epoch) return { ...operation, refreshed: this.areasReportState() };
      this.areasSyncError = operation.error;
      this.areasVaultGeneration = (this.areasVaultGeneration || 0) + 1;
      this.areasReportStale = Boolean(this.areasReport);
      this.areasNotify({ bypass: true });
      let refreshed = this.areasReportState();
      try { refreshed = await this.apiAreasReport({ force: true, wait: true }); } catch (_error) { /* keep the last good report */ }
      if (this.areasDataActive !== false && this.areasDataEpoch === epoch) {
        this.areasSyncBusy = false;
        this.areasNotify({ bypass: true });
      }
      return { ...operation, refreshed };
    };
    flight = Promise.resolve().then(run).catch((error) => {
      const failure = { code: "failed", message: error && error.message ? String(error.message) : "bob areas sync failed." };
      if (this.areasDataActive !== false && this.areasDataEpoch === epoch) {
        this.areasSyncBusy = false;
        this.areasSyncError = failure;
        this.areasNotify({ bypass: true });
      }
      return { ok: false, error: failure, report: null, refreshed: this.areasReportState() };
    }).finally(() => {
      if (this.areasSyncFlight === flight) this.areasSyncFlight = null;
    });
    this.areasSyncFlight = flight;
    return flight;
  }

  setupAreasData() {
    this.areasDataActive = true;
    this.areasDataEpoch = (this.areasDataEpoch || 0) + 1;
    this.areasVaultGeneration = 0;
    this.areasReport = null;
    this.areasReportRaw = null;
    this.areasReportGeneration = -1;
    this.areasReportStale = true;
    this.areasReportError = null;
    this.areasSyncBusy = false;
    this.areasSyncError = null;
    this.areasSyncFlight = null;
    this.areasListFlight = null;
    reportRecheckSetup(this, AREAS_RECHECK);
    this.areasKnownPaths = new Set();
    this.areasRolloverTimer = null;
    this.areasLocalDay = areasLocalDate();
    try {
      const cache = this.app?.metadataCache;
      if (cache?.on) this.registerEvent(cache.on("changed", (file, data) => this.areasHandleMetadataChanged(file, data)));
    } catch (_error) { /* partial app hosts can omit metadata events */ }
    try {
      const vault = this.app?.vault;
      if (vault?.on) for (const event of ["create", "modify", "delete", "rename"]) this.registerEvent(vault.on(event, (file, oldPath) => this.areasHandleVaultEvent(event, file, oldPath)));
    } catch (_error) { /* partial app hosts can omit vault events */ }
    try {
      const workspace = this.app?.workspace;
      if (workspace?.on) for (const event of ["file-open", "active-leaf-change"]) this.registerEvent(workspace.on(event, () => this.areasScheduleRevalidate("switch")));
      if (workspace?.onLayoutReady) workspace.onLayoutReady(() => this.areasSeedRelevantPaths());
    } catch (_error) { /* layout readiness is optional */ }
    try {
      if (typeof this.registerDomEvent === "function" && typeof window !== "undefined" && window) {
        this.registerDomEvent(window, "focus", () => this.areasScheduleRevalidate("focus"));
        if (typeof document !== "undefined" && document) this.registerDomEvent(document, "visibilitychange", () => {
          if (document.visibilityState === "visible") this.areasScheduleRevalidate("focus");
        });
      }
    } catch (_error) { /* focus/visibility are best-effort */ }
    try {
      if (typeof this.subscribeMinuteTick === "function") {
        if (!this.minuteTickerSubs?.has("areas-rollover")) {
          this.subscribeMinuteTick("areas-rollover", (now) =>
            this.areasRefreshRollover(now instanceof Date ? now : new Date()),
          );
        }
        this.areasRolloverTimer = this.minuteTickerTimer ?? null;
      }
    } catch (_error) { this.areasRolloverTimer = null; }
  }

  teardownAreasData() {
    this.areasDataActive = false;
    this.areasDataEpoch = (this.areasDataEpoch || 0) + 1;
    reportRecheckTeardown(this, AREAS_RECHECK);
    try {
      if (typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick("areas-rollover");
      }
    } catch (_error) { /* best-effort */ }
    this.areasRolloverTimer = null;
    this.areasKnownPaths?.clear?.();
    this.areasReport = null;
    this.areasReportRaw = null;
    this.areasReportError = null;
    this.areasSyncBusy = false;
    this.areasSyncError = null;
  }
}
