class BulletPropertyPickerCountedDependencyMixin extends FilteredPickerModal {
  async chooseCountedTaskDependency(item) {
    if (this.blocksStage) {
      return this.chooseBlocksTask(item);
    }
    if (!item) {
      return false;
    }
    if (item.disabled) {
      new Notice(item.disabledReason || "That task cannot be linked");
      return false;
    }
    const sessionValidation = validateCountedTaskSession(
      this.getEditorContent(),
      this.taskSession,
    );
    if (!sessionValidation.valid) {
      new Notice(`${sessionValidation.error}; no tasks were updated`);
      return false;
    }
    // CURRENT rows carry no target line, so they toggle off through the
    // counted remover below instead of the line-pinned paths.
    if (item.stageSection === "current" && item.alreadyLinked) {
      return this.removeCountedDependency(item);
    }
    // Vault-wide rows plan every source on one working copy and commit once
    // through the writer; same-note rows keep the counted single-transaction
    // planner.
    if (
      item.stageSection &&
      item.path &&
      normalizeVaultRelativePath(item.path) !==
        normalizeVaultRelativePath(this.filePath)
    ) {
      return this.chooseVaultCountedDependency(item);
    }
    const targetLine = getEditorLine(this.editor, item.line);
    if (
      targetLine !== item.rawLine ||
      !isObsidianTaskAtLine(this.getEditorContent(), item.line)
    ) {
      return this.refuseDependencyStale();
    }

    const resolved = resolveTargetTaskIdentity(targetLine, {
      promptWhenBlockIdMissing: true,
      filePath: this.filePath,
    });
    if (resolved.needsBlockIdPrompt) {
      this.pendingCountedDependency = item;
      this.showBlockIdStage(item, { mode: "counted-source" });
      return false;
    }

    const countedAction = { label: "add 2 prerequisites" };
    const countedWrite = async () =>
      await this.plugin.applyCountedLocalTaskDependency(
        this.editor,
        this.cursor,
        this.filePath,
        this.taskSession,
        item,
      );
    if (typeof this.runInboxRoutedCommit === "function") {
      return await this.runInboxRoutedCommit(countedAction, countedWrite);
    }
    return await countedWrite();
  }

  // Counted vault-wide commits.
  async chooseVaultCountedDependency(item) {
    const sessionValidation = validateCountedTaskSession(
      this.getEditorContent(),
      this.taskSession,
    );
    if (!sessionValidation.valid) {
      new Notice(`${sessionValidation.error}; no tasks were updated`);
      return false;
    }
    const ownerPath = normalizeVaultRelativePath(this.filePath || "");
    const snapshot = {
      markKey: bulletPropertyTaskMarkKey(item),
      path: normalizeVaultRelativePath(item.path || ownerPath),
      line: item.line,
      rawLine: item.rawLine,
      displayText: item.displayText,
      existingIdField: item.existingIdField || null,
      blockId: item.blockId || item.existingBlockId || null,
    };
    if (item.alreadyLinked) {
      return this.applyVaultCountedDependencyRef(
        { ...snapshot, remove: true },
      );
    }
    if (!snapshot.blockId) {
      this.pendingVaultCounted = {
        snapshot,
        session: this.taskSession,
        reservedIds: new Set(),
      };
      this.showBlockIdStage(snapshot, { mode: "vault-counted" });
      return false;
    }
    return this.applyVaultCountedDependencyRef(snapshot);
  }


