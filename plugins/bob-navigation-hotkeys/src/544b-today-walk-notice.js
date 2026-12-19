// Today-walk notice models (pure): landing and empty cards plus the
// plain-text fallback. Moved here so `544a` stays under the fragment
// line ceiling.

// Latest Work Log entry for the task (shared lane-walk reader).
function todayWalkReadWorkLog(content, taskLine) {
  try {
    return readLatestWorkLog(content, taskLine);
  } catch (error) {
    return null;
  }
}

function todayWalkNoteName(path) {
  const base = String(path || "").split("/").pop() || "";
  return base.replace(/\.md$/i, "");
}

function todayWalkSameVaultPath(left, right) {
  try {
    return normalizeVaultRelativePath(left) === normalizeVaultRelativePath(right);
  } catch (_error) {
    return String(left || "") === String(right || "");
  }
}

function todayWalkFormatWakeClock(value) {
  const text = String(value || "");
  const match = /T(\d{2}):(\d{2})/.exec(text) || /^(\d{2}):(\d{2})$/.exec(text);
  return match ? `${match[1]}:${match[2]}` : "";
}

function todayWalkHintAction(entry) {
  if (entry && entry.isBlocked === true) {
    return "deps";
  }
  if (entry && entry.isEvent === true) {
    return "done";
  }
  return "done-snooze";
}

// Pure notice model for one landing. `context` is
// `{ rank, total, wrapped, list, groups, workLog }`; `list` is the full
// walked entry list for the rail, `groups` the occupied groups.
function buildTodayWalkNoticeModel(entry, context = {}) {
  try {
    const rank =
      Number.isInteger(context.rank) && context.rank >= 1
        ? context.rank
        : Number.isInteger(entry && entry.rank)
          ? entry.rank
          : 1;
    const total =
      Number.isInteger(context.total) && context.total >= 1
        ? context.total
        : Number.isInteger(entry && entry.total)
          ? entry.total
          : 1;
    const groupRank =
      Number.isInteger(entry && entry.groupRank) ? entry.groupRank : 1;
    const groupTotal =
      Number.isInteger(entry && entry.groupTotal) ? entry.groupTotal : 1;
    const groupLabel =
      entry && typeof entry.groupLabel === "string" && entry.groupLabel
        ? entry.groupLabel
        : "Unnamed Pomodoro";
    const list = Array.isArray(context.list) ? context.list : null;
    const groups = Array.isArray(context.groups) ? context.groups : null;
    const wrapped = context.wrapped === true;
    const title = cleanTaskDisplayText(
      (entry && entry.originalMarkdown) || (entry && entry.text) || "",
    );
    const noteName = typeof context.noteName === "string" && context.noteName
      ? context.noteName
      : context.dailyPath && entry && todayWalkSameVaultPath(entry.path, context.dailyPath)
        ? "Today"
        : todayWalkNoteName(entry && entry.path);
    const groupExempt = Boolean(entry && entry.groupExempt === true);
    const workLog =
      context.workLog && typeof context.workLog === "object"
        ? context.workLog
        : null;
    const created =
      entry && typeof entry.created === "string" && entry.created
        ? entry.created
        : null;
    const railEntries = list
      ? list.map((item) => ({
          key: item && item.key,
          groupId: item && item.groupId,
          hue: (item && item.groupHue) || null,
          current: Boolean(item && entry && item.key === entry.key),
        }))
      : null;
    const railGroups = groups
      ? groups.map((group) => ({
          groupId: group && group.id,
          hue: (group && group.baseHue) || null,
          count: group && Number.isInteger(group.count) ? group.count : 0,
          current: Boolean(group && entry && group.id === entry.groupId),
        }))
      : null;
    const railCount = railEntries ? railEntries.length : total;
    const model = {
      empty: false,
      key: entry && entry.key,
      groupId: entry && entry.groupId,
      groupLabel,
      groupRank,
      groupTotal,
      groupRunning: entry && entry.groupRunning === true,
      groupRange:
        entry && typeof entry.groupRange === "string" ? entry.groupRange : null,
      groupHue: (entry && entry.groupHue) || null,
      groupExempt,
      groupParts: entry && Array.isArray(entry.groupParts) ? entry.groupParts : null,
      rank,
      total,
      offClock: entry && entry.offClock === true,
      lane: entry && typeof entry.lane === "string" ? entry.lane : null,
      isEvent: entry && entry.isEvent === true,
      isBlocked: entry && entry.isBlocked === true,
      extraGroups: Number.isInteger(entry && entry.extraGroups)
        ? entry.extraGroups
        : 0,
      alsoRunningRange:
        entry && typeof entry.alsoRunningRange === "string"
          ? entry.alsoRunningRange
          : null,
      title,
      noteName,
      workLog,
      created,
      wrapped,
      hintAction: todayWalkHintAction(entry),
      railMode: railCount > 30 ? "bar" : "dots",
      railEntries: railEntries ? Object.freeze(railEntries) : null,
      railGroups: railGroups ? Object.freeze(railGroups) : null,
      railTotal: railCount,
    };
    model.text = formatTodayWalkNoticeText(model);
    return Object.freeze(model);
  } catch (error) {
    const fallback = {
      empty: false,
      key: null,
      groupId: null,
      groupLabel: "Unnamed Pomodoro",
      groupRank: 1,
      groupTotal: 1,
      groupRunning: false,
      groupRange: null,
      groupHue: null,
      groupExempt: false,
      groupParts: null,
      rank: 1,
      total: 1,
      offClock: false,
      lane: null,
      isEvent: false,
      isBlocked: false,
      extraGroups: 0,
      alsoRunningRange: null,
      title: "(untitled task)",
      noteName: "",
      workLog: null,
      created: null,
      wrapped: false,
      hintAction: "done-snooze",
      railMode: "dots",
      railEntries: null,
      railGroups: null,
      railTotal: 1,
    };
    fallback.text = formatTodayWalkNoticeText(fallback);
    return Object.freeze(fallback);
  }
}

