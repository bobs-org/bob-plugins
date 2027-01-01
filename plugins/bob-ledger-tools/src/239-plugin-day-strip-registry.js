// Day strip registry and refresh policy: the strip record set, the
// synchronous cache-first paint, the visible/dirty/aged re-run gate
// behind the shared single-flight queue, rollover, and the host setup
// and teardown wired from `setupStatsBlock` / `teardownStatsBlock`.
class BobLedgerToolsDayStripMixin {
  dayStripViewsStore() {
    if (!(this.dayStripViews instanceof Set)) {
      this.dayStripViews = new Set();
    }
    return this.dayStripViews;
  }

  // False on mobile and wherever `bob` cannot spawn. Never throws.
  dayStripCanSpawn() {
    try {
      if (this.dayStripSpawnDisabled === true) {
        return false;
      }
      if (
        typeof Platform !== "undefined" &&
        Platform &&
        Platform.isDesktopApp === false
      ) {
        return false;
      }
    } catch (error) {
      return false;
    }
    try {
      const childProcess = planRequireOptionalNodeModule("child_process");
      if (
        !childProcess ||
        typeof childProcess.execFile !== "function"
      ) {
        return false;
      }
    } catch (error) {
      return false;
    }
    return true;
  }

  // Local today behind a seam tests stub to simulate rollover. Never
  // throws.
  dayStripLocalNow() {
    try {
      return dayStripLocalToday(new Date());
    } catch (error) {
      return "";
    }
  }

