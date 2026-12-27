// --- Agent links in today's note: the runtime and `api.agentToday` v1 ---------
// `BobLedgerToolsAgentTodayMixin`, installed in `310-install-methods.js`. It
// feeds the rule (`142w`) with today's note as the Today cache last read it, and
// asks `bob` for the one thing that writes: `bob agents today -w`. The `#agent`
// capsule and the Task Card both read their words here.

const AGENT_TODAY_TIMEOUT_MS = 15000;

function agentTodayKey(path, blockId) {
  return `${path}#^${blockId}`;
}

// The one task of a `bob agents today -t … -f json` report.
function agentTodayDecode(stdout) {
  const report = JSON.parse(String(stdout));
  const [task] = (report && report.schema_version === 1 && report.tasks) || [];
  return task && typeof task.outcome === "string"
    ? { ok: true, report: task }
    : { ok: false, code: "bad-shape", message: "bob agents today did not answer for the task." };
}

class BobLedgerToolsAgentTodayMixin {
  resetAgentToday() {
    this.agentTodayMemo = null;
    this.agentTodayShown = "";
  }

  // --- What the rule reads -----------------------------------------------------

  // Today's note as `{ path, day, places, had }`, or null until the Today cache
  // has read it. `day` is null while there is no such note.
  agentTodayLedger() {
    const source = this.isTodayCacheReady() ? this.pomodoroTaskThemeTodayLedger : null;
    if (!source) return null;
    if (!this.agentTodayMemo || this.agentTodayMemo.source !== source) {
      const { path, content } = source;
      const day = content === "" && !this.app.vault.getAbstractFileByPath(path) ? null : content;
      const places = agentTodayWaiting(day) ? new Map() : agentTodayPlaces(day, this.agentTodayResolver(path));
      this.agentTodayMemo = { source, path, day, places, had: this.agentTodayReceipt() };
    }
    return this.agentTodayMemo;
  }

  agentTodayResolver(dailyPath) {
    return (target) => {
      const file = target === "" ? { path: dailyPath } : this.resolveTodayLink(target, dailyPath);
      return file ? file.path : null;
    };
  }

  // The tasks today has already had, by bob's receipt. A device without one,
  // such as a phone, has no answer, so it never says that a link stays out.
  agentTodayReceipt() {
    try {
      const [fs, os, nodePath] = ["fs", "os", "path"].map(planRequireOptionalNodeModule);
      const state = process.env.XDG_STATE_HOME || nodePath.join(os.homedir(), ".local", "state");
      const receipt = JSON.parse(fs.readFileSync(nodePath.join(state, "bob-cli", "agents", "today.json"), "utf8"));
      if (receipt.schema_version !== 1 || receipt.date !== this.todayLocalDate()) return new Set();
      const tasks = receipt.vaults[fs.realpathSync(this.statsVaultBasePath())] || [];
      return new Set(tasks.map(({ route, block_id: blockId }) => agentTodayKey(route, blockId)));
    } catch (error) {
      return new Set();
    }
  }

  agentTodayTaskIsOpen(id) {
    return (planBlockTasks(this.app) || []).some((task) => unblockedGlyphTaskId(task) === id && blocksTaskIsOpen(task));
  }

  // --- The capsule ----------------------------------------------------------------

  // What the capsule of the tagged task on `line` says about its link, or "".
  agentTodayCapsuleLine(path, line) {
    try {
      const today = this.agentTodayLedger();
      if (!today || !path) return "";
      const block = taskTodoTrailingBlockId(line);
      const key = block && agentTodayKey(path, block.id);
      return agentTodayCapsuleLine(today.places.get(key), today.had.has(key));
    } catch (error) {
      return "";
    }
  }

  // Repaint the capsules once today's note has other links than they show.
  agentTodayLedgerChanged() {
    try {
      const today = this.agentTodayLedger();
      const shown = today ? JSON.stringify([...today.places, ...today.had]) : "";
      if (shown === this.agentTodayShown) return;
      this.agentTodayShown = shown;
      this.refreshTaskTagMarkEditors();
      this.refreshAgentWaitCapsulesInReading();
    } catch (error) {
      // The capsules keep their last words.
    }
  }

  // --- api.agentToday v1 -------------------------------------------------------------

  agentTodayApi() {
    return Object.freeze({
      version: 1,
      forTask: (task) => this.agentTodayForTask(task),
      link: (task) => this.agentTodayLink(task),
    });
  }

  // What tagging the task on the one-based `line` of `text` with `#agent` does
  // to today's note, or null while that note is still being read. Read-only.
  agentTodayForTask({ path, line, text }) {
    try {
      const today = this.agentTodayLedger();
      if (!today) return null;
      const row = String(text).split("\n")[line - 1].replace(/\r$/, "");
      const block = taskTodoTrailingBlockId(row);
      const type = this.taskTypeEffectiveTypeFor({ path, line, text });
      const [link] = agentTodayPlan({
        day: today.day,
        resolve: this.agentTodayResolver(today.path),
        exempt: this.taskTypeSources().exempt,
        had: this.agentTodayReceipt(),
        tasks: [{
          key: block && agentTodayKey(path, block.id),
          standing: agentTodayStanding(row, this.todayLocalDate(), (id) => this.agentTodayTaskIsOpen(id)),
          type: type && { key: pomodoroThemeKeyOf(type), name: taskTypeThemeNameOf(type) },
        }],
      });
      return Object.freeze({ ...link, text: agentTodayText(link) });
    } catch (error) {
      return null;
    }
  }

  // Bob reads and writes today's note on disk, so unsaved edits go there first.
  async agentTodaySaveLedger() {
    const { path } = this.agentTodayLedger() || {};
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      if (path && view && view.file && view.file.path === path && typeof view.save === "function") await view.save();
    }
  }

  // Let bob add the link of a saved, tagged task. Resolves to what today's note
  // says now, or to null when bob could not run or refused. Never rejects.
  async agentTodayLink({ path, blockId }) {
    try {
      await this.agentTodaySaveLedger();
    } catch (error) {
      return null;
    }
    const args = ["agents", "today", "-w", "-t", `[[${path.replace(/\.md$/i, "")}#^${blockId}]]`, "-f", "json"];
    const { ok, report } = await bobSpawnJson(args, agentTodayDecode, {
      commandLabel: "bob agents today",
      execFile: this.agentTodayExecFile,
      resolveBobPath: () => this.apiStatsBobPath(),
      getVaultPath: () => this.statsVaultBasePath(),
      timeout: AGENT_TODAY_TIMEOUT_MS,
    });
    return !ok ? null : Object.freeze({
      outcome: report.outcome,
      reason: report.reason || null,
      pomodoro: report.pomodoro || null,
      created: report.created === true,
      snoozedUntil: report.snoozed_until || null,
      text: report.text || null,
    });
  }
}
