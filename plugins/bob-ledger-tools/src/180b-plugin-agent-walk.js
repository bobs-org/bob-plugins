// --- Agent walk runtime (api.agentWalk v1) ----------------------------------
// One frozen queue snapshot feeds the `a` attention mark, the footer panel,
// and navigation. It joins live Tasks with agent-note frontmatter from the
// metadata cache, and it never writes. The snapshot is rebuilt only after a
// Tasks update, a config change, or an agent-note change; a cursor move
// reuses the last one, stale or not, because the event that staled it has
// already scheduled a repaint. Agent chips and the Agents Dash have their own
// switches; neither affects the walk.
const AGENT_WALK_TICK_NAME = "agent-walk";
const AGENT_WALK_UNINDEXED = Object.freeze({ unindexed: true });

class BobLedgerToolsAgentWalkMixin {
  setupAgentWalk() {
    try {
      const metadataCache = this.app && this.app.metadataCache;
      const vault = this.app && this.app.vault;
      const workspace = this.app && this.app.workspace;
      const listen = (source, event, handler) => {
        if (!source || typeof source.on !== "function" || typeof this.registerEvent !== "function") return;
        this.registerEvent(source.on(event, (...args) => {
          try {
            handler(...args);
          } catch (error) {
            // One bad event never breaks the walk; the next one repairs it.
          }
        }));
      };
      listen(workspace, "obsidian-tasks-plugin:cache-update", () => this.agentWalkInvalidate());
      listen(metadataCache, "changed", (file) => {
        if (!this.agentWalkWatches(file)) return;
        this.agentWalkInvalidate();
        this.taskAgentsNotify();
      });
      // `resolved` follows every save, so it matters only while a linked note
      // is still waiting for its metadata. The footer that asks for the queue
      // is desktop only; the REVIEW lane asks everywhere.
      listen(metadataCache, "resolved", () => {
        this.reviewLaneSettle();
        const queueWaits = this.agentWalkLast && this.agentWalkLast.indexing > 0;
        const laneWaits = this.reviewLaneMemo && this.reviewLaneMemo.unindexed;
        if (queueWaits || laneWaits) this.agentWalkInvalidate();
        if (this.taskAgentsUnindexed) this.taskAgentsNotify();
      });
      for (const event of ["create", "delete", "rename"]) {
        listen(vault, event, (file, oldPath) => {
          const paths = [file && file.path, oldPath].filter((path) => typeof path === "string" && path);
          for (const path of paths) this.agentWalkFactsByPath.delete(path);
          const watched = paths.some((path) => this.agentWalkWatches(path));
          if (watched || paths.some((path) => !path.includes("/"))) this.agentWalkInvalidate();
          if (watched) this.taskAgentsNotify();
        });
      }
      const unsubscribe = this.subscribeMinuteTick(AGENT_WALK_TICK_NAME, () => this.agentWalkMinuteTick());
      if (typeof this.register === "function") this.register(unsubscribe);
    } catch (error) {
      // Best-effort: the queue still builds on demand.
    }
  }

  // Whether a path can change the queue: anything in the agents folder, or
  // the folder itself. Root notes matter too (`<album>.md` decides what
  // `<album>/tracks/` is), which the vault listener checks.
  agentWalkWatches(file) {
    const path = typeof file === "string" ? file : String(file && file.path || "");
    const folder = this.agentWalkFolder();
    return Boolean(path) && (`${path}/`.startsWith(`${folder}/`) || `${folder}/`.startsWith(`${path}/`));
  }

  agentWalkInvalidate() {
    this.agentWalkGeneration = (this.agentWalkGeneration || 0) + 1;
    this.scheduleFreshnessStatusBar();
    this.scheduleReviewLaneRefresh();
  }

  // Picks up a config edit within a minute, and moves the elapsed time along
  // while the `a` panel or a REVIEW row shows one.
  agentWalkMinuteTick() {
    try {
      const before = this.agentWalkConfig;
      const after = this.agentWalkRefreshConfig();
      const route = walkerFooterWalkMode(this);
      const review = this.freshnessFooterLastView;
      const showsAge = (!route.legacy && route.mode === "a") ||
        Boolean(review && review.current && review.current.tier === "in_review");
      if (after !== before || showsAge) this.scheduleFreshnessStatusBar();
    } catch (error) {
      // The next tick retries.
    }
  }

  // Re-stat the config. Returns the same object while the file is unchanged.
  agentWalkRefreshConfig() {
    const next = agentWalkConfigLive();
    const current = this.agentWalkConfig || null;
    if (!next || (current && current.key === next.key)) return current;
    if (!current || current.folder !== next.folder) this.agentWalkFactsByPath = new Map();
    this.agentWalkConfig = Object.freeze({ ...next, machines: this.agentMachines() });
    if (current) this.scheduleReviewLaneRefresh();
    return this.agentWalkConfig;
  }