  // Plan-block hosts, shared by every strip on this device. Vault
  // reads and writes never happen here. Never throws.
  setupDayStripHosts() {
    try {
      if (typeof this.dayStripLoadLaneView === "function") {
        this.dayStripLoadLaneView();
      }
    } catch (error) {
      // Lane-view load is best-effort.
    }
    try {
      if (typeof this.setupDayStripPlanHost === "function") {
        this.setupDayStripPlanHost();
      }
    } catch (error) {
      // The plan-block host setup is best-effort.
    }
    try {
      this.dayStripViewsStore();
    } catch (error) {
      // Registry init is best-effort.
    }
    try {
      if (this.dayStripPaintsCached === undefined) {
        this.dayStripPaintsCached = 0;
      }
      if (this.dayStripPaintsSkeleton === undefined) {
        this.dayStripPaintsSkeleton = 0;
      }
      if (this.dayStripSpawns === undefined) {
        this.dayStripSpawns = 0;
      }
    } catch (error) {
      // Counter init is best-effort.
    }
    try {
      if (typeof this.registerMarkdownCodeBlockProcessor === "function") {
        this.registerMarkdownCodeBlockProcessor("bob-day-stats", (source, el, ctx) =>
          this.renderDayStripFence(el, ctx, source),
        );
      }
    } catch (error) {
      // Fence registration is best-effort.
    }
    try {
      if (typeof this.statsOnCacheUpdate === "function") {
        try {
          if (typeof this.dayStripCacheUnsub === "function") {
            this.dayStripCacheUnsub();
          }
        } catch (error) {
          // Resubscribe is best-effort.
        }
        this.dayStripCacheUnsub = this.statsOnCacheUpdate((key) => {
          try {
            this.dayStripRepaintForKey(key);
          } catch (error) {
            // Subscriber repaint is best-effort.
          }
        });
      }
    } catch (error) {
      // Subscriber wiring is best-effort.
    }
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        this.registerEvent(
          metadataCache.on("changed", () => this.dayStripNoteChange()),
        );
      }
    } catch (error) {
      // Revalidation wiring is best-effort.
    }
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function") {
        for (const event of ["create", "delete", "rename"]) {
          this.registerEvent(
            vault.on(event, () => this.dayStripNoteChange()),
          );
        }
      }
    } catch (error) {
      // Revalidation wiring is best-effort.
    }
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function") {
        this.registerEvent(
          workspace.on("active-leaf-change", () => {
            try {
              this.dayStripCheckAll();
            } catch (error) {
              // Visibility flush is best-effort.
            }
          }),
        );
        this.registerEvent(
          workspace.on("layout-change", () => {
            try {
              this.dayStripCheckAll();
            } catch (error) {
              // Visibility flush is best-effort.
            }
          }),
        );
      }
    } catch (error) {
      // Visibility wiring is best-effort.
    }
    try {
      if (
        typeof this.registerDomEvent === "function" &&
        typeof document !== "undefined" &&
        document
      ) {
        this.registerDomEvent(document, "visibilitychange", () => {
          try {
            if (
              !document.visibilityState ||
              document.visibilityState === "visible"
            ) {
              this.dayStripCheckAll();
            }
          } catch (error) {
            // Visibility flush is best-effort.
          }
        });
      }
    } catch (error) {
      // Visibility wiring is best-effort.
    }
    try {
      if (
        typeof this.registerDomEvent === "function" &&
        typeof window !== "undefined" &&
        window
      ) {
        this.registerDomEvent(window, "focus", () => {
          this.burstRefreshRunLane("day-strip-recheck", () => this.dayStripCheckAll(), { bypass: true });
        });
      }
    } catch (error) {
      // Focus wiring is best-effort.
    }
  }

  teardownDayStripHosts() {
    try {
      if (typeof this.dayRibbonTeardown === "function") this.dayRibbonTeardown();
    } catch (error) {
      // Ribbon timer cleanup is best-effort.
    }
    try {
      const clear =
        typeof window !== "undefined" &&
        typeof window.clearTimeout === "function"
          ? window.clearTimeout
          : clearTimeout;
      if (
        this.dayStripRecheckTimer !== null &&
        this.dayStripRecheckTimer !== undefined
      ) {
        clear(this.dayStripRecheckTimer);
      }
    } catch (error) {
      // Timer cleanup is best-effort.
    }
    this.dayStripRecheckTimer = null;
    if (this.dayStripBurstPaintKeys instanceof Set) this.dayStripBurstPaintKeys.clear();
    this.dayStripBurstPaintFlushing = false;
    try {
      if (typeof this.dayStripCacheUnsub === "function") {
        this.dayStripCacheUnsub();
      }
    } catch (error) {
      // Unsubscribe is best-effort.
    }
    this.dayStripCacheUnsub = null;
    try {
      for (const record of Array.from(this.dayStripViewsStore())) {
        try {
          this.dayStripReleaseRecord(record);
        } catch (error) {
          // One stale strip never breaks the others.
        }
      }
      this.dayStripViewsStore().clear();
    } catch (error) {
      // Registry cleanup is best-effort.
    }
  }

  // A vault change landed: re-check every strip after a trailing 2 s
  // quiet window so a burst of review gestures coalesces. Never throws.
  dayStripNoteChange() {
    try {
      this.dayStripScheduleRecheck();
    } catch (error) {
      // Scheduling is best-effort.
    }
  }

  dayStripRecheckDelay() {
    try {
      const delay = Number(this.dayStripRecheckDelayMs);
      if (Number.isFinite(delay) && delay >= 0) {
        return delay;
      }
    } catch (error) {
      // Fall through to the default below.
    }
    return DAY_STRIP_RECHECK_DEBOUNCE_MS;
  }

  dayStripScheduleRecheck(options = {}) {
    try {
      const recheck = () => this.dayStripCheckAll();
      const deferred = this.burstRefreshScheduleLane(
        "day-strip-recheck",
        "dayStripRecheckTimer",
        recheck,
        options,
      );
      if (deferred) return;
      const clear =
        typeof window !== "undefined" &&
        typeof window.clearTimeout === "function"
          ? window.clearTimeout
          : clearTimeout;
      if (
        this.dayStripRecheckTimer !== null &&
        this.dayStripRecheckTimer !== undefined
      ) {
        try {
          clear(this.dayStripRecheckTimer);
        } catch (error) {
          // Timer reset is best-effort.
        }
      }
      const schedule =
        typeof window !== "undefined" &&
        typeof window.setTimeout === "function"
          ? window.setTimeout
          : setTimeout;
      this.dayStripRecheckTimer = schedule(() => {
        this.dayStripRecheckTimer = null;
        this.burstRefreshRunLane("day-strip-recheck", recheck);
      }, this.dayStripRecheckDelay());
    } catch (error) {
      // Scheduling is best-effort.
    }
  }

  dayStripCheckAll() {
    try {
      if (
        this.dayStripViewsStore().size &&
        typeof this.dayStripCheckConfig === "function"
      ) {
        // Re-read `stats.day_strip` before each strip re-check cycle; a
        // flip refreshes the editors, which may release live records.
        this.dayStripCheckConfig();
      }
      for (const record of Array.from(this.dayStripViewsStore())) {
        try {
          this.dayStripCheck(record);
        } catch (error) {
          // One stale strip never breaks the others.
        }
      }
      try { if (typeof this.gapSectionCheckAll === "function") this.gapSectionCheckAll(); } catch (error) {}
    } catch (error) {
      // Checking is best-effort.
    }
  }

  // True when the strip is on screen: the observer reports it
  // intersecting, the tab is visible, and its element is shown. Never
  // throws.
  dayStripRecordIsShown(record) {
    try {
      if (record && record.visible === false) {
        return false;
      }
    } catch (error) {
      // Fall through to the element checks.
    }
    try {
      return statsBlockViewIsShown({ el: record && record.el });
    } catch (error) {
      return true;
    }
  }

  dayStripOptionsForRecord(record, localToday) {
    try {
      const today =
        typeof localToday === "string" && localToday
          ? localToday
          : this.dayStripLocalNow();
      let peek = null;
      try {
        peek = this.statsPeek({});
      } catch (error) {
        peek = null;
      }
      const selection = dayStripRequestFor(
        record && record.day,
        today,
        peek,
      );
      if (selection.source === "default") {
        return { selection, options: {} };
      }
      if (selection.source === "range") {
        return { selection, options: selection.options };
      }
      return { selection, options: null };
    } catch (error) {
      return { selection: { source: "none" }, options: null };
    }
  }

  // Paint one strip synchronously from the cache in the mounting frame:
  // the ready frame, the skeleton on a miss, the one-line error when a
  // fetch failed with nothing cached, or nothing for future days. Never
  // spawns and never throws. `result` is an explicit fetch outcome that
  // wins over the cache peek.
  dayStripPaint(record, result) {
    try {
      if (!record || !record.el) {
        return null;
      }
      const localToday = this.dayStripLocalNow();
      const day = record.day;
      let laneView = "both";
      try {
        laneView = typeof this.dayStripLaneViewCurrent === "function"
          ? this.dayStripLaneViewCurrent()
          : dayStripLaneViewOf(this.dayStripLaneView);
      } catch (error) {
        laneView = "both";
      }
      const plugin = this;
      const handlers = {
        __record: record,
        gapSectionLiveTailIsStale: (targetDay) => plugin.gapSectionLiveTailIsStale(targetDay || day),
        ribbonEnabled: (() => {
          try {
            if (typeof plugin.dayRibbonEffectiveOn === "function") return plugin.dayRibbonEffectiveOn() === true;
            return true;
          } catch (error) {
            return true;
          }
        })(),
        openStats: (opts) => {
          try {
            const safe = opts && typeof opts === "object" ? opts : {};
            void this.openStatsForDay({
              day:
                typeof safe.day === "string" && safe.day ? safe.day : day,
              metric: safe.metric,
              panel: safe.panel,
              clock: safe.clock,
              newLeaf: safe.newLeaf,
              sourcePath: record.path,
            });
          } catch (error) {
            // Opening Stats is best-effort here; openStatsForDay Notices.
          }
        },
        ...dayStripRibbonLedgerHandlers(plugin, record),
        ...numbersBandNoteHandlers(plugin, record),
        retry: () => {
          try {
            this.dayStripCheck(record, { force: true });
          } catch (error) {
            // Retry is best-effort.
          }
        },
        cycleLanes: (opts) => {
          try {
            const safe = opts && typeof opts === "object" ? opts : {};
            if (typeof this.dayStripCycleLaneView === "function") {
              this.dayStripCycleLaneView({ focusFrom: safe.focused ? record.el : null });
            }
          } catch (error) {
            // Cycling is best-effort.
          }
        },
      };
      const finish = (model, counter, stamp) => {
        try {
          const themeSig = (model.themes && Array.isArray(model.themes.segments)
            ? model.themes.segments.map((segment) =>
              String(segment.key || "") + ":" + String(segment.hue || "") + ":" + String(segment.shade || 0)).join(",")
            : "");
          const laneSig = (model.lanes && typeof model.lanes.view === "string" ? model.lanes.view : laneView)
            + ":" + (model.lanes && Array.isArray(model.lanes.shown) ? model.lanes.shown.join(",") : "");
          let ribbonSig = "";
          try {
            if (typeof dayRibbonDedupKey === "function") {
              ribbonSig = dayRibbonDedupKey(
                model.ribbon || null,
                laneView,
                handlers.ribbonEnabled === true,
                record.ribbonLiveMinute || "",
              );
            }
          } catch (error) {
            ribbonSig = "";
          }
          const key = [
            model.state,
            model.day,
            localToday,
            String(stamp === undefined ? "" : stamp),
            model.stale,
            model.error ? model.error.code : "",
            (model.facts || []).map((fact) => {
              const ref = fact && fact.ref && typeof fact.ref === "object" ? fact.ref : {};
              const hint = fact && fact.hint && typeof fact.hint === "object" ? fact.hint : null;
              return [
                fact.display,
                ref.state || "",
                ref.mark || "",
                ref.display || "",
                hint && typeof hint.display === "string" ? hint.display : "",
                hint && typeof hint.fill === "string" ? hint.fill : "",
              ].join(":");
            }).join(","),
            themeSig,
            laneSig,
            ribbonSig,
          ].join("|");
          if (record.paintedKey === key) {
            try {
              if (typeof this.dayRibbonNotePainted === "function") this.dayRibbonNotePainted(record, model.ribbon || null);
            } catch (error) {
              // Tick bookkeeping is best-effort.
            }
            return model;
          }
          record.paintedKey = key;
          try {
            model.__record = record;
          } catch (error) {
            // Record link is best-effort.
          }
          paintDayStrip(record.el, model, handlers);
          try {
            if (typeof this.dayRibbonNotePainted === "function") this.dayRibbonNotePainted(record, model.ribbon || null);
          } catch (error) {
            // Tick bookkeeping is best-effort.
          }
          if (counter === "cached") {
            this.dayStripPaintsCached = (Number(this.dayStripPaintsCached) || 0) + 1;
          } else if (counter === "skeleton") {
            this.dayStripPaintsSkeleton =
              (Number(this.dayStripPaintsSkeleton) || 0) + 1;
          }
        } catch (error) {
          // Painting is best-effort.
        }
        return model;
      };
      if (!day || !dayStripDateParts(day)) {
        return finish(
          dayStripModel(null, typeof day === "string" ? day : "", {
            localToday,
            laneView,
          }),
          null,
        );
      }
      if (localToday && day > localToday) {
        return finish(dayStripModel(null, day, { localToday, laneView }), null);
      }
      const { selection, options } = this.dayStripOptionsForRecord(
        record,
        localToday,
      );
      if (selection.source === "none" || !options) {
        return finish(dayStripModel(null, day, { localToday, laneView }), null);
      }
      const snapshot =
        result &&
        typeof result === "object" &&
        ("report" in result || "error" in result)
          ? result
          : null;
      let report = null;
      let fetchedAt = null;
      let stale = false;
      let error = null;
      if (snapshot) {
        report = snapshot.report || null;
        fetchedAt = snapshot.fetchedAt;
        stale = snapshot.stale === true;
        error = snapshot.error || null;
      } else {
        let peek = null;
        try {
          peek = this.statsPeek(options);
        } catch (peekError) {
          peek = null;
        }
        report = (peek && peek.report) || null;
        fetchedAt = peek ? peek.fetchedAt : null;
        stale = peek ? peek.stale === true : false;
        error = null;
      }
      if (!report) {
        return finish(
          dayStripModel(null, day, {
            localToday,
            fetchedAt,
            stale,
            error,
            laneView,
          }),
          "skeleton",
          "miss",
        );
      }
      return finish(
        dayStripModel(report, day, {
          localToday,
          fetchedAt,
          stale,
          error,
          laneView,
          themeHueFor: (key, name) => this.pomodoroThemeHueFor(key, name),
        }),
        "cached",
        fetchedAt,
      );
    } catch (error) {
      return null;
    }
  }

  // The re-run gate: spawn `bob stats` only while the strip is visible,
  // the entry is dirty (a change landed or it aged past 10 min), and it
  // aged past 30 s for today or 10 min for a past day. On a miss the
  // strip fetches once. Never throws.
  dayStripCheck(record, opts) {
    try {
      const force = Boolean(opts && opts.force === true);
      const coordinator = this.burstRefreshCoordinator;
      if (force && coordinator && coordinator.hasQueued("day-strip-recheck")) {
        coordinator.run("day-strip-recheck", () => {
          for (const candidate of Array.from(this.dayStripViewsStore())) {
            if (candidate !== record) {
              try { this.dayStripCheck(candidate); } catch (_error) {}
            }
          }
        }, { bypass: true });
      }
      if (!record || !record.el) {
        return;
      }
      if (!this.dayStripCanSpawn()) {
        return;
      }
      const localToday = this.dayStripLocalNow();
      const day = record.day;
      if (!day || !dayStripDateParts(day)) {
        this.dayStripPaint(record);
        return;
      }
      if (localToday && day > localToday) {
        this.dayStripPaint(record);
        return;
      }
      // No-observer fallback decides shown at check time so a detached
      // processor-time block fetches on the first connected check cycle.
      try {
        if (
          record &&
          record.kind === "plan" &&
          typeof dayStripPlanHostHasObserver === "function" &&
          !dayStripPlanHostHasObserver()
        ) {
          const view = record.planView || null;
          const blockEl = (view && view.el) || null;
          const hostEl = record.el || null;
          const target = blockEl || hostEl;
          let connected = false;
          let excluded = false;
          try {
            connected =
              (typeof dayStripPlanHostIsConnected === "function" &&
                dayStripPlanHostIsConnected(target) &&
                dayStripPlanHostIsConnected(hostEl)) ||
              false;
          } catch (error) {
            connected = false;
          }
          try {
            excluded =
              (typeof dayStripPlanHostExcluded === "function" &&
                (dayStripPlanHostExcluded(target) || dayStripPlanHostExcluded(hostEl))) ||
              false;
          } catch (error) {
            excluded = false;
          }
          if (connected && excluded) {
            try {
              if (view && typeof this.dayStripReleasePlanHost === "function") {
                this.dayStripReleasePlanHost(view);
              } else if (typeof this.dayStripReleaseRecord === "function") {
                this.dayStripReleaseRecord(record);
              }
            } catch (error) {
              // Release is best-effort.
            }
            return;
          }
          if (!connected || excluded) {
            try {
              record.visible = false;
            } catch (error) {
              // Visibility is best-effort.
            }
            return;
          }
          try {
            record.visible = true;
          } catch (error) {
            // Visibility is best-effort.
          }
        }
      } catch (error) {
        // Fallback recomputation is best-effort.
      }
      if (!this.dayStripRecordIsShown(record)) {
        return;
      }
      try {
        if (record && record.badgeHost && typeof this.bankSyncFenceBadge === "function") {
          this.bankSyncFenceBadge(record);
        }
      } catch (error) {
        // Badge retry is best-effort and never triggers a strip fetch.
      }
      const { selection, options } = this.dayStripOptionsForRecord(
        record,
        localToday,
      );
      if (selection.source === "none" || !options) {
        this.dayStripPaint(record);
        return;
      }
      let key = null;
      try {
        key = statsRequestFor(options).key;
      } catch (error) {
        key = null;
      }
      let entry = null;
      try {
        entry = key ? this.statsCacheGet(key) : null;
      } catch (error) {
        entry = null;
      }
      if (!entry || !entry.report) {
        this.dayStripFetch(record, options);
        return;
      }
      let now = 0;
      try {
        now = Date.now();
      } catch (error) {
        now = 0;
      }
      let gen = 0;
      try {
        gen = this.statsChangeGenValue();
      } catch (error) {
        gen = 0;
      }
      if (!statsCacheEntryIsDirty(entry, now, gen)) {
        return;
      }
      const age = now - Number(entry.fetchedAt);
      const minAge =
        day === localToday
          ? DAY_STRIP_TODAY_MIN_AGE_MS
          : DAY_STRIP_PAST_MIN_AGE_MS;
      if (force || (Number.isFinite(age) && age >= minAge)) {
        this.dayStripFetch(record, options);
      }
    } catch (error) {
      // Checking is best-effort.
    }
  }

  // Fetch one key for one strip behind the shared single-flight queue so
  // several strips and the page on one key cause exactly one spawn and
  // every waiter settles. A failure keeps the cached frame with the
  // stale dot, or the one-line error with nothing cached. Never throws.
  dayStripFetch(record, options) {
    try {
      const safe = options && typeof options === "object" ? options : {};
      let key = null;
      let args = null;
      try {
        const resolved = statsRequestFor(safe);
        key = resolved.key;
        args = resolved.args;
      } catch (error) {
        key = null;
        args = null;
      }
      if (!key || !args) {
        return;
      }
      const settled = (result) => this.dayStripSettled(record, safe, result);
      try {
        if (this.statsFlight && this.statsFlight.key === key) {
          this.statsFlight.waiters.push(settled);
          return;
        }
      } catch (error) {
        // Flight check is best-effort.
      }
      try {
        const queued =
          typeof this.statsPendingByKeyStore === "function"
            ? this.statsPendingByKeyStore().get(key)
            : null;
        if (queued) {
          queued.waiters.push(settled);
          return;
        }
      } catch (error) {
        // Queue check is best-effort.
      }
      let hadCached = false;
      try {
        const entry = this.statsCacheGet(key);
        hadCached = Boolean(entry && entry.report);
      } catch (error) {
        hadCached = false;
      }
      try {
        this.dayStripSpawns = (Number(this.dayStripSpawns) || 0) + 1;
      } catch (error) {
        this.dayStripSpawns = 1;
      }
      try {
        this.statsEnqueueFetch({
          key,
          args,
          opts: { ...safe },
          waiters: [settled],
          hadCached,
        });
      } catch (error) {
        // Enqueue is best-effort; waiters settle on unload.
      }
    } catch (error) {
      // Fetching is best-effort.
    }
  }

  dayStripSettled(record, options, result) {
    try {
      if (!record) {
        return;
      }
      try {
        if (!this.dayStripViewsStore().has(record)) {
          return;
        }
      } catch (error) {
        return;
      }
      this.dayStripPaint(record, result || { report: null });
      // A fresh stats frame may carry the day_span join the `## Gaps`
      // section paint reads from the same cache. Keep this fan-out scoped
      // to Gaps; the cache listener coalesces the same update as well.
      try {
        if (typeof this.scheduleGapSectionRefresh === "function") {
          this.scheduleGapSectionRefresh();
        }
      } catch (error) {
        // Section repaint is best-effort.
      }
      // A cold-cache default fetch may settle with a week/month-grouped
      // report whose daily_points never carry `typical`. Re-run selection
      // at once so the strip fetches the explicit `-g day` range.
      try {
        const requestedRange = options && typeof options.range === "string" ? options.range : "";
        const requestedGroup = options && typeof options.group === "string" ? options.group : "";
        if (requestedRange || requestedGroup) {
          return;
        }
        const report = result && result.report;
        if (!report) {
          return;
        }
        const localToday = this.dayStripLocalNow();
        if (dayStripDefaultReportCovers(report, record.day, localToday)) {
          return;
        }
        const next = this.dayStripOptionsForRecord(record, localToday);
        if (next && next.selection && next.selection.source === "range" && next.options) {
          this.dayStripFetch(record, next.options);
        }
      } catch (error) {
        // Immediate re-selection is best-effort.
      }
    } catch (error) {
      // Settling is best-effort.
    }
  }

  // The shared-cache subscriber: every strip reading the updated key
  // repaints in place for free. Never throws.
  dayStripRepaintForKey(key) {
    try {
      if (typeof key !== "string" || !key) {
        return;
      }
      if (this.burstRefreshIsActive() && this.dayStripBurstPaintFlushing !== true) {
        if (!(this.dayStripBurstPaintKeys instanceof Set)) this.dayStripBurstPaintKeys = new Set();
        this.dayStripBurstPaintKeys.add(key);
        this.burstRefreshRunLane("day-strip-report-paint", () => {
          const keys = Array.from(this.dayStripBurstPaintKeys || []);
          if (this.dayStripBurstPaintKeys instanceof Set) this.dayStripBurstPaintKeys.clear();
          this.dayStripBurstPaintFlushing = true;
          try {
            for (const changedKey of keys) this.dayStripRepaintForKey(changedKey);
          } finally {
            this.dayStripBurstPaintFlushing = false;
          }
        });
        return;
      }
      const localToday = this.dayStripLocalNow();
      for (const record of Array.from(this.dayStripViewsStore())) {
        try {
          const { options } = this.dayStripOptionsForRecord(
            record,
            localToday,
          );
          if (!options) {
            continue;
          }
          if (statsRequestFor(options).key !== key) {
            continue;
          }
          this.dayStripPaint(record);
        } catch (error) {
          // One stale strip never breaks the others.
        }
      }
    } catch (error) {
      // Subscriber repaint is best-effort.
    }
  }

  // Across-midnight rollover: today becomes a past-day strip because its
  // D is fixed by its path, so re-sync every plan-block host (a future
  // note's block gains its strip when D becomes today) and synchronously
  // invalidate/repaint every registered strip, including explicit fences.
  // A stale ready frame becomes a skeleton immediately, before any request
  // settles; network checks stay visibility/dirty/age gated. Never throws.
  dayStripHandleRollover() {
    try {
      if (typeof this.refreshDayStripPlanHosts === "function") {
        // Paint explicit fences first so yesterday's ready frame stops
        // presenting "so far" synchronously; the plan refresh below paints
        // plan hosts once (deduplicated by paintedKey) and checks all.
        for (const record of Array.from(this.dayStripViewsStore())) {
          try {
            if (record && record.kind !== "plan") {
              record.paintedKey = null;
              this.dayStripPaint(record);
            }
          } catch (error) {
            // One stale strip never breaks the others.
          }
        }
        this.refreshDayStripPlanHosts();
        return;
      }
      for (const record of Array.from(this.dayStripViewsStore())) {
        try {
          record.paintedKey = null;
          this.dayStripPaint(record);
        } catch (error) {
          // One stale strip never breaks the others.
        }
      }
      this.dayStripCheckAll();
    } catch (error) {
      // Rollover is best-effort.
    }
  }

  dayStripReleaseRecord(record) {
    try {
      if (typeof this.dayRibbonNoteRemoved === "function") this.dayRibbonNoteRemoved(record);
    } catch (error) {
      // Ribbon bookkeeping is best-effort.
    }
    try {
      try {
        if (
          record &&
          record.observer &&
          typeof record.observer.disconnect === "function"
        ) {
          record.observer.disconnect();
        }
      } catch (error) {
        // Observer cleanup is best-effort.
      }
      try {
        if (record && record.el && typeof dayStripReleaseFitObserver === "function") {
          dayStripReleaseFitObserver(record.el);
        }
      } catch (error) {
        // Fit observer cleanup is best-effort.
      }
      if (record) {
        record.observer = null;
        try {
          if (typeof this.bankReleaseFenceBadge === "function") this.bankReleaseFenceBadge(record);
        } catch (error) {
          // Badge release is best-effort.
        }
      }
      this.dayStripViewsStore().delete(record);
    } catch (error) {
      // Release is best-effort.
    }
  }

}
