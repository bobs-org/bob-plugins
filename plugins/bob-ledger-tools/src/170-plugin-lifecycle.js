class BobLedgerToolsPlugin extends Plugin {
  onload() {
    setIdeaNoteApp(this.app);
    this.burstRefreshWasTornDown = false;
    this.taskSettleInstallPendingLifecycle();
    this.initializeRelationIndex();
    this.vimMappingsRegistered = false;
    this.pendingCenterDeferred = null;
    this.dailyLocations = new Map();
    this.dailyNavigationActionId = 0;
    this.dailyLocationRestoreToken = 0;
    this.pendingDailyLocationRestoreDeferred = null;
    this.pendingDailyLocationRestorePath = null;
    this.pendingDailyLocationCaptureDeferred = null;
    this.activeDailyScrollDOM = null;
    this.activeDailyScrollHandler = null;
    this.isRestoringDailyLocation = false;
    // Task freshness (api v3, freshness namespace v8): memoized
    // tiered review queue plus status bar.
    this.freshnessMemo = null;
    this.freshnessSliceJob = null;
    this.freshnessSliceTimer = null;
    this.freshnessSliceScheduled = false;
    this.freshnessMemoLastPublishedKey = null;
    this.burstRefreshActiveLane = null;
    this.freshnessFrontGen = 0;
    this.freshnessMailGen = 0;
    this.freshnessAgentGen = 0;
    this.freshnessReloadOwed = false;
    this.freshnessNoteCache = new Map();
    this.freshnessNoteCacheGen = 0;
    this.freshnessIdentityFacts = new Map();
    this.freshnessNoteCacheEpoch = null;
    // Each note's place in today's walk (`{ dateText, configKey, places }`).
    this.freshnessNotePlaces = null;
    this.blockMarksEnabled = true;
    // Freshness config snapshot cache (`{ path, statKey, checkedAt,
    // config, invalid }`): the file is stat-checked at most once per
    // 60-second tick and reparsed only on change.
    this.freshnessConfigCache = null;
    // Tasks cache generation observed by this plugin: bumped on every
    // `obsidian-tasks-plugin:cache-update`, so a cache update that
    // reuses the same array object still invalidates the memo.
    this.freshnessTasksGen = 0;
    // Per-note Ready cap (api.noteReady v1): memoized snapshot plus the
    // per-path eligibility fingerprints (`{ fingerprint, entry }`) and
    // their generation. The generation bumps only when a fingerprint
    // changes, so the snapshot rebuilds only then.
    this.noteReadyMemo = null;
    this.noteReadyFrontGen = 0;
    this.noteReadyFrontByPath = new Map();
    // Eligibility is built once (or when marked dirty), then maintained
    // incrementally. Vault create/delete/rename events are ignored until
    // layout ready so Obsidian's startup scan cannot storm the snapshot.
    this.noteReadyEligibilityReady = false;
    this.noteReadyEligibilityDirty = false;
    this.noteReadyEligibilityEntriesCache = null;
    this.noteReadyEligibilityEntriesGen = -1;
    this.noteReadyResolvedSeen = false;
    // Shared NEW/ROTTEN review chips (dashboard and rotten summary use
    // the same live models). Mirrors `readyWidgets` below.
    this.reviewWidgets = new Set();
    this.reviewRefreshTimer = null;
    this.freshnessFrontValues = new Map();
    this.freshnessStatusTimer = null;
    this.freshnessFooterContextTimer = null;
    this.freshnessStatusEl = null;
    this.freshnessFooterParts = null;
    this.freshnessFooterObserver = null;
    this.freshnessFooterClickBound = null;
    this.freshnessFooterPaintKey = "";
    this.freshnessFooterLastView = null;
    // Freshness marks (mark-surfaces): session toggle plus a
    // filesystem-free cached snapshot refreshed on the status bar paths.
    this.freshnessMarksEnabled = true;
    this.freshnessMarkSnapshot = null;
    this.freshnessMarksTimer = null;
    // Dependency chips (bob-cli-3n chips): session toggle; the
    // Tasks-memo index lives on the freshness memo itself.
    this.dependencyChipsEnabled = true;
    this.dependencyChipsTimer = null;
    // Task tag marks (task-tag-marks): session toggle; Tasks query
    // results are CSS-only, so there is no snapshot cache.
    this.taskTagMarksEnabled = true;
    // Priority marks (bob-cli-4p ledger-marks): session toggle plus
    // a cached priority-ladder snapshot.
    this.priorityMarksEnabled = true;
    this.priorityLadderCache = null;
    // Task date marks (bob-cli-53 date-marks): session toggle plus the
    // local day last seen by the midnight rollover.
    this.dateMarksEnabled = true;
    this.dateMarksDay = null;
    // Task Link In Progress marks (bob-cli-56 progress-marks):
    // session toggle, optimistic hint map (`path\0blockId` →
    // `{ status, expiresAt }`), the last build's target paths for
    // the metadataCache `changed` handler, the debounced refresh
    // timer, and the daily path last seen by the midnight rollover.
    this.progressMarksEnabled = true;
    this.progressMarkHints = new Map();
    this.progressMarkLastTargets = new Set();
    this.progressMarksTimer = null;
    this.progressMarksDay = null;
    // Unblocked hand-off glyph (bob-cli-5w ledger_glyph): session
    // toggle, the debounced refresh timer, and the daily path last
    // seen by the midnight rollover.
    this.unblockedGlyphEnabled = true;
    this.unblockedGlyphTimer = null;
    this.unblockedGlyphDay = null;
    // Today marks are session-only and remain hidden until the Today
    // cache is ready for the current local day.
    this.todayMarksEnabled = true;
    this.todayMarksTimer = null;
    this.todayJumpInFlight = false;
    // Task theme marks + ledger tint gate (both default on).
    this.taskThemeMarksEnabled = true;
    this.pomodoroThemeColorsEnabled = true;
    this.calendarEventsPaintEnabled = true;
    this.gcalSyncOnCreateEnabled = true;

    this.addCommand({
      id: "expand-ledger-time-range-snippet",
      name: "Expand Bob snippet",
      editorCallback: (editor, view) => {
        const path = view && view.file && typeof view.file.path === "string" ? view.file.path : "";
        if (view instanceof MarkdownView && this.expandEditorSnippetWithGapNotePrompt(editor, null, { path }, view)) {
          return;
        }

        new Notice("No Bob snippet at cursor");
      },
    });

    this.addCommand({
      id: "open-today-daily-note",
      name: "Open today's daily note",
      callback: async () => {
        const view = await openTodayDailyNote(this.app);
        if (!view) {
          new Notice("Could not open daily note");
        }
      },
    });

    this.addCommand({
      id: "jump-to-current-pomodoro",
      name: "Jump to current Pomodoro line",
      hotkeys: [{ modifiers: ["Ctrl"], key: "9" }],
      callback: () => {
        const view = getActiveMarkdownView(this.app);
        if (!view || !view.editor) {
          return this.openDailyFallbackFromCommand();
        }
        return this.jumpToCurrentPomodoro(view.editor);
      },
    });

    this.addCommand({
      id: "note-gap",
      name: "Gap Notes: note a gap",
      hotkeys: [{ modifiers: ["Alt"], key: "G" }],
      editorCallback: (editor, view) => {
        void this.openGapNotePickerCommand(editor, view);
      },
    });

    this.registerEditorExtension(
      Prec.highest(
        keymap.of([
          {
            key: "Tab",
            run: (cmView) => this.expandFromActiveEditor(cmView),
          },
        ]),
      ),
    );

    if (
      EditorView &&
      EditorView.updateListener &&
      typeof EditorView.updateListener.of === "function"
    ) {
      this.registerEditorExtension(
        EditorView.updateListener.of((update) =>
          this.trackDailyLocationUpdate(update),
        ),
      );
      this.registerEditorExtension(
        EditorView.updateListener.of((update) =>
          this.trackFreshnessFooterUpdate(update),
        ),
      );
      this.registerEditorExtension(
        EditorView.updateListener.of((update) => {
          if (update && update.docChanged) this.scheduleRelationIndexOverlayRefresh();
        }),
      );
      // Inert until a property card mounts in a Live Preview title slot.
      this.registerEditorExtension(propertyCardTitleSlotEditorExtension());
    }

    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.on === "function") {
      this.registerEvent(
        workspace.on("active-leaf-change", () =>
          this.handleActiveDailyViewChange(),
        ),
      );
      this.registerEvent(
        workspace.on("file-open", () => this.handleActiveDailyViewChange()),
      );
    }

    // Live plan budget: a ```bob-plan block plus the versioned `api` the dash
    // and the other plugins call instead of re-implementing docs/plan.md.
    this.planBlockViews = new Set();
    this.planBlockRerenderTimer = null;
    // Shared READY backlog widgets (daily `bob-plan` chips and dashboard
    // `renderReadyBadge` anchors). Reuses one batch state so reopening a
    // note never accumulates widgets, listeners, or timers.
    this.readyWidgets = new Set();
    this.readyRefreshTimer = null;
    this.readyLastCapsKey = null;
    this.readyLastDay = null;
    this.dashboardLaneWidgets = new Set();
    this.dashboardLaneRefreshTimer = null;
    // Per-note Ready cap views (ledger-views): dash CROWDED chips,
    // `bob-ready-notes` blocks, and `## Tasks` heading chips (Live
    // Preview plus Reading view).
    this.crowdedWidgets = new Set();
    this.crowdedRefreshTimer = null;
    // Dashboard collections (dashboardCollections v1): Browse-row
    // PROJECTS / REFERENCES chips. One shared widget set keyed by
    // owning component and kind, one debounced refresh, async Base
    // contracts outside the synchronous snapshot.
    this.dashboardCollectionWidgets = new Set();
    this.dashboardCollectionsRefreshTimer = null;
    this.dashboardCollectionsBase = null;
    this.dashboardCollectionsBaseKey = null;
    this.dashboardCollectionsBaseToken = 0;
    this.readyNotesViews = new Set();
    this.readyNotesRefreshTimer = null;
    this.noteReadyReadingWidgets = new Set();
    this.noteReadyHeadingsRefreshTimer = null;
    this.liveWidgetRefreshTimer = null;
    this.planPaintGen = 0;
    this.planPaintGens = new Map();
    // Synchronous daily-note cache; api never awaits it, and it starts false.
    this.todayCache = emptyTodayCache();
    this.todayCacheGen = 0;
    // Sibling snoozed planned-today cache (Asleep/Due/Blocked rows in
    // today's Snoozed section); api never awaits it either.
    this.snoozedCache = emptySnoozedCache();
    this.snoozedCacheGen = 0;
    this.snoozedEnteredAt = new Map();
    this.snoozedRevalidateAt = 0;
    this.snoozedRefreshTimer = null;
    this.snoozeWakeLastAttemptMinute = "";
    this.snoozeWakeInFlight = false;
    this.snoozeWakeDisabled = false;
    this.snoozeWakeUnloaded = false;
    this.snoozeWakeGeneration = 0;
    this.laneWalkMemo = null;
    this.todayWalkMemo = null;
    this.resetAgentWalk();
    this.resetTaskAgents();
    this.resetAgentWaits();
    this.resetAgentToday();
    this.todayEnteredAt = new Map();
    this.todayRevalidateAt = 0;
    this.statsAppendQueue = Promise.resolve();
    this.api = Object.freeze({
      version: 3,
      taskSettle: this.taskSettleApi(),
      caps: () => loadPlanCaps().caps,
      planBudget: (options = {}) => this.planBudgetForCallers(options),
      todayKeys: () => this.todayKeys(),
      isToday: (task) => this.isTodayTask(task),
      todayRank: (task) => this.todayRankOfTask(task),
      // Planned-today exclusion set (`docs/plan.md`, "Snoozed forecast"):
      // true for today's live-or-blocked Snoozed rows only. Additive:
      // `isToday` keeps its ledger-derived meaning.
      isSnoozedToday: (task) => this.isSnoozedTodayTask(task),
      isPlannedToday: (task) => this.isPlannedTodayTask(task),
      snoozed: Object.freeze({
        version: 1,
        rows: () => this.snoozedRows(),
        plannedKeys: () => this.snoozedPlannedKeys(),
        nextWakeAt: () => this.snoozedNextWakeAt(),
        ready: (now) => this.isSnoozedCacheReady(now),
      }),
      // Read-only Snooze Card facts (snoozeFacts namespace v1): Bob-zone
      // date/time, today's parsed Events, the active Snoozed row for an
      // identity, and on-clock plan counts. Additive: top-level api stays
      // v3. Every member is synchronous and never throws.
      snoozeFacts: createSnoozeFactsApi(this),
      nextBudget: () => {
        const { caps } = loadPlanCaps();
        return laneBudgetFromTasks(
          planBlockTasks(this.app) || [],
          new Date(),
          caps,
          "next",
        );
      },
      pendingBudget: () => {
        const { caps } = loadPlanCaps();
        return laneBudgetFromTasks(
          planBlockTasks(this.app) || [],
          new Date(),
          caps,
          "pending",
          (task) => this.reviewLaneGroup(task),
        );
      },
      // REVIEW lane (`180c`): `[/]` tasks whose linked agent waits on Bryan.
      // `isInReview` reads the line text of any `{ originalMarkdown, path }`.
      isInReview: (task) => this.reviewLaneGroup(task) !== null,
      reviewBudget: () => this.reviewBudget(),
      dashboardLaneBudget: (lane) => this.dashboardLaneBudget(lane),
      laneWalk: this.laneWalkApi(),
      todayWalk: this.todayWalkApi(),
      agentWalk: this.agentWalkApi(),
      agentStops: this.agentStopsApi(),
      taskAgents: this.taskAgentsApi(),
      agentWaits: this.agentWaitsApi(),
      agentToday: this.agentTodayApi(),
      machineCapacity: this.machineCapacityApi(),
      renderDashboardLaneBadge: (parent, options = {}) =>
        this.renderDashboardLaneBadge(parent, options),
      readyBudget: () => this.readyBudget(),
      renderReadyBadge: (parent, options = {}) =>
        this.renderReadyBadge(parent, options),
      renderReviewChip: (parent, options = {}) =>
        this.renderReviewChip(parent, options),
      // Review journal writer (stats namespace v1) plus the Stats page
      // data path (v2 adds `fetch` and `bobPath`). `host()` is the v1
      // sanitizer; appends one validated answer event. Additive: api stays v3.
      stats: Object.freeze({
        version: 2,
        append: (event) => this.apiStatsAppend(event),
        host: () => this.apiStatsHost(),
        fetch: (options) => this.apiStatsFetch(options),
        bobPath: () => this.apiStatsBobPath(),
      }),
      pomodoroClock: this.pomodoroClockApi(),
      gmailArchiveCloseNotice: Object.freeze({ version: 1, showForTask: (task) => gmailEventsShowCloseNotice(this, task) }),
      // Themes namespace v1: cached history, sync hue/history/near-duplicate
      // mirrors, journal writers. Unavailable on mobile. Additive: api stays v3.
      themes: this.pomodoroThemesApi(),
      // Task tag catalog (taskTags namespace v1): cached `bob tags`
      // report plus the effective-clock resolver for the Task Card Tags
      // stage. Additive: the top-level api stays v3.
      taskTags: this.taskTagsApi(),
      // Task TODO detector (taskTodos namespace v1): per-task records for a
      // note's text, or null when the scan failed. Additive: api stays v3.
      taskTodos: this.taskTodosApi(),
      // Read-only phrase history from bob-cli plus a per-session write overlay.
      // Additive: the top-level api stays v3.
      logs: this.logHistoryApi(),
      // Gap Note card (gapNotes namespace v1): open the note card for a
      // bob offer or an explicit date+pin, with once-per-session `bob gaps`
      // feature detection. Additive: the top-level api stays v3.
      gapNotes: this.gapNotesApi(),
      // Took card v1 renders a provisional Today/ribbon snapshot and merges
      // Bob's dry-run past_record offer when the caller receives it. Additive
      // `snapshot()` is the lossless daily path/day/text used for eligibility.
      took: this.tookCardApi(),
      // Answer Card v3 confirms a question's answer and root, then files the
      // record through bob, or plans its close without one. Additive: the
      // top-level api stays v3.
      answers: this.answerCardApi(),
      periodNotes: this.periodNotesApi(), navGroups: this.navGroupsApi(), bank: this.bankApi(), bankWalk: this.bankWalkApi(),
      // Work badge tones (workBadges namespace v2 adds the magenta exact-cap
      // tone): shared count-to-limit colors for TODAY, REVIEW, PENDING, NEXT, and READY.
      // Additive: top-level api stays v3. Every member is synchronous
      // and never throws.
      workBadges: Object.freeze({
        version: 2,
        tone: (count, cap) => {
          try {
            return workBadgeTone(count, cap);
          } catch (error) {
            return null;
          }
        },
        todayTone: (budget) => {
          try {
            return todayBadgeTone(budget);
          } catch (error) {
            return null;
          }
        },
      }),
      // Task freshness (v13 `perRungDecay` + lane `decide` + `isToday`; v9 adds the
      // renamed the `returned` tier to `tickler`; v7 added checklist
      // tiers to the same read-time
      // queue without changing buckets or stamps; date-independent
      // decide/config, counting, and `keepLine` remain available from
      // v5. Tiered walk PRE → GMAIL → NEW → PROJECTS → REVIEW → REF → PENDING →
      // NEXT → RECURRING → TICKLER → ROTTEN → POST with daily
      // lane review; `state`/`bucket`/`counts`/`config` keep the rotten
      // vocabulary; the removed `stale_daily_budget` key still parses
      // for one release with a deprecation lint. Keep streaks
      // (`keeps`, `decay`, `decide`) mirror `docs/freshness.md`
      // §§2a/4/7/11-12; `keepLine` is the sole increment helper and
      // every generic stamper clears. Tracker review rides the same
      // namespace with the explicit `trackerReview` capability: tracker
      // rows use the ordinary predicate, and a `#hide` tag hides them
      // like any task. Visible `^prj` rows use the ordinary
      // predicate, and the PROJECTS tier walks with `projectsDue`;
      // references use ordinary freshness and review groups.
      // Namespace v14 adds checklistStages, stage fields on PRE/POST
      // queue entries, and preStages/postStages in config(). v15 adds
      // GMAIL: due email tasks walk together before NEW, and every queue
      // entry has `baseTier` (the group its answers follow) and `mail`
      // (null outside GMAIL). v16 adds REVIEW, machine name `in_review`: due
      // PENDING rows whose agent waits walk before the rest of PENDING, with
      // `agent` and `linkCh` (null outside REVIEW). v17 adds REF: due
      // reading tasks that GMAIL and REVIEW leave walk after REVIEW, each
      // still answered by its `baseTier`. All members are synchronous and
      // never throw; top-level api stays v3.
      freshness: Object.freeze({
        version: 17,
        refTier: true,
        inReviewTier: true,
        gmailTier: true,
        trackerReview: true,
        checklistTiers: true,
        checklistStages: true,
        recurringTier: true,
        perRungDecay: true,
        config: () => this.apiFreshnessConfig(),
        stampLine: (line, dateText) =>
          this.apiFreshnessStampLine(line, dateText),
        setRefreshLine: (line, days, dateText) =>
          this.apiFreshnessSetRefreshLine(line, days, dateText),
        keepLine: (line, dateText, options) =>
          this.apiFreshnessKeepLine(line, dateText, options),
        markUnblockedLine: (line, options) =>
          this.apiFreshnessMarkUnblockedLine(line, options),
        state: (task) => this.apiFreshnessState(task),
        returnedBy: (task) => this.apiFreshnessReturnedBy(task),
        bucket: (task) => this.apiFreshnessBucket(task),
        reviewModel: () => this.freshnessReviewModel(),
        isDue: (task) => this.apiFreshnessIsDue(task),
        tier: (task) => this.apiFreshnessTier(task),
        rank: (task) => this.apiFreshnessRank(task),
        intervalFor: (task) => this.apiFreshnessIntervalFor(task),
        intervalForLine: (line, noteRefreshRaw) =>
          this.apiFreshnessIntervalForLine(line, noteRefreshRaw),
        queue: () => this.apiFreshnessQueue(),
        counts: () => this.apiFreshnessCounts(),
        isToday: (ref) => this.apiFreshnessIsToday(ref),
        lints: () => this.apiFreshnessLints(),
        reviewEntryView: (entry, viewOptions) =>
          this.apiFreshnessReviewEntryView(entry, viewOptions),
      }),
      // Per-note Ready cap (`docs/plan.md`, "Ready cap per note" in
      // bob-cli): read-only lane counts per area/project note against
      // the per-note cap. Top-level api stays v3 (additive). Every
      // member is synchronous and never throws: guard calls with
      // try/catch as well as optional chaining.
      noteReady: Object.freeze({
        version: 1,
        snapshot: (now) => this.apiNoteReadySnapshot(now),
        forNote: (path) => this.apiNoteReadyForNote(path),
        counted: (task) => this.apiNoteReadyCounted(task),
        inCrowdedNote: (task) => this.apiNoteReadyInCrowdedNote(task),
        groupLabel: (task) => this.apiNoteReadyGroupLabel(task),
        renderCrowdedChip: (host, options = {}) =>
          this.renderCrowdedChip(host, options),
      }),
      // Dashboard collections (dashboardCollections namespace v1):
      // live PROJECTS / REFERENCES badges. Additive: top-level api
      // stays v3. Every member is synchronous and never throws: guard
      // calls with try/catch as well as optional chaining.
      dashboardCollections: Object.freeze({
        version: DASHBOARD_COLLECTIONS_VERSION,
        snapshot: () => this.dashboardCollectionsSnapshot(),
        renderChip: (host, options = {}) =>
          this.dashboardCollectionsRenderChip(host, options),
      }),
      // Task priority marks (bob-cli-4p ledger-marks, priorityMarks
      // namespace v1): display-only signal-bar glyphs for canonical
      // `[priority:: …]` fields, per the `### Priority marks`
      // display contract in bob-cli `docs/projects.md`. Additive:
      // top-level api stays v3. Every member is synchronous and
      // never throws: guard calls with try/catch as well as
      // optional chaining.
      priorityMarks: this.priorityMarksApi(),
      // Blocked-reason classifier (bob-cli `docs/blocked-marks.md`), api v1.
      // This phase exposes only the pure model; rendering lands separately.
      blockMarks: this.blockMarksApi(),
      // Task date marks (bob-cli-53 date-marks, dateMarks namespace
      // v1): display-only calendar-label glyphs for the canonical
      // `created` / `scheduled` / `completion` / `cancelled` dates,
      // per the `docs/date-marks.md` display contract in bob-cli.
      // Additive: top-level api stays v3. Every member is
      // synchronous and never throws: guard calls with try/catch as
      // well as optional chaining.
      dateMarks: this.dateMarksApi(),
      // Task birth and close minutes (taskInstants namespace v1): the
      // `created_at` / `closed_at` resolver plus place/remove helpers, per
      // bob-cli `docs/task-instants.md`. Additive: top-level api stays v3.
      // Every member is synchronous and never throws.
      taskInstants: createTaskInstantsApi(),
      // Requirement birth minutes (reqInstants namespace v1): the req-mode
      // `created_at` resolver, placer, remover, semantic-text peel, and
      // write gate, per bob-cli `docs/task-instants.md` §Requirements.
      // Additive: top-level api stays v3. Every member is synchronous and
      // never throws.
      reqInstants: createReqInstantsApi(),
      // Task Link In Progress marks (progressMarks v1, additive: api stays
      // v3): display-only half-ring marks before In Progress Task Links
      // under today's open Pomodoros. Every member is synchronous and
      // never throws: guard calls with try/catch as well as optional chaining.
      progressMarks: this.progressMarksApi(),
      // Unblocked hand-off glyph (bob-cli-5w ledger_glyph,
      // unblockedGlyph namespace v1): a display-only read-time `🔓`
      // after live Task Links under today's open Pomodoros whose
      // task had a prerequisite completed today. Additive:
      // top-level api stays v3. Every member is synchronous and
      // never throws: guard calls with try/catch as well as
      // optional chaining.
      unblockedGlyph: this.unblockedGlyphApi(),
      // Live source-authoritative task relations. The namespace is additive;
      // the root api stays v3 while this index evolves under its own v1.
      relationIndex: this.relationIndexApi(),
      relationLabels: this.relationLabelsApi(),
      // Pure recurrence rules and occurrence planners; independently
      // versioned so close surfaces can share one byte-producing contract.
      taskRecur: createTaskRecurApi(this),
      taskDemote: this.taskDemoteApi(),
      taskMerge: this.taskMergeApi(), // v1: Links-stage merge preview/apply
      closeAfter: this.closeAfterApi(),
      taskRelate: this.taskRelateApi(), // v1: moving cancel/complete preview/apply
      refReparent: this.refReparentApi(), // v1: callable bob ref reparent + residence model
      openRefReparent: Object.assign( // shared reference home picker for every entry point
        (notePath, options) => {
          try {
            return this.refReparentOpenPicker(notePath, options);
          } catch (_) {
            return false;
          }
        },
        { version: REF_REPARENT_PICKER_API_VERSION },
      ),
      projectLifecycle: this.projectLifecycleApi(), // v1: bob-owned project lifecycle
      notebooks: this.notebooksApi(), // v1: bob notebooks create
      attachments: this.attachmentsApi(),
      captureDraft: this.captureDraftApi(),
      snapshots: this.snapshotServiceApi(), // v1: shared SnapshotService (`bob snapshots`)
      landingHold: this.landingHoldApi(), // v1: refresh lanes wait while a walk lands
    });
    try {
      this.taskRelateWarmCapability();
    } catch (_error) {
      // Capability probe is best-effort at load.
    }
    if (typeof this.registerMarkdownCodeBlockProcessor === "function") {
      this.registerMarkdownCodeBlockProcessor("bob-plan", (source, el, ctx) =>
        this.renderPlanBlock(el, ctx),
      );
      this.registerMarkdownCodeBlockProcessor(
        "bob-ready-notes",
        (source, el, ctx) => this.renderReadyNotesBlock(el, ctx),
      );
    }
    try {
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor(
          (el, ctx) => this.renderNoteReadyHeadingInReading(el, ctx),
          50,
        );
      }
    } catch (error) {
      // Reading heading chips are best-effort.
    }
    try {
      const headingExtension = this.createNoteReadyHeadingExtension();
      if (
        headingExtension &&
        typeof this.registerEditorExtension === "function"
      ) {
        this.registerEditorExtension(headingExtension);
      }
    } catch (error) {
      // Live Preview heading chips are best-effort.
    }
    const metadataCache = this.app && this.app.metadataCache;
    if (metadataCache && typeof metadataCache.on === "function") {
      this.registerEvent(
        metadataCache.on("changed", (file, data) => {
          this.schedulePlanBlockRerender();
          this.refreshTodayCacheForChangedFile(file, data);
          this.refreshSnoozedCacheForChangedFile(file, data);
          this.refreshFreshnessForChangedFile(file, data);
          this.refreshNoteReadyForChangedFile(file);
          this.refreshProgressMarksForChangedFile(file);
          this.refreshUnblockedGlyphForChangedFile(file);
          this.scheduleDashboardCollectionsRefresh();
          try {
            const path = file && typeof file.path === "string" ? file.path : "";
            if (/(^|\/)(projects\.base|refs\.base)$/.test(path)) {
              void this.dashboardCollectionsEnsureBaseContracts();
            }
          } catch (error) {
            // Best-effort Base reload only.
          }
        }),
      );
      this.registerEvent(
        metadataCache.on("deleted", (file) => {
          this.refreshNoteReadyForDeletedPath(file && file.path);
          if (file && this.snoozedAffectsPath(file.path)) {
            this.scheduleSnoozedRefresh(new Date());
          }
          this.scheduleDashboardCollectionsRefresh();
        }),
      );
      this.registerEvent(
        metadataCache.on("resolved", () => {
          this.refreshTodayCacheFromDaily();
          this.scheduleSnoozedRefresh(new Date());
          this.scheduleDashboardCollectionsRefresh();
          if (!this.noteReadyResolvedSeen) {
            this.noteReadyResolvedSeen = true;
            this.noteReadyEligibilityDirty = true;
          }
          try {
            void this.dashboardCollectionsEnsureBaseContracts();
          } catch (error) {
            // Best-effort Base reload only.
          }
        }),
      );
    }
    const vault = this.app && this.app.vault;
    if (vault && typeof vault.on === "function") {
      for (const event of ["create", "delete", "rename"]) {
        this.registerEvent(
          vault.on(event, (file) => this.refreshTodayCacheForVaultEvent(file)),
        );
      }
      for (const event of ["create", "delete", "rename"]) {
        this.registerEvent(
          vault.on(event, (file, oldPath) =>
            this.refreshSnoozedCacheForVaultEvent(file, oldPath),
          ),
        );
      }
      for (const event of ["create", "modify", "delete", "rename"]) {
        this.registerEvent(
          vault.on(event, (file, oldPath) =>
            this.refreshPomodoroThemesForVaultEvent(event, file, oldPath),
          ),
        );
      }
      for (const event of ["create", "delete", "rename"]) {
        this.registerEvent(
          vault.on(event, (file, oldPath) =>
            this.refreshNoteReadyForVaultEvent(event, file, oldPath),
          ),
        );
      }
      for (const event of ["create", "delete", "rename", "modify"]) {
        this.registerEvent(
          vault.on(event, (file, oldPath) =>
            this.refreshDashboardCollectionsForFileEvent(file, oldPath),
          ),
        );
      }
    }
    try {
      if (typeof this.setupMinuteTicker === "function") this.setupMinuteTicker();
    } catch (error) {
      // Ticker setup is best-effort; subscriptions below no-op without it.
    }
    // Focus/visibility restoration is owned by the shared minute ticker
    // (setupMinuteTicker): it runs one immediate catch-up on restoration
    // and schedules the next minute. No direct focus/visibility handlers
    // here so restoration cannot double-fire.
    try {
      void this.dashboardCollectionsEnsureBaseContracts();
    } catch (error) {
      // Base contracts load asynchronously; the snapshot stays
      // unavailable until they resolve.
    }
    try {
      if (typeof this.subscribeMinuteTick === "function") {
        // Local-midnight rollover: rebuild once the daily path changes.
        // The same minute tick picks up a changed `max_ready` (or day)
        // within 60 seconds without a plugin reload or a per-badge poller,
        // and refreshes READY even when no daily note exists and the Today
        // key set remains empty. One shared time per tick keeps every lane
        // in agreement across a minute/day boundary.
        this.subscribeMinuteTick("lifecycle-minute", (now) => {
          this.lifecycleMinuteTick(now);
        });
      }
    } catch (error) {
      // Minute subscription is best-effort.
    }
    const planWorkspace = this.app && this.app.workspace;
    if (planWorkspace && typeof planWorkspace.on === "function") {
      // The vault runs Tasks 8.4.0, which fires this on every cache update.
      // A Ready task being linked or unlinked from Today refreshes both
      // badges even if its checkbox has not yet reconciled.
      this.registerEvent(
        planWorkspace.on("obsidian-tasks-plugin:cache-update", () => {
          // Tasks can refill the same array object at the same length.
          // Discard path-filter results before any memo observes that array.
          invalidatePlanBlockTasksConflictCache();
          // Bump the observed Tasks generation first: a cache update
          // may reuse the same array object, and the freshness memo
          // must still rebuild on the next read.
          this.freshnessTasksGen = (this.freshnessTasksGen || 0) + 1;
          try {
            if (typeof this.freshnessRequestBackgroundMemo === "function") {
              this.freshnessRequestBackgroundMemo();
            }
          } catch (error) {
            // Slice preparation is best-effort; the next ensure rebuilds.
          }
          // Target task edits arrive through the Tasks cache: a status
          // or identity change can move a row into or out of the
          // snoozed exclusion set without touching the daily note.
          this.scheduleSnoozedRefresh(new Date());
          this.schedulePlanBlockRerender();
          this.scheduleLiveWidgetRefresh();
        }),
      );
    }
    const tasksPluginLoaded = Boolean(
      this.app &&
        this.app.plugins &&
        this.app.plugins.plugins &&
        this.app.plugins.plugins["obsidian-tasks-plugin"],
    );
    if (
      !tasksPluginLoaded &&
      typeof this.registerInterval === "function" &&
      typeof window !== "undefined" &&
      typeof window.setInterval === "function"
    ) {
      // Poll only when the Tasks plugin is not loaded; otherwise the
      // cache-update event above keeps the blocks fresh.
      this.registerInterval(
        window.setInterval(() => this.rerenderPlanBlocks(), 5000),
      );
    }

    this.app.workspace.onLayoutReady(() => {
      if (this.burstRefreshWasTornDown) return;
      this.burstRefreshWasTornDown = false;
      this.setupBurstRefreshCoordinator();
      this.noteReadyEligibilityDirty = true;
      this.refreshDailyScrollCaptureTarget();
      this.captureActiveDailyLocation();
      this.refreshTodayCacheFromDaily();
      void this.refreshSnoozedCacheFromDaily();
      try {
        if (typeof this.pomodoroThemesWarmPersisted === "function") {
          void this.pomodoroThemesWarmPersisted();
        }
      } catch (error) {}
      try {
        void this.refreshPomodoroThemesJournal("startup");
      } catch (error) {}
      this.schedulePomodoroThemesFetch("startup");
      this.scheduleLogHistoryPrefetch();
      // Obsidian replays vault create for every existing file before layout-ready, so relation listeners must register after it, and the scan covers the files that exist at startup.
      this.setupRelationIndex();
      this.startRelationIndexScan();
      if (this.registerVimMappings()) {
        return;
      }

      const ref = this.app.workspace.on("active-leaf-change", () => {
        if (this.registerVimMappings()) {
          this.app.workspace.offref(ref);
        }
      });
      this.registerEvent(ref);
    });

    try {
      this.setupFreshnessNoteCacheInvalidation();
    } catch (error) {
      // Note-cache listeners are best-effort; Tasks generation still rebuilds.
    }
    this.setupAgentWalk();
    try {
      this.setupAgentEditSync();
    } catch (_error) {
      // Without it, the regular sync still sends every edit.
    }
    this.setupTaskSettleConfig();
    this.setupReviewRows();

    this.setupStatusBarItems();
    this.scheduleFreshnessStatusBar();
    this.setupMarkFamilies();
    this.setupPomodoroHomeChips();
    this.setupTaskThemeMarks();
    this.setupPomodoroThemeChips();
    this.setupGcalEvents();
    try {
      if (typeof this.setupNavGroups === "function") this.setupNavGroups();
    } catch (_error) {
      // The nav-groups cache is best-effort.
    }
    this.setupUnblockedGlyph();
    this.setupFreesMarks();
    this.scheduleFreshnessMarksRefresh();
    this.setupDependencyChips();
    this.scheduleDependencyChipsRefresh();
    this.setupStatsBlock();
    this.setupReadingBoardData();
    this.setupWorkspaceScrollGuard();
    this.setupNotebookData(); this.setupAlbumData(); this.setupSnapshotService(); this.setupProjectsData(); this.setupAreasData(); this.setupBankData(); this.setupBankActions(); this.setupBankWalk();
    this.setupBankCards(); this.setupBankBadge(); this.setupBankMarks(); this.setupBankFlagging(); this.setupBankSetup(); this.setupBankSetupCard(); this.setupSchemaDoubleEquals?.();
    this.setupNotebookCatalog(); this.setupAlbumCatalog(); this.setupProjectsCatalog(); this.setupAreasCatalog(); this.setupAlbumRecords(); this.setupNotebookHeader(); this.setupAlbumHeader(); this.setupHomeCard(); this.setupProseNoteCard?.(); this.setupRecordSheet?.(); this.setupIntentionCard?.(); this.setupIntentionUpdate?.(); this.setupIntentionCardEditor?.(); this.setupIntentionCardNavigation?.(); this.setupRecordUpdate?.(); this.setupPropertyUpdate?.(); this.setupRecordCard?.(); this.setupBeatsSheet?.(); this.setupAlignSheet?.(); this.setupSnapshotSheet?.(); this.setupPropertyEditorEntrypoints?.(); this.setupPropertyEditorSettingsEntrypoints?.(); this.setupPropertyCapabilityRouting?.(); this.setupSubscriptionSurfaces(); this.setupAlbumSchemaEntrypoints?.(); this.setupAlbumYamlExcursion?.(); this.setupRefYamlReparentOffer?.();
    this.setupCabinetHostCatalogs?.();
    this.setupCabinetProse?.();
    this.setupCabinetLinks?.();
    this.setupCabinetBranches?.();
    this.setupCabinetChapters?.();
    this.setupCabinetBeats?.();
    this.setupCabinetSnapshots?.();
    this.setupNotebookCard?.();
    this.setupRootCard?.();
    this.setupRefNoteCard?.();
    this.setupTrackCard?.();
    this.setupReadingBoardBlock();
    try {
      if (typeof this.setupAgentsDashBlock === "function") this.setupAgentsDashBlock();
    } catch (_error) {}
    this.taskSettleWrapRegisteredCommands();
  }

  lifecycleMinuteTick(now) {
    const clock = now instanceof Date ? now : new Date();
    try {
      this.revalidateTodayCache(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    try {
      this.revalidateSnoozedCache(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    const rolled = this.refreshTodayCacheForRollover(clock);
    const snoozedRolled = this.refreshSnoozedCacheForRollover(clock);
    if (!snoozedRolled && this.snoozedCacheNeedsMinuteRefresh(clock)) {
      this.scheduleSnoozedRefresh(clock);
    }
    this.refreshFreshnessForRollover(clock);
    const capsChanged = this.checkReadyCapsAndDay(clock);
    if (!rolled && !capsChanged) {
      try {
        this.refreshReadyBadges(clock);
      } catch (error) {
        // Best-effort refresh only.
      }
      try {
        this.refreshDashboardLaneBadges(clock);
      } catch (error) {
        // Best-effort refresh only.
      }
    }
    // Calendar-derived labels and escalation refresh each day
    // even when every due task remains due.
    try {
      this.refreshReviewChips(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    // Date-mark calendar labels roll over at local midnight.
    try {
      this.refreshDateMarksForRollover(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    // In Progress marks follow the daily note at local
    // midnight.
    try {
      this.refreshProgressMarksForRollover(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    // Unblocked hand-off glyphs follow the daily note at local
    // midnight.
    try {
      this.refreshUnblockedGlyphForRollover(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    try {
      this.refreshDashboardCollectionChips(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
    try {
      this.refreshRecordSheetForRollover?.(clock);
    } catch (error) {
      // Best-effort refresh only.
    }
  }

  onunload() {
    propertyCardCabinetProvidersReleasePlugin(this);
    propertyCardCabinetStateReleasePlugin(this);
    this.taskSettleDisposePendingLifecycle();
    this.teardownLedgerToolsSurfaces();
  }
}
