// Task Card Repeat stage (bob-cli-105.12). Plain `r` on the Task Card opens
// this stage for one open task: presets plus free shorthand or full Tasks
// English input with a live next-three preview, a `when done` toggle that
// applies to preset rows, Ctrl+D to stop repeating, and a fast-forward
// offer for overdue fixed-cadence rows. Commits go through the Task Card's
// settled write path as one undo step.
const REPEAT_STAGE = "repeat";

// The stage's one open task, or null. Repeat edits a single task line:
// counted and Task Link batches stay on the card with `r` disabled.
function repeatStageSingleTarget(picker) {
  try {
    if (
      picker &&
      typeof picker.isCountedSession === "function" &&
      picker.isCountedSession()
    ) {
      return null;
    }
    if (
      picker &&
      typeof picker.isLinkSession === "function" &&
      picker.isLinkSession()
    ) {
      return null;
    }
    const line =
      picker && picker.cursor ? Math.floor(picker.cursor.line) : NaN;
    if (!Number.isInteger(line) || line < 0) {
      return null;
    }
    const raw =
      picker && picker.editor && typeof picker.editor.getLine === "function"
        ? picker.editor.getLine(line)
        : picker && picker.lineText;
    const rawLine = raw === null || raw === undefined ? "" : String(raw);
    const status = getObsidianTaskCheckboxStatus(rawLine);
    if (
      !isObsidianTaskLine(rawLine) ||
      !OPEN_OBSIDIAN_TASK_STATUSES.has(status)
    ) {
      return null;
    }
    return Object.freeze({
      path: (picker && picker.filePath) || "",
      line,
      rawLine,
    });
  } catch (_error) {
    return null;
  }
}

function repeatStageTodayIso(picker) {
  try {
    const base =
      picker && picker.valueBaseDate instanceof Date
        ? picker.valueBaseDate
        : getLocalDateStart(new Date());
    return formatBulletPropertyDate(getLocalDateStart(base));
  } catch (_error) {
    return "";
  }
}

function repeatStageDescribe(api, canonical) {
  try {
    if (!repeatStageEngineAvailable(api)) {
      return "";
    }
    const rule = api.parseRule(canonical);
    if (!rule) {
      return "";
    }
    return String(api.describe(rule) || "");
  } catch (_error) {
    return "";
  }
}

// `next <d1>, <d2>, <d3>` for `canonical` from `dates`, or "" when the
// engine cannot preview it. Never throws.
function repeatStageNextThree(api, canonical, dates, todayIso) {
  try {
    if (!repeatStageEngineAvailable(api)) {
      return "";
    }
    let runs = null;
    try {
      runs = api.upcoming(canonical, dates, todayIso, 3);
    } catch (_error) {
      runs = null;
    }
    if (!runs || runs.ok !== true || !Array.isArray(runs.runs)) {
      return "";
    }
    const refs = runs.runs
      .map((run) => repeatTaskReference(run))
      .filter(Boolean);
    if (refs.length === 0) {
      return "";
    }
    return `next ${refs.join(", ")}`;
  } catch (_error) {
    return "";
  }
}

