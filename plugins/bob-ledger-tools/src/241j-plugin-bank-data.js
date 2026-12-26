// Shared bank data service: cached `bob bank list|report|config|subscriptions`
// reads, filtered invalidation, subscribe/teardown. Bob owns every total; this
// fragment only moves JSON. A late response never overwrites a newer
// generation.
//
// Each mount shows one or more commands. A command is read again, and its
// mounts are told, by the shared recheck rules in 240x.

const BANK_RECHECK_CLOCK = Object.freeze({ timerApi: "bankTimerApi" });

class BobLedgerToolsBankDataMixin {
  bankTimerApi() {
    if (this.bankTimers && typeof this.bankTimers === "object") {
      return this.bankTimers;
    }
    return typeof window !== "undefined" && window ? window : globalThis;
  }

  bankSetTimeout(callback, delay) {
    const timers = this.bankTimerApi();
    const schedule = timers && typeof timers.setTimeout === "function"
      ? timers.setTimeout.bind(timers)
      : setTimeout;
    return schedule(callback, delay);
  }

  bankClearTimeout(timer) {
    if (timer === null || timer === undefined) {
      return;
    }
    const timers = this.bankTimerApi();
    const clear = timers && typeof timers.clearTimeout === "function"
      ? timers.clearTimeout.bind(timers)
      : clearTimeout;
    clear(timer);
  }

  bankCacheStore() {
    if (!(this.bankCache instanceof Map)) {
      this.bankCache = new Map();
    }
    return this.bankCache;
  }

  bankMountsStore() {
    if (!(this.bankMounts instanceof Set)) {
      this.bankMounts = new Set();
    }
    return this.bankMounts;
  }

  bankFlightsStore() {
    if (!(this.bankFlights instanceof Map)) {
      this.bankFlights = new Map();
    }
    return this.bankFlights;
  }

  bankPendingStore() {
    if (!(this.bankPendingFetches instanceof Map)) {
      this.bankPendingFetches = new Map();
    }
    return this.bankPendingFetches;
  }

  bankLatestStore() {
    if (!(this.bankLatestGeneration instanceof Map)) {
      this.bankLatestGeneration = new Map();
    }
    return this.bankLatestGeneration;
  }

  bankFetchErrorsStore() {
    if (!(this.bankFetchErrors instanceof Map)) this.bankFetchErrors = new Map();
    return this.bankFetchErrors;
  }

  bankCacheGet(key) {
    const store = this.bankCacheStore();
    const entry = store.get(key);
    if (!entry) {
      return null;
    }
    store.delete(key);
    store.set(key, entry);
    return entry;
  }

  bankCacheSet(key, report, generation, read = {}) {
    const store = this.bankCacheStore();
    const existing = store.get(key);
    if (existing && Number(existing.generation) > Number(generation)) {
      return existing;
    }
    if (store.has(key)) {
      store.delete(key);
    }
    const raw = typeof read.raw === "string" ? read.raw : null;
    const entry = {
      // Identical output keeps the report object, so nothing repaints.
      report: reportOutputUnchanged(existing?.report, existing?.raw, raw) ? existing.report : report,
      raw,
      fetchedAt: Date.now(),
      checkedAt: Number.isFinite(read.startedAt) ? read.startedAt : this.bankNow(),
      generation: Number(generation) || 0,
    };
    store.set(key, entry);
    if (store.size > BANK_CACHE_SIZE) {
      // A report that a view shows stays, or the view would go blank.
      const shown = this.bankMountedEntries();
      for (const oldest of [...store.keys()]) {
        if (store.size <= BANK_CACHE_SIZE) break;
        if (oldest !== key && !shown.has(oldest)) store.delete(oldest);
      }
    }
    return entry;
  }

  bankNow() {
    return reportRecheckNow(this, BANK_RECHECK_CLOCK);
  }

  // Each command some view shows, once, by cache key.
  bankMountedEntries() {
    const entries = new Map();
    for (const mount of this.bankMountsStore()) {
      if (!mount || mount.unloaded === true) continue;
      for (const entry of mount.keys || []) entries.set(entry.key, entry);
    }
    return entries;
  }

