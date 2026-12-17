// Task Card Skip / Stop stage (bob-cli-105.10). A single recurring target
// offers two preview rows: Skip this occurrence (default Enter) and Stop
// repeating (explicit). Both commit through api.taskRecur.commitClose.
const SKIP_STOP_STAGE = "skip-stop";

function getSkipStopHints(options = {}) {
  const kind = options.kind === "stop" ? "stop" : "skip";
  const empty = options.empty !== false;
  const enter =
    kind === "stop"
      ? empty
        ? "Stop repeating"
        : "Stop & log reason"
      : empty
        ? "Skip this occurrence"
        : "Skip & log reason";
  return [
    { keys: ["↵"], label: enter },
    { keys: ["esc"], label: "Keep repeating" },
  ];
}

function skipStopCommitClock(picker, options = {}) {
  if (typeof options.clock === "string" && options.clock) {
    return options.clock;
  }
  const stamp =
    typeof options.stampText === "string" && options.stampText
      ? options.stampText
      : formatTaskLogStamp(
          picker && picker.fixedWorkLogNow instanceof Date
            ? picker.fixedWorkLogNow
            : options.now instanceof Date
              ? options.now
              : new Date(),
        );
  return isTaskLogStamp(stamp) ? String(stamp).replace(" ", "T") : stamp;
}

function skipStopOpenRecurringTargets(picker) {
  const isOpenRecurring = (rawLine) => {
    const raw = String(rawLine || "");
    const status = getObsidianTaskCheckboxStatus(raw);
    return (
      isObsidianTaskLine(raw) &&
      OPEN_OBSIDIAN_TASK_STATUSES.has(status) &&
      isRecurringTaskLine(raw)
    );
  };
  if (picker && typeof picker.isLinkSession === "function" && picker.isLinkSession()) {
    const resolved = Array.isArray(picker.linkSession && picker.linkSession.resolved)
      ? picker.linkSession.resolved
      : Array.isArray(picker.linkSession && picker.linkSession.targets)
        ? picker.linkSession.targets
        : [];
    return resolved.filter((target) => isOpenRecurring(target && target.rawLine));
  }
  if (picker && typeof picker.isCountedSession === "function" && picker.isCountedSession()) {
    const targets =
      picker.taskSession && Array.isArray(picker.taskSession.targets)
        ? picker.taskSession.targets
        : [];
    return targets.filter((target) => isOpenRecurring(target && target.rawLine));
  }
  const line = picker && picker.cursor ? picker.cursor.line : NaN;
  const raw =
    picker && picker.editor
      ? getEditorLine(picker.editor, line)
      : picker && picker.lineText;
  if (!isOpenRecurring(raw)) {
    return [];
  }
  return [
    Object.freeze({
      path: picker.filePath,
      line,
      rawLine: raw,
    }),
  ];
}

class BulletPropertyPickerSkipStopMixin extends FilteredPickerModal {
  showSkipStopStage(cancelItem) {
    try {
      detachPickerLogRecall(this, { removeHost: true });
    } catch (_error) {}
    this.stage = SKIP_STOP_STAGE;
    this.valueBaseDate =
      this.fixedValueBaseDate || getLocalDateStart(new Date());
    const openCount = Math.max(
      1,
      Math.floor(numericOrDefault(cancelItem && cancelItem.openCount, 1)),
    );
    this.pendingSkipStop = Object.freeze({
      title:
        (cancelItem && cancelItem.title) ||
        getCancelTaskRowTitle({ skipStop: true, openCount }),
      openCount,
      fromStatus: (cancelItem && cancelItem.fromStatus) || null,
      dateText: formatBulletPropertyDate(this.valueBaseDate),
      stampText: null,
    });
    this.pendingCancel = null;
    this.clearLocalTaskMarks();
    this.selectedIndex = 0;
    this.applyOptions({
      items: [],
      title: this.pendingSkipStop.title,
      headerIcon: "repeat",
      inputLabel: "Reason",
      placeholder: "Why? (optional · ↵ skips this occurrence)",
      resultsLabel: "Skip or stop",
      emptyText: "Skip this occurrence or stop repeating",
      footerHints: getSkipStopHints({ kind: "skip", empty: true }),
      getSubtitle: () => this.getSkipStopSubtitle(),
      filterItem: () => true,
      renderItem: (item, rowEl, query) =>
        this.renderSkipStopPreviewItem(item, rowEl, query),
      openItem: (item) => this.confirmSkipStop(item),
    });
    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
      try {
        setupSingleFieldPickerLogRecall(this, "cancel");
      } catch (_error) {}
    }
  }

  getSkipStopSubtitle() {
    const pending = this.pendingSkipStop;
    if (!pending) {
      return "";
    }
    const selected = (this.visibleItems || [])[this.selectedIndex] || null;
    const kind = selected && selected.closeKind === "stop" ? "stop" : "skip";
    const summary =
      kind === "stop"
        ? `${pending.fromStatus || "Task"} → Stop repeating`
        : `${pending.fromStatus || "Task"} → Skip this occurrence`;
    return [
      summary,
      `${getBulletPropertyDateWeekday(this.valueBaseDate)} ${pending.dateText}`,
      "nothing written yet",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  renderSkipStopPreviewItem(item, rowEl, query) {
    const pending = this.pendingSkipStop;
    const dateText = pending ? pending.dateText : "";
    const stampText =
      pending && typeof pending.stampText === "string" && pending.stampText
        ? pending.stampText
        : formatTaskLogStamp(this.workLogClockNow());
    const stop = item && item.closeKind === "stop";
    const state = item && item.hasInlineField ? "warning" : "valid";
    addElementClasses(rowEl, "bob-cnp-skip-stop-row", `is-${state}`);
    const rowIcon = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
    applyIcon(rowIcon, stop ? "octagon-x" : "skip-forward");
    const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const titleEl = textEl.createDiv({ cls: "bob-cnp-row-title" });
    appendHighlighted(
      titleEl,
      stop ? "Stop repeating" : "Skip this occurrence",
      query,
    );
    textEl.createDiv({
      cls: "bob-cnp-row-meta",
      text: stop
        ? "Explicit · no next occurrence"
        : "Default · writes the next occurrence",
    });
    const reason = item && !item.empty ? item.reason : "";
    const logText = stop
      ? reason
        ? `🛑 series ended · ${reason}`
        : "🛑 series ended"
      : reason || "skipped this occurrence";
    textEl.createDiv({
      cls: "bob-cnp-cancel-reason-preview",
      text: formatCancelLogEntryText({ stamp: stampText, reason: logText }),
    });
    if (item && item.hasInlineField) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta",
        text: '"::" creates a Dataview inline field on this bullet',
      });
    }
    textEl.createDiv({
      cls: "bob-cnp-cancel-reason-effects",
      text: stop
        ? `[-] + [cancelled:: ${dateText}] · series ends`
        : `[-] + [cancelled:: ${dateText}] · next occurrence spawned`,
    });
  }

  confirmSkipStop(item) {
    const pending = this.pendingSkipStop;
    if (!pending || !item) {
      return false;
    }
    const payload = {
      kind: item.closeKind === "stop" ? "stop" : "skip",
      reason: item.empty ? "" : item.reason,
    };
    if (this.fixedWorkLogNow instanceof Date) {
      payload.now = this.fixedWorkLogNow;
    }
    if (typeof pending.stampText === "string" && pending.stampText) {
      payload.stampText = pending.stampText;
    }
    return this.plugin.applySkipStopFromPicker(this, payload);
  }
}
