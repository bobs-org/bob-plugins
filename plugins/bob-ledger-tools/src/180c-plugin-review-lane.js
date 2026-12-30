// --- REVIEW lane runtime (api.isInReview, api.reviewBudget) ------------------
// Joins live Tasks with the agent walk's config and note facts (`180b`), and
// repaints when an agent comes back. It never writes. A return changes no task
// line, so Tasks has no reason to re-read its lists; this lane tells it, but
// only when the set of waiting agents linked from `[/]` rows really changed.
//
// REVIEW and PENDING both show `–` until every agent note linked from a `[/]`
// row is indexed, or until Obsidian's first `resolved`. After that a note still
// being indexed leaves its task in PENDING for the moment, so claiming an agent
// never makes the badges flicker.
const REVIEW_LANE_REFRESH = "review-lane";
// Sooner than the 150 ms badge debounce, so one agent event paints once.
const REVIEW_LANE_REFRESH_MS = 100;
const REVIEW_LANE_LOADING = "loading";
const REVIEW_LANE_NOT_WAITING = Object.freeze({
  group: null,
  linkPath: null,
  agent: null,
  linkCh: null,
  unindexed: false,
});

class BobLedgerToolsReviewLaneMixin {
  // Answers for the current agent config and note generation. Its identity
  // changes whenever an answer could, so other memos use it as a key.
  reviewLaneAnswers() {
    const config = this.agentWalkConfig || this.agentWalkRefreshConfig();
    const generation = this.agentWalkGeneration || 0;
    const current = this.reviewLaneMemo;
    if (current && current.config === config && current.generation === generation) return current;
    this.reviewLaneMemo = { config, generation, rows: new Map() };
    return this.reviewLaneMemo;
  }

  // The agent that makes a line wait, by the `a` walk's rule, or null.
  reviewLaneWinner(line, path, config, factsFor, onUnindexed) {
    const vault = this.app.vault;
    return agentWalkWaitingAgent(line, path, factsFor, {
      folder: config.folder,
      hasRootNote: (stem) => Boolean(vault.getAbstractFileByPath(`${stem}.md`)),
      onUnindexed,
    });
  }

  // One row's answer, from its line text and path alone: `{ group, linkPath,
  // agent, linkCh, unindexed }`. `agent` is the walk's `{ note, name, group,
  // since }` for the one that waits, and `linkCh` the column that opens its
  // card. Never throws; when Bob cannot tell, the row is not waiting.
  reviewLaneRow(task) {
    try {
      const line = task && typeof task.originalMarkdown === "string" ? task.originalMarkdown : "";
      if (!line.includes("[[") || !REVIEW_LANE_LINE_RE.test(line)) return REVIEW_LANE_NOT_WAITING;
      const answers = this.reviewLaneAnswers();
      const { config, rows } = answers;
      if (!config || !config.ok) return REVIEW_LANE_NOT_WAITING;
      const path = planTaskPath(task);
      const key = `${path}\n${line}`;
      const known = rows.get(key);
      if (known) return known;
      let unindexed = false;
      const winner = this.reviewLaneWinner(
        line,
        path,
        config,
        (linkPath) => this.agentWalkFacts(linkPath, config.machines),
        () => { unindexed = true; },
      );
      const group = winner ? AGENT_WALK_GROUPS[winner.groupIndex].key : null;
      const row = Object.freeze({
        group,
        linkPath: winner ? winner.link.linkPath : null,
        agent: winner
          ? Object.freeze({
            note: `${winner.link.linkPath}.md`,
            name: agentWalkName(winner.facts.agent, winner.link.stem),
            group,
            since: winner.facts.stateSince || null,
          })
          : null,
        linkCh: winner ? winner.link.linkCh : null,
        unindexed,
      });
      // A note can finish indexing without an event of its own, so `resolved`
      // asks again (`180b`).
      if (unindexed) answers.unindexed = true;
      else rows.set(key, row);
      return row;
    } catch (error) {
      return REVIEW_LANE_NOT_WAITING;
    }
  }

  // Where a task settle files a `[/]` line: "waiting", "not_waiting", or
  // "unknown". The lane may show a task as PENDING while Bob cannot read its
  // agent, because the next paint corrects it. A settle writes the answer into
  // the note, so here "cannot read" is never "not waiting". A known waiting
  // agent still wins over one that cannot be read. Nothing is remembered, and
  // nothing here touches the disk.
  reviewLanePlacement(line, path) {
    try {
      const config = this.agentWalkConfig;
      if (!config || !config.ok) return "unknown";
      if (!REVIEW_LANE_LINE_RE.test(line)) return "not_waiting";
      let unknown = false;
      const winner = this.reviewLaneWinner(line, path, config, (linkPath) => {
        const facts = this.agentWalkFactsNow(linkPath);
        if (!facts) unknown = true;
        return facts;
      });
      if (winner) return "waiting";
      return unknown ? "unknown" : "not_waiting";
    } catch (error) {
      return "unknown";
    }
  }

  // The review walk's question, one row at a time. Nobody waits until the lane
  // has settled: notes still loading at startup then regroup the walk together,
  // and each note takes its place from its most urgent row.
  reviewLaneWaitingOf() {
    let settled = null;
    return (row) => {
      if (settled === null) settled = this.reviewLaneSettled();
      return settled ? this.reviewLaneRow(row) : REVIEW_LANE_NOT_WAITING;
    };
  }

  // The agent-walk group a `[/]` task waits in, or null.
  reviewLaneGroup(task) {
    return this.reviewLaneRow(task).group;
  }

