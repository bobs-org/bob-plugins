// Delegate arms #agent with an optional recipe preset. Only arming needs
// a successful preview. Editing a local fence also works offline.

class BulletPropertyPickerTaskCardDelegateStageMixin extends FilteredPickerModal {
  taskCardDelegateStageIsActive(
    generation = this.taskCardDelegateStageGeneration,
  ) {
    return Boolean(
      this.pickerOpen &&
        this.stage === "value" &&
        this.taskCardDelegateStageState &&
        generation === this.taskCardDelegateStageGeneration,
    );
  }

  openTaskCardDelegateStage() {
    const context = this.buildTaskCardContext();
    const card =
      this.taskCardModel ||
      (typeof planTaskCard === "function" ? planTaskCard(context) : null);
    const delegateRow =
      card && Array.isArray(card.rows)
        ? card.rows.find((row) => row && row.id === "delegate")
        : null;
    if (delegateRow && !delegateRow.enabled) {
      new Notice(
        delegateRow.unavailableReason || "Delegate is unavailable here",
      );
      return false;
    }

    const session =
      card && card.session && card.session.targets
        ? card.session
        : typeof taskCardSessionContext === "function"
          ? taskCardSessionContext(context)
          : null;
    const resolved = taskCardDelegateTargetFromSession(session, {
      filePath: this.filePath,
      lineText: this.lineText,
      cursorLine: this.cursor ? this.cursor.line : 0,
    });
    if (!resolved.ok || !resolved.target) {
      new Notice(resolved.reason || "Delegate is unavailable here");
      return false;
    }

    const contents = this.getEditorContent();
    const recipe = taskCardDelegateRecipe(contents, resolved.target);
    if (!recipe.ok) {
      new Notice(recipe.message);
      return false;
    }
    this.taskCardDelegateSource = {
      contents, recipe, target: resolved.target,
      todos: this.taskCardDelegateTodoText(contents, resolved.target),
    };
    this.taskCardDelegatePending = null;
    const generation = (this.taskCardDelegateStageGeneration || 0) + 1;
    this.taskCardDelegateStageGeneration = generation;
    this.taskCardDelegateFlashKey = null;
    this.taskCardDelegateSelectionTouched = false;
    this.taskCardDelegateStageState = buildTaskCardDelegateLoadingState(
      resolved.target,
    );
    const initialIndex = TASK_CARD_DELEGATE_MODE_SPECS.findIndex(
      (spec) => spec.mode === taskCardDelegateCurrentMode(resolved.target.currentTag),
    );
    this.selectedIndex = initialIndex >= 0 ? initialIndex : 0;
    this.showTaskCardDelegateStage();

    const plugin = this.plugin;
    const vaultBasePath =
      plugin && typeof plugin.getVaultBasePath === "function"
        ? plugin.getVaultBasePath()
        : "";
    const runner =
      this.taskCardDelegatePreviewRunner || runTaskCardDelegatePreview;
    const runnerOptions = {
      vaultBasePath,
      ...(plugin && plugin.taskCardDelegateTestOptions
        ? plugin.taskCardDelegateTestOptions
        : {}),
      ...(this.taskCardDelegateTestOptions || {}),
    };
    void Promise.resolve(runner(resolved.target, runnerOptions))
      .then((nextState) => {
        if (!this.taskCardDelegateStageIsActive(generation)) {
          return;
        }
        this.refreshTaskCardDelegateState(
          nextState ||
            buildTaskCardDelegateErrorState(
              resolved.target,
              "preview_unavailable",
              "Could not preview delegate destination.",
            ),
        );
      })
      .catch(() => {
        if (!this.taskCardDelegateStageIsActive(generation)) {
          return;
        }
        this.refreshTaskCardDelegateState(
          buildTaskCardDelegateErrorState(
            resolved.target,
            "preview_unavailable",
            "Could not preview delegate destination.",
          ),
        );
      });
    return false;
  }

  // The task's TODOs as it stands, armed or not. Unknown shows nothing.
  taskCardDelegateTodoText(contents, target) {
    try {
      const task = this.taskCardTodoReader()(contents).find(({ line }) => line === target.line + 1);
      if (!task || task.count === 0) return "";
      return task.count === null
        ? "⚠ This task may have TODOs"
        : `⚠ ${agentTodoCountLabel(task.count)} in this task`;
    } catch (_error) {
      return "";
    }
  }

