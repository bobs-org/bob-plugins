// Gap section cache subscriptions and revalidation. The section shares the
// Day Strip request key and single-flight stats queue, but owns its refresh
// fan-out because its visible rows can be far from the Day Strip host.

class BobLedgerToolsGapSectionFreshnessMixin {
  gapSectionStatsRequestForDay(day, localToday) {
    try {
      const today = typeof localToday === "string" && localToday
        ? localToday
        : (typeof this.dayStripLocalNow === "function" ? this.dayStripLocalNow() : "");
      const peek = typeof this.statsPeek === "function" ? this.statsPeek({}) : null;
      const selection = typeof dayStripRequestFor === "function"
        ? dayStripRequestFor(day, today, peek)
        : { source: "none" };
      let options = null;
      if (selection && selection.source === "default") options = {};
      else if (selection && selection.source === "range" && selection.options) options = selection.options;
      if (!options || typeof statsRequestFor !== "function") {
        return { selection, options: null, key: null, args: null };
      }
      const resolved = statsRequestFor(options);
      return {
        selection,
        options,
        key: resolved && resolved.key ? resolved.key : null,
        args: resolved && resolved.args ? resolved.args : null,
      };
    } catch (error) {
      return { selection: { source: "none" }, options: null, key: null, args: null };
    }
  }

  setupGapSectionFreshness() {
    try {
      this.gapSectionPaintRefreshTimer = null;
      this.gapSectionAgeRecheckTimer = null;
      this.gapSectionAgeRecheckAt = 0;
      if (!(this.gapSectionLiveTailStaleDays instanceof Set)) {
        this.gapSectionLiveTailStaleDays = new Set();
      }
      if (!(this.gapSectionLiveTailStaleRecords instanceof Map)) {
        this.gapSectionLiveTailStaleRecords = new Map();
      }
      try {
        if (typeof this.gapSectionCacheUnsub === "function") this.gapSectionCacheUnsub();
      } catch (error) {
        // Resubscribe is best-effort.
      }
      this.gapSectionCacheUnsub = typeof this.statsOnCacheUpdate === "function"
        ? this.statsOnCacheUpdate((key) => {
          try {
            if (this.gapSectionTracksKey(key)) this.scheduleGapSectionRefresh();
          } catch (error) {
            // One cache update never breaks the stats cache.
          }
        })
        : null;
    } catch (error) {
      // Freshness wiring never blocks startup.
    }
  }

  teardownGapSectionPaint() {
    try {
      if (typeof this.gapSectionCacheUnsub === "function") this.gapSectionCacheUnsub();
    } catch (error) {
      // Unsubscribe is best-effort.
    }
    this.gapSectionCacheUnsub = null;
    for (const field of ["gapSectionPaintRefreshTimer", "gapSectionAgeRecheckTimer"]) {
      try {
        const timer = this[field];
        if (timer !== null && timer !== undefined) {
          const clear = typeof window !== "undefined" && typeof window.clearTimeout === "function"
            ? window.clearTimeout
            : clearTimeout;
          clear(timer);
        }
      } catch (error) {
        // Timer cleanup is best-effort.
      }
      this[field] = null;
    }
    this.gapSectionAgeRecheckAt = 0;
    try {
      if (typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick("gap-section-live");
      }
    } catch (error) {
      // Ticker teardown is best-effort.
    }
    try {
      if (this.gapSectionPaintViews instanceof Set) this.gapSectionPaintViews.clear();
      if (this.gapSectionPaintReadingViews instanceof Map) this.gapSectionPaintReadingViews.clear();
      if (this.gapSectionLiveTailStaleDays instanceof Set) this.gapSectionLiveTailStaleDays.clear();
      if (this.gapSectionLiveTailStaleRecords instanceof Map) this.gapSectionLiveTailStaleRecords.clear();
    } catch (error) {
      // View cleanup is best-effort.
    }
  }

