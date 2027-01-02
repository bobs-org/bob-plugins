// The Task Card's Agent stage: compose a recipe, see exactly what it writes,
// and launch. `a` paints from the note in memory. The checks run behind that,
// and Enter waits for them instead of failing.

const TASK_CARD_AGENT_STAGE = "task-card-agent";
const TASK_CARD_AGENT_RETRY_MS = 400;

class BulletPropertyPickerTaskCardAgentStageMixin extends FilteredPickerModal {
  // `this.taskCardAgent` is null unless the stage is on screen. A new `check`
  // object replaces the old one, so a late reply finds that it is too late.
  taskCardAgentIsOpen(stage = this.taskCardAgent) {
    return Boolean(
      stage && stage === this.taskCardAgent && this.pickerOpen && this.stage === TASK_CARD_AGENT_STAGE &&
        !(this.plugin && this.plugin.taskCardPluginUnloading),
    );
  }

  taskCardAgentConfigOptions() {
    return this.taskCardAgentTestOptions || (this.plugin && this.plugin.taskCardAgentTestOptions) || undefined;
  }

  readTaskCardAgentSession(contents, target, runs) {
    return taskCardAgentSession({
      contents, target, linked: runs.list.length > 0, inbox: this.taskCardAgentInInbox(target.path),
      arming: () => taskCardAgentArming({
        rawLine: target.rawLine, used: taskCardAgentUsedIds(contents, target.path), stamps: this.taskCardAgentStampsFor(target.path),
        today: taskCardAgentToday(this.app, { path: target.path, line: target.line, contents }),
      }),
      catalog: taskCardAgentRecipeCatalog(this.taskCardAgentConfigOptions()),
      machines: taskSaseMachinesRead(this.plugin && this.plugin.saseMachineOptions),
    });
  }

  openTaskCardAgentStage() {
    const context = this.buildTaskCardContext();
    const card = this.taskCardModel || planTaskCard(context);
    const row = (card.rows || []).find(({ id }) => id === "agent");
    const resolved = taskCardAgentTargetFromSession(taskCardSessionContext(context), {
      filePath: this.filePath, lineText: this.lineText, cursorLine: this.cursor ? this.cursor.line : 0,
      readRuns: context.readAgentRuns,
    });
    if ((row && !row.enabled) || !resolved.ok) {
      new Notice((row && row.unavailableReason) || resolved.reason || "Agent is unavailable here");
      return false;
    }
    const { contents, target, place } = this.openTaskCardAgentNote(resolved.target);
    if (!target) {
      new Notice(TASK_CARD_AGENT_LOST);
      return false;
    }
    const runs = this.readTaskCardAgentRuns(target);
    const session = this.readTaskCardAgentSession(contents, target, runs);
    if (!session.ok) {
      new Notice(session.message);
      return false;
    }
    this.taskCardAgent = {
      session, title: (!place && card.header && card.header.title) || cleanTaskDisplayText(target.rawLine) || target.rawLine,
      // The linked note's name, its text as last read from disk, and a way to
      // read it again soon.
      place, disk: contents, pull: null, reread: null,
      // The agents: which face is on screen, the picked agent, whether `n`
      // asked for the next run, and the Agent Card while it is on top.
      face: "", runs, pick: null, again: false, card: null, cardOpened: false, runsStale: false,
      waits: null, capacity: [], els: null, check: null, queued: null, note: "", lost: false, approval: null,
      committed: false, cardStale: false, timer: null, watch: [], todos: new Map(),
    };
    this.stage = TASK_CARD_AGENT_STAGE;
    this.watchTaskCardAgentNote();
    this.showTaskCardAgentFace(this.taskCardAgentFaceFor(this.taskCardAgent));
    if (place) this.taskCardAgent.reread();
    return false;
  }

  clearTaskCardAgentStage() {
    const stage = this.taskCardAgent;
    if (!stage) return;
    this.taskCardAgent = null;
    stage.queued = null;
    this.stopTaskCardAgentCheck(stage.check);
    if (stage.timer !== null) window.clearTimeout?.(stage.timer);
    for (const stop of stage.watch) {
      try {
        stop();
      } catch (_error) {
        // The note's events are gone with their owner.
      }
    }
  }

