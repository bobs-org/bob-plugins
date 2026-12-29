// Run again files the earlier runs in the task's Agent Log before it asks for
// the next one, so that no run is lost when its 🤖 link is replaced. Bob Ledger
// Tools does the write (`api.taskAgents.log`), and says for each run whether it
// can be filed. With `agents.run_log` off it says no, and nothing here happens.

const TASK_CARD_AGENT_LOG_LATE = "Logged, but not launched: this note hasn't caught up. Press Enter again";

class BulletPropertyPickerTaskCardAgentLogMixin extends FilteredPickerModal {
  // Resolves to the launch to commit: the same one when there is nothing to
  // log, or one for the note as Bob left it. Null means that nothing may
  // launch, and the stage says why.
  async logTaskCardAgentRuns(launch) {
    const stage = this.taskCardAgent;
    const { session } = launch;
    const runs = session.linked && !session.armed ? stage.runs.list.filter(({ entry }) => entry && entry.logs === true) : [];
    if (!runs.length) return launch;
    if (!this.taskCardAgentLaunchHolds(launch)) return null;
    const { path, rawLine } = session.target;
    const api = taskCardAgentsApi(this.app);
    let problem = "";
    for (const { entry } of runs) {
      let reply = null;
      try {
        reply = await api.log(entry, { path, text: rawLine });
      } catch (_error) {
        reply = null;
      }
      if (!reply || reply.ok !== true) {
        problem = `Not launched. ${(reply && reply.message) || "This run could not be logged"}`;
        break;
      }
    }
    if (!this.taskCardAgentIsOpen(stage)) return null;
    await this.pullTaskCardAgentNote(stage);
    if (!this.taskCardAgentIsOpen(stage)) return null;
    const next = this.followTaskCardAgentLog(session);
    if (!next) {
      // The note is not what this launch was made for, so it is shown again.
      this.refreshTaskCardAgentNote();
      if (problem && this.taskCardAgentIsOpen(stage)) stage.note = problem;
    } else if (problem || runs.some(({ pathPart }) => this.taskCardAgentLinksRun(next.target, pathPart))) {
      stage.note = problem || TASK_CARD_AGENT_LOG_LATE;
    } else {
      const plan = taskCardAgentLaunchPlan(next, taskCardAgentDraft(next));
      if (plan.ok) return { ...launch, session: next, plan };
      stage.note = `Not launched. ${plan.message}`;
    }
    if (this.taskCardAgentIsOpen(stage)) this.paintTaskCardAgentStage();
    return null;
  }

  taskCardAgentLinksRun({ rawLine }, pathPart) {
    return taskCardAgentLinks(rawLine, taskCardAgentFolder(this.taskCardAgentConfigOptions()))
      .some((link) => link.pathPart.toLowerCase() === pathPart.toLowerCase());
  }

  // Move the stage onto the note as Bob left it, with every choice kept.
  // Returns the new session, or null when more than the log has changed.
  followTaskCardAgentLog(session) {
    const stage = this.taskCardAgent;
    const contents = this.readTaskCardAgentNote();
    const target = contents === null ? null : taskCardAgentRelocate(contents, session.target);
    if (!target) return null;
    const runs = this.readTaskCardAgentRuns(target);
    const read = this.readTaskCardAgentSession(contents, target, runs);
    if (!read.ok || read.closed || read.armed || read.broken ||
      read.saved.payload !== session.saved.payload || read.saved.machine !== session.saved.machine) return null;
    // Still the next run of this recipe, though its links may be gone.
    const { linked, fresh, asWritten, choices } = session;
    const next = { ...read, linked, fresh, asWritten, choices };
    this.moveTaskCardAgentCard(session.target, target, contents);
    Object.assign(stage, { session: next, runs, runsStale: true, again: runs.list.length > 0 });
    stage.todos.clear();
    return next;
  }
}
