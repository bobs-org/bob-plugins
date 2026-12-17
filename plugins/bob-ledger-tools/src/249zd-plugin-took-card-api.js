// Cross-plugin Took card API. The caller supplies a provisional Today/ribbon
// snapshot, then Bob's dry-run past_record offer when it arrives.

class BobLedgerToolsTookCardMixin {
  tookCardApi() {
    return Object.freeze({
      version: 1,
      open: (args) => this.tookCardOpen(args),
    });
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

