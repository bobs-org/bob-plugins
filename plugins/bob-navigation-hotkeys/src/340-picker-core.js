class BulletPropertyPickerModal extends FilteredPickerModal {
  constructor(app, plugin, editor, cursor, lineText, config, context = {}) {
    super(app, taskCardNeutralStageOptions());

    this.plugin = plugin;
    this.editor = editor;
    this.cursor = cursor;
    this.lineText = lineText;
    this.config = config;
    this.propertyContext = context.propertyContext || {};
    this.filePath = context.filePath || "";
    this.taskSession = context.taskSession || null;
    this.linkSession = context.linkSession || null;
    this.bulletSubtitle = truncateBulletPropertySubtitle(lineText);
    this.stage = TASK_CARD_PENDING_STAGE;
    this.selectedPropertyItem = null;
    this.pendingTask = null;
    this.markedLines = new Set();
    this.taskItemsByLine = new Map();
    this.priorityRandom =
      typeof context.random === "function" ? context.random : Math.random;
    // The Task Card is this modal's home surface. A direct stage (the
    // `initialProperty: "dependsOn"` skip, the decay Less often picker) opens
    // its value stage without ever painting the card, so it has no card to
    // return to: Back, empty-Backspace and refused stages close it instead.
    this.directStage =
      Boolean(context.initialProperty) || context.directStage === true;
    this.hasTaskCard = !this.directStage;
    this.linkResolving = context.linkResolving === true;
    this.taskCardModel = null;
    this.taskCardSelectedRowId = "schedule";
    this.taskCardListEl = null;
    this.fixedValueBaseDate =
      context.baseDate instanceof Date
        ? getLocalDateStart(context.baseDate)
        : null;
    // Batch block-ID prompting state; populated only while the modal is
    // collecting block IDs for a pending multi-task apply (see commit flow).
    this.pendingBatch = null;
    this.pendingCountedDependency = null;
    this.pendingVaultSingle = null;
    this.pendingVaultCounted = null;
    this.pendingTieChange = null;
    this.pendingMintConfirm = null;
    this.confirmMintedIds = (requests) => this.promptMintedBlockIds(requests);
    this.blockIdMode = "single";
    this.blockIdContext = null;
    this.pendingScheduleReason = null;
    this.pendingCancel = null;
    this.pendingLaneRelease = null;
    this.pendingScheduleWorkLog = null;
    // Vault-wide Depends on stage (nav-stage) state: the sync pool built when
    // the local-task value stage opens, plus the property rows for the
    // `initialProperty` skip. `initialProperty: "dependsOn"` opens the
    // Depends on value stage straight from the cursor entry points.
    this.initialProperty = context.initialProperty || null;
    this.initialTaskCardRow = context.initialTaskCardRow || null;
    this.initialTaskCardIntent = context.initialTaskCardIntent || null;
    this.quickRollCardPending =
      this.initialTaskCardIntent === "apply-recommendation";
    if (this.quickRollCardPending) {
      setQuickRollPendingClass(this, true);
    }
    this.propertyItems = [];
    this.vaultStage = null;
    this.vaultStageRefreshId = 0;
    this.blocksStage = false;
    this.blocksStageSeed = null;
    this.pendingBlocks = null;
    this.consequenceStripEl = null;
    // Review-walk auto-advance (nav-gestures): the landing origin captured
    // when the card opened, the cursor line it was captured on, and that
    // line's text before any write. `reviewSettleDeferred` lets the cancel
    // route close the picker first and settle after its notice.
    // `reviewOriginContent` retains the editor text at open so the settle step
    // can align the reviewed row through BLOCKS shifts instead of reusing a
    // pre-write line index.
    this.reviewOrigin = context.reviewOrigin || null;
    this.reviewLineIndex = Number.isInteger(context.reviewLineIndex)
      ? context.reviewLineIndex
      : null;
    this.reviewBeforeLine =
      typeof context.reviewBeforeLine === "string"
        ? context.reviewBeforeLine
        : "";
    this.reviewOriginContent = null;
    if (this.reviewOrigin) {
      try {
        this.reviewOriginContent =
          this.editor && typeof this.editor.getValue === "function"
            ? String(this.editor.getValue() || "")
            : null;
      } catch (_reviewSnapshotError) {
        this.reviewOriginContent = null;
      }
    }
    this.reviewSettleDeferred = false;
    this.inboxRoute = context.inboxRoute || null;
    this.inboxRouteCommitInFlight = false;
    this.inboxRouteResult = null;
    this.fixedWorkLogNow =
      context.now instanceof Date
        ? context.now
        : context.workLogNow instanceof Date
          ? context.workLogNow
          : null;
    this.valueBaseDate = this.fixedValueBaseDate || getLocalDateStart(new Date());
    // The Ctrl+Enter recommendation is previewed once when the picker opens
    // (what you see is what you get): the write reuses exactly this date and
    // offset. Only Ctrl+R and the stale-write path replace it.
    this.priorityRollRecommendation = null;
    this.priorityRollRecommendationReady = false;
    this.countedRollBatch = null;
    this.countedRollBatchReady = false;
    this.linkRollBatch = null;
    this.linkRollBatchReady = false;
    this.refreshPriorityRollRecommendation();
    this.refreshCountedRollBatch();
    this.refreshLinkRollBatch();
    if (!this.linkResolving) {
      this.refreshPropertyItems();
    }
    if (this.hasTaskCard) {
      this.showTaskCard({ rebuild: true });
    }
  }

  // Obsidian binds this scope's Escape to Modal's onEscapeKey at construction,
  // and its global key handler runs in the capture phase, so the prose-stage
  // back-out in handleKeydown never sees a real Escape (S7–S11). An open LINK
  // or USED BEFORE band backs out first, one layer per press; otherwise the
  // card closes exactly as Modal does.
  onEscapeKey(event) {
    if (
      this.stage === "value" &&
      this.taskCardDelegateStageState &&
      typeof this.handleTaskCardDelegateEscape === "function" &&
      this.handleTaskCardDelegateEscape(event)
    ) {
      return false;
    }
    // The keydown also reaches the field unless it is stopped here, and would
    // back out of the label list as well.
    if (this.stage === "relation-label-question") {
      this.handleRelationLabelQuestionKeydown(event);
      return false;
    }
    if (typeof pickerProseEscapeBackOut === "function" && pickerProseEscapeBackOut(this, event)) {
      try {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      } catch (_error) {}
      return false;
    }
    if (typeof super.onEscapeKey === "function") return super.onEscapeKey(event);
    this.close();
    return undefined;
  }
}
