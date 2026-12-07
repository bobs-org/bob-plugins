// `api.refReparent` v1: reference residence changes through bob
// (reparent-service phase of plan:202612/ref_reparent_obsidian_gestures.md).
// `api.refReparent(notePath, route, { dryRun })` runs the landed single
// form `bob ref reparent <notePath> <route> -f json` (`-d` previews) with
// the resolved bob binary and the vault environment, the way
// `api.taskMerge` runs `bob task merge`. Desktop-only: elsewhere every call
// resolves `desktop_only` and spawns nothing.
//
// Availability rides the per-bob-path capability cache in 298v: the same
// lifecycle `bob __catalog` probe settles `props_ref_reparent_v1`, and a
// reference note's `props show` report is positive-only evidence.
// `available()` is synchronous and never spawns.
//
// Residence candidates come from one cached, explicit-open
// `bob capture-targets -f json` load. Ranking and filtering the cached
// rows (`rows`) is pure and never spawns bob; bob's dry run stays the
// authority for blocked destinations and every other refusal.
class BobLedgerToolsRefReparentMixin {
  refReparentApi() {
    if (!this.refReparentApiValue) {
      const plugin = this;
      // Callable namespace: the function is the single-reference API and
      // its members carry the version, availability, and candidate model.
      const refReparent = (notePath, route, options) => plugin.apiRefReparent(notePath, route, options);
      Object.assign(refReparent, {
        version: REF_REPARENT_API_VERSION,
        capability: REF_REPARENT_CAPABILITY,
        available: () => plugin.refReparentAvailability(),
        probe: () => plugin.refReparentProbeCapability(),
        preview: (notePath, route) => plugin.apiRefReparent(notePath, route, { dryRun: true }),
        apply: (notePath, route) => plugin.apiRefReparent(notePath, route, { dryRun: false }),
        candidates: (options) => plugin.refReparentLoadCandidates(options),
        candidatesSnapshot: () => plugin.refReparentCandidatesSnapshot(),
        invalidateCandidates: () => plugin.refReparentInvalidateCandidates(),
        rows: (snapshot, options) => refReparentCandidateRows(snapshot, options),
        describe: (result) => refReparentDescribe(result),
      });
      this.refReparentApiValue = Object.freeze(refReparent);
    }
    return this.refReparentApiValue;
  }

  refReparentIsDesktop() {
    try {
      return typeof Platform !== "undefined" && Platform && Platform.isDesktopApp === true;
    } catch (_error) {
      return false;
    }
  }

  refReparentBobKey() {
    try {
      if (typeof this.propertyCapabilityCurrentBobKey === "function") return this.propertyCapabilityCurrentBobKey();
      const resolved = typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : null;
      return propertyCapabilityBobKey(resolved);
    } catch (_error) {
      return "path:bob";
    }
  }

