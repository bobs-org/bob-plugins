// The Agent stage on a task that already has an agent. It opens on the run
// face, which reads nothing but memory and starts no process. The Agent Card
// keeps every verb on a run: this only opens it and comes back. `n` turns the
// stage into the composer for the next run.

const TASK_CARD_AGENT_RUN_CHANGED = "This note changed. Check it and press the key again.";

class BulletPropertyPickerTaskCardAgentRunsMixin extends FilteredPickerModal {
  readTaskCardAgentRuns(target) {
    const line = { path: String(target.path || this.filePath || ""), rawLine: target.rawLine };
    return taskCardAgentRuns(
      taskCardAgentsApi(this.app), line, taskCardAgentFolder(this.taskCardAgentConfigOptions()),
    );
  }

  // The tasks whose agents come first, read again for every paint. Without
  // one, a logged run of this very task may still have to stop.
  readTaskCardAgentWaits(target) {
    const path = String(target.path || this.filePath || "");
    const waits = agentWaitsOfTask(this, { path, rawLine: target.rawLine }, cleanTaskDisplayText(target.rawLine));
    if (waits && waits.chip) return waits;
    const contents = this.taskCardAgent ? this.taskCardAgent.session.contents : target.content ?? this.getEditorContent();
    return taskCardAgentStopWait(taskCardAgentsApi(this.app), { path, contents, line: target.line }) || waits;
  }