  // Asks about the whole block the preset would leave, recipe included. The
  // task's line keeps its number: a recipe only ever goes beneath it.
  // `openingKey` is the key that is still down, or null after a click.
  async confirmTaskCardDelegateTodos(plan, openingKey) {
    const { contents, target } = this.taskCardDelegateSource;
    const path = target.path || this.filePath || "";
    const at = { path, line: target.line + 1 };
    const todos = await agentTodoConfirm(this.app, {
      gesture: "arm",
      before: { [path]: contents },
      after: { [path]: plan.updated },
      targets: [{ before: at, after: at }],
    }, {
      openingKeys: openingKey ? [openingKey] : [],
      recipe: plan.confirm ? { before: plan.before, after: plan.after } : null,
      read: this.taskCardTodoReader(),
    });
    if (!todos.confirmed) this.focusTaskCardDraft();
    return todos;
  }

  taskCardDelegateHighlightedMode() {
    const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
    const highlighted = visible[this.selectedIndex] || null;
    return highlighted ? highlighted.mode : "";
  }

  taskCardDelegateFooterHints(state = this.taskCardDelegateStageState) {
    if (this.taskCardDelegatePending) {
      return [
        { keys: ["↵"], label: "confirm recipe" },
        { keys: ["Esc"], label: "cancel" },
      ];
    }
    if (!state || state.status === "loading") {
      return [
        { keys: ["e"], label: "edit sase block" },
        { keys: ["Esc"], label: "back" },
      ];
    }
    const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
    const selected = visible[this.selectedIndex] || null;
    const hints = [];
    if (state.status === "ready" && selected && selected.allowed === true) {
      hints.push({
        keys: ["↵"],
        label: `delegate (${selected.label})`,
      });
    }
    hints.push({ keys: ["1–3"], label: "choose mode" });
    hints.push({ keys: ["e"], label: "edit sase block" });
    hints.push({ keys: ["Esc"], label: "back" });
    return hints;
  }

