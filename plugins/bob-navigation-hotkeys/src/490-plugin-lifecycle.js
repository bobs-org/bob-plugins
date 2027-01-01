class BobNavigationHotkeysPlugin extends Plugin {
  onload() {
    setIdeaNoteApp(this.app);
    this.installSafeAppReloadHook();
    this.installLinkLandingScrollHook();
    this.taskCardPluginUnloading = false;
    this.activeImageZoomModal = null;
    this.reviewJournalPending = [];
    this.reviewJournalDraining = false;
    this.reviewJournalRetryTimer = null;
    this.reviewJournalBurst = false;
    this.reviewJournalMissingApiNoticed = false;
    this.reviewJournalDropped = 0;
    this.reviewJournalDropWarned = false;
    this.currentFilePath = null;
    this.alternateFilePath = null;
    this.filePositions = new Map();
    this.vimJumpHistory = createVimJumpHistory();
    this.bracketRepeatType = undefined;
    this.bracketModeEl = null;
    this.bracketModeParts = null;
    this.bracketModePaintKey = undefined;
    this.bracketModeFlashTimer = null;
    this.bracketModeInstantFrame = null;
    this.bracketModeAttention = Object.freeze({});
    this.bankWalkChain = Promise.resolve();
    this.bankWalkPendingCount = 0;
    this.bankWalkNotice = null;
    this.lastBankWalkScope = null;
    this.highlightsHintsEnabled = true;
    this.highlightsChipEl = null;
    this.highlightsChipParts = null;
    this.highlightsChipPaintKey = null;
    this._highlightsHintTarget = null;
    this._highlightsHintsToken = 0;
    this._highlightsHintsTimer = null;
    this._highlightsHintLocalCache = null;
    this._highlightsHintHopCache = null;
    this._highlightsRailView = null;
    this._highlightsChipFadeFrame = null;
    this._highlightsChipWasVisible = false;
    this.vimJumpOperationToken = 0;
    this.vimJumpHistoryChain = Promise.resolve();
    this.vimJumpBridgeVim = null;
    this.vimJumpBridgeJumpList = null;
    this.vimJumpBridgeOriginalAdd = null;
    this.vimJumpBridgeDiagnosticShown = false;
    this.vimJumpSuppressNativeMirror = false;
    this.vimJumpPendingDestinationDeferred = null;
    this.pendingTaskMoveJumpCompletion = null;
    this.pendingTaskMoveJumpLandingId = null;
    this.taskMoveLandingSeq = 0;
    this.dashLocation = null;
    this.pendingRestoreDeferred = null;
    this.pendingDashTasksDeferred = null;
    this.pendingDashTasksScrollDeferred = null;
    this.pendingDashLocationRestoreDeferred = null;
    this.pendingDashLocationCaptureDeferred = null;
    this.activeDashScrollDOM = null;
    this.activeDashScrollHandler = null;
    this.isRestoringDashLocation = false;
    this.pendingOpenTaskJumpCenterDeferred = null;
    this.vimMappingsRegistered = false;
    // Shared guard for Ctrl+Shift+M task-note and Pomodoro-bullet pickers.
    this.activeTaskMoveDestinationPicker = null;
    this.activeBulletPropertyPicker = null;
    this.activeParentNotePicker = null;
    this.activeNotebookCreateModal = null;
    this.parentChangePickerOpening = false;
    this.pendingTaskMoveJumpDeferred = null;
    this.initializeWindowPrefixLayoutAdapter();

    this.addCommand({
      id: "open-parent-note",
      name: "Open parent note",
      callback: () => this.openParentNote(),
    });

    // Keep this command unbound until Ctrl+Alt+- can be verified through
    // Obsidian's matcher on macOS, where Option can change event.key.
    this.addCommand({
      id: "open-vault-root",
      name: "Open vault root",
      callback: () => this.openVaultRoot(),
    });

    this.addCommand({
      id: "open-child-note",
      name: "Open child note",
      callback: () => this.openChildNotePicker(),
    });

    // Completes the Ctrl+- / Ctrl+= / Ctrl+Shift+- parent/child trio.
    this.addCommand({
      id: "change-parent-note",
      name: "Change parent note",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "-" }],
      callback: () => this.openParentChangePicker(),
    });

    this.addCommand({
      id: "open-template-note",
      name: "Open template note",
      callback: () => this.openTemplateNote(),
    });

    this.addCommand({
      id: "open-alt-file-note",
      name: "Open alt file note",
      callback: () => this.openAltFileNote(),
    });

    // The vault hotkeys.json binds Meta+Enter; a default loses to Obsidian's built-in Mod+Enter.
    this.addCommand({
      id: "open-reference-pdf-in-highlights",
      name: "Run command chip, or open in Highlights (reading task, highlight page, Gmail thread, or link in new tab)",
      callback: () => void this.openReferencePdfInHighlightsOrLink(),
    });

    this.addCommand({
      id: "toggle-highlights-hints",
      name: "Toggle Highlights hints",
      callback: () => this.toggleHighlightsHints(),
    });

    // The vault vimrc maps normal-mode Z to this command; it has no default hotkey.
    this.addCommand({
      id: "zoom-image-on-line",
      name: "View image or video on cursor line",
      editorCallback: (editor, view) => this.zoomImageOnLine(editor, view),
    });

    this.addCommand({
      id: "open-dash-tasks",
      name: "Open dash Tasks section",
      hotkeys: [{ modifiers: ["Ctrl"], key: "0" }],
      callback: () => this.openDashTasks(),
    });

    this.addCommand({
      id: "create-project-note",
      name: "Create project note",
      callback: () => this.createProjectNote(),
    });

    this.addCommand({
      id: "create-project-note-from-task",
      name: "Create project note from task",
      editorCallback: (editor, view) =>
        this.createProjectNoteFromTask(editor, view),
    });

    this.addCommand({
      id: "move-tasks-to-note",
      name: "Send task to…",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "M" }],
      editorCallback: (editor, view) =>
        this.openTaskMoveOrPomodoroBulletPicker(editor, view),
    });

    // No default hotkey: the manager is a browsing surface, not a cursor action.
    this.addCommand({
      id: "open-pomodoro-themes-manager",
      name: "Task types",
      callback: () => this.openPomodoroThemesManager(),
    });

    this.addCommand({
      id: "open-relation-labels-manager",
      name: "Bob: Relation labels",
      callback: () => this.openRelationLabelsManager(),
    });

    this.addCommand({
      id: "open-next-link",
      name: "Open next link",
      callback: () => {
        this.rememberBracketRepeatType("n");
        return this.openLabeledBodyLink("next");
      },
    });

    this.addCommand({
      id: "open-prev-link",
      name: "Open previous link",
      callback: () => {
        this.rememberBracketRepeatType("n");
        return this.openLabeledBodyLink("prev");
      },
    });

    this.addCommand({
      id: "open-prev-group-link",
      name: "Open previous group link ([N)",
      callback: () => this.openGroupLink("prev"),
    });
    this.addCommand({
      id: "open-next-group-link",
      name: "Open next group link (]N)",
      callback: () => this.openGroupLink("next"),
    });

    this.addCommand({
      id: "repeat-next-bracket-walk",
      name: "Repeat last bracket walk forward (]s, ]t, ]w, ]a, ]n, or ]b)",
      callback: () => this.repeatBracketWalk(1),
    });

    this.addCommand({
      id: "repeat-prev-bracket-walk",
      name: "Repeat last bracket walk backward ([s, [t, [w, [a, [n, or [b)",
      callback: () => this.repeatBracketWalk(-1),
    });

    this.addCommand({
      id: "repeat-next-uppercase-bracket-walk",
      name: "Repeat last bracket walk forward, uppercase (]S, ]T, ]W, ]A, ]N, or ]B)",
      callback: () => this.repeatBracketWalk(1, { uppercase: true }),
    });

    this.addCommand({
      id: "repeat-prev-uppercase-bracket-walk",
      name: "Repeat last bracket walk backward, uppercase ([S, [T, [W, [A, [N, or [B)",
      callback: () => this.repeatBracketWalk(-1, { uppercase: true }),
    });

    this.addCommand({
      id: "set-bullet-property",
      name: "Task card (set properties)",
      editorCallback: (editor) => this.openBulletPropertyPicker(editor),
    });

    this.addCommand({
      id: "roll-by-recommendation",
      name: "Task card: Roll by recommendation",
      hotkeys: [{ modifiers: ["Alt"], key: "P" }],
      editorCallback: (editor) => this.rollByRecommendation(editor),
    });

    this.addCommand({
      id: "task-card-depends-on",
      name: "Task card: Blocked by (Depends on)",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "B" }],
      editorCallback: (editor) =>
        this.openBulletPropertyPicker(editor, { initialTaskCardRow: "depends-on" }),
    });

    this.addCommand({
      id: "task-card-blocks",
      name: "Task card: Blocks (reverse Depends on)",
      hotkeys: [{ modifiers: ["Ctrl", "Shift", "Alt"], key: "B" }],
      editorCallback: (editor) =>
        this.openBulletPropertyPicker(editor, { initialTaskCardRow: "blocks" }),
    });

    // Neither Obsidian core nor this repo binds Ctrl+Shift+L: the vault
    // hotkeys.json carries no Shift+L chord and `⇧L` means "Less often"
    // only on the separate decay card, never as an app chord.
    this.addCommand({
      id: "task-card-links",
      name: "Task card: Links to (task relation)",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "L" }],
      editorCallback: (editor) => this.openLinksStageAtCursor(editor),
    });

    this.addCommand({
      id: "task-card-linked-from",
      name: "Task card: Linked from (task relation)",
      hotkeys: [{ modifiers: ["Ctrl", "Shift", "Alt"], key: "L" }],
      editorCallback: (editor) => this.openLinkedFromStageAtCursor(editor),
    });

    // Space then `a`, from any line of the task, or straight to the Agent Card.
    this.addCommand({
      id: "task-card-agent",
      name: "Task card: Agent",
      hotkeys: [{ modifiers: ["Ctrl", "Shift"], key: "A" }],
      editorCallback: (editor) => this.openTaskAgentAtCursor(editor),
    });

    // No default hotkey (Q6): the vault-wide Depends on stage for the task
    // under the cursor (`docs/task-dependencies.md` §6.1).
    this.addCommand({
      id: "edit-task-dependencies",
      name: "Edit task dependencies",
      editorCallback: (editor) => this.openDependencyStageAtCursor(editor),
    });

    this.addCommand({
      id: "toggle-task-lane",
      name: "Commit to Next / release to Ready",
      hotkeys: [{ modifiers: ["Alt"], key: "N" }],
      editorCallback: (editor) => this.toggleTaskLane(editor),
    });

    this.addCommand({
      id: "jump-to-next-due-task",
      name: "Jump to next task due for freshness review",
      hotkeys: [{ modifiers: ["Ctrl", "Alt"], key: "J" }],
      callback: () => {
        this.rememberBracketRepeatType("s");
        return this.jumpToDueTask(1);
      },
    });

    this.addCommand({
      id: "jump-to-prev-due-task",
      name: "Jump to previous task due for freshness review",
      hotkeys: [{ modifiers: ["Ctrl", "Alt"], key: "K" }],
      callback: () => {
        this.rememberBracketRepeatType("s");
        return this.jumpToDueTask(-1);
      },
    });

    // Legacy command IDs: vault mappings still bind `[S` / `]S` to
    // `jump-to-first-due-task` / `jump-to-last-due-task`. The callbacks
    // now cycle occupied review groups and always land on the destination
    // group's first due task. Previous endpoint arguments reverse because
    // `[S` is backward and `]S` is forward.
    this.addCommand({
      id: "jump-to-first-due-task",
      name: "Jump to the first task of the previous review group",
      callback: () => {
        this.rememberBracketRepeatType("s");
        return this.jumpToDueTask(-1, { groupJump: true });
      },
    });

    this.addCommand({
      id: "jump-to-last-due-task",
      name: "Jump to the first task of the next review group",
      callback: () => {
        this.rememberBracketRepeatType("s");
        return this.jumpToDueTask(1, { groupJump: true });
      },
    });

    this.addCommand({
      id: "jump-to-next-lane-task",
      name: "Jump to next Pending, Next, or Ready task off today's plan",
      callback: () => {
        this.rememberBracketRepeatType("w");
        return this.jumpToLaneTask(1);
      },
    });

    this.addCommand({
      id: "jump-to-prev-lane-task",
      name: "Jump to previous Pending, Next, or Ready task off today's plan",
      callback: () => {
        this.rememberBracketRepeatType("w");
        return this.jumpToLaneTask(-1);
      },
    });

    this.addCommand({
      id: "jump-to-next-lane",
      name: "Jump to the first task of the next lane off today's plan",
      callback: () => {
        this.rememberBracketRepeatType("w");
        return this.jumpToLaneTask(1, { laneJump: true });
      },
    });

    this.addCommand({
      id: "jump-to-prev-lane",
      name: "Jump to the first task of the previous lane off today's plan",
      callback: () => {
        this.rememberBracketRepeatType("w");
        return this.jumpToLaneTask(-1, { laneJump: true });
      },
    });

    // No default hotkeys (matching `w`, `n`, `b`): the vault vimrc maps
    // `]t` / `[t` and `]T` / `[T` to these four commands.
    this.addCommand({
      id: "jump-to-next-today-task",
      name: "Today walk: Jump to next task on today's plan",
      callback: () => {
        this.rememberBracketRepeatType("t");
        return this.jumpToTodayTask(1);
      },
    });

    this.addCommand({
      id: "jump-to-prev-today-task",
      name: "Today walk: Jump to previous task on today's plan",
      callback: () => {
        this.rememberBracketRepeatType("t");
        return this.jumpToTodayTask(-1);
      },
    });

    this.addCommand({
      id: "jump-to-next-today-pomodoro",
      name: "Today walk: Jump to first task of next open Pomodoro",
      callback: () => {
        this.rememberBracketRepeatType("t");
        return this.jumpToTodayTask(1, { groupJump: true });
      },
    });

    this.addCommand({
      id: "jump-to-prev-today-pomodoro",
      name: "Today walk: Jump to first task of previous open Pomodoro",
      callback: () => {
        this.rememberBracketRepeatType("t");
        return this.jumpToTodayTask(-1, { groupJump: true });
      },
    });

    this.registerAgentWalk();

    this.addCommand({
      id: "jump-to-next-bank-row",
      name: "Jump to next bank row (waiting rows first)",
      callback: () => {
        this.rememberBracketRepeatType("b");
        return this.jumpToBankRow(1);
      },
    });

    this.addCommand({
      id: "jump-to-prev-bank-row",
      name: "Jump to previous bank row (waiting rows first)",
      callback: () => {
        this.rememberBracketRepeatType("b");
        return this.jumpToBankRow(-1);
      },
    });

    this.addCommand({
      id: "jump-to-next-bank-day",
      name: "Jump to the first row of the next bank day",
      callback: () => {
        this.rememberBracketRepeatType("b");
        return this.jumpToBankRow(1, { dayJump: true });
      },
    });

    this.addCommand({
      id: "jump-to-prev-bank-day",
      name: "Jump to the first row of the previous bank day",
      callback: () => {
        this.rememberBracketRepeatType("b");
        return this.jumpToBankRow(-1, { dayJump: true });
      },
    });

    this.addCommand({
      id: "refresh-task-freshness",
      name: "Refresh task freshness (confirm it still looks right)",
      hotkeys: [{ modifiers: ["Alt"], key: "F" }],
      editorCallback: (editor) => this.refreshTaskFreshness(editor, {}),
    });

    this.addCommand({
      id: "refresh-task-freshness-and-advance",
      name: "Refresh task freshness and jump to the next due task",
      hotkeys: [{ modifiers: ["Ctrl", "Alt"], key: "F" }],
      editorCallback: (editor) =>
        this.refreshTaskFreshness(editor, { advance: true }),
    });


    this.addCommand({
      id: "insert-blank-line-above",
      name: "Insert blank line above",
      editorCallback: (editor) => this.insertBlankLine(editor, "above"),
    });

    this.addCommand({
      id: "insert-blank-line-below",
      name: "Insert blank line below",
      editorCallback: (editor) => this.insertBlankLine(editor, "below"),
    });

    this.addCommand({
      id: "jump-to-next-section-header",
      name: "Jump to next section header",
      editorCallback: (editor, ctx) => this.jumpToSectionHeader(editor, 1, ctx),
    });

    this.addCommand({
      id: "jump-to-prev-section-header",
      name: "Jump to previous section header",
      editorCallback: (editor, ctx) => this.jumpToSectionHeader(editor, -1, ctx),
    });

    this.addCommand({
      id: "show-section-map",
      name: "Show section map",
      editorCallback: (editor, ctx) => this.showSectionMap(editor, ctx),
    });

    this.addCommand({
      id: "jump-to-next-open-task",
      name: "Jump to next open task or move a Pomodoro down",
      // Omitting repeat means "resolve the pending Vim count" in the shared
      // route; an explicit 1 would drop a typed count when this command wins
      // the dual-dispatch race.
      editorCallback: (editor) => this.jumpToOpenObsidianTask(editor, 1),
    });

    this.addCommand({
      id: "jump-to-prev-open-task",
      name: "Jump to previous open task or move a Pomodoro up",
      // Omitting repeat means "resolve the pending Vim count" in the shared
      // route; an explicit 1 would drop a typed count when this command wins
      // the dual-dispatch race.
      editorCallback: (editor) => this.jumpToOpenObsidianTask(editor, -1),
    });

    this.addCommand({
      id: "open-alternate-file",
      name: "Open alternate file",
      callback: () => this.openAlternateFile(),
    });

    this.addCommand({
      id: "delete-current-file",
      name: "Delete current file",
      callback: () => this.deleteCurrentFile(),
    });

    this.addCommand({
      id: "rename-current-file",
      name: "Rename current file",
      callback: () => this.openRenameCurrentFileModal(),
    });

    this.addCommand({
      id: "move-tab-left",
      name: "Move tab left",
      callback: () => this.moveActiveTab(-1),
    });

    this.addCommand({
      id: "move-tab-right",
      name: "Move tab right",
      callback: () => this.moveActiveTab(1),
    });

    this.addCommand({
      id: "duplicate-current-tab",
      name: "Duplicate current tab",
      callback: () => this.duplicateCurrentTab(),
    });

    this.addCommand({
      id: "toggle-current-tab-pin",
      name: "Toggle current tab pin",
      callback: () => this.toggleCurrentTabPin(),
    });

    this.addCommand({
      id: "close-tabs-left",
      name: "Close tabs to the left",
      callback: () => this.closeSiblingTabs("left"),
    });

    this.addCommand({
      id: "close-tabs-right",
      name: "Close tabs to the right",
      callback: () => this.closeSiblingTabs("right"),
    });

    this.addCommand({
      id: "close-other-tabs",
      name: "Close other tabs",
      callback: () => this.closeSiblingTabs("others"),
    });

    this.addCommand({
      id: "copy-active-file-path",
      name: "Copy card: path, link, block ID, bullet link, template",
      hotkeys: [{ modifiers: ["Mod"], key: "Y" }],
      callback: () => this.openCopyCard(),
    });

    this.addCommand({
      id: "yank-block-id",
      name: "Yank task block ID",
      callback: () => this.yankTaskBlockId(),
    });

    YANK_PATH_COMMANDS.forEach((command) => {
      this.addCommand({
        id: command.id,
        name: command.name,
        callback: () => this.yankActiveFilePath(command.kind),
      });
    });

    try {
      if (typeof this.setupBracketModeIndicator === "function") {
        this.setupBracketModeIndicator();
      }
    } catch (error) {
      // The footer never blocks startup.
    }

    // Capability flag: this dispatcher runs bob-chips command chips first.
    this.commandChipDispatch = 1;

    try {
      if (typeof this.setupHighlightsHints === "function") {
        this.setupHighlightsHints();
      }
    } catch (error) {
      // The Highlights chip never blocks startup.
    }

    if (typeof this.registerObsidianProtocolHandler === "function") {
      this.registerObsidianProtocolHandler("bob-goto-task", (params) => {
        void this.handleGoToTaskUri(params);
      });
      this.registerObsidianProtocolHandler("bob-open-notes", (params) => {
        void this.enqueueBobOpenNotesUri(params);
      });
      this.registerObsidianProtocolHandler("bob-ref", (params) => {
        void this.openBobRefUri(params);
      });
    }

    this.app.workspace.onLayoutReady(() => {
      const activeFile = this.app.workspace.getActiveFile();
      if (this.isMarkdownFile(activeFile)) {
        this.currentFilePath = activeFile.path;
        this.captureActiveFilePosition();
      }
      this.refreshDashScrollCaptureTarget();
      // Templater 2.25 made the trigger device-local (default off), and this restores the vault's folder-template intent on each device.
      this.ensureTemplaterNewNoteTrigger();
      if (typeof this.scheduleHighlightsHints === "function") {
        this.scheduleHighlightsHints();
      }
    });

    this.registerVimMappingsWhenReady();
    this.registerVimJumpHistoryVaultEvents();

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.trackOpenedFile(file);
        if (typeof this.cancelPendingDependencyHandEditMirrorIfNoteChanged === "function") {
          this.cancelPendingDependencyHandEditMirrorIfNoteChanged();
        }
        if (typeof this.scheduleHighlightsHints === "function") {
          this.scheduleHighlightsHints();
        }
      }),
    );
    // Hand-edit mirror (`docs/task-dependencies.md` §8): once the cursor
    // leaves an edited line, R1/R9 sync the owning task's line and field.
    // The mirror reads real changed ranges from a CM6 update listener:
    // `editor-change` carries no change object, so the edited line was
    // always 0 and the mirror only ever acted on the task owning line 0.
    this.dependencyMirrorByPath = new Map();
    this.pendingDependencyMirror = null;
    this.pendingDependencyMirrorSnapshot = null;
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.refreshDashScrollCaptureTarget();
        if (typeof this.cancelPendingDependencyHandEditMirrorIfNoteChanged === "function") {
          this.cancelPendingDependencyHandEditMirrorIfNoteChanged();
        }
        if (typeof this.scheduleHighlightsHints === "function") {
          this.scheduleHighlightsHints();
        }
      }),
    );

    if (
      EditorView &&
      EditorView.updateListener &&
      typeof EditorView.updateListener.of === "function"
    ) {
      this.registerEditorExtension(
        EditorView.updateListener.of((update) => {
          this.trackSelectionUpdate(update);
          this.scheduleDependencyHandEditMirrorFromUpdate(update);
          if (typeof this.scheduleHighlightsHintsFromUpdate === "function") {
            this.scheduleHighlightsHintsFromUpdate(update);
          }
          if (typeof this.handleSectionMapEditorUpdate === "function") {
            this.handleSectionMapEditorUpdate(update);
          }
        }),
      );
    }

    if (
      typeof createReloadHistoryExtension === "function" &&
      typeof this.registerEditorExtension === "function"
    ) {
      try {
        const reloadHistoryExtension = createReloadHistoryExtension();
        if (reloadHistoryExtension) {
          this.registerEditorExtension(reloadHistoryExtension);
        }
      } catch (error) {
        // Disk-reload history never blocks startup.
      }
    }

    if (
      bobOpenNotesLandingFlashField &&
      typeof this.registerEditorExtension === "function"
    ) {
      this.registerEditorExtension(bobOpenNotesLandingFlashField);
    }

    if (
      bobHighlightsRailField &&
      typeof this.registerEditorExtension === "function"
    ) {
      this.registerEditorExtension(bobHighlightsRailField);
    }

    try {
      const highlightsOpenCueExtension =
        typeof createHighlightsOpenCueExtension === "function"
          ? createHighlightsOpenCueExtension()
          : null;
      if (
        highlightsOpenCueExtension &&
        typeof this.registerEditorExtension === "function"
      ) {
        this.registerEditorExtension(highlightsOpenCueExtension);
      }
    } catch (error) {
      // The inline Highlights cue never blocks startup.
    }

    this.reviewAnchor = null;
    this.reviewLanding = null;
    this.reviewWalkCurrent = null;
    this.laneWalkAnchor = null;
    this.laneWalkChain = Promise.resolve();
    this.laneWalkNotice = null;
    this.todayWalkAnchor = null;
    this.todayWalkChain = Promise.resolve();
    this.todayWalkNotice = null;
    // Review-walk auto-advance (`docs/freshness.md` §6): the landing epoch
    // and gesture sequence make stale callbacks refuse, and the lock
    // swallows double presses while an answer is in flight or settling.
    this.reviewLandingEpoch = 0;
    this.reviewGestureSeq = 0;
    this.reviewAnswerJump = null;
    this.reviewWalkLock = null;
    this.reviewWalkLockKind = null;
    this.successorPickerUnavailable = false;
    this.activeSuccessorPicker = null;
    this.reviewSuccessorGestureOwner = null;
    this.reviewSuccessorWalkHold = null;
    this.reviewAnsweredKeys = { day: null, keys: new Set(), texts: new Map(), at: new Map() };
    // At most one review-walk decision card at a time; the guard also
    // prevents nested cards.
    this.activeFreshnessDecayCard = null;
    // nav api v3 (`docs/task-dependencies.md` §9): frozen, versioned, never
    // throws. bob-ledger-tools feature-detects `api?.version >= 1`.
    this.api = createDependencyNavApi(this);
    // Walk-mode doorbell: announce once at setup so a late-loading
    // listener still gets one event. On desktop the indicator setup above
    // already performed the first stored-family read; anywhere else
    // receivers re-read `api.walkMode.current()`, which lazily loads it.
    // The event carries no authoritative payload.
    try {
      if (typeof fireWalkModeDoorbell === "function") {
        fireWalkModeDoorbell(this);
      }
    } catch (error) {
      // The doorbell never blocks setup.
    }
    this.registerReviewTimingInputListeners();
    this.registerOpenTaskJumpInputListeners();
    this.registerReviewRefreshInputListeners();
    this.registerCountedBulletPropertyInputListeners();
    this.registerCountedTaskMoveInputListeners();
    this.registerTaskSplitCommand();
    this.registerNotebookCreateCommand();
    this.registerTaskSplitInputListeners();
    this.registerPomodoroSplitCommand();
    this.registerPomodoroSplitInputListeners();
    this.wrapPomodoroSplitSaveCommand();
    this.registerCountedLaneToggleInputListeners();
    this.registerClearSearchHighlightInputListeners();
    this.registerWindowPrefixInputListeners();
    if (typeof this.registerSectionMapController === "function") {
      this.registerSectionMapController();
    }
    this.registerWindowPrefixCommands();
    if (typeof this.startWindowTabNumbers === "function") {
      this.startWindowTabNumbers();
      this.register(() => {
        try {
          if (typeof this.stopWindowTabNumbers === "function") this.stopWindowTabNumbers();
        } catch (_error) { /* unload */ }
      });
    }

    this.installNavTaskSettleCommandFlush();
    this.register(() => {
      if (this.pendingDependencyMirror) {
        clearTimeout(this.pendingDependencyMirror);
        this.pendingDependencyMirror = null;
      }
      this.pendingDependencyMirrorSnapshot = null;
      this.cancelPendingRestore();
      this.cancelPendingDashTasksJump();
      this.cancelPendingDashLocationRestore();
      this.cancelPendingDashLocationCapture();
      this.clearDashScrollCaptureTarget();
      cancelDeferred(this.pendingOpenTaskJumpCenterDeferred);
      this.pendingOpenTaskJumpCenterDeferred = null;
      this.cancelPendingTaskMoveJump();
      this.cancelPendingVimJumpDestination();
      if (this.vimJumpHistory) {
        clearVimJumpHistory(this.vimJumpHistory);
      }
    });
  }

  onunload() {
    this.commandChipDispatch = 0;
    this.restoreSafeAppReloadHook();
    this.restoreLinkLandingScrollHook();
    this.taskCardPluginUnloading = true;
    try {
      if (typeof this.unloadNavigationWarmReader === "function") {
        this.unloadNavigationWarmReader();
      }
    } catch (_error) {
      // Best effort during unload.
    }
    try {
      if (this.bankWalkNotice && typeof this.bankWalkNotice.hide === "function") {
        this.bankWalkNotice.hide();
      }
      this.bankWalkNotice = null;
    } catch (_error) {
      // A lingering walk notice never blocks plugin unload.
    }
    try {
      if (typeof this.teardownBracketModeIndicator === "function") {
        this.teardownBracketModeIndicator();
      }
    } catch (error) {
      // Best-effort during unload.
    }
    try {
      if (typeof this.teardownHighlightsHints === "function") {
        this.teardownHighlightsHints();
      }
    } catch (error) {
      // Best-effort during unload.
    }
    if (this.activeImageZoomModal) {
      try {
        this.activeImageZoomModal.close();
      } catch (_error) {
        this.activeImageZoomModal = null;
      }
      this.activeImageZoomModal = null;
    }
    this.successorPickerUnavailable = true;
    this.dropReviewWalkLanding();
    try {
      this.closeSuccessorPickerForUnload();
    } catch (_error) {
      this.activeSuccessorPicker = null;
      this.reviewSuccessorGestureOwner = null;
      this.reviewSuccessorWalkHold = null;
    }
    if (this.reviewJournalRetryTimer !== null) {
      clearTimeout(this.reviewJournalRetryTimer);
      this.reviewJournalRetryTimer = null;
    }
    this.reviewJournalDraining = false;
    this.reviewJournalBurst = false;
    this.reviewJournalDropWarned = false;
    this.linkPickerRequestToken = (this.linkPickerRequestToken || 0) + 1;
    if (this.activeBulletPropertyPicker) {
      try {
        this.activeBulletPropertyPicker.close();
      } catch (_error) {
        this.activeBulletPropertyPicker = null;
      }
    }
    // Inbox routing lifetime: unloading nav while a route is pending
    // cancels that route immediately, restoring/releasing its modal state
    // and clearing the shared destination-picker guard.
    if (this.activeTaskMoveDestinationPicker) {
      try {
        const active = this.activeTaskMoveDestinationPicker;
        if (active && typeof active.settleRoute === "function") {
          try {
            active.close();
          } catch (cancelError) {
            try {
              active.settleRoute({ kind: "cancel" });
            } catch (ignoredError) {
              // Cancel is best-effort during unload.
            }
          }
        } else if (active && typeof active.close === "function") {
          try {
            active.close();
          } catch (ignoredError) {
            // Close is best-effort during unload.
          }
        }
      } catch (_error) {
        // Cancellation never blocks unload.
      }
      this.activeTaskMoveDestinationPicker = null;
    }
    // Drop the decision-card capability first so ledger-tools marks stop
    // promising a leaf the moment this plugin unloads (mixed-version and
    // disable/enable sessions degrade to counting pips without a reset).
    try {
      this.activeFreshnessDecayCard = null;
      this.api = createDependencyNavApi(null);
    } catch (error) {
      // Best effort: Obsidian is tearing down.
    }
    this.cleanupVimJumpHistoryMappings();
    if (this.vimJumpHistory) {
      clearVimJumpHistory(this.vimJumpHistory);
    }
    this.cancelPendingTaskMoveJump();
    this.cancelPendingVimJumpDestination();
    this.laneWalkAnchor = null;
    this.laneWalkChain = Promise.resolve();
    this.laneWalkNotice = null;
    try {
      if (this.todayWalkNotice && typeof this.todayWalkNotice.hide === "function") {
        this.todayWalkNotice.hide();
      }
      this.todayWalkNotice = null;
    } catch (_error) {
      // A lingering walk notice never blocks plugin unload.
    }
    this.todayWalkAnchor = null;
    this.todayWalkChain = Promise.resolve();
    this.teardownAgentWalk();
    try {
      if (typeof this.teardownWindowPrefix === "function") this.teardownWindowPrefix();
    } catch (_error) {
      // Best-effort during unload; a leaked scope would be worse than a throw.
    }
    try {
      if (typeof this.teardownSectionMapController === "function") {
        this.teardownSectionMapController();
      }
    } catch (_error) {
      // Best-effort during unload; leaked timers would be worse than a throw.
    }
  }
}
