// Links… stage picker and its vault pool builders (`docs/task-relations.md`).

class BulletPropertyPickerRelationStageMixin extends FilteredPickerModal {
  isRelationStage() {
    return this.relationStage === true && this.isLocalTaskStage();
  }

  isLinkedFromStage() {
    return this.isRelationStage() && this.relationStageDirection === "from";
  }

  isLinkedFromSession() {
    // The ⌃↵ relation field and the block-ID prompt leave the list stage
    // but still commit the gesture started in Linked from.
    return this.relationStage === true && this.relationStageDirection === "from";
  }

  relationStageDummyProperty() {
    return {
      kind: "property",
      property: { name: "linksTo", values: "local_task_id" },
      currentValue: "",
    };
  }

  relationStageSourceLines() {
    if (this.isCountedSession()) {
      return (this.taskSession.targets || []).map((target) => target.line);
    }
    return [this.cursor.line];
  }

  showRelationStage(direction = "to", options = {}) {
    this.stage = "value";
    this.blocksStage = false;
    this.relationStage = true;
    this.relationStageDirection = direction === "from" ? "from" : "to";
    this.relationStageScope = options.keepScope === true && this.relationStageScope === "closed" ? "closed" : "open";
    try {
      if (typeof tieDisarm === "function") tieDisarm(this);
    } catch (_tieRelationDisarmError) {}
    this.relationLabel = null;
    this.relationCancelExpected = null;
    this.relationCloseExpected = null;
    this.relationCancelConfirmNonce = null;
    this.selectedPropertyItem = this.relationStageDummyProperty();
    this.pendingTask = null;
    this.pendingRelation = null;
    this.clearPendingBatch();
    this.selectedIndex = 0;
    const keepQuery = Boolean(options && options.keepQuery);
    const initialQuery =
      keepQuery && typeof this.getQuery === "function" ? this.getQuery() : "";
    const parentLines = this.relationStageSourceLines();
    let stage = null;
    try {
      stage =
        this.plugin &&
        typeof this.plugin.buildVaultRelationStage === "function"
          ? this.plugin.buildVaultRelationStage({
              filePath: this.filePath,
              content: this.getEditorContent(),
              parentLines,
              direction: this.relationStageDirection,
            })
          : null;
    } catch (_stageError) {
      stage = null;
    }
    this.relationStageSeed = stage;
    this.vaultStage = stage;
    ensureTieVisibilityIndex(stage, this.plugin);
    const items = this.vaultStage
      ? planRelationStageItemsFromVault(this.vaultStage, initialQuery, this.plugin, this.relationStageScope)
      : [];
    this.resetLocalTaskMarks(items);
    this.applyOptions(this.relationStageListOptions());
    if (this.headerIconEl) {
      this.headerIconEl.empty();
      applyIcon(this.headerIconEl, "link-2");
      if (
        this.headerIconEl.children &&
        this.headerIconEl.children.length === 0
      ) {
        applyIcon(this.headerIconEl, "link");
      }
    }
    if (this.resultsEl) {
      if (keepQuery) {
        this.renderAll({});
      } else {
        this.renderAll({ clearQuery: true });
      }
    }
    this.applyTaskCardChrome({ wide: Boolean(this.vaultStage) });
    this.renderRelationStageScopeChrome();
    this.ensureRelationConsequenceStrip();
    this.refreshRelationConsequenceStrip();
    if (
      stage &&
      (this.isLinkedFromStage() ? stage.incomingNeedsScan : !stage.cacheReady) &&
      this.plugin &&
      typeof this.plugin.refreshVaultRelationStage === "function"
    ) {
      if (!this.isLinkedFromStage()) {
        void this.plugin.refreshVaultRelationStage(this, stage);
      } else if (stage.cacheReady) {
        void this.plugin.refreshVaultLinkedFromIncoming(this, stage);
      } else {
        void this.plugin.refreshVaultRelationStage(this, stage);
      }
    }
    void this.refreshRelationStageTodayLinks();
  }

  showLinkedFromStage() {
    return this.showRelationStage("from");
  }

  flipRelationStageDirection() {
    const next = this.relationStageDirection === "from" ? "to" : "from";
    if (next === "from" && this.taskSession && this.taskSession.type !== "single") {
      new Notice("Linked from needs a single task");
      return false;
    }
    const field = this.inputEl || {};
    const value = String(field.value || "");
    const start = typeof field.selectionStart === "number" ? field.selectionStart : null;
    const end = typeof field.selectionEnd === "number" ? field.selectionEnd : null;
    this.showRelationStage(next, { keepQuery: true, keepScope: true });
    if (this.inputEl) {
      this.inputEl.value = value;
      if (start !== null && end !== null) {
        try {
          this.inputEl.setSelectionRange(start, end);
        } catch (_restoreError) {
          // Best effort: the restored value is what matters for filtering.
        }
      }
    }
    if (this.resultsEl && typeof this.renderResults === "function") this.renderResults();
    return true;
  }