  showTaskCardDelegateStage() {
    const state = this.taskCardDelegateStageState;
    if (!state) {
      return;
    }
    const pending = this.taskCardDelegatePending;
    this.items = pending ? [pending.item] : state.rows;
    this.stage = "value";
    this.selectedPropertyItem = null;
    this.pendingTask = null;
    const proto = FilteredPickerModal.prototype;
    this.renderResults = () => {
      proto.renderResults.call(this);
      this.refreshTaskCardDelegateBanner();
      this.footerHints = this.taskCardDelegateFooterHints();
      this.renderFooter();
    };
    this.applyOptions({
      items: this.items,
      title: pending ? "Review recipe change" : "Delegate",
      headerIcon: "send",
      inputLabel: "Filter delegate modes",
      placeholder: pending ? "Enter to confirm or Esc to cancel" : "Filter Do, Plan, or Research",
      resultsLabel: "delegate modes",
      emptyText: "No matching delegate mode",
      footerHints: this.taskCardDelegateFooterHints(state),
      getSubtitle: () =>
        state.status === "loading" ? "Checking destination…" : "",
      filterItem: (item, query) =>
        Boolean(pending) || taskCardDelegateFilterRows([item], query).length > 0,
      renderItem: (item, rowEl, query) =>
        this.renderTaskCardDelegateStageItem(item, rowEl, query),
      openItem: (item) => this.confirmTaskCardDelegateItem(item),
    });
    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
    }
    this.ensureTaskCardDelegateBanner();
    this.refreshTaskCardDelegateBanner();
  }

  refreshTaskCardDelegateState(nextState) {
    this.taskCardDelegateStageState = nextState;
    this.items = nextState ? nextState.rows : [];
    const currentMode = this.taskCardDelegateHighlightedMode();
    const current = this.items.find((row) => row.isCurrentTag);
    if (this.resultsEl) {
      this.applyOptions({
        items: this.items,
        footerHints: this.taskCardDelegateFooterHints(nextState),
        getSubtitle: () => "",
      });
      const visible = taskCardDelegateFilterRows(
        this.items,
        typeof this.getQuery === "function" ? this.getQuery() : "",
      );
      if (visible.length > 0) {
        const keep = currentMode
          ? visible.findIndex((item) => item && item.mode === currentMode)
          : -1;
        const keepRow = keep >= 0 ? visible[keep] : null;
        const firstAllowed = visible.findIndex((item) => item && item.allowed);
        if (
          this.taskCardDelegateSelectionTouched &&
          keep >= 0
        ) {
          this.selectedIndex = keep;
        } else if (current && visible.includes(current)) {
          this.selectedIndex = visible.indexOf(current);
        } else if (keepRow && keepRow.allowed) {
          this.selectedIndex = keep;
        } else if (firstAllowed >= 0) {
          this.selectedIndex = firstAllowed;
        } else if (keep >= 0) {
          this.selectedIndex = keep;
        } else {
          this.selectedIndex = 0;
        }
      }
      this.renderResults();
    } else {
      this.applyOptions({
        items: this.items,
        footerHints: this.taskCardDelegateFooterHints(nextState),
        getSubtitle: () => "",
      });
    }
  }

  clearTaskCardDelegateStage() {
    this.taskCardDelegateStageGeneration =
      (this.taskCardDelegateStageGeneration || 0) + 1;
    this.taskCardDelegateStageState = null;
    this.taskCardDelegatePending = null;
    this.taskCardDelegateSource = null;
    this.taskCardDelegateFlashKey = null;
    this.taskCardDelegateSelectionTouched = false;
    delete this.renderResults;
    const bannerEl = this.taskCardDelegateBannerEl;
    if (bannerEl) {
      try {
        const parent = bannerEl.parentElement || bannerEl.parent;
        if (parent && typeof parent.removeChild === "function") {
          parent.removeChild(bannerEl);
        } else if (parent && Array.isArray(parent.children)) {
          parent.children = parent.children.filter(
            (child) => child !== bannerEl,
          );
          bannerEl.parent = null;
        }
      } catch (_error) {
        // Banner cleanup never blocks stage teardown.
      }
    }
    this.taskCardDelegateBannerEl = null;
  }

  ensureTaskCardDelegateBanner() {
    if (!this.contentEl) {
      return null;
    }
    if (
      this.taskCardDelegateBannerEl &&
      (this.taskCardDelegateBannerEl.parentElement === this.contentEl ||
        this.taskCardDelegateBannerEl.parent === this.contentEl)
    ) {
      return this.taskCardDelegateBannerEl;
    }
    const bannerEl = this.contentEl.createDiv({
      cls: "bob-task-card-delegate-banner",
      attr: { role: "status", "aria-live": "polite" },
    });
    bannerEl.setAttribute("role", "status");
    bannerEl.setAttribute("aria-live", "polite");
    try {
      const resultsParent =
        this.resultsEl &&
        (this.resultsEl.parentElement || this.resultsEl.parent);
      if (
        resultsParent === this.contentEl &&
        typeof this.contentEl.insertBefore === "function"
      ) {
        this.contentEl.insertBefore(bannerEl, this.resultsEl);
      }
    } catch (_error) {
      // Fallback leaves banner appended in contentEl.
    }
    this.taskCardDelegateBannerEl = bannerEl;
    return bannerEl;
  }

  refreshTaskCardDelegateBanner() {
    const bannerEl = this.ensureTaskCardDelegateBanner();
    const state = this.taskCardDelegateStageState;
    if (!bannerEl || !state) {
      return;
    }
    const banner = taskCardDelegateBanner(
      state,
      this.taskCardDelegateHighlightedMode(),
    );
    bannerEl.empty();
    bannerEl.className = `bob-task-card-delegate-banner is-${banner.tone || "loading"}`;
    bannerEl.setAttribute("data-bob-delegate-tone", banner.tone || "loading");
    bannerEl.createDiv({
      cls: "bob-task-card-delegate-destination",
      text: banner.text,
    });
    if (banner.detail) {
      bannerEl.createDiv({
        cls: "bob-task-card-delegate-detail",
        text: banner.detail,
      });
    }
    if (this.taskCardDelegateSource.todos) {
      bannerEl.createDiv({
        cls: "bob-task-card-delegate-todos",
        text: this.taskCardDelegateSource.todos,
      });
    }
    const pending = this.taskCardDelegatePending;
    if (pending) {
      for (const [label, text] of [["Before", pending.plan.before], ["After", pending.plan.after]]) {
        bannerEl.createDiv({ cls: "bob-task-card-delegate-detail", text: label });
        bannerEl.createEl("pre", { cls: "bob-task-card-delegate-recipe", text });
      }
      return;
    }
    const { payload, machine } = this.taskCardDelegateSource.recipe;
    const header = bannerEl.createDiv({ cls: "bob-task-card-delegate-recipe-header" });
    header.createSpan({
      text: [payload ? "Current recipe" : "No recipe", state.recipeMode].filter(Boolean).join(" · "),
    });
    // Where will this run: the fence's machine, or the dim default ghost on
    // an armed task. Inert drafts show a pill only when the machine is named.
    const pill = taskSaseMachinePill(machine || null,
      this.taskCardDelegateSource.target.rawLine, this.plugin?.saseMachineOptions);
    if (pill) {
      const badge = header.createSpan({
        cls: "bob-task-card-delegate-machine" + (pill.kind === "named" ? "" : " is-" + pill.kind),
        text: "● " + pill.name,
      });
      if (pill.color && TASK_SASE_MACHINE_HUE_COLORS[pill.color]) {
        badge.setAttribute("style", "--bob-task-card-delegate-machine-color: var(--color-"
          + TASK_SASE_MACHINE_HUE_COLORS[pill.color] + ")");
      }
      const title = taskSaseMachineTitle(pill);
      if (title) {
        badge.title = title;
        badge.setAttribute("aria-label", title);
      }
    }
    const edit = header.createEl("button", {
      cls: "bob-task-card-delegate-edit",
      text: "Edit sase block",
      attr: { type: "button", "aria-keyshortcuts": "e" },
    });
    edit.addEventListener("click", () => this.editTaskCardDelegateRecipe());
    if (payload) {
      const lines = payload.split(/\r?\n/);
      bannerEl.createEl("pre", {
        cls: "bob-task-card-delegate-recipe",
        text: lines.slice(0, 3).join("\n") + (lines.length > 3 ? " …" : ""),
      });
    }
  }

  renderTaskCardDelegateStageItem(item, rowEl, _query) {
    if (!item || !rowEl || typeof rowEl.createDiv !== "function") {
      return;
    }
    rowEl.empty();
    if (this.taskCardDelegatePending) {
      rowEl.createDiv({
        cls: "bob-task-card-delegate-confirm",
        text: `Confirm ${item.label} and arm #agent`,
      });
      return;
    }
    const state = this.taskCardDelegateStageState;
    const isReady = Boolean(state && state.status === "ready");
    const enabled = isReady && item.allowed === true;
    addElementClasses(
      rowEl,
      "bob-cnp-row",
      "bob-task-card-delegate-option",
      enabled ? "is-allowed" : "is-disabled",
    );
    if (item.isCurrentTag) {
      addElementClasses(rowEl, "is-current");
    }
    if (
      this.taskCardDelegateFlashKey &&
      item.key === this.taskCardDelegateFlashKey
    ) {
      addElementClasses(rowEl, "is-flash");
    }
    rowEl.setAttribute("id", `bob-task-card-delegate-row-${item.key}`);
    rowEl.setAttribute("aria-disabled", enabled ? "false" : "true");

    const titleEl = rowEl.createDiv({ cls: "bob-cnp-row-title" });
    titleEl.createEl("kbd", {
      cls: "bob-cnp-kbd bob-task-card-delegate-shortcut",
      text: item.shortcut,
    });
    titleEl.createSpan({
      cls: "bob-task-card-delegate-label",
      text: item.label,
    });
    titleEl.createSpan({
      cls: "bob-cnp-pill bob-task-card-delegate-tag",
      text: [item.tag, item.macro].filter(Boolean).join(" · "),
    });
    if (item.size) {
      titleEl.createSpan({
        cls: "bob-task-card-delegate-size",
        text: item.size,
      });
    }
    if (item.isCurrentTag) {
      titleEl.createSpan({
        cls: "bob-task-card-delegate-current",
        text: "current",
      });
    }

    const metaText = !isReady
      ? state && state.status === "loading"
        ? "Checking destination…"
        : item.refusalMessage || state?.errorMessage || "Preview unavailable"
      : enabled
        ? item.description
        : item.refusalMessage || "Unavailable";
    rowEl.createDiv({
      cls: `bob-task-card-delegate-meta${enabled ? "" : " is-refusal"}`,
      text: metaText,
    });
  }

  confirmTaskCardDelegateItem(item, openingKey = null) {
    return runPickerLatchedGesture(
      this,
      () => this.commitTaskCardDelegateSelection(item, openingKey),
      {
        onError: () =>
          new Notice("Could not delegate the task — see the console"),
      },
    );
  }

  async commitTaskCardDelegateSelection(item, openingKey = null) {
    const state = this.taskCardDelegateStageState;
    if (!state || this.stage !== "value") {
      return false;
    }
    if (state.status !== "ready") {
      const reason =
        state.status === "loading"
          ? "Checking destination…"
          : state.errorMessage || "Delegate preview is unavailable";
      new Notice(reason);
      return false;
    }
    const targetItem =
      item && typeof item === "object"
        ? state.rows.find((row) => row.mode === item.mode)
        : null;
    if (!targetItem) {
      new Notice("Choose Do, Plan, or Research");
      return false;
    }
    if (targetItem.allowed !== true) {
      this.taskCardDelegateFlashKey = targetItem.key;
      new Notice(
        targetItem.refusalMessage || "That delegate mode is unavailable here",
      );
      if (typeof this.renderResults === "function" && this.resultsEl) {
        this.renderResults();
      }
      return false;
    }
    const pending = this.taskCardDelegatePending;
    if (pending && pending.item !== item) return false;
    const plan = pending ? pending.plan : taskCardDelegatePlanPreset({
      ...this.taskCardDelegateSource,
      mode: targetItem.mode,
      recipeMode: state.recipeMode,
      report: this.taskCardTagsCommitReport(),
    });
    if (!plan.ok) {
      new Notice(plan.message);
      return false;
    }
    const generation = this.taskCardDelegateStageGeneration;
    const todos = await this.confirmTaskCardDelegateTodos(plan, openingKey);
    if (!todos.confirmed || !this.taskCardDelegateStageIsActive(generation) ||
        this.taskCardDelegatePending !== pending) return false;
    // The TODO card showed the recipe change too, so it is reviewed.
    if (plan.confirm && !pending && !todos.asked) {
      this.taskCardDelegatePending = { item: targetItem, plan };
      this.showTaskCardDelegateStage();
      return false;
    }
    const write = () => this.taskCardDelegatePending === pending &&
      this.applyTaskCardDelegatePlan(plan, generation);
    const unchanged = plan.updated === this.taskCardDelegateSource.contents;
    const applied = unchanged ? write() :
      await this.runInboxRoutedCommit({ label: "delegate task" }, write);
    if (!applied || !this.taskCardDelegateStageIsActive(generation)) return false;
    new Notice(unchanged ? "#agent already set" : `Armed #agent · ${targetItem.label}`);
    if (this.reviewOrigin) await this.settleReviewOrigin("tags", { hideAdded: false });
    return true;
  }

  applyTaskCardDelegatePlan(plan, generation) {
    if (!this.taskCardDelegateStageIsActive(generation)) return false;
    const { contents } = this.taskCardDelegateSource;
    const editor = this.editor;
    // The TODO check and the recipe review both read `contents`. Any edit
    // since then, a new TODO included, needs a fresh look.
    if (editor.getValue() !== contents) {
      new Notice("Note changed. Reopen the card.");
      return false;
    }
    const applied = taskCardDelegateWrite(editor, contents, plan);
    if (!applied) new Notice("Could not update the task");
    return applied;
  }

  editTaskCardDelegateRecipe() {
    if (this.opening || this.taskCardDelegatePending) return;
    const generation = this.taskCardDelegateStageGeneration;
    void runPickerLatchedGesture(this, () => {
      if (!this.taskCardDelegateStageIsActive(generation)) return false;
      const { contents, recipe } = this.taskCardDelegateSource;
      const plan = taskCardDelegateEditRecipe(contents, recipe);
      if (!this.applyTaskCardDelegatePlan(plan, generation)) return false;
      this.close();
      this.editor.focus?.();
      setEditorCursorSafely(this.editor, plan.cursor.line, plan.cursor.ch);
      return true;
    });
  }

  handleTaskCardDelegateEscape(event) {
    if (
      this.stage !== "value" ||
      !this.taskCardDelegateStageState
    ) {
      return false;
    }
    if (event) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      if (event.repeat === true) return true;
    }
    if (this.taskCardDelegatePending) {
      this.selectedIndex = this.taskCardDelegateStageState.rows.indexOf(this.taskCardDelegatePending.item);
      this.taskCardDelegatePending = null;
      this.showTaskCardDelegateStage();
      return true;
    }
    const query =
      this.inputEl && typeof this.inputEl.value === "string"
        ? this.inputEl.value
        : "";
    if (query) {
      this.taskCardDelegateFlashKey = null;
      this.inputEl.value = "";
      this.selectedIndex = 0;
      if (typeof this.renderResults === "function" && this.resultsEl) {
        this.renderResults();
      }
      return true;
    }
    this.clearTaskCardDelegateStage();
    this.returnToTaskCard();
    return true;
  }

  handleTaskCardDelegateKeydown(event) {
    if (
      !event ||
      this.stage !== "value" ||
      !this.taskCardDelegateStageState ||
      event.isComposing === true ||
      event.keyCode === 229
    ) {
      return false;
    }
    const key = String(event.key || "");
    const stop = () => {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
    };
    if (
      key === "Escape" ||
      (typeof isTaskCardCloseKeydown === "function" &&
        isTaskCardCloseKeydown(event))
    ) {
      return this.handleTaskCardDelegateEscape(event);
    }
    if (this.taskCardDelegatePending && key !== "Enter") {
      if (key === "Backspace") return this.handleTaskCardDelegateEscape(event);
      if (!event.ctrlKey && !event.metaKey && !event.altKey && key.length === 1) {
        stop();
        return true;
      }
    }
    if (key === "e" && !event.ctrlKey && !event.metaKey && !event.altKey && !this.getQuery()) {
      stop();
      if (!event.repeat) this.editTaskCardDelegateRecipe();
      return true;
    }
    if (key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const query =
        this.inputEl && typeof this.inputEl.value === "string"
          ? this.inputEl.value
          : "";
      if (!query) {
        stop();
        if (event.repeat === true) return true;
        this.clearTaskCardDelegateStage();
        this.returnToTaskCard();
        return true;
      }
      return false;
    }
    if (
      key === "ArrowDown" ||
      key === "ArrowUp" ||
      isCtrlKey(event, "n") ||
      isCtrlKey(event, "p")
    ) {
      stop();
      const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
      if (visible.length === 0) {
        return true;
      }
      const delta = key === "ArrowDown" || isCtrlKey(event, "n") ? 1 : -1;
      this.taskCardDelegateSelectionTouched = true;
      this.selectedIndex =
        this.selectedIndex < 0
          ? delta > 0
            ? 0
            : visible.length - 1
          : (this.selectedIndex + delta + visible.length) % visible.length;
      if (typeof this.renderResults === "function") {
        this.renderResults();
      }
      return true;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "Enter") {
      stop();
      if (event.repeat === true || this.opening) {
        return true;
      }
      const selected =
        (this.visibleItems && this.visibleItems[this.selectedIndex]) || null;
      void this.confirmTaskCardDelegateItem(selected, key);
      return true;
    }
    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      (key === "1" || key === "2" || key === "3")
    ) {
      stop();
      if (event.repeat === true || this.opening) {
        return true;
      }
      const state = this.taskCardDelegateStageState;
      const modeRow =
        state && Array.isArray(state.rows)
          ? state.rows.find((row) => row.shortcut === key)
          : null;
      if (modeRow) {
        const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
        const visibleIndex = visible.findIndex(
          (row) => row && row.mode === modeRow.mode,
        );
        if (visibleIndex >= 0) {
          this.selectedIndex = visibleIndex;
          if (typeof this.renderResults === "function" && this.resultsEl) {
            this.renderResults();
          }
        }
        void this.confirmTaskCardDelegateItem(modeRow, key);
      }
      return true;
    }
    return false;
  }
}