  // One spawn boundary for reparent and candidate reads. Tests inject
  // `execFile` / `resolved` through spawnOptions, exercising the real
  // bobSpawnJson wrapper.
  refReparentSpawn(args, decoder, label, timeout, spawnOptions = {}) {
    const injected = spawnOptions && typeof spawnOptions === "object" ? spawnOptions : {};
    return bobSpawnJson(args, decoder, {
      execFile: injected.execFile,
      resolved: injected.resolved,
      tried: injected.tried,
      commandLabel: label,
      resolveBobPath: () =>
        typeof this.apiStatsBobPath === "function"
          ? this.apiStatsBobPath()
          : { path: "bob", source: "path" },
      getVaultPath: () => (typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null),
      timeout,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  // --- Capability ---

  // Settle the reparent slot from one catalog outcome. Called by 298v's
  // contract settle after its stale/superseded/path-changed checks, so a
  // response from another binary never reaches this entry. Failures leave
  // a confirmed slot alone.
  refReparentCapabilitySettleCatalog(entry, outcome) {
    try {
      if (!entry || typeof entry !== "object") return "error";
      const classified = refReparentClassifyCatalogOutcome(outcome);
      if (!Number.isInteger(entry.refReparentAttempts)) entry.refReparentAttempts = 0;
      if (classified.status === "confirmed") {
        entry.refReparent = "confirmed";
        return "confirmed";
      }
      entry.refReparentAttempts += 1;
      if (classified.status === "absent") {
        entry.refReparent = "absent";
        return "absent";
      }
      if (entry.refReparent !== "confirmed") entry.refReparent = "unconfirmed";
      return entry.refReparent;
    } catch (_error) {
      return "error";
    }
  }

  // True when the reparent slot no longer needs catalog probes: confirmed,
  // or absent/unconfirmed after the bounded attempts. An explicit `probe()`
  // resets the bound so an upgraded binary is found without a reload.
  refReparentCapabilitySettled(entry) {
    try {
      if (!entry || typeof entry !== "object") return false;
      if (entry.refReparent === "confirmed") return true;
      return (entry.refReparent === "absent" || entry.refReparent === "unconfirmed")
        && Number.isInteger(entry.refReparentAttempts)
        && entry.refReparentAttempts >= PROPERTY_CAPABILITY_MAX_PROBE_ATTEMPTS;
    } catch (_error) {
      return false;
    }
  }

  // Synchronous availability for navigation and card routing. Reads only
  // the per-bob-path cache; never spawns. `available` is true only for a
  // confirmed `props_ref_reparent_v1` on the current bob path.
  refReparentAvailability() {
    try {
      if (!this.refReparentIsDesktop()) {
        return { available: false, status: "desktop_only", message: REF_REPARENT_MOBILE_MESSAGE, key: "" };
      }
      const state = typeof this.propertyCapabilityState === "function" ? this.propertyCapabilityState() : null;
      const status = state && typeof state.refReparent === "string" ? state.refReparent : "unknown";
      const key = state && typeof state.key === "string" ? state.key : this.refReparentBobKey();
      if (status === "confirmed") return { available: true, status, message: "", key };
      if (status === "absent") return { available: false, status, message: REF_REPARENT_UPDATE_BOB_MESSAGE, key };
      return { available: false, status, message: "Checking whether bob can change where references live.", key };
    } catch (_error) {
      return { available: false, status: "unknown", message: "", key: "" };
    }
  }

  // Explicit-gesture probe: resets the bounded retry budget on an
  // unconfirmed or absent slot and schedules the shared catalog probe.
  // Resolves to the availability after that probe settles.
  async refReparentProbeCapability(spawnOptions = {}) {
    try {
      if (!this.refReparentIsDesktop()) return this.refReparentAvailability();
      if (typeof this.propertyCapabilityEntry === "function") {
        const ensured = this.propertyCapabilityEntry();
        const entry = ensured && ensured.entry;
        if (entry && entry.refReparent !== "confirmed") entry.refReparentAttempts = 0;
      }
      if (typeof this.schedulePropertyCapabilityContractProbe === "function") {
        this.schedulePropertyCapabilityContractProbe("ref-reparent", spawnOptions);
      }
      const flight = this.propertyCapabilityContractFlight;
      if (flight && flight.promise && typeof flight.promise.then === "function") {
        // Settlement is chained on the flight before this continuation.
        await flight.promise.then(() => undefined, () => undefined);
      }
    } catch (_error) {
      // Availability below reports whatever the cache holds.
    }
    return this.refReparentAvailability();
  }

  // --- Reparent ---

  async apiRefReparent(notePath, route, options = {}, spawnOptions = {}) {
    const opts = options && typeof options === "object" ? options : {};
    const dryRun = opts.dryRun === true;
    const context = { dryRun, notePath: refReparentNotePath(notePath), route: refReparentRouteOf(route) };
    try {
      if (!this.refReparentIsDesktop()) {
        return refReparentLocalResult("unavailable", "desktop_only", REF_REPARENT_MOBILE_MESSAGE, context);
      }
      const built = refReparentArgs(notePath, route, { dryRun });
      if (!built.ok) return refReparentLocalResult("invalid", built.code, built.message, context);
      const availability = this.refReparentAvailability();
      if (availability.status === "absent") {
        return refReparentLocalResult("unavailable", "unsupported", REF_REPARENT_UPDATE_BOB_MESSAGE, context);
      }
      if (!dryRun) {
        if (!(this.refReparentApplying instanceof Set)) this.refReparentApplying = new Set();
        if (this.refReparentApplying.has(built.notePath)) {
          return refReparentLocalResult("busy", "busy", "A move for this reference is already running.", context);
        }
        this.refReparentApplying.add(built.notePath);
      }
      let outcome = null;
      try {
        outcome = await this.refReparentSpawn(
          built.args,
          refReparentCaptureOutput,
          REF_REPARENT_LABEL,
          dryRun ? REF_REPARENT_PREVIEW_TIMEOUT_MS : REF_REPARENT_APPLY_TIMEOUT_MS,
          spawnOptions,
        );
      } finally {
        if (!dryRun && this.refReparentApplying instanceof Set) this.refReparentApplying.delete(built.notePath);
      }
      const result = refReparentClassify(outcome, context);
      if (result.refresh) this.refReparentInvalidateCandidates();
      return result;
    } catch (_error) {
      return refReparentClassify(null, context);
    }
  }

  // --- Residence candidates ---

  refReparentCandidatesSnapshot() {
    try {
      const cache = this.refReparentCandidateCache;
      const key = this.refReparentBobKey();
      const loading = Boolean(this.refReparentCandidateFlight && this.refReparentCandidateFlight.key === key);
      if (!this.refReparentIsDesktop()) {
        return { status: "unavailable", targets: [], all: [], error: { code: "desktop_only", message: REF_REPARENT_MOBILE_MESSAGE }, fetchedAt: 0, stale: false, loading: false, key: "" };
      }
      if (!cache || cache.key !== key) {
        return { status: loading ? "loading" : "cold", targets: [], all: [], error: null, fetchedAt: 0, stale: false, loading, key };
      }
      const now = Date.now();
      const stale = cache.invalidated === true || !(now - cache.fetchedAt < REF_REPARENT_CANDIDATE_TTL_MS);
      const status = cache.fetchedAt > 0 ? "ready" : (loading ? "loading" : "error");
      return {
        status,
        targets: cache.targets.slice(),
        all: cache.all.slice(),
        error: cache.error || null,
        fetchedAt: cache.fetchedAt,
        stale,
        loading,
        key,
      };
    } catch (_error) {
      return { status: "error", targets: [], all: [], error: { code: "failed", message: "Residence candidates are unavailable." }, fetchedAt: 0, stale: false, loading: false, key: "" };
    }
  }

  // Mark the cache stale without spawning; the next explicit open reloads.
  refReparentInvalidateCandidates() {
    try {
      if (this.refReparentCandidateCache) this.refReparentCandidateCache.invalidated = true;
    } catch (_error) {
      // Best-effort.
    }
  }

  // Explicit-open loader: reuses a fresh cache for the current bob path,
  // otherwise runs one `bob capture-targets -f json` per bob path at a time.
  // A failed reload keeps the last good rows and records the error. Results
  // from a torn-down session or a different bob path are discarded.
  refReparentLoadCandidates(options = {}, spawnOptions = {}) {
    try {
      const opts = options && typeof options === "object" ? options : {};
      if (!this.refReparentIsDesktop()) return Promise.resolve(this.refReparentCandidatesSnapshot());
      const key = this.refReparentBobKey();
      const snapshot = this.refReparentCandidatesSnapshot();
      if (!opts.force && snapshot.status === "ready" && !snapshot.stale) return Promise.resolve(snapshot);
      const existing = this.refReparentCandidateFlight;
      if (existing && existing.key === key) return existing.promise;
      const epoch = this.refReparentCandidateEpoch || 0;
      const flight = { key, epoch, promise: null };
      this.refReparentCandidateFlight = flight;
      flight.promise = Promise.resolve()
        .then(() => this.refReparentSpawn(
          refReparentCandidateArgs(),
          refReparentDecodeTargets,
          "bob capture-targets",
          REF_REPARENT_PREVIEW_TIMEOUT_MS,
          spawnOptions,
        ))
        .then((outcome) => {
          this.refReparentSettleCandidates(flight, outcome);
          return this.refReparentCandidatesSnapshot();
        }, () => {
          this.refReparentSettleCandidates(flight, { ok: false, code: "failed", message: "bob capture-targets failed." });
          return this.refReparentCandidatesSnapshot();
        });
      return flight.promise;
    } catch (_error) {
      return Promise.resolve(this.refReparentCandidatesSnapshot());
    }
  }

  refReparentSettleCandidates(flight, outcome) {
    try {
      if (this.refReparentCandidateFlight === flight) this.refReparentCandidateFlight = null;
      if ((this.refReparentCandidateEpoch || 0) !== flight.epoch) return "stale";
      if (flight.key !== this.refReparentBobKey()) return "path-changed";
      const previous = this.refReparentCandidateCache && this.refReparentCandidateCache.key === flight.key
        ? this.refReparentCandidateCache
        : null;
      if (outcome && outcome.ok === true && outcome.report) {
        const { all, targets } = refReparentCandidatesFromReport(outcome.report);
        this.refReparentCandidateCache = { key: flight.key, all, targets, fetchedAt: Date.now(), invalidated: false, error: null };
        return "ready";
      }
      const error = {
        code: outcome && typeof outcome.code === "string" && outcome.code ? outcome.code : "failed",
        message: outcome && typeof outcome.message === "string" && outcome.message ? outcome.message : "bob capture-targets failed.",
      };
      this.refReparentCandidateCache = previous
        ? { ...previous, error }
        : { key: flight.key, all: [], targets: [], fetchedAt: 0, invalidated: true, error };
      return "error";
    } catch (_error) {
      return "error";
    }
  }

  teardownRefReparent() {
    this.refReparentCandidateEpoch = (this.refReparentCandidateEpoch || 0) + 1;
    this.refReparentCandidateFlight = null;
    this.refReparentCandidateCache = null;
    this.refReparentApplying = new Set();
  }
}
