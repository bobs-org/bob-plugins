// What the snoozed meter shows, on the day card's pill (`290e`) and on the
// plan block's fallback chip alike: the text after the glyph, whether a row is
// due, and the words for the tooltip and the accessible label.
function snoozedMeterFace(meter) {
  if (!meter || meter.chip !== true) return null;
  const text = typeof meter.text === "string" ? meter.text : "";
  return {
    text: text.replace(/^⏰\s*/, ""),
    due: meter.tone === "amber",
    label: meter.tooltip || "Snoozed tasks",
  };
}

class BobLedgerToolsSnoozedPlanChipMixin {
  snoozedPlanDataForRender(tasks, content, dailyPath, now) {
    const neutral = {
      isOffClockLink: undefined,
      snoozedAvailable: false,
      snoozedQueue: null,
      snoozedTodayCount: null,
    };
    try {
      const isOffClockLink =
        typeof this.planBudgetOffClockPredicate === "function" &&
        typeof content === "string"
          ? this.planBudgetOffClockPredicate(dailyPath, content)
          : undefined;
      const cache = this.snoozedCache;
      const cacheReady =
        Array.isArray(tasks) &&
        typeof content === "string" &&
        typeof this.isSnoozedCacheReady === "function" &&
        this.isSnoozedCacheReady(now) &&
        cache &&
        sameVaultPath(cache.dailyPath || "", dailyPath);
      const todayReady =
        typeof this.isTodayCacheReady === "function" &&
        this.isTodayCacheReady(now);
      if (!cacheReady || !todayReady) return neutral;
      const todayKeys =
        this.todayCache && Array.isArray(this.todayCache.keys)
          ? this.todayCache.keys
          : [];
      const rows = cache && Array.isArray(cache.rows) ? cache.rows : [];
      const queue = rows.map((row) => ({
        id: row && (row.key || row.identity),
        state: row && row.state,
        target: row && row.hhmm,
        minutes: row && row.minutes,
        on_clock:
          !!row &&
          row.state !== "blocked" &&
          typeof isOffClockLink === "function" &&
          !isOffClockLink(row.route, row.blockId),
      }));
      return {
        isOffClockLink,
        snoozedAvailable: true,
        snoozedQueue: queue,
        snoozedTodayCount: todayKeys.length,
      };
    } catch (error) {
      return neutral;
    }
  }

  paintSnoozedPlanChip(container, meter, dailyPath) {
    try {
      const face = snoozedMeterFace(meter);
      if (!container || !face) return null;
      const cls =
        "bob-plan-chip bob-plan-snoozed" +
        (face.due ? " bob-plan-snoozed-due" : "");
      const chip = container.createEl("a", { cls });
      const glyph = chip.createEl("span", { cls: "bob-snooze-plan-glyph" });
      glyph.setAttribute("aria-hidden", "true");
      chip.appendText(face.text);
      chip.setAttribute("href", "#");
      chip.setAttribute("title", face.label);
      chip.setAttribute("aria-label", face.label);
      chip.addEventListener("click", (event) => this.openSnoozedMeter(event, dailyPath));
      return chip;
    } catch (error) {
      return null;
    }
  }

  // Either home of the meter jumps to today's `## Snoozed`.
  openSnoozedMeter(event, dailyPath) {
    try {
      if (event && typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      if (event && typeof event.stopPropagation === "function") {
        event.stopPropagation();
      }
      if (typeof this.jumpToSnoozedSection === "function") {
        void this.jumpToSnoozedSection(dailyPath);
      }
    } catch (error) {
      // The meter stays readable if a workspace is closing.
    }
  }
}