  // 🍅 badge (display only): today's Pomodoro links over the current pool.
  // Relations never consume them; the badge only informs (LG13).
  async refreshRelationStageTodayLinks() {
    const stage = this.vaultStage;
    if (!stage || !this.relationStage) {
      return;
    }
    const files = stage.files instanceof Map ? stage.files : new Map();
    let dailyPath = null;
    try {
      const listed =
        this.plugin && typeof this.plugin.readDependencyVaultFileList === "function"
          ? this.plugin.readDependencyVaultFileList()
          : [...files.keys()];
      dailyPath = scheduledRecoveryDailyPaths(
        (Array.isArray(listed) ? listed : [...files.keys()]).map((path) => ({
          path,
        })),
      ).current;
    } catch (_error) {
      dailyPath = null;
    }
    if (!dailyPath) {
      return;
    }
    let dailyContent = files.has(dailyPath) ? files.get(dailyPath) : null;
    if (dailyContent === null) {
      const open = this.getOpenTargetNoteContent(dailyPath);
      if (typeof open === "string") {
        dailyContent = open;
      } else if (
        this.plugin &&
        typeof this.plugin.readDependencyNoteContent === "function"
      ) {
        dailyContent = await this.plugin.readDependencyNoteContent(
          dailyPath,
          null,
          "",
        );
      }
    }
    const current = this.vaultStage;
    if (!current || !this.relationStage || dailyContent === null) {
      return;
    }
    if (current.files instanceof Map) {
      current.files.set(dailyPath, dailyContent);
    }
    const todayLinks = collectBlocksStageTodayLinks(
      dailyContent,
      dailyPath,
      current.index,
    );
    const todayMap = new Map();
    for (const link of todayLinks || []) {
      if (link && link.key && !todayMap.has(link.key)) {
        todayMap.set(link.key, link);
      }
    }
    current.todayMap = todayMap;
    const marked = this.markedLines instanceof Set ? new Set(this.markedLines) : new Set();
    const items = planRelationStageItemsFromVault(
      current,
      this.getQuery ? this.getQuery() : "",
      this.plugin,
      this.relationStageScope || "open",
    );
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
  }

  relationStageSourceRefs(overrides = new Map()) {
    const sources =
      this.vaultStage && Array.isArray(this.vaultStage.sources)
        ? this.vaultStage.sources
        : [];
    return sources.map((source) => {
      const key = `${source.path}\x00${source.line}`;
      const extra = overrides.get(key) || {};
      return {
        path: source.path,
        line: source.line,
        blockId: extra.blockId || source.blockId || null,
        rawLine: typeof source.rawLine === "string" ? source.rawLine : undefined,
      };
    });
  }

  relationStageExpectedMap(refs) {
    const expected = new Map();
    if (this.vaultStage && this.vaultStage.files instanceof Map) {
      for (const ref of refs || []) {
        const path = normalizeVaultRelativePath(ref.path || "");
        if (path && this.vaultStage.files.has(path) && !expected.has(path)) {
          expected.set(path, String(this.vaultStage.files.get(path) || ""));
        }
      }
    }
    return expected;
  }

