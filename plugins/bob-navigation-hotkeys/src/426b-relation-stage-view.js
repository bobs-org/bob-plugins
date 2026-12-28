// Relation-stage list, footer, subtitle, and strip view helpers.
// Split out of 426-picker-relation-stage.js to keep that fragment at or
// under the 1000-line cap. Installed as BulletPropertyPickerRelationStageViewMixin.
class BulletPropertyPickerRelationStageViewMixin {
  relationStageListOptions() {
    const title =
      (this.vaultStage && this.vaultStage.title) || "🪢 Links";
    return {
      items: this.vaultStage
        ? planRelationStageItemsFromVault(
            this.vaultStage,
            this.getQuery ? this.getQuery() : "",
            this.plugin,
          this.relationStageScope || "open",
          )
        : [],
      title,
      headerIcon: "link-2",
      inputLabel: "Filter tasks",
      placeholder: "Filter tasks",
      resultsLabel: this.isLinkedFromStage()
        ? "Tasks that could link here"
        : "Tasks this could link to",
      emptyText: this.isLinkedFromStage()
        ? "No matching editable tasks in the vault"
        : "No matching tasks in the vault",
      footerHints: this.getRelationStageFooterHints(),
      getSubtitle: (visibleItems, allItems) =>
        this.getRelationStageSubtitle(visibleItems, allItems),
      filterItem: (item, query) => fuzzyMatchesText(item.searchText, query),
      renderItem: (item, rowEl, query) =>
        this.renderTaskValueItem(item, rowEl, query),
      openItem: (item) => this.chooseRelationTask(item),
    };
  }

  getRelationStageFooterHints() {
    if (!this.isRelationStage()) {
      return this.getLocalTaskFooterHints();
    }
    const marked = this.getMarkedCount();
    const item = (this.visibleItems || [])[this.selectedIndex];
    // §19: footer hints follow the selected row's kind — a mention row
    // opens instead of linking.
    if (item && item.mention === true && marked === 0) {
      const hints = [
        { keys: ["↑", "↓"], label: "navigate" },
        { keys: ["↵"], label: "open mention" },
        { keys: ["⌃↵"], label: "add relation" },
      ];
      if (!this.taskSession || this.taskSession.type === "single") {
        hints.push({ keys: ["~"], label: "flip direction" });
      }
      hints.push(this.getRelationStageScopeHint());
      hints.push({ keys: ["esc"], label: "dismiss" });
      return hints;
    }
    let verb = this.isLinkedFromStage() ? "link here" : "link";
    if (marked > 0) {
      verb = `apply ${marked}`;
    } else if (item && item.stageSection === "current") {
      verb = this.isLinkedFromStage() ? "remove source" : "unlink";
    }
    const hints = [
      { keys: ["↑", "↓"], label: "navigate" },
      { keys: ["⇥"], label: "mark" },
      { keys: ["↵"], label: verb },
      { keys: ["⌃↵"], label: "with a relation" },
    ];
    if (!this.taskSession || this.taskSession.type === "single") {
      hints.push({ keys: ["~"], label: "flip direction" });
    }
    hints.push(this.getRelationStageScopeHint());
    hints.push({ keys: ["esc"], label: "dismiss" });
    try {
      if (typeof tieGetArmed === "function" && tieGetArmed(this)) {
        return [...hints, { keys: ["↵"], label: "again to confirm" }];
      }
      if (marked === 0 && typeof tieChordHintsForItem === "function") {
        const chords = tieChordHintsForItem(this, item);
        if (chords.length > 0) {
          return [
            ...hints.filter((hint) => !hint.keys.includes("↑")),
            ...chords,
          ];
        }
      }
    } catch (_tieRelationFooterError) {}
    return hints;
  }

  getRelationStageSubtitle(_visibleItems, _allItems) {
    const stage = this.vaultStage;
    if (this.getMarkedCount() > 0) {
      return relationStageSubtitle(stage, {
        ...this.getMarkedTaskDiff(),
        marked: this.getMarkedCount(),
      }, { scope: this.relationStageScope });
    }
    return relationStageSubtitle(stage, null, { scope: this.relationStageScope });
  }

  getRelationStageScopeHint() {
    const showClosed = this.relationStageScope !== "closed";
    const key = closedScopeToggleHint(!showClosed).split(" ")[0];
    return {
      keys: [key],
      label: `show ${showClosed ? "closed" : "open"}`,
      action: "relation-scope-toggle",
    };
  }

  ensureRelationStageScopePill() {
    if (!this.subtitleEl || !this.subtitleEl.parentElement) return null;
    const parent = this.subtitleEl.parentElement;
    if (this.relationStageScopePillEl && this.relationStageScopePillEl.parentElement === parent) {
      return this.relationStageScopePillEl;
    }
    this.relationStageScopePillEl = null;
    if (typeof parent.createEl !== "function") return null;
    const pill = parent.createEl("button", {
      cls: "bob-cnp-pill bob-cnp-relation-scope-pill",
      attr: { type: "button", "aria-live": "polite" },
    });
    pill.addEventListener("mousedown", (event) => event.preventDefault());
    pill.addEventListener("click", (event) => {
      event.preventDefault();
      void this.toggleRelationStageScope();
    });
    this.relationStageScopePillEl = pill;
    return pill;
  }