  // Tasks' own list once its cache is warm, else null.
  reviewLaneTasks() {
    const tasks = planBlockTasks(this.app);
    const state = this.tasksCacheState();
    return Array.isArray(tasks) && (typeof state !== "string" || state === "Warm") ? tasks : null;
  }

  // Whether the startup wait is over. Once true, it stays true.
  reviewLaneSettled() {
    if (this.reviewLaneHasSettled) return true;
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && workspace.layoutReady === false) return false;
      const tasks = this.reviewLaneTasks();
      if (!tasks || tasks.some((task) => this.reviewLaneRow(task).unindexed)) return false;
    } catch (error) {
      // Nothing left to wait for: rows Bob cannot read stay in PENDING.
    }
    this.reviewLaneSettle();
    return true;
  }

  reviewLaneSettle() {
    if (this.reviewLaneHasSettled) return;
    this.reviewLaneHasSettled = true;
    this.scheduleReviewLaneRefresh();
  }

  // Why REVIEW has no count although nothing is loading: Bob's message for an
  // `agents:` config it refuses. Null while the lane is available.
  reviewLaneProblem() {
    const { config } = this.reviewLaneAnswers();
    if (config && config.ok) return null;
    return config ? config.message : "the agents config could not be read";
  }

  // The whole REVIEW lane as `{ count, cap, over }`, Today included. An
  // unavailable lane has a null count, never 0.
  reviewBudget(now = new Date()) {
    let cap = DASHBOARD_LANES.review.fallbackCap;
    try {
      const { caps } = loadPlanCaps();
      cap = effectivePlanCaps(caps).maxReview;
      const tasks = this.reviewLaneTasks();
      if (tasks && this.reviewLaneSettled() && this.reviewLaneProblem() === null) {
        return laneBudgetFromTasks(tasks, now, caps, "review", (task) => this.reviewLaneGroup(task));
      }
    } catch (error) {
      // Unavailable below.
    }
    return { count: null, cap, over: false };
  }

  // The waiting agents linked from `[/]` rows, by note path. Remembered until an
  // answer can change, but not while a note is still being indexed.
  reviewLaneWaitingLinks() {
    const answers = this.reviewLaneAnswers();
    if (answers.waiting) return answers.waiting;
    const waiting = new Map();
    const tasks = this.reviewLaneTasks();
    let settled = Boolean(tasks);
    for (const task of tasks || []) {
      const { linkPath, unindexed } = this.reviewLaneRow(task);
      if (unindexed) settled = false;
      if (!linkPath) continue;
      const path = planTaskPath(task);
      if (!waiting.has(path)) waiting.set(path, new Set());
      waiting.get(path).add(linkPath);
    }
    if (settled) answers.waiting = waiting;
    return waiting;
  }

  // What the lists and badges were last painted from: the waiting agents
  // linked from `[/]` rows. Links, not line numbers, so typing in a note never
  // reloads every list. Tasks reloads by itself when a task line changes.
  reviewLaneKey() {
    if (!this.reviewLaneTasks()) return this.reviewLaneLastKey;
    if (!this.reviewLaneSettled()) return REVIEW_LANE_LOADING;
    if (this.reviewLaneProblem() !== null) return "unavailable";
    const links = new Set();
    for (const waiting of this.reviewLaneWaitingLinks().values()) {
      for (const linkPath of waiting) links.add(linkPath);
    }
    return ["ready", ...[...links].sort()].join("\n");
  }

  // The key only knows which agents wait. The review queue also follows why and
  // since when, so it compares its own rows.
  refreshReviewLane() {
    this.refreshReviewRows();
    const regrouping = this.freshnessAgentsChanged();
    const key = this.reviewLaneKey();
    if (key === this.reviewLaneLastKey) return false;
    this.reviewLaneLastKey = key;
    if (regrouping) {
      // The lists sort by the review queue, so they reload once, with it.
      this.freshnessReloadOwed = true;
    } else {
      try {
        const workspace = this.app && this.app.workspace;
        if (workspace && typeof workspace.trigger === "function") workspace.trigger(TODAY_RELOAD_EVENT);
      } catch (error) {
        // The badges below still repaint; the lists follow the next Tasks update.
      }
      // A rebuilt queue repaints the marks itself. Without one they still say
      // whether Bob will ask, which follows the lane and not the walk group.
      this.scheduleFreshnessMarksRefresh();
    }
    this.schedulePlanBlockRerender();
    this.scheduleFreshnessStatusBar();
    return true;
  }

  scheduleReviewLaneRefresh(options = {}) {
    try {
      const refresh = () => this.refreshReviewLane();
      if (this.burstRefreshScheduleLane(REVIEW_LANE_REFRESH, "reviewLaneRefreshTimer", refresh, options)) return;
      if (this.reviewLaneRefreshTimer !== null && this.reviewLaneRefreshTimer !== undefined) return;
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
      this.reviewLaneRefreshTimer = schedule(() => {
        this.reviewLaneRefreshTimer = null;
        this.burstRefreshRunLane(REVIEW_LANE_REFRESH, refresh);
      }, REVIEW_LANE_REFRESH_MS);
    } catch (error) {
      // No timer host; the next Tasks update repaints.
    }
  }

  resetReviewLane() {
    if (this.reviewLaneRefreshTimer !== null && this.reviewLaneRefreshTimer !== undefined) {
      clearTimeout(this.reviewLaneRefreshTimer);
    }
    this.reviewLaneRefreshTimer = null;
    this.reviewLaneMemo = null;
    this.reviewLaneHasSettled = false;
    this.reviewLaneLastKey = REVIEW_LANE_LOADING;
  }
}