  chooseRelationTask(item, options = {}) {
    try {
      if (!options.withLabel && typeof tieEnterForRow === "function") {
        const tieAction = tieEnterForRow(this, item);
        if (tieAction && tieAction.action === "arm-release") {
          const refusal = typeof tieChordRefusal === "function"
            ? tieChordRefusal(this, item, tieAction.to)
            : null;
          if (refusal) {
            new Notice(refusal);
            return false;
          }
          const refs = typeof tieChordOwnerOther === "function"
            ? tieChordOwnerOther(this, item)
            : null;
          if (!refs) {
            new Notice("That task could not be located");
            return false;
          }
          if (typeof tieIsArmedFor === "function" && tieIsArmedFor(this, refs.owner, refs.other, tieAction.to)) {
            if (typeof tieDisarm === "function") tieDisarm(this);
            if (typeof tieCommitChord === "function") {
              void tieCommitChord(this, tieAction.to);
              return true;
            }
          }
          if (typeof tieArmRelease === "function") {
            tieArmRelease(this, item, tieAction.to);
            return true;
          }
        }
      }
    } catch (_tieRelationEnterError) {
      // A tie helper failure falls through to the native Links path.
    }
    if (this.getMarkedCount() > 0 && !options.withLabel) {
      return this.commitMarkedRelations();
    }
    if (!item || item.kind === "stage-more" || item.kind === "relation-scope-empty") {
      return false;
    }
    if (item.disabled) {
      new Notice(item.disabledReason || "That task cannot be linked");
      return false;
    }
    // §19: a mention row opens its source at the first occurrence (MN19).
    // Toggling or removing it is refused; ⌃↵ adds a relation for the source
    // instead, which replaces the mention entry by identity.
    if (item.mention === true) {
      if (options.withLabel) {
        return this.showRelationLabelStage([item], { mode: "add" });
      }
      const opener = this.plugin && this.plugin.openRelationMentionSource;
      if (typeof opener !== "function") return false;
      const owner = this.vaultStage && this.vaultStage.dependent;
      try {
        return opener.call(this.plugin, item, (owner && owner.path) || this.filePath || "");
      } catch (_openError) {
        return false;
      }
    }
    if (item.stageSection === "current" && item.alreadyLinked) {
      if (options.withLabel) {
        return this.showRelationLabelStage([item], { mode: "relabel" });
      }
      return this.commitRelationEdit({ add: [], remove: [item], relabel: [] });
    }
    if (options.withLabel) {
      return this.showRelationLabelStage([item], { mode: "add" });
    }
    if (this.getMarkedCount() > 0) {
      return this.commitMarkedRelations();
    }
    return this.commitRelationEdit({ add: [item], remove: [], relabel: [] });
  }

  commitMarkedRelations() {
    if (this.getMarkedCount() === 0) {
      return false;
    }
    try {
      const marked = typeof this.getMarkedTaskItems === "function"
        ? this.getMarkedTaskItems()
        : [];
      const converting = (Array.isArray(marked) ? marked : []).find(
        (entry) => entry && entry.tieConvert === true,
      );
      if (converting) {
        const name = typeof tieChordDisplayName === "function"
          ? tieChordDisplayName(converting)
          : cleanTaskDisplayText(converting.displayText || "") || "that task";
        new Notice(`↵ can't replace a dependency in a batch · unmark "${name}" or use ⌃L on it`);
        return false;
      }
    } catch (_tieBatchError) {
      // A tie helper failure falls through to the native batch path.
    }
    const planned = planRelationStageCommit(this.getMarkedTaskItems());
    if (planned.add.length === 0 && planned.remove.length === 0) {
      return false;
    }
    if (this.isLinkedFromStage() && planned.add.length > 0 && planned.remove.length > 0) {
      new Notice("Apply incoming links or remove current sources in separate gestures");
      return false;
    }
    return this.commitRelationEdit(planned);
  }

