const SUCCESSOR_PICKER_ENTER_GUARD_MS = 350;
const SUCCESSOR_PICKER_COLLAPSE_THRESHOLD = 12;
const SUCCESSOR_PICKER_PREVIEW_ROWS = 4;
const SUCCESSOR_PICKER_FOOTER_HINTS = [
  { keys: ["Tab"], label: "toggle and move" },
  { keys: ["Ctrl+A"], label: "mark group" },
  { keys: ["↵"], label: "pull in" },
  { keys: ["Esc"], label: "none" },
];
const SUCCESSOR_PICKER_VERDICT_HINTS = [
  { keys: ["Tab"], label: "toggle and move" },
  { keys: ["Ctrl+A"], label: "mark group" },
  { keys: ["Ctrl+X"], label: "done" },
  { keys: ["Ctrl+Shift+X"], label: "cancel" },
  { keys: ["↵"], label: "pull in" },
  { keys: ["Esc"], label: "none" },
];
const SUCCESSOR_PICKER_RETARGET_HINT = { keys: ["Ctrl+Shift+Enter"], label: "retarget" };

function successorPickerGroupTitle(group) {
  if (group.group === "hand_off") {
    return "Hand-offs";
  }
  if (group.group === "project_finished") {
    return "Project finished";
  }
  if (group.group === "keep_moving") {
    return `Keep ‹${successorPickerKeepMovingProject(group)}› moving`;
  }
  if (group.group === "relation") {
    return group.header || relationCopyGroupTitle(group.label, group.after && group.after.text);
  }
  const note = successorPickerNoteName(group.project);
  return `Project ‹${note || "project"}›`;
}

// Folded-count lines. Legacy groups keep one line per count. A keep_moving
// group folds into the single `2 blocked · 1 scheduled later · 1 hidden`
// line (zero parts omitted, §12.15 copy table).
function successorPickerFoldedLines(group) {
  const folded = group.folded || {};
  if (group.foldText) {
    return [group.foldText];
  }
  if (group.group === "relation") {
    const fold = relationCopyFold({
      already_started: folded.alreadyStarted,
      blocked: folded.blocked,
      hidden: folded.hidden,
    }, "ui");
    return fold ? [fold] : [];
  }
  if (group.group === "keep_moving") {
    const parts = [];
    if (folded.blocked > 0) {
      parts.push(`${folded.blocked} blocked`);
    }
    if (folded.scheduled > 0) {
      parts.push(`${folded.scheduled} scheduled later`);
    }
    if (folded.hidden > 0) {
      parts.push(`${folded.hidden} hidden`);
    }
    if (folded.alreadyPlanned > 0) {
      parts.push(`${folded.alreadyPlanned} already planned`);
    }
    if (folded.subProjects > 0) {
      parts.push(`${folded.subProjects} sub-project${folded.subProjects === 1 ? "" : "s"}`);
    }
    return parts.length > 0 ? [parts.join(" · ")] : [];
  }
  const lines = [];
  if (folded.hidden > 0) {
    lines.push(`${folded.hidden} hidden`);
  }
  if (folded.alreadyPlanned > 0) {
    lines.push(`${folded.alreadyPlanned} already planned`);
  }
  if (folded.subProjects > 0) {
    const count = folded.subProjects;
    lines.push(`${count} sub-project${count === 1 ? " stays" : "s stay"} blocked until the next reconcile`);
  }
  if (folded.blocked > 0) {
    lines.push(`${folded.blocked} blocked`);
  }
  if (folded.scheduled > 0) {
    lines.push(`${folded.scheduled} scheduled later`);
  }
  return lines;
}

function addSuccessorPickerClasses(element, ...classes) {
  const values = classes.flat().filter(Boolean);
  if (element && element.classList && typeof element.classList.add === "function") {
    element.classList.add(...values);
  } else if (element && typeof element.addClass === "function") {
    values.forEach((value) => element.addClass(value));
  }
}

