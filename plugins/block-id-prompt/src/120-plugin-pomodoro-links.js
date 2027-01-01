class BlockIdPromptPomodoroLinksMixin {
  // Ctrl+Shift+Enter: non-Next tasks link to today's current/next Pomodoro and
  // become Next; Next tasks become Open and lose current/future Pomodoro links.
  // Unlike the `^^` task-picker flow, this command already knows the task (the
  // cursor's own line) and has no marker text to complete or revert.
  //
  // When the cursor is not on an open `#task` line but the line holds a selected
  // Task Link (a wiki block link to a task, plain or embedded), the command
  // instead runs task-link mode: it deletes that link and sets the linked task
  // Open (see startTaskLinkOpen). Any `#task` line, open or closed, keeps the
  // task-line behavior above, so a task whose text contains links is unchanged.
  async openPomodoroTaskLink(editor, view) {
    if (this.promptOpen) {
      return;
    }
    this.flushTaskSettlePending();
    if (typeof this.blockIdReqRefuseAtEditor === "function" && this.blockIdReqRefuseAtEditor(editor)) {
      return;
    }

    // Review-walk auto-advance (nav api v3): capture the landing before the
    // toggle reads anything. BUSY swallows the key with no write. The origin
    // rides on the link source into the block-ID prompt for the no-ID link;
    // a successful link continues with its "Linked · …" text, and every
    // other path settles with null below (unlink, Work-summary unlink,
    // prompt cancel, and failures stay).
    const walk = this.getReviewWalkApi();
    const origin = walk ? walk.capture(editor) : null;
    if (origin && origin.busy) {
      return;
    }

    let promptHandoff = false;
    let originSource = null;
    const attachLinkReviewOrigin = (source) => {
      if (origin && source && !source.reviewOrigin) {
        source.reviewOrigin = origin;
        originSource = source;
      }
    };

    try {
      const markdownView =
        view instanceof MarkdownView
          ? view
          : this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!(markdownView instanceof MarkdownView) || !editor) {
        new Notice("No active Markdown task selected");
        return;
      }

      const file = markdownView.file || this.app.workspace.getActiveFile();
      if (!(file instanceof TFile) || file.extension !== "md") {
        new Notice("No active Markdown task selected");
        return;
      }

      const resolved = this.resolvePomodoroLinkTaskFromEditor(editor);
      if (resolved.error) {
        if (resolved.error === NO_OPEN_TASK_NOTICE) {
          if (typeof this.selectedActiveSnoozedRow === "function") {
            const snoozed = this.selectedActiveSnoozedRow(editor);
            if (snoozed) {
              await this.startSnoozedRowLinkNow(editor, file, snoozed);
              return;
            }
          }
          await this.startTaskLinkOpen(editor, file);
          return;
        }

        new Notice(resolved.error);
        return;
      }

      const { task } = resolved;
      const source = {
        kind: "link-task-pomodoro",
        editor,
        file,
        sourcePath: file.path,
        line: task.line,
        task: { ...task },
      };
      attachLinkReviewOrigin(source);

      // Lane-preserving toggle: link presence decides, never the checkbox. A
      // task without a block ID is never linked; a task linked only under a
      // completed Pomodoro counts as unlinked and gets linked again.
      if (task.existingId) {
        const linked = await this.pomodoroTaskLinkPresence(source, task.existingId);
        if (linked === "blocked") {
          return;
        }

        if (linked === true) {
          if (task.status === "/") {
            // Work summary handoff: retain the walk origin until the
            // prompted unlink resolves, like the block-ID path below.
            this.openWorkSummaryPrompt(source);
            promptHandoff = this.promptOpen === true;
            return;
          }

          this.promptOpen = true;
          try {
            await this.applyPomodoroTaskUnlink(source);
          } finally {
            this.promptOpen = false;
          }
          return;
        }
        if (linked === "snoozed") {
          source.snoozedPresence = true;
        }
      }

      // The route picker is the one constant first step of the link gesture:
      // (inbox route picker) → Pomodoro picker → (block-ID prompt) →
      // write. Cancelling it can never leave a half-assigned block ID.
      let inboxRouteGate;
      this.promptOpen = true;
      try {
        inboxRouteGate = await this.gatePomodoroToggleInboxRoute(source, "link to today", []);
      } finally {
        this.promptOpen = false;
      }
      if (!inboxRouteGate || inboxRouteGate.kind === "cancel") {
        return;
      }
      if (revalidatePomodoroToggleSourceAfterRoute(source, {}) !== true) {
        new Notice(`Task link blocked: selected task changed in ${source.sourcePath}`);
        return;
      }
      source.inboxRouteGate = inboxRouteGate;
      if (task.existingId && await this.consumePomodoroTaskLinkBlock(source, task.existingId)) {
        return;
      }
      const pomodoroTarget = await this.choosePomodoroLinkTarget(source);
      if (!pomodoroTarget) {
        return;
      }
      source.pomodoroTarget = pomodoroTarget;

      if (task.existingId) {
        this.promptOpen = true;
        try {
          await this.completePomodoroTaskLink(source, task.existingId);
        } finally {
          this.promptOpen = false;
        }
        return;
      }

      // A task without a block ID is never linked: prompt for one, then link.
      // Ready and Blocked become Next; Next and In Progress stay unchanged.
      const promptSource = {
        ...source,
        previewText: task.displayText,
        prefillId: false,
        pomodoroTarget,
      };
      attachLinkReviewOrigin(promptSource);
      this.openBlockIdPrompt(promptSource);
      promptHandoff = this.promptOpen === true;
    } finally {
      if (!promptHandoff) {
        if (originSource) {
          this.settleLinkReviewOrigin(originSource, null);
        } else if (origin && walk) {
          try {
            void walk.continue(origin, null);
          } catch (error) {
            // Best effort: never throw out of a settle path.
          }
        }
      }
    }
  }

  // The cursor/task-eligibility half of openPomodoroTaskLink, split out so it
  // is testable without an Obsidian MarkdownView/TFile: single cursor, not
  // fenced, an open task line (including a `#hide` project task) under it,
  // and — when that task already has a block ID — that the ID is not
  // duplicated elsewhere in this note. Returns `{ task }` or `{ error }`.
  resolvePomodoroLinkTaskFromEditor(editor) {
    if (!this.hasSingleCursor(editor)) {
      return { error: "No active Markdown task selected" };
    }

    const selection = getSingleEditorSelection(editor);
    const cursor = selection && selection.head;
    if (!isEditorPosition(cursor)) {
      return { error: "No active Markdown task selected" };
    }

    if (lineIsInsideCodeFence(editor, cursor.line)) {
      return { error: "Cannot link a task inside a code block" };
    }

    const lineText = editor.getLine(cursor.line) || "";
    const task = findDirectPomodoroLinkTask(lineText, cursor.line);
    if (!task) {
      return { error: NO_OPEN_TASK_NOTICE };
    }

    if (task.existingId) {
      const duplicateMatches = blockTokenMatches(editor.getValue(), task.existingId);
      if (duplicateMatches.length !== 1) {
        return { error: `Block ID '${task.existingId}' is duplicated in this note` };
      }
    }

    return { task };
  }

  // The cursor half of task-link mode, split out like
  // resolvePomodoroLinkTaskFromEditor so it is testable without a MarkdownView:
  // single cursor, not fenced, not on a `#task` line of any status (those keep
  // the task-line behavior and its "No open task" notice), and exactly one
  // selectable Task Link. Returns `{ link, lineNumber, lineText }` or `{ error }`.
  resolveSelectedTaskLinkFromEditor(editor) {
    if (!this.hasSingleCursor(editor)) {
      return { error: "No active Markdown task selected" };
    }

    const selection = getSingleEditorSelection(editor);
    const cursor = selection && selection.head;
    if (!isEditorPosition(cursor)) {
      return { error: "No active Markdown task selected" };
    }

    if (lineIsInsideCodeFence(editor, cursor.line)) {
      return { error: "Cannot link a task inside a code block" };
    }

    const lineText = editor.getLine(cursor.line) || "";
    const taskMatch = getObsidianTaskLineMatch(lineText);
    if (taskMatch && PROJECT_TASK_TAG_RE.test(taskMatch[2] || "")) {
      return { error: NO_OPEN_TASK_NOTICE };
    }

    const selected = findSelectedTaskLinkOnLine(lineText, cursor.ch);
    if (selected.ambiguous) {
      return { error: TASK_LINK_AMBIGUOUS_NOTICE };
    }

    if (!selected.link) {
      return { error: NO_OPEN_TASK_NOTICE };
    }

    return { link: selected.link, lineNumber: cursor.line, lineText };
  }

  // Resolve the task a Task Link points at: the file, its current snapshot, and
  // the unique `#task` line carrying the block ID. Returns `{ error }` (a
  // ready-to-show notice) or the target with its parsed status.
  async resolveTaskLinkTarget(link, activePath, source) {
    const file = this.resolveReferenceDestination(link, activePath);
    if (!file) {
      return { error: TASK_LINK_NOT_FOUND_NOTICE };
    }

    const content = await this.readFileSnapshot(file, source);
    if (content === null) {
      return { error: `Task link blocked: ${file.path} could not be read` };
    }

    const id = link.oldId;
    const matches = blockTokenMatches(content, id);
    if (matches.length !== 1) {
      return {
        error: `Task link target ^${id} is missing or duplicated in ${file.path}`,
      };
    }

    const lineIndex = content.slice(0, matches[0].start).split("\n").length - 1;
    const rawLine = content.split("\n")[lineIndex];
    const taskMatch = getObsidianTaskLineMatch(rawLine);
    const status = taskMatch ? taskMatch[1] : null;
    if (
      !taskMatch ||
      !PROJECT_TASK_TAG_RE.test(taskMatch[2] || "") ||
      getTrailingBlockId(rawLine) !== id ||
      !(OPEN_OBSIDIAN_TASK_STATUSES.has(status) || DONE_OBSIDIAN_TASK_STATUSES.has(status))
    ) {
      return { error: TASK_LINK_NOT_A_TASK_NOTICE };
    }

    if (DONE_OBSIDIAN_TASK_STATUSES.has(status)) {
      return { error: TASK_LINK_CLOSED_NOTICE };
    }

    return {
      file,
      path: file.path,
      content,
      line: lineIndex,
      rawLine,
      status,
      id,
      displayText: cleanTaskDisplayText(rawLine),
    };
  }

  // Task-link mode entry: pick the link under the cursor, resolve and vet its
  // target, then either apply immediately or, for an In Progress target, open
  // the work-summary prompt (which applies on submit). The reentrancy guard is
  // held while resolving/applying and handed to the modal for the prompt.
  async startTaskLinkOpen(editor, file) {
    const cursor = editor && typeof editor.getCursor === "function"
      ? editor.getCursor()
      : null;
    const currentLineText = cursor && typeof editor.getLine === "function"
      ? editor.getLine(cursor.line)
      : "";
    if (isManagedMovedLine(currentLineText)) {
      new Notice(TASK_MOVED_LINE_NOTICE);
      return;
    }
    if (isTaskRelationLine(currentLineText)) {
      new Notice(taskRelationLineNotice(currentLineText));
      return;
    }
    const selection = this.resolveSelectedTaskLinkFromEditor(editor);
    if (selection.error) {
      new Notice(selection.error);
      return;
    }

    let promptSource = null;
    this.promptOpen = true;
    try {
      const { link, lineNumber, lineText } = selection;
      if (isManagedMovedLine(lineText)) {
        new Notice(TASK_MOVED_LINE_NOTICE);
        return;
      }
      if (isTaskDependencyLine(lineText) || isMalformedTaskDependencyLine(lineText)) {
        new Notice(TASK_DEPENDENCY_LINE_NOTICE);
        return;
      }
      // MC5 + Rule 8: `!` / Ctrl+Shift+Enter on a BLOCKS mirror is refused
      // with the generated-line notice, never a Task Link open.
      if (isTaskBlocksLine(lineText) || isMalformedTaskBlocksLine(lineText)) {
        new Notice(TASK_BLOCKS_LINE_NOTICE);
        return;
      }
      if (isTaskRelationLine(lineText)) {
        new Notice(taskRelationLineNotice(lineText));
        return;
      }
      if (
        isDependencyTransclusionLink(editor.getValue().split("\n"), lineNumber, link)
      ) {
        new Notice(TASK_LINK_DEPENDENCY_NOTICE);
        return;
      }

      const source = { editor, file, sourcePath: file.path };
      const target = await this.resolveTaskLinkTarget(link, file.path, source);
      if (target.error) {
        new Notice(target.error);
        return;
      }

      const linkSource = {
        ...source,
        kind: TASK_LINK_OPEN_SOURCE_KIND,
        line: lineNumber,
        lineText,
        link,
        contextPath: target.path,
        task: { displayText: target.displayText },
        target: { path: target.path, line: target.line, rawLine: target.rawLine, status: target.status },
      };
      if (target.status === "/") {
        promptSource = linkSource;
      } else {
        await this.applyTaskLinkOpen(linkSource);
      }
    } finally {
      this.promptOpen = false;
    }

    if (promptSource) {
      this.openWorkSummaryPrompt(promptSource);
    }
  }

  resolveTodayDailyFile() {
    const vault = this.app.vault;
    if (!vault || typeof vault.getAbstractFileByPath !== "function") {
      return null;
    }

    const dailyPath = todayDailyPath(this.now(), getDailyNotesOptions(this.app));
    const file = vault.getAbstractFileByPath(dailyPath);
    return file instanceof TFile && file.extension === "md" ? file : null;
  }

  resolveTaskFile(sourcePath) {
    const vault = this.app.vault;
    if (!vault || typeof vault.getAbstractFileByPath !== "function") {
      return null;
    }

    const file = vault.getAbstractFileByPath(sourcePath);
    return file instanceof TFile ? file : null;
  }

  buildPomodoroLinkTargetText(taskFile, dailyPath) {
    if (taskFile.path === dailyPath) {
      return "";
    }

    const metadataCache = this.app.metadataCache;
    if (metadataCache && typeof metadataCache.fileToLinktext === "function") {
      return metadataCache.fileToLinktext(taskFile, dailyPath, true);
    }

    return stripMarkdownExtension(taskFile.path);
  }

  async completePomodoroTaskLink(source, id) {
    return this.applyPomodoroTaskLink(source, id, false);
  }

  async submitPomodoroTaskLinkBlockId(source, newId) {
    const currentLine = source.editor.getLine(source.line) || "";
    if (currentLine !== source.task.rawLine) {
      new Notice(`Task link blocked: selected task changed in ${source.sourcePath}`);
      return false;
    }

    const takenIn = this.noteUsingBlockId(source.editor.getValue(), source.sourcePath, newId);
    if (takenIn) {
      new Notice(`Block ID '${newId}' already exists in ${takenIn}`);
      return false;
    }

    const inboxGate = source && source.inboxRouteGate;
    if (inboxGate && inboxGate.kind === "move" && typeof inboxGate.path === "string" && inboxGate.path) {
      const destinationFile = typeof this.resolveTaskFile === "function"
        ? this.resolveTaskFile(inboxGate.path)
        : null;
      if (!destinationFile) {
        new Notice(`Task link blocked: ${inboxGate.path} could not be read`);
        return false;
      }
      const destinationContent = await this.readFileSnapshot(destinationFile, source);
      if (destinationContent === null) {
        new Notice(`Task link blocked: ${inboxGate.path} could not be read`);
        return false;
      }
      const movesInto = this.noteUsingBlockId(destinationContent, inboxGate.path, newId);
      if (movesInto) {
        new Notice(`Block ID '${newId}' already exists in ${movesInto}`);
        return false;
      }
    }

    try {
      const result = await this.applyPomodoroTaskLink(source, newId, true);
      if (result === false && source && source.inboxRouteCancelled === true) {
        source.inboxRouteCancelled = false;
        this.settleLinkReviewOrigin(source, null);
        return "route-cancelled";
      }
      return result;
    } catch (error) {
      this.settleLinkReviewOrigin(source, null);
      return false;
    }
  }

  openWorkSummaryPrompt(source) {
    if (this.promptOpen) {
      return;
    }

    this.promptOpen = true;
    new WorkSummaryPromptModal(this.app, this, source).open();
  }

  cancelWorkSummaryPrompt(source) {
    this.settleLinkReviewOrigin(source, null);
  }

  // Work Log prompt submit for an In Progress unlink: a blank summary
  // unlinks without a log, a nonblank one is prepended to the task's Work
  // Log, and the lane never changes. Escape cancels via
  // cancelWorkSummaryPrompt, leaving everything untouched.
  async submitPomodoroWorkSummary(source, rawSummary, options = {}) {
    const normalizedSummary = normalizeWorkSummary(rawSummary);
    // One clock read per gesture, at commit (Enter in the prompt).
    const workLogStamp = normalizedSummary
      ? options.workLogStamp || formatWorkLogStamp(this.now())
      : null;
    if (source.kind === TASK_LINK_OPEN_SOURCE_KIND) {
      try {
        const accepted = await this.applyTaskLinkOpen(source, {
          workSummary: normalizedSummary,
          workLogStamp,
        });
        if (accepted === true && normalizedSummary) {
          const recall = this.getLogRecallApi();
          if (recall) recall.noteUsed("work", normalizedSummary);
        }
        return accepted;
      } catch (error) {
        return false;
      }
    }

    try {
      const result = await this.applyPomodoroTaskUnlink(source, {
        workSummary: normalizedSummary,
        workLogStamp,
      });
      if (result === true && normalizedSummary) {
        const recall = this.getLogRecallApi();
        if (recall) recall.noteUsed("work", normalizedSummary);
      }
      if (result === false && source && source.inboxRouteCancelled === true) {
        source.inboxRouteCancelled = false;
        this.settleLinkReviewOrigin(source, null);
        return "route-cancelled";
      }
      return result;
    } catch (error) {
      this.settleLinkReviewOrigin(source, null);
      return false;
    }
  }

  // Shared core for both the existing-ID (completePomodoroTaskLink) and
  // newly-prompted-ID (submitPomodoroTaskLinkBlockId) paths. Always
  // re-validates the task line and plans the daily-note edit BEFORE planning
  // or applying anything to the task note, so a missing/ambiguous Pomodoro
  // ledger stops the command with zero edits. When the task and the daily
  // note are the same file, every edit is merged into one editor transaction
  // against a single snapshot; otherwise the task note is written first
  // (guarded) and the daily note second (guarded), reporting the exact
  // partial result if the second write fails after the first succeeds.
  async applyPomodoroTaskLink(source, id, isNewId) {
    const taskSnapshot = source && source.taskSnapshot && typeof source.taskSnapshot === "object"
      ? source.taskSnapshot
      : null;
    const taskLine = taskSnapshot && Number.isInteger(taskSnapshot.line)
      ? taskSnapshot.line
      : source.line;
    const taskContent = taskSnapshot && typeof taskSnapshot.content === "string"
      ? (taskSnapshot.path === source.sourcePath
          ? source.editor.getValue()
          : taskSnapshot.content)
      : source.editor.getValue();
    const currentLine = taskContent.split("\n")[taskLine] || "";
    if (currentLine !== source.task.rawLine) {
      new Notice(`Task link blocked: selected task changed in ${source.sourcePath}`);
      return false;
    }

    // Inbox routing gate (link-toggle-gate): the link direction routes
    // first in openPomodoroTaskLink, so a stored inboxRouteGate is reused
    // here without prompting. Direct callers without one keep today's gate
    // call with the reserved ID; stay is today's behavior; move links first
    // and routes after the write commits.
    let routeGate = null;
    if (source && source.inboxRouteGate) {
      routeGate = source.inboxRouteGate;
      if (source) source.inboxRouteCancelled = false;
      if (revalidatePomodoroToggleSourceAfterRoute(source, { isNewId, newId: isNewId ? id : null }) !== true) {
        new Notice(`Task link blocked: selected task changed in ${source.sourcePath}`);
        return false;
      }
    } else {
      routeGate = await this.gatePomodoroToggleInboxRoute(
        source,
        "link to today",
        isNewId ? [id] : [],
      );
      if (!routeGate || routeGate.kind === "cancel") {
        if (source) source.inboxRouteCancelled = true;
        return false;
      }
      if (source) {
        source.inboxRouteCancelled = false;
        source.inboxRouteGate = routeGate;
      }
      if (revalidatePomodoroToggleSourceAfterRoute(source, { isNewId, newId: isNewId ? id : null }) !== true) {
        new Notice(`Task link blocked: selected task changed in ${source.sourcePath}`);
        return false;
      }
    }

    let taskFile = this.app && this.app.vault
      ? this.resolveTaskFile(taskSnapshot && taskSnapshot.path ? taskSnapshot.path : source.sourcePath)
      : null;
    if (taskFile && source.blockConsumptionChecked !== true) {
      if (await this.consumeBlockedTaskPomodoroLink(source, taskFile, {
        targetPath: taskFile.path,
        targetLine: taskLine,
        targetLineText: currentLine,
        targetContent: taskContent,
        snoozedCleanup: source.snoozedRow || source.snoozedPresence
          ? { blockId: id, targetPath: taskFile.path, targetLine: taskLine, row: source.snoozedRow || null }
          : null,
      })) {
        return false;
      }
      source.blockConsumptionChecked = true;
    }

    const dailyFile = this.resolveTodayDailyFile();
    if (!dailyFile) {
      new Notice("Task link blocked: today's daily note could not be found");
      return false;
    }

    taskFile = taskFile || this.resolveTaskFile(taskSnapshot && taskSnapshot.path ? taskSnapshot.path : source.sourcePath);
    if (!taskFile) {
      new Notice("Task link blocked: active note could not be resolved");
      return false;
    }

    const sameNote = dailyFile.path === taskFile.path;
    const dailyContent = sameNote
      ? taskContent
      : await this.readFileSnapshot(dailyFile, source);
    if (dailyContent === null) {
      new Notice(`Task link blocked: ${dailyFile.path} could not be read`);
      return false;
    }

    const linkTargetText = sameNote
      ? ""
      : this.buildPomodoroLinkTargetText(taskFile, dailyFile.path);
    const linkText = sourceReplacement(
      { targetText: linkTargetText, aliasSuffix: "" },
      id,
      CANONICAL_BLOCK_LINK_PREFIX,
    );

    const themeWrite = resolvePomodoroLinkThemeWrite(
      this,
      source,
      source.pomodoroTarget || null,
      taskContent,
    );
    const taskIdentity = snoozeModel.identityKey(taskFile.path, id);
    const snoozedPlan = snoozeModel.planRemoveRows(dailyContent, [taskIdentity], {
      resolveIdentity: (row) => {
        if (!row || row.blockId !== id) return null;
        const rowFile = this.resolveUniqueSnoozedTarget(row.target, dailyFile.path);
        return rowFile && rowFile.path === taskFile.path
          ? snoozeModel.identityKey(rowFile.path, row.blockId)
          : null;
      },
    });
    if (
      source.snoozedRow &&
      !(snoozedPlan.detachedSubtrees || []).some((item) =>
        item.row && item.row.subtree === source.snoozedRow.subtree,
      )
    ) {
      new Notice(`Task link stopped: Snoozed row changed in ${dailyFile.path}`);
      return false;
    }
    const attachedChildren = (snoozedPlan.detachedSubtrees || [])
      .map((item) => item.children || "")
      .filter(Boolean)
      .join("");
    let pomodoroPlan = planPomodoroLinkWithTypeMerge(dailyContent, {
      blockId: id,
      targetPath: taskFile.path,
      sourcePath: dailyFile.path,
      resolveTarget: (reference, referrerPath) =>
        this.resolveReferenceDestination(reference, referrerPath),
      linkText,
      target: source.pomodoroTarget || null,
      attachedChildren,
    }, themeWrite);
    if (pomodoroPlan.error) {
      new Notice(
        this.pomodoroPlanErrorNotice(
          pomodoroPlan.error,
          dailyFile.path,
          source.pomodoroTarget || null,
        ),
      );
      return false;
    }
    pomodoroPlan = await agreePomodoroLedgerPlan(
      this,
      dailyFile.path,
      dailyContent,
      pomodoroPlan,
    );
    if (snoozedPlan.edits.length > 0 && pomodoroPlan.alreadyLinked) {
      new Notice(`Task link stopped: task is already linked in today's ledger`);
      return false;
    }
    const composedDailyEdits = composeSnoozedRemovalEdits(
      pomodoroPlan.edits || [],
      snoozedPlan.edits || [],
    ).sort((left, right) => left.start - right.start || left.end - right.end);
    if (!validateNonOverlappingEdits(composedDailyEdits)) {
      new Notice(`Task link stopped: overlapping daily-note edits in ${dailyFile.path}`);
      return false;
    }
    pomodoroPlan = {
      ...pomodoroPlan,
      edits: composedDailyEdits,
      content: composedDailyEdits.length > 0
        ? applyTextEdits(dailyContent, composedDailyEdits)
        : dailyContent,
      hasChanges: composedDailyEdits.length > 0,
      snoozedRemovedCount: (snoozedPlan.detachedSubtrees || []).length,
    };
    const plan = planTargetTaskUpdate(taskContent, taskLine, {
      activationEligible: true,
      forceNext: true,
      newBlockId: isNewId ? id : null,
      now: this.now(),
      stampLine: this.getFreshnessStampLine(),
      freshDateText: this.getFreshnessDateText(),
      ...this.todayLinkFreshnessOptions(dailyFile.path, taskFile.path),
      themeEdit: themeWrite.themeEdit,
    });
    if (!plan) {
      new Notice(`Task link stopped: selected task changed in ${source.sourcePath}`);
      return false;
    }
    attachPomodoroLinkThemeOutcome(plan, themeWrite);
    const linkJump = createPomodoroLinkJump(this, source, routeGate);

    if (sameNote) {
      const allEdits = [...plan.edits, ...pomodoroPlan.edits];
      if (
        !validateNonOverlappingEdits(allEdits) ||
        source.editor.getValue() !== taskContent
      ) {
        new Notice(`Task link stopped: ${source.sourcePath} changed before update`);
        return false;
      }

      const postGesture = applyTextEdits(taskContent, allEdits);
      if (
        applySettledGestureToEditor(
          this,
          source.editor,
          source.sourcePath,
          taskContent,
          postGesture,
          planTaskIdentityFromPlan(plan),
          linkJump.onSettled,
        )
      ) {
        return this.finishPomodoroLinkWithInboxRoute(source, plan, pomodoroPlan, routeGate, id, linkJump);
      }

      this.suppressEditorScans();
      const sorted = [...allEdits].sort((left, right) => right.start - left.start);
      for (const edit of sorted) {
        source.editor.replaceRange(
          edit.replacement,
          indexToEditorPosition(taskContent, edit.start),
          indexToEditorPosition(taskContent, edit.end),
        );
      }

      return this.finishPomodoroLinkWithInboxRoute(source, plan, pomodoroPlan, routeGate, id, linkJump);
    }

    if (plan.hasChanges) {
      const { onSettled } = linkJump;
      if (!(await this.applyTargetTaskPlan(taskFile, source, plan, taskContent, { onSettled }))) {
        return false;
      }
    }

    if (pomodoroPlan.hasChanges) {
      if (!(await this.applyTargetTaskPlan(dailyFile, source, pomodoroPlan, dailyContent))) {
        linkJump.flush();
        this.reportPomodoroLinkPartialFailure(plan, isNewId, dailyFile.path);
        return false;
      }
    }

    return this.finishPomodoroLinkWithInboxRoute(source, plan, pomodoroPlan, routeGate, id, linkJump);
  }

  // Lane-preserving unlink: remove the task's links under today's open
  // Pomodoros and never write the checkbox. A nonblank work summary is
  // prepended to the task's Work Log; a blank one writes nothing.
  async applyPomodoroTaskUnlink(source, options = {}) {
    const normalizedSummary = normalizeWorkSummary(options.workSummary || "");
    const currentLine = source.editor.getLine(source.line) || "";
    if (currentLine !== source.task.rawLine) {
      new Notice(`Unlink blocked: selected task changed in ${source.sourcePath}`);
      return false;
    }

    if (source.task.existingId) {
      const duplicateMatches = blockTokenMatches(
        source.editor.getValue(),
        source.task.existingId,
      );
      if (duplicateMatches.length !== 1) {
        new Notice(`Block ID '${source.task.existingId}' is duplicated in this note`);
        return false;
      }
    }

    // Inbox routing gate (link-toggle-gate): same contract as the link
    // gate above, with the unlink action label. Unlink assigns no block
    // ID, so nothing is reserved. Cancel flags for whole-toggle
    // cancellation; stay/move re-guard below before any write.
    const routeGate = await this.gatePomodoroToggleInboxRoute(
      source,
      "unlink from today",
      [],
    );
    if (!routeGate || routeGate.kind === "cancel") {
      if (source) source.inboxRouteCancelled = true;
      return false;
    }
    if (source) source.inboxRouteCancelled = false;
    if (revalidatePomodoroToggleSourceAfterRoute(source, {}) !== true) {
      new Notice(`Unlink blocked: selected task changed in ${source.sourcePath}`);
      return false;
    }

    const taskFile = source.file || this.resolveTaskFile(source.sourcePath);
    if (!taskFile) {
      new Notice("Unlink blocked: active note could not be resolved");
      return false;
    }

    const taskContent = source.editor.getValue();
    const originalCursor =
      typeof source.editor.getCursor === "function" ? source.editor.getCursor() : null;
    const taskMatch = getObsidianTaskLineMatch(currentLine);
    const status = taskMatch ? taskMatch[1] : source.task.status;

    let workLogPlan = null;
    if (normalizedSummary) {
      workLogPlan = planWorkLogInsertion(taskContent, source.line, normalizedSummary, {
        stamp: options.workLogStamp || formatWorkLogStamp(this.now()),
      });
      if (!workLogPlan) {
        new Notice(`Unlink stopped: selected task changed in ${source.sourcePath}`);
        return false;
      }
    }

    let cleanupPlan = {
      edits: [],
      removedCount: 0,
      content: null,
      hasChanges: false,
    };
    let dailyFile = null;
    let dailyContent = null;

    if (source.task.existingId) {
      dailyFile = this.resolveTodayDailyFile();
      if (dailyFile) {
        const sameNote = dailyFile.path === taskFile.path;
        dailyContent = sameNote
          ? taskContent
          : await this.readFileSnapshot(dailyFile, source);
        if (dailyContent === null) {
          new Notice(`Unlink blocked: ${dailyFile.path} could not be read`);
          return false;
        }

        cleanupPlan = planAllOpenPomodoroLinkCleanup(dailyContent, {
          sourcePath: dailyFile.path,
          targetPath: taskFile.path,
          targetBlockId: source.task.existingId,
          resolveTarget: (reference, referrerPath) =>
            this.resolveReferenceDestination(reference, referrerPath),
        resolveSnoozedTarget: (row, referrerPath) =>
          this.resolveUniqueSnoozedTarget(row.target, referrerPath),
        });

        if (sameNote) {
          const taskEdits = workLogPlan ? workLogPlan.edits : [];
          let allEdits = [...taskEdits, ...cleanupPlan.edits];
          const agreedPlan = await agreePomodoroLedgerPlan(
            this,
            dailyFile.path,
            taskContent,
            { ...cleanupPlan, edits: allEdits },
            cleanupPlan.touchedEntryOffsets,
          );
          allEdits = agreedPlan.edits || allEdits;
          if (
            !validateNonOverlappingEdits(allEdits) ||
            source.editor.getValue() !== taskContent
          ) {
            new Notice(`Unlink stopped: ${source.sourcePath} changed before update`);
            return false;
          }

          this.suppressEditorScans();
          const sorted = [...allEdits].sort((left, right) => right.start - left.start);
          for (const edit of sorted) {
            source.editor.replaceRange(
              edit.replacement,
              indexToEditorPosition(taskContent, edit.start),
              indexToEditorPosition(taskContent, edit.end),
            );
          }

          this.restoreCursorClampedToContent(source.editor, originalCursor, taskContent, allEdits);
          return this.finishPomodoroUnlinkWithInboxRoute(
            source,
            cleanupPlan,
            workLogPlan || {},
            status,
            routeGate,
          );
        } else {
          cleanupPlan = await agreePomodoroLedgerPlan(
            this,
            dailyFile.path,
            dailyContent,
            cleanupPlan,
          );
        }
      }
    }

    if (cleanupPlan.hasChanges) {
      if (
        !(await this.applyTargetTaskPlan(
          dailyFile,
          source,
          cleanupPlan,
          dailyContent,
          { noticePrefix: "Unlink stopped" },
        ))
      ) {
        return false;
      }
    }

    if (workLogPlan && workLogPlan.hasChanges) {
      const workLogApplied = await this.applyTargetTaskPlan(
        taskFile,
        source,
        workLogPlan,
        taskContent,
        {
          noticePrefix: "Unlink stopped",
          quiet: cleanupPlan.removedCount > 0,
        },
      );
      if (!workLogApplied) {
        if (cleanupPlan.removedCount > 0) {
          this.reportPomodoroUnlinkPartialFailure(cleanupPlan, status, normalizedSummary);
        }
        return false;
      }
    }

    this.restoreCursorClampedToContent(
      source.editor,
      originalCursor,
      taskContent,
      workLogPlan && Array.isArray(workLogPlan.edits) ? workLogPlan.edits : [],
    );
    return this.finishPomodoroUnlinkWithInboxRoute(
      source,
      cleanupPlan,
      workLogPlan || {},
      status,
      routeGate,
    );
  }

}
