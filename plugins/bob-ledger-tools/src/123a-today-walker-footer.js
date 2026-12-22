// Today-walk footer panel for family `t`. It reads the versioned queue API
// and current editor position; it never changes the ledger or task notes.
const TODAY_WALKER_FOOTER_HUES = new Set([
  "aqua", "blue", "green", "magenta", "orange", "red", "violet", "yellow",
]);

// Label shared byte-for-byte with `bob walks` (`docs/walks.md` in bob-cli).
// Empty unless the TODAY badge is red.
function walkerFooterTodayAttentionLabel(budget) {
  if (todayBadgeTone(budget) !== "red") return "";
  const { count, cap } = budget.links;
  return `Today: ${count}/${cap} links · ${count - cap} over limit`;
}

// Push the red TODAY badge through nav `api.walkMode` v9. It reads the cached
// budget for the current day and path only: no queue build, Tasks read, or
// disk access. Never throws; older nav gets no call.
function walkerFooterPushTodayAttention(plugin, route, now = new Date()) {
  try {
    const api = plugin && typeof plugin.dependencyNavApi === "function"
      ? plugin.dependencyNavApi()
      : null;
    const walkMode = api && api.walkMode;
    if (
      !walkMode ||
      !(Number(walkMode.version) >= 9) ||
      typeof walkMode.setAttention !== "function"
    ) {
      return;
    }
    const ready = Boolean(route) && !route.legacy &&
      typeof plugin.isTodayCacheReady === "function" &&
      plugin.isTodayCacheReady(now) === true;
    const label = ready
      ? walkerFooterTodayAttentionLabel(plugin.todayCache.budgetSummary)
      : "";
    walkMode.setAttention("t", label
      ? { tier: "over", label: route.mode === "t" ? label : `${label} — click to show` }
      : null);
  } catch (_error) {
    // A stale or throwing nav listener never blocks footer painting.
  }
}

function todayWalkerFooterNextWake(value) {
  const text = String(value || "");
  const match = /T(\d{2}):(\d{2})/.exec(text) || /^(\d{2}):(\d{2})$/.exec(text);
  return match ? `next ${match[1]}:${match[2]}` : "";
}

function todayWalkerFooterValidHue(value) {
  return typeof value === "string" && TODAY_WALKER_FOOTER_HUES.has(value)
    ? value
    : null;
}

function todayWalkerFooterContextHue(group) {
  if (!group || group.exempt === true || group.unnamed === true) return null;
  return todayWalkerFooterValidHue(group.baseHue);
}

function todayWalkerFooterGroupToken(group) {
  if (!group) return null;
  const label = String(group.displayLabel || group.label || "");
  return {
    key: group.id,
    label: `${group.running === true ? "▶ " : ""}${label}`,
    count: group.count,
    themeHue: group.exempt === true || group.unnamed === true
      ? null
      : todayWalkerFooterValidHue(group.baseHue),
    running: group.running === true,
  };
}

function todayWalkerFooterOccupiedGroups(groups, fromIndex = -1) {
  const occupied = (Array.isArray(groups) ? groups : [])
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => group && Number(group.count) > 0);
  if (!Number.isInteger(fromIndex) || fromIndex < 0) {
    return occupied.map(({ group }) => todayWalkerFooterGroupToken(group));
  }
  const remaining = occupied.filter(({ index }) => index !== fromIndex);
  const split = remaining.findIndex(({ index }) => index > fromIndex);
  const ordered = split < 0
    ? remaining
    : remaining.slice(split).concat(remaining.slice(0, split));
  return ordered.map(({ group }) => todayWalkerFooterGroupToken(group));
}

function todayWalkerFooterGroupsText(groups) {
  return (Array.isArray(groups) ? groups : [])
    .filter(Boolean)
    .map((group) => `${group.label}${Number.isInteger(group.count) ? ` ${group.count}` : ""}`)
    .join(" · ");
}

function freshnessFooterPaintTodayAttributes(el, parts, view) {
  const active = Boolean(view && view.visible && view.panel === "today");
  const hue = active ? todayWalkerFooterValidHue(view.contextHue) : null;
  if (parts && parts.context) {
    if (hue) freshnessFooterSetAttr(parts.context, "data-theme-hue", hue);
    else freshnessFooterRemoveAttr(parts.context, "data-theme-hue");
  }
  if (parts && parts.meter) {
    freshnessFooterToggleClass(
      parts.meter,
      "bob-freshness-meter-over",
      Boolean(active && (view.meterOver || view.meterTone === "warn")),
    );
  }
}