function buildTodayWalkEmptyNoticeModel(counts = {}) {
  try {
    const hasSection = counts.hasSection === true;
    const total = Math.max(0, Math.floor(numericOrDefault(counts.total, 0)));
    const snoozed = Math.max(0, Math.floor(numericOrDefault(counts.snoozed, 0)));
    const unresolved = Math.max(
      0,
      Math.floor(numericOrDefault(counts.unresolved, 0)),
    );
    const nextWakeAt = todayWalkFormatWakeClock(counts.nextWakeAt) || null;
    if (!hasSection) {
      const text = "🍅 No plan yet";
      return Object.freeze({
        empty: true,
        kind: "no-plan",
        title: "No plan yet",
        snoozed,
        nextWakeAt,
        unresolved,
        text,
      });
    }
    if (total === 0 && snoozed > 0) {
      const parts = [
        "🍅 Today clear",
        `⏰ ${snoozed} snoozed`,
      ];
      if (nextWakeAt) {
        parts.push(`next ${nextWakeAt}`);
      }
      return Object.freeze({
        empty: true,
        kind: "clear-snoozed",
        title: "Today clear",
        snoozed,
        nextWakeAt,
        unresolved,
        text: parts.join(" · "),
      });
    }
    if (total === 0) {
      const parts = ["🍅 Today clear", "]w pulls from lanes"];
      if (unresolved > 0) {
        parts.push(
          unresolved === 1 ? "1 link unresolved" : `${unresolved} links unresolved`,
        );
      }
      return Object.freeze({
        empty: true,
        kind: "clear",
        title: "Today clear",
        snoozed,
        nextWakeAt,
        unresolved,
        text: parts.join(" · "),
      });
    }
    return Object.freeze({
      empty: true,
      kind: "clear",
      title: "Today clear",
      snoozed,
      nextWakeAt,
      unresolved,
      text: "🍅 Today clear",
    });
  } catch (error) {
    return Object.freeze({
      empty: true,
      kind: "clear",
      title: "Today clear",
      snoozed: 0,
      nextWakeAt: null,
      unresolved: 0,
      text: "🍅 Today clear",
    });
  }
}