  // The validated agents folder without a disk read once it is known. An
  // invalid config has no folder, so callers outside the walk get the default.
  agentWalkFolder() {
    const config = this.agentWalkConfig || this.agentWalkRefreshConfig();
    return config && config.ok ? config.folder : AGENT_WALK_DEFAULT_FOLDER;
  }

  // Facts for the exact note at `<linkPath>.md`; never a same-name note
  // elsewhere. While Obsidian reindexes that same file its cache entry can be
  // briefly gone, and only then do the last readable facts stand in.
  agentWalkFacts(linkPath, machines) {
    const path = `${linkPath}.md`;
    const known = this.agentWalkFactsByPath;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.path !== path || Array.isArray(file.children)) {
      known.delete(path);
      return null;
    }
    const cache = this.app.metadataCache.getFileCache(file);
    let facts = null;
    if (cache) {
      facts = agentNoteFactsFromFrontmatter(cache.frontmatter);
      if (!facts || facts.damaged) {
        known.delete(path);
        return null;
      }
      known.set(path, { file, facts });
    } else {
      const last = known.get(path);
      if (!last || last.file !== file) return AGENT_WALK_UNINDEXED;
      facts = last.facts;
    }
    return agentFactsWithMachine(facts, machines);
  }

  // The same note's facts for a decision Bob writes down: null unless the note
  // is there, indexed right now, undamaged, and in a state this version knows.
  // It neither uses nor changes the remembered facts.
  agentWalkFactsNow(linkPath) {
    const path = `${linkPath}.md`;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || file.path !== path || Array.isArray(file.children)) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    const facts = cache ? agentNoteFactsFromFrontmatter(cache.frontmatter) : null;
    if (!facts || facts.damaged) return null;
    return Object.prototype.hasOwnProperty.call(AGENT_CHIP_STATES, facts.state) ? facts : null;
  }

  // The queue: `{ available: true, entries, counts, tier, label, indexing }`,
  // or `{ available: false, reason }` with reason `tasks` (still loading),
  // `config` (plus Bob's `message`), or `error`. Always frozen; never throws.
  apiAgentWalkQueue() {
    const unavailable = (reason, extra) => {
      this.agentWalkMemo = null;
      this.agentWalkLast = Object.freeze({ available: false, reason, ...extra });
      return this.agentWalkLast;
    };
    try {
      const config = this.agentWalkConfig || this.agentWalkRefreshConfig();
      if (!config) return unavailable("error");
      if (!config.ok) return unavailable("config", { message: config.message });
      const tasks = planBlockTasks(this.app);
      const state = this.tasksCacheState();
      if (!Array.isArray(tasks) || (typeof state === "string" && state !== "Warm")) return unavailable("tasks");
      const generation = this.agentWalkGeneration || 0;
      const memo = this.agentWalkMemo;
      if (memo && memo.tasks === tasks && memo.config === config && memo.generation === generation) {
        return memo.result;
      }
      const facts = new Map();
      const vault = this.app.vault;
      const queue = agentWalkQueueFromTasks(tasks, (linkPath) => {
        if (!facts.has(linkPath)) facts.set(linkPath, this.agentWalkFacts(linkPath, config.machines));
        return facts.get(linkPath);
      }, {
        folder: config.folder,
        hasRootNote: (stem) => Boolean(vault.getAbstractFileByPath(`${stem}.md`)),
      });
      const result = Object.freeze({ available: true, ...queue });
      this.agentWalkMemo = { tasks, config, generation, result };
      this.agentWalkLast = result;
      return result;
    } catch (error) {
      return unavailable("error");
    }
  }

  // The snapshot for one footer paint. A data paint re-checks the config; a
  // cursor move only reads what the last paint left.
  agentWalkSnapshotForPaint(contextOnly) {
    try {
      if (contextOnly && this.agentWalkLast) return this.agentWalkLast;
      this.agentWalkRefreshConfig();
    } catch (error) {
      // The queue reports what it can with the config it has.
    }
    return this.apiAgentWalkQueue();
  }

  agentWalkApi() {
    return Object.freeze({
      version: 1,
      queue: () => this.apiAgentWalkQueue(),
    });
  }

  resetAgentWalk() {
    this.agentWalkGeneration = 0;
    this.agentWalkConfig = null;
    this.agentWalkMemo = null;
    this.agentWalkLast = null;
    this.agentWalkFactsByPath = new Map();
    this.resetReviewLane();
  }
}