function todayWalkerFooterDailyCursor(snapshot, cursor) {
  if (
    !cursor || typeof cursor.path !== "string" ||
    !Number.isInteger(cursor.line0) || !snapshot || !snapshot.dailyPath ||
    !sameVaultPath(cursor.path, snapshot.dailyPath)
  ) return null;
  const line1 = cursor.line0 + 1;
  const ledger = snapshot.ledgerMap || {};
  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
  const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
  const hit = ledger.linksByLine && ledger.linksByLine[line1];
  if (hit && Number.isInteger(hit.entryIndex) && hit.entryIndex >= 0) {
    const entry = entries[hit.entryIndex] || null;
    const groupIndex = Number.isInteger(hit.groupIndex) && hit.groupIndex >= 0
      ? hit.groupIndex
      : entry && Number.isInteger(entry.groupIndex) ? entry.groupIndex : -1;
    return { kind: "link", entry, groupIndex };
  }
  const span = ledger.entrySpanByLine && ledger.entrySpanByLine[line1];
  if (span && Number.isInteger(span.groupIndex) && span.groupIndex >= 0) {
    const group = groups[span.groupIndex];
    if (group && Number(group.count) > 0) {
      return { kind: "header", entry: null, groupIndex: span.groupIndex };
    }
  }
  return null;
}