  async commitRelationEdit({ add, remove, relabel }, targetOverrides = new Map()) {
    const additions = Array.isArray(add) ? add : [];
    const removals = Array.isArray(remove) ? remove : [];
    const relabels = Array.isArray(relabel) ? relabel : [];
    // §19: toggling or removing a mention row is refused with the removal
    // refusal notice; only the text edit (or reconcile) owns the entry.
    const refusedMention = [...removals, ...relabels].find((item) => item && item.mention === true);
    if (refusedMention) {
      const name = cleanTaskDisplayText(
        refusedMention.displayText || refusedMention.text || "",
      ) || "that task";
      new Notice(relationMentionRemovalRefusal(name));
      return false;
    }
    const linkedFrom = this.isLinkedFromSession();
    const owner = linkedFrom ? this.relationStageSourceRefs()[0] || null : null;
    const ownerKey = owner
      ? `${normalizeVaultRelativePath(owner.path || "")}\x00${owner.line}`
      : "";
    // LG5: id-less targets run the block-ID prompt once on apply. Escape
    // closes the prompt and writes and mints nothing.
    const missing = linkedFrom
      ? additions.length + relabels.length > 0 &&
        owner &&
        !normalizeBulletPropertyValue(owner.blockId || "") &&
        !targetOverrides.get(ownerKey)
        ? [owner]
        : []
      : [...additions, ...relabels].filter(
          (target) =>
            !normalizeBulletPropertyValue(target.blockId || "") &&
            !targetOverrides.get(
              `${normalizeVaultRelativePath(target.path || "")}\x00${target.line}`,
            ),
        );
    if (missing.length > 0) {
      const reservedIds = new Set();
      for (const extra of targetOverrides.values()) {
        if (extra && extra.blockId) {
          reservedIds.add(extra.blockId);
        }
      }
      this.pendingRelation = {
        add: additions,
        remove: removals,
        relabel: relabels,
        overrides: targetOverrides,
        queue: missing.slice(),
        reservedIds,
        reverseOwner: linkedFrom ? owner : null,
      };
      return this.promptNextRelationTargetId();
    }
    const sources = this.relationStageSourceRefs();
    const toRef = (item) => {
      const extra = targetOverrides.get(
        `${normalizeVaultRelativePath(item.path || "")}\x00${item.line}`,
      );
      return {
        path: normalizeVaultRelativePath(item.path || ""),
        line: item.line,
        blockId:
          (extra && extra.blockId) ||
          item.blockId ||
          item.existingBlockId ||
          null,
        label: item.label !== undefined ? item.label : undefined,
        rawLine:
          extra && typeof extra.rawLine === "string"
            ? extra.rawLine
            : typeof item.rawLine === "string"
              ? item.rawLine
              : undefined,
      };
    };
    // The open-time snapshot of the touched notes only; the writer reads
    // live content and compares, so a changed note refuses with
    // "changed — reopen".
    const expected = this.relationStageExpectedMap([
      ...sources,
      ...additions.map(toRef),
      ...removals.map(toRef),
      ...relabels.map(toRef),
    ]);
    const expectedCloseEffects = this.relationCloseExpected || null;
    const expectedCancelEffects = this.relationCancelExpected || null;
    if (linkedFrom) {
      if (!owner) {
        new Notice("This task could not be resolved");
        return false;
      }
      const ownerRef = toRef(owner);
      const groups = [
        { mode: "add", items: additions },
        { mode: "remove", items: removals },
        { mode: "relabel", items: relabels },
      ].filter((group) => group.items.length > 0);
      const notices = [];
      const outcomes = [];
      let failedNotice = null;
      for (const group of groups) {
        const sourceRefs = group.items.map(toRef);
        const label = group.items[0].label || null;
        const outcome = await this.plugin.applyRelationEdit({
          sources: sourceRefs,
          add: group.mode === "add" ? [{ ...ownerRef, label }] : [],
          remove: group.mode === "remove" ? [ownerRef] : [],
          relabel: group.mode === "relabel" ? [{ ...ownerRef, label }] : [],
          direction: "from",
          expected: this.relationStageExpectedMap([...sourceRefs, ownerRef]),
          expectedCloseEffects,
          expectedCancelEffects,
          deferCloseFinalization: true, confirmMintedIds: this.confirmMintedIds,
        });
        if (!outcome.ok) {
          if (isMintConfirmCancelled(outcome)) return false;
          if (applyRelationCancelStaleToPicker(this, outcome)) {
            return false;
          }
          if (outcome.reason === "mail-close-kept-open") return false;
          if (outcome.reason === "changed — reopen" || outcome.reason === "changed") {
            return this.refuseDependencyStale();
          }
          failedNotice = outcome.notice || `🪢 Could not update links (${outcome.reason})`;
          break;
        }
        outcomes.push(outcome);
        if (outcome.notice) notices.push(outcome.notice);
      }
      const completedIdentities = outcomes.flatMap((entry) => entry.completedIdentities || []);
      if (completedIdentities.length > 0) {
        const combined = {
          ok: true,
          activePath: this.filePath,
          completedIdentities,
          reqCloseOwners: outcomes.flatMap((entry) => entry.reqCloseOwners || []),
          closingRows: outcomes.flatMap((entry) => entry.closingRows || []),
          relationNotice: outcomes.map((entry) => entry.relationNotice).filter(Boolean).join(" · ") || null,
          mirrorFailed: outcomes.flatMap((entry) => entry.mirrorFailed || []),
          pruneFailed: outcomes.some((entry) => entry.pruneFailed === true),
          pomodoroLinksRemoved: outcomes.reduce((sum, entry) => sum + (entry.pomodoroLinksRemoved || 0), 0),
          recovered: outcomes.reduce((sum, entry) => sum + (entry.recovered || 0), 0),
        };
        const finalized = await this.plugin.finalizeRelationCompleteOutcome(combined, {
          picker: this,
          activePath: this.filePath,
          editor: this.editor,
        });
        if (finalized.notice && finalized.noticeDisplayed !== true) new Notice(finalized.notice);
      } else if (notices.length === 1) new Notice(notices[0]);
      else if (notices.length > 1) new Notice(notices.join(" · "));
      if (failedNotice) new Notice(failedNotice);
      this.clearPendingBatch();
      this.pendingRelation = null;
      return true;
    }
    const write = async () => {
      const outcome = await this.plugin.applyRelationEdit({
        sources,
        add: additions.map(toRef),
        remove: removals.map(toRef),
        relabel: relabels.map(toRef),
        expected,
          expectedCloseEffects,
        expectedCancelEffects,
          deferCloseFinalization: true, confirmMintedIds: this.confirmMintedIds,
      });
      if (!outcome.ok) {
        if (isMintConfirmCancelled(outcome)) return false;
        if (applyRelationCancelStaleToPicker(this, outcome)) {
          return false;
        }
        if (outcome.reason === "mail-close-kept-open") return false;
        if (
          outcome.reason === "changed — reopen" ||
          outcome.reason === "changed"
        ) {
          return this.refuseDependencyStale();
        }
        new Notice(
          outcome.notice || `🪢 Could not update links (${outcome.reason})`,
        );
        return false;
      }
      const finalized = (outcome.completedIdentities || []).length > 0
        ? await this.plugin.finalizeRelationCompleteOutcome(outcome, {
            picker: this,
            activePath: this.filePath,
            editor: this.editor,
          })
        : outcome;
      if (finalized.notice && finalized.noticeDisplayed !== true) {
        new Notice(finalized.notice);
      }
      this.clearPendingBatch();
      this.pendingRelation = null;
      return true;
    };
    return write();
  }