class SuccessorOfferPickerModal extends FilteredPickerModal {
  constructor(app, model, onSettle, options = {}) {
    const retargetEnabled =
      !options || typeof options !== "object" || options.retarget !== false;
    const normalized = normalizeSuccessorPickerModel(model);
    super(app, {
      items: [],
      title: normalized ? normalized.title : "Choose successor tasks",
      headerIcon: normalized && normalized.relationOnly
        ? "link-2"
        : normalized && normalized.keepMovingOnly ? "skip-forward"
          : normalized && normalized.requirementsOnly ? "diamond" : "git-pull-request",
      inputLabel: "Filter successor offers",
      placeholder: "Filter tasks, notes, and groups",
      resultsLabel: "Successor offers",
      emptyText: normalized && normalized.requirementsOnly ? "No matching requirements" : "No matching offers",
      footerHints: SUCCESSOR_PICKER_FOOTER_HINTS.slice(),
    });
    this.model = normalized;
    this.retargetEnabled = retargetEnabled;
    this.agentIdPlugin = (options && options.plugin) || null;
    this.onSettle = typeof onSettle === "function" ? onSettle : () => {};
    this.now = typeof options.now === "function" ? options.now : () => Date.now();
    this.openedAt = null;
    this.markedKeys = new Set();
    // Per-row verdicts (`api.successors` v4): key → {outcome, reason?}.
    // One verdict per row, staged never written, exclusive with marks.
    this.verdicts = new Map();
    // Requirement choices are separate from task-offer marks and close
    // verdicts. Explicit Met remains distinct from untouched default Met.
    this.requirementChoices = new Map();
    // Jump pin (`api.successors` v5): the pinned offer key, or null.
    this.jumpKey = null;
    this.reasonEditKey = null;
    this.reasonEditKind = null;
    this.reasonPreviousVerdict = null;
    this.reasonPreviousRequirementChoice = null;
    this.reasonOpenedAt = null;
    this.reasonRecall = null;
    this.restoreReason = null;
    // The live reason editor (206d parks it across renderResults).
    this.reasonInputEl = null;
    this.reasonInputKey = null;
    this.reasonParked = null;
    this.escArmed = false;
    this.statusLine = null;
    this.allowCloseWithoutArm = false;
    // Per-row destination overrides (key → normalized destination). Shown
    // in the row (`→ NAME`) and returned with the picks. The retarget hint
    // appears only when the destination picker is available.
    this.destinationOverrides = new Map();
    this.retargetingDestination = false;
    try {
      if (retargetEnabled && getSuccessorDestinationPickerApi(this.app)) {
        this.footerHints = SUCCESSOR_PICKER_FOOTER_HINTS.concat([SUCCESSOR_PICKER_RETARGET_HINT]);
      }
    } catch (_error) {
      // No hint without a picker; Ctrl+Shift+Enter stays a no-op.
    }
    this.expandedGroups = new Set();
    this.visibleItems = [];
    this.result = null;
    this.didSettle = false;
    this.onCloseSettled = false;
  }

  open() {
    try {
      return super.open();
    } catch (error) {
      // FilteredPickerModal resets pickerOpen when onOpen throws. Restore it
      // just long enough for its close path to tear down Obsidian's Modal.
      this.pickerOpen = true;
      try {
        super.close();
      } catch (_closeError) {
        this.settle(null);
      }
      throw error;
    }
  }

  onOpen() {
    try {
      try {
        if (typeof successorInstallVerdictModalPatches === "function") {
          successorInstallVerdictModalPatches();
        }
        if (typeof successorInstallJumpModalPatches === "function") {
          successorInstallJumpModalPatches();
        }
        if (typeof successorInstallRequirementModalPatches === "function") {
          successorInstallRequirementModalPatches();
        }
      } catch (_error) {
        // The card renders without verdict keys rather than throwing.
      }
      this.openedAt = this.currentTime();
      openPickerAgentIds(this, this.agentIdPlugin, () => this.renderResults());
      super.onOpen();
      addSuccessorPickerClasses(this.contentEl, "bob-cnp-successor");
      if (this.model && this.model.keepMovingOnly) {
        addSuccessorPickerClasses(this.contentEl, "is-keep-moving-only");
      }
      if (this.model && this.model.relationOnly) {
        addSuccessorPickerClasses(this.contentEl, "is-relation-only");
      }
      addSuccessorPickerClasses(this.modalEl, "bob-cnp-successor-modal");
      this.renderAll();
    } catch (error) {
      throw error;
    }
  }

