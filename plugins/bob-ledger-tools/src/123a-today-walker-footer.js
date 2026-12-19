// Today-walk footer panel for family `t`. It reads the versioned queue API
// and current editor position; it never changes the ledger or task notes.
const TODAY_WALKER_FOOTER_HUES = new Set([
  "aqua", "blue", "green", "magenta", "orange", "red", "violet", "yellow",
]);

function todayWalkerFooterNextWake(value) {
  const match = /T(\d{2}):(\d{2})/.exec(String(value || ""));
  return match ? `next ${match[1]}:${match[2]}` : "";
}

function todayWalkerFooterCurrent(snapshot, cursor) {
  const entries = Array.isArray(snapshot && snapshot.entries) ? snapshot.entries : [];
  if (cursor && typeof cursor.path === "string" && Number.isInteger(cursor.line0)) {
    const direct = entries.find((entry) =>
      entry && entry.path === cursor.path && entry.lineNumber === cursor.line0,
    );
    if (direct) return direct;

    if (snapshot.dailyPath && cursor.path === snapshot.dailyPath) {
      const line = cursor.line0 + 1;
      const ledger = snapshot.ledgerMap || {};
      const link = ledger.linksByLine && ledger.linksByLine[line];
      if (link && Number.isInteger(link.entryIndex) && link.entryIndex >= 0) {
        return entries[link.entryIndex] || null;
      }
      const groupIndex = link && Number.isInteger(link.groupIndex)
        ? link.groupIndex
        : ledger.entrySpanByLine && ledger.entrySpanByLine[line]
          ? ledger.entrySpanByLine[line].groupIndex
          : -1;
      const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
      const group = groupIndex >= 0 ? groups[groupIndex] : null;
      if (group && group.first) return group.first;
    }
  }

  const groups = Array.isArray(snapshot && snapshot.groups) ? snapshot.groups : [];
  const counts = snapshot && snapshot.counts ? snapshot.counts : {};
  const running = Number.isInteger(counts.runningGroupIndex)
    ? groups[counts.runningGroupIndex]
    : null;
  return (running && running.first) || entries[0] || null;
}

function todayWalkerFooterView(snapshot, options = {}) {
  try {
    if (Number.isInteger(options.navVersion) && options.navVersion < 8) {
      return freshnessFooterHiddenView();
    }
    if (options.hidden === true || !snapshot || snapshot.available !== true) {
      return freshnessFooterHiddenView();
    }
    const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
    const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
    const counts = snapshot.counts && typeof snapshot.counts === "object"
      ? snapshot.counts
      : {};
    const current = todayWalkerFooterCurrent(snapshot, options.cursor);
    const total = Number.isInteger(counts.total) ? counts.total : entries.length;
    const sessions = Number.isInteger(counts.groups) ? counts.groups : groups.length;
    const snoozed = Number.isInteger(counts.snoozed) && counts.snoozed > 0
      ? counts.snoozed
      : 0;
    const over = counts.linksOver === true ||
      (Number.isFinite(Number(counts.linksOver)) && Number(counts.linksOver) > 0);
    const linksCount = Number.isInteger(counts.linksCount) ? counts.linksCount : 0;
    const linksCap = Number.isInteger(counts.linksCap) ? counts.linksCap : null;
    const meterText = over
      ? `${linksCount}/${linksCap === null ? "?" : linksCap} links`
      : snoozed > 0
        ? `⏰ ${snoozed} snoozed`
        : `${sessions} sessions`;
    const meterTone = over ? "warn" : "";
    const nextWake = todayWalkerFooterNextWake(counts.nextWakeAt);
    const dueText = current
      ? `Today ${current.rank}/${current.total || total}`
      : "Today clear";
    const group = current && Number.isInteger(current.groupIndex)
      ? groups[current.groupIndex]
      : null;
    const groupLabel = current && typeof current.groupLabel === "string"
      ? current.groupLabel
      : group && (group.displayLabel || group.label)
        ? group.displayLabel || group.label
        : "";
    const contextText = current && Number.isInteger(current.groupRank) &&
      Number.isInteger(current.groupTotal) && current.groupTotal > 0
      ? `${groupLabel} ${current.groupRank}/${current.groupTotal}`
      : groupLabel;
    const detailText = current && typeof current.text === "string" ? current.text : "";
    const hue = current && TODAY_WALKER_FOOTER_HUES.has(current.groupHue)
      ? current.groupHue
      : "";
    const hintText = nextWake || (entries.length ? "]] next task · ]} next session" : "No open task links");
    const tooltip = [
      current ? `${dueText} · ${contextText}` : dueText,
      detailText,
      meterText,
      nextWake && snoozed ? `${snoozed} snoozed · ${nextWake}` : "",
      entries.length ? "]] next task · [t previous · ]} next session · [{ previous session" : "",
    ].filter(Boolean).join("\n");
    return {
      visible: true,
      panel: "today",
      mode: "today",
      glyph: "🍅",
      hue,
      walk: total,
      commitments: 0,
      dueText,
      contextText,
      detailText,
      detailCompactText: detailText.length > 44 ? `${detailText.slice(0, 43)}…` : detailText,
      hintText,
      groups: [],
      groupsText: "",
      meterText,
      meterTone,
      tooltip,
      ariaLabel: [dueText, contextText, detailText, meterText, nextWake].filter(Boolean).join(" · "),
      current: current ? {
        key: current.key || null,
        rank: current.rank,
        total: current.total || total,
        groupIndex: current.groupIndex,
        groupRank: current.groupRank,
        groupTotal: current.groupTotal,
      } : null,
      action: "jump",
      answer: null,
    };
  } catch (_error) {
    return freshnessFooterHiddenView();
  }
}