function formatTodayWalkNoticeText(model) {
  try {
    if (!model || typeof model !== "object") {
      return "";
    }
    if (model.empty === true) {
      return typeof model.text === "string" && model.text
        ? model.text
        : "🍅 Today clear";
    }
    const running = model.groupRunning === true ? "▶ " : "";
    const head = `🍅 ${running}${model.groupLabel} ${model.groupRank}/${model.groupTotal} · Today ${model.rank}/${model.total}`;
    const title = String(model.title || "").trim() || "(untitled task)";
    const parts = [`${head} — ${title}`];
    if (model.groupRange && model.groupRunning === true) {
      parts.push(model.groupRange);
    }
    if (model.offClock === true) {
      parts.push("◌ off-clock");
    }
    if (Number.isInteger(model.extraGroups) && model.extraGroups > 0) {
      parts.push(
        model.extraGroups === 1 ? "+1 more" : `+${model.extraGroups} more`,
      );
    }
    if (model.alsoRunningRange) {
      parts.push(`Also ▶ ${model.alsoRunningRange}`);
    }
    if (model.workLog && model.workLog.date && model.workLog.summary) {
      parts.push(laneWalkWorkLogLabel(model.workLog));
    } else if (model.created) {
      parts.push(`created ${reviewShortDate(model.created)}`);
    }
    if (model.hintAction === "deps") {
      parts.push("[Ctrl+Shift+B] deps");
    } else if (model.hintAction === "done") {
      parts.push("[Ctrl+Enter] done");
    } else {
      parts.push("[Ctrl+Enter] done · [Alt+Z] snooze");
    }
    let text = parts.join(" · ");
    if (model.wrapped === true) {
      text += " · wrapped around";
    }
    return text;
  } catch (error) {
    return "";
  }
}

// Today-walk landing toast: rich `.bob-nh-notice` card plus the
// plain-text fallback. Replaces the previous today-walk notice in place so
// rapid `]]` presses never stack.
function todayWalkNoticeHueStyle(hue, fallback) {
  const safe = typeof hue === "string" && hue ? hue : null;
  if (!safe) {
    return fallback || "var(--text-muted)";
  }
  return `var(--bob-hue-${safe}, var(--interactive-accent))`;
}

