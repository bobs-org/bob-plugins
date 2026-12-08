class BulletPropertyPickerCountedRemovalMixin extends FilteredPickerModal {
  // Counted CURRENT toggle-off: ↵ on a fully linked CURRENT row removes
  // that prerequisite from every source task. A same-note target that still
  // resolves keeps the counted one-transaction planner; anything else
  // (cross-note, or a target whose note is gone) plans every source on one
  // working copy bottom-up and commits once, so a missing target is always
  // removable.
  async removeCountedDependencyWithoutInboxRoute(item) {
    const sessionValidation = validateCountedTaskSession(
      this.getEditorContent(),
      this.taskSession,
    );
    if (!sessionValidation.valid) {
      new Notice(`${sessionValidation.error}; no tasks were updated`);
      return false;
    }
    const ownerPath = normalizeVaultRelativePath(this.filePath || "");
    const blockId = normalizeBulletPropertyValue(
      item.blockId || item.existingBlockId || "",
    );
    const targetPath = normalizeVaultRelativePath(
      item.path || ownerPath,
    );
    if (!ownerPath || !blockId) {
      new Notice("⛓ Could not remove dependency (missing link target)");
      return false;
    }
    // A CURRENT row may be linked on only some sources: the counted
    // one-transaction planner toggles, so it runs only when every source
    // carries the link. Otherwise every linked source is planned onto one
    // working copy and removed in the single commit below.
    if (targetPath === ownerPath) {
      const content = String(this.editor.getValue() || "");
      const contentLines = content.split(/\r?\n/);
      const found = findTaskLineByTrailingBlockId(contentLines, blockId);
      if (found !== null && isObsidianTaskAtLine(content, found)) {
        const targetText = String(contentLines[found] || "");
        const targetIdField = findBulletPropertyField(targetText, "id");
        const aliases = new Set(
          [
            dependencyTargetId(targetText, ownerPath, blockId),
            targetIdField
              ? normalizeBulletPropertyValue(targetIdField.value)
              : "",
            blockId,
          ]
            .map(normalizeBulletPropertyValue)
            .filter(Boolean),
        );
        const everyLinked = (this.taskSession.targets || []).every(
          (target) => {
            const field = findBulletPropertyField(
              String(target.rawLine || ""),
              "dependsOn",
            );
            const values = new Set(
              field ? parseLocalTaskIdList(field.value) : [],
            );
            return [...aliases].some((alias) => values.has(alias));
          },
        );
        if (everyLinked) {
          return this.plugin.applyCountedLocalTaskDependency(
            this.editor,
            this.cursor,
            this.filePath,
            this.taskSession,
            {
              line: found,
              rawLine: contentLines[found],
              displayText: item.displayText,
              existingIdField: item.existingIdField || null,
              existingBlockId: blockId,
            },
          );
        }
      }
    }
    // One gesture plans every source on one working copy, refusing before
    // any write when any source fails to plan, then commits once (one Ctrl+Z)
    // with one summary notice — the same shape as the counted add above. The
    // notice counts only sources that changed. Keep immutable source snapshots
    // for reporting plus mutable current positions: every tracked source is
    // mapped through each plan's sequential `lineEdits` (Depends-On structure
    // plus same-note BLOCKS shifts) before the next plan reads it.
    const ordered = (this.taskSession.targets || [])
      .slice()
      .sort((first, second) => second.line - first.line);
    const trackedRemovals = ordered.map((target) => ({
      snapshot: target,
      line: target.line,
    }));
    const originalContent = String(this.editor.getValue() || "");
    const removeRef = { path: targetPath, blockId };
    const resolveLinkpath =
      this.plugin && typeof this.plugin.dependencyLinkpathResolver === "function"
        ? this.plugin.dependencyLinkpathResolver()
        : null;
    const vaultFiles =
      this.plugin && typeof this.plugin.readDependencyVaultFileList === "function"
        ? this.plugin.readDependencyVaultFileList()
        : null;
    const registry = this.plugin
      ? await readTasksStatusRegistry(this.plugin.app)
      : null;
    const baseFiles = new Map();
    baseFiles.set(ownerPath, originalContent);
    {
      const wanted = new Set([targetPath]);
      for (const target of ordered) {
        if (!Number.isInteger(target.line)) {
          continue;
        }
        const collection = collectDependencyNavigationBullets(originalContent, target.line);
        if (collection.reason) {
          continue;
        }
        for (const entry of collection.targets) {
          const entryPath = dependencyPathForLinkNote(
            entry.note,
            ownerPath,
            resolveLinkpath,
          );
          if (entryPath) {
            wanted.add(entryPath);
          }
        }
      }
      for (const wantedPath of wanted) {
        if (baseFiles.has(wantedPath)) {
          continue;
        }
        const loaded = await this.plugin.readDependencyNoteContent(
          wantedPath,
          null,
          ownerPath,
        );
        if (loaded !== null) {
          baseFiles.set(wantedPath, String(loaded));
        }
      }
    }
    const mintConfirmPreimages = new Map(baseFiles);
    mintConfirmPreimages.set(ownerPath, originalContent);
    const blocksLinesEnabled = loadBlocksLinesEnabled();
    const removeNeedsSnapshot = String(originalContent || "")
      .split(/\r?\n/)
      .some((line, index) => {
        if (!ordered.some((target) => target.line === index)) {
          return false;
        }
        return getObsidianTaskCheckboxStatus(String(line || "")) === "?";
      });
    const baseVaultContents =
      this.plugin && removeNeedsSnapshot
        ? await this.plugin.readDependencyRecoveryVaultContents(ownerPath, originalContent)
        : null;
    const today = new Date();
    // §13.19: counted batches process `^prj` roots with the subtree lanes
    // read up front, and plan each descendant note once after the commit.
    const sameNoteSubtreePrep = this.plugin &&
      typeof this.plugin.prepareSubtreeForDependencyPlan === "function"
      ? await this.plugin.prepareSubtreeForDependencyPlan(
          ownerPath,
          originalContent,
          {
            files: new Map([[ownerPath, originalContent]]),
            add: [],
            remove: [true],
            today,
          },
        )
      : null;
    const sameNoteSubtreeLanes = sameNoteSubtreePrep &&
        sameNoteSubtreePrep.lanes.length > 0
      ? sameNoteSubtreePrep.lanes
      : null;
    let working = originalContent;
    let removed = 0;
    const rawPreparations = [];
    const blocksFollowUps = [];
    for (const tracked of trackedRemovals) {
      const target = tracked.snapshot;
      if (!Number.isInteger(tracked.line)) {
        new Notice(
          `⛓ Could not update the counted task (invalid line); no tasks were updated`,
        );
        return false;
      }
      const planFiles = new Map(baseFiles);
      planFiles.set(ownerPath, working);
      const sourceIsPrj = sameNoteSubtreeLanes &&
        isProjectLifecycleTaskLine(
          String(String(working).split(/\r?\n/)[tracked.line] || ""),
        );
      const plan = planDependencyEdit({
        content: working,
        parentLine: tracked.line,
        parentPath: ownerPath,
        add: [],
        remove: [removeRef],
        files: planFiles,
        vaultFiles,
        resolveLinkpath,
        blocksLinesEnabled,
        ...(sourceIsPrj ? { projectLaneStatuses: sameNoteSubtreeLanes } : {}),
        recovery: {
          registry,
          today,
          vaultContents: baseVaultContents,
          markUnblockedLine: navFreshnessMarkUnblockedLine(
            this.plugin &&
              typeof this.plugin.getFreshnessApi === "function"
              ? this.plugin.getFreshnessApi()
              : null,
          ),
          ...navNoteScopeFlags(ownerPath),
        },
      });
      if (!plan.ok) {
        new Notice(
          plan.reason === "in-blockquote"
            ? "⛓ Dependencies can't be edited inside a blockquote; no tasks were updated"
            : `⛓ Could not update the task on line ${tracked.line + 1} (${plan.reason}); no tasks were updated`,
        );
        return false;
      }
      rawPreparations.push(...(plan.preparations || []));
      if (Array.isArray(plan.blocksFollowUps)) {
        blocksFollowUps.push(...plan.blocksFollowUps);
      }
      if (plan.changed) {
        removed += 1;
        let nextWorking = plan.nextContent;
        const stampAt = Number.isInteger(plan.parentLineNext)
          ? plan.parentLineNext
          : tracked.line;
        if (this.plugin && typeof this.plugin.stampDependencyParentLine === "function") {
          nextWorking = this.plugin.stampDependencyParentLine(nextWorking, stampAt);
        }
        working = nextWorking;
      }
      for (const other of trackedRemovals) {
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
    // Recheck all source and target inputs after asynchronous reads/planning,
    // before any target preparation can write into another note.
    const freshMintFiles = await readMintConfirmFreshFiles(
      this.plugin,
      mintConfirmPreimages,
      this.editor,
      ownerPath,
    );
    if (
      !mintConfirmSnapshotMatches(mintConfirmPreimages, freshMintFiles) ||
      String(this.editor.getValue() || "") !== originalContent ||
      JSON.stringify(mintConfirmStableValue(this.plugin.readDependencyVaultFileList())) !==
        JSON.stringify(mintConfirmStableValue(vaultFiles)) ||
      loadBlocksLinesEnabled() !== blocksLinesEnabled
    ) {
      return this.refuseDependencyStale();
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
          `⛓ Could not prepare the dependency removal (${(result && result.reason) || "target-preparation-failed"}); no tasks were updated`,
        );
        return false;
      }
    }
    if (working === originalContent) {
      new Notice("No dependencies changed");
      return false;
    }
    // A concurrent edit refuses with `changed — reopen` and reopens the
    // stage fresh, like every other stale stage path (§6.4).
    if (!navApplySettledEditorPostimage(
      this.plugin,
      this.editor,
      ownerPath,
      originalContent,
      working,
      { annotation: BLOCKS_MACHINE_WRITE_ANNOTATION, today },
    ).ok) {
      new Notice("Could not update counted dependencies; no tasks were updated");
      return false;
    }
    // §13.19: descendants land after the counted commit; a stale one is
    // skipped and counted, never rolled back.
    let sameNoteSubtree = null;
    if (this.plugin && typeof this.plugin.applySubtreePassesForRoots === "function") {
      try {
        sameNoteSubtree = await this.plugin.applySubtreePassesForRoots(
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
        sameNoteSubtree = null;
      }
    }
    const sameNoteSuffix = sameNoteSubtree
      ? subtreePassNoticeSuffix(sameNoteSubtree)
      : "";
    await this.plugin.finishBlocksFollowUps(
      blocksFollowUps,
      `⛓ Removed from ${removed} task${removed === 1 ? "" : "s"}${
        sameNoteSuffix ? ` ${sameNoteSuffix}` : ""
      }`,
    );
    return true;
  }

}