  promptNextRelationTargetId() {
    const pending = this.pendingRelation;
    if (!pending || !Array.isArray(pending.queue) || pending.queue.length === 0) {
      if (pending && pending.merge) return this.resumeRelationMergeAfterIds(pending);
      if (pending && pending.move) return this.resumeRelationMoveAfterIds(pending);
      return this.commitRelationEdit(
        { add: pending && pending.add, remove: pending && pending.remove, relabel: pending && pending.relabel },
        pending && pending.overrides,
      );
    }
    const target = pending.reverseOwner || pending.queue[0];
    const snapshot = {
      path: target.path,
      line: target.line,
      rawLine: typeof target.rawLine === "string" ? target.rawLine : null,
      displayText: target.displayText || target.path,
      existingIdField: target.existingIdField || target.idField || null,
      blockId: null,
    };
    if (this.vaultStage && this.vaultStage.files instanceof Map) {
      const content = this.vaultStage.files.get(
        normalizeVaultRelativePath(target.path),
      );
      if (typeof content === "string" && Number.isInteger(target.line)) {
        snapshot.rawLine = String(content.split(/\r?\n/)[target.line] || "");
        snapshot.displayText = cleanTaskDisplayText(snapshot.rawLine);
        snapshot.existingIdField =
          (findBulletPropertyField(snapshot.rawLine, "id") || {}).value || null;
      }
    }
    this.showBlockIdStage(snapshot, { mode: "relation-target" });
    return false;
  }

  async confirmRelationTargetBlockId(item) {
    const pending = this.pendingRelation;
    if (!pending || !item || !item.valid) {
      return false;
    }
    const target = pending.reverseOwner || pending.queue[0];
    if (!target) {
      return false;
    }
    const targetPath = normalizeVaultRelativePath(target.path || "");
    const files = await this.readVaultStageFiles([targetPath]);
    if (!files) {
      return false;
    }
    const targetContent = files.get(targetPath);
    const validation = validateBlockIdCandidate(item.id, targetContent, {
      reservedIds: pending.reservedIds || new Set(),
    });
    if (!validation.valid || !tryDependencyId(targetPath, validation.id)) {
      new Notice(
        validation.message || "That block ID cannot be used in the target note",
      );
      return false;
    }
    const targetLines = String(targetContent).split(/\r?\n/);
    if (
      targetLines[target.line] !== target.rawLine ||
      !isObsidianTaskAtLine(targetContent, target.line, null, targetLines)
    ) {
      return this.refuseDependencyStale();
    }
    // The planner resolves targets by `^block-id`, so the confirmed id is
    // written to the target before the single commit below runs.
    const updatedLine = applyPromptedBlockIdPreservingLegacyId(
      targetLines[target.line],
      validation.id,
      targetPath,
    );
    if (updatedLine === null) {
      new Notice(
        "Link not added: this note path cannot be encoded as a block ID",
      );
      return false;
    }
    const prepared = await this.plugin.prepareDependencyTargetNote(
      targetPath,
      {
        line: target.line,
        from: targetLines[target.line],
        text: updatedLine,
      },
    );
    if (!prepared.ok) {
      new Notice(`🪢 Could not prepare ${targetPath} (${prepared.reason})`);
      return false;
    }
    pending.reservedIds.add(validation.id);
    if (this.vaultStage && this.vaultStage.files instanceof Map) {
      const nextLines = targetLines.slice();
      nextLines[target.line] = updatedLine;
      this.vaultStage.files.set(
        targetPath,
        nextLines.join(relationLineEnding(String(targetContent))),
      );
    }
    pending.overrides.set(`${target.path}\x00${target.line}`, {
      blockId: validation.id,
      rawLine: updatedLine,
    });
    pending.queue.shift();
    if (pending.queue.length > 0) {
      return this.promptNextRelationTargetId();
    }
    if (pending.merge) return this.resumeRelationMergeAfterIds(pending);
    if (pending.move) return this.resumeRelationMoveAfterIds(pending);
    const add = pending.add;
    const remove = pending.remove;
    const relabel = pending.relabel;
    const overrides = pending.overrides;
    this.pendingRelation = null;
    this.clearPendingBatch();
    return this.commitRelationEdit({ add, remove, relabel }, overrides);
  }