  gapSectionNowMinute() {
    try {
      const now = typeof this.minuteTickerClockNow === "function"
        ? this.minuteTickerClockNow()
        : new Date();
      if (now instanceof Date && Number.isFinite(now.getTime())) {
        return now.getHours() * 60 + now.getMinutes();
      }
    } catch (error) {
      // Fall through to local system time.
    }
    try {
      const now = new Date();
      return now.getHours() * 60 + now.getMinutes();
    } catch (error) {
      return 0;
    }
  }

  gapSectionNodeInViewport(node) {
    try {
      if (!node) return false;
      if ("isConnected" in node && node.isConnected === false) return false;
      if (typeof node.getBoundingClientRect !== "function") return true;
      const rect = node.getBoundingClientRect();
      const top = Number(rect && rect.top);
      const bottom = Number(rect && rect.bottom);
      const height = typeof window !== "undefined" && Number.isFinite(Number(window.innerHeight))
        ? Number(window.innerHeight)
        : Number.POSITIVE_INFINITY;
      if (!Number.isFinite(top) || !Number.isFinite(bottom)) return true;
      return bottom >= 0 && top <= height;
    } catch (error) {
      return true;
    }
  }

  gapSectionTrackedRecords() {
    const records = [];
    const seen = new Set();
    const add = (record) => {
      if (!record || seen.has(record)) return;
      seen.add(record);
      records.push(record);
    };
    try {
      if (this.gapSectionPaintViews instanceof Set) {
        for (const instance of this.gapSectionPaintViews) add(instance);
      }
      if (this.gapSectionPaintReadingViews instanceof Map) {
        for (const record of this.gapSectionPaintReadingViews.values()) add(record);
      }
    } catch (error) {
      // A stale view never blocks its peers.
    }
    return records;
  }

  gapSectionRecordIsShown(record) {
    try {
      const view = record && record.view;
      const el = (view && view.dom) || (record && record.el) || null;
      return typeof statsBlockViewIsShown === "function"
        ? statsBlockViewIsShown({ el })
        : Boolean(el);
    } catch (error) {
      return false;
    }
  }

  gapSectionTracksKey(key) {
    try {
      if (typeof key !== "string" || !key) return false;
      return this.gapSectionTrackedRecords().some((record) => {
        if (!record || !record.noteDate) return false;
        const request = this.gapSectionStatsRequestForDay(record.noteDate);
        record.requestKey = request.key || null;
        return request.key === key;
      });
    } catch (error) {
      return false;
    }
  }

  scheduleGapSectionRefresh() {
    try {
      if (this.gapSectionPaintRefreshTimer !== null && this.gapSectionPaintRefreshTimer !== undefined) return;
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
      this.gapSectionPaintRefreshTimer = schedule(() => {
        this.gapSectionPaintRefreshTimer = null;
        this.applyGapSectionRefresh();
      }, 16);
    } catch (error) {
      this.applyGapSectionRefresh();
    }
  }

  applyGapSectionRefresh() {
    try {
      if (typeof this.refreshGapSectionEditors === "function") this.refreshGapSectionEditors();
      if (typeof this.refreshGapSectionReadingViews === "function") this.refreshGapSectionReadingViews();
    } catch (error) {
      // The section repaint is best-effort.
    }
  }

  gapSectionAfterLivePreviewBuild(instance) {
    this.gapSectionSetLiveTailStale(instance);
    this.gapSectionSyncLiveMinuteTicker();
    this.gapSectionScheduleRecheckForBuild(instance);
  }

  gapSectionAfterReadingBuild(record) {
    this.gapSectionSetLiveTailStale(record);
    this.gapSectionSyncLiveMinuteTicker();
    this.gapSectionScheduleRecheckForBuild(record);
  }