class BulletPropertyPickerRepeatMixin extends FilteredPickerModal {
  showRepeatStage() {
    try {
      detachPickerLogRecall(this, { removeHost: true });
    } catch (_error) {}
    this.stage = REPEAT_STAGE;
    this.valueBaseDate =
      this.fixedValueBaseDate || getLocalDateStart(new Date());
    const api = repeatStageTaskRecur(this);
    const target = repeatStageSingleTarget(this);
    let whenDone = false;
    if (target && repeatStageEngineAvailable(api)) {
      const parsed = parseRepeatRuleText(
        api,
        repeatRuleTextFromLine(api, target.rawLine) || "",
      );
      whenDone = parsed.ok === true && parsed.whenDone === true;
    }
    this.pendingRepeat = Object.freeze({
      whenDone,
      todayIso: repeatStageTodayIso(this),
      target,
    });
    this.pendingCancel = null;
    this.clearLocalTaskMarks();
    this.selectedIndex = 0;
    this.applyOptions({
      items: [],
      title: "Repeat",
      headerIcon: "repeat",
      inputLabel: "Repeat rule",
      placeholder: "every week · 1w · weekdays · when done…",
      resultsLabel: "Repeat",
      emptyText: "Choose a preset or type a repeat rule",
      footerHints: getRepeatHints({}),
      getSubtitle: () => this.getRepeatSubtitle(),
      filterItem: () => true,
      renderItem: (item, rowEl, query) =>
        this.renderRepeatItem(item, rowEl, query),
      openItem: (item) => this.confirmRepeat(item),
    });
    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
    }
  }

  getRepeatEffectiveRule(item) {
    if (!item || typeof item !== "object") {
      return null;
    }
    if (item.kind === "repeat-preset") {
      const whenDone =
        this.pendingRepeat && this.pendingRepeat.whenDone === true;
      return whenDone && !/ when done$/i.test(item.canonical)
        ? `${item.canonical} when done`
        : item.canonical;
    }
    if (item.kind === "repeat-typed") {
      return item.canonical;
    }
    return null;
  }

  getRepeatFilteredItems() {
    const query = this.getRawQuery();
    const api = repeatStageTaskRecur(this);
    const target = repeatStageSingleTarget(this);
    const items = [];
    if (target && repeatStageEngineAvailable(api)) {
      const plan = planRepeatFastForward(
        api,
        target.rawLine,
        repeatStageTodayIso(this),
      );
      if (plan.ok === true) {
        items.push(
          Object.freeze({
            kind: "repeat-fast-forward",
            plan,
            searchText: "skip missed runs fast forward catch up overdue",
          }),
        );
      }
    }
    const whenDone =
      this.pendingRepeat && this.pendingRepeat.whenDone === true;
    items.push(
      Object.freeze({
        kind: "repeat-when-done",
        on: whenDone,
        searchText: "when done toggle preset",
      }),
    );
    const baseDate =
      this.valueBaseDate instanceof Date
        ? this.valueBaseDate
        : getLocalDateStart(new Date());
    for (const preset of repeatStagePresets(baseDate)) {
      if (
        query &&
        typeof fuzzyMatchesText === "function" &&
        !fuzzyMatchesText(preset.searchText || "", query)
      ) {
        continue;
      }
      items.push(preset);
    }
    if (query) {
      const parsed = parseRepeatRuleText(api, query);
      if (parsed.ok === true) {
        items.push(
          Object.freeze({
            kind: "repeat-typed",
            canonical: parsed.canonical,
            whenDone: parsed.whenDone,
            searchText: query,
          }),
        );
      } else {
        items.push(
          Object.freeze({
            kind: "repeat-invalid",
            error: parsed.error,
            searchText: query,
          }),
        );
      }
    }
    return items;
  }

  getRepeatSubtitle() {
    const selected = (this.visibleItems || [])[this.selectedIndex] || null;
    const api = repeatStageTaskRecur(this);
    const target = repeatStageSingleTarget(this);
    const todayIso = repeatStageTodayIso(this);
    const dates = target
      ? readRepeatTaskDates(target.rawLine)
      : Object.freeze({ start: null, scheduled: null, due: null });
    const dated = repeatTaskReference(dates) ? dates : { ...dates, scheduled: todayIso };
    if (selected && selected.kind === "repeat-fast-forward" && selected.plan) {
      const plan = selected.plan;
      return `Skip ${formatRepeatMissedNames(plan.missed)} → ${plan.to} · creates no cancelled rows`;
    }
    if (selected && selected.kind === "repeat-when-done") {
      return `when done ${selected.on ? "on" : "off"} · presets ${selected.on ? "finish a run when it is done" : "stay fixed-cadence"} · nothing written yet`;
    }
    if (selected && selected.kind === "repeat-invalid") {
      return String(selected.error || "Invalid repeat rule");
    }
    const effective = this.getRepeatEffectiveRule(selected);
    if (selected && effective) {
      const label = repeatStageDescribe(api, effective);
      const preview = repeatStageNextThree(api, effective, dated, todayIso);
      return [label, preview, "nothing written yet"].filter(Boolean).join(" · ");
    }
    if (target && repeatStageEngineAvailable(api)) {
      const current = repeatRuleTextFromLine(api, target.rawLine);
      if (current) {
        const parsed = parseRepeatRuleText(api, current);
        if (parsed.ok === true) {
          const label = repeatStageDescribe(api, parsed.canonical);
          const preview = repeatStageNextThree(
            api,
            parsed.canonical,
            readRepeatTaskDates(target.rawLine),
            todayIso,
          );
          return [label, preview, "choose a preset or type a rule"]
            .filter(Boolean)
            .join(" · ");
        }
      }
      return "Not repeating · choose a preset or type a rule";
    }
    return "Repeats need one open task and Bob Ledger Tools";
  }

  renderRepeatItem(item, rowEl, query) {
    const api = repeatStageTaskRecur(this);
    const target = repeatStageSingleTarget(this);
    const todayIso = repeatStageTodayIso(this);
    const dates = target
      ? readRepeatTaskDates(target.rawLine)
      : Object.freeze({ start: null, scheduled: null, due: null });
    const dated = repeatTaskReference(dates) ? dates : { ...dates, scheduled: todayIso };
    const state =
      item && item.kind === "repeat-invalid" ? "warning" : "valid";
    addElementClasses(rowEl, "bob-cnp-repeat-row", `is-${state}`);
    const rowIcon = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
    const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const titleEl = textEl.createDiv({ cls: "bob-cnp-row-title" });
    if (!item) {
      return;
    }
    if (item.kind === "repeat-fast-forward" && item.plan) {
      const plan = item.plan;
      applyIcon(rowIcon, "fast-forward");
      appendHighlighted(
        titleEl,
        `Skip missed runs → ${plan.to} (skips ${plan.missed.length})`,
        query,
      );
      textEl.createDiv({
        cls: "bob-cnp-row-meta",
        text: formatRepeatMissedNames(plan.missed) || "Already caught up",
      });
      return;
    }
    if (item.kind === "repeat-when-done") {
      applyIcon(rowIcon, "check");
      appendHighlighted(
        titleEl,
        `when done: ${item.on ? "on" : "off"}`,
        query,
      );
      textEl.createDiv({
        cls: "bob-cnp-row-meta",
        text: "Applies to presets · Enter flips without writing",
      });
      return;
    }
    if (item.kind === "repeat-invalid") {
      applyIcon(rowIcon, "alert-triangle");
      appendHighlighted(titleEl, "Invalid repeat rule", query);
      textEl.createDiv({
        cls: "bob-cnp-row-meta",
        text: String(item.error || "Invalid repeat rule"),
      });
      return;
    }
    const effective = this.getRepeatEffectiveRule(item) || item.canonical;
    applyIcon(rowIcon, "repeat");
    appendHighlighted(
      titleEl,
      item.kind === "repeat-preset" ? item.label : String(effective || ""),
      query,
    );
    const label = repeatStageDescribe(api, effective);
    const preview = repeatStageNextThree(api, effective, dated, todayIso);
    textEl.createDiv({
      cls: "bob-cnp-row-meta",
      text: [String(effective || ""), label, preview]
        .filter(Boolean)
        .join(" · "),
    });
  }

  confirmRepeat(item) {
    if (!item) {
      return false;
    }
    if (item.kind === "repeat-when-done") {
      const next = !(this.pendingRepeat && this.pendingRepeat.whenDone === true);
      this.pendingRepeat = Object.freeze({
        ...(this.pendingRepeat || {}),
        whenDone: next,
      });
      try {
        this.renderResults();
      } catch (_error) {}
      return false;
    }
    if (item.kind === "repeat-invalid") {
      new Notice(String(item.error || "Invalid repeat rule"));
      return false;
    }
    if (item.kind === "repeat-fast-forward" && item.plan) {
      return this.commitRepeatFastForward(item.plan);
    }
    const effective = this.getRepeatEffectiveRule(item);
    if (effective) {
      return this.commitRepeatRule(effective);
    }
    return false;
  }

  repeatCommitClock() {
    try {
      if (this.fixedWorkLogNow instanceof Date) {
        return formatTaskLogStamp(this.fixedWorkLogNow);
      }
      return formatTaskLogStamp(new Date());
    } catch (_error) {
      return "";
    }
  }

  // Write one settled postimage: the line edit plus any Schedule Log rows
  // in a single transaction, so the whole gesture is one undo step.
  applyRepeatPostimage(target, nextLine, logPlan) {
    const content = String(this.getEditorContent());
    const lines = content.split(/\r?\n/);
    const pinned =
      this.pendingRepeat && this.pendingRepeat.target
        ? this.pendingRepeat.target
        : null;
    const expectedLine =
      pinned && Number.isInteger(pinned.line) ? pinned.rawLine : target.rawLine;
    if (
      !Number.isInteger(target.line) ||
      target.line < 0 ||
      target.line >= lines.length ||
      lines[target.line] !== expectedLine
    ) {
      new Notice("Task changed; reopen the card");
      return false;
    }
    const nextLines = lines.slice();
    nextLines[target.line] = nextLine;
    if (logPlan && logPlan.valid === true) {
      const insertAt = Math.max(
        0,
        Math.min(Math.floor(logPlan.insertLine), nextLines.length),
      );
      nextLines.splice(insertAt, 0, ...logPlan.lineTexts);
    }
    const nextContent = nextLines.join(repeatStageLineEnding(content));
    const liveCursor =
      this.cursor && Number.isInteger(this.cursor.line) ? this.cursor : null;
    const cursor = {
      line: target.line,
      ch:
        liveCursor && liveCursor.line === target.line && Number.isInteger(liveCursor.ch)
          ? Math.min(liveCursor.ch, nextLine.length)
          : nextLine.length,
    };
    const applied = applyNavGesturePostimage(
      this.plugin,
      this.editor,
      this.filePath,
      content,
      nextContent,
      cursor,
      { settleNav: true },
    );
    if (!applied) {
      new Notice("Could not write the repeat rule; nothing was written");
      return false;
    }
    try {
      this.lineText = nextLine;
    } catch (_error) {}
    return true;
  }

  commitRepeatRule(canonical) {
    const api = repeatStageTaskRecur(this);
    if (!repeatStageEngineAvailable(api)) {
      new Notice(RECURRING_LEDGER_TOOLS_NOTICE);
      return false;
    }
    const target = repeatStageSingleTarget(this);
    if (!target) {
      new Notice("Repeat edits one open task — open the card on a single task");
      return false;
    }
    const rule = String(canonical || "").trim();
    if (!rule) {
      new Notice("Type a repeat rule first");
      return false;
    }
    const todayIso = repeatStageTodayIso(this);
    const plan = planRepeatLineEdit(target.rawLine, rule, todayIso);
    if (!plan.ok) {
      new Notice("Could not write the repeat rule; nothing was written");
      return false;
    }
    if (!plan.changed) {
      new Notice(`Already repeats ${rule}`);
      return true;
    }
    const applied = this.applyRepeatPostimage(target, plan.line, null);
    if (!applied) {
      return false;
    }
    const label = repeatStageDescribe(api, rule) || rule;
    new Notice(
      `Repeats ${label}${plan.scheduledAdded ? ` · first run ${todayIso}` : ""}`,
    );
    return true;
  }

  commitRepeatFastForward(plan) {
    const api = repeatStageTaskRecur(this);
    if (!repeatStageEngineAvailable(api)) {
      new Notice(RECURRING_LEDGER_TOOLS_NOTICE);
      return false;
    }
    const target = repeatStageSingleTarget(this);
    if (!target) {
      new Notice("Repeat edits one open task — open the card on a single task");
      return false;
    }
    if (!plan || plan.ok !== true || !plan.dates) {
      new Notice("Nothing is overdue — no runs to skip");
      return false;
    }
    const content = String(this.getEditorContent());
    const lines = content.split(/\r?\n/);
    if (
      !Number.isInteger(target.line) ||
      target.line < 0 ||
      target.line >= lines.length ||
      lines[target.line] !== target.rawLine
    ) {
      new Notice("Task changed; reopen the card");
      return false;
    }
    let nextLine = target.rawLine;
    for (const name of ["due", "scheduled", "start"]) {
      const current = readRepeatTaskDates(nextLine)[name];
      const shifted = plan.dates[name] || null;
      if (current && shifted && shifted !== current) {
        const upserted = upsertBulletProperty(nextLine, name, shifted);
        if (!upserted || upserted.reason) {
          new Notice("Could not write the repeat rule; nothing was written");
          return false;
        }
        nextLine = upserted.line;
      }
    }
    if (nextLine === target.rawLine) {
      new Notice("Nothing is overdue — no runs to skip");
      return false;
    }
    const stamp = this.repeatCommitClock();
    const logPlan = planScheduleLogEntry(content, target.line, {
      stamp,
      from: plan.from,
      to: plan.to,
      reason: formatRepeatMissedNames(plan.missed) || "skipped missed runs",
    });
    if (!logPlan || logPlan.valid !== true) {
      new Notice("Could not write the schedule log; nothing was written");
      return false;
    }
    const applied = this.applyRepeatPostimage(target, nextLine, logPlan);
    if (!applied) {
      return false;
    }
    new Notice(
      `Skipped ${plan.missed.length} missed ${plan.missed.length === 1 ? "run" : "runs"} → ${plan.to}`,
    );
    return true;
  }

  stopRepeatingFromCard() {
    const target = repeatStageSingleTarget(this);
    if (!target) {
      new Notice("Repeat edits one open task — open the card on a single task");
      return false;
    }
    const content = String(this.getEditorContent());
    const lines = content.split(/\r?\n/);
    if (
      !Number.isInteger(target.line) ||
      target.line < 0 ||
      target.line >= lines.length ||
      lines[target.line] !== target.rawLine
    ) {
      new Notice("Task changed; reopen the card");
      return false;
    }
    const bracket = findBulletPropertyField(target.rawLine, "repeat");
    const wasRule = normalizeBulletPropertyValue(bracket && bracket.value);
    let nextLine = target.rawLine;
    let removed = false;
    if (bracket) {
      const deleted = deleteBulletProperty(nextLine, "repeat");
      if (!deleted || deleted.reason) {
        new Notice("Could not write the repeat rule; nothing was written");
        return false;
      }
      nextLine = deleted.line;
      removed = true;
    }
    const withoutParen = stripParenRepeatField(nextLine);
    if (withoutParen !== nextLine) {
      nextLine = withoutParen;
      removed = true;
    }
    const withoutEmoji = stripTasksEmojiRule(nextLine);
    if (withoutEmoji !== nextLine) {
      nextLine = withoutEmoji;
      removed = true;
    }
    if (!removed) {
      new Notice("Not repeating — nothing to stop");
      return false;
    }
    const stamp = this.repeatCommitClock();
    const logPlan = planScheduleLogEntry(content, target.line, {
      stamp,
      from: "",
      to: "",
      reason: wasRule ? `stopped repeating ${wasRule}` : "stopped repeating",
    });
    if (!logPlan || logPlan.valid !== true) {
      new Notice("Could not write the schedule log; nothing was written");
      return false;
    }
    const applied = this.applyRepeatPostimage(target, nextLine, logPlan);
    if (!applied) {
      return false;
    }
    new Notice("Stopped repeating · kept as a one-off");
    return true;
  }

  // Ctrl+D stops repeating from the Repeat stage: the rule goes, the task
  // stays a one-off, and the gesture is logged. All other keys fall
  // through to the generic stage handling. Returns true when handled.
  handleRepeatStageKeydown(event) {
    if (!event || this.stage !== REPEAT_STAGE) {
      return false;
    }
    if (!isCtrlKey(event, "d")) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    if (this.opening) {
      return true;
    }
    void runPickerLatchedGesture(
      this,
      () => this.stopRepeatingFromCard(),
      { onError: () => new Notice("Could not stop repeating — see the console") },
    );
    return true;
  }
}
