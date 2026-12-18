// Task Card Delegate stage: `d`/Enter on the Delegate row opens a 3-mode
// chooser (`Do`, `Plan`, `Research`) backed by `sase bob preview`. Confirming
// applies `#agent`, `#agent_plan`, or `#agent_research` through the guarded
// Task Card tag commit path (`applyTaskCardTagsDraft`); Esc, q, Ctrl+[, empty
// Backspace, or Back returns to the Task Card with zero writes.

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

    const generation = (this.taskCardDelegateStageGeneration || 0) + 1;
    this.taskCardDelegateStageGeneration = generation;
    this.taskCardDelegateFlashKey = null;
    this.taskCardDelegateSelectionTouched = false;
    this.taskCardDelegateStageState = buildTaskCardDelegateLoadingState(
      resolved.target,
    );
    const initialIndex = TASK_CARD_DELEGATE_MODE_SPECS.findIndex(
      (spec) => spec.tag === resolved.target.currentTag,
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

  taskCardDelegateHighlightedMode() {
    const visible = Array.isArray(this.visibleItems) ? this.visibleItems : [];
    const highlighted = visible[this.selectedIndex] || null;
    return highlighted ? highlighted.mode : "";
  }

  taskCardDelegateFooterHints(state = this.taskCardDelegateStageState) {
    if (!state || state.status === "loading") {
      return [
        { keys: ["1–3"], label: "wait for preview" },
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
    hints.push({ keys: ["↑↓"], label: "navigate" });
    hints.push({ keys: ["Esc"], label: "back" });
    return hints;
  }

  showTaskCardDelegateStage() {
    const state = this.taskCardDelegateStageState;
    if (!state) {
      return;
    }
    this.items = state.rows;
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
      title: "Delegate",
      headerIcon: "send",
      inputLabel: "Filter delegate modes",
      placeholder: "Filter Do, Plan, or Research — or press 1, 2, 3",
      resultsLabel: "delegate modes",
      emptyText: "No matching delegate mode",
      footerHints: this.taskCardDelegateFooterHints(state),
      getSubtitle: () =>
        state.status === "loading" ? "Checking destination…" : "",
      filterItem: (item, query) =>
        taskCardDelegateFilterRows([item], query).length > 0,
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
        } else if (keepRow && (keepRow.isCurrentTag || keepRow.allowed)) {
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
  }

  renderTaskCardDelegateStageItem(item, rowEl, _query) {
    if (!item || !rowEl || typeof rowEl.createDiv !== "function") {
      return;
    }
    rowEl.empty();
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
      text: item.tag,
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

  confirmTaskCardDelegateItem(item) {
    return runPickerLatchedGesture(
      this,
      () => this.commitTaskCardDelegateSelection(item),
      {
        onError: () =>
          new Notice("Could not apply the delegate tag — see the console"),
      },
    );
  }

  async commitTaskCardDelegateSelection(item) {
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
        ? (state.rows || []).find((row) => row.mode === item.mode) || item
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
    const report =
      typeof this.taskCardTagsCommitReport === "function"
        ? this.taskCardTagsCommitReport()
        : null;
    const content =
      typeof this.getEditorContent === "function"
        ? String(this.getEditorContent() || "")
        : "";
    const origin = this.reviewOrigin;
    const review = origin
      ? { hasLanding: true, tier: origin.tier || origin.landingTier || "" }
      : {};
    const effectiveClock =
      typeof this.taskCardTagsClockResolver === "function"
        ? (path, rawLine) => this.taskCardTagsClockResolver(path, rawLine)
        : undefined;
    const planResult = taskCardDelegatePlanTagEdit({
      report,
      target: {
        path: state.target.path,
        line: state.target.line,
        rawLine: state.target.rawLine,
        noteText: content,
        closed: false,
        landed:
          Number.isInteger(this.reviewLineIndex) &&
          state.target.line === this.reviewLineIndex,
      },
      mode: targetItem.mode,
      review,
      effectiveClock,
    });
    if (!planResult || planResult.ok !== true) {
      new Notice(
        (planResult && planResult.reason) ||
          `Could not apply ${targetItem.tag}`,
      );
      return false;
    }
    if (planResult.alreadyPresent) {
      new Notice(`🏷 ${targetItem.tag} already set`);
      if (this.reviewOrigin && typeof this.settleReviewOrigin === "function") {
        await this.settleReviewOrigin("tags", { hideAdded: false });
      }
      if (this.pickerOpen && typeof this.close === "function") {
        this.close();
      }
      return true;
    }
    if (typeof this.applyTaskCardTagsDraft !== "function") {
      new Notice("Tags commit is unavailable");
      return false;
    }
    return await this.applyTaskCardTagsDraft(planResult.plan, {
      model: planResult.model,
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
      void this.confirmTaskCardDelegateItem(selected);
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
        void this.confirmTaskCardDelegateItem(modeRow);
      }
      return true;
    }
    return false;
  }
}