  // The relation field (⌃↵): one input, suggestion chips from the live
  // relation index, a live `S — ‹label› → T` sentence, and inline
  // validation. ↵ commits (empty commits plain, LG3); Escape returns to
  // the list and writes nothing.
  showRelationLabelStage(targets, options = {}) {
    const list = (Array.isArray(targets) ? targets : []).filter(
      (target) => target && target.path,
    );
    if (list.length === 0) {
      return false;
    }
    this.relationLabelTargets = list;
    this.relationLabelMode = options.mode === "relabel" ? "relabel" : "add";
    this.stage = "relation-label";
    this.selectedIndex = 0;
    this.relationLabelShowHidden = false;
    this.relationLabelOneOff = false;
    this.relationLabelLastQuery = "";
    this.relationLabelTabNoMatch = false;
    this.relationLabelGhosts = new Map();
    this.relationLabelWrites = new Set();
    this.relationCancelExpected = null;
    this.relationCloseExpected = null;
    this.relationCancelConfirmNonce = null;
    this.resetRelationMergeCommit();
    if (typeof this.beginRelationMovePreviewStage === "function") {
      this.beginRelationMovePreviewStage();
    }
    const suggestions = this.readRelationLabelSuggestions("", { hidden: "exclude" });
    const hiddenCount = this.readRelationLabelHiddenCount();
    this.relationLabelTitleBase = this.relationLabelMode === "relabel"
      ? "🪢 Relabel the relation"
      : "🪢 Link with a relation";
    this.applyOptions({
      items: suggestions.map((row) => ({
        kind: "relation-label",
        label: row.label,
        count: row.count,
        typed: false,
      })),
      title: `${this.relationLabelTitleBase}${hiddenCount > 0 ? ` · ◌ ${hiddenCount} hidden ⌃H` : ""}`,
      headerIcon: "link-2",
      inputLabel: "Relation",
      placeholder: relationStageLabelPlaceholder(suggestions),
      resultsLabel: "Suggestions",
      emptyText: "Type a relation, or leave it empty for a plain link",
      footerHints: this.getRelationLabelFooterHints(),
      getSubtitle: () => this.getRelationLabelSubtitle(),
      filterItem: (item, query) =>
        !item || item.kind !== "relation-label" || !item.label
          ? true
          : fuzzyMatchesText(item.label, query),
      renderItem: (item, rowEl, query) =>
        this.renderRelationLabelItem(item, rowEl, query),
      openItem: async (item) => {
        try {
          return await this.commitRelationLabel(item);
        } catch (error) {
          console.error("[bob-navigation-hotkeys] relation-label commit failed", error);
          new Notice("Could not link — see the console"); return false;
        }
      },
    });
    this.subscribeRelationLabelChanges();
    if (this.headerIconEl) {
      this.headerIconEl.empty();
      applyIcon(this.headerIconEl, "link-2");
      if (
        this.headerIconEl.children &&
        this.headerIconEl.children.length === 0
      ) {
        applyIcon(this.headerIconEl, "link");
      }
    }
    if (this.resultsEl) {
      this.renderAll({ clearQuery: true });
    }
    return false;
  }

