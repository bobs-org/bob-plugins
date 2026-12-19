class BobLedgerToolsTodayWalkMixin {
  todayWalkOpenEditorBlockStamp() {
    try {
      const workspace = this.app && this.app.workspace;
      if (!workspace || typeof workspace.getLeavesOfType !== "function") {
        return "";
      }
      const parts = [];
      const leaves = workspace.getLeavesOfType("markdown") || [];
      for (const leaf of leaves) {
        const path =
          leaf && leaf.view && leaf.view.file && typeof leaf.view.file.path === "string"
            ? leaf.view.file.path
            : "";
        const editor = leaf && leaf.view ? leaf.view.editor : null;
        const cm = editor && editor.cm;
        const doc = cm && cm.state ? cm.state.doc : null;
        let lines = 0;
        let length = 0;
        if (doc) {
          lines = Number.isFinite(doc.lines) ? doc.lines : 0;
          length = Number.isFinite(doc.length) ? doc.length : 0;
        }
        parts.push(`${path}:${lines}:${length}`);
      }
      parts.sort();
      return parts.join("\n");
    } catch (error) {
      return "";
    }
  }

  todayWalkBlockLineFor(path, blockId) {
    try {
      const id = typeof blockId === "string" ? blockId : "";
      const target = todayWalkWithMdPath(path);
      if (!id || !target) {
        return null;
      }
      const workspace = this.app && this.app.workspace;
      let leaves = [];
      if (workspace && typeof workspace.getLeavesOfType === "function") {
        leaves = workspace.getLeavesOfType("markdown") || [];
      }
      const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const suffix = new RegExp(`(?:^|\\s)\\^${escaped}\\s*$`);
      for (const leaf of leaves) {
        const filePath =
          leaf && leaf.view && leaf.view.file && typeof leaf.view.file.path === "string"
            ? leaf.view.file.path
            : "";
        if (!sameVaultPath(filePath, target)) {
          continue;
        }
        let text = "";
        const editor = leaf.view.editor;
        const cm = editor && editor.cm;
        const doc = cm && cm.state ? cm.state.doc : null;
        if (doc && typeof doc.toString === "function") {
          text = String(doc.toString());
        } else if (editor && typeof editor.getValue === "function") {
          text = String(editor.getValue());
        }
        if (!text) {
          continue;
        }
        const lines = text.split("\n");
        let hits = 0;
        let line = null;
        for (let index = 0; index < lines.length; index += 1) {
          if (suffix.test(String(lines[index] || ""))) {
            hits += 1;
            line = index;
          }
        }
        if (hits > 1) {
          return { duplicate: true };
        }
        if (hits === 1) {
          return { line };
        }
      }
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.getCache === "function") {
        const cache = metadataCache.getCache(target);
        const cachedLine = taskLinkMarkCachedBlockLine(cache, id);
        if (Number.isInteger(cachedLine)) {
          return { line: cachedLine };
        }
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  todayWalkExemptKeys(caps) {
    try {
      const effective = effectivePlanCaps(caps);
      return new Set(
        (effective.exempt || []).map((value) => normalizePlanComponent(value)),
      );
    } catch (error) {
      return new Set();
    }
  }

  apiTodayWalkQueue(now = new Date()) {
    try {
      const dateText = this.todayLocalDate(now);
      const tasks = planBlockTasks(this.app);
      if (!Array.isArray(tasks)) {
        return { available: false, reason: "tasks" };
      }
      const state = this.tasksCacheState();
      if (typeof state === "string" && state !== "Warm") {
        return { available: false, reason: "tasks" };
      }
      if (!this.isTodayCacheReady(now)) {
        return { available: false, reason: "today" };
      }
      let snoozedStamp = null;
      try {
        snoozedStamp =
          typeof this.snoozedCacheStamp === "function"
            ? this.snoozedCacheStamp()
            : null;
      } catch (error) {
        snoozedStamp = "error";
      }
      const themesRev = this.pomodoroThemesGeneration || 0;
      let capsKey = "";
      let exemptKeys = new Set();
      try {
        const loaded = loadPlanCaps();
        const effective = effectivePlanCaps(loaded && loaded.caps);
        capsKey = JSON.stringify(effective);
        exemptKeys = this.todayWalkExemptKeys(effective);
      } catch (error) {
        capsKey = "";
      }
      const todayCache = this.todayCache;
      const openEditorBlockStamp = this.todayWalkOpenEditorBlockStamp();
      const memo = this.todayWalkMemo;
      if (
        memo &&
        memo.tasks === tasks &&
        memo.dateText === dateText &&
        memo.todayCache === todayCache &&
        memo.snoozedStamp === snoozedStamp &&
        memo.themesRev === themesRev &&
        memo.capsKey === capsKey &&
        memo.openEditorBlockStamp === openEditorBlockStamp
      ) {
        return memo.result;
      }
      let snoozedCount = 0;
      let nextWakeAt = null;
      try {
        snoozedCount =
          typeof this.snoozedPlannedKeys === "function"
            ? this.snoozedPlannedKeys().length
            : 0;
        nextWakeAt =
          typeof this.snoozedNextWakeAt === "function"
            ? this.snoozedNextWakeAt()
            : null;
      } catch (error) {
        snoozedCount = 0;
        nextWakeAt = null;
      }
      const offClockKeys =
        todayCache && todayCache.offClockKeys instanceof Set
          ? todayCache.offClockKeys
          : new Set();
      let built = null;
      try {
        built = todayWalkQueueFromTasks(tasks, todayCache, {
          blockLineFor: (path, blockId) =>
            this.todayWalkBlockLineFor(path, blockId),
          hueFor: (key, raw) =>
            typeof this.pomodoroThemeHueFor === "function"
              ? this.pomodoroThemeHueFor(key, raw)
              : null,
          exemptKeys,
          isEvent: (task) =>
            snoozedIsEventTask(task, {
              dailyPath: todayCache ? todayCache.dailyPath : null,
              metadataCache: this.app && this.app.metadataCache,
              vault: this.app && this.app.vault,
            }),
          isOffClock: (key) => offClockKeys.has(key),
          snoozedCount,
          nextWakeAt,
        });
      } catch (error) {
        return { available: false, reason: "error" };
      }
      const result = Object.freeze({
        available: true,
        date: dateText,
        dailyPath: todayCache && todayCache.dailyPath ? todayCache.dailyPath : null,
        entries: built.entries,
        groups: built.groups,
        ledgerMap: built.ledgerMap,
        counts: built.counts,
      });
      this.todayWalkMemo = {
        tasks,
        dateText,
        todayCache,
        snoozedStamp,
        themesRev,
        capsKey,
        openEditorBlockStamp,
        result,
      };
      return result;
    } catch (error) {
      return { available: false, reason: "error" };
    }
  }

  todayWalkApi() {
    return Object.freeze({
      version: 1,
      queue: () => this.apiTodayWalkQueue(),
    });
  }
}