  // Vault-wide counted toggle.
  async applyVaultCountedDependencyRefWithoutInboxRoute(snapshot) {
    const sessionValidation = validateCountedTaskSession(
      this.getEditorContent(),
      this.taskSession,
    );
    if (!sessionValidation.valid) {
      new Notice(`${sessionValidation.error}; no tasks were updated`);
      return false;
    }
    const ownerPath = normalizeVaultRelativePath(this.filePath || "");
    const targetPath = normalizeVaultRelativePath(
      snapshot.path || ownerPath,
    );
    const resolveLinkpath =
      this.plugin && typeof this.plugin.dependencyLinkpathResolver === "function"
        ? this.plugin.dependencyLinkpathResolver()
        : null;
    const files = await this.readVaultStageFiles([targetPath]);
    if (!files) {
      return false;
    }
    // The old per-source writer also loaded the notes behind each source's
    // existing links: a source with an unloaded cross-note link and a
    // missing or out-of-sync field must still add, not refuse
    // `target-not-found`. Best-effort (an unreadable note stays verbatim in
    // the planner), so one missing note never blocks the gesture.
    {
      const ownerContent = String(this.editor.getValue() || "");
      const wanted = new Set();
      for (const target of this.taskSession.targets || []) {
        if (!Number.isInteger(target.line)) {
          continue;
        }
        const collection = collectDependencyNavigationBullets(ownerContent, target.line);
        if (collection.reason) {
          continue;
        }
        for (const entry of collection.targets) {
          const entryPath = dependencyPathForLinkNote(
            entry.note,
            ownerPath,
            resolveLinkpath,
          );
          if (entryPath && !files.has(entryPath)) {
            wanted.add(entryPath);
          }
        }
      }
      for (const wantedPath of wanted) {
        const buffered =
          this.plugin && typeof this.plugin.readOpenBufferContent === "function"
            ? this.plugin.readOpenBufferContent(wantedPath)
            : null;
        if (buffered !== null) {
          files.set(wantedPath, buffered);
          continue;
        }
        if (
          this.vaultStage &&
          this.vaultStage.files instanceof Map &&
          this.vaultStage.files.has(wantedPath)
        ) {
          files.set(wantedPath, String(this.vaultStage.files.get(wantedPath) || ""));
          continue;
        }
        const loaded = await this.plugin.readDependencyNoteContent(
          wantedPath,
          null,
          ownerPath,
        );
        if (loaded !== null) {
          files.set(wantedPath, String(loaded));
        }
      }
    }
    const counters = { stale: 0, other: 0 };
    if (!snapshot.remove) {
      const addition = this.collectVaultAddition(snapshot, files, counters);
      if (!addition) {
        // A changed target refuses with `changed — reopen` and reopens the
        // stage fresh, exactly like the same-note `executeDependencyBatch`
        // (§6.4); anything else keeps the specific notice.
        if (counters.stale > 0) {
          return this.refuseDependencyStale();
        }
        new Notice("Could not identify the selected dependency");
        return false;
      }
      snapshot = { ...snapshot, blockId: addition.blockId };
    }
    const ref = { path: targetPath, blockId: snapshot.blockId };
    // One gesture commits every source in one editor transaction (one
    // Ctrl+Z): plan every source on one working copy, refuse before any
    // write when any source fails to plan, then commit once. Keep immutable
    // snapshots plus mutable positions through each plan's `lineEdits`.
    const orderedSources = (this.taskSession.targets || [])
      .slice()
      .sort((first, second) => second.line - first.line);
    const trackedVaultSources = trackCountedMintSources(orderedSources);
    const originalContent = String(this.editor.getValue() || "");
    const mintConfirmPreimages = new Map(files);
    mintConfirmPreimages.set(ownerPath, originalContent);
    let working = originalContent;
    let changedSources = 0;
    const rawPreparations = [];
    const blocksFollowUps = [];
    const countedPomodoroPlans = [];
    const vaultFiles =
      this.plugin && typeof this.plugin.readDependencyVaultFileList === "function"
        ? this.plugin.readDependencyVaultFileList()
        : null;
    const countedRegistry = this.plugin
      ? await readTasksStatusRegistry(this.plugin.app)
      : null;
    const countedNeedsRecovery = countedVaultMintNeedsRecovery(snapshot.remove, originalContent, orderedSources);
    const countedVaultContents =
      this.plugin && countedNeedsRecovery
        ? await this.plugin.readDependencyRecoveryVaultContents(ownerPath, originalContent)
        : null;
    const countedToday = new Date();
    // §13.19: counted batches process `^prj` roots with the subtree lanes
    // read up front, and plan each descendant note once after the commit.
    const vaultCountedSubtreePrep = this.plugin &&
      typeof this.plugin.prepareSubtreeForDependencyPlan === "function"
      ? await this.plugin.prepareSubtreeForDependencyPlan(
          ownerPath,
          originalContent,
          {
            files: new Map([[ownerPath, originalContent]]),
            add: snapshot.remove ? [] : [true],
            remove: snapshot.remove ? [true] : [],
            today: countedToday,
          },
        )
      : null;
    const vaultCountedSubtreeLanes = vaultCountedSubtreePrep &&
        vaultCountedSubtreePrep.lanes.length > 0
      ? vaultCountedSubtreePrep.lanes
      : null;
    const vaultMintOverrides = mintConfirmOverridesFrom(snapshot.dependentBlockIds);
    const consumedVaultMintOverrideKeys = new Set();
    const blocksLinesEnabled = loadBlocksLinesEnabled();
    for (const tracked of trackedVaultSources) {
      if (!Number.isInteger(tracked.line)) {
        new Notice(
          `⛓ Could not update the counted task (invalid line); no tasks were updated`,
        );
        return false;
      }
      const targetContent = files.get(targetPath);
      const planFiles = new Map();
      planFiles.set(ownerPath, working);
      if (targetPath !== ownerPath && targetContent !== undefined) {
        planFiles.set(targetPath, String(targetContent));
      }
      for (const [path, content] of files) {
        if (!planFiles.has(path)) {
          planFiles.set(path, String(content));
        }
      }
      const vaultSourceIsPrj = vaultCountedSubtreeLanes &&
        isProjectLifecycleTaskLine(
          String(String(working).split(/\r?\n/)[tracked.line] || ""),
        );
      const vaultMintOverrideId = consumeMintConfirmOverride(vaultMintOverrides, consumedVaultMintOverrideKeys, ownerPath, tracked.snapshot.line);
      let plan = planDependencyEdit({
        content: working,
        parentLine: tracked.line,
        parentPath: ownerPath,
        add: snapshot.remove ? [] : [ref],
        remove: snapshot.remove ? [ref] : [],
        files: planFiles,
        vaultFiles,
        resolveLinkpath,
        blocksLinesEnabled,
        ...(vaultSourceIsPrj ? { projectLaneStatuses: vaultCountedSubtreeLanes } : {}),
        recovery: {
          registry: countedRegistry,
          today: countedToday,
          vaultContents: countedVaultContents,
          markUnblockedLine: navFreshnessMarkUnblockedLine(
            this.plugin &&
              typeof this.plugin.getFreshnessApi === "function"
              ? this.plugin.getFreshnessApi()
              : null,
          ),
          ...navNoteScopeFlags(ownerPath),
        },
        ...(vaultMintOverrideId ? { dependentBlockId: vaultMintOverrideId } : {}),
      });
      if (!plan.ok) {
        new Notice(
          plan.reason === "in-blockquote"
            ? "⛓ Dependencies can't be edited inside a blockquote; no tasks were updated"
            : `⛓ Could not update the task on line ${tracked.line + 1} (${plan.reason}); no tasks were updated`,
        );
        return false;
      }
      if (plan.mintedDependent) {
        plan = { ...plan, mintedDependent: withMintConfirmRequestIdentity(plan.mintedDependent, ownerPath, tracked.snapshot.line, tracked.snapshot.rawLine, ownerPath) };
      }
      countedPomodoroPlans.push(plan);
      rawPreparations.push(...(plan.preparations || []));
      let nextWorking = plan.nextContent;
      if (Array.isArray(plan.blocksFollowUps)) {
        blocksFollowUps.push(...plan.blocksFollowUps);
      }
      if (plan.changed) {
        changedSources += 1;
        const stampAt = Number.isInteger(plan.parentLineNext)
          ? plan.parentLineNext
          : tracked.line;
        if (this.plugin && typeof this.plugin.stampDependencyParentLine === "function") {
          nextWorking = this.plugin.stampDependencyParentLine(nextWorking, stampAt);
        }
      }
      working = nextWorking;
      for (const other of trackedVaultSources) {
        const mapped = mapLineThroughLineEdits(other.line, plan.lineEdits);
        if (mapped === null) {
          new Notice(
            `⛓ Could not update the counted task (changed — reopen); no tasks were updated`,
          );
          return false;
        }
        other.line = mapped;
      }
    }
    if (consumedVaultMintOverrideKeys.size !== vaultMintOverrides.size) return this.refuseDependencyStale();
    const vaultMintRequests = countedPomodoroPlans.map((entry) => entry.mintedDependent).filter(Boolean);
    if (vaultMintRequests.length > 0) {
      if (snapshot.dependentBlockIds) return this.refuseDependencyStale();
      const vaultConfirmFn = snapshot.confirmMintedIds || this.confirmMintedIds;
      if (typeof vaultConfirmFn === "function") {
        const vaultDecision = await confirmCountedVaultMintBatch(this.plugin, vaultMintRequests, vaultConfirmFn, {
          preimages: mintConfirmPreimages, editor: this.editor, parentPath: ownerPath,
          vaultFiles, blocksLinesEnabled, registry: countedRegistry,
          needsRecovery: countedNeedsRecovery, vaultContents: countedVaultContents,
          remove: snapshot.remove, today: countedToday, subtreeLanes: vaultCountedSubtreeLanes,
        });
        if (vaultDecision.cancelled) return false;
        if (!vaultDecision.ok) return this.refuseDependencyStale();
        return this.applyVaultCountedDependencyRefWithoutInboxRoute({ ...snapshot, dependentBlockIds: vaultDecision.overrides, confirmMintedIds: undefined });
      }
    }
    const preparations = mergeTargetPreparations(rawPreparations);
    for (const preparation of preparations) {
      let result = null;
      try {
        result = await this.plugin.prepareDependencyTargetNote(preparation.path, preparation);
      } catch (_error) {
        result = { ok: false, reason: "target-preparation-threw" };
      }
      if (!result || result.ok !== true) {
        new Notice(
          `⛓ Could not prepare the selected dependency (${(result && result.reason) || "target-preparation-failed"}); no tasks were updated`,
        );
        return false;
      }
    }
    const preparedFiles = applyTiePromptPreparationsToNotes(files, preparations);
    if (preparedFiles) {
      files.clear();
      for (const [path, content] of preparedFiles) files.set(path, content);
    }
    // Counted vault absorption (§22): a counted add absorbs the pair's plain
    // links. Same-note sides fold into the working copy below; cross-note
    // target sides become follow-ups after the commit. Lane transfer,
    // project lanes, and Pomodoro consumption stay as they are.
    let vaultCountedTieDropped = 0;
    let vaultCountedTieMirrorDropped = 0;
    let vaultCountedTieSkipped = [];
    let vaultCountedTieFollowUps = [];
    if (!snapshot.remove) {
      try {
        const vaultTiePairs = [];
        const workingLinesForTie = String(working).split(/\r?\n/);
        for (const tracked of trackedVaultSources) {
          if (!Number.isInteger(tracked.line)) continue;
          const sourceLineText = String(workingLinesForTie[tracked.line] || "");
          const sourceBlockId = normalizeBulletPropertyValue(getTrailingBlockId(sourceLineText) || "");
          vaultTiePairs.push({
            owner: {
              path: ownerPath,
              blockId: sourceBlockId || "",
              line: sourceBlockId ? null : tracked.line,
            },
            other: { path: targetPath, blockId: snapshot.blockId },
          });
        }
        if (vaultTiePairs.length > 0) {
          const tieIsWritable = this.plugin
            ? tieNavNoteIsWritable(this.plugin, new Date())
            : () => true;
          const absorbed = absorbTiePairsFromContents({
            contents: new Map([[ownerPath, working]]),
            pairs: vaultTiePairs,
            paths: [ownerPath],
            resolveLinkpath,
            isWritable: tieIsWritable,
          });
          const absorbedWorking = absorbed.contents.get(ownerPath);
          if (typeof absorbedWorking === "string" && absorbedWorking !== working) {
            working = absorbedWorking;
          }
          vaultCountedTieDropped += absorbed.dropped || 0;
          vaultCountedTieMirrorDropped += absorbed.mirrorDropped || 0;
          for (const reason of absorbed.skipped || []) {
            vaultCountedTieSkipped.push(reason);
          }
          if (targetPath !== ownerPath) {
            let writable = false;
            try {
              writable = tieIsWritable(targetPath) === true;
            } catch (_writableError) {
              writable = false;
            }
            const preimage = files.get(targetPath);
            if (writable && typeof preimage === "string") {
              vaultCountedTieFollowUps.push(Object.freeze({
                path: targetPath,
                preimage: String(preimage),
                pairs: Object.freeze(vaultTiePairs.slice()),
              }));
            } else {
              vaultCountedTieSkipped.push(Object.freeze({ path: targetPath, reason: "note-not-writable" }));
            }
          }
        }
      } catch (_vaultTieError) {
        vaultCountedTieSkipped.push(Object.freeze({ path: ownerPath, reason: "plan-failed" }));
      }
    }
    if (working === originalContent) {
      new Notice("No dependencies changed");
      return true;
    }
    if (String(this.editor.getValue() || "") !== originalContent) {
      return this.refuseDependencyStale();
    }
    let vaultPomodoroPrep = null;
    vaultPomodoroPrep = await prepareDependencyPomodoroCleanup(
      this.plugin && typeof this.plugin.readDeferredPomodoroSnapshot === "function"
        ? (opts) => this.plugin.readDeferredPomodoroSnapshot(this.plugin.app, opts)
        : null,
      collectDependencyPlanPomodoroTargets(countedPomodoroPlans),
      ownerPath,
      originalContent,
      working,
      new Date(),
      getNavigationPomodoroThemesApi(this.plugin && this.plugin.app),
    );
    working = vaultPomodoroPrep.commitContent;
    if (!navApplySettledEditorPostimage(
      this.plugin,
      this.editor,
      ownerPath,
      originalContent,
      working,
      { annotation: BLOCKS_MACHINE_WRITE_ANNOTATION, today: new Date() },
    ).ok) {
      new Notice("Could not update counted dependencies; no tasks were updated");
      return false;
    }
    const applied = changedSources;
    const vaultPomodoroDone = await finishProjectPomodoroCleanup(
      this.plugin && typeof this.plugin.writeDeferredPomodoroCleanup === "function"
        ? (snapshot, cleanup) =>
            this.plugin.writeDeferredPomodoroCleanup(snapshot, cleanup)
        : null,
      vaultPomodoroPrep.snapshot,
      vaultPomodoroPrep.cleanup,
    );
    // §13.19: descendants land after the counted commit; a stale one is
    // skipped and counted, never rolled back.
    let vaultCountedSubtree = null;
    if (this.plugin && typeof this.plugin.applySubtreePassesForRoots === "function") {
      try {
        vaultCountedSubtree = await this.plugin.applySubtreePassesForRoots(
          [
            {
              path: ownerPath,
              beforeText: originalContent,
              afterText: String(this.editor.getValue() || "") || working,
            },
          ],
          { today: new Date() },
        );
      } catch (_error) {
        vaultCountedSubtree = null;
      }
    }
    const vaultCountedSuffix = vaultCountedSubtree
      ? subtreePassNoticeSuffix(vaultCountedSubtree)
      : "";
    // Merge cross-note tie absorption into any BLOCKS mirror write for that
    // target note. Two separate follow-ups would each start from the same
    // preimage, so the later write could restore the plain LINKS line.
    const countedFollowUps = mergeCountedTieFollowUps(
      blocksFollowUps,
      vaultCountedTieFollowUps,
    );
    let followUpResult = Object.freeze({
      failed: Object.freeze([]),
      tieFailed: Object.freeze([]),
      tieDropped: 0,
      tieMirrorDropped: 0,
    });
    try {
      if (this.plugin && typeof this.plugin.applyBlocksFollowUps === "function") {
        followUpResult = await this.plugin.applyBlocksFollowUps(countedFollowUps);
      } else if (this.plugin && typeof this.plugin.finishBlocksFollowUps === "function") {
        await this.plugin.finishBlocksFollowUps(countedFollowUps);
      }
    } catch (_followUpError) {
      followUpResult = Object.freeze({
        failed: Object.freeze(countedFollowUps.map((entry) => entry.path)),
        tieFailed: Object.freeze(vaultCountedTieFollowUps.map((entry) => entry.path)),
        tieDropped: 0,
        tieMirrorDropped: 0,
      });
    }
    let vaultCountedNotice = `${
      snapshot.remove
        ? `⛓ Removed from ${applied} task${applied === 1 ? "" : "s"}`
        : `⛓ Linked ${applied} task${applied === 1 ? "" : "s"}`
    }${vaultCountedSuffix ? ` ${vaultCountedSuffix}` : ""}${dependencyPomodoroNoticeSuffix(vaultPomodoroDone.removed, vaultPomodoroDone.failed)}`;
    if (typeof withTieAbsorptionNotice === "function" && typeof withTieAbsorptionFailureSuffix === "function") {
      vaultCountedNotice = withTieAbsorptionNotice(vaultCountedNotice, {
        dropped: vaultCountedTieDropped + (followUpResult.tieDropped || 0),
        mirrorDropped: vaultCountedTieMirrorDropped + (followUpResult.tieMirrorDropped || 0),
      });
      const tieFailedPaths = new Set(
        (followUpResult.tieFailed || []).map((entry) =>
          normalizeVaultRelativePath(typeof entry === "string" ? entry : entry && entry.path || ""),
        ),
      );
      for (const failedPath of followUpResult.failed || []) {
        const normalized = normalizeVaultRelativePath(failedPath || "");
        if (vaultCountedTieFollowUps.some((entry) => entry.path === normalized)) {
          tieFailedPaths.add(normalized);
        }
      }
      vaultCountedNotice = withTieAbsorptionFailureSuffix(vaultCountedNotice, [
        ...vaultCountedTieSkipped,
        ...[...tieFailedPaths].map((path) => ({ path, reason: "follow-up-failed" })),
      ]);
    }
    vaultCountedNotice = withBlocksFollowUpNotice(
      vaultCountedNotice,
      followUpResult.failed || [],
    );
    new Notice(vaultCountedNotice);
    return true;
  }