  // Behind a write, failed, too old, or never read, unless a read that started
  // after the last write is already running.
  bankKeyNeedsRead(key) {
    const generation = this.bankVaultGeneration || 0;
    const flight = this.bankFlightsStore().get(key);
    if (flight && flight.generation >= generation) return false;
    const cached = this.bankCacheStore().get(key);
    if (!cached || this.bankFetchErrorsStore().has(key)) return true;
    return (cached.generation || 0) < generation || reportAgeTooOld(cached.checkedAt, this.bankNow());
  }

  bankLastGoodReport(key) {
    const cached = this.bankCacheGet(key);
    return cached ? cached.report : null;
  }

  bankUnloadedResult(key) {
    return {
      report: null,
      stale: false,
      key,
      error: { code: "unloaded", message: "Bank data has unloaded.", detail: "" },
    };
  }

  bankSpawnFetch(args, options = {}) {
    const command = Array.isArray(args) && args[1] === "report"
      ? "report"
      : Array.isArray(args) && args[1] === "config"
        ? "config"
        : Array.isArray(args) && args[1] === "subscriptions"
          ? "subscriptions"
          : "list";
    const decoder = command === "report"
      ? bankDecodeReport
      : command === "config"
        ? bankDecodeConfig
        : command === "subscriptions"
          ? bankDecodeSubscriptions
          : bankDecodeList;
    // The raw text lets the cache keep the report object for equal output.
    const decode = (stdout, ...rest) => {
      const decoded = decoder(stdout, ...rest);
      return decoded && decoded.ok ? { ...decoded, raw: String(stdout) } : decoded;
    };
    return bobSpawnJson(args, decode, {
      ...options,
      commandLabel: command === "report"
        ? "bob bank report"
        : command === "config"
          ? "bob bank config"
          : command === "subscriptions"
            ? "bob bank subscriptions"
            : "bob bank list",
      resolveBobPath: () =>
        typeof this.apiStatsBobPath === "function"
          ? this.apiStatsBobPath()
          : { path: "bob", source: "path" },
      getVaultPath: () =>
        typeof this.statsVaultBasePath === "function"
          ? this.statsVaultBasePath()
          : null,
      timeout: BOB_SPAWN_TIMEOUT_MS,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  bankFetchesFor(spec = {}) {
    const opts = bankJsonObject(spec) ? spec : {};
    if (Array.isArray(opts.fetches)) {
      return opts.fetches.filter((entry) => bankJsonObject(entry));
    }
    const fetches = [];
    if (opts.command === "subscriptions" || opts.subscriptions === true) {
      fetches.push({ command: "subscriptions", all: opts.all === true });
      return fetches;
    }
    if (opts.command === "config" || opts.config === true) {
      fetches.push({ command: "config" });
      return fetches;
    }
    if (opts.list === true || opts.command === "list") {
      fetches.push({
        command: "list",
        all: opts.all === true,
        flagged: opts.flagged === true,
        month: opts.month,
      });
    }
    if (
      opts.command === "report" || opts.report === true ||
      opts.month || opts.date || opts.day || opts.week || opts.year || opts.period
    ) {
      fetches.push({
        command: "report",
        month: opts.month,
        date: opts.date,
        day: opts.day,
        week: opts.week,
        year: opts.year,
        period: opts.period,
        summary: opts.summary === true,
        charts: opts.charts === true,
      });
    }
    if (fetches.length === 0 && (opts.month || opts.date || opts.day)) {
      fetches.push({ command: "report", month: opts.month, date: opts.date, day: opts.day });
    }
    if (fetches.length === 0) {
      fetches.push({ command: "list" });
    }
    return fetches;
  }

  // `passive`: nobody asked for this read. `quiet`: the caller already shows an
  // answer. News from either may wait for a burst of writes or a walk landing.
  apiBankFetch(options = {}) {
    const opts = bankJsonObject(options) ? options : {};
    const force = opts.force === true;
    const args = bankBuildArgs(opts);
    const key = bankCacheKey(args);
    if (this.bankDataActive === false) {
      return Promise.resolve(this.bankUnloadedResult(key));
    }
    const generation = Math.max(
      this.bankVaultGeneration || 0,
      Number.isInteger(opts.requiredGeneration) ? opts.requiredGeneration : 0,
    );
    this.bankLatestStore().set(key, Math.max(this.bankLatestStore().get(key) || 0, generation));
    const cached = this.bankCacheGet(key);
    const flight = this.bankFlightsStore().get(key);
    if (flight) {
      if (opts.passive !== true && opts.quiet !== true) flight.urgent = true;
      if (!force && generation <= flight.generation && cached) {
        return Promise.resolve({
          report: cached.report,
          stale: true,
          error: null,
          key,
          generation: cached.generation,
        });
      }
      if (!force && generation <= flight.generation) {
        return flight.promise;
      }
      return this.bankQueueFetch(key, args, opts, generation, true);
    }
    if (cached && !force && generation <= (cached.generation || 0)) {
      this.bankStartFetch(args, key, { ...opts, force: true, quiet: true }, generation);
      return Promise.resolve({
        report: cached.report,
        stale: true,
        error: null,
        key,
        generation: cached.generation,
      });
    }
    return this.bankStartFetch(args, key, opts, generation).promise;
  }

  apiBankRefresh(options = {}) {
    return this.apiBankFetch({ ...(bankJsonObject(options) ? options : {}), force: true });
  }

  bankQueueFetch(key, args, opts, generation, waitForResult) {
    const pendingStore = this.bankPendingStore();
    let resolve = null;
    const result = waitForResult
      ? new Promise((done) => { resolve = done; })
      : null;
    let pending = pendingStore.get(key);
    const urgent = opts.passive !== true && opts.quiet !== true;
    if (!pending) {
      pending = { key, args, opts: { ...opts, force: true }, generation, urgent, waiters: [] };
      pendingStore.set(key, pending);
    } else {
      pending.opts = { ...pending.opts, ...opts, force: true };
      pending.generation = Math.max(pending.generation, generation);
      pending.urgent = pending.urgent || urgent;
      pending.args = args;
    }
    this.bankLatestStore().set(key, Math.max(this.bankLatestStore().get(key) || 0, generation));
    if (resolve) {
      pending.waiters.push(resolve);
    }
    return result || Promise.resolve({ report: null, stale: false, error: null, queued: true, key });
  }

  bankStartFetch(args, key, opts, requiredGeneration) {
    const epoch = this.bankDataEpoch || 0;
    const generation = Math.max(
      this.bankVaultGeneration || 0,
      Number.isInteger(requiredGeneration) ? requiredGeneration : 0,
    );
    this.bankLatestStore().set(key, Math.max(this.bankLatestStore().get(key) || 0, generation));
    const flight = {
      key, args, opts: { ...opts }, generation, epoch,
      urgent: opts.passive !== true && opts.quiet !== true,
      startedAt: this.bankNow(),
      promise: null,
    };
    const run = async () => {
      if (this.bankDataActive === false || this.bankDataEpoch !== epoch) {
        return this.bankUnloadedResult(key);
      }
      try {
        const result = await this.bankSpawnFetch(args, opts);
        if (this.bankDataActive === false || this.bankDataEpoch !== epoch) {
          return this.bankUnloadedResult(key);
        }
        const latest = this.bankLatestStore().get(key) || 0;
        const superseded = generation < latest;
        if (result && result.ok) {
          const entry = this.bankCacheSet(key, result.report, generation, {
            raw: result.raw,
            startedAt: flight.startedAt,
          });
          this.bankFetchErrorsStore().delete(key);
          return {
            report: reportOutputUnchanged(entry.report, entry.raw, result.raw) ? entry.report : result.report,
            stale: superseded,
            error: null,
            key,
            generation,
          };
        }
        const staleReport = this.bankLastGoodReport(key);
        const fetchError = result || { code: "failed", message: "bob bank failed.", detail: "" };
        this.bankFetchErrorsStore().set(key, fetchError);
        return {
          report: staleReport,
          stale: Boolean(staleReport),
          error: fetchError,
          key,
          generation,
        };
      } catch (error) {
        const staleReport = this.bankLastGoodReport(key);
        const fetchError = {
          ok: false,
          code: "failed",
          message: error && error.message ? String(error.message) : "bob bank failed.",
          detail: "",
        };
        this.bankFetchErrorsStore().set(key, fetchError);
        return {
          report: staleReport,
          stale: Boolean(staleReport),
          error: fetchError,
          key,
          generation,
        };
      }
    };
    flight.promise = Promise.resolve()
      .then(run)
      .then((outcome) => {
        if (this.bankFlightsStore().get(key) === flight) {
          this.bankFlightsStore().delete(key);
          this.bankStartNextFetch(key, epoch);
          this.bankFollowUp(flight);
          this.bankNotify({ bypass: flight.urgent });
        }
        return outcome;
      });
    this.bankFlightsStore().set(key, flight);
    this.bankNotify({ bypass: flight.urgent });
    return flight;
  }

  // A write that landed during a read needs one more read after it. A timer
  // that is still waiting will do that itself.
  bankFollowUp(flight) {
    if (
      this.bankDataActive === false ||
      flight.generation >= (this.bankVaultGeneration || 0) ||
      this.bankRevalidateWaiting() ||
      this.bankFlightsStore().has(flight.key)
    ) {
      return;
    }
    this.bankRecheckInLane([flight.key]);
  }

  bankStartNextFetch(key, epoch = this.bankDataEpoch || 0) {
    if (this.bankDataActive === false || this.bankDataEpoch !== epoch) {
      return;
    }
    const pending = this.bankPendingStore().get(key);
    if (!pending) {
      return;
    }
    this.bankPendingStore().delete(key);
    const next = this.bankStartFetch(pending.args, key, {
      ...pending.opts,
      passive: false,
      quiet: !pending.urgent,
    }, pending.generation);
    for (const waiter of pending.waiters) {
      next.promise.then(waiter, () => waiter(this.bankUnloadedResult(key)));
    }
  }

  bankTellMount(mount) {
    if (!mount || mount.unloaded === true) {
      return;
    }
    const state = this.bankMountState(mount);
    mount.seen = this.bankMountDisplayKey(state);
    try {
      mount.subscriber(state);
    } catch (error) {
      // A mounted renderer cannot break shared bank refresh.
    }
  }

  // What a mount may show: the day, and each command's report, failure, and
  // display flags.
  bankMountDisplayKey(state) {
    return [
      state.today,
      ...Object.values(state.results).flatMap((result) => [
        result.report, result.error, result.outdated, result.checking,
      ]),
    ];
  }

  bankMountBehind(mount) {
    return Boolean(mount) && mount.unloaded !== true &&
      !reportDisplayKeyEquals(mount.seen, this.bankMountDisplayKey(this.bankMountState(mount)));
  }

  // Tells only the mounts whose view shows something else now.
  bankNotify(options = {}) {
    if (this.bankDataActive === false || ![...this.bankMountsStore()].some((mount) => this.bankMountBehind(mount))) {
      return;
    }
    reportRecheckRunLane(this, "bank-report-notify", () => {
      if (this.bankDataActive === false) return;
      for (const mount of [...this.bankMountsStore()]) {
        if (this.bankMountBehind(mount)) this.bankTellMount(mount);
      }
    }, options.bypass === true);
  }

  // `stale` and `refreshing` stay exact for code that writes from a report.
  // Views paint from `outdated` and `checking`.
  bankMountState(mount) {
    const results = {};
    let stale = false;
    let outdated = false;
    let checking = false;
    let error = null;
    for (const entry of mount.keys || []) {
      const cached = this.bankCacheGet(entry.key);
      const flight = this.bankFlightsStore().get(entry.key);
      results[entry.key] = reportDisplayState({
        report: cached ? cached.report : null,
        fetchedAt: cached ? cached.fetchedAt : null,
        stale: Boolean(
          cached && (
            (cached.generation || 0) < (this.bankVaultGeneration || 0) ||
            (this.bankLatestStore().get(entry.key) || 0) > (cached.generation || 0)
          ),
        ),
        error: this.bankFetchErrorsStore().get(entry.key) || null,
        refreshing: Boolean(flight),
        args: entry.args,
      });
      stale = stale || results[entry.key].stale;
      outdated = outdated || results[entry.key].outdated;
      checking = checking || results[entry.key].checking;
    }
    return {
      results,
      stale,
      outdated,
      checking,
      error,
      generation: this.bankVaultGeneration || 0,
      today: this.bankLocalDay || bankLocalDate(),
    };
  }

  apiBankSubscribe(spec, subscriber) {
    if (typeof subscriber !== "function" || this.bankDataActive === false) {
      return () => {};
    }
    const fetches = this.bankFetchesFor(spec);
    const keys = fetches.map((options) => {
      const args = bankBuildArgs(options);
      return { options, args, key: bankCacheKey(args) };
    });
    const mount = { spec, subscriber, keys, seen: null, unloaded: false };
    // An opening view shows the last good report and asks at once, but only for
    // what needs a read. It asks first, so its first paint knows that it loads.
    for (const entry of keys) {
      if (this.bankKeyNeedsRead(entry.key)) {
        void this.apiBankFetch({ ...entry.options, quiet: this.bankCacheStore().has(entry.key) });
      }
    }
    this.bankMountsStore().add(mount);
    this.bankTellMount(mount);
    return () => {
      mount.unloaded = true;
      this.bankMountsStore().delete(mount);
    };
  }

  // Vault events pass `passive`: they mark every report out of date and wait
  // for the writes to go quiet. A direct call follows Bob's own bank action, so
  // every view hears at once.
  apiBankInvalidate(reason = "manual", options = {}) {
    if (this.bankDataActive === false) {
      return;
    }
    this.bankVaultGeneration = (this.bankVaultGeneration || 0) + 1;
    this.bankInvalidationReason = String(reason || "vault");
    if (options?.passive === true) {
      this.bankNotify();
      this.bankScheduleRevalidate("write");
      return;
    }
    for (const mount of [...this.bankMountsStore()]) this.bankTellMount(mount);
    this.bankScheduleRevalidate("prompt");
  }

  apiBankMonthPaths() {
    try {
      const files = this.app && this.app.vault && typeof this.app.vault.getMarkdownFiles === "function"
        ? this.app.vault.getMarkdownFiles()
        : [];
      return bankDiscoverMonthPaths(files);
    } catch (error) {
      return [];
    }
  }

  bankApi() {
    return Object.freeze({
      version: 3,
      fetch: (options) => this.apiBankFetch(options),
      refresh: (options) => this.apiBankRefresh(options),
      subscribe: (spec, subscriber) => this.apiBankSubscribe(spec, subscriber),
      invalidate: (reason) => this.apiBankInvalidate(reason),
      monthPaths: () => this.apiBankMonthPaths(),
      locateHeading: (source, month, date) => bankLocateDayHeading(source, month, date),
      recognize: (path, source, line) => bankRecognizeRow(path, source, line),
      ...(typeof this.apiBankActions === "function" ? this.apiBankActions() : {}),
    });
  }

  bankRevalidateWaiting() {
    return this.bankRevalidateTimer !== null && this.bankRevalidateTimer !== undefined;
  }

  bankCancelRevalidate() {
    this.bankClearTimeout(this.bankRevalidateTimer);
    this.bankRevalidateTimer = null;
    this.bankRevalidatePlan = null;
  }

  // `cause` is "write", "switch", "focus", or "prompt", as in 240x.
  bankScheduleRevalidate(cause = "prompt") {
    if (this.bankDataActive === false || this.bankMountsStore().size === 0) {
      return;
    }
    if (cause === "switch" && ![...this.bankMountedEntries().keys()].some((key) => this.bankKeyNeedsRead(key))) {
      return;
    }
    const now = this.bankNow();
    const plan = reportRecheckNextPlan(
      this.bankRevalidateWaiting() ? this.bankRevalidatePlan : null,
      cause,
      now,
      BANK_REVALIDATE_DEBOUNCE_MS,
    );
    if (!plan) {
      return;
    }
    this.bankClearTimeout(this.bankRevalidateTimer);
    this.bankRevalidatePlan = plan;
    this.bankRevalidateTimer = this.bankSetTimeout(() => {
      this.bankCancelRevalidate();
      if (plan.prompt) this.bankRevalidateMounts({ force: plan.force });
      else this.bankRecheckInLane([...this.bankMountedEntries().keys()], plan.force);
    }, Math.max(0, plan.dueAt - now));
  }

  bankReadEntry(entry, options = {}) {
    void this.apiBankFetch({
      ...entry.options,
      ...options,
      force: true,
      requiredGeneration: this.bankVaultGeneration || 0,
    });
  }

  // Somebody waits for these reads, so they start now.
  bankRevalidateMounts(options = {}) {
    if (this.bankDataActive === false) {
      return;
    }
    for (const [key, entry] of this.bankMountedEntries()) {
      const covered = (this.bankFlightsStore().get(key)?.generation ?? -1) >= (this.bankVaultGeneration || 0);
      if (this.bankKeyNeedsRead(key) || (options.force === true && !covered)) this.bankReadEntry(entry);
    }
  }

  // Reads nobody waits for start when the writes around them settle. A key
  // whose read is still running is left to `bankFollowUp`.
  bankRecheckInLane(keys, force = false) {
    if (!(this.bankLaneKeys instanceof Map)) this.bankLaneKeys = new Map();
    for (const key of keys) {
      this.bankLaneKeys.set(key, force || this.bankLaneKeys.get(key) === true);
    }
    reportRecheckRunLane(this, "bank-report-fetch", () => {
      const queued = this.bankLaneKeys;
      this.bankLaneKeys = new Map();
      if (this.bankDataActive === false) return;
      for (const [key, entry] of this.bankMountedEntries()) {
        if (!queued.has(key) || this.bankFlightsStore().has(key)) continue;
        if (queued.get(key) || this.bankKeyNeedsRead(key)) this.bankReadEntry(entry, { passive: true });
      }
    }, false);
  }

  bankHandleFileEvent(file, oldPath) {
    const path = bankNormalizePath(file);
    const prev = oldPath ? bankNormalizePath(oldPath) : "";
    const current = bankRelevantPath(file);
    const previous = oldPath ? bankRelevantPath(oldPath) : false;
    const targets = this.bankMarkFlagTargets instanceof Set ? this.bankMarkFlagTargets : null;
    const hitsFlagTarget = Boolean(targets && ((path && targets.has(path)) || (prev && targets.has(prev))));
    if (!current && !previous && !hitsFlagTarget) {
      return;
    }
    const own = this.bankConfigUpdateOwnPaths instanceof Set ? this.bankConfigUpdateOwnPaths : null;
    if (own) {
      if ((path && own.has(path)) || (prev && own.has(prev))) {
        return;
      }
    }
    if (hitsFlagTarget && !current && !previous) {
      this.apiBankInvalidate("flag-target", { passive: true });
      return;
    }
    this.apiBankInvalidate("vault", { passive: true });
    // The cards also paint day headings, the month list, and the hub color
    // from the notes. The report may not change with them.
    if (typeof this.bankCardsRefreshNoteFacts === "function") {
      reportRecheckRunLane(this, "bank-note-facts", () => this.bankCardsRefreshNoteFacts(), false);
    }
  }

  bankRefreshRollover(now = new Date()) {
    const day = bankLocalDate(now);
    if (!day) {
      return false;
    }
    if (this.bankLocalDay === null || this.bankLocalDay === undefined) {
      this.bankLocalDay = day;
      return false;
    }
    if (this.bankLocalDay === day) {
      return false;
    }
    this.bankLocalDay = day;
    this.apiBankInvalidate("local-date-rollover", { passive: true });
    return true;
  }

  setupBankData() {
    this.bankDataActive = true;
    this.bankDataEpoch = (this.bankDataEpoch || 0) + 1;
    this.bankVaultGeneration = 0;
    this.bankCache = new Map();
    this.bankMounts = new Set();
    this.bankFlights = new Map();
    this.bankPendingFetches = new Map();
    this.bankLatestGeneration = new Map();
    this.bankFetchErrors = new Map();
    this.bankRevalidateTimer = null;
    this.bankRevalidatePlan = null;
    this.bankLaneKeys = new Map();
    this.bankRolloverTimer = null;
    this.bankLocalDay = bankLocalDate();
    this.bankConfigUpdateOwnPaths = new Set();
    this.bankConfigUpdateFlight = null;
    this.bankConfigUpdateBusy = false;
    if (typeof this.setupBankConfigUpdate === "function") {
      this.setupBankConfigUpdate();
    }
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        this.registerEvent(metadataCache.on("changed", (file) => this.bankHandleFileEvent(file)));
      }
    } catch (error) {
      // Metadata-cache revalidation is best-effort.
    }
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function") {
        // The bank preference journal is under the hidden `.bob` directory;
        // do not rely on vault events for it. Focus and visibility revalidation
        // below refreshes subscriptions after another host changes that journal.
        for (const event of ["create", "modify", "delete", "rename"]) {
          this.registerEvent(vault.on(event, (file, oldPath) => this.bankHandleFileEvent(file, oldPath)));
        }
      }
    } catch (error) {
      // Vault revalidation is best-effort.
    }
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function") {
        this.registerEvent(workspace.on("active-leaf-change", () => this.bankScheduleRevalidate("switch")));
        this.registerEvent(workspace.on("file-open", () => this.bankScheduleRevalidate("switch")));
      }
    } catch (error) {
      // Focused-leaf revalidation is best-effort.
    }
    try {
      if (typeof this.registerDomEvent === "function" && typeof window !== "undefined" && window) {
        this.registerDomEvent(window, "focus", () => this.bankScheduleRevalidate("focus"));
        if (typeof document !== "undefined" && document) {
          this.registerDomEvent(document, "visibilitychange", () => {
            if (document.visibilityState === "visible") {
              this.bankScheduleRevalidate("focus");
            }
          });
        }
      }
    } catch (error) {
      // Focus and visibility are best-effort.
    }
    try {
      if (typeof this.subscribeMinuteTick === "function") {
        if (!this.minuteTickerSubs?.has("bank-rollover")) {
          this.subscribeMinuteTick("bank-rollover", (now) => {
            try {
              this.bankRefreshRollover(now instanceof Date ? now : new Date());
            } catch (error) {
              // Rollover is best-effort.
            }
          });
        }
        this.bankRolloverTimer = this.minuteTickerTimer ?? null;
      }
    } catch (error) {
      this.bankRolloverTimer = null;
    }
  }

  teardownBankData() {
    this.bankDataActive = false;
    this.bankDataEpoch = (this.bankDataEpoch || 0) + 1;
    this.bankCancelRevalidate();
    this.bankLaneKeys = new Map();
    try {
      if (typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick("bank-rollover");
      }
    } catch (error) {
      // Unsubscribe is best-effort.
    }
    this.bankRolloverTimer = null;
    this.bankLocalDay = null;
    this.bankVaultGeneration = 0;
    if (typeof this.teardownBankConfigUpdate === "function") {
      this.teardownBankConfigUpdate();
    }
    this.bankConfigUpdateBusy = false;
    this.bankConfigUpdateFlight = null;
    if (this.bankConfigUpdateOwnPaths instanceof Set) {
      this.bankConfigUpdateOwnPaths.clear();
    }
    if (this.bankMounts instanceof Set) {
      for (const mount of this.bankMounts) {
        if (mount) {
          mount.unloaded = true;
        }
      }
      this.bankMounts.clear();
    }
    if (this.bankCache instanceof Map) {
      this.bankCache.clear();
    }
    if (this.bankFlights instanceof Map) {
      this.bankFlights.clear();
    }
    if (this.bankPendingFetches instanceof Map) {
      for (const [key, pending] of this.bankPendingFetches) {
        const result = this.bankUnloadedResult(key);
        for (const waiter of pending.waiters || []) {
          try {
            waiter(result);
          } catch (error) {
            // Unload delivery is best-effort.
          }
        }
      }
      this.bankPendingFetches.clear();
    }
    if (this.bankLatestGeneration instanceof Map) {
      this.bankLatestGeneration.clear();
    }
    if (this.bankFetchErrors instanceof Map) this.bankFetchErrors.clear();
  }
}