function todayWalkerFooterHide(plugin) {
  const view = freshnessFooterHiddenView();
  const paintKey = "walker:t:hidden";
  if (plugin.freshnessFooterPaintKey !== paintKey || !plugin.freshnessFooterParts) {
    plugin.freshnessFooterLastView = view;
    plugin.freshnessFooterPaintKey = paintKey;
    plugin.freshnessFooterParts = freshnessFooterPaint(plugin.freshnessStatusEl, view);
  }
}

function todayWalkerFooterRequest(plugin) {
  try {
    const route = walkerFooterWalkMode(plugin);
    if (route.legacy || route.mode !== "t") return false;
    const api = plugin && typeof plugin.todayWalkApi === "function"
      ? plugin.todayWalkApi()
      : null;
    if (!api || Number(api.version) < 1 || typeof api.queue !== "function") {
      todayWalkerFooterHide(plugin);
      return false;
    }
    const navApi = typeof plugin.dependencyNavApi === "function"
      ? plugin.dependencyNavApi()
      : null;
    const view = todayWalkerFooterView(api.queue(), {
      navVersion: navApi && navApi.walkMode ? Number(navApi.walkMode.version) : 0,
      cursor: typeof plugin.freshnessFooterCursor === "function"
        ? plugin.freshnessFooterCursor(false)
        : null,
    });
    const paintKey = [
      "walker:t", view.visible ? "1" : "0", view.hue, view.dueText,
      view.contextText, view.detailText, view.hintText, view.meterText,
      view.tooltip, view.current && view.current.key ? view.current.key : "",
    ].join("\0");
    if (paintKey === plugin.freshnessFooterPaintKey && plugin.freshnessFooterParts) {
      return true;
    }
    plugin.freshnessFooterLastView = view;
    plugin.freshnessFooterPaintKey = paintKey;
    plugin.freshnessFooterParts = freshnessFooterPaint(plugin.freshnessStatusEl, view);
    return true;
  } catch (_error) {
    try {
      todayWalkerFooterHide(plugin);
    } catch (_ignored) {
      // A broken queue provider still cannot escape into the status bar.
    }
    return false;
  }
}

function todayWalkerFooterSubscribeThemes(plugin) {
  try {
    if (!plugin || typeof plugin.onThemesChange !== "function") return null;
    const unsubscribe = plugin.onThemesChange(() => {
      try {
        if (typeof plugin.scheduleFreshnessStatusBar === "function") {
          plugin.scheduleFreshnessStatusBar();
        }
      } catch (_error) {
        // A theme refresh never blocks the catalog update.
      }
    });
    if (typeof plugin.register === "function" && typeof unsubscribe === "function") {
      plugin.register(() => unsubscribe());
    }
    return unsubscribe;
  } catch (_error) {
    return null;
  }
}