  renderRelationLabelItem(item, rowEl, query) {
    if (item && item.kind === "relation-label-heading") {
      addElementClasses(rowEl, "bob-cnp-task-value-row", "is-disabled", "is-relation-label-heading");
      rowEl.setAttribute("aria-disabled", "true");
      rowEl.createDiv({ cls: "bob-cnp-section-header", text: "── Hidden ──" });
      return;
    }
    if (!item || item.kind === "relation-label-invalid") {
      addElementClasses(rowEl, "bob-cnp-task-value-row", "is-disabled");
      rowEl.setAttribute("aria-disabled", "true");
      const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
      textEl.createDiv({
        cls: "bob-cnp-row-title",
        text: (item && item.reason) || "That relation cannot be used",
      });
      return;
    }
    addElementClasses(
      rowEl,
      "bob-cnp-task-value-row",
      item.typed ? "is-create" : "is-existing",
      item.hidden ? "is-relation-label-hidden" : "",
      item.ghost ? "is-relation-label-ghost" : "",
      item.warning ? "is-relation-label-warning" : "",
      item.disabled ? "is-disabled" : "",
      item.disabled
        ? item.configuredComplete
          ? "is-relation-complete-disabled"
          : "is-relation-cancel-disabled"
        : "",
    );
    if (item.disabled) rowEl.setAttribute("aria-disabled", "true");
    const rowIcon = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
    applyIcon(rowIcon, item.plain ? "link" : "link-2");
    const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const titleEl = textEl.createDiv({ cls: "bob-cnp-row-title" });
    appendHighlighted(titleEl, item.plain ? "Plain link (no relation)" : item.label, query);
    if (item.configuredCancel) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta bob-cnp-relation-cancel-meta",
        text: item.configuredMovesDependents === true
          ? relationMoveLabelRowMeta("cancel")
          : "⊘ cancels",
      });
    }
    if (item.configuredComplete) {
      const used = !item.plain && Number.isInteger(item.count) && item.count > 0
        ? `used ${item.count}× · ✓ completes`
        : "✓ completes";
      textEl.createDiv({
        cls: "bob-cnp-row-meta bob-cnp-relation-complete-meta",
        text: item.configuredMovesDependents === true
          ? relationMoveLabelRowMeta("complete", !item.plain && Number.isInteger(item.count) && item.count > 0
              ? `used ${item.count}×`
              : "")
          : used,
      });
    }
    if (item.configuredSuccessor) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta bob-cnp-relation-successor-meta",
        text: relationSuccessorSuggestionMeta(),
      });
    }
    if (item.configuredMerge) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta bob-cnp-relation-merge-meta",
        text: relationMergeSuggestionMeta(),
      });
    }
    if (item.disabledReason) {
      textEl.createDiv({
        cls: item.configuredComplete
          ? "bob-cnp-row-meta bob-cnp-relation-complete-disabled-meta"
          : "bob-cnp-row-meta bob-cnp-relation-cancel-disabled-meta",
        text: item.disabledReason,
      });
    } else if (item.oneOff) {
      textEl.createDiv({ cls: "bob-cnp-row-meta bob-cnp-relation-label-one-off", text: "◌ one-off · will stay hidden" });
    } else if (item.warning) {
      textEl.createDiv({ cls: "bob-cnp-row-meta bob-cnp-relation-label-warning", text: item.warningText });
    } else if (item.ghost) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta bob-cnp-relation-label-ghost-meta",
        text: item.hidden ? "hidden everywhere · ⌃D undo" : "visible everywhere · ⌃D hide",
      });
    } else if (item.hidden) {
      textEl.createDiv({ cls: "bob-cnp-row-meta bob-cnp-relation-label-hidden-meta", text: "hidden everywhere · ⌃D unhide" });
    } else if (!item.plain && Number.isInteger(item.count) && item.count > 0 && !item.configuredComplete) {
      textEl.createDiv({
        cls: "bob-cnp-row-meta",
        text: `used ${item.count}×`,
      });
    }
  }

  async commitRelationLabel(item) {
    const targets = Array.isArray(this.relationLabelTargets)
      ? this.relationLabelTargets
      : [];
    if (targets.length === 0) {
      return false;
    }
    if (item && item.disabled === true) {
      new Notice(item.disabledReason || "This relation cannot be committed");
      return false;
    }
    if (item && (item.kind === "relation-label-invalid" || item.kind === "relation-label-heading")) {
      new Notice(item.reason || "That relation cannot be used");
      return false;
    }
    const raw = this.getRawQuery ? String(this.getRawQuery() || "") : "";
    let label = null;
    if (item && item.kind === "relation-label" && !item.plain) {
      // Relation-label text is always item.label; item.typed is a boolean flag.
      label = item.label ? normalizeRelationLabel(item.label) : null;
      if (!label) {
        new Notice(describeRelationLabelRefusal(raw) || "That relation cannot be used");
        return false;
      }
    } else if (item && item.plain) {
      label = null;
    } else {
      // ↵ with a typed value and no selected suggestion: the input commits.
      if (raw.trim() === "") {
        label = null;
      } else {
        label = normalizeRelationLabel(raw);
        if (!label) {
          new Notice(describeRelationLabelRefusal(raw) || "That relation cannot be used");
          return false;
        }
      }
    }
    const withLabel = targets.map((target) => ({ ...target, label }));
    // Merge labels (§21 ML1) commit through `bob task merge` via the
    // ledger-tools api.taskMerge namespace, not the JS close planner.
    let mergeEffect = false;
    try {
      const closeConfig = typeof this.relationCloseLabelsConfig === "function"
        ? this.relationCloseLabelsConfig()
        : null;
      mergeEffect = Boolean(label) &&
        relationLabelEffectForKey(label, closeConfig) === "merge";
    } catch (_mergeEffectError) {
      mergeEffect = false;
    }
    if (mergeEffect) {
      return this.commitRelationMergeLabel(item, label, withLabel);
    }
    // Moving close: 429b handler, else 426a fail-closed guard.
    let movingClose = false;
    try {
      const movingConfig = typeof this.relationCloseLabelsConfig === "function"
        ? this.relationCloseLabelsConfig()
        : null;
      movingClose = Boolean(label) &&
        typeof relationCloseMovesDependents === "function" &&
        relationCloseMovesDependents(label, movingConfig);
    } catch (_movingEffectError) {
      movingClose = false;
    }
    if (movingClose) {
      const moveState = typeof this.relationMoveStateForLabel === "function"
        ? this.relationMoveStateForLabel(label)
        : null;
      if (moveState && moveState.refusal) {
        new Notice(moveState.refusal);
        return false;
      }
      if (typeof this.commitRelationMoveLabel === "function") {
        const moved = await this.commitRelationMoveLabel(item, label, withLabel);
        if (moved !== "legacy") return moved;
      } else if (!(typeof relationMovingCloseAllClosed === "function" &&
          relationMovingCloseAllClosed(this))) {
        new Notice(RELATION_MOVE_UPDATE_MESSAGE);
        return false;
      }
    }
    const selectedPreview = item && (item.closePreview || item.cancelPreview);
    const cancelPreview = selectedPreview &&
      relationCancelLabelKey(item.label || "") === relationCancelLabelKey(label || "")
      ? selectedPreview
      : this.relationCancelPreviewForLabel(label);
    if (cancelPreview && cancelPreview.expectedCloseEffects) {
      this.relationCloseExpected = cancelPreview.expectedCloseEffects;
    }
    if (cancelPreview && cancelPreview.refusal) {
      new Notice(cancelPreview.refusal);
      return false;
    }
    if (cancelPreview && cancelPreview.completeRefusal) {
      new Notice(cancelPreview.completeRefusal);
      return false;
    }
    if (cancelPreview && (cancelPreview.expectedCloseEffects || cancelPreview.expected)) {
      const counts = this.relationLabelCloseCounts(cancelPreview);
      const nonce = this.relationLabelCloseNonce(cancelPreview);
      if (
        counts.closeCount >= 2 &&
        nonce &&
        this.relationCancelConfirmNonce !== nonce
      ) {
        this.relationCancelExpected = cancelPreview.expected;
        this.relationCloseExpected = cancelPreview.expectedCloseEffects || null;
        this.relationCancelConfirmNonce = nonce;
        if (typeof this.renderResults === "function") this.renderResults();
        return false;
      }
      this.relationCancelExpected = cancelPreview.expected;
      this.relationCloseExpected = cancelPreview.expectedCloseEffects || this.relationCloseExpected;
      this.relationCancelConfirmNonce = null;
    }
    let committed = false;
    if (this.relationLabelMode === "relabel") {
      committed = await this.commitRelationEdit({ add: [], remove: [], relabel: withLabel });
    } else {
      committed = await this.commitRelationEdit({ add: withLabel, remove: [], relabel: [] });
    }
    if (committed && label && this.relationLabelOneOff === true) {
      try {
        const api = this.relationLabelsApi();
        const hidden = api && typeof api.hide === "function"
          ? await api.hide(label, { allowUnused: true })
          : { ok: false, message: "Bob Ledger Tools api.relationLabels is required." };
        if (!hidden || hidden.ok !== true) {
          const quoted = `'${String(label).replace(/'/gu, "'\\''")}'`;
          new Notice(`Relation saved, but it could not be hidden. Retry: bob relations hide ${quoted}`);
        }
      } catch (_error) {
        const quoted = `'${String(label).replace(/'/gu, "'\\''")}'`;
        new Notice(`Relation saved, but it could not be hidden. Retry: bob relations hide ${quoted}`);
      }
    }
    return committed;
  }

}