  renderTaskCardAgentStage(title) {
    if (!this.contentEl) return;
    this.contentEl.empty();
    this.contentEl.addClass("bob-task-card-root");
    this.modalEl.setAttribute("aria-labelledby", "bob-task-card-agent-title");
    this.applyTaskCardChrome({ wide: false });
    for (const name of [
      "inputEl", "resultsEl", "headerEl", "headerIconEl", "titleEl", "subtitleEl", "footerEl", "taskCardListEl",
    ]) this[name] = null;
    const render = this.taskCardAgent.face === "run" ? renderTaskCardAgentRunSkeleton : renderTaskCardAgentSkeleton;
    const els = render(this.contentEl, { title, place: this.taskCardAgent.place, act: (action, value) => this.actOnTaskCardAgent(action, value) });
    this.taskCardAgent.els = els;
    this.taskCardBackHeaderEl = null;
    this.taskCardBackButtonEl = els.backEl;
  }

  // What is on screen now. The TODO count is about the note as this draft
  // would leave it, which is also what the TODO question asks about.
  taskCardAgentNow() {
    const stage = this.taskCardAgent;
    const { session } = stage;
    if (stage.lost) return taskCardAgentLostView(TASK_CARD_AGENT_LOST);
    stage.waits = this.readTaskCardAgentWaits(session.target);
    if (stage.face === "run") return taskCardAgentRunView(session, stage);
    stage.capacity = taskCardAgentMachineCapacityRows(this.app);
    const key = session.choices;
    if (!stage.todos.has(key)) stage.todos.set(key, this.countTaskCardAgentTodos(session));
    return taskCardAgentView(session, stage, stage.todos.get(key));
  }

  countTaskCardAgentTodos(session) {
    try {
      const plan = session.broken ? null : taskCardAgentLaunchPlan(session, taskCardAgentDraft(session));
      const contents = plan && plan.ok ? plan.updated : session.contents;
      const task = this.taskCardTodoReader()(contents).find(({ line }) => line === session.target.line + 1);
      return task ? task.count : 0;
    } catch (_error) {
      return 0;
    }
  }

  taskCardAgentRecipesApi() {
    const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
    const api = plugins && plugins["bob-sase"] && plugins["bob-sase"].api;
    return api && api.recipes && api.recipes.version >= 1 ? api.recipes : null;
  }

  paintTaskCardAgentStage({ settled = false } = {}) {
    const stage = this.taskCardAgent;
    if (stage && stage.face === "run") return this.paintTaskCardAgentRuns();
    if (!stage || !stage.check) return null;
    const view = this.taskCardAgentNow();
    // Ask about this draft before drawing it, so it never shows as checked.
    if (view.draft && stage.check.phase === "ready" && this.checkTaskCardAgentRecipe(view.draft.text)) {
      return this.paintTaskCardAgentStage({ settled });
    }
    const reply = view.draft && stage.check.recipes.get(view.draft.text);
    paintTaskCardAgentView(stage.els, view, {
      recipes: this.taskCardAgentRecipesApi(), machines: stage.session.machines, issues: reply ? reply.issues : [],
    });
    const { checkEl } = stage.els;
    checkEl.classList.remove("is-fresh");
    if (settled) {
      void checkEl.offsetWidth;
      checkEl.classList.add("is-fresh");
    }
    return view;
  }

  // --- Checks ---------------------------------------------------------------

  stopTaskCardAgentCheck(check) {
    if (check && check.abort) check.abort.abort();
  }

