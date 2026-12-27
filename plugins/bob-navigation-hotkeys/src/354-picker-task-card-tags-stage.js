// Task Card Tags stage: g/Enter on the Tags row opens a staged multi-toggle
// picker on the Type stage frame. Rows come from the pure stage model
// (317/318): state wells, hue pills, annotations, ghost clock state, diff
// chips, consequence clauses, and a byte-exact line preview. Enter applies
// the draft through the guarded tags commit (353); Esc, q, and Ctrl+[ clear
// a non-empty query first, then back out one layer. Nothing is highlighted
// on open. No ledger relocation: unlike Type, tags keep the review origin.
class BulletPropertyPickerTaskCardTagsStageMixin extends FilteredPickerModal {
  taskCardTagsApi() {
    try {
      const ledger = typeof this.getTaskCardLedgerApi === "function"
        ? this.getTaskCardLedgerApi()
        : null;
      const api = ledger && ledger.taskTags;
      if (api && Number(api.version) >= 1 && typeof api.snapshot === "function") {
        return api;
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  taskCardTagsSnapshotSource() {
    try {
      const api = this.taskCardTagsApi();
      if (!api) {
        return "fallback";
      }
      const snapshot = api.snapshot();
      if (snapshot && typeof snapshot.source === "string" && snapshot.source) {
        return snapshot.source;
      }
      return "live";
    } catch (_error) {
      return "fallback";
    }
  }

  // Adapt the ledger clock shape (`{ clock, source, sourceName }`) onto the
  // stage model's resolver shape (`{ offClock, source, notePath }`). A null
  // return leaves the physical line tags authoritative.
  taskCardTagsClockResolver(path, rawLine) {
    try {
      const api = this.taskCardTagsApi();
      if (!api || typeof api.effectiveClock !== "function") {
        return null;
      }
      const result = api.effectiveClock(path, rawLine);
      if (!result || (result.clock !== "on" && result.clock !== "off")) {
        return null;
      }
      return {
        offClock: result.clock === "off",
        source: typeof result.source === "string" ? result.source : null,
        notePath: typeof result.sourceName === "string" ? result.sourceName : null,
      };
    } catch (_error) {
      return null;
    }
  }

  currentTaskCardTagsStageModel() {
    if (typeof this.currentTaskCardTagsCommitModel !== "function") {
      return null;
    }
    return this.currentTaskCardTagsCommitModel({
      effectiveClock: (path, rawLine) => this.taskCardTagsClockResolver(path, rawLine),
    });
  }

  taskCardTagsStageIsActive(generation = this.taskCardTagsStageGeneration) {
    return Boolean(
      this.pickerOpen &&
      this.stage === "value" &&
      this.taskCardTagsStageModel &&
      generation === this.taskCardTagsStageGeneration,
    );
  }

  openTaskCardTagsStage() {
    const model = this.currentTaskCardTagsStageModel();
    if (!model || model.available !== true) {
      new Notice(
        (model && model.unavailableReason) || "Tags editing is unavailable",
      );
      return false;
    }
    this.taskCardTagsStageModel = model;
    this.taskCardTagsStageGeneration = (this.taskCardTagsStageGeneration || 0) + 1;
    const generation = this.taskCardTagsStageGeneration;
    this.taskCardTagsConfirmNonce = null;
    this.taskCardTagsFlashKey = null;
    this.selectedIndex = -1;
    this.showTaskCardTagsStage();
    try {
      const api = this.taskCardTagsApi();
      if (api && typeof api.fetch === "function") {
        Promise.resolve(api.fetch())
          .then(() => {
            if (this.taskCardTagsStageIsActive(generation)) {
              this.showTaskCardTagsStage({ keepSelection: true });
            }
          })
          .catch(() => {});
      }
    } catch (_error) {
      // Fetch is best-effort; cached rows already render.
    }
    return false;
  }

  taskCardTagsStageSubtitle() {
    const model = this.taskCardTagsStageModel;
    if (!model) {
      return "";
    }
    if (model.available !== true) {
      return model.unavailableReason || "Tags editing is unavailable";
    }
    if (model.confirmArmed && this.taskCardTagsConfirmNonce) {
      return "Press Enter again to confirm";
    }
    if (model.targetCount > 1) {
      return formatCountLabel(model.eligibleTargetCount, "task");
    }
    return "";
  }

  taskCardTagsFooterHints(model) {
    const hints = [];
    if (model && model.confirmArmed && this.taskCardTagsConfirmNonce) {
      hints.push({ keys: ["↵"], label: "press again to confirm" });
    } else if (model && model.changeCount > 0) {
      hints.push({
        keys: ["↵"],
        label: `apply ${model.changeCount} ${model.changeCount === 1 ? "change" : "changes"}`,
      });
    } else {
      hints.push({ keys: ["↵"], label: "nothing to apply" });
    }
    hints.push({ keys: ["Space"], label: "toggle" });
    hints.push({ keys: ["^D"], label: "clear all" });
    hints.push({ keys: ["esc"], label: "close without writing" });
    return hints;
  }

  taskCardTagsStageItemsFor(model) {
    if (!model || !Array.isArray(model.filteredRows)) {
      return [];
    }
    return model.filteredRows.map(taskCardTagsStageItem);
  }

  showTaskCardTagsStage(options = {}) {
    const model = (options && options.model) || this.taskCardTagsStageModel;
    if (!model || model.available !== true) {
      new Notice((model && model.unavailableReason) || "Tags editing is unavailable");
      this.returnToTaskCard({ rebuild: true });
      return;
    }
    this.taskCardTagsStageModel = model;
    this.taskCardTagsStageItems = this.taskCardTagsStageItemsFor(model);
    this.items = this.taskCardTagsStageItems;
    this.stage = "value";
    this.selectedPropertyItem = null;
    this.pendingTask = null;
    if (options.keepSelection !== true) {
      this.selectedIndex = -1;
    }
    // Shadow the two base methods the stage customizes: nothing is
    // highlighted on open, and every render resyncs a natively edited query
    // through the model before repainting the footer. Deleted on clear.
    const proto = FilteredPickerModal.prototype;
    this.clampSelectedIndex = (index, length) => {
      if (!Number.isInteger(length) || length <= 0) {
        return 0;
      }
      return Math.min(Math.max(index, -1), length - 1);
    };
    this.renderResults = () => {
      let current = this.taskCardTagsStageModel;
      if (current && this.inputEl) {
        const query = String(this.inputEl.value || "");
        if (query !== current.query) {
          current = taskCardTagsQuery(current, query);
          this.taskCardTagsConfirmNonce = null;
          this.refreshTaskCardTagsStageItems(current);
        }
      }
      proto.renderResults.call(this);
      this.refreshTaskCardTagsFooter();
    };
    this.applyOptions({
      items: this.items,
      title: "Tags",
      headerIcon: "tag",
      inputLabel: "Filter tags",
      placeholder: "Filter tags or type an accelerator",
      resultsLabel: "tags",
      emptyText: "No matching tags",
      footerHints: this.taskCardTagsFooterHints(model),
      getSubtitle: () => this.taskCardTagsStageSubtitle(),
      filterItem: () => true,
      renderItem: (item, rowEl, query) => this.renderTaskCardTagsStageItem(item, rowEl, query),
      openItem: (item) => this.toggleTaskCardTagsStageItem(item),
    });
    if (this.resultsEl) {
      this.renderAll({ clearQuery: options.keepSelection !== true });
      this.resultsEl.setAttribute("aria-multiselectable", "true");
    }
    this.ensureTaskCardTagsFooter();
    this.refreshTaskCardTagsFooter();
  }

  refreshTaskCardTagsStageItems(model) {
    this.taskCardTagsStageModel = model;
    this.taskCardTagsStageItems = this.taskCardTagsStageItemsFor(model);
    this.items = this.taskCardTagsStageItems;
  }

  refreshTaskCardTagsStageModel(next, options = {}) {
    const highlighted = options.highlightKey
      ? (this.items || []).findIndex((item) => item && item.key === options.highlightKey)
      : -1;
    const keepKey = options.keepHighlight === true && !options.highlightKey
      ? ((this.visibleItems || [])[this.selectedIndex] || {}).key || null
      : null;
    this.taskCardTagsConfirmNonce = null;
    this.refreshTaskCardTagsStageItems(next);
    if (highlighted >= 0) {
      this.selectedIndex = highlighted;
    } else if (keepKey) {
      const found = this.items.findIndex((item) => item && item.key === keepKey);
      this.selectedIndex = found >= 0 ? found : -1;
    }
    if (this.inputEl && typeof this.inputEl.value === "string") {
      this.inputEl.value = next.query || "";
    }
    if (this.resultsEl) {
      this.renderAll({});
    } else {
      this.applyOptions({
        items: this.items,
        footerHints: this.taskCardTagsFooterHints(next),
      });
    }
    this.refreshTaskCardTagsFooter();
  }

  clearTaskCardTagsStage() {
    this.taskCardTagsStageGeneration = (this.taskCardTagsStageGeneration || 0) + 1;
    if (typeof this.taskCardTagsCommitGeneration === "number") {
      this.taskCardTagsCommitGeneration = this.taskCardTagsCommitGeneration + 1;
    }
    this.taskCardTagsCommitInFlight = false;
    this.taskCardTagsStageModel = null;
    this.taskCardTagsStageItems = null;
    this.taskCardTagsConfirmNonce = null;
    this.taskCardTagsFlashKey = null;
    delete this.renderResults;
    delete this.clampSelectedIndex;
    if (this.taskCardTagsFooterEl && this.taskCardTagsFooterEl.parentElement) {
      try {
        this.taskCardTagsFooterEl.parentElement.removeChild(this.taskCardTagsFooterEl);
      } catch (_error) {
        // Footer cleanup never blocks the stage teardown.
      }
    }
    this.taskCardTagsFooterEl = null;
  }

  taskCardTagsStageWellText(item) {
    if (!item || item.state === "disabled") {
      return "⊘";
    }
    if (item.state === "mixed") {
      return "◐";
    }
    if (item.state === "present") {
      return item.group ? "◉" : "☑";
    }
    return item.group ? "○" : "☐";
  }

  taskCardTagsStageItemLabel(item, model) {
    if (!item) {
      return "tag";
    }
    const bits = [item.tag || `#${item.tagName || "tag"}`];
    if (item.group) {
      bits.push(`${item.group} group`);
    }
    if (item.state === "present") {
      bits.push("on");
    } else if (item.state === "none") {
      bits.push("off");
    } else if (item.state === "mixed") {
      const total = model && Number.isInteger(model.eligibleTargetCount)
        ? model.eligibleTargetCount
        : item.draftPresentCount;
      bits.push(`mixed, ${item.draftPresentCount} of ${total}`);
    } else if (item.state === "disabled") {
      bits.push("unavailable");
    }
    if (item.disabledReason) {
      bits.push(item.disabledReason);
    } else if (item.annotation) {
      bits.push(item.annotation);
    }
    if (item.ghost) {
      bits.push(`inherited ${item.ghostSource || "note clock"}`);
    }
    return bits.join(", ");
  }

  renderTaskCardTagsStageItem(item, rowEl, query) {
    if (!item || !rowEl || typeof rowEl.createDiv !== "function") {
      return;
    }
    rowEl.empty();
    const model = this.taskCardTagsStageModel;
    addElementClasses(
      rowEl,
      "bob-cnp-row",
      "bob-task-card-tags-option",
      `is-${item.state || "none"}`,
    );
    if (item.group) {
      addElementClasses(rowEl, "is-grouped");
    }
    if (item.state === "disabled") {
      addElementClasses(rowEl, "is-disabled");
    }
    if (item.state === "mixed") {
      addElementClasses(rowEl, "is-mixed");
    }
    if (this.taskCardTagsFlashKey && item.key === this.taskCardTagsFlashKey) {
      addElementClasses(rowEl, "is-flash");
    }
    rowEl.setAttribute("id", `bob-task-card-tags-row-${item.key}`);
    rowEl.setAttribute("role", "option");
    rowEl.setAttribute(
      "aria-selected",
      item.draftPresentCount > 0 ? "true" : "false",
    );
    if (item.state === "disabled") {
      rowEl.setAttribute("aria-disabled", "true");
    }
    const label = this.taskCardTagsStageItemLabel(item, model);
    rowEl.setAttribute("aria-label", label);
    if (item.disabledReason) {
      rowEl.setAttribute("title", item.disabledReason);
    }
    if (item.accelerator) {
      const badge = rowEl.createSpan({ cls: "bob-task-card-tags-badge" });
      badge.createEl("kbd", {
        cls: "bob-cnp-kbd",
        text: item.accelerator,
      });
    } else {
      rowEl.createDiv({ cls: "bob-task-card-tags-badge-spacer" });
    }
    if (item.tagName === "hide") {
      const well = rowEl.createSpan({ cls: "bob-task-card-tags-well is-hide" });
      try {
        applyIcon(well, "eye-off");
      } catch (_error) {
        well.setText("⊘");
      }
      well.setAttribute("aria-hidden", "true");
    } else {
      rowEl.createSpan({
        cls: "bob-task-card-tags-well",
        text: this.taskCardTagsStageWellText(item),
        attr: { "aria-hidden": "true" },
      });
    }
    const pill = rowEl.createSpan({
      cls: `bob-task-card-tags-pill${item.hue ? ` is-${item.hue}` : " is-muted"}`,
    });
    pill.createSpan({
      cls: `bob-cnp-theme-swatch${item.hue ? ` is-${item.hue}` : " is-muted"}`,
      attr: { "aria-hidden": "true" },
    });
    pill.createSpan({ cls: "bob-task-card-tags-pill-name", text: item.tag });
    if (item.detail) {
      const description = rowEl.createDiv({ cls: "bob-task-card-tags-description" });
      appendHighlighted(description, item.detail, query);
    }
    if (item.ghost) {
      rowEl.createSpan({
        cls: "bob-task-card-tags-ghost",
        text: `◌ inherited · ${item.ghostSource || "note"}`,
      });
    }
    if (item.annotation) {
      rowEl.createSpan({
        cls: "bob-task-card-tags-annotation",
        text: item.annotation,
      });
    }
  }

  toggleTaskCardTagsStageItem(item) {
    const model = this.taskCardTagsStageModel;
    if (!model || this.stage !== "value" || !item) {
      return false;
    }
    const name = item.tagName || String(item.tag || "").replace(/^#/, "");
    if (!name) {
      return false;
    }
    if (this.refuseTaskCardTagsStageItem(item)) {
      return false;
    }
    const next = taskCardTagsToggleRow(model, name);
    const disabled = next && next.lastAction && next.lastAction.kind === "disabled";
    this.taskCardTagsFlashKey = disabled ? item.key : null;
    if (disabled) {
      new Notice(next.lastAction.reason || "That tag cannot be changed here");
    }
    this.refreshTaskCardTagsStageModel(next, { highlightKey: item.key });
    return false;
  }

  // A dimmed row says why it is dimmed, however it is picked.
  refuseTaskCardTagsStageItem(item) {
    if (item.state !== "disabled" || !item.disabledReason) {
      return false;
    }
    this.taskCardTagsFlashKey = item.key;
    new Notice(item.disabledReason);
    this.refreshTaskCardTagsStageModel(this.taskCardTagsStageModel, { highlightKey: item.key });
    return true;
  }

  taskCardTagsItemKeyForName(name) {
    const wanted = String(name || "").toLowerCase();
    const found = (this.items || []).find(
      (item) => item && String(item.tagName || "").toLowerCase() === wanted,
    );
    return (found && found.key) || null;
  }

  async commitTaskCardTagsStage() {
    const model = this.taskCardTagsStageModel;
    if (!model || this.stage !== "value") {
      return false;
    }
    if (this.taskCardTagsCommitInFlight) {
      return false;
    }
    if (typeof taskCardTagsActionableEdits === "function" && taskCardTagsActionableEdits(model.editPlan).length > 0) {
      return await this.applyTaskCardTagsStagePlan(model);
    }
    const highlighted = (this.visibleItems || [])[this.selectedIndex] || null;
    const name = highlighted
      ? highlighted.tagName || String(highlighted.tag || "").replace(/^#/, "")
      : "";
    if (highlighted && name) {
      if (this.refuseTaskCardTagsStageItem(highlighted)) {
        return false;
      }
      const toggled = taskCardTagsToggleRow(model, name);
      const toggledActionable = typeof taskCardTagsActionableEdits === "function"
        ? taskCardTagsActionableEdits(toggled.editPlan)
        : [];
      this.taskCardTagsFlashKey = null;
      if (toggled.lastAction && toggled.lastAction.kind === "disabled") {
        this.taskCardTagsFlashKey = highlighted.key;
        new Notice(toggled.lastAction.reason || "That tag cannot be changed here");
        this.refreshTaskCardTagsStageModel(toggled, { highlightKey: highlighted.key });
        return false;
      }
      if (toggledActionable.length === 0) {
        new Notice(toggled.hint || "nothing to apply");
        this.refreshTaskCardTagsStageModel(toggled, { highlightKey: highlighted.key });
        return false;
      }
      this.taskCardTagsFlashKey = null;
      this.refreshTaskCardTagsStageItems(toggled);
      if (this.inputEl && typeof this.inputEl.value === "string") {
        this.inputEl.value = toggled.query || "";
      }
      return await this.applyTaskCardTagsStagePlan(this.taskCardTagsStageModel);
    }
    new Notice((model && model.hint) || "nothing to apply");
    return false;
  }

  async applyTaskCardTagsStagePlan(model) {
    if (!model) {
      return false;
    }
    // The TODO card comes before every other step, so a card that is declined
    // writes nothing, routes nothing and leaves the review where it is.
    const generation = this.taskCardTagsStageGeneration;
    const todos = await this.confirmTaskCardTagsTodos(taskCardTagsActionableEdits(model.editPlan));
    if (!todos.confirmed || this.taskCardTagsStageModel !== model ||
        !this.taskCardTagsStageIsActive(generation)) {
      return false;
    }
    const draftKey = JSON.stringify(
      (model.editPlan || []).map((edit) => [edit.path, edit.line, edit.before, edit.after]),
    );
    // An approved card already named every task, so it stands in for the
    // second Enter of a batch.
    if (model.confirmArmed && !todos.asked && this.taskCardTagsConfirmNonce !== draftKey) {
      this.taskCardTagsConfirmNonce = draftKey;
      new Notice("Adds an agent tag on several tasks · press Enter again to confirm");
      this.applyOptions({ footerHints: this.taskCardTagsFooterHints(model) });
      if (typeof this.renderFooter === "function" && this.footerEl) {
        this.renderFooter();
      }
      this.refreshTaskCardTagsFooter();
      return false;
    }
    this.taskCardTagsConfirmNonce = null;
    if (typeof this.applyTaskCardTagsDraft !== "function") {
      new Notice("Tags commit is unavailable");
      return false;
    }
    return await this.applyTaskCardTagsDraft(model.editPlan, { model, todos });
  }

  ensureTaskCardTagsFooter() {
    if (!this.contentEl || !this.footerEl) {
      return null;
    }
    if (
      this.taskCardTagsFooterEl &&
      this.taskCardTagsFooterEl.parentElement === this.contentEl
    ) {
      return this.taskCardTagsFooterEl;
    }
    const el = this.contentEl.createDiv({
      cls: "bob-task-card-tags-footer",
      attr: { "aria-live": "polite" },
    });
    try {
      if (
        this.footerEl.parentElement === this.contentEl &&
        typeof this.contentEl.insertBefore === "function"
      ) {
        this.contentEl.insertBefore(el, this.footerEl);
      }
    } catch (_error) {
      // Best-effort placement between the list and the footer.
    }
    this.taskCardTagsFooterEl = el;
    return el;
  }

  taskCardTagsPreviewSegments(preview) {
    if (!preview || typeof preview.text !== "string") {
      return [];
    }
    if (Array.isArray(preview.segments)) {
      return preview.segments;
    }
    const text = preview.text;
    const inserted = Array.isArray(preview.inserted) ? preview.inserted : [];
    const removed = Array.isArray(preview.removed) ? preview.removed : [];
    const firstInserted = inserted[0] || null;
    const firstRemoved = removed[0] || null;
    if (!firstInserted && !firstRemoved) {
      return [{ kind: "same", text }];
    }
    const gapStart = Math.min(
      firstInserted ? firstInserted.start : text.length,
      firstRemoved ? firstRemoved.start : text.length,
    );
    const segments = [];
    if (gapStart > 0) {
      segments.push({ kind: "same", text: text.slice(0, gapStart) });
    }
    if (firstRemoved) {
      segments.push({ kind: "removed", text: firstRemoved.text });
    }
    if (firstInserted) {
      segments.push({ kind: "inserted", text: firstInserted.text });
    }
    const tailStart = Math.max(
      firstInserted ? firstInserted.end : gapStart,
      gapStart,
    );
    if (tailStart < text.length) {
      segments.push({ kind: "same", text: text.slice(tailStart) });
    }
    return segments;
  }

  refreshTaskCardTagsFooter() {
    const el = this.taskCardTagsFooterEl && this.taskCardTagsFooterEl.parentElement === this.contentEl
      ? this.taskCardTagsFooterEl
      : this.ensureTaskCardTagsFooter();
    if (!el) {
      return;
    }
    el.empty();
    const model = this.taskCardTagsStageModel;
    if (!model) {
      return;
    }
    const netChange = (model.diffChips || []).map((chip) => chip.label).join(" · ");
    el.setAttribute("aria-label", netChange ? `Staged changes: ${netChange}` : "No staged changes");
    if (this.taskCardTagsSnapshotSource() === "fallback") {
      el.createDiv({
        cls: "bob-task-card-tags-fallback",
        text: "bob unavailable · showing built-in tags",
      });
    }
    if (Array.isArray(model.foreignTags) && model.foreignTags.length > 0) {
      el.createDiv({
        cls: "bob-task-card-tags-foreign",
        text: `also on the line: ${model.foreignTags.map((entry) => `#${entry.name}`).join(", ")}`,
      });
    }
    const chips = Array.isArray(model.diffChips) ? model.diffChips : [];
    if (chips.length > 0) {
      const chipsEl = el.createDiv({
        cls: "bob-task-card-tags-chips",
        attr: { "aria-label": `Staged changes: ${netChange}` },
      });
      for (const chip of chips) {
        const count = Number(chip.targetCount) > 1 ? ` ×${chip.targetCount}` : "";
        chipsEl.createSpan({
          cls: `bob-task-card-tags-chip is-${chip.kind}`,
          text: `${chip.label}${count}`,
        });
      }
    }
    for (const clause of model.consequences || []) {
      if (!clause) {
        continue;
      }
      el.createDiv({ cls: "bob-task-card-tags-consequence", text: clause });
    }
    const todoSummary = this.taskCardTagsTodoSummary(model);
    if (todoSummary) {
      el.createDiv({
        cls: "bob-task-card-tags-consequence is-todo",
        text: `${todoSummary} · Bob asks before arming`,
      });
    }
    if (model.linePreview && typeof model.linePreview.text === "string") {
      const previewEl = el.createDiv({
        cls: "bob-task-card-tags-preview",
        attr: { "aria-label": `Line preview: ${model.linePreview.text}` },
      });
      for (const segment of this.taskCardTagsPreviewSegments(model.linePreview)) {
        if (segment.kind === "inserted") {
          previewEl.createSpan({ cls: "is-insert", text: segment.text });
        } else if (segment.kind === "removed") {
          previewEl.createSpan({ cls: "is-remove", text: segment.text });
        } else {
          previewEl.appendText(segment.text);
        }
      }
      if (model.linePreview.moreLabel) {
        previewEl.createSpan({
          cls: "bob-task-card-tags-preview-more",
          text: ` ${model.linePreview.moreLabel}`,
        });
      }
    }
  }

  handleTaskCardTagsKeydown(event) {
    if (!event || !this.taskCardTagsStageModel || this.stage !== "value") {
      return false;
    }
    if (event.isComposing === true || event.keyCode === 229) {
      return event.key === "Enter";
    }
    const key = String(event.key || "");
    const stop = () => {
      if (typeof event.preventDefault === "function") {
        event.preventDefault();
      }
      if (typeof event.stopPropagation === "function") {
        event.stopPropagation();
      }
    };
    // Esc, q, and Ctrl+[ share one layering: a non-empty query clears first,
    // then the stage backs out to the card and discards the draft.
    if (key === "Escape" || isTaskCardCloseKeydown(event)) {
      stop();
      if (event.repeat === true) {
        return true;
      }
      const model = this.taskCardTagsStageModel;
      if (model && model.query) {
        this.taskCardTagsFlashKey = null;
        this.refreshTaskCardTagsStageModel(taskCardTagsQuery(model, ""), {});
      } else {
        this.clearTaskCardTagsStage();
        this.returnToTaskCard();
      }
      return true;
    }
    if (isCtrlKey(event, "d")) {
      stop();
      if (event.repeat === true || this.opening || this.taskCardTagsCommitInFlight) {
        return true;
      }
      this.taskCardTagsFlashKey = null;
      this.refreshTaskCardTagsStageModel(
        taskCardTagsClearAllPresent(this.taskCardTagsStageModel),
        { keepHighlight: true },
      );
      return true;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "Enter") {
      stop();
      if (event.repeat === true || this.opening) {
        return true;
      }
      void runPickerLatchedGesture(
        this,
        () => this.commitTaskCardTagsStage(),
        { onError: () => new Notice("Could not apply the tags — see the console") },
      );
      return true;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === " ") {
      stop();
      if (event.repeat === true || this.opening) {
        return true;
      }
      const item = (this.visibleItems || [])[this.selectedIndex] || null;
      if (item) {
        this.toggleTaskCardTagsStageItem(item);
      }
      return true;
    }
    if (
      key === "ArrowDown" || key === "ArrowUp" ||
      isCtrlKey(event, "n") || isCtrlKey(event, "p")
    ) {
      stop();
      const items = this.visibleItems || [];
      if (items.length === 0) {
        return true;
      }
      const delta = key === "ArrowDown" || isCtrlKey(event, "n") ? 1 : -1;
      this.selectedIndex = this.selectedIndex < 0
        ? (delta > 0 ? 0 : items.length - 1)
        : (this.selectedIndex + delta + items.length) % items.length;
      this.renderResults();
      return true;
    }
    if (
      !event.ctrlKey && !event.metaKey && !event.altKey &&
      key.length === 1 && key !== " "
    ) {
      const model = this.taskCardTagsStageModel;
      let result = null;
      try {
        result = taskCardTagsTypeKey(model, key);
      } catch (_error) {
        result = null;
      }
      if (!result || result.kind === "ignored") {
        return false;
      }
      stop();
      this.taskCardTagsFlashKey = null;
      const next = result.model || model;
      let highlightKey = null;
      if (result.kind === "disabled-accelerator") {
        highlightKey = this.taskCardTagsItemKeyForName(result.flash);
        this.taskCardTagsFlashKey = highlightKey;
        new Notice(result.reason || "That tag cannot be changed here");
      } else if (result.flash) {
        highlightKey = this.taskCardTagsItemKeyForName(result.flash);
      }
      this.refreshTaskCardTagsStageModel(next, highlightKey ? { highlightKey } : { keepHighlight: true });
      return true;
    }
    if (key === "Backspace") {
      const model = this.taskCardTagsStageModel;
      if (
        model && !model.query && model._state && model._state.overtype &&
        this.inputEl && event.target === this.inputEl
      ) {
        stop();
        this.refreshTaskCardTagsStageModel(
          buildTaskCardTagsStageModel({
            ...model._input,
            state: { ...model._state, overtype: null, lastAction: null },
          }),
          { keepHighlight: true },
        );
        return true;
      }
      return false;
    }
    return false;
  }
}