  renderRelationStageScopeChrome() {
    if (this.subtitleEl && typeof this.subtitleEl.setAttribute === "function") {
      this.subtitleEl.setAttribute("aria-live", "polite");
    }
    const pill = this.ensureRelationStageScopePill();
    if (!pill) return;
    const closed = this.stage === "value" && this.relationStage === true && this.relationStageScope === "closed";
    pill.textContent = closed ? "✓ Closed" : "";
    pill.style.display = closed ? "inline-flex" : "none";
    pill.setAttribute("aria-label", closed ? "Show open tasks" : "Closed task scope");
    pill.setAttribute("title", closed ? "Show open tasks" : "");
  }

  toggleRelationStageScope() {
    if (!this.isRelationStage() || !this.vaultStage) return false;
    try {
      if (typeof tieDisarm === "function") tieDisarm(this);
    } catch (_tieScopeDisarmError) {}
    const queryValue = this.inputEl && typeof this.inputEl.value === "string" ? this.inputEl.value : "";
    const selectionStart = this.inputEl && Number.isInteger(this.inputEl.selectionStart) ? this.inputEl.selectionStart : null;
    const selectionEnd = this.inputEl && Number.isInteger(this.inputEl.selectionEnd) ? this.inputEl.selectionEnd : null;
    const marked = this.markedLines instanceof Set ? new Set(this.markedLines) : new Set();
    const previousItems = this.taskItemsByLine instanceof Map ? new Map(this.taskItemsByLine) : new Map();
    this.relationStageScope = this.relationStageScope === "closed" ? "open" : "closed";
    const items = this.planVaultStageItemsForQuery(this.vaultStage, this.getQuery());
    this.items = items;
    this.visibleItems = items;
    this.resetLocalTaskMarks(items);
    for (const [key, item] of previousItems) {
      if (!this.taskItemsByLine.has(key)) this.taskItemsByLine.set(key, item);
    }
    for (const key of marked) {
      if (this.taskItemsByLine.has(key)) this.markedLines.add(key);
    }
    const candidateIndex = items.findIndex((item) =>
      item && item.kind === "local-task" && item.stageSection !== "current" && item.disabled !== true,
    );
    this.selectedIndex = candidateIndex >= 0 ? candidateIndex : Math.max(0, items.findIndex((item) => item && item.stageSection !== "current"));
    this.applyOptions({ items, footerHints: this.getRelationStageFooterHints() });
    this.renderRelationStageScopeChrome();
    if (this.resultsEl) this.renderAll();
    if (this.inputEl) {
      this.inputEl.value = queryValue;
      if (selectionStart !== null && selectionEnd !== null && typeof this.inputEl.setSelectionRange === "function") {
        try { this.inputEl.setSelectionRange(selectionStart, selectionEnd); } catch (_restoreError) {}
      }
      if (typeof this.inputEl.focus === "function") this.inputEl.focus();
    }
    return true;
  }