function todayWalkerFooterCurrent(entries, cursor) {
  if (!cursor || !Array.isArray(entries) || entries.length === 0) return null;
  return freshnessMatchQueueCursor(entries, cursor);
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
        : `${sessions === 1 ? "1 session" : `${sessions} sessions`}`;
    const meterTone = over ? "warn" : "";
    const nextWake = todayWalkerFooterNextWake(counts.nextWakeAt);
    const cursor = options.cursor || null;
    const current = todayWalkerFooterCurrent(entries, cursor);
    const daily = current ? null : todayWalkerFooterDailyCursor(snapshot, cursor);
    let entry = current;
    let groupIndex = current && Number.isInteger(current.groupIndex)
      ? current.groupIndex
      : -1;
    let mode = "today";
    let dueText;
    let contextText = "";
    let contextHue = null;
    let detailText = "";
    let hintText = "";
    let footerGroups = [];
    let footerMeter = meterText;
    let footerMeterTone = meterTone;
    let meterOver = over;

    if (current) {
      dueText = `Today ${current.rank}/${current.total || total}`;
      const group = groups[groupIndex] || null;
      const label = String((group && (group.displayLabel || group.label)) || current.groupLabel || "");
      contextText = `${group && group.running === true ? "▶ " : ""}${label} ${current.groupRank}/${current.groupTotal}`.trim();
      contextHue = todayWalkerFooterContextHue(group);
      if (group && group.running === true && group.range) {
        detailText = String(group.range);
      } else if (current.offClock === true) {
        detailText = "◌ off-clock";
      } else if (current.alsoRunningRange || Number(current.extraGroups) > 0) {
        detailText = current.alsoRunningRange
          ? `Also ▶ ${current.alsoRunningRange}`
          : `+${current.extraGroups} more`;
      } else if (options.workLog && options.workLog.date) {
        detailText = laneWalkerFooterAgeLabel("worked", options.workLog.date, snapshot.date);
      } else if (current.created) {
        detailText = laneWalkerFooterAgeLabel("created", current.created, snapshot.date);
      }
      hintText = current.isBlocked === true ? "Ctrl+Shift+B deps" : "Ctrl+Enter done";
      footerGroups = todayWalkerFooterOccupiedGroups(groups, groupIndex);
    } else if (daily && daily.kind === "link" && daily.entry) {
      entry = daily.entry;
      groupIndex = daily.groupIndex;
      const group = groups[groupIndex] || null;
      const label = String((group && (group.displayLabel || group.label)) || entry.groupLabel || "");
      dueText = `Today ${total}`;
      contextText = `${group && group.running === true ? "▶ " : ""}${label} ${entry.groupRank}/${entry.groupTotal}`.trim();
      contextHue = todayWalkerFooterContextHue(group);
      hintText = "]] open task";
      footerGroups = todayWalkerFooterOccupiedGroups(groups, groupIndex);
    } else if (daily && daily.kind === "header") {
      groupIndex = daily.groupIndex;
      const group = groups[groupIndex] || null;
      const label = String(group && (group.displayLabel || group.label) || "");
      dueText = `Today ${total}`;
      contextText = `${group.running === true ? "▶ " : ""}${label}`.trim();
      contextHue = todayWalkerFooterContextHue(group);
      hintText = "]] enter";
      footerGroups = todayWalkerFooterOccupiedGroups(groups, groupIndex);
    } else if (entries.length > 0) {
      dueText = `Today ${total}`;
      contextText = "]] next";
      hintText = options.quickRoll && typeof options.quickRoll.compact === "string"
        ? options.quickRoll.compact
        : "";
      footerGroups = todayWalkerFooterOccupiedGroups(groups);
    } else {
      mode = "clear";
      const unresolved = Number.isInteger(counts.unresolved) && counts.unresolved > 0
        ? counts.unresolved
        : 0;
      const unresolvedHint = unresolved === 0
        ? ""
        : unresolved === 1 ? "1 link unresolved" : `${unresolved} links unresolved`;
      if (counts.hasSection === true && over) {
        // Unresolved and prose links count toward the limit but are not walk
        // stops, so keep the red meter and offer no landing.
        dueText = "No walkable tasks";
        contextText = snoozed > 0 ? `⏰ ${snoozed} snoozed` : "";
        hintText = unresolvedHint || (snoozed > 0 ? nextWake : "");
      } else {
        footerMeter = "";
        footerMeterTone = "";
        meterOver = false;
        if (counts.hasSection !== true) {
          dueText = "No plan yet";
        } else {
          dueText = "Today clear";
          contextText = snoozed > 0 ? `⏰ ${snoozed} snoozed` : "";
          hintText = snoozed > 0 ? nextWake : unresolvedHint || "]w pulls from lanes";
        }
      }
    }
    const groupsText = todayWalkerFooterGroupsText(footerGroups);
    const tooltip = [dueText, contextText, detailText, groupsText, footerMeter, hintText]
      .filter(Boolean).join(" · ");
    return {
      visible: true,
      panel: "today",
      mode,
      glyph: "🍅",
      hue: null,
      contextHue,
      walk: total,
      commitments: 0,
      dueText,
      contextText,
      detailText,
      detailCompactText: detailText.length > 44 ? `${detailText.slice(0, 43)}…` : detailText,
      hintText,
      groups: footerGroups,
      groupsText,
      meterText: footerMeter,
      meterTone: footerMeterTone,
      meterOver,
      tooltip,
      ariaLabel: [dueText, contextText, detailText, footerMeter, hintText].filter(Boolean).join(" · "),
      current: entry ? {
        key: entry.key || null,
        rank: entry.rank,
        total: entry.total || total,
        groupIndex,
        groupRank: entry.groupRank,
        groupTotal: entry.groupTotal,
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
    const snapshot = api.queue();
    const entries = snapshot && Array.isArray(snapshot.entries) ? snapshot.entries : [];
    let cursor = typeof plugin.freshnessFooterCursor === "function"
      ? plugin.freshnessFooterCursor(false)
      : null;
    const current = freshnessMatchQueueCursor(entries, cursor);
    const previewable = Boolean(
      cursor && typeof cursor.sourceLine === "string" &&
      POMODORO_CLOCK_TASK_LINE_RE.test(cursor.sourceLine),
    );
    let workLog = null;
    let quickRoll = null;
    if (cursor && (current || previewable)) {
      const source = plugin.freshnessFooterCursor(true);
      if (source && source.path === cursor.path && source.line0 === cursor.line0) {
        cursor = source;
        if (current && Array.isArray(source.sourceLines)) {
          workLog = laneWalkerFooterReadLatestWorkLog(source.sourceLines, current.lineNumber);
        }
        if (!current && previewable && Array.isArray(source.sourceLines)) {
          const nav = typeof plugin.dependencyNavApi === "function"
            ? plugin.dependencyNavApi()
            : null;
          const namespace = nav && nav.quickRoll;
          if (namespace && Number(namespace.version) >= 1 && typeof namespace.preview === "function") {
            quickRoll = namespace.preview({ lines: source.sourceLines, line: source.line0 });
          }
        }
      }
    }
    const navApi = typeof plugin.dependencyNavApi === "function"
      ? plugin.dependencyNavApi()
      : null;
    const view = todayWalkerFooterView(snapshot, {
      navVersion: navApi && navApi.walkMode ? Number(navApi.walkMode.version) : 0,
      cursor,
      workLog,
      quickRoll,
      todayText: snapshot && snapshot.date,
    });
    const paintKey = [
      "walker:t", view.visible ? "1" : "0", view.mode, view.hue,
      view.dueText, view.contextText, view.contextHue, view.detailText,
      view.hintText, view.meterText, view.meterTone, view.meterOver,
      view.groupsText, view.tooltip, view.current && view.current.key ? view.current.key : "",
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
