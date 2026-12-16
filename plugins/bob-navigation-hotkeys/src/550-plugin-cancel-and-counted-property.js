class BobNavigationHotkeysCancelPropertyMixin {

  // Link-session cancels use the shared preimage-checked commit core;
  // targets roll back on failure, while deferred prune failures are reported.
  async applyTaskCancelFromLinkPicker(picker, cancel) {
    const linkSession = picker.linkSession;
    const resolved = Array.isArray(linkSession.resolved)
      ? linkSession.resolved
      : [];
    if (resolved.length === 0) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
    const groups = await this.linkSessionGroups(resolved);
    if (groups.length === 0) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
    const planned = [];
    for (const group of groups) {
      const plan = planTaskCancelBatch(group.content, group.session, {
        date: cancel.dateText, stamp: cancel.stampText, placeInstant: navTaskInstantPlacer(this),
        reason: cancel.reason,
        fallbackReason: cancel.fallbackReason,
      });
      if (!plan.valid) {
        new Notice(
          plan.stale ? `${plan.error}; no tasks were updated` : plan.error,
        );
        return false;
      }
      planned.push({ group, plan });
    }

    if (!(await confirmMailCloseForPlugin(this, planned.flatMap(({ group, plan }) => mailCloseTargetsFromCancelPlan(group.path, group.content, plan)))).confirmed) return false;

    const pruneTargets = [];
    for (const { group, plan } of planned) {
      pruneTargets.push(
        ...cancelPomodoroTargetsWithDisplayText(
          group.path,
          group.content,
          plan.cancelled,
        ),
      );
    }
    let pomodoroSnapshot = null;
    let dailyCleanupPlan = null;
    let foldedDailyPath = null;
    if (pruneTargets.length > 0) {
      const sourcePaths = planned.map(({ group }) => group.path);
      pomodoroSnapshot = await this.readDeferredPomodoroSnapshot(this.app, {
        sourcePath: sourcePaths.length === 1 ? sourcePaths[0] : "",
        sourceContent: planned.length === 1 ? planned[0].plan.content : "",
        today: cancel.baseDate,
      });
      if (pomodoroSnapshot) {
        // When the daily note is one of the edited target notes, the prune
        // folds into that note's own write instead of racing it.
        const folded = planned.find(
          ({ group }) => group.path === pomodoroSnapshot.dailyPath,
        );
        const dailyBase = folded
          ? folded.plan.content
          : pomodoroSnapshot.content;
        if (dailyBase !== null) {
          dailyCleanupPlan = planDeferredPomodoroLinkCleanup(
            dailyBase,
            pruneTargets,
            {
              dailyPath: pomodoroSnapshot.dailyPath,
              noteIndex: pomodoroSnapshot.noteIndex,
              keepNotes: true,
              cancelKeepsNotes: true,
            },
          );
          if (folded && dailyCleanupPlan.changed) {
            foldedDailyPath = folded.group.path;
          }
        }
      }
    }

    const commit = await this.commitLinkPickerNoteWrites(planned, {
      pomodoroSnapshot,
      dailyCleanupPlan,
      foldedDailyPath,
      settleNav: true,
      settleToday: cancel.dateText,
    });
    if (!commit.ok) {
      new Notice("A linked note changed; no tasks were updated");
      return false;
    }

    const identities = [];
    let cancelledCount = 0;
    let skippedClosedCount = 0;
    let fallbackLoggedCount = 0;
    for (const { group, plan } of planned) {
      cancelledCount += plan.cancelledCount;
      skippedClosedCount += plan.skippedClosedCount;
      fallbackLoggedCount += plan.fallbackLoggedCount;
      for (const entry of plan.cancelled) {
        identities.push(
          Object.freeze({
            path: group.path,
            blockId: entry.blockId,
            taskId: entry.taskId,
          }),
        );
      }
    }
    return await this.finishTaskCancelNotice(picker, {
      identities,
      activePath: picker.filePath,
      editor: picker.editor,
      count: Math.max(1, cancelledCount),
      viaLinks: true,
      dateText: cancel.dateText,
      reason: cancel.reason,
      fallbackUsed: fallbackLoggedCount > 0,
      skippedClosedCount,
      pomodoroSnapshot,
      dailyCleanupPlan,
      cleanupHandled: true,
      pomodoroLinksRemoved:
        dailyCleanupPlan && dailyCleanupPlan.changed && !commit.pomodoroPruneFailed
          ? dailyCleanupPlan.removedLinkCount
          : 0,
      pruneFailed: Boolean(commit.pomodoroPruneFailed),
    });
  }

  // Shared cancel completion: close the modal as soon as the writes land,
  // recover Blocked dependents through Task Status Cycler's versioned API
  // (skipped silently when missing, throwing, or rejecting — the hooks
  // recover them later), then show exactly one Cancelled notice card after
  // recovery settles.
  async finishTaskCancelNotice(picker, details = {}) {
    // Review-walk auto-advance (nav-gestures): the cancel card must precede
    // the landing toast, but this route closes the picker before its notice.
    // Defer the modal's own settle and settle after the notice instead.
    if (picker) {
      try {
        picker.reviewSettleDeferred = true;
      } catch (error) {
        // A picker without review state simply has nothing to defer.
      }
    }
    if (picker && typeof picker.close === "function") {
      try {
        picker.close();
      } catch (error) {
        // The outer openItemAtIndex closes the modal anyway.
      }
    }
    const identities = Array.isArray(details.identities)
      ? details.identities
      : [];
    const effects = details.effects
      ? details.effects
      : await this.runPostCancelEffects({
          identities,
          activePath: details.activePath,
          editor: details.editor,
          pomodoroSnapshot: details.pomodoroSnapshot,
          dailyCleanupPlan: details.dailyCleanupPlan,
          cleanupHandled: details.cleanupHandled === true,
          pomodoroLinksRemoved:
            details.pomodoroLinksRemoved !== undefined
              ? details.pomodoroLinksRemoved
              : details.removedPomodoroLinkCount,
          pruneFailed:
            details.pruneFailed !== undefined
              ? details.pruneFailed
              : details.pomodoroPruneFailed,
        });
    const reopened = effects.recovered;
    const recoveryRan = effects.recoveryRan;
    // The plan chip covers the prune only: it needs the post-prune daily
    // note text, and is omitted when nothing was pruned or the API is
    // unavailable.
    const planChip =
      effects.postPruneDailyContent !== null &&
      effects.postPruneDailyContent !== undefined
        ? getCancelPlanBudgetChip(this.app, effects.postPruneDailyContent)
        : "";
    showCancelNotice(
      buildCancelNoticeModel({
        count: details.count,
        viaLinks: details.viaLinks,
        date: details.dateText,
        reason: details.reason,
        fallbackUsed: details.fallbackUsed,
        removedPomodoroLinkCount: effects.pomodoroLinksRemoved,
        reopenedDependents: reopened,
        recoveryRan,
        planChip,
        cascadeChip: effects.cascadeChip,
        fallbackChip: effects.fallbackChip,
        skippedClosedCount: details.skippedClosedCount,
        pomodoroPruneFailed: effects.pruneFailed,
      }),
    );
    // The deferred review settle runs after the cancel card, so the landing
    // toast follows it. Pickers without review state no-op here.
    try {
      if (picker && typeof picker.settleReviewOrigin === "function") {
        picker.settleReviewOrigin();
      }
    } catch (error) {
      // Settle is best effort after the notice.
    }
    return true;
  }

  computeInboxRouteContext(details = {}) {
    try {
      const filePath = normalizeVaultRelativePath(details.filePath || "");
      if (!filePath) {
        return null;
      }
      if (typeof this.isInboxNotePath === "function") {
        if (this.isInboxNotePath(filePath) !== true) {
          return null;
        }
      } else {
        return null;
      }
      const taskSession = details.taskSession || null;
      let firstRaw = "";
      if (
        taskSession &&
        taskSession.explicit === true &&
        Array.isArray(taskSession.targets) &&
        taskSession.targets.length > 0
      ) {
        const first = taskSession.targets[0];
        firstRaw = String((first && (first.rawLine ?? first.raw)) || "");
      } else {
        const content = String(details.content || "");
        const cursor = details.cursor;
        if (!cursor || !Number.isInteger(cursor.line)) {
          return null;
        }
        const lines = splitMarkdownContent(content).lines;
        firstRaw = String(lines[cursor.line] || "");
      }
      if (!isOpenObsidianTaskLine(firstRaw)) {
        return null;
      }
      return Object.freeze({
        sourcePath: filePath,
        inboxName: getVaultPathBasenameWithoutExtension(filePath) || "inbox",
      });
    } catch (error) {
      return null;
    }
  }

  openBulletPropertyPicker(cm, options = {}) {
    let activePicker = this.activeBulletPropertyPicker;
    if (
      activePicker &&
      typeof isStaleRegisteredPicker === "function" &&
      isStaleRegisteredPicker(activePicker)
    ) {
      if (this.activeBulletPropertyPicker === activePicker) {
        this.activeBulletPropertyPicker = null;
      }
      activePicker = null;
    }
    const hadActivePicker = Boolean(activePicker);
    if (activePicker) {
      const incomingCountExplicit = Boolean(
        options.countExplicit === true ||
          (options.taskSession && options.taskSession.explicit),
      );
      const activeCountExplicit = Boolean(
        activePicker.taskSession && activePicker.taskSession.explicit,
      );
      if (!incomingCountExplicit || activeCountExplicit) {
        return true;
      }
      activePicker.close();
    }

    const cursor = getEditorCursor(cm);
    if (!cursor) {
      new Notice("No active markdown editor");
      return false;
    }

    const lineText = getEditorLine(cm, cursor.line);
    if (lineText === null) {
      new Notice("No active markdown editor");
      return false;
    }

    const content =
      cm && typeof cm.getValue === "function"
        ? String(cm.getValue() || "")
        : "";
    // Only a managed Depends-On, BLOCKS, LINKS, or LINKED FROM line moves to its
    // owning task first, so a one-shot row never opens on the link bullet
    // (`docs/task-dependencies.md` §6.1, §15.2). Other lines stay put.
    if (!options.taskSession && !options.initialProperty) {
      const entry = resolveDependencyStageEntry(content, cursor.line);
      if (
        entry.ok &&
        options.initialTaskCardIntent &&
        ["depends-on", "blocks", "links", "linked-from"].includes(
          entry.lineKind,
        )
      ) {
        setEditorCursorSafely(cm, entry.parentLine, 0);
        return this.openBulletPropertyPicker(cm, { ...options });
      }
      if (
        entry.ok &&
        (entry.lineKind === "links" || entry.lineKind === "linked-from")
      ) {
        setEditorCursorSafely(cm, entry.parentLine, 0);
        const requestedRow = options.initialTaskCardRow || null;
        if (requestedRow === "depends-on") {
          return this.openBulletPropertyPicker(cm, {
            ...options,
            initialProperty: "dependsOn",
          });
        }
        if (requestedRow === "blocks") {
          return this.openBulletPropertyPicker(cm, {
            ...options,
            reopenBlocksStage: true,
          });
        }
        const openLinkedFrom = requestedRow
          ? requestedRow === "linked-from"
          : entry.lineKind === "linked-from";
        return this.openBulletPropertyPicker(cm, {
          ...options,
          reopenLinksStage: !openLinkedFrom,
          reopenLinkedFromStage: openLinkedFrom,
        });
      }
      if (
        entry.ok &&
        (entry.lineKind === "depends-on" || entry.lineKind === "blocks")
      ) {
        setEditorCursorSafely(cm, entry.parentLine, 0);
        const requestedRow = options.initialTaskCardRow || null;
        if (requestedRow === "links-to" || requestedRow === "linked-from") {
          return this.openBulletPropertyPicker(cm, {
            ...options,
            ...(requestedRow === "links-to"
              ? { reopenLinksStage: true }
              : { reopenLinkedFromStage: true }),
          });
        }
        if (requestedRow === "blocks" || (entry.lineKind === "blocks" && !requestedRow)) {
          return this.openBulletPropertyPicker(cm, {
            ...options,
            reopenBlocksStage: true,
          });
        }
        if (requestedRow === "depends-on" || (entry.lineKind === "depends-on" && !requestedRow)) {
          return this.openBulletPropertyPicker(cm, {
            ...options,
            initialProperty: "dependsOn",
          });
        }
        return this.openBulletPropertyPicker(cm, { ...options });
      }
    }
    try { const reqCard = typeof this.openReqOwnerTaskCard === "function" ? this.openReqOwnerTaskCard(cm, content, cursor, options) : null; if (reqCard !== null && reqCard !== undefined) return reqCard; } catch (_) {}
    if (!options.taskSession && editorSelectionSpansTasks(cm, content)) {
      new Notice("Selection spans several tasks; put the cursor on one task");
      return false;
    }
    // On a dedicated Task Link bullet, the picker targets the linked task in
    // its own note. On a #task line the existing behavior is unchanged.
    if (
      !options.taskSession &&
      !isObsidianTaskAtLine(content, cursor.line) &&
      parseLinkPickerTaskLink(lineText)
    ) {
      if (
        options.initialTaskCardRow === "links-to" ||
        options.initialTaskCardRow === "linked-from"
      ) {
        void this.openTaskLinkRelationStage(cm, options).catch(() => false);
      } else {
        void this.openLinkPicker(cm, options).catch(() => false);
      }
      return true;
    }
    try { const fallback = typeof this.albumSchemaFallbackForCursor === "function" ? this.albumSchemaFallbackForCursor(cm, content, cursor, lineText, options) : null; if (fallback && fallback.handled) return true; } catch (_) {}
    let taskSession = options.taskSession || null;
    if (options.countExplicit && !taskSession) {
      taskSession = discoverCountedObsidianTaskTargets(
        content,
        cursor.line,
        options.additionalTaskCount,
      );
    }
    if (taskSession && taskSession.explicit) {
      if (!taskSession.valid) {
        new Notice(taskSession.error);
        return false;
      }
    } else if (!isBulletLine(lineText)) {
      // Prose with several links is refused with a short reason; a single
      // dedicated Task Link routed to the link picker above.
      if ((lineText.match(/\[\[/g) || []).length >= 2) {
        new Notice("Several links here — put the cursor on one Task Link");
        return false;
      }
      new Notice("Cursor is not on a bullet");
      return false;
    }

    const config = options.config || loadBulletPropertyConfig();
    if (!config) {
      return false;
    }
    if (taskSession && taskSession.explicit) {
      const aggregate = createCountedBulletPropertyItems(
        config,
        content,
        taskSession,
      );
      if (!aggregate.valid) {
        new Notice(aggregate.error);
        return false;
      }
    }

    const basePropertyContext = getProjectNotePropertyContext(
      content,
      cursor.line,
    );
    if (!basePropertyContext.valid) {
      new Notice(basePropertyContext.error);
      return false;
    }
    const propertyContext = {
      ...basePropertyContext,
      isObsidianTask: isObsidianTaskAtLine(content, cursor.line),
    };

    const activeView = this.getActiveMarkdownView();
    if (!activeView || activeView.editor !== cm || !activeView.file) {
      new Notice("No active markdown note");
      return false;
    }
    const filePath = activeView.file.path;
    if (options.reopenBlocksStage) {
      let vaultFiles = [];
      try {
        vaultFiles = this.readDependencyVaultFileList() || [];
      } catch (_error) {
        vaultFiles = [];
      }
      const refusal = taskCardBlocksEntryRefusal({
        content,
        lineText,
        cursorLine: cursor.line,
        filePath,
        taskSession,
        baseDate: options.baseDate,
        vaultFiles,
      });
      if (refusal) {
        new Notice(refusal);
        return false;
      }
    }
    if (options.reopenLinksStage) {
      let vaultFiles = [];
      try {
        vaultFiles = this.readDependencyVaultFileList() || [];
      } catch (_error) {
        vaultFiles = [];
      }
      const refusal = taskCardLinksToEntryRefusal({
        content,
        lineText,
        cursorLine: cursor.line,
        filePath,
        taskSession,
        baseDate: options.baseDate,
        vaultFiles,
      });
      if (refusal) {
        new Notice(refusal);
        return false;
      }
    }
    if (options.reopenLinkedFromStage) {
      let vaultFiles = [];
      try {
        vaultFiles = this.readDependencyVaultFileList() || [];
      } catch (_error) {
        vaultFiles = [];
      }
      const refusal = taskCardLinkedFromAvailabilityReason(
        taskSession || taskCardSessionContext({
          content,
          lineText,
          cursorLine: cursor.line,
          filePath,
        }),
        { content, lineText, cursorLine: cursor.line, filePath, baseDate: options.baseDate, vaultFiles },
      );
      if (refusal) {
        new Notice(refusal);
        return false;
      }
    }
    // Inbox routing (task-card-gate): arm once per card. Armed when the
    // file is an inbox note and the cursor task (counted: the first
    // target) is an open #task. Never armed for link sessions, non-task
    // bullets, or closed tasks. Pickers constructed elsewhere (the
    // decision card's Less often stage) never receive it.
    let inboxRoute = options.inboxRoute || null;
    if (!inboxRoute) {
      try {
        inboxRoute = this.computeInboxRouteContext({
          filePath,
          content,
          cursor,
          taskSession,
        });
      } catch (error) {
        inboxRoute = null;
      }
    }

    // Review-walk auto-advance (nav-gestures): capture on the plain
    // task-line path only — not the Depends-On redirect's outer call or a
    // direct stage (`initialProperty`), not Task Link bullets (routed to the
    // link picker above), and not when a picker was already open. While the
    // gesture lock is held the key is swallowed with no write.
    let reviewOrigin = null;
    if (
      !options.initialProperty &&
      !hadActivePicker &&
      typeof this.captureReviewGesture === "function"
    ) {
      try {
        const captured = this.captureReviewGesture(cm);
        if (captured && captured.busy === true) {
          return this.noticeReviewWalkBusy(options);
        }
        reviewOrigin = captured || null;
      } catch (error) {
        reviewOrigin = null;
      }
    }
    const picker = new BulletPropertyPickerModal(
      this.app,
      this,
      cm,
      cursor,
      lineText,
      config,
      {
        filePath,
        propertyContext,
        taskSession,
        initialProperty: options.initialProperty || null,
        initialTaskCardRow: options.initialTaskCardRow || null,
        initialTaskCardIntent: options.initialTaskCardIntent || null,
        directStage:
          options.directStage === true ||
          options.reopenBlocksStage === true ||
          options.reopenLinksStage === true ||
          options.reopenLinkedFromStage === true,
        random: options.random, baseDate: options.baseDate,
        now: options.now, workLogNow: options.workLogNow,
        reviewOrigin,
        reviewLineIndex: cursor.line,
        reviewBeforeLine: lineText,
        inboxRoute,
      },
    );
    this.activeBulletPropertyPicker = picker;
    try {
      picker.open();
    } catch (error) {
      if (this.activeBulletPropertyPicker === picker) {
        this.activeBulletPropertyPicker = null;
      }
      throw error;
    }
    // `initialProperty: "dependsOn"` skips the property step: the Depends
    // on value stage opens straight away (`docs/task-dependencies.md` §6.1).
    // `initialProperty` always wins over `initialTaskCardRow` (Ctrl+Shift+B),
    // so a Depends-On-line redirect stays a direct stage.
    if (options.reopenBlocksStage && typeof picker.showBlocksStage === "function") {
      picker.showBlocksStage();
    } else if (
      options.reopenLinksStage &&
      typeof picker.showRelationStage === "function"
    ) {
      picker.showRelationStage();
    } else if (
      options.reopenLinkedFromStage &&
      typeof picker.showLinkedFromStage === "function"
    ) {
      picker.showLinkedFromStage();
    } else if (options.initialProperty) {
      const wanted = (picker.propertyItems || []).find(
        (item) =>
          item &&
          item.kind === "property" &&
          item.property &&
          item.property.name === options.initialProperty,
      );
      if (!wanted) {
        // A direct stage has no card or list to fall back on.
        picker.close();
        new Notice(`${options.initialProperty} is not configured`);
        return false;
      }
      picker.showValueStage(wanted);
    } else {
      picker.dispatchInitialTaskCardIntent();
      picker.dispatchInitialTaskCardRow();
    }
    return true;
  }

  getCountedTaskWriteContext(cm, filePath, session) {
    const activeView = this.getActiveMarkdownView();
    if (
      !activeView ||
      activeView.editor !== cm ||
      !activeView.file ||
      activeView.file.path !== filePath
    ) {
      return Object.freeze({
        valid: false,
        error: "Active note changed; no tasks were updated",
      });
    }
    if (!cm || typeof cm.getValue !== "function") {
      return Object.freeze({
        valid: false,
        error: "No active markdown editor",
      });
    }
    const content = String(cm.getValue() || "");
    const validation = validateCountedTaskSession(content, session);
    if (!validation.valid) {
      return Object.freeze({
        valid: false,
        error: `${validation.error}; no tasks were updated`,
      });
    }
    return Object.freeze({ valid: true, error: null, content });
  }

  getInlinePropertyWriteContext(cm, cursor, options = {}) {
    if (
      !cm ||
      typeof cm.getValue !== "function" ||
      !cursor ||
      !Number.isInteger(cursor.line)
    ) {
      return Object.freeze({
        valid: false,
        error: "No active markdown editor",
      });
    }
    const filePath = normalizeVaultRelativePath(options.filePath);
    if (filePath) {
      const activeView = this.getActiveMarkdownView();
      if (
        !activeView ||
        activeView.editor !== cm ||
        !activeView.file ||
        normalizeVaultRelativePath(activeView.file.path) !== filePath
      ) {
        return Object.freeze({
          valid: false,
          error: "Active note changed; bullet property was not updated",
        });
      }
    }
    const content = String(cm.getValue() || "");
    const line = getEditorLine(cm, cursor.line);
    if (line === null) {
      return Object.freeze({
        valid: false,
        error: "No active markdown editor",
      });
    }
    if (
      options.expectedLine !== undefined &&
      options.expectedLine !== null &&
      line !== options.expectedLine
    ) {
      return Object.freeze({
        valid: false,
        error: "Current task changed; bullet property was not updated",
      });
    }
    return Object.freeze({
      valid: true,
      error: null,
      filePath,
      content,
      line,
    });
  }

  getCountedTaskNoticeSuffix(session, unchangedTaskCount = 0) {
    return getCountedTaskNoticeSuffix(session, unchangedTaskCount);
  }

  async setCountedBulletPropertyValue(
    cm,
    cursor,
    filePath,
    session,
    name,
    value,
    options = {},
  ) {
    const writeContext = this.getCountedTaskWriteContext(
      cm,
      filePath,
      session,
    );
    if (!writeContext.valid) {
      new Notice(writeContext.error);
      return false;
    }
    const commitNow = options.now instanceof Date ? options.now : new Date();
    const schedulingWorkLogInput = options.schedulingWorkLog || options.workLog;
    const today = commitNow;
    let recoveryByLine = null;
    if (
      normalizeBulletPropertyName(name) === "scheduled" &&
      isDueInlineScheduledValue(value, today)
    ) {
      const includesProjectSchedule = session.targets.some((target) =>
        isProjectLifecycleTaskAtLine(writeContext.content, target.line),
      );
      const recoveryLines = includesProjectSchedule
        ? getProjectScheduleRecoveryTargetLines(writeContext.content)
        : session.targets.map((target) => target.line);
      recoveryByLine = await buildTargetScheduledRecoveryByLine(
        this.app,
        filePath,
        writeContext.content,
        recoveryLines,
        today,
        includesProjectSchedule ? { projectScheduled: value } : {},
      );
      const guarded = this.getCountedTaskWriteContext(
        cm,
        filePath,
        session,
      );
      if (!guarded.valid || guarded.content !== writeContext.content) {
        new Notice(
          guarded.valid
            ? "Active note changed; no tasks were updated"
            : guarded.error,
        );
        return false;
      }
    }
    const plan = planCountedBulletPropertyBatch(
      writeContext.content,
      session,
      name,
      value,
      {
        operation: "set",
        today,
        now: commitNow,
        stampText: options.stampText ||
          (options.scheduleLog && options.scheduleLog.stamp) ||
          (schedulingWorkLogInput && schedulingWorkLogInput.stampText) ||
          formatTaskLogStamp(commitNow),
        recoveryByLine,
        scheduleLog: options.scheduleLog,
        schedulingWorkLog: options.schedulingWorkLog || options.workLog,
        stampLine: this.getFreshnessStampLine(),
        freshDateText: this.getFreshnessDateText(),
        markUnblockedLine: navFreshnessMarkUnblockedLine(
          this.getFreshnessApi(),
        ),
        ...navNoteScopeFlags(filePath),
      },
    );
    if (!plan.valid) {
      new Notice(
        plan.stale ? `${plan.error}; no tasks were updated` : plan.error,
      );
      return false;
    }

    let finalContent = plan.content;
    let finalCursorLine = plan.cursorLine;
    let pomodoroSnapshot = null;
    let dailyCleanupPlan = null;
    if (plan.futureScheduledTaskLines.length > 0) {
      pomodoroSnapshot = await this.readDeferredPomodoroSnapshot(this.app, {
        sourcePath: filePath,
        sourceContent: writeContext.content,
        today,
      });
      const guarded = this.getCountedTaskWriteContext(cm, filePath, session);
      if (!guarded.valid || guarded.content !== writeContext.content) {
        new Notice(
          guarded.valid
            ? "Active note changed; no tasks were updated"
            : guarded.error,
        );
        return false;
      }
      if (pomodoroSnapshot) {
        const targets = deferredPomodoroTargetsFromLines(
          filePath,
          splitMarkdownContent(writeContext.content).lines,
          plan.futureScheduledTaskLines,
        );
        if (targets.length > 0) {
          if (pomodoroSnapshot.sameFile) {
            dailyCleanupPlan = planDeferredPomodoroLinkCleanup(
              finalContent,
              targets,
              {
                dailyPath: pomodoroSnapshot.dailyPath,
                noteIndex: pomodoroSnapshot.noteIndex,
              },
            );
          } else {
            dailyCleanupPlan = planDeferredPomodoroLinkCleanup(
              pomodoroSnapshot.content,
              targets,
              {
                dailyPath: pomodoroSnapshot.dailyPath,
                noteIndex: pomodoroSnapshot.noteIndex,
              },
            );
          }
          dailyCleanupPlan = await agreeNavigationPomodoroCleanup(this.app, pomodoroSnapshot.dailyPath, dailyCleanupPlan);
          if (pomodoroSnapshot.sameFile && dailyCleanupPlan.changed) {
            const linesRemovedBeforeCursor = deferredCleanupRemovedLinesBefore(
              dailyCleanupPlan,
              plan.cursorLine,
            );
            finalContent = dailyCleanupPlan.content;
            finalCursorLine = plan.cursorLine - linesRemovedBeforeCursor;
          }
        }
      }
    }

    const finalLine = splitMarkdownContent(finalContent).lines[finalCursorLine] || "";
    const finalCursor = { line: finalCursorLine, ch: Math.min(Math.max(cursor.ch, 0), finalLine.length) };
    try {
      if (
        finalContent !== writeContext.content &&
        !applyNavGesturePostimage(this, cm, filePath, writeContext.content, finalContent, finalCursor, { ...options, today })
      ) {
        throw new Error("Editor cannot apply a counted property transaction");
      }
    } catch (error) {
      new Notice("Could not update counted task properties; no tasks were updated");
      return false;
    }

    let removedPomodoroLinkCount = 0;
    let pomodoroPruneFailed = false;
    if (dailyCleanupPlan && dailyCleanupPlan.changed && pomodoroSnapshot) {
      if (pomodoroSnapshot.sameFile) {
        removedPomodoroLinkCount = dailyCleanupPlan.removedLinkCount;
      } else {
        const written = await this.writeDeferredPomodoroCleanup(
          pomodoroSnapshot,
          dailyCleanupPlan,
        );
        if (written) {
          removedPomodoroLinkCount = dailyCleanupPlan.removedLinkCount;
        } else {
          pomodoroPruneFailed = true;
        }
      }
    }

    const propagationSuffix =
      plan.propagatedScheduleTaskCount > 0
        ? `; scheduled ${formatCountLabel(
            plan.propagatedScheduleTaskCount,
            "task",
          )}`
        : "";
    const hideSuffix =
      plan.removedHideTaskCount > 0
        ? `; removed #hide from ${formatCountLabel(
            plan.removedHideTaskCount,
            "task",
          )}`
        : "";
    const ambiguitySuffix =
      plan.ambiguousProjectTaskCount > 0
        ? `; ${formatCountLabel(
            plan.ambiguousProjectTaskCount,
            "task",
          )} with multiple scheduled fields unchanged`
        : "";
    const blockedSuffix =
      plan.blockedTaskCount > 0
        ? `; marked ${formatCountLabel(
            plan.blockedTaskCount,
            "task",
          )} Blocked`
        : "";
    const recoverySuffix = scheduledRecoveryNoticeSuffix({
      ready: plan.recoveredReadyTaskCount,
      next: plan.recoveredNextTaskCount,
      inProgress: plan.recoveredInProgressTaskCount,
      stillBlocked: plan.stillBlockedTaskCount,
      deferred: plan.deferredRecoveryTaskCount,
    });
    const scheduleLogSuffix =
      plan.scheduleLoggedTaskCount > 0
        ? `; ${
            plan.scheduleLogFallbackTaskCount === plan.scheduleLoggedTaskCount
              ? "logged without a reason on"
              : "logged reason on"
          } ${formatCountLabel(plan.scheduleLoggedTaskCount, "task")}`
        : "";
    const workLogSuffix =
      plan.schedulingWorkLogWrittenCount > 0
        ? `; ${formatCountLabel(plan.schedulingWorkLogWrittenCount, "Work Log")}`
        : "";
    const pomodoroPruneSuffix =
      removedPomodoroLinkCount > 0
        ? `; removed ${formatCountLabel(removedPomodoroLinkCount, "Pomodoro link")}`
        : pomodoroPruneFailed
          ? "; Pomodoro links not removed"
          : "";
    // §13.19: under schedule_cascade a counted `scheduled` write on a `^prj`
    // cascades like the single writer; other properties gate out inside the
    // pass (no blocked change, no reads beyond the file list).
    let countedPropertySubtreeSuffix = "";
    if (
      finalContent !== writeContext.content &&
      typeof this.applySubtreePassesForRoots === "function"
    ) {
      try {
        const countedPropertySubtree = await this.applySubtreePassesForRoots(
          [
            {
              path: normalizeVaultRelativePath(filePath),
              beforeText: writeContext.content,
              afterText: String(cm.getValue ? cm.getValue() : finalContent) ||
                finalContent,
            },
          ],
          { today },
        );
        if (countedPropertySubtree) {
          if (countedPropertySubtree.pomodoroTargets.length > 0) {
            await this.runSubtreePomodoroCleanup(
              countedPropertySubtree.pomodoroTargets,
              normalizeVaultRelativePath(filePath),
              String(cm.getValue ? cm.getValue() : finalContent) || finalContent,
              today,
            );
          }
          const suffix = subtreePassNoticeSuffix(countedPropertySubtree);
          if (suffix) {
            countedPropertySubtreeSuffix = ` ${suffix}`;
          }
        }
      } catch (_error) {
        // The cascade never fails the gesture.
      }
    }
    new Notice(
      `${name} → ${normalizeBulletPropertyValue(value)} on ${formatCountLabel(
        plan.changedTaskCount,
        "task",
      )}${this.getCountedTaskNoticeSuffix(
        session,
        plan.unchangedTaskCount,
      )}${propagationSuffix}${hideSuffix}${blockedSuffix}${ambiguitySuffix}${recoverySuffix}${scheduleLogSuffix}${workLogSuffix}${pomodoroPruneSuffix}${countedPropertySubtreeSuffix}`,
    );
    return true;
  }
}