  // Those tasks live in other notes, so this note does not change with them. The
  // relation index also reports a note that was still being read.
  watchTaskCardAgentWaits(stage) {
    const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
    const { relationIndex, agentWaits } = (plugins && plugins["bob-ledger-tools"] && plugins["bob-ledger-tools"].api) || {};
    let timer = null;
    const changed = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (this.taskCardAgentIsOpen(stage) && !stage.card) this.paintTaskCardAgentStage();
      }, 100);
    };
    if (relationIndex && typeof relationIndex.onChange === "function") stage.watch.push(relationIndex.onChange(changed));
    if (agentWaits && typeof agentWaits.subscribe === "function") stage.watch.push(agentWaits.subscribe(changed));
  }

  // The composer is for a task without an agent, or for its next run while one
  // may start. Everything else about a linked task is the run face.
  taskCardAgentFaceFor({ runs, session, again }) {
    if (!runs.list.length) return "compose";
    return again && !session.closed && taskCardAgentRunAgain(runs, session).ok ? "compose" : "run";
  }

  // Draw a face from the start, and put the keys back on it.
  showTaskCardAgentFace(face) {
    const stage = this.taskCardAgent;
    this.stopTaskCardAgentCheck(stage.check);
    Object.assign(stage, { face, check: null, queued: null, approval: null });
    if (face === "run") stage.again = false;
    this.renderTaskCardAgentStage(stage.title);
    this.startTaskCardAgentCheck();
    this.focusTaskCardAgentStage();
  }

  paintTaskCardAgentRuns() {
    const stage = this.taskCardAgent;
    const view = this.taskCardAgentNow();
    paintTaskCardAgentRunView(stage.els, view);
    return view;
  }

  // The agents again, on the same note. Returns false when that took the next
  // run away from the composer, which nothing may launch from then.
  refreshTaskCardAgentRuns(waited = false) {
    const stage = this.taskCardAgent;
    if (!stage.runs.list.length) {
      // A logged run that has stopped since lets the next one start.
      const waits = JSON.stringify(this.readTaskCardAgentWaits(stage.session.target));
      if (stage.face === "compose" && waits !== JSON.stringify(stage.waits)) this.paintTaskCardAgentStage();
      return true;
    }
    const runs = this.readTaskCardAgentRuns(stage.session.target);
    const changed = JSON.stringify(runs) !== JSON.stringify(stage.runs);
    stage.runs = runs;
    if (changed) stage.runsStale = true;
    if (stage.face === "compose" && this.taskCardAgentFaceFor(stage) === "run") {
      stage.note = `${waited ? "Not launched. " : ""}${taskCardAgentRunAgain(runs, stage.session).reason}`;
      this.showTaskCardAgentFace("run");
      return false;
    }
    if (changed) this.paintTaskCardAgentStage();
    return true;
  }

  actOnTaskCardAgentRun(action, value) {
    const stage = this.taskCardAgent;
    const { closed } = stage.session;
    if (action === "select") {
      stage.pick = value;
      stage.note = "";
      this.paintTaskCardAgentStage();
    } else if (action === "launch") this.openTaskCardAgentCard();
    else if (closed) return;
    else if (action === "take-back") this.takeBackTaskCardAgent();
    else if (action === "edit") this.editTaskCardAgentRecipe();
    else if (action === "again") this.composeTaskCardAgentAgain();
  }

  composeTaskCardAgentAgain() {
    const stage = this.taskCardAgent;
    stage.note = "";
    // A change since the last paint is shown first. The key then counts for
    // what is on screen.
    if (!this.refreshTaskCardAgentNote({ pressed: true })) return;
    const { session, runs } = stage;
    const again = taskCardAgentRunAgain(runs, session);
    if (!again.ok) {
      stage.note = again.reason;
      this.paintTaskCardAgentStage();
      return;
    }
    // From the saved recipe, whatever an earlier try had picked.
    stage.session = this.readTaskCardAgentSession(session.contents, session.target, runs);
    stage.again = true;
    this.showTaskCardAgentFace("compose");
  }

  // --- The Agent Card on top ------------------------------------------------

  openTaskCardAgentCard() {
    const stage = this.taskCardAgent;
    this.refreshTaskCardAgentNote();
    if (!this.taskCardAgentIsOpen(stage) || stage.lost || stage.face !== "run") return;
    const { target } = stage.session;
    const { entry, pathPart } = taskCardAgentPicked(stage);
    if (!entry) {
      this.leaveTaskCardForNote();
      void Promise.resolve(this.app.workspace.openLinkText(pathPart, target.path, false)).catch(() => {});
      return;
    }
    const card = {};
    stage.card = card;
    let modal = null;
    try {
      modal = taskCardAgentsApi(this.app).open(entry, {
        path: target.path, text: target.rawLine, onClose: () => this.returnFromTaskCardAgentCard(stage, card),
      });
    } catch (_error) {
      modal = null;
    }
    if (modal) {
      stage.cardOpened = true;
      return;
    }
    if (stage.card === card) stage.card = null;
    new Notice("Could not open the Agent Card");
    this.focusTaskCardAgentStage();
  }

  // The Agent Card may have changed this task, its agents, or the open note.
  returnFromTaskCardAgentCard(stage, card) {
    if (stage.card !== card) return;
    stage.card = null;
    if (!this.taskCardAgentIsOpen(stage)) return;
    stage.cardOpened = true;
    stage.note = "";
    this.refreshTaskCardAgentNote();
    if (!this.taskCardAgentIsOpen(stage)) return;
    if (stage.place) stage.reread();
    this.paintTaskCardAgentStage();
    this.focusTaskCardAgentStage();
  }

  // "Open note" on the Agent Card puts another note where the card opened.
  taskCardAgentNoteIsGone() {
    const { workspace } = this.app || {};
    const leaves = workspace && workspace.getLeavesOfType ? workspace.getLeavesOfType("markdown") : [];
    const leaf = leaves.find(({ view }) => view && view.editor === this.editor);
    const file = leaf && leaf.view.file;
    return Boolean(file && file.path !== normalizeVaultRelativePath(this.filePath));
  }

  // Close the card for a place in a note. A review walk stays on this task.
  leaveTaskCardForNote() {
    const origin = this.reviewOrigin;
    this.reviewOrigin = null;
    if (origin && this.plugin && this.plugin.continueReviewWalkAfter) {
      void this.plugin.continueReviewWalkAfter(origin, { kind: "noop" });
    }
    this.close();
  }
}