  gapSectionSetLiveTailStale(record) {
    try {
      if (!(this.gapSectionLiveTailStaleDays instanceof Set)) this.gapSectionLiveTailStaleDays = new Set();
      if (!(this.gapSectionLiveTailStaleRecords instanceof Map)) this.gapSectionLiveTailStaleRecords = new Map();
      if (!record || typeof record !== "object") return;
      const tracked = (this.gapSectionPaintViews instanceof Set && this.gapSectionPaintViews.has(record)) ||
        (this.gapSectionPaintReadingViews instanceof Map && this.gapSectionPaintReadingViews.get(record.el) === record);
      if (!tracked) return;
      const before = this.gapSectionLiveTailStaleRecords.get(record) || null;
      const day = typeof record.noteDate === "string" ? record.noteDate : "";
      const stale = record.liveTailStale === true && /^\d{4}-\d{2}-\d{2}$/.test(day);
      if (stale) this.gapSectionLiveTailStaleRecords.set(record, day);
      else this.gapSectionLiveTailStaleRecords.delete(record);
      const days = new Set([before, stale ? day : ""].filter(Boolean));
      for (const changedDay of days) {
        const had = this.gapSectionLiveTailStaleDays.has(changedDay);
        const stillStale = Array.from(this.gapSectionLiveTailStaleRecords.values()).includes(changedDay);
        if (stillStale) this.gapSectionLiveTailStaleDays.add(changedDay);
        else this.gapSectionLiveTailStaleDays.delete(changedDay);
        if (had !== stillStale) this.gapSectionRepaintDayStripsForHint(changedDay);
      }
    } catch (error) {
      // Hint suppression never blocks row paint.
    }
  }

  gapSectionForgetLiveTailStale(record) {
    try {
      if (!(this.gapSectionLiveTailStaleRecords instanceof Map)) return;
      const day = this.gapSectionLiveTailStaleRecords.get(record);
      this.gapSectionLiveTailStaleRecords.delete(record);
      if (!day) return;
      const stillStale = Array.from(this.gapSectionLiveTailStaleRecords.values()).includes(day);
      if (stillStale) this.gapSectionLiveTailStaleDays.add(day);
      else {
        this.gapSectionLiveTailStaleDays.delete(day);
        this.gapSectionRepaintDayStripsForHint(day);
      }
    } catch (error) {
      // Stale hint cleanup is best-effort.
    }
  }

  gapSectionLiveTailIsStale(day) {
    try {
      return this.gapSectionLiveTailStaleDays instanceof Set && this.gapSectionLiveTailStaleDays.has(day);
    } catch (error) {
      return false;
    }
  }

  gapSectionRepaintDayStripsForHint(day) {
    try {
      if (typeof this.dayStripViewsStore !== "function" || typeof this.dayStripPaint !== "function") return;
      for (const record of Array.from(this.dayStripViewsStore())) {
        if (!record || record.day !== day) continue;
        record.paintedKey = null;
        this.dayStripPaint(record);
      }
    } catch (error) {
      // Day Strip hint paint is best-effort.
    }
  }

  gapSectionSyncLiveMinuteTicker() {
    try {
      const needsTick = this.gapSectionTrackedRecords().some((record) => record && record.liveEdgePill === true);
      const subscribed = this.minuteTickerSubs instanceof Map && this.minuteTickerSubs.has("gap-section-live");
      if (needsTick && !subscribed && typeof this.subscribeMinuteTick === "function") {
        this.subscribeMinuteTick("gap-section-live", () => this.scheduleGapSectionRefresh());
      } else if (!needsTick && subscribed && typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick("gap-section-live");
      }
    } catch (error) {
      // Ticker coordination is best-effort.
    }
  }

  gapSectionScheduleRecheckForBuild(record) {
    try {
      if (!record || record.rowsInViewport !== true || !record.noteDate) return;
      const request = this.gapSectionStatsRequestForDay(record.noteDate);
      if (!request.key) return;
      record.requestKey = request.key;
      const entry = typeof this.statsCacheGet === "function" ? this.statsCacheGet(request.key) : null;
      const dirty = !entry || !entry.report || statsCacheEntryIsDirty(entry, Date.now(), this.statsChangeGenValue());
      if (dirty && typeof this.dayStripScheduleRecheck === "function") this.dayStripScheduleRecheck();
    } catch (error) {
      // A later vault or visibility check can retry.
    }
  }