  ensureRelationConsequenceStrip() {
    if (!this.contentEl || !this.footerEl) {
      return null;
    }
    if (
      this.consequenceStripEl &&
      this.consequenceStripEl.parentElement === this.contentEl
    ) {
      return this.consequenceStripEl;
    }
    const el = this.contentEl.createDiv({
      cls: "bob-cnp-consequence-strip",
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
    this.consequenceStripEl = el;
    return el;
  }

  // Renders and focus changes can repeat while bob is reading the notes.
  // Share that read for this stage. A later selection owns a different span.
  async showCloseAfterMessage(el, item) {
    el.empty();
    const span = el.createSpan({ cls: "bob-cnp-consequence-strip-text", text: RELATION_CLOSE_AFTER_BADGE });
    const api = this.app?.plugins?.plugins?.["bob-ledger-tools"]?.api?.closeAfter;
    if (!api?.linkMessage) return;
    try {
      if (this.relationCloseAfterPreview?.key !== item.key) {
        const { sources, closeAfterTarget } = item.closePreview;
        if (!closeAfterTarget) return;
        this.relationCloseAfterPreview = {
          key: item.key,
          message: api.linkMessage(sources, closeAfterTarget, item.label),
        };
      }
      const message = await this.relationCloseAfterPreview.message;
      if (message && span.parentElement === el && this.stage === "relation-label") {
        span.setText(message);
        span.setAttribute("title", message);
      }
    } catch (_) {
      // A missing preview never blocks a link or changes Return.
    }
  }

  refreshRelationConsequenceStrip() {
    if (!this.isRelationStage() && this.stage !== "relation-label") {
      if (this.consequenceStripEl) this.consequenceStripEl.setText("");
      return;
    }
    const el = this.ensureRelationConsequenceStrip();
    if (!el) return;
    const item = (this.visibleItems || [])[this.selectedIndex] || null;
    if (this.stage === "relation-label") {
      if (item?.configuredCloseAfter) {
        void this.showCloseAfterMessage(el, item);
        return;
      }
      if (item && item.configuredMerge === true) {
        const mergePreview = this.relationMergePreview || null;
        const mergeArmed = Boolean(mergePreview) &&
          this.relationMergeConfirmNonce === mergePreview.nonce;
        const mergeText = this.relationMergePreviewing === true
          ? "⤵ previewing…"
          : mergePreview
            ? formatTaskMergeConsequenceStrip(mergePreview)
            : "⤵ merges source · ↵ link & merge";
        el.empty();
        el.createSpan({
          cls: "bob-cnp-consequence-strip-text bob-cnp-relation-merge-effects",
          text: mergeArmed
            ? `${mergeText} — ${relationMergeConfirmBanner(mergePreview.count)}`
            : mergeText,
        });
        appendRelationAgentStops(el, this, { replaced: true });
        return;
      }
      const preview = item && (item.closePreview || item.cancelPreview)
        ? (item.closePreview || item.cancelPreview)
        : item && item.label
          ? this.relationCancelPreviewForLabel(item.label)
          : null;
      const counts = this.relationLabelCloseCounts(preview);
      const nonce = this.relationLabelCloseNonce(preview);
      const moveState = item && item.configuredMovesDependents === true
        ? item.movePreview || this.relationMoveStateForLabel(item.label, preview)
        : null;
      const stripMoveState = moveState && this.relationMoveInFlight
        ? { ...moveState, inFlight: this.relationMoveInFlight }
        : moveState;
      const moveCount = moveState && moveState.estimate && moveState.estimate.available === true
        ? moveState.estimate.count
        : null;
      const confirmBanner = nonce && this.relationCancelConfirmNonce === nonce
        ? relationCloseConfirmBanner(
            counts.cancelCount,
            counts.completeCount,
            moveState && moveState.configured ? moveCount : null,
          )
        : "";
      const workingText = this.relationMoveInFlight && stripMoveState && stripMoveState.configured
        ? relationMoveCloseConsequenceText(preview || {}, stripMoveState, counts.completeCount > 0 ? "complete" : "cancel")
        : "";
      const text = workingText || relationLabelCancelConsequenceStrip(item, {
        preview,
        confirmBanner,
        moveState: stripMoveState,
      });
      const completeCue = counts.completeCount > 0 && counts.cancelCount === 0;
      const cancelCue = counts.cancelCount > 0 && counts.completeCount === 0;
      const successorCaveat = Boolean(preview && preview.successorCaveat);
      el.empty();
      el.createSpan({
        cls: completeCue
          ? "bob-cnp-consequence-strip-text bob-cnp-relation-complete-effects"
          : cancelCue
            ? "bob-cnp-consequence-strip-text bob-cnp-relation-cancel-effects"
            : moveState && moveState.configured
              ? "bob-cnp-consequence-strip-text bob-cnp-relation-move-effects"
            : successorCaveat
              ? "bob-cnp-consequence-strip-text bob-cnp-relation-successor-caveat"
              : "bob-cnp-consequence-strip-text",
        text,
      });
      if (counts.cancelCount > 0) {
        appendRelationAgentStops(el, this, { replaced: Boolean(moveState && moveState.configured) });
      }
      const moveCaveat = relationMoveTargetCaveatForState(moveState);
      if (moveCaveat) {
        el.createSpan({
          cls: "bob-cnp-relation-complete-caveat",
          text: ` · ${moveCaveat}`,
        });
      }
      if (!confirmBanner && preview && preview.targetCancelledCaveat) {
        el.createSpan({
          cls: "bob-cnp-relation-complete-caveat",
          text: ` · ${preview.targetCancelledCaveat}`,
        });
      }
      return;
    }
    try {
      if (typeof tieGetArmed === "function" && typeof tieReleaseArmCopy === "function") {
        const armed = tieGetArmed(this);
        if (armed && item) {
          const refs = typeof tieChordOwnerOther === "function"
            ? tieChordOwnerOther(this, item)
            : null;
          if (refs && armed.key === tieArmedKey(refs.owner, refs.other, armed.to)) {
            el.empty();
            el.createSpan({
              cls: "bob-cnp-consequence-strip-text bob-cnp-tie-armed-effects",
              text: tieReleaseArmCopy(item),
            });
            return;
          }
        }
      }
    } catch (_tieArmedStripError) {}
    const text = relationStageConsequenceStrip(item, {
      marked: this.getMarkedTaskItems(),
      direction: this.relationStageDirection,
      cancelStayHint: this.relationCancelStayHintForItem(item),
    });
    el.empty();
    const releaseAlternative = /^(.*?)( · ⌃(?:⇧)?B reverses · .+)$/.exec(text);
    if (releaseAlternative) {
      el.createSpan({
        cls: "bob-cnp-consequence-strip-text",
        text: releaseAlternative[1],
      });
      el.createSpan({
        cls: "bob-cnp-tie-release-alternative",
        text: releaseAlternative[2],
      });
    } else {
      el.createSpan({ cls: "bob-cnp-consequence-strip-text", text });
    }
  }
}
