class TaskStatusCyclerCommandsMixin {
  handleCycleCommand(checking, editor, view, direction) {
    if (!(view instanceof MarkdownView)) {
      return false;
    }

    // Bank rows never cycle: status, stub, and amount-like lines in a
    // bank month note stay byte-identical here. The open/done toggle owns
    // the only bank-row write (space/x flip, no metadata).
    const cycleBankPath = (view.file && view.file.path) ||
      (this.app.workspace && typeof this.app.workspace.getActiveFile === "function"
        ? (this.app.workspace.getActiveFile() || {}).path
        : "");
    if (this.cyclerBankInfoAtCursor(editor, cycleBankPath || "")) {
      if (!checking) {
        this.flushPendingTaskSettleBeforeCommand(editor);
        new Notice(CYCLER_BANK_ROW_NOTICE);
      }
      return true;
    }
    const cycleReqInfo = this.cyclerReqInfoAtCursor(editor);
    if (cycleReqInfo) {
      if (direction < 0) {
        this.flushPendingTaskSettleBeforeCommand(editor, checking);
        return this.cyclerReqHandleDrop(checking, editor, view, cycleReqInfo);
      }
      this.flushPendingTaskSettleBeforeCommand(editor, checking);
      return this.cyclerReqHandleRestore(checking, editor, view, cycleReqInfo);
    }

    const taskStatus = this.getActiveTaskStatus(editor);
    if (taskStatus) {
      const activePath = view.file && view.file.path
        ? view.file.path
        : this.app.workspace &&
            typeof this.app.workspace.getActiveFile === "function"
          ? (this.app.workspace.getActiveFile() || {}).path
          : "";
      if (
        taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL &&
        isProjectBlockedResidentTaskInDocument(
          editor.getValue(),
          activePath,
          taskStatus.line,
        )
      ) {
        if (!checking) {
          this.flushPendingTaskSettleBeforeCommand(editor);
          new Notice(
            projectBlockedResidentNotice(
              editor.getValue(),
              activePath,
              taskStatus.line,
            ) || `Project blocked · resolve the ^prj reason in ${activePath}`,
          );
        }
        return true;
      }
      const nextSymbol = this.getAdjacentSymbol(taskStatus.symbol, direction);
      if (!nextSymbol) {
        this.flushPendingTaskSettleBeforeCommand(editor, checking);
        return false;
      }

      if (checking) {
        return true;
      }

      if (this.maybeDeferCyclerMailCloseLocalCycle(editor, view, taskStatus, nextSymbol, direction)) {
        return true;
      }
      this.writeCycledLocalTask(editor, view, taskStatus, nextSymbol);
      return true;
    }

    const activeFile =
      view.file ||
      (this.app.workspace &&
      typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null);
    const activePath = activeFile && activeFile.path;
    // Pomodoro Task Link lines delegate Alt+[/Alt+] to nav's lane toggle
    // (both keys do the same two-state toggle; `direction` is ignored and the
    // bullet is never reformatted). This runs before the Depends-On,
    // transcluded, and formatting branches so embedded Pomodoro links route
    // here too.
    if (this.isTaskLinkLaneLine(editor, activePath)) {
      if (checking) {
        return true;
      }

      this.flushPendingTaskSettleBeforeCommand(editor);

      let lane = null;
      try {
        lane = this.getTaskLinkLaneApi();
      } catch (error) {
        lane = null;
      }
      if (lane) {
        let result = null;
        try {
          result = lane.toggle({ editor, view });
        } catch (error) {
          result = null;
        }
        if (result && typeof result.catch === "function") {
          result.catch(() => undefined);
        }
      }
      return true;
    }
    // Depends-On lines cycle the prerequisite under the cursor (the plain-link
    // analogue of the transcluded path below) and never reformat the bullet.
    if (this.isActiveTaskDependencyLine(editor)) {
      if (checking) {
        return true;
      }

      const dependencyCandidate =
        this.getActiveTaskDependencyLinkTarget(editor, activePath);
      if (!dependencyCandidate) {
        new Notice("⛓ Put the cursor on a dependency link to cycle it");
        return true;
      }

      const context = {
        editor,
        activePath,
        originPath: activePath,
      };
      void this.cycleResolvedTranscludedTaskLink(
        dependencyCandidate,
        context,
        direction,
      ).catch(() => false);
      return true;
    }
    const candidate = this.getActiveLineTranscludedTaskTarget(editor, activePath);
    if (candidate) {
      if (checking) {
        return true;
      }

      const context = {
        editor,
        activePath,
        originPath: activePath,
      };
      void this.cycleResolvedTranscludedTaskLink(
        candidate,
        context,
        direction,
      ).catch(() => false);
      return true;
    }

    // Fall back to whole-bullet formatting on non-checkbox list items.
    const bulletToggle = this.getActivePlainBulletFormatToggle(editor, direction);
    if (!bulletToggle) {
      return false;
    }

    if (checking) {
      return true;
    }

    this.flushPendingTaskSettleBeforeCommand(editor);

    return this.toggleActivePlainBulletFormat(editor, bulletToggle);
  }