  onClose() {
    if (this.onCloseSettled) {
      return;
    }
    this.onCloseSettled = true;
    closePickerAgentIds(this);
    try {
      this.disposeReasonRecall();
      if (typeof successorDropParkedReasonEditor === "function") successorDropParkedReasonEditor(this);
      super.onClose();
    } finally {
      this.onSettle(this.result);
    }
  }

  currentTime() {
    try {
      const value = Number(this.now());
      return Number.isFinite(value) ? value : Date.now();
    } catch (_error) {
      return Date.now();
    }
  }

  // Modal's first-registered Escape runs before the input listener. Keep the
  // same NAME → list → reason ladder, without a close/repaint blurring and
  // committing the draft while the user is backing out.
  onEscapeKey(event) {
    if (this.reasonEditKey != null) {
      if (this.reasonRecall && typeof this.reasonRecall.backOut === "function" &&
        this.reasonRecall.backOut(event) === true) return false;
      if (typeof this.restoreReason === "function") this.restoreReason();
      return false;
    }
    if (typeof super.onEscapeKey === "function") return super.onEscapeKey(event);
    this.close();
    return false;
  }

  // Ctrl+Shift+Enter retargets the marked (or highlighted) rows through
  // block-id-prompt's Pomodoro link picker when available. Each target
  // gets its own pick in displayed order so the shown suggestion is that
  // task's. Choices publish only after every pick succeeds; cancel, a
  // changed/missing source, or closing this modal while awaiting leaves
  // previous overrides, marks, and selection unchanged. Never throws.
  successorPickerRetargetAborted() {
    return this.didSettle === true || this.onCloseSettled === true || this.pickerOpen !== true;
  }

  async retargetRowsForDestination() {
    if (this.retargetEnabled === false) {
      return false;
    }
    if (this.retargetingDestination === true || this.successorPickerRetargetAborted()) {
      return false;
    }
    let api = null;
    try {
      api = getSuccessorDestinationPickerApi(this.app);
    } catch (_error) {
      return false;
    }
    if (!api || !this.model) {
      return false;
    }
    const targets = successorPickerRetargetRows(this);
    if (targets.length === 0) {
      try {
        const active = this.visibleItems && this.visibleItems[this.selectedIndex];
        if (active && active.kind === "offer" && this.verdicts instanceof Map &&
          this.verdicts.has(active.row.key) && (this.markedKeys == null || this.markedKeys.size === 0)) {
          this.statusLine = { text: SUCCESSOR_VERDICT_RETARGET_REFUSAL, kind: "refusal" };
          this.escArmed = false;
          this.renderAll();
        }
      } catch (_error) {
        // A missing refusal line never blocks retarget.
      }
      return false;
    }
    this.retargetingDestination = true;
    try {
      const collected = [];
      for (const row of targets) {
        if (this.successorPickerRetargetAborted()) {
          return false;
        }
        let request = {};
        if (row.task) {
          const refreshed = await refreshSuccessorPickerTaskContext(this.app, row.task);
          if (!refreshed || this.successorPickerRetargetAborted()) {
            return false;
          }
          request = successorPickerTaskPickRequest(refreshed);
        }
        const choice = await api.pick(request);
        if (this.successorPickerRetargetAborted()) {
          return false;
        }
        const destination = normalizeSuccessorDestinationOverride(choice);
        if (!destination) {
          return false;
        }
        collected.push([row.key, destination]);
      }
      for (const [key, destination] of collected) {
        this.destinationOverrides.set(key, destination);
      }
      this.renderAll();
      return true;
    } catch (_error) {
      return false;
    } finally {
      this.retargetingDestination = false;
    }
  }

