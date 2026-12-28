class BobLedgerToolsFreshnessMemoMixin {
  freshnessEnsureNoteCache() {
    if (!(this.freshnessNoteCache instanceof Map)) {
      this.freshnessNoteCache = new Map();
    }
    if (!(this.freshnessIdentityFacts instanceof Map)) {
      this.freshnessIdentityFacts = new Map();
    }
    return this.freshnessNoteCache;
  }

  freshnessClearNoteCache() {
    if (this.freshnessNoteCache instanceof Map) {
      this.freshnessNoteCache.clear();
    } else {
      this.freshnessNoteCache = new Map();
    }
    if (this.freshnessIdentityFacts instanceof Map) {
      this.freshnessIdentityFacts.clear();
    } else {
      this.freshnessIdentityFacts = new Map();
    }
    this.freshnessNoteCacheEpoch = null;
  }

  freshnessInvalidateNotePath(file, fallback) {
    const path = freshnessPathFromVaultRef(file, fallback);
    if (!path) {
      return false;
    }
    const cache = this.freshnessEnsureNoteCache();
    const had = cache.delete(path);
    this.freshnessNoteCacheGen = (this.freshnessNoteCacheGen || 0) + 1;
    return had;
  }

  setupFreshnessNoteCacheInvalidation() {
    this.freshnessEnsureNoteCache();
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.on !== "function") {
      return;
    }
    if (typeof this.registerEvent !== "function") {
      return;
    }
    try {
      this.registerEvent(
        vault.on("create", (file) => {
          this.freshnessInvalidateNotePath(file);
        }),
      );
      this.registerEvent(
        vault.on("modify", (file) => {
          this.freshnessInvalidateNotePath(file);
        }),
      );
      this.registerEvent(
        vault.on("delete", (file) => {
          this.freshnessInvalidateNotePath(file);
        }),
      );
      this.registerEvent(
        vault.on("rename", (file, oldPath) => {
          this.freshnessInvalidateNotePath(oldPath);
          this.freshnessInvalidateNotePath(file);
        }),
      );
    } catch (error) {
      // Older harnesses omit vault events; the Tasks generation still
      // drives rebuilds.
    }
  }

  freshnessEvaluateNoteTasks(entries, context, dateText, config) {
    const rows = [];
    const fullEvaluated = [];
    for (const entry of entries) {
      const row = freshnessRowFromTask(entry.task, entry.index, context);
      rows.push(row);
      try {
        fullEvaluated.push(freshnessEvaluate(row, dateText, config));
      } catch (error) {
        fullEvaluated.push(undefined);
      }
    }
    return { rows, fullEvaluated };
  }

  freshnessSliceNoteLimit() {
    const value = Number(this.freshnessSliceNoteBound);
    return Number.isFinite(value) && value >= 1 ? value : 8;
  }

  freshnessSliceTaskLimit() {
    const value = Number(this.freshnessSliceTaskBound);
    return Number.isFinite(value) && value >= 1 ? value : 160;
  }

  freshnessSliceTimeLimitMs() {
    const value = Number(this.freshnessSliceTimeBudgetMs);
    return Number.isFinite(value) && value >= 0 ? value : 8;
  }

  freshnessMemoInputsFromParts(tasks, dateText, snapshot, todayStamp) {
    return {
      tasks,
      dateText,
      snapshot,
      configKey: JSON.stringify([snapshot.config, snapshot.invalid]),
      todayStamp: typeof todayStamp === "string" ? todayStamp : null,
      tasksGen: this.freshnessTasksGen || 0,
      noteCacheGen: this.freshnessNoteCacheGen || 0,
      frontGen: this.freshnessFrontGen || 0,
      mailGen: this.freshnessMailGen || 0,
      agentGen: this.freshnessAgentGen || 0,
    };
  }

  freshnessMemoCreateJob(inputs) {
    const list = Array.isArray(inputs.tasks) ? inputs.tasks : [];
    const todayDay = freshnessDayNumberForDateText(inputs.dateText);
    const context = this.freshnessContextFor(list, inputs.dateText, todayDay);
    const groups = freshnessGroupTasksByPath(list);
    return {
      inputs,
      list,
      todayDay,
      context,
      groups,
      paths: Array.from(groups.keys()),
      signatures: new Map(),
      identities: [],
      unrepresentable: false,
      signIndex: 0,
      dirtyPaths: [],
      dirtyIndex: 0,
      seededCache: false,
      nextCache: new Map(),
      rows: new Array(list.length),
      fullEvaluated: new Array(list.length),
      phase: "sign",
      sliceCount: 0,
      maxNotesInSlice: 0,
      maxTasksInSlice: 0,
      cancelled: false,
      memo: null,
      publications: 0,
    };
  }

  freshnessMemoWriteNote(job, path, entries, signed, built) {
    for (let local = 0; local < entries.length; local += 1) {
      const globalIndex = entries[local].index;
      job.rows[globalIndex] = built.rows[local];
      job.fullEvaluated[globalIndex] = built.fullEvaluated[local];
    }
    job.nextCache.set(path, {
      signature: signed ? signed.key : "",
      rows: built.rows,
      fullEvaluated: built.fullEvaluated,
      tokens: signed && Array.isArray(signed.tokens) ? signed.tokens : [],
      identities:
        signed && Array.isArray(signed.identities) ? signed.identities : [],
    });
  }

  freshnessMemoLookupCache(job, path) {
    if (job.nextCache instanceof Map && job.nextCache.has(path)) {
      return job.nextCache.get(path);
    }
    const live = this.freshnessEnsureNoteCache();
    return live instanceof Map ? live.get(path) : undefined;
  }

  freshnessMemoComputeDirty(job) {
    if (job.unrepresentable) {
      this.freshnessClearNoteCache();
      job.dirtyPaths = job.paths.slice();
      return;
    }
    const live = this.freshnessEnsureNoteCache();
    const cache = new Map(live instanceof Map ? live : []);
    if (job.nextCache instanceof Map) {
      for (const [path, entry] of job.nextCache) {
        cache.set(path, entry);
      }
    }
    const changedIdentities = freshnessChangedIdentityKeys(
      this.freshnessIdentityFacts,
      job.identities,
    );
    const dirty = new Set();
    for (const [path, cached] of cache) {
      if (freshnessNoteDependsOnIdentities(cached, changedIdentities)) {
        dirty.add(path);
      }
    }
    for (const [path, signed] of job.signatures) {
      const cached = cache.get(path);
      const entries = job.groups.get(path) || [];
      if (
        !cached ||
        cached.signature !== signed.key ||
        dirty.has(path) ||
        !Array.isArray(cached.rows) ||
        cached.rows.length !== entries.length ||
        !Array.isArray(cached.fullEvaluated) ||
        cached.fullEvaluated.length !== entries.length
      ) {
        dirty.add(path);
      }
    }
    job.dirtyPaths = job.paths.filter((path) => dirty.has(path));
  }

  freshnessMemoSeedCleanNotes(job) {
    const dirty = new Set(job.dirtyPaths);
    for (const [path, entries] of job.groups) {
      if (dirty.has(path) || job.unrepresentable) {
        continue;
      }
      const signed = job.signatures.get(path);
      const cached = this.freshnessMemoLookupCache(job, path);
      if (!cached || !signed || cached.signature !== signed.key) {
        continue;
      }
      this.freshnessMemoWriteNote(job, path, entries, signed, {
        rows: cached.rows,
        fullEvaluated: cached.fullEvaluated,
      });
    }
    job.seededCache = true;
  }

  // Where each note walks today (`freshnessGroupQueueByNote`). Answering a
  // row must not move its note, so the places outlive every memo rebuild
  // and start over only with a new day or a changed config.
  freshnessNotePlacesFor(dateText, configKey) {
    const held = this.freshnessNotePlaces;
    if (
      held &&
      held.places instanceof Map &&
      held.dateText === dateText &&
      held.configKey === configKey
    ) {
      return held.places;
    }
    const places = new Map();
    this.freshnessNotePlaces = { dateText, configKey, places };
    return places;
  }

  // The review groups that a row joins for what waits behind its links:
  // GMAIL, then REVIEW for the PENDING rows GMAIL left. Both read other notes,
  // which the per-note cache does not sign, so they are laid over evaluations
  // here and never cached. REF gathers the reading tasks those two leave, so
  // it comes last.
  freshnessRegroup(rows, evaluated, dateText) {
    const mailed = freshnessApplyGmailOverlays(
      rows,
      evaluated,
      (row) => this.gmailTasksWiresOf(row),
      dateText,
    );
    const returned = freshnessApplyReviewOverlays(rows, mailed, this.reviewLaneWaitingOf());
    return freshnessApplyRefOverlays(rows, returned);
  }

  freshnessMemoAssemble(job) {
    const snapshot = job.inputs.snapshot;
    const dateText = job.inputs.dateText;
    const rows = job.rows;
    const fullEvaluated = this.freshnessRegroup(rows, job.fullEvaluated, dateText);
    const list = job.list;
    this.freshnessNoteCache = job.nextCache;
    const identityFacts = new Map();
    for (const fact of job.identities) {
      if (fact && fact.key) {
        identityFacts.set(fact.key, fact);
      }
    }
    this.freshnessIdentityFacts = identityFacts;

    const queue = freshnessQueue(
      rows,
      dateText,
      snapshot.config,
      fullEvaluated,
      this.freshnessNotePlacesFor(dateText, job.inputs.configKey),
    );
    const counts = freshnessCounts(rows, dateText, snapshot.config, fullEvaluated);
    const lints = freshnessCollectLints(
      rows,
      dateText,
      snapshot.config,
      fullEvaluated,
    );
    const configLints = [];
    let configPath = "";
    if (
      (snapshot.config && snapshot.config.deprecatedStaleBudget) ||
      (snapshot.config &&
        Array.isArray(snapshot.config.stagesInvalid) &&
        snapshot.config.stagesInvalid.length > 0)
    ) {
      try {
        configPath =
          typeof planConfigPath === "function" ? planConfigPath() : "";
      } catch (error) {
        configPath = "";
      }
    }
    if (snapshot.config && snapshot.config.deprecatedStaleBudget) {
      configLints.push({
        code: "freshness_stale_daily_budget_deprecated",
        path: String(configPath || ""),
        line: null,
        message:
          FRESHNESS_LINT_MESSAGES[
            "freshness_stale_daily_budget_deprecated"
          ] || "freshness_stale_daily_budget_deprecated",
      });
    }
    for (const item of snapshot.config &&
    Array.isArray(snapshot.config.stagesInvalid)
      ? snapshot.config.stagesInvalid
      : []) {
      if (!item || typeof item.key !== "string" || typeof item.problem !== "string") {
        continue;
      }
      configLints.push({
        code: "freshness_stages_invalid",
        path: String(configPath || ""),
        line: null,
        message: freshnessStagesInvalidMessage(item),
      });
    }
    lints.unshift(...configLints);
    const rank = new Map(queue.map((entry, index) => [entry.key, index]));
    const indexByTask = new Map();
    for (let index = 0; index < list.length; index += 1) {
      const task = list[index];
      if (task && typeof task === "object" && !indexByTask.has(task)) {
        indexByTask.set(task, index);
      }
    }
    const keyCounts = new Map();
    for (const row of rows) {
      if (!row || typeof row !== "object") {
        continue;
      }
      const key = freshnessRowKey(row);
      keyCounts.set(key, (keyCounts.get(key) || 0) + 1);
    }
    const evaluatedByIndex = [];
    const evaluatedByKey = new Map();
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex];
      const evaluated = fullEvaluated[rowIndex];
      if (!row || !evaluated || typeof evaluated !== "object") {
        continue;
      }
      try {
        const entry = freshnessLookupFromEvaluated(evaluated);
        evaluatedByIndex[rowIndex] = entry;
        if (keyCounts.get(freshnessRowKey(row)) === 1) {
          evaluatedByKey.set(freshnessRowKey(row), entry);
        }
      } catch (error) {
        // One bad row never breaks the snapshot; lookups miss and use
        // the per-row fallback instead.
      }
    }
    return {
      tasks: job.inputs.tasks,
      dateText,
      frontGen: job.inputs.frontGen || 0,
      mailGen: job.inputs.mailGen || 0,
      agentGen: job.inputs.agentGen || 0,
      configKey: job.inputs.configKey,
      config: snapshot.config,
      invalid: snapshot.invalid,
      todayStamp: job.inputs.todayStamp,
      tasksGen: job.inputs.tasksGen || 0,
      noteCacheGen: job.inputs.noteCacheGen || 0,
      tasksAvailable: Array.isArray(job.inputs.tasks),
      rows,
      indexByTask,
      evaluatedByIndex,
      evaluatedByKey,
      evaluatedFullByIndex: fullEvaluated,
      queue,
      counts,
      lints,
      rank,
      dueKeys: queue.map((entry) => entry.key),
    };
  }

  freshnessMemoAdvanceJob(job, options = {}) {
    if (!job || job.cancelled || job.phase === "done") {
      return job;
    }
    const unbounded = options.unbounded === true;
    const noteBound = unbounded
      ? Number.POSITIVE_INFINITY
      : this.freshnessSliceNoteLimit();
    const taskBound = unbounded
      ? Number.POSITIVE_INFINITY
      : this.freshnessSliceTaskLimit();
    const timeBound = unbounded
      ? Number.POSITIVE_INFINITY
      : this.freshnessSliceTimeLimitMs();
    const nowFn =
      typeof this.freshnessSliceNow === "function"
        ? this.freshnessSliceNow
        : () =>
            typeof performance !== "undefined" &&
            performance &&
            typeof performance.now === "function"
              ? performance.now()
              : Date.now();
    const started = nowFn();
    let notes = 0;
    let tasks = 0;
    const measure = this.freshnessSliceMeasure;
    const mark =
      measure && typeof nowFn === "function"
        ? (label) => {
            if (!job.timings) {
              job.timings = { signMs: 0, evalMs: 0, assembleMs: 0 };
            }
            const elapsed = nowFn() - started;
            job.timings[label] = (job.timings[label] || 0) + elapsed;
          }
        : null;
    job.sliceCount += 1;
    const shouldStop = () => {
      if (notes === 0) {
        return false;
      }
      return (
        notes >= noteBound ||
        tasks >= taskBound ||
        nowFn() - started >= timeBound
      );
    };

    if (job.phase === "sign") {
      const signStarted = nowFn();
      while (job.signIndex < job.paths.length && !shouldStop()) {
        const path = job.paths[job.signIndex];
        const entries = job.groups.get(path) || [];
        const signed = freshnessNoteInputSignature(
          entries,
          job.context,
          job.list,
          path,
        );
        notes += 1;
        tasks += entries.length;
        job.signIndex += 1;
        if (!signed || signed.unrepresentable) {
          job.unrepresentable = true;
          job.signatures.clear();
          job.identities = [];
          job.signIndex = job.paths.length;
          break;
        }
        job.signatures.set(path, signed);
        if (Array.isArray(signed.identities)) {
          for (const identity of signed.identities) {
            job.identities.push(identity);
          }
        }
      }
      if (measure) {
        if (!job.timings) {
          job.timings = { signMs: 0, evalMs: 0, assembleMs: 0 };
        }
        job.timings.signMs += nowFn() - signStarted;
      }
      if (job.signIndex >= job.paths.length) {
        this.freshnessMemoComputeDirty(job);
        job.phase = "eval";
      }
    }

    if (job.phase === "eval" && !shouldStop()) {
      if (!job.seededCache) {
        this.freshnessMemoSeedCleanNotes(job);
      }
      const evalStarted = nowFn();
      while (job.dirtyIndex < job.dirtyPaths.length && !shouldStop()) {
        const path = job.dirtyPaths[job.dirtyIndex];
        const entries = job.groups.get(path) || [];
        const signed = job.signatures.get(path);
        const built = this.freshnessEvaluateNoteTasks(
          entries,
          job.context,
          job.inputs.dateText,
          job.inputs.snapshot.config,
        );
        notes += 1;
        tasks += entries.length;
        job.dirtyIndex += 1;
        this.freshnessMemoWriteNote(job, path, entries, signed, built);
      }
      if (measure) {
        if (!job.timings) {
          job.timings = { signMs: 0, evalMs: 0, assembleMs: 0 };
        }
        job.timings.evalMs += nowFn() - evalStarted;
      }
      if (job.dirtyIndex >= job.dirtyPaths.length) {
        job.phase = "assemble";
      }
    }

    if (job.phase === "assemble" && !shouldStop()) {
      const assembleStarted = nowFn();
      job.memo = this.freshnessMemoAssemble(job);
      if (measure) {
        if (!job.timings) {
          job.timings = { signMs: 0, evalMs: 0, assembleMs: 0 };
        }
        job.timings.assembleMs += nowFn() - assembleStarted;
      }
      job.phase = "done";
    }

    if (notes > job.maxNotesInSlice) {
      job.maxNotesInSlice = notes;
    }
    if (tasks > job.maxTasksInSlice) {
      job.maxTasksInSlice = tasks;
    }
    if (Array.isArray(this.freshnessSliceTrace)) {
      this.freshnessSliceTrace.push({
        phase: job.phase,
        notes,
        tasks,
      });
    }
    void mark;
    return job;
  }

  freshnessBuildMemo(tasks, dateText, snapshot, todayStamp) {
    const job = this.freshnessMemoCreateJob(
      this.freshnessMemoInputsFromParts(tasks, dateText, snapshot, todayStamp),
    );
    this.freshnessMemoAdvanceJob(job, { unbounded: true });
    return job.memo;
  }
}