  // Preparation phase for a marked batch apply. Guards the cursor bullet, then
  // partitions the marked rows into removals, ready additions (already have a
  // trailing block ID), and additions that still need a prompted block ID. When
  // prompts are needed it stashes a pending batch and opens the first prompt
  // (returning false so the modal stays open); otherwise it executes the batch
  // immediately. No editor writes happen in this phase.
  commitMarkedDependencies() {
    if (this.blocksStage) {
      return this.commitMarkedBlocks();
    }
    if (this.relationStage) {
      return this.commitMarkedRelations();
    }
    if (!this.selectedPropertyItem || this.getMarkedCount() === 0) {
      return false;
    }

    const propertyName = this.selectedPropertyItem.property.name;
    const parentValidation = validateDependencyParentForEditor(
      this.editor,
      this.cursor,
      this.lineText,
    );
    if (!parentValidation.valid) {
      new Notice(parentValidation.message);
      return false;
    }
    const cursorLineText = parentValidation.line;

    const removals = [];
    const readyAdditions = [];
    const promptQueue = [];

    const ownerPath = normalizeVaultRelativePath(this.filePath || "");
    this.getMarkedTaskItems().forEach((item) => {
      const itemPath = normalizeVaultRelativePath(item.path || ownerPath);
      if (item.alreadyLinked) {
        // alreadyLinked implies a non-empty dependency value.
        removals.push({
          path: itemPath,
          blockId: item.blockId || item.existingBlockId || null,
          depValue: item.value,
          legacyDepValue: item.legacyDependencyValue || null,
          linkBlockId:
            item.existingBlockId || item.existingIdField || item.value,
        });
        return;
      }

      const snapshot = {
        markKey: bulletPropertyTaskMarkKey(item),
        path: itemPath,
        line: item.line,
        rawLine: item.rawLine,
        displayText: item.displayText,
        existingIdField: item.existingIdField || null,
        blockId: item.existingBlockId || null,
      };

      if (item.needsPromptForAdd) {
        promptQueue.push(snapshot);
      } else {
        readyAdditions.push(snapshot);
      }
    });

    const batch = {
      propertyName,
      cursorLineText,
      removals,
      readyAdditions,
      promptQueue,
      promptIndex: 0,
      confirmedById: new Map(),
      reservedIds: new Set(),
      // Cross-note batches commit through the vault writer (stale re-read
      // per target, one dependent transaction); same-note batches keep the
      // existing single-transaction executor below.
      hasVault: removals.some(
        (removal) => removal.path && removal.path !== ownerPath,
      ),
    };
    if (!batch.hasVault) {
      batch.hasVault = [...readyAdditions, ...promptQueue].some(
        (snapshot) => snapshot.path && snapshot.path !== ownerPath,
      );
    }

    // Cross-note batches preload every prompt target (suggestion content
    // plus cache-only locating) before the first prompt opens.
    if (batch.hasVault) {
      return this.prepareVaultBatch(batch);
    }

    if (promptQueue.length === 0) {
      this.clearPendingBatch();
      return this.executeDependencyBatch(batch);
    }

    this.pendingBatch = batch;
    return this.promptNextBatchBlockId();
  }

  // Preload prompt-target contents for a vault batch: cache-only rows gain
  // fresh line snapshots (or drop as stale), and every prompt target lands
  // in the stage files so `+ id` suggestions validate against the right
  // note. Empty queues execute straight through.
  async applyVaultCountedDependencyRef(snapshot) {
    const inboxAction = { label: "edit dependencies" };
    const inboxWrite = async () => await this.applyVaultCountedDependencyRefWithoutInboxRoute(snapshot);
    if (typeof this.runInboxRoutedCommit === "function") {
      return await this.runInboxRoutedCommit(inboxAction, inboxWrite);
    }
    return await inboxWrite();
  }
  async removeCountedDependency(item) {
    const inboxAction = { label: "remove 1 prerequisite" };
    const inboxWrite = async () => await this.removeCountedDependencyWithoutInboxRoute(item);
    if (typeof this.runInboxRoutedCommit === "function") {
      return await this.runInboxRoutedCommit(inboxAction, inboxWrite);
    }
    return await inboxWrite();
  }
}