  handleKeydown(event) {
    if (!event || typeof event !== "object") {
      return;
    }
    if (this.mailCloseGuardPending === true) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      event.key === "Enter" &&
      (event.ctrlKey === true || event.metaKey === true) &&
      event.shiftKey === true && event.altKey !== true
    ) {
      if (this.reasonEditKey != null) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (this.retargetEnabled !== false) {
        void this.retargetRowsForDestination();
      }
      return;
    }
    if (event.key === "Escape" || event.key === "Esc" ||
      (event.ctrlKey === true && String(event.key || "").toLowerCase() === "[" && event.metaKey !== true && event.altKey !== true && event.shiftKey !== true)) {
      if (this.reasonEditKey != null) {
        return;
      }
      if (this.handleEscapeKey(event)) {
        return;
      }
    }
    if (this.reasonEditKey != null && this.reasonEditKind === "requirement") {
      return;
    }
    if (typeof this.handleJumpKey === "function" && this.handleJumpKey(event)) {
      return;
    }
    if (typeof this.handleRequirementKey === "function" && this.handleRequirementKey(event)) {
      return;
    }
    if (this.handleVerdictKey(event)) {
      return;
    }
    if (this.escArmed === true && successorModalHasStagedChoices(this)) {
      const harmless = event.key === "Shift" || event.key === "Control" || event.key === "Alt" || event.key === "Meta";
      if (!harmless) {
        this.escArmed = false;
      }
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (
        event.ctrlKey === true || event.metaKey === true || event.altKey === true ||
        event.shiftKey === true || event.repeat === true || event.isComposing === true ||
        event.keyCode === 229 ||
        (this.openedAt !== null && this.currentTime() - this.openedAt < SUCCESSOR_PICKER_ENTER_GUARD_MS)
      ) {
        return;
      }
      const active = this.visibleItems[this.selectedIndex];
      if (this.markedKeys.size > 0 || successorModalHasVerdicts(this) ||
          (typeof successorRequirementHasStagedChoices === "function" && successorRequirementHasStagedChoices(this)) ||
          this.jumpKey != null) {
        this.applySelection();
        return;
      }
      if (active && active.kind === "expand") {
        this.expandGroup(active.groupIndex);
        return;
      }
      if (active && (active.kind === "offer" || active.kind === "requirement") && active.row.selectable) {
        this.applySelection();
      }
      return;
    }
    if (
      event.key && String(event.key).toLowerCase() === "a" &&
      (event.ctrlKey === true || event.metaKey === true) && event.altKey !== true
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.markHighlightedGroup();
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey === true) {
        this.moveSelection(-1);
      } else {
        const active = this.visibleItems[this.selectedIndex];
        if (active && active.kind === "offer" && active.row.selectable) {
          this.toggleMark(active.row.key);
        }
        this.moveSelection(1);
      }
      return;
    }
    if (
      event.key === " " &&
      event.ctrlKey !== true && event.metaKey !== true && event.altKey !== true &&
      event.shiftKey !== true && event.isComposing !== true && event.keyCode !== 229 &&
      this.inputEl && this.inputEl.value === ""
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat === true) {
        return;
      }
      const active = this.visibleItems[this.selectedIndex];
      if (active && active.kind === "offer" && active.row.selectable) {
        this.toggleMark(active.row.key);
      }
      return;
    }
    // Unmatched keys go to the base picker for its navigation (↑/↓ and
    // Ctrl+N/Ctrl+P), as every other FilteredPickerModal subclass does.
    // Enter never reaches the base because the Enter branch above always returns.
    super.handleKeydown(event);
  }

  moveSelection(delta) {
    if (this.visibleItems.length === 0) {
      return;
    }
    this.selectedIndex = (this.selectedIndex + delta + this.visibleItems.length) % this.visibleItems.length;
    try {
      const highlight = successorStatusForHighlight(this);
      if (highlight) {
        this.statusLine = highlight;
      }
    } catch (_error) {
      // Highlight keeps its previous status line.
    }
    this.renderResults();
  }

  markHighlightedGroup() {
    const active = this.visibleItems[this.selectedIndex];
    if (!active || !this.model) {
      return;
    }
    const group = this.model.groups[active.groupIndex];
    if (!group) {
      return;
    }
    if (group.group === "requirements") {
      return;
    }
    for (const row of group.rows) {
      if (row.selectable) {
        if (this.verdicts instanceof Map && this.verdicts.has(row.key)) {
          continue;
        }
        this.markedKeys.add(row.key);
      }
    }
    this.escArmed = false;
    this.renderAll();
  }

  toggleMark(key) {
    if (!key) {
      return;
    }
    try {
      if (this.verdicts instanceof Map && this.verdicts.has(key)) {
        successorConvertVerdictToMark(this, key);
        this.escArmed = false;
        this.renderAll();
        return;
      }
    } catch (_error) {
      // Fall through to the normal mark toggle.
    }
    if (this.markedKeys.has(key)) {
      this.markedKeys.delete(key);
    } else {
      this.markedKeys.add(key);
    }
    this.escArmed = false;
    this.renderAll();
  }

  expandGroup(groupIndex) {
    this.expandedGroups.add(groupIndex);
    const group = this.model.groups[groupIndex];
    const first = group && group.rows.find((row) => row.selectable);
    this.highlightKeyAfterRender = first ? first.key : null;
    this.renderAll();
  }

  isCollapsed(groupIndex, group, query) {
    return !query && group.group === "project" &&
      this.model.taskRowCount > SUCCESSOR_PICKER_COLLAPSE_THRESHOLD &&
      !this.expandedGroups.has(groupIndex);
  }

  // A group's rows for a query, each with the agent ID to show. A strong
  // agent-ID match leads; the rest keep the group's order.
  matchingRows(group, query) {
    if (!query) {
      return group.rows.map((row, index) => ({ row, index, strong: 0, agent: null }));
    }
    const context = [group.header, group.caption, group.tag, group.project, group.foldText, group.label, group.event,
      group.copy && group.copy.title, group.copy && group.copy.scope, group.copy && group.copy.why,
      group.copy && group.copy.history, group.owner && group.owner.text, successorPickerGroupTitle(group)]
      .join(" ").toLowerCase();
    const wholeGroup = context.includes(query);
    return group.rows
      .map((row, index) => ({ row, index, ...this.matchOffer(row, query, wholeGroup) }))
      .filter(({ rank }) => rank !== null)
      .sort(compareTaskAgentMatches);
  }

  // A row of a group whose own words match is listed whatever it says.
  matchOffer(row, query, wholeGroup) {
    const title = this.agentIds ? this.agentIds.searchText(row.text) : row.text;
    const text = [title, row.notePath, row.status, row.lane, row.destinationLabel, row.mutedReason, row.suffix, row.reason]
      .join(" ").toLowerCase();
    const ids = this.agentIds && row.rawLine
      ? this.agentIds.agentIdsForTask({
          path: row.task ? row.task.path : row.notePath,
          blockId: row.blockId,
          rawLine: row.rawLine,
        })
      : [];
    return matchTaskAgentQuery(ids, query, (typed) => (text.includes(typed) ? 0 : null)) ||
      { strong: 0, rank: wholeGroup ? 0 : null, agent: null };
  }

  // The groups in display order, by index: requirements, then a query's
  // strongest agent-ID match, then the model's order.
  orderedGroups(query) {
    const strongest = ({ matches }) => Math.max(0, ...matches.map(({ strong }) => strong));
    const isTasks = ({ group }) => Number(group.group !== "requirements");
    return this.model.groups
      .map((group, groupIndex) => ({ group, groupIndex, matches: this.matchingRows(group, query) }))
      .sort((left, right) => isTasks(left) - isTasks(right) || strongest(right) - strongest(left));
  }

  prospectiveKeys() {
    if (this.markedKeys.size > 0) {
      return this.model.groups.flatMap((group) => group.rows)
        .filter((row) => row.selectable && this.markedKeys.has(row.key))
        .map((row) => row.key);
    }
    try {
      if (successorModalHasVerdicts(this) || this.jumpKey != null) {
        return [];
      }
    } catch (_error) {
      // Fall through to the highlight fallback.
    }
    const active = this.visibleItems[this.selectedIndex];
    return active && active.kind === "offer" && active.row.selectable
      ? [active.row.key]
      : [];
  }

  renderFooter() {
    const active = this.visibleItems && this.visibleItems[this.selectedIndex];
    try {
      this.footerHints = active && active.kind === "requirement" && typeof successorRequirementFooterHints === "function"
        ? successorRequirementFooterHints(this)
        : typeof successorJumpFooterHints === "function"
          ? successorJumpFooterHints(this)
          : successorVerdictFooterHints(this);
    } catch (_error) {
      // The static hints stay when the verdict hints cannot build.
    }
    super.renderFooter();
    if (!this.footerEl || !this.model) {
      return;
    }
    successorRenderStatusLine(this, this.footerEl);
    const counts = successorVerdictCounts(this);
    const prospective = this.prospectiveKeys().length;
    const summary = this.footerEl.createDiv({ cls: "bob-successor-footer-summary" });
    summary.createSpan({
      cls: "bob-successor-pull-count",
      text: successorFooterSummaryText(prospective, counts.done, counts.cancel),
    });
    try {
      if (typeof successorRenderJumpSummary === "function") {
        successorRenderJumpSummary(this, summary);
      }
    } catch (_error) {
      // The pull count stands without the jump summary.
    }
    if (typeof successorRequirementCounts === "function") {
      const reqs = successorRequirementCounts(this);
      if (reqs && reqs.met + reqs.dropped + reqs.carried > 0) {
        summary.createSpan({
          cls: "bob-successor-req-summary",
          text: reqCloseSummary(reqs.met, reqs.dropped, reqs.carried),
        });
      }
    }
    if (this.model.budget) {
      const current = this.model.budget.links;
      const maximum = this.model.budget.max;
      const next = current + prospective;
      const over = next > maximum;
      summary.createSpan({
        cls: `bob-successor-plan-meter${over ? " is-over" : ""}`,
        text: `plan ${current}/${maximum} → ${next}/${maximum}${over ? " · over plan" : ""}`,
      });
    }
  }

  renderResults() {
    if (!this.resultsEl || !this.model) {
      return;
    }
    const activeBefore = this.visibleItems[this.selectedIndex];
    const oldKey = typeof successorPickerItemKey === "function"
      ? successorPickerItemKey(activeBefore)
      : activeBefore && activeBefore.kind === "offer" ? activeBefore.row.key : null;
    const query = this.getQuery();
    const navigation = [];
    if (typeof successorParkReasonEditor === "function") successorParkReasonEditor(this);
    this.disposeReasonRecall();
    this.resultsEl.empty();
    for (const { group, groupIndex, matches } of this.orderedGroups(query)) {
      if (query && matches.length === 0) {
        continue;
      }
      if (group.group === "requirements" && typeof successorRequirementRenderGroup === "function") {
        successorRequirementRenderGroup(this, group, groupIndex, matches, query, navigation);
        continue;
      }
      const groupEl = this.resultsEl.createDiv({ cls: `bob-successor-group is-${group.group}` });
      const heading = groupEl.createDiv({ cls: "bob-successor-group-heading" });
      // A group tag (keep_moving contrast tag) shares the title line,
      // right-aligned; groups without one keep the bare title div.
      const titleRow = group.tag
        ? heading.createDiv({ cls: "bob-successor-group-titlebar" })
        : heading;
      titleRow.createDiv({ cls: "bob-successor-group-title", text: successorPickerGroupTitle(group) });
      if (group.tag) {
        titleRow.createSpan({ cls: "bob-successor-group-tag", text: group.tag });
      }
      if (group.caption) {
        heading.createDiv({ cls: "bob-successor-group-caption", text: group.caption });
      }
      if (group.group === "project" && group.header) {
        heading.createDiv({ cls: "bob-successor-project-task", text: group.header });
      }
      const collapsed = this.isCollapsed(groupIndex, group, query);
      const shown = collapsed ? matches.slice(0, SUCCESSOR_PICKER_PREVIEW_ROWS) : matches;
      for (const { row, index: rowIndex, agent } of shown) {
        const item = { kind: "offer", groupIndex, rowIndex, row };
        const navIndex = navigation.push(item) - 1;
        const selected = navIndex === this.selectedIndex || (this.highlightKeyAfterRender && this.highlightKeyAfterRender === row.key);
        const verdict = this.verdicts instanceof Map ? this.verdicts.get(row.key) : null;
        const classes = ["bob-successor-row"];
        if (selected) classes.push("is-highlighted");
        if (this.markedKeys.has(row.key)) classes.push("is-marked");
        if (verdict && verdict.outcome === SUCCESSOR_VERDICT_DONE) classes.push("is-verdict-done");
        if (verdict && verdict.outcome === SUCCESSOR_VERDICT_CANCELLED) classes.push("is-verdict-cancel");
        if (!row.selectable) classes.push("is-muted");
        try {
          if (typeof successorJumpRowClass === "function" && successorJumpRowClass(this, row)) {
            classes.push("is-jump-pin");
          }
        } catch (_error) {
          // Rows render without the pin class rather than throwing.
        }
        let successorJumpSuffix = "";
        try {
          successorJumpSuffix = typeof successorJumpRowAriaSuffix === "function"
            ? successorJumpRowAriaSuffix(this, row)
            : "";
        } catch (_error) {
          successorJumpSuffix = "";
        }
        const ariaSuffix = [successorVerdictRowAriaSuffix(row, verdict), successorJumpSuffix].filter(Boolean).join(" — ");
        const rowEl = groupEl.createDiv({
          cls: classes.join(" "),
          attr: {
            role: "option",
            "aria-selected": selected ? "true" : "false",
            "aria-checked": this.markedKeys.has(row.key) ? "true" : "false",
            "aria-disabled": row.selectable ? "false" : "true",
            ...(ariaSuffix ? { "aria-label": `${row.text}${agent ? `, agent ${agent.id}` : ""} — ${ariaSuffix}` } : {}),
            ...(verdict ? { "data-successor-verdict": verdict.outcome } : {}),
            "data-successor-key": row.key,
          },
        });
        const markText = successorVerdictMarkText(row, verdict) ||
          (this.markedKeys.has(row.key) ? "☑" : "□");
        const markEl = rowEl.createSpan({ cls: "bob-successor-mark", text: markText, attr: { "aria-hidden": "true" } });
        if (verdict) {
          successorApplyVerdictMarkIcon(markEl, verdict);
        }
        if (successorModalVerdictsActive(this) && (selected || verdict)) {
          successorRenderVerdictActions(this, rowEl, row, verdict, navIndex);
        }
        try {
          if (typeof successorRenderJumpRowAdornments === "function") {
            successorRenderJumpRowAdornments(this, rowEl, row, navIndex);
          }
        } catch (_error) {
          // Rows render without jump adornments rather than throwing.
        }
        const content = rowEl.createDiv({ cls: "bob-successor-row-content" });
        const titleCls = verdict ? "bob-successor-row-text is-verdict" : "bob-successor-row-text";
        createPickerTitle(content, titleCls, agent).setText(row.text);
        if (this.reasonEditKey === row.key && verdict && verdict.outcome === SUCCESSOR_VERDICT_CANCELLED) {
          successorRenderReasonEditor(this, content, row, verdict.reason || "");
        } else {
          const details = successorRowDetailsList(this, row, verdict);
          if (details.length > 0) {
            content.createDiv({ cls: "bob-successor-row-details", text: details.join(" · ") });
          }
        }
        const meta = [row.suffix, row.reason].filter(Boolean);
        if (meta.length > 0) {
          content.createDiv({ cls: "bob-successor-row-meta", text: meta.join(" ") });
        }
        rowEl.addEventListener("mousedown", (event) => event.preventDefault());
        rowEl.addEventListener("click", () => {
          this.selectedIndex = navIndex;
          if (row.selectable) this.toggleMark(row.key);
          else this.renderResults();
        });
      }
      if (collapsed && matches.length > shown.length) {
        const remaining = matches.length - shown.length;
        const item = { kind: "expand", groupIndex };
        const navIndex = navigation.push(item) - 1;
        const more = groupEl.createEl("button", {
          cls: `bob-successor-more${navIndex === this.selectedIndex ? " is-highlighted" : ""}`,
          text: `+${remaining} more`,
          attr: { type: "button", "aria-label": `Show ${remaining} more offers in ${successorPickerGroupTitle(group)}` },
        });
        more.addEventListener("mousedown", (event) => event.preventDefault());
        more.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.expandGroup(groupIndex);
        });
      }
      for (const line of successorPickerFoldedLines(group)) {
        groupEl.createDiv({ cls: "bob-successor-folded-count", text: line });
      }
    }
    this.visibleItems = navigation;
    if (this.highlightKeyAfterRender) {
      const desired = navigation.findIndex((item) => successorPickerItemKey(item) === this.highlightKeyAfterRender);
      if (desired >= 0) this.selectedIndex = desired;
      this.highlightKeyAfterRender = null;
    } else if (oldKey) {
      const retained = navigation.findIndex((item) => successorPickerItemKey(item) === oldKey);
      if (retained >= 0) this.selectedIndex = retained;
    }
    if (this.selectedIndex >= navigation.length || this.selectedIndex < 0) {
      this.selectedIndex = navigation.findIndex((item) => successorPickerItemKey(item) && item.row.selectable);
      if (this.selectedIndex < 0) this.selectedIndex = 0;
    }
    if (navigation.length === 0) {
      const empty = this.resultsEl.createDiv({ cls: "bob-cnp-empty" });
      empty.createDiv({ cls: "bob-cnp-empty-text", text: this.emptyText });
    }
    if (typeof successorDropParkedReasonEditor === "function") successorDropParkedReasonEditor(this);
    this.updateSubtitle();
    this.renderFooter();
  }

  disposeReasonRecall() {
    this.restoreReason = null;
    const recall = this.reasonRecall;
    this.reasonRecall = null;
    try {
      if (recall && typeof recall.detach === "function") recall.detach();
    } catch (_error) {
      // The picker remains usable when recall cleanup is unavailable.
    }
  }

  updateSubtitle() {
    if (!this.subtitleEl || !this.model) return;
    const predecessorCount = this.model.predecessors.length;
    const predecessorText = this.model.requirementsOnly
      ? "Task requirements"
      : predecessorCount === 1
      ? this.model.predecessors[0].text || successorPickerNoteName(this.model.predecessors[0].notePath)
      : predecessorCount > 1 ? `${predecessorCount} predecessors` : "Successor offers";
    const count = this.model.requirementsOnly
      ? `${this.model.selectableCount} requirement${this.model.selectableCount === 1 ? "" : "s"}`
      : `${this.model.selectableCount} offer${this.model.selectableCount === 1 ? "" : "s"}`;
    this.subtitleEl.textContent = `${predecessorText} · ${count}`;
  }

  applySelection() {
    return successorJumpApplySelection(this);
  }

  settle(result) {
    return successorJumpSettle(this, result);
  }
}