  startTaskCardAgentCheck() {
    const stage = this.taskCardAgent;
    this.stopTaskCardAgentCheck(stage.check);
    if (stage.face === "run") {
      // A run is read from memory, so there is nothing to check.
      this.paintTaskCardAgentStage();
      return;
    }
    const check = {
      phase: "pending", message: "", preview: null, recipes: new Map(),
      abort: typeof AbortController === "function" ? new AbortController() : null,
    };
    stage.check = check;
    this.paintTaskCardAgentStage();
    // The first paint comes before the first subprocess.
    window.setTimeout(() => {
      if (!this.taskCardAgentCheckIsOpen(check)) return;
      void this.runTaskCardAgentCheck(check).catch((error) => {
        console.error("[bob-navigation-hotkeys] Agent check failed", error);
        this.failTaskCardAgentCheck(check, "Could not check this task. Press r to try again");
      });
    }, 0);
  }

  taskCardAgentCheckIsOpen(check) {
    return this.taskCardAgentIsOpen() && this.taskCardAgent.check === check;
  }

  failTaskCardAgentCheck(check, message) {
    if (!this.taskCardAgentCheckIsOpen(check)) return;
    check.phase = "failed";
    check.message = message;
    this.settleTaskCardAgentCheck();
  }

  // The preview reads the note on disk, so save first. It never sees a draft.
  async runTaskCardAgentCheck(check) {
    const { session, lost } = this.taskCardAgent;
    // Nothing here could launch, whatever the preview says.
    if (lost || session.inbox || session.broken || (session.fresh && !session.catalog.recipes.length)) return;
    let message = "";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => window.setTimeout(resolve, TASK_CARD_AGENT_RETRY_MS));
      if (!this.taskCardAgentCheckIsOpen(check)) return;
      if (this.isLinkSession()) {
        // A linked note can change unseen. That starts a check of its own.
        await this.pullTaskCardAgentNote();
        if (!this.taskCardAgentCheckIsOpen(check) || !this.refreshTaskCardAgentNote()) return;
      }
      const saved = await this.saveTaskCardAgentNote(session);
      if (!this.taskCardAgentCheckIsOpen(check)) return;
      if (!saved) {
        message = "Could not save this note to check it. Press r to try again";
        continue;
      }
      const run = this.taskCardAgentPreviewRunner || runTaskCardAgentPreview;
      const preview = await run(session.target, {
        vaultBasePath: this.plugin && this.plugin.getVaultBasePath ? this.plugin.getVaultBasePath() : "",
        ...(check.abort ? { signal: check.abort.signal } : {}),
      });
      if (!this.taskCardAgentCheckIsOpen(check)) return;
      if (!preview.ok) {
        const reason = preview.message.replace(/\.$/, "");
        this.failTaskCardAgentCheck(check,
          preview.code === "desktop_required" ? reason : `${reason}. Press r to try again`);
        return;
      }
      if (taskCardAgentPreviewIsCurrent(preview, session.saved, session.machines)) {
        check.phase = "ready";
        check.preview = preview;
        this.settleTaskCardAgentCheck();
        this.checkTaskCardAgentCatalog();
        return;
      }
      message = "The check read an older copy of this note. Press r to try again";
    }
    this.failTaskCardAgentCheck(check, message);
  }

  // Ask SASE about one text, once per check. Returns whether it asked. Without
  // bob-sase, or with its server off, the macros stay unchecked.
  checkTaskCardAgentRecipe(text) {
    const { check } = this.taskCardAgent;
    if (check.phase !== "ready" || !text.trim() || check.recipes.has(text)) return false;
    const reply = { state: "unavailable", issues: [] };
    check.recipes.set(text, reply);
    const api = this.taskCardAgentRecipesApi();
    if (!api) return true;
    reply.state = "pending";
    const settle = (result) => {
      const known = result && result.state === "ok" && Array.isArray(result.issues);
      reply.state = known ? "ok" : "unavailable";
      reply.issues = known ? result.issues : [];
      if (this.taskCardAgentCheckIsOpen(check)) this.settleTaskCardAgentCheck();
    };
    try {
      Promise.resolve(api.check(text, {
        project: check.preview.projectKey, ...(check.abort ? { signal: check.abort.signal } : {}),
      })).then(settle, () => settle(null));
    } catch (_error) {
      reply.state = "unavailable";
    }
    return true;
  }

  // The configured texts too, so a row that SASE can't run is dim before it
  // is picked. The draft goes first, because a launch waits only for that.
  checkTaskCardAgentCatalog() {
    const { recipes, extras } = this.taskCardAgent.session.catalog;
    const asked = [...recipes, ...extras].filter(({ text }) => this.checkTaskCardAgentRecipe(text));
    if (asked.length) this.paintTaskCardAgentStage();
  }

  // A check or a reply came in. A queued launch runs once nothing is pending.
  settleTaskCardAgentCheck() {
    const stage = this.taskCardAgent;
    const { queued } = stage;
    const { state, message } = this.paintTaskCardAgentStage({ settled: true }).verdict;
    if (!queued || state === "pending") return;
    stage.queued = null;
    if (state === "blocked") {
      this.paintTaskCardAgentStage();
      new Notice(message);
      return;
    }
    void this.runTaskCardAgentGesture(() => this.commitTaskCardAgentLaunch(queued));
  }

  // --- The note underneath --------------------------------------------------

  watchTaskCardAgentNote() {
    const stage = this.taskCardAgent;
    const { workspace, vault, metadataCache } = this.app || {};
    // A sync writes in bursts, and the editor hears of a file change late.
    const changed = () => {
      if (stage.timer !== null || !this.taskCardAgentIsOpen(stage)) return;
      stage.timer = window.setTimeout(async () => {
        stage.timer = null;
        await this.pullTaskCardAgentNote(stage);
        // Under the Agent Card this waits for the return.
        if (this.taskCardAgentIsOpen(stage) && !this.opening && !stage.card) this.refreshTaskCardAgentNote();
      }, 100);
    };
    const listen = (owner, name, handler) => {
      if (!owner || typeof owner.on !== "function") return;
      const ref = owner.on(name, handler);
      stage.watch.push(() => owner.offref && owner.offref(ref));
    };
    stage.reread = changed;
    const { target } = stage.session;
    const { path } = target;
    listen(workspace, "editor-change", (editor) => { if (editor === this.taskCardAgentEditor(target)) changed(); });
    listen(vault, "modify", (file) => { if (file && file.path === path) changed(); });
    listen(vault, "delete", (file) => { if (file && file.path === path) changed(); });
    listen(vault, "rename", (_file, from) => { if (from === path) changed(); });
    listen(metadataCache, "changed", (file) => { if (file && file.path === path) changed(); });
    listen(workspace, "file-open", () => {
      if (stage.cardOpened && this.taskCardAgentIsOpen(stage) && this.taskCardAgentNoteIsGone()) this.leaveTaskCardForNote();
    });
    const agents = taskCardAgentsApi(this.app);
    if (agents && typeof agents.subscribe === "function") {
      const stop = agents.subscribe(changed);
      if (typeof stop === "function") stage.watch.push(stop);
    }
    const capacity = taskCardAgentMachineCapacityApi(this.app);
    if (capacity && typeof capacity.onChange === "function") {
      try {
        const stop = capacity.onChange(() => {
          if (this.taskCardAgentIsOpen(stage) && !this.opening && !stage.card && stage.face === "compose") {
            this.paintTaskCardAgentStage();
          }
        });
        if (typeof stop === "function") stage.watch.push(stop);
      } catch (_error) {
        // The stage stays open without live capacity updates.
      }
    }
    this.watchTaskCardAgentWaits(stage);
  }

  // Read the note and its agents again. Returns true when what is on screen
  // still holds. Otherwise the stage repaints and nothing is written.
  refreshTaskCardAgentNote({ pressed = false } = {}) {
    const stage = this.taskCardAgent;
    const { session } = stage;
    const contents = this.readTaskCardAgentNote();
    const waited = pressed || Boolean(stage.queued);
    if (contents === session.contents) return !stage.lost && this.refreshTaskCardAgentRuns(waited);
    stage.queued = null;
    if (stage.cardOpened && this.taskCardAgentNoteIsGone()) {
      this.leaveTaskCardForNote();
      return false;
    }
    const target = contents === null ? null : taskCardAgentRelocate(contents, session.target);
    const runs = target ? this.readTaskCardAgentRuns(target) : stage.runs;
    const next = target ? this.readTaskCardAgentSession(contents, target, runs) : null;
    if (next && next.closed && !session.closed && stage.cardOpened) {
      // The Agent Card closed the task, so this card is done too. A review
      // walk moves on from the line as it was.
      this.close();
      return false;
    }
    if (target) this.moveTaskCardAgentCard(session.target, target, contents);
    if (next && next.closed && !runs.list.length) {
      new Notice("This task is closed now");
      stage.session = next;
      this.leaveTaskCardAgentStage();
      return false;
    }
    stage.lost = !next || !next.ok;
    if (stage.lost) {
      stage.session = { ...session, contents };
      stage.todos.clear();
      this.startTaskCardAgentCheck();
      return false;
    }
    const claimed = runs.list.length > 0 && !session.linked;
    stage.runs = runs;
    const face = this.taskCardAgentFaceFor({ ...stage, session: next });
    // An edit elsewhere in the note leaves the choices alone.
    const same = target.rawLine === session.target.rawLine && !next.closed && next.broken === session.broken &&
      next.saved.payload === session.saved.payload && next.saved.machine === session.saved.machine;
    stage.session = same ? { ...next, choices: session.choices } : next;
    if (face === "run") {
      stage.note = claimed ? "An agent picked up this task" : waited ? TASK_CARD_AGENT_RUN_CHANGED : "";
    } else {
      stage.note = waited || !same ? TASK_CARD_AGENT_CHANGED : "";
    }
    stage.todos.clear();
    if (face !== stage.face) this.showTaskCardAgentFace(face);
    else this.startTaskCardAgentCheck();
    return false;
  }

  // The card under this stage describes the same task. Keep it on that line.
  moveTaskCardAgentCard(from, to, contents) {
    this.taskCardAgent.cardStale = true;
    if (this.isLinkSession()) {
      const resolved = this.linkSession.resolved.map((entry) => Object.freeze({
        ...entry, content: contents, line: to.line, rawLine: to.rawLine, displayText: cleanTaskDisplayText(to.rawLine),
      }));
      this.linkSession = Object.freeze({ ...this.linkSession, resolved: Object.freeze(resolved) });
      return;
    }
    if (this.reviewLineIndex === from.line) {
      this.reviewLineIndex = to.line;
      this.reviewBeforeLine = to.rawLine;
      if (this.reviewOriginContent !== null) this.reviewOriginContent = contents;
    }
    if (this.cursor && this.cursor.line === from.line) this.cursor = { ...this.cursor, line: to.line };
    this.lineText = to.rawLine;
  }

  // --- Choices --------------------------------------------------------------

  focusTaskCardAgentStage() {
    const listEl = this.taskCardAgent && this.taskCardAgent.els && this.taskCardAgent.els.listEl;
    if (listEl && typeof listEl.focus === "function") listEl.focus({ preventScroll: true });
  }

  actOnTaskCardAgent(action, value, openingKey = null) {
    const stage = this.taskCardAgent;
    if (!this.taskCardAgentIsOpen() || this.opening || stage.card) return;
    if (action === "back") {
      this.backOutOfTaskCardAgent();
      return;
    }
    if (stage.lost) return;
    if (stage.face === "run") {
      this.actOnTaskCardAgentRun(action, value);
      return;
    }
    const { session } = stage;
    if (action === "launch") this.submitTaskCardAgent(openingKey);
    else if (action === "take-back") this.takeBackTaskCardAgent();
    else if (action === "edit") this.editTaskCardAgentRecipe();
    else if (action === "retry") {
      stage.queued = null;
      stage.note = "";
      if (this.refreshTaskCardAgentNote()) this.startTaskCardAgentCheck();
    } else if (session.broken) {
      return;
    } else if (action === "select") {
      this.changeTaskCardAgent(taskCardAgentChoose(session, {
        workflow: value === TASK_CARD_AGENT_AS_WRITTEN ? null : value,
      }));
    } else if (action === "extra") {
      this.changeTaskCardAgent(taskCardAgentToggleExtra(session, value));
    } else if (action === "model") {
      this.changeTaskCardAgent(taskCardAgentChoose(session, {
        model: taskCardAgentNext(taskCardAgentModels(session), session.choices.model),
      }));
    } else if (action === "machine") {
      this.changeTaskCardAgent(taskCardAgentChoose(session, {
        machine: taskCardAgentNext(taskCardAgentMachines(session), session.choices.machine),
      }));
    }
  }

  // A choice this recipe can't take changes nothing and says why.
  changeTaskCardAgent(result) {
    const stage = this.taskCardAgent;
    stage.queued = null;
    stage.note = result.ok ? "" : result.message;
    if (result.ok) stage.session = { ...stage.session, choices: result.choices };
    this.paintTaskCardAgentStage();
  }

  moveTaskCardAgentRow(delta) {
    const { runs, rows: workflows } = this.taskCardAgentNow();
    const rows = runs || workflows.filter((row) => row.enabled);
    if (!rows.length) return;
    const at = rows.findIndex((row) => row.selected);
    const next = at < 0 ? (delta > 0 ? 0 : rows.length - 1) : (at + delta + rows.length) % rows.length;
    this.actOnTaskCardAgent("select", rows[next].id);
  }

  // --- Writes ---------------------------------------------------------------

  runTaskCardAgentGesture(run) {
    return runPickerLatchedGesture(this, run, {
      onError: () => new Notice("Could not change the task — see the console"),
    });
  }

  submitTaskCardAgent(openingKey = null) {
    const stage = this.taskCardAgent;
    if (stage.queued) return;
    const { state, message } = this.taskCardAgentNow().verdict;
    if (state === "idle") {
      stage.note = "Nothing to update. Change a choice first";
      this.paintTaskCardAgentStage();
      return;
    }
    void this.runTaskCardAgentGesture(async () => {
      await this.pullTaskCardAgentNote(stage);
      if (!this.taskCardAgentIsOpen(stage) || !this.refreshTaskCardAgentNote({ pressed: true })) return false;
      stage.note = "";
      if (state === "blocked") {
        new Notice(message);
        return false;
      }
      const { session } = stage;
      const plan = taskCardAgentLaunchPlan(session, taskCardAgentDraft(session));
      if (!plan.ok) {
        new Notice(plan.message);
        return false;
      }
      const launch = { session, plan, approval: null };
      if (!session.armed) {
        launch.approval = await this.approveTaskCardAgentTodos(launch, openingKey);
        if (!launch.approval) return false;
      }
      if (!this.taskCardAgentLaunchHolds(launch)) return false;
      const { verdict } = this.taskCardAgentNow();
      if (verdict.state === "pending") {
        stage.queued = launch;
        this.paintTaskCardAgentStage();
        return false;
      }
      if (verdict.state === "blocked") {
        new Notice(verdict.message);
        return false;
      }
      return this.commitTaskCardAgentLaunch(launch);
    });
  }

  // The whole note with the draft in it, so the recipe's own TODOs count. An
  // answer is asked for once and holds until the markers change.
  taskCardAgentTodoRequest({ session, plan }) {
    const { path, line } = session.target;
    const at = { path, line: line + 1 };
    return {
      gesture: "arm", before: { [path]: session.contents }, after: { [path]: plan.updated },
      targets: [{ before: at, after: at }],
    };
  }

  taskCardAgentTodosHold(launch, approval = launch.approval) {
    return agentTodoVerify(this.app, approval, this.taskCardAgentTodoRequest(launch), {
      read: this.taskCardTodoReader(),
    });
  }

  async approveTaskCardAgentTodos(launch, openingKey) {
    const stage = this.taskCardAgent;
    if (stage.approval && this.taskCardAgentTodosHold(launch, stage.approval)) return stage.approval;
    const { confirmed, approval } = await agentTodoConfirm(this.app, this.taskCardAgentTodoRequest(launch), {
      openingKeys: openingKey ? [openingKey] : [], read: this.taskCardTodoReader(),
    });
    if (!this.taskCardAgentIsOpen(stage)) return null;
    this.focusTaskCardAgentStage();
    if (!confirmed) {
      this.refreshTaskCardAgentNote();
      return null;
    }
    stage.approval = approval;
    return approval;
  }

  // A launch belongs to one task, note text and set of choices.
  taskCardAgentLaunchHolds({ session }) {
    return this.taskCardAgentIsOpen() && this.taskCardAgent.session === session &&
      this.refreshTaskCardAgentNote({ pressed: true });
  }

  async commitTaskCardAgentLaunch(composed) {
    const launch = await this.logTaskCardAgentRuns(composed);
    if (!launch) return false;
    const { session, plan } = launch;
    const { waits } = this.taskCardAgent;
    const applied = await this.commitTaskCardAgent(
      session.armed ? "update agent" : session.linked ? "run agent again" : "launch agent", session, plan,
      () => session.armed || this.taskCardAgentTodosHold(launch),
    );
    if (!applied) return false;
    const machine = taskCardAgentMachineName(session.choices.machine, session.machines);
    const words = [
      `${session.armed ? "Updated" : "Armed"}${machine ? `${taskSaseMachineIsAuto(machine) ? " ·" : " for"} @${machine}` : ""}`, taskCardAgentSummary(session),
      waits && waits.chip,
    ].filter(Boolean);
    const { arming, target } = session;
    await this.announceTaskCardAgentToday(words, arming ? [{ path: target.path, arming }] : []);
    await this.settleTaskCardAgentWalk(arming);
    return true;
  }

  // A new tag that also stamps the task pulled it into today by hand, which
  // answers for it in a review walk.
  async settleTaskCardAgentWalk(arming = null) {
    if (this.reviewOrigin) {
      await this.settleReviewOrigin(arming && arming.stamp ? "link-today" : "tags", { hideAdded: false });
    }
  }

  // At most one write for each press.
  async commitTaskCardAgent(label, session, plan, allowed = () => true) {
    const stage = this.taskCardAgent;
    // Everything a write rests on. `text` is what a file holds as it is written.
    const holds = (text = session.contents) => {
      if (stage.committed || !this.taskCardAgentIsOpen(stage) || stage.session !== session) return false;
      if (!this.refreshTaskCardAgentNote({ pressed: true })) return false;
      if (text === session.contents && allowed()) return true;
      stage.note = stage.face === "run" ? TASK_CARD_AGENT_RUN_CHANGED : TASK_CARD_AGENT_CHANGED;
      this.paintTaskCardAgentStage();
      return false;
    };
    const write = async () => {
      await this.pullTaskCardAgentNote(stage);
      stage.committed = await this.writeTaskCardAgentNote(session, plan, holds);
      return stage.committed;
    };
    const applied = label ? await this.runInboxRoutedCommit({ label }, write) : await write();
    if (applied && stage.committed) return true;
    // Still here, so show the note as it is now.
    stage.committed = false;
    if (this.taskCardAgentIsOpen(stage) && this.refreshTaskCardAgentNote()) this.paintTaskCardAgentStage();
    return false;
  }

  takeBackTaskCardAgent() {
    const { session } = this.taskCardAgent;
    if (!session.armed) return;
    this.taskCardAgent.queued = null;
    void this.runTaskCardAgentGesture(async () => {
      const plan = taskCardAgentTagged(session, false);
      if (!plan.ok) {
        new Notice(plan.message);
        return false;
      }
      const { contents, target } = session;
      const still = taskCardAgentStillLinked(taskCardAgentToday(this.app, { path: target.path, line: target.line, contents }));
      if (!(await this.commitTaskCardAgent("take back agent", session, plan))) return false;
      new Notice(["Request taken back", still, "An agent that already picked it up keeps running"].filter(Boolean).join(" · "));
      await this.settleTaskCardAgentWalk();
      return true;
    });
  }

  editTaskCardAgentRecipe() {
    const { session } = this.taskCardAgent;
    this.taskCardAgent.queued = null;
    void this.runTaskCardAgentGesture(async () => {
      const plan = taskCardAgentEditPlan(session, taskCardAgentDraft(session));
      if (!plan.ok) {
        new Notice(plan.message);
        return false;
      }
      if (!(await this.commitTaskCardAgent("", session, plan))) return false;
      this.leaveTaskCardForNote();
      await this.showTaskCardAgentRecipe(session, plan);
      return true;
    });
  }

  // --- Leaving and keys -----------------------------------------------------

  // One layer for each press: a queued launch first, then the next run of a
  // task with an agent, then the stage.
  backOutOfTaskCardAgent() {
    const stage = this.taskCardAgent;
    if (this.opening) return;
    if (stage.queued) {
      stage.queued = null;
      this.paintTaskCardAgentStage();
      return;
    }
    if (stage.face === "compose" && stage.again) {
      stage.note = "";
      this.showTaskCardAgentFace("run");
      return;
    }
    this.leaveTaskCardAgentStage();
  }

  leaveTaskCardAgentStage() {
    const { cardStale, runsStale, session } = this.taskCardAgent;
    if (session.closed && this.isLinkSession()) {
      // The card never opens on a link to a closed task, so don't go back to it.
      this.close();
      return;
    }
    this.returnToTaskCard({ rebuild: runsStale && !cardStale });
    if (!cardStale) return;
    this.refreshPropertyItems();
    this.refreshTaskCardPreviews();
  }

  handleTaskCardAgentEscape(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat !== true && !this.taskCardAgent.card) this.backOutOfTaskCardAgent();
  }

  handleTaskCardAgentKeydown(event) {
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.isComposing === true || event.keyCode === 229) {
      stop();
      return;
    }
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const key = String(event.key || "");
    if (isTaskCardCloseKeydown(event) || (plain && key === "Backspace")) {
      this.handleTaskCardAgentEscape(event);
      return;
    }
    // A button reached with Tab does its own thing.
    const pressed = event.target && String(event.target.tagName || "").toUpperCase() === "BUTTON";
    if (pressed && (key === "Enter" || key === " ")) return;
    const down = (plain && key === "ArrowDown") || isCtrlKey(event, "n");
    if (down || (plain && key === "ArrowUp") || isCtrlKey(event, "p")) {
      stop();
      if (!this.opening) this.moveTaskCardAgentRow(down ? 1 : -1);
      return;
    }
    if (!plain) return;
    const action = this.taskCardAgentKeyAction(key, event.shiftKey === true);
    if (!action) return;
    stop();
    // A key held from the card, or held here, never launches twice.
    if (event.repeat !== true) this.actOnTaskCardAgent(action[0], action[1], key);
  }

  taskCardAgentKeyAction(key, shift) {
    if (key === "@") return ["machine"];
    if (shift) return null;
    const { session, face, runs } = this.taskCardAgent;
    if (key === "Enter") return ["launch"];
    if (face === "run") {
      const run = /^[1-9]$/.test(key) && runs.list.length > 1 ? runs.list[Number(key) - 1] : null;
      if (run) return ["select", run.id];
      const action = { e: "edit", n: "again", x: "take-back" }[key.toLowerCase()];
      return action && !session.closed && (action !== "take-back" || session.armed) ? [action] : null;
    }
    if (key === "0") return session.asWritten ? ["select", TASK_CARD_AGENT_AS_WRITTEN] : null;
    if (/^[1-9]$/.test(key)) {
      const recipe = session.catalog.recipes[Number(key) - 1];
      return recipe ? ["select", recipe.id] : null;
    }
    const letter = key.toLowerCase();
    if (letter === "e") return ["edit"];
    if (letter === "r") return ["retry"];
    if (letter === "x") return session.armed ? ["take-back"] : null;
    if (letter === "m") return taskCardAgentModels(session).length > 1 ? ["model"] : null;
    return session.catalog.extras.some((extra) => extra.key === letter) ? ["extra", letter] : null;
  }
}