function renderTodayWalkNoticeFragment(model, root) {
  const running = model && model.groupRunning === true;
  const card = root.createDiv({
    cls: `bob-nh-notice bob-nh-today-walk${running ? " is-running" : " is-queued"}`,
    attr: { "aria-label": model.text },
  });
  try {
    const accent = model.groupExempt === true || !model.groupHue
      ? "var(--text-muted)"
      : todayWalkNoticeHueStyle(model.groupHue);
    card.setAttribute("style", `border-left-color: ${accent}`);
  } catch (error) {
    // Accent border is best-effort.
  }
  const headerEl = card.createDiv({ cls: "bob-nh-notice-header" });
  if (running) {
    headerEl.createSpan({
      cls: "bob-nh-today-walk-badge",
      text: "▶",
      attr: { "aria-hidden": "true" },
    });
  }
  const parts = Array.isArray(model.groupParts) ? model.groupParts : null;
  if (parts && parts.length > 1) {
    const swatches = headerEl.createSpan({
      cls: "bob-nh-today-walk-swatches",
      attr: { "aria-hidden": "true" },
    });
    for (const part of parts) {
      const swatch = swatches.createSpan({
        cls: "bob-nh-today-walk-swatch",
      });
      try {
        if (part && part.hue) {
          swatch.setAttribute(
            "style",
            `background-color: ${todayWalkNoticeHueStyle(part.hue)}`,
          );
        }
      } catch (error) {
        // Swatch tint is best-effort.
      }
    }
  }
  headerEl.createSpan({
    cls: "bob-nh-notice-level",
    text: running ? "▶ TODAY" : "TODAY",
  });
  headerEl.createSpan({
    cls: "bob-nh-notice-count",
    text: `${model.groupRank} of ${model.groupTotal}`,
  });
  headerEl.createSpan({
    cls: "bob-nh-notice-receipt",
    text: `${model.rank}/${model.total}`,
  });

  card.createDiv({
    cls: "bob-nh-today-walk-group",
    text: String(model.groupLabel || "Unnamed Pomodoro"),
  });

  const railEl = card.createDiv({
    cls: "bob-nh-today-walk-rail",
    attr: { "aria-hidden": "true" },
  });
  if (model.railMode === "bar") {
    const segments = Array.isArray(model.railGroups) ? model.railGroups : [];
    const bar = railEl.createDiv({ cls: "bob-nh-today-walk-bar" });
    for (const segment of segments) {
      const count =
        segment && Number.isInteger(segment.count) && segment.count > 0
          ? segment.count
          : 0;
      if (count <= 0) {
        continue;
      }
      const current = segment.current === true;
      const seg = bar.createDiv({
        cls: `bob-nh-today-walk-bar-seg${current ? " is-current-group" : ""}`,
      });
      try {
        seg.setAttribute(
          "style",
          `flex-grow: ${count}; color: ${todayWalkNoticeHueStyle(segment.hue)}`,
        );
        seg.setAttribute(
          "data-theme-hue",
          segment.hue || "",
        );
      } catch (error) {
        // Inline flex is best-effort.
      }
      if (current) {
        const rank = Math.max(1, Number(model.groupRank) || 1);
        const total = Math.max(1, Number(model.groupTotal) || 1);
        const left = ((rank - 0.5) / total) * 100;
        const caret = seg.createDiv({ cls: "bob-nh-today-walk-caret" });
        caret.setAttribute("style", `left: calc(${left}% - 1px)`);
      }
    }
  } else {
    const dots = Array.isArray(model.railEntries) ? model.railEntries : [];
    if (dots.length > 0) {
      dots.forEach((dot, index) => {
        const isCurrent = dot && dot.current === true;
        const isCurrentGroup = !isCurrent && dot && dot.groupId === model.groupId;
        const cls = `bob-nh-today-walk-dot${isCurrent ? " is-current" : ""}${isCurrentGroup ? " is-current-group" : ""}`;
        const node = railEl.createSpan({
          cls,
          attr: { "aria-hidden": "true" },
        });
        try {
          if (dot && dot.hue) {
            node.setAttribute("style", `color: ${todayWalkNoticeHueStyle(dot.hue)}`);
          }
        } catch (error) {
          // Dot tint is best-effort.
        }
        if (index < dots.length - 1) {
          const next = dots[index + 1];
          if (next && next.groupId !== (dot && dot.groupId)) {
            railEl.createSpan({
              cls: "bob-nh-today-walk-gap",
              attr: { "aria-hidden": "true" },
            });
          }
        }
      });
    } else {
      railEl.createSpan({
        cls: "bob-nh-today-walk-dot is-current",
        attr: { "aria-hidden": "true" },
      });
    }
  }

  card.createDiv({ cls: "bob-nh-today-walk-title", text: model.title });

  const chipsEl = card.createDiv({ cls: "bob-nh-notice-chips" });
  if (model.noteName) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text: String(model.noteName),
    });
  }
  const laneChip =
    model.isBlocked === true
      ? "🔒 Blocked"
      : model.lane === "next"
        ? "★ Next"
        : model.lane === "pending"
          ? "◐ In Progress"
          : model.lane === "ready"
            ? "○ Ready"
            : null;
  if (laneChip) {
    chipsEl.createSpan({ cls: "bob-nh-notice-chip", text: laneChip });
  }
  if (model.groupRange && running) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text: String(model.groupRange),
    });
  }
  if (model.workLog && model.workLog.date && model.workLog.summary) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text: laneWalkWorkLogLabel(model.workLog),
    });
  } else if (model.created) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text: `created ${reviewShortDate(model.created)}`,
    });
  }
  if (model.offClock === true) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text: "◌ off-clock",
    });
  }
  if (Number.isInteger(model.extraGroups) && model.extraGroups > 0) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip",
      text:
        model.extraGroups === 1
          ? "+1 more Pomodoro"
          : `+${model.extraGroups} more Pomodoros`,
    });
  }
  if (model.alsoRunningRange) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip is-info",
      text: `Also ▶ ${model.alsoRunningRange}`,
    });
  }
  if (model.wrapped === true) {
    chipsEl.createSpan({
      cls: "bob-nh-notice-chip is-info",
      text: "↻ wrapped",
    });
  }

  const hintEl = card.createDiv({ cls: "bob-nh-today-walk-hint" });
  if (model.isBlocked === true) {
    hintEl.createSpan({ cls: "bob-nh-today-walk-key", text: "Ctrl+Shift+B" });
    hintEl.createSpan({ text: " deps" });
  } else {
    hintEl.createSpan({ cls: "bob-nh-today-walk-key", text: "Ctrl+Enter" });
    hintEl.createSpan({ text: " done" });
    if (model.isEvent !== true) {
      hintEl.createSpan({ cls: "bob-nh-today-walk-key", text: "Alt+Z" });
      hintEl.createSpan({ text: " snooze" });
    }
    hintEl.createSpan({ cls: "bob-nh-today-walk-key", text: "Ctrl+Shift+Enter" });
    hintEl.createSpan({ text: " unlink" });
  }
  return card;
}