  gapSectionScheduleAgeRecheck(delay) {
    try {
      const wait = Math.max(0, Number(delay) || 0);
      const dueAt = Date.now() + wait;
      if (this.gapSectionAgeRecheckTimer !== null && this.gapSectionAgeRecheckTimer !== undefined &&
        Number(this.gapSectionAgeRecheckAt) <= dueAt) return;
      if (this.gapSectionAgeRecheckTimer !== null && this.gapSectionAgeRecheckTimer !== undefined) {
        const clear = typeof window !== "undefined" && typeof window.clearTimeout === "function" ? window.clearTimeout : clearTimeout;
        clear(this.gapSectionAgeRecheckTimer);
      }
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function" ? window.setTimeout : setTimeout;
      this.gapSectionAgeRecheckAt = dueAt;
      this.gapSectionAgeRecheckTimer = schedule(() => {
        this.gapSectionAgeRecheckTimer = null;
        this.gapSectionAgeRecheckAt = 0;
        this.gapSectionCheckAll();
      }, wait);
    } catch (error) {
      // The next normal recheck still observes the dirty cache.
    }
  }

  gapSectionClearAgeRecheck() {
    try {
      if (this.gapSectionAgeRecheckTimer !== null && this.gapSectionAgeRecheckTimer !== undefined) {
        const clear = typeof window !== "undefined" && typeof window.clearTimeout === "function" ? window.clearTimeout : clearTimeout;
        clear(this.gapSectionAgeRecheckTimer);
      }
    } catch (error) {
      // Timer cleanup is best-effort.
    }
    this.gapSectionAgeRecheckTimer = null;
    this.gapSectionAgeRecheckAt = 0;
  }

  gapSectionCheckAll() {
    try {
      if (typeof this.dayStripCanSpawn !== "function" || !this.dayStripCanSpawn()) return;
      const today = typeof this.dayStripLocalNow === "function" ? this.dayStripLocalNow() : "";
      const now = Date.now();
      const gen = typeof this.statsChangeGenValue === "function" ? this.statsChangeGenValue() : 0;
      const fetches = new Map();
      let nextAgeDelay = null;
      for (const record of this.gapSectionTrackedRecords()) {
        try {
          if (!record || record.rowsInViewport !== true || !this.gapSectionRecordIsShown(record)) continue;
          const day = record.noteDate;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || "")) || (today && day > today)) continue;
          const request = this.gapSectionStatsRequestForDay(day, today);
          if (!request.key || !request.options) continue;
          record.requestKey = request.key;
          const entry = typeof this.statsCacheGet === "function" ? this.statsCacheGet(request.key) : null;
          if (!entry || !entry.report) {
            fetches.set(request.key, request.options);
            continue;
          }
          if (!statsCacheEntryIsDirty(entry, now, gen)) continue;
          const age = now - Number(entry.fetchedAt);
          const minAge = day === today ? DAY_STRIP_TODAY_MIN_AGE_MS : DAY_STRIP_PAST_MIN_AGE_MS;
          if (Number.isFinite(age) && age >= minAge) fetches.set(request.key, request.options);
          else {
            const remaining = Math.max(0, minAge - (Number.isFinite(age) ? age : 0));
            nextAgeDelay = nextAgeDelay === null ? remaining : Math.min(nextAgeDelay, remaining);
          }
        } catch (error) {
          // One stale view never blocks its peers.
        }
      }
      if (nextAgeDelay === null) this.gapSectionClearAgeRecheck();
      else this.gapSectionScheduleAgeRecheck(nextAgeDelay);
      for (const options of fetches.values()) {
        try {
          const pending = this.apiStatsFetch(options);
          if (pending && typeof pending.catch === "function") pending.catch(() => {});
        } catch (error) {
          // The shared stats queue owns fetch failures.
        }
      }
    } catch (error) {
      // Revalidation is best-effort.
    }
  }
}
