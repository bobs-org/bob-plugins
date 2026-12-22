// Agent-walk runtime: `]a` / `[a` step through the open tasks whose agent
// needs Bryan, and `]A` / `[A` jump to the first one in the next / previous
// group. Navigation-only: it never writes, answers an agent, or advances by
// itself, and it never touches another walk's state.
class BobNavigationHotkeysAgentWalkMixin {
  registerAgentWalk() {
    this.agentWalkAnchor = null;
    this.agentWalkChain = Promise.resolve();
    this.agentWalkNotice = null;
    // No default hotkeys: `544g` maps the Vim keys to the same handler.
    this.addCommand({
      id: "jump-to-next-agent-task",
      name: "Agent walk: Jump to next task whose agent needs you",
      callback: () => this.walkAgents(1),
    });
    this.addCommand({
      id: "jump-to-prev-agent-task",
      name: "Agent walk: Jump to previous task whose agent needs you",
      callback: () => this.walkAgents(-1),
    });
    this.addCommand({
      id: "jump-to-next-agent-group",
      name: "Agent walk: Jump to first task of next group",
      callback: () => this.walkAgents(1, { groupJump: true }),
    });
    this.addCommand({
      id: "jump-to-prev-agent-group",
      name: "Agent walk: Jump to first task of previous group",
      callback: () => this.walkAgents(-1, { groupJump: true }),
    });
    this.registerAgentWalkKeys();
  }

  teardownAgentWalk() {
    this.releaseAgentWalkKeys();
    hideAgentWalkNotice(this);
    this.agentWalkAnchor = null;
    this.agentWalkChain = Promise.resolve();
  }

  // Every command and Vim key enters here. A review answer that is still
  // settling owns the cursor, so nothing is selected or moved meanwhile.
  walkAgents(...args) {
    if (this.reviewWalkBusy()) return false;
    this.rememberBracketRepeatType("a");
    return this.jumpToAgentTask(...args);
  }

  // The count typed before a command or a repeat. A Vim action passes its
  // own, because Vim has already taken it from the pending input.
  consumePendingAgentWalkRepeat(options) {
    if (options && options.repeat !== undefined && options.repeat !== null) {
      return normalizeVimRepeat(options.repeat);
    }
    try {
      const view = this.getActiveMarkdownView();
      const editor = view && view.editor;
      if (!editor || !this.isVimNormalModeEditor(editor, view)) return 1;
      const cm = this.resolveVimCodeMirror(editor, view);
      const pending = getPendingVimRepeat(cm);
      if (!pending.explicit) return 1;
      resetPendingVimInputState(cm, "counted-agent-walk");
      return normalizeVimRepeat(pending.repeat);
    } catch (error) {
      return 1;
    }
  }

  // The cursor as the planner compares it: note, 1-based line, column, text.
  agentWalkCursor() {
    const at = this.getReviewJumpCursor();
    const origin = this.getReviewWalkOriginCursor();
    return at && origin && origin.path === at.path ? { ...at, ch: origin.ch } : at;
  }

  async landOnAgentWalkPlan(plan, jumpOrigin) {
    const landed = await this.landOnWalkEntry(plan.entry, {
      // Landing where the cursor already is would add an empty `<C-o>` step.
      jumpOrigin: plan.alreadyThere ? null : jumpOrigin,
      resolveLine: (content) => agentWalkResolveEntry(content, plan.entry),
    });
    if (!landed || landed.ok !== true) return { ok: false, stale: Boolean(landed && landed.stale) };
    let settled = false;
    try {
      settled = await landed.settled;
    } catch (error) {
      settled = false;
    }
    return { ok: settled === true, stale: false };
  }

  // Whether the landed line shows this agent's chip and a click opens it.
  // Only dispatch chips are armed; a manual bind's chip is a plain label.
  agentWalkChipClickable(entry) {
    try {
      if (entry.origin !== "dispatch" || !entry.agent) return false;
      const editor = this.getActiveMarkdownView().editor;
      const at = editor.cm.domAtPos(editor.posToOffset(editor.getCursor())).node;
      const line = (at.nodeType === 1 ? at : at.parentElement).closest(".cm-line");
      return Array.from(line.querySelectorAll('.bob-agent-chip[data-bob-agent-card="true"]')).some(
        (chip) => chip.getClientRects().length > 0 &&
          String(chip.getAttribute("aria-label") || "").startsWith(`${entry.agent} · `),
      );
    } catch (error) {
      return false;
    }
  }

  async jumpToAgentTask(direction, options = {}) {
    if (this.reviewWalkBusy()) return false;
    const groupJump = Boolean(options && options.groupJump === true);
    const repeat = this.consumePendingAgentWalkRepeat(options);
    const run = async () => {
      const jumpOrigin = this.getReviewWalkOriginCursor();
      const request = {
        direction,
        groupJump,
        repeat,
        cursor: this.agentWalkCursor(),
        anchor: this.agentWalkAnchor,
        todayText: this.laneReleaseDateText({}),
      };
      let queue = null;
      let plan = null;
      let landed = null;
      // A queue read just before an edit can name a line that moved on, so
      // one stale landing re-reads the queue and plans again.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        queue = readAgentWalkQueue(this.app);
        const nothing = agentWalkQueueNoticeModel(queue);
        if (nothing) {
          if (nothing.kind === "clear") this.agentWalkAnchor = null;
          showAgentWalkNotice(this, nothing);
          return false;
        }
        plan = planAgentWalkJump(queue, request);
        landed = await this.landOnAgentWalkPlan(plan, jumpOrigin);
        if (landed.ok || !landed.stale) break;
      }
      if (!landed.ok) {
        showAgentWalkNotice(this, agentWalkMessageModel(
          landed.stale ? AGENT_WALK_STALE_NOTICE : AGENT_WALK_JUMP_FAILURE_NOTICE,
        ));
        return false;
      }
      const cursor = this.agentWalkCursor();
      this.agentWalkAnchor = buildAgentWalkAnchor(
        queue.entries,
        plan.index,
        request.todayText,
        cursor && cursor.path === plan.entry.path ? cursor : null,
      );
      showAgentWalkNotice(this, buildAgentWalkNoticeModel(plan.entry, {
        wrapped: plan.wrapped,
        cardKey: formatHighlightsHotkey(getCommandHotkey(this.app, AGENT_WALK_CARD_COMMAND_ID)),
        chipClickable: this.agentWalkChipClickable(plan.entry),
      }));
      return true;
    };
    const chained = (this.agentWalkChain || Promise.resolve()).then(run, run);
    this.agentWalkChain = chained.then(() => undefined, () => undefined);
    return chained;
  }
}
