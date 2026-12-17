// Cross-plugin Took card API. The caller supplies a provisional Today/ribbon
// snapshot, then Bob's dry-run past_record offer when it arrives.

class BobLedgerToolsTookCardMixin {
  tookCardApi() {
    return Object.freeze({
      version: 1,
      open: (args) => this.tookCardOpen(args),
      snapshot: (now) => this.tookTodaySnapshot(now),
    });
  }

  // Synchronous lossless Today snapshot: the current daily path, local day,
  // and cached ledger text. Null when the Today cache is unready or stale
  // after rollover. Eligibility must scan this text; todayKeys /
  // todayLinkDetails / todayRunningEntryLine omit duplicates and childless
  // timers.
  tookTodaySnapshot(now = new Date()) {
    try {
      const clock = now instanceof Date ? now : new Date();
      if (
        typeof this.isTodayCacheReady === "function" &&
        !this.isTodayCacheReady(clock)
      ) {
        return null;
      }
      const dailyPath =
        typeof this.currentTodayDailyPath === "function"
          ? this.currentTodayDailyPath(clock)
          : null;
      if (!dailyPath) {
        return null;
      }
      const cache = this.todayCache;
      if (!cache || !sameVaultPath(cache.dailyPath || "", dailyPath)) {
        return null;
      }
      const day =
        typeof this.todayLocalDate === "function"
          ? this.todayLocalDate(clock)
          : null;
      if (!day || cache.date !== day) {
        return null;
      }
      const saved = this.pomodoroTaskThemeTodayLedger;
      if (
        !saved ||
        !sameVaultPath(saved.path || "", dailyPath) ||
        typeof saved.content !== "string"
      ) {
        return null;
      }
      return Object.freeze({
        path: dailyPath,
        day,
        text: saved.content,
      });
    } catch (_error) {
      return null;
    }
  }

  tookCardProvisional(args) {
    try {
      const source = args && args.provisional && typeof args.provisional === "object"
        ? args.provisional
        : args && typeof args === "object" ? args : {};
      let ribbon = source.ribbon && typeof source.ribbon === "object" ? source.ribbon : null;
      if (!ribbon && typeof dayRibbonBuild === "function") {
        let cached = null;
        if (source.todayReport || source.report) {
          cached = { report: source.todayReport || source.report, fetchedAt: source.fetchedAt };
        } else if (typeof this.statsPeek === "function") {
          cached = this.statsPeek({});
        }
        const today = typeof source.day === "string" && source.day
          ? source.day
          : typeof source.date === "string" && source.date
            ? source.date
            : (typeof this.dayRibbonLocalToday === "function" ? this.dayRibbonLocalToday() : "");
        const localToday = typeof this.dayRibbonLocalToday === "function" ? this.dayRibbonLocalToday() : today;
        if (cached && cached.report && today) {
          const liveMinute = typeof this.dayRibbonNowMinute === "function" ? this.dayRibbonNowMinute() : "";
          ribbon = dayRibbonBuild(cached.report, today, {
            localToday,
            fetchedAt: source.fetchedAt || cached.fetchedAt,
            liveMinuteOverride: source.liveMinute || liveMinute,
          });
        }
      }
      return tookCardNormalizeProvisional({ provisional: { ...source, ribbon } });
    } catch (_error) {
      return tookCardNormalizeProvisional(args);
    }
  }

  tookCardOpen(args = {}) {
    const provisional = this.tookCardProvisional(args);
    return new Promise((resolve) => {
      let modal;
      try {
        modal = new TookCardModal(this.app, provisional, {
          validateRaw: args && typeof args.validateRaw === "function" ? args.validateRaw : null,
          onDone: resolve,
        });
        modal.open();
      } catch (_error) {
        resolve({ cancel: true });
        return;
      }
      const offer = args && args.offer;
      if (offer && typeof offer.then === "function") {
        offer.then((value) => modal.acceptOffer(value), () => modal.showError("Bob's time-window offer could not be loaded."));
      } else if (offer) {
        modal.acceptOffer(offer);
      }
    });
  }
}