function renderTodayWalkEmptyFragment(model, root) {
  const card = root.createDiv({
    cls: "bob-nh-notice bob-nh-today-walk is-clear",
    attr: { "aria-label": model.text },
  });
  const headerEl = card.createDiv({ cls: "bob-nh-notice-header" });
  const iconEl = headerEl.createSpan({ cls: "bob-nh-notice-icon" });
  try {
    applyIcon(iconEl, "check-circle-2");
  } catch (error) {
    // Icon is best-effort.
  }
  headerEl.createSpan({
    cls: "bob-nh-notice-level",
    text: model && model.kind === "no-plan" ? "No plan yet" : "Today clear",
  });
  card.createDiv({
    cls: "bob-nh-today-walk-title",
    text:
      model && typeof model.title === "string" && model.title
        ? model.title
        : "Today clear",
  });
  const chips = [];
  const nextWake = todayWalkFormatWakeClock(model && model.nextWakeAt);
  if (model && Number.isInteger(model.snoozed) && model.snoozed > 0) {
    chips.push(
      nextWake
        ? `⏰ ${model.snoozed} snoozed · next ${nextWake}`
        : `⏰ ${model.snoozed} snoozed`,
    );
  }
  if (model && Number.isInteger(model.unresolved) && model.unresolved > 0) {
    chips.push(
      model.unresolved === 1
        ? "1 link unresolved"
        : `${model.unresolved} links unresolved`,
    );
  }
  if (model && model.kind === "clear") {
    chips.push("]w pulls from lanes");
  }
  if (chips.length > 0) {
    const chipsEl = card.createDiv({ cls: "bob-nh-notice-chips" });
    for (const chip of chips) {
      chipsEl.createSpan({ cls: "bob-nh-notice-chip", text: chip });
    }
  }
  return card;
}

function showTodayWalkNotice(plugin, model) {
  const fallbackText =
    model && typeof model.text === "string" ? model.text : String(model || "");
  const showText = (text) => {
    try {
      new Notice(String(text));
    } catch (error) {
      // Notice is best-effort in tests.
    }
  };
  try {
    try {
      if (
        plugin &&
        plugin.todayWalkNotice &&
        typeof plugin.todayWalkNotice.hide === "function"
      ) {
        plugin.todayWalkNotice.hide();
      }
    } catch (error) {
      // Replacing the previous notice is best-effort.
    }
    if (plugin) {
      plugin.todayWalkNotice = null;
    }
    if (typeof document === "undefined") {
      showText(fallbackText);
      return;
    }
    const fragment = document.createDocumentFragment();
    if (!fragment || typeof fragment.createDiv !== "function") {
      showText(fallbackText);
      return;
    }
    if (model && model.empty === true) {
      renderTodayWalkEmptyFragment(model, fragment);
    } else {
      renderTodayWalkNoticeFragment(model, fragment);
    }
    const notice = new Notice(fragment);
    if (plugin) {
      plugin.todayWalkNotice = notice;
    }
  } catch (error) {
    showText(fallbackText);
  }
}