  handleOpenChildBulletLineCommand(checking, editor, view) {
    if (!(view instanceof MarkdownView)) {
      return false;
    }

    const cm = this.resolveNormalModeVimCm(editor, view);
    if (!cm) {
      return false;
    }

    if (checking) {
      return true;
    }

    this.handleVimOpenChildBulletLineAbove(cm);
    return true;
  }

  handlePomodoroBulletToggleCommand(checking, editor, view) {
    if (!(view instanceof MarkdownView)) {
      return false;
    }

    const activeFile =
      view.file ||
      (this.app.workspace &&
      typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null);
    if (!isDailyNotePath(activeFile && activeFile.path)) {
      return false;
    }

    const toggle = this.getActivePomodoroBulletToggle(editor);
    if (!toggle) {
      return false;
    }

    if (checking) {
      return true;
    }

    return this.applyPomodoroBulletToggle(editor, toggle);
  }

  registerChildBulletInputListeners() {
    // Tracks events already dispatched so the window + document capture
    // listeners cannot double-insert when both fire for the same keydown.
    this.handledChildBulletEvents = new WeakSet();

    const keydownHandler = (event) =>
      this.handleChildBulletPhysicalKeydown(event);

    const targets = [];
    if (typeof window !== "undefined") {
      targets.push(window);
    }
    if (typeof document !== "undefined" && document !== window) {
      targets.push(document);
    }

    for (const target of targets) {
      if (!target || typeof target.addEventListener !== "function") {
        continue;
      }
      target.addEventListener("keydown", keydownHandler, true);
      this.register(() => {
        target.removeEventListener("keydown", keydownHandler, true);
      });
    }
  }

  handleChildBulletPhysicalKeydown(event) {
    const direction = this.getChildBulletKeydownDirection(event);
    if (!direction) {
      return false;
    }
    return this.dispatchChildBulletEvent(event, direction);
  }

  dispatchChildBulletEvent(event, direction) {
    if (this.handledChildBulletEvents && this.handledChildBulletEvents.has(event)) {
      return false;
    }

    const view = this.getFocusedMarkdownEditorView(event);
    if (!view) {
      return false;
    }

    const cm = this.resolveNormalModeVimCm(view.editor, view);
    if (!cm) {
      return false;
    }

    if (this.handledChildBulletEvents) {
      this.handledChildBulletEvents.add(event);
    }

    this.flushPendingTaskSettleBeforeCommand(view.editor);

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }

    if (direction === "above") {
      this.handleVimOpenChildBulletLineAbove(cm);
    } else {
      this.applyOpenNoteKey(cm, view.editor);
    }
    return true;
  }

  getChildBulletKeydownDirection(event) {
    // Narrow capture-phase fallback matching the official hotkey binding:
    // exactly Ctrl+Shift+o. Alt/Option and Meta combinations are never ours.
    if (
      !event ||
      !event.ctrlKey ||
      !event.shiftKey ||
      event.altKey ||
      event.metaKey
    ) {
      return null;
    }

    const isChildBulletKey =
      event.code === "KeyO" || ["o", "O"].includes(event.key);
    if (!isChildBulletKey) {
      return null;
    }

    // Ctrl+Shift+o opens a child bullet below; there is no shifted "above"
    // variant.
    return "below";
  }

  registerPomodoroBulletToggleInputListeners() {
    // Tracks events already dispatched so the window + document capture
    // listeners cannot double-toggle when both fire for the same keydown.
    this.handledPomodoroBulletToggleEvents = new WeakSet();

    const keydownHandler = (event) =>
      this.handlePomodoroBulletTogglePhysicalKeydown(event);

    const targets = [];
    if (typeof window !== "undefined") {
      targets.push(window);
    }
    if (typeof document !== "undefined" && document !== window) {
      targets.push(document);
    }

    for (const target of targets) {
      if (!target || typeof target.addEventListener !== "function") {
        continue;
      }
      target.addEventListener("keydown", keydownHandler, true);
      this.register(() => {
        target.removeEventListener("keydown", keydownHandler, true);
      });
    }
  }

  handlePomodoroBulletTogglePhysicalKeydown(event) {
    if (!getPomodoroBulletToggleKeydown(event)) {
      return false;
    }
    return this.dispatchPomodoroBulletToggleEvent(event);
  }

  dispatchPomodoroBulletToggleEvent(event) {
    if (
      this.handledPomodoroBulletToggleEvents &&
      this.handledPomodoroBulletToggleEvents.has(event)
    ) {
      return false;
    }

    const view = this.getFocusedMarkdownEditorView(event);
    if (!view || !this.resolveNormalModeVimCm(view.editor, view)) {
      return false;
    }

    const activeFile =
      view.file ||
      (this.app.workspace &&
      typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null);
    if (!isDailyNotePath(activeFile && activeFile.path)) {
      return false;
    }

    const toggle = this.getActivePomodoroBulletToggle(view.editor);
    if (!toggle) {
      return false;
    }

    if (this.handledPomodoroBulletToggleEvents) {
      this.handledPomodoroBulletToggleEvents.add(event);
    }

    this.flushPendingTaskSettleBeforeCommand(view.editor);

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }

    return this.applyPomodoroBulletToggle(view.editor, toggle);
  }

  registerCountedTaskCycleInputListeners() {
    // Tracks events already dispatched so the window + document capture
    // listeners cannot double-cycle when both fire for the same keydown.
    this.handledCountedTaskCycleEvents = new WeakSet();

    const keydownHandler = (event) =>
      this.handleCountedTaskCyclePhysicalKeydown(event);

    const targets = [];
    if (typeof window !== "undefined") {
      targets.push(window);
    }
    if (typeof document !== "undefined" && document !== window) {
      targets.push(document);
    }

    for (const target of targets) {
      if (!target || typeof target.addEventListener !== "function") {
        continue;
      }
      target.addEventListener("keydown", keydownHandler, true);
      this.register(() => {
        target.removeEventListener("keydown", keydownHandler, true);
      });
    }
  }

  handleCountedTaskCyclePhysicalKeydown(event) {
    const direction = this.getCountedTaskCycleKeydownDirection(event);
    if (!direction) {
      return false;
    }

    return this.dispatchCountedTaskCycleEvent(event, direction);
  }

  dispatchCountedTaskCycleEvent(event, direction) {
    if (
      this.handledCountedTaskCycleEvents &&
      this.handledCountedTaskCycleEvents.has(event)
    ) {
      return false;
    }

    const view = this.getFocusedMarkdownEditorView(event);
    if (!view) {
      return false;
    }

    const cm = this.resolveNormalModeVimCm(view.editor, view);
    if (!cm) {
      return false;
    }

    const pendingRepeat = getPendingVimRepeat(cm);
    if (!pendingRepeat.explicit) {
      return false;
    }

    const activeFile =
      view.file ||
      (this.app.workspace &&
      typeof this.app.workspace.getActiveFile === "function"
        ? this.app.workspace.getActiveFile()
        : null);
    const activePath = activeFile && activeFile.path;
    const taskStatus = this.getActiveTaskStatus(view.editor);
    // A counted Alt+[/Alt+] starting on a Pomodoro Task Link line delegates
    // the whole gesture to nav's lane toggle instead of range-cycling.
    if (!taskStatus && this.isTaskLinkLaneLine(view.editor, activePath)) {
      if (this.handledCountedTaskCycleEvents) {
        this.handledCountedTaskCycleEvents.add(event);
      }

      this.flushPendingTaskSettleBeforeCommand(view.editor);

      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") {
        event.stopImmediatePropagation();
      }

      resetPendingVimInputState(cm, "counted-task-link-lane");
      let lane = null;
      try {
        lane = this.getTaskLinkLaneApi();
      } catch (error) {
        lane = null;
      }
      if (lane) {
        let result = null;
        try {
          result = lane.toggle({
            editor: view.editor,
            view,
            countExplicit: true,
            additionalTaskCount: pendingRepeat.repeat,
          });
        } catch (error) {
          result = null;
        }
        if (result && typeof result.catch === "function") {
          result.catch(() => undefined);
        }
      }
      return true;
    }
    if (taskStatus) {
      if (!isCyclableTaskStatus(taskStatus)) {
        return false;
      }
    } else if (
      !this.isActiveTaskDependencyLine(view.editor) &&
      !this.getActiveLineTranscludedTaskTarget(view.editor, activePath)
    ) {
      return false;
    }

    if (this.handledCountedTaskCycleEvents) {
      this.handledCountedTaskCycleEvents.add(event);
    }

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }

    resetPendingVimInputState(cm, "counted-cycle-task-status");
    void this.cycleTaskStatusRange(
      view.editor,
      activeFile,
      direction,
      pendingRepeat.repeat,
    ).catch(() => false);
    return true;
  }

  async cycleTaskStatusRange(editor, activeFile, direction, repeat, asked = null) {
    if (!editor || typeof editor.getCursor !== "function") {
      return false;
    }

    // A counted range is a new command boundary. Settle any older cycle
    // before taking its fixed line-index snapshot; the range itself settles
    // only once after every line has been processed.
    this.flushPendingTaskSettleBeforeCommand(editor);

    const cursor = editor.getCursor();
    if (!cursor || typeof cursor.line !== "number") {
      return false;
    }

    const lines = this.getEditorLineTexts(editor);
    const startLine = Math.max(0, Math.floor(Number(cursor.line) || 0));
    const lineCount = this.getEditorLineCount(editor);
    if (lineCount <= 0 || startLine >= lineCount) {
      return false;
    }

    const lastLine = Math.max(0, lineCount - 1);
    const endLine = Math.min(
      startLine + Math.max(0, Math.floor(Number(repeat) || 0)),
      lastLine,
    );
    const activePath = activeFile && activeFile.path;
    try {
      const rangeText = Array.isArray(lines) ? lines.join("\n") : String(editor.getValue() || "");
      for (let line = startLine; line <= endLine; line += 1) {
        if (cyclerReqInfoForText(rangeText, line)) {
          new Notice(CYCLER_REQ_LANE_COPY);
          return false;
        }
      }
    } catch (error) {}
    const rangeReqCloseOwners = activePath
      ? this.captureReqCloseOwnersFromRange(
        Array.isArray(lines) ? lines.join("\n") : String(editor.getValue() || ""),
        activePath,
        startLine,
        endLine,
      )
      : [];
    const context = activePath
      ? {
          editor,
          activePath,
          originPath: activePath, ...asked,
          reqCloseOwners: [],
          reqCloseRangeOwners: rangeReqCloseOwners,
        }
      : null;
    const seenResolvedTargets = new Set();
    let changed = false;
    const cycleSettleIdentities = [];
    let projectBlockedSkipped = false;
    let projectBlockedNotice = null;
    let startDepLineUntargeted = false;
    // `cycler_polish`: identities cycled into Done/Cancelled, finalized as
    // one batch after the loop (Done links, Cancelled recovers only).
    const cycleClosed = [];
    let rangePrjLifecycleChanged = false;
    let rangePrjCancelled = false;

    // Pomodoro Task Link lines never range-cycle: a counted range starting on
    // one delegates wholesale in the dispatch above, and ranges starting
    // elsewhere skip them. The snapshot content is enough because `matches`
    // only reads the queried line's position.
    let laneForRangeSkip = null;
    let rangeSkipContent = null;
    try {
      laneForRangeSkip = this.getTaskLinkLaneApi();
      if (laneForRangeSkip && typeof editor.getValue === "function") {
        rangeSkipContent = String(editor.getValue() || "");
      }
    } catch (error) {
      laneForRangeSkip = null;
      rangeSkipContent = null;
    }
    const isLaneSkippedRangeLine = (snapshotLine) => {
      if (!laneForRangeSkip || rangeSkipContent === null) {
        return false;
      }
      try {
        return laneForRangeSkip.matches({
          content: rangeSkipContent,
          line: snapshotLine,
          path: activePath,
        }) === true;
      } catch (error) {
        return false;
      }
    };

    // Predict, from the pre-write snapshot, every line where cycling out of
    // Blocked will insert a Schedule Log entry. Recorded in snapshot
    // coordinates so editor writes for later lines in the range can be
    // mapped through the resulting offset before any of those insertions
    // actually happen: a task's own entry lands inside its child block, which
    // can sit below an unvisited nested task. A negative one is a removed line.
    const todayDateString = this.getScheduleLogDateString();
    const rangeStampText = this.getTaskLogStamp();
    const insertionPositions = [];
    for (let line = startLine; line <= endLine; line += 1) {
      const snapshotTaskStatus = getTaskStatusForLine(String(lines[line] || ""), line);
      if (snapshotTaskStatus && snapshotTaskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL) {
        const plan = planBlockedStatusRetirement(lines, line, todayDateString, rangeStampText);
        if (plan && plan.insertion) {
          insertionPositions.push(plan.insertion.line);
        }
      }
    }

    const editorLineFor = (snapshotLine) => snapshotLine +
      insertionPositions.reduce((shift, at) => shift + (Math.abs(at) <= snapshotLine ? Math.sign(at) : 0), 0);

    const confirmed = await this.confirmCycleRange(
      editor, activePath, lines, startLine, endLine, direction, context, editorLineFor, cursor, isLaneSkippedRangeLine,
    );
    if (confirmed !== true) return confirmed && this.cycleTaskStatusRange(editor, activeFile, direction, ...confirmed);

    for (let line = startLine; line <= endLine; line += 1) {
      if (isLaneSkippedRangeLine(line)) {
        continue;
      }
      const lineText = String(lines[line] || "");
      // Bank rows never range-cycle: skip silently, one line at a time,
      // without touching bytes or emitting per-line notices.
      if (cyclerBankLineKind(activePath, lineText) !== null) {
        continue;
      }
      const taskStatus = getTaskStatusForLine(lineText, line);
      if (taskStatus) {
        if (!isCyclableTaskStatus(taskStatus)) {
          continue;
        }

        if (
          taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL &&
          isProjectBlockedResidentTaskInDocument(
            lines.join("\n"),
            activePath,
            line,
          )
        ) {
          projectBlockedSkipped = true;
          projectBlockedNotice = projectBlockedNotice ||
            projectBlockedResidentNotice(
              lines.join("\n"),
              activePath,
              line,
            );
          continue;
        }

        const nextSymbol = this.getAdjacentSymbol(taskStatus.symbol, direction);
        const mappedTaskStatus = line === startLine ? taskStatus : { ...taskStatus, line: editorLineFor(line) };
        if (!nextSymbol || !this.editorReopenHolds(context, editor, mappedTaskStatus, nextSymbol)) {
          continue;
        }

        let wrote;
        const recurringCycle = isRecurringTaskLine(taskStatus.lineText)
          ? await this.cyclerRunRecurringRangeCycle(
            editor,
            activeFile,
            mappedTaskStatus,
            nextSymbol,
            line,
            insertionPositions, context,
          )
          : null;
        if (recurringCycle && recurringCycle.handled) {
          wrote = recurringCycle.wrote === true;
        } else if (line === startLine) {
          const lineCountBeforeWrite = this.getEditorLineCount(editor);
          wrote = this.setActiveCheckboxStatus(editor, taskStatus, nextSymbol, {
            settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred,
          });
          const addedLines = Math.max(
            0,
            this.getEditorLineCount(editor) - lineCountBeforeWrite,
          );
          for (let extra = 0; extra < addedLines; extra += 1) {
            insertionPositions.push(startLine + 1);
          }
        } else {
          wrote = this.setCheckboxStatusLocalForLine(
            editor,
            mappedTaskStatus,
            nextSymbol,
            { settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred },
          );
        }

        if (wrote) {
          changed = true;
          try {
            const rangeBlockId = typeof getTrailingBlockId === "function"
              ? getTrailingBlockId(lineText)
              : null;
            if (typeof rangeBlockId === "string" && rangeBlockId.toLowerCase() === "prj" &&
              (nextSymbol === "-" || taskStatus.symbol === "-")) {
              rangePrjLifecycleChanged = true;
              if (nextSymbol === "-") rangePrjCancelled = true;
            } else if (nextSymbol === "-" && taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL) {
              rangePrjCancelled = true;
            }
          } catch (_error) {
            // Project-lifecycle tracking is best-effort; the local write stands.
          }
          const changedLine = editorLineFor(line);
          if (taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL && nextSymbol !== "-") {
            this.applyBlockedStatusRetirementInEditor(editor, editorLineFor(line), rangeStampText);
          }
          // Retiring a Blocked schedule rewrites this row (and may insert a
          // Schedule Log line). Snapshot the identity from that post-retire
          // text so an idless row is not armed with stale source bytes.
          if (!(recurringCycle && recurringCycle.handled)) {
            const settleIdentity = this.taskSettleIdentityAtEditorLine(
              editor,
              changedLine,
            );
            if (settleIdentity) cycleSettleIdentities.push(settleIdentity);
          }
          if (activePath && (nextSymbol === "x" || nextSymbol === "-")) {
            const identity = closedTaskIdentity(activePath, lineText);
            if (identity) {
              cycleClosed.push({ identity, symbol: nextSymbol });
            }
            if (nextSymbol === "x" && context) {
              const owner = rangeReqCloseOwners.find((row) =>
                row && row.close_identity && row.close_identity.path === activePath &&
                Number(row.close_identity.line) === line + 1);
              if (owner && !context.reqCloseOwners.some((row) => row.key === owner.key)) {
                context.reqCloseOwners.push(owner);
              }
            }
          }
        }
        continue;
      }

      if (!context) {
        continue;
      }

      // Managed dependency lines cycle the link under the cursor
      // (cursor-ch only on the start line; a lone link is unambiguous
      // elsewhere), with the same resolve-and-cycle worker as transcluded
      // targets. On a BLOCKS line this is the dependent (Rule 8).
      const target = isTaskLinkGestureLine(lineText)
        ? getTaskBlockLinkTargetFromLine(
            lineText,
            activePath,
            editorLineFor(line),
            line === startLine ? cursor.ch : null,
          )
        : getTranscludedTaskTargetFromLine(
            lineText,
            activePath,
            editorLineFor(line),
            line === startLine ? cursor.ch : null,
          );
      if (!target) {
        // As in the single form, a managed-dependency start line with the
        // cursor off every link reports instead of silently doing nothing.
        if (line === startLine && isTaskLinkGestureLine(lineText)) {
          startDepLineUntargeted = true;
        }
        continue;
      }

      let resolvedTarget;
      try {
        resolvedTarget = await this.resolveTranscludedBlockTarget(
          target,
          context,
          {
            taskStatusPredicate: isCyclableTaskStatus,
          },
        );
      } catch (error) {
        continue;
      }
      if (!resolvedTarget || !resolvedTarget.file) {
        continue;
      }

      const seenKey = `${resolvedTarget.file.path}#^${resolvedTarget.blockId}`;
      if (seenResolvedTargets.has(seenKey)) {
        continue;
      }
      seenResolvedTargets.add(seenKey);

      const wrote = await this.cycleResolvedTranscludedTaskTarget(
        resolvedTarget,
        context,
        direction,
        {
          deferFinalize: true,
          deferSettleSchedule: true,
          settleIdentities: cycleSettleIdentities,
        },
      );
      if (wrote) {
        changed = true;
        const targetNext = this.getAdjacentSymbol(
          resolvedTarget.taskStatus.symbol,
          direction,
        );
        try {
          const targetBlockId = resolvedTarget && resolvedTarget.blockId;
          if (typeof targetBlockId === "string" && targetBlockId.toLowerCase() === "prj" &&
            (targetNext === "-" || resolvedTarget.taskStatus.symbol === "-")) {
            rangePrjLifecycleChanged = true;
            if (targetNext === "-") rangePrjCancelled = true;
          }
        } catch (_error) {
          // Project-lifecycle tracking is best-effort; the local write stands.
        }
        if (activePath && (targetNext === "x" || targetNext === "-")) {
          const identity = closedTaskIdentity(
            resolvedTarget.file.path,
            resolvedTarget.taskStatus.lineText,
          ) || (resolvedTarget.blockId
            ? { path: resolvedTarget.file.path, blockId: resolvedTarget.blockId }
            : null);
          if (identity) {
            cycleClosed.push({ identity, symbol: targetNext });
          }
        }
      }
    }

    if (typeof editor.setCursor === "function") {
      const mappedStartLine = editorLineFor(startLine);
      const cursorLineText =
        typeof editor.getLine === "function" ? editor.getLine(mappedStartLine) || "" : "";
      editor.setCursor({
        line: mappedStartLine,
        ch: Math.max(0, Math.min(cursor.ch || 0, cursorLineText.length)),
      });
    }

    if (!changed && startDepLineUntargeted) {
      new Notice("⛓ Put the cursor on a dependency link to cycle it");
    }
    if (projectBlockedSkipped) {
      new Notice(
        projectBlockedNotice ||
          `Project blocked · resolve the ^prj reason in ${activePath}`,
      );
    }

    if (changed && activePath && !rangePrjLifecycleChanged && !rangePrjCancelled) {
      void this.recoverProjectResidentsAfterPrjUnblock(editor, activePath);
    }

    // One batched pass for the whole counted range (partitioned Done vs
    // Cancelled inside); the cycle writes already landed.
    if ((cycleClosed.length > 0 || (context && context.reqCloseOwners.length > 0)) && activePath) {
      void this.finalizeCycledClosedTasks(cycleClosed, {
        editor,
        activePath,
        reqCloseOwners: context && context.reqCloseOwners || [],
      });
    }

    if (changed && activePath && cycleSettleIdentities.length > 0) {
      this.scheduleTaskCycleSettle(
        editor,
        activePath,
        cycleSettleIdentities[0],
      );
    }

    if (rangePrjLifecycleChanged && activePath) {
      void this.cyclerSettleProjectsQuiet();
    }

    return changed;
  }

  getFocusedMarkdownEditorView(event) {
    const workspace = this.app && this.app.workspace;
    const view =
      workspace && typeof workspace.getActiveViewOfType === "function"
        ? workspace.getActiveViewOfType(MarkdownView)
        : null;
    if (!(view instanceof MarkdownView) || !this.isEditorEventTarget(event, view)) {
      return null;
    }

    return view;
  }

  isEditorEventTarget(event, view) {
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") {
      return false;
    }

    const editorEl = target.closest(".cm-editor");
    if (!editorEl) {
      return false;
    }

    const containerEl = view && view.containerEl;
    return (
      !containerEl ||
      typeof containerEl.contains !== "function" ||
      containerEl.contains(editorEl)
    );
  }

  resolveNormalModeVimCm(editor, view) {
    const editorCm = editor && editor.cm && editor.cm.cm;
    const viewCm =
      view &&
      view.editMode &&
      view.editMode.editor &&
      view.editMode.editor.cm &&
      view.editMode.editor.cm.cm;
    const cm = editorCm || viewCm;
    if (
      !cm ||
      typeof cm.getCursor !== "function" ||
      typeof cm.getLine !== "function" ||
      typeof cm.replaceRange !== "function" ||
      typeof cm.setCursor !== "function"
    ) {
      return null;
    }

    const mode = this.getCurrentVimMode(cm);
    if (["insert", "visual", "visual-block", "visual-line", "replace"].includes(mode)) {
      return null;
    }

    return cm;
  }

  getCurrentVimMode(cm) {
    const vimState = cm && cm.state && cm.state.vim;
    if (vimState) {
      if (vimState.insertMode === true) {
        return "insert";
      }
      if (vimState.visualMode === true) {
        return "visual";
      }
      if (vimState.replaceMode === true) {
        return "replace";
      }
      if (typeof vimState.mode === "string") {
        return vimState.mode;
      }
    }

    const vimrcSupport =
      this.app &&
      this.app.plugins &&
      this.app.plugins.plugins &&
      this.app.plugins.plugins["obsidian-vimrc-support"];
    return vimrcSupport && typeof vimrcSupport.currentVimStatus === "string"
      ? vimrcSupport.currentVimStatus
      : null;
  }

}
