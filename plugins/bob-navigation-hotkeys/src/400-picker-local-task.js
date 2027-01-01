class BulletPropertyPickerLocalTaskMixin extends FilteredPickerModal {
  rerollPriorityDateSuggestion() {
    const rollIndex = this.items.findIndex((item) => item.priorityRoll);
    if (rollIndex === -1) {
      return false;
    }

    const previous = this.items[rollIndex];
    // The pinned row mirrors the card's recommendation for a roll, so
    // Ctrl+R re-rolls both together and keeps the shared date in sync.
    const shared =
      this.selectedPropertyItem && this.selectedPropertyItem.property
        ? this.getScheduledRollRecommendation(
            this.selectedPropertyItem.property.name,
          )
        : null;
    if (
      shared &&
      shared.kind === "roll" &&
      previous.level &&
      shared.level &&
      normalizeBulletPropertyValue(previous.level.label) ===
        normalizeBulletPropertyValue(shared.level.label)
    ) {
      if (!this.rerollPriorityRollRecommendation()) {
        return false;
      }
      const next = this.priorityRollRecommendation;
      const nextItems = [...this.items];
      nextItems[rollIndex] =
        createPriorityRollDateItemFromRecommendation(
          next,
          this.selectedPropertyItem.currentValue || "",
        ) ||
        createPriorityRollDateItem(
          previous.level,
          this.valueBaseDate,
          this.selectedPropertyItem.currentValue || "",
          this.priorityRandom,
        );
      this.applyOptions({ items: nextItems });
      this.selectedIndex = rollIndex;
      if (this.resultsEl) {
        this.renderAll({ clearQuery: true });
      }
      return true;
    }

    const nextItems = [...this.items];
    nextItems[rollIndex] = createPriorityRollDateItem(
      previous.level,
      this.valueBaseDate,
      this.selectedPropertyItem.currentValue || "",
      this.priorityRandom,
    );
    this.applyOptions({ items: nextItems });
    this.selectedIndex = rollIndex;
    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
    }
    return true;
  }

  clearLocalTaskMarks() {
    if (!this.markedLines) {
      this.markedLines = new Set();
    } else {
      this.markedLines.clear();
    }

    if (!this.taskItemsByLine) {
      this.taskItemsByLine = new Map();
    } else {
      this.taskItemsByLine.clear();
    }
  }

  resetLocalTaskMarks(items) {
    this.markedLines = new Set();
    this.taskItemsByLine = new Map();
    (Array.isArray(items) ? items : []).forEach((item) => {
      const key = bulletPropertyTaskMarkKey(item);
      if (key !== null) {
        this.taskItemsByLine.set(key, item);
      }
    });
  }

  clearPendingBatch() {
    this.pendingBatch = null;
    this.pendingCountedDependency = null;
    this.pendingVaultSingle = null;
    this.pendingVaultCounted = null;
    this.pendingBlocks = null;
    this.pendingRelation = null;
    this.pendingTieChange = null;
    this.blockIdMode = "single";
    this.blockIdContext = null;
    this.pendingScheduleReason = null;
    this.pendingScheduleReview = null;
    this.pendingCancel = null;
    this.pendingLaneRelease = null;
    this.pendingScheduleWorkLog = null;
  }

  isScheduledValueStage() {
    return Boolean(
      this.stage === "value" &&
        this.selectedPropertyItem &&
        this.selectedPropertyItem.property &&
        this.selectedPropertyItem.property.values === "date" &&
        normalizeBulletPropertyName(this.selectedPropertyItem.property.name) ===
          "scheduled",
    );
  }

  isLocalTaskStage() {
    return (
      this.stage === "value" &&
      this.selectedPropertyItem &&
      this.selectedPropertyItem.property &&
      this.selectedPropertyItem.property.values === "local_task_id"
    );
  }

  getMarkedCount() {
    return this.markedLines ? this.markedLines.size : 0;
  }

  getMarkedTaskItems() {
    if (!this.markedLines || !this.taskItemsByLine) {
      return [];
    }

    return Array.from(this.markedLines)
      .map((line) => this.taskItemsByLine.get(line))
      .filter(Boolean);
  }

  getMarkedTaskDiff() {
    return this.getMarkedTaskItems().reduce(
      (counts, item) => {
        if (item.alreadyLinked) {
          counts.remove += 1;
        } else if (item.needsPromptForAdd) {
          counts.needId += 1;
        } else {
          counts.add += 1;
        }
        return counts;
      },
      { add: 0, needId: 0, remove: 0 },
    );
  }

  getLocalTaskFooterHints() {
    if (this.isCountedSession()) {
      return BULLET_PROPERTY_LOCAL_TASK_HINTS.filter(
        (hint) => !hint.keys.includes("⇥"),
      );
    }
    // The vault-wide Depends on stage footer per the design:
    // `↑↓ navigate · ⇥ mark · ↵ toggle · esc dismiss`, with ↵ reading
    // `apply N` when rows are marked.
    if (this.blocksStage) {
      return this.getBlocksStageFooterHints();
    }
    if (this.relationStage) {
      return this.getRelationStageFooterHints();
    }
    if (this.vaultStage) {
      const marked = this.getMarkedCount();
      const base = [
        { keys: ["↑", "↓"], label: "navigate" },
        { keys: ["⇥"], label: "mark" },
        { keys: ["↵"], label: marked > 0 ? `apply ${marked}` : "toggle" },
        { keys: ["esc"], label: "dismiss" },
      ];
      try {
        if (marked === 0 && typeof tieChordHintsForItem === "function") {
          const item = (this.visibleItems || [])[this.selectedIndex] || null;
          const chords = tieChordHintsForItem(this, item);
          if (chords.length > 0) {
            return [
              ...base.filter((hint) => !hint.keys.includes("↑")),
              ...chords,
            ];
          }
        }
      } catch (_tieFooterError) {}
      return base;
    }
    const hints = getBulletPropertyLocalTaskHints(this.getMarkedCount() > 0);
    return hints;
  }

  refreshLocalTaskFooter() {
    if (!this.isLocalTaskStage()) {
      return;
    }

    this.footerHints = this.getLocalTaskFooterHints();
    this.renderFooter();
  }

  getLocalTaskSubtitle(visibleItems, allItems) {
    const countText =
      visibleItems.length === allItems.length
        ? ""
        : `Showing ${visibleItems.length} of ${allItems.length} · `;
    if (this.getMarkedCount() === 0) {
      return this.isCountedSession()
        ? `${countText}${this.getTaskSessionSubtitle()} · choose a dependency`
        : `${countText}Choose a task dependency · ⇥ to mark several`;
    }

    const diff = this.getMarkedTaskDiff();
    const parts = [];
    if (diff.add > 0) {
      parts.push(`${diff.add} to add`);
    }
    if (diff.needId > 0) {
      parts.push(`${diff.needId} ${diff.needId === 1 ? "needs ID" : "need IDs"}`);
    }
    if (diff.remove > 0) {
      parts.push(`${diff.remove} to remove`);
    }
    parts.push("↵ to apply");
    return `${countText}${parts.join(" · ")}`;
  }

  toggleHighlightedLocalTaskMark() {
    const item = this.visibleItems[this.selectedIndex];
    // CURRENT rows keep their builder's `kind` and mark as − remove (§6.4 / §15.5).
    if (!item || (item.kind !== "local-task" && item.stageSection !== "current")) {
      return;
    }
    if (item.disabled) {
      new Notice(item.disabledReason || "That task cannot be linked");
      return;
    }
    const key = bulletPropertyTaskMarkKey(item);
    if (key === null) {
      return;
    }

    // Block-ID-less tasks can now be marked; their block IDs are collected via
    // sequential prompts when the batch is applied.
    if (this.markedLines.has(key)) {
      this.markedLines.delete(key);
    } else {
      this.markedLines.add(key);
    }

    this.refreshLocalTaskFooter();
    this.moveSelection(1);
  }

  // Vault-wide Depends on stage (nav-stage, `docs/task-dependencies.md`
  // §6): the CURRENT / RESULTS / BLOCKED layout over the vault-wide pool.
  // Ranking and guards come from `planDependencyStageView`; the commit
  // paths below write through the single-transaction writer, so one gesture
  // still commits the line, the field, target ids, status effects, legacy
  // folding, and the freshness stamp in one transaction.
  showLocalTaskValueStage(propertyItem) {
    this.stage = "value";
    this.blocksStage = false;
    this.relationStage = false;
    this.relationStageDirection = null;
    try {
      if (typeof tieDisarm === "function") tieDisarm(this);
    } catch (_tieStageDisarmError) {}
    this.selectedPropertyItem = propertyItem;
    this.pendingTask = null;
    this.clearPendingBatch();
    this.selectedIndex = 0;
    const property = propertyItem.property;
    const dependencyValueSets = this.isCountedSession()
      ? propertyItem.sourceStates.map(
          (state) => new Set(parseLocalTaskIdList(state.value)),
        )
      : [
          new Set(
            parseLocalTaskIdList(this.getCurrentPropertyValue(property.name)),
          ),
        ];
    const parentLines = this.isCountedSession()
      ? this.taskSession.targets.map((target) => target.line)
      : [this.cursor.line];
    openTaskStageAgentIds(this);
    // The vault pool is best-effort: anything unexpected falls back to the
    // current-note stage rather than refusing to open.
    let stage = null;
    try {
      stage =
        this.plugin &&
        typeof this.plugin.buildVaultDependencyStage === "function"
          ? this.plugin.buildVaultDependencyStage({
              filePath: this.filePath,
              content: this.getEditorContent(),
              parentLines,
              dependencyValueSets: this.isCountedSession()
                ? dependencyValueSets
                : null,
            })
          : null;
    } catch (_stageError) {
      stage = null;
    }
    this.vaultStage = stage;
    if (stage) {
      ensureTieVisibilityIndex(stage, this.plugin);
    }
    const items = stage
      ? planDependencyStageItemsFromVault(stage, "")
      : createBulletPropertyLocalTaskItems(this.getEditorContent(), {
          excludeLine: this.isCountedSession() ? null : this.cursor.line,
          excludeLines: this.isCountedSession()
            ? new Set(this.taskSession.targets.map((target) => target.line))
            : new Set(),
          dependencyValues: dependencyValueSets[0],
          dependencyValueSets,
          filePath: this.filePath,
        });
    this.resetLocalTaskMarks(items);

    this.applyOptions({
      items,
      title: stage ? stage.title : property.name,
      headerIcon: "link",
      inputLabel: "Filter tasks",
      placeholder: "Filter tasks",
      resultsLabel: "Depends on candidates",
      emptyText: stage ? "No matching tasks in the vault" : "No open tasks in this file",
      footerHints: this.getLocalTaskFooterHints(),
      getSubtitle: (visibleItems, allItems) =>
        this.vaultStage
          ? this.getVaultStageSubtitle(visibleItems, allItems)
          : this.getLocalTaskSubtitle(visibleItems, allItems),
      filterItem: (item, query) => fuzzyMatchesText(item.searchText, query),
      renderItem: (item, rowEl, query) =>
        this.renderTaskValueItem(item, rowEl, query),
      openItem: (item) => this.chooseTaskDependency(item),
    });

    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
    }
    this.applyTaskCardChrome({ wide: Boolean(this.vaultStage) });
    if (this.vaultStage) {
      this.ensureDependencyConsequenceStrip();
      this.refreshDependencyConsequenceStrip();
      if (typeof this.refreshTaskStageTodayLinks === "function") {
        void this.refreshTaskStageTodayLinks();
      }
    }
    if (
      stage &&
      !stage.cacheReady &&
      this.plugin &&
      typeof this.plugin.refreshVaultDependencyStage === "function"
    ) {
      void this.plugin.refreshVaultDependencyStage(this, stage);
    }
  }

  ensureDependencyConsequenceStrip() {
    if (!this.contentEl || !this.footerEl) return null;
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

  refreshDependencyConsequenceStrip() {
    if (
      !this.vaultStage ||
      !this.isLocalTaskStage() ||
      this.blocksStage ||
      this.relationStage
    ) {
      if (this.consequenceStripEl) this.consequenceStripEl.setText("");
      return;
    }
    const el = this.ensureDependencyConsequenceStrip();
    if (!el) return;
    const marked = this.getMarkedTaskItems();
    const item = (this.visibleItems || [])[this.selectedIndex] || null;
    let text = dependencyStageConsequenceStrip(item, {
      stage: this.vaultStage,
      plugin: this.plugin,
      marked,
    });
    if (marked.length > 0) {
      const diff = this.getMarkedTaskDiff();
      const parts = [];
      if (diff.add > 0) parts.push(`↵ adds ${diff.add}`);
      if (diff.remove > 0) parts.push(`removes ${diff.remove}`);
      parts.push("updates dependency status");
      text = parts.join(" · ");
    }
    el.empty();
    el.createSpan({
      cls: /⚠/.test(text)
        ? "bob-cnp-consequence-strip-text is-destructive"
        : "bob-cnp-consequence-strip-text",
      text,
    });
  }

  // One stage-planner dispatch shared by render and refresh: Blocks goes to
  // the Blocks planner, relation stages (Links both directions) go to the
  // relation planner, and everything else goes to the Depends-on planner.
  planVaultStageItemsForQuery(stage, query) {
    const resolved = typeof query === "string" ? query : this.getQuery();
    ensureTieVisibilityIndex(stage, this.plugin);
    if (this.blocksStage) {
      return planBlocksStageItemsFromVault(stage, resolved);
    }
    if (this.relationStage) {
      return planRelationStageItemsFromVault(
        stage,
        resolved,
        this.plugin,
        this.relationStageScope || "open",
      );
    }
    return planDependencyStageItemsFromVault(stage, resolved, this.plugin);
  }

  // Swap in the vault-scan pool, keeping marks across the refresh: mark keys
  // are stable (`path#line`), so marked rows survive the pool replacement.
  applyVaultStageItems(stage) {
    const seed = this.blocksStage
      ? this.blocksStageSeed
      : this.relationStage
        ? this.relationStageSeed
        : this.vaultStage;
    if (!stage || seed !== stage.refreshOf) {
      return;
    }
    const marked = this.markedLines instanceof Set
      ? new Set(this.markedLines)
      : new Set();
    if (this.blocksStage) {
      const todayLinks =
        this.vaultStage && Array.isArray(this.vaultStage.todayLinks)
          ? this.vaultStage.todayLinks
          : [];
      this.vaultStage = this.decorateOpenBlocksStage(stage, { todayLinks });
      this.blocksStageSeed = stage.refreshOf || this.blocksStageSeed;
    } else {
      const todayLinks = this.vaultStage && Array.isArray(this.vaultStage.todayLinks)
        ? this.vaultStage.todayLinks
        : [];
      this.vaultStage = !this.relationStage && todayLinks.length > 0
        ? { ...stage, todayLinks }
        : stage;
    }
    ensureTieVisibilityIndex(this.vaultStage, this.plugin);
    const items = this.planVaultStageItemsForQuery(this.vaultStage, this.getQuery());
    this.resetLocalTaskMarks(items);
    for (const key of marked) {
      if (this.taskItemsByLine.has(key)) {
        this.markedLines.add(key);
      }
    }
    this.items = items;
    if (this.resultsEl) {
      this.renderResults();
    }
    if (!this.blocksStage && !this.relationStage &&
        typeof this.refreshTaskStageTodayLinks === "function") {
      void this.refreshTaskStageTodayLinks();
    }
  }

  getVaultStageSubtitle(visibleItems, allItems) {
    if (this.blocksStage) {
      return this.getBlocksStageSubtitle(visibleItems, allItems);
    }
    if (this.relationStage) {
      return this.getRelationStageSubtitle(visibleItems, allItems);
    }
    const stage = this.vaultStage;
    if (!stage) {
      return this.getLocalTaskSubtitle(visibleItems, allItems);
    }
    const countText =
      visibleItems.length === allItems.length
        ? ""
        : `Showing ${visibleItems.length} of ${allItems.length} · `;
    const plainLinkCount = tieVisibilityCountPhrase(
      stage.plainLinkTieCount,
      "plain-link",
    );
    const head = `${countText}${stage.current.length} prerequisite${stage.current.length === 1 ? "" : "s"} · ${stage.openCount} open${plainLinkCount ? ` · ${plainLinkCount}` : ""} · searching ${stage.poolSize} open tasks`;
    if (this.getMarkedCount() === 0) {
      return `${head} · ⇥ to mark several`;
    }
    const diff = this.getMarkedTaskDiff();
    const parts = [];
    if (diff.add > 0) {
      parts.push(`${diff.add} to add`);
    }
    if (diff.needId > 0) {
      parts.push(`${diff.needId} ${diff.needId === 1 ? "needs ID" : "need IDs"}`);
    }
    if (diff.remove > 0) {
      parts.push(`${diff.remove} to remove`);
    }
    parts.push("↵ to apply");
    return `${head} · ${parts.join(" · ")}`;
  }

  // The note whose content seeds `+ id` suggestions and uniqueness checks:
  // the target's own note for vault-wide rows, else the dependent's note.
  // Cross-note rows never silently fall back to the dependent note: a missing
  // snapshot returns null so the stage opens blank instead of a colliding
  // ready value (confirm-time reads still revalidate fresh).
  getBlockIdStageContent() {
    const ownerPath = normalizeVaultRelativePath(this.filePath || "");
    const targetPath = this.getBlockIdStagePath();
    if (targetPath && targetPath !== ownerPath) {
      if (
        this.vaultStage &&
        this.vaultStage.files instanceof Map &&
        this.vaultStage.files.has(targetPath)
      ) {
        return String(this.vaultStage.files.get(targetPath) || "");
      }
      const openContent = this.getOpenTargetNoteContent(targetPath);
      if (typeof openContent === "string") {
        return openContent;
      }
      return null;
    }
    return this.getEditorContent();
  }

  // The note that gets the new block ID.
  getBlockIdStagePath() {
    const task = this.pendingTask;
    return normalizeVaultRelativePath((task && task.path) || this.filePath || "");
  }

  getOpenTargetNoteContent(targetPath) {
    try {
      const normalized = normalizeVaultRelativePath(targetPath || "");
      if (!normalized) {
        return null;
      }
      const workspace =
        (this.plugin && this.plugin.app && this.plugin.app.workspace) ||
        (this.app && this.app.workspace);
      if (!workspace || typeof workspace.getLeavesOfType !== "function") {
        return null;
      }
      const seen = new Set();
      for (const leaf of workspace.getLeavesOfType("markdown") || []) {
        const view = leaf && leaf.view;
        if (
          !view ||
          !view.file ||
          normalizeVaultRelativePath(view.file.path || "") !== normalized ||
          !view.editor ||
          typeof view.editor.getValue !== "function"
        ) {
          continue;
        }
        try {
          seen.add(String(view.editor.getValue() || ""));
        } catch (error) {
          continue;
        }
      }
      if (seen.size === 1) {
        return Array.from(seen)[0];
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  // Reserved block IDs chosen earlier in the current batch prompt sequence, so
  // suggestions and validation avoid colliding with them before any write.
  getBlockIdReservedIds() {
    if (this.blockIdMode === "mint-confirm" && this.pendingMintConfirm) {
      return this.pendingMintConfirm.reservedIds || new Set();
    }
    if (this.blockIdMode === "batch" && this.pendingBatch) {
      return this.pendingBatch.reservedIds;
    }
    if (this.blockIdMode === "vault-single" && this.pendingVaultSingle) {
      return this.pendingVaultSingle.reservedIds || new Set();
    }
    if (this.blockIdMode === "vault-counted" && this.pendingVaultCounted) {
      return this.pendingVaultCounted.reservedIds || new Set();
    }
    if (this.blockIdMode === "blocks-source" && this.pendingBlocks) {
      return this.pendingBlocks.reservedIds || new Set();
    }
    if (this.blockIdMode === "relation-target" && this.pendingRelation) {
      return this.pendingRelation.reservedIds || new Set();
    }
    if (this.blockIdMode === "tie-change" && this.pendingTieChange) {
      return this.pendingTieChange.reservedIds || new Set();
    }
    return new Set();
  }

  // Render the block-ID prompt for one task. Serves both the single-task flow
  // (mode "single") and each step of a batch (mode "batch"), which only differ
  // in the subtitle/footer wording and the reserved-ID set.
  showBlockIdStage(task, options = {}) {
    // The picker row that led to this prompt can still be awaiting its
    // confirmation callback. Release its open lock while the user is deciding
    // so Enter can accept this prompt (and each subsequent prompt in a batch).
    this.opening = false;
    this.stage = "blockid";
    this.pendingTask = task;
    this.blockIdMode = [
      "batch",
      "counted-source",
      "vault-single",
      "vault-counted",
      "blocks-source",
      "relation-target",
      "tie-change",
      "mint-confirm",
    ].includes(options.mode)
      ? options.mode
      : "single";
    const isMintConfirm = this.blockIdMode === "mint-confirm";
    this.blockIdContext =
      this.blockIdMode === "batch" || isMintConfirm
        ? {
            position: Math.max(1, Math.floor(options.position || 1)),
            total: Math.max(1, Math.floor(options.total || 1)),
            reason: options.reason || null,
            note: options.note || null,
          }
        : null;
    this.clearLocalTaskMarks();
    this.selectedIndex = 0;
    const reservedIds = this.getBlockIdReservedIds();
    const targetContent = this.getBlockIdStageContent();
    // Prompt policy (plan 202610/task_block_id_prefill.md): reuse a legacy
    // `[id::]` only when it is valid and free in the target note; otherwise
    // generate from the raw task text with the shared prompt helper. A
    // path-qualified value such as `Tasks__target` fails the block-ID grammar
    // and falls through to generation. Missing cross-note snapshots stay blank.
    const legacyRaw =
      (task && (task.existingIdField || task.idField)) || null;
    const legacyNormalized = legacyRaw
      ? normalizeBulletPropertyValue(legacyRaw)
      : "";
    let suggestedId = "";
    if (isMintConfirm) {
      suggestedId = normalizeBulletPropertyValue(options.suggestedId || "");
    } else if (targetContent !== null) {
      if (legacyNormalized) {
        const legacyCheck = validateBlockIdCandidate(
          legacyNormalized,
          targetContent,
          { reservedIds, path: this.getBlockIdStagePath() },
        );
        if (legacyCheck.valid) {
          suggestedId = legacyCheck.id;
        }
      }
      if (!suggestedId) {
        const rawLine =
          (task && typeof task.rawLine === "string" && task.rawLine) ||
          (task && typeof task.displayText === "string" && task.displayText) ||
          "";
        if (typeof suggestPromptBlockId === "function") {
          suggestedId =
            suggestPromptBlockId(rawLine, targetContent, {
              reservedIds,
              notePath: this.getBlockIdStagePath(),
            }) || "";
        } else {
          suggestedId = suggestBlockIdFromTask(
            (task && task.displayText) || "",
            targetContent,
            {
              reservedIds: [
                ...reservedIds,
                ...ideaNoteReservedIds(this.getBlockIdStagePath()),
              ],
            },
          );
        }
      }
    }
    const isLast =
      (this.blockIdMode !== "batch" && this.blockIdMode !== "mint-confirm") ||
      this.blockIdContext.position >= this.blockIdContext.total;
    const isMergePrompt =
      this.blockIdMode === "relation-target" &&
      Boolean(this.pendingRelation && this.pendingRelation.merge);
    const isMovePrompt =
      this.blockIdMode === "relation-target" &&
      Boolean(this.pendingRelation && this.pendingRelation.move);
    const isSpecialIdPrompt = isMergePrompt || isMovePrompt;
    const isSpecialLast = isSpecialIdPrompt
      ? (Array.isArray(this.pendingRelation.queue) ? this.pendingRelation.queue.length <= 1 : true)
      : isLast;

    this.applyOptions({
      items: [],
      title: "New block ID",
      headerIcon: "hash",
      inputLabel: "Block ID",
      placeholder: "Block ID - letters, numbers, hyphens",
      resultsLabel: "Block ID preview",
      emptyText: "Type a block ID",
      footerHints: getBulletPropertyBlockIdHints({
        batch: this.blockIdMode === "batch",
        last: isSpecialIdPrompt ? isSpecialLast : isLast,
        counted: this.blockIdMode === "counted-source",
        merge: isMergePrompt,
        move: isMovePrompt,
        mintConfirm: isMintConfirm,
      }),
      getSubtitle: () => {
        if (isMintConfirm) {
          return mintConfirmSubtitle(
            {
              reason: this.blockIdContext.reason,
              line: task.line,
              path: task.path,
              note: this.blockIdContext.note,
            },
            this.blockIdContext.position,
            this.blockIdContext.total,
            this.filePath,
          );
        }
        if (isMovePrompt) {
          const pending = this.pendingRelation;
          const total = pending && pending.move && Number.isInteger(pending.move.total)
            ? pending.move.total
            : (Array.isArray(pending.queue) ? pending.queue.length : 1);
          const remaining = Array.isArray(pending.queue) ? pending.queue.length : 1;
          const position = total - remaining + 1;
          return relationMoveBlockIdSubtitle(position, total, task.line + 1);
        }
        if (isMergePrompt) {
          const pending = this.pendingRelation;
          const total = pending && pending.merge && Number.isInteger(pending.merge.total)
            ? pending.merge.total
            : (Array.isArray(pending.queue) ? pending.queue.length : 1);
          const remaining = Array.isArray(pending.queue) ? pending.queue.length : 1;
          const position = total - remaining + 1;
          return relationMergeBlockIdSubtitle(position, total, task.line + 1);
        }
        return this.blockIdMode === "batch"
          ? `Block ID ${this.blockIdContext.position} of ${this.blockIdContext.total} · line ${task.line + 1}`
          : this.blockIdMode === "counted-source"
            ? `${this.getTaskSessionSubtitle()} · create an ID for dependency on line ${task.line + 1}`
            : this.blockIdMode === "blocks-source"
              ? `Create an ID for this task first · line ${task.line + 1}`
            : `Create an ID for line ${task.line + 1}`;
      },
      filterItem: () => true,
      renderItem: (item, rowEl, query) =>
        this.renderBlockIdPreviewItem(item, rowEl, query),
      openItem: (item) => this.confirmBlockId(item),
    });

    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
      if (this.inputEl) {
        this.inputEl.value = suggestedId;
        this.inputEl.select();
      }
      this.renderResults();
    }
  }

}
