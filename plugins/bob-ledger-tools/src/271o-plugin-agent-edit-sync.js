// --- Agent edit sync: send an edited agent task out right away --------------
// `BobLedgerToolsAgentEditSyncMixin`, installed in `310-install-methods.js`.
// Five seconds after the last edit of a task that has `#agent`, or whose agent
// has not finished, the desktop app runs one `bob vault-sync`, so the machine
// that runs the agent need not wait for this computer's regular sync
// (docs/agent-task-changes.md). That sync still runs every minute, so an early
// one that finds another at work, or fails, says nothing and is not retried.
//
// The plugin compares the agent tasks of each saved note with the ones it had
// before, which covers typing, commands and `bob` alike. A change that a sync
// brought in looks the same and costs one more sync, which finds no work.

const AGENT_EDIT_SYNC_KEY = "syncAgentTaskEdits";
const AGENT_EDIT_SYNC_ARGS = Object.freeze(["vault-sync", "-q"]);
const AGENT_EDIT_SYNC_QUIET_MS = 5 * 1000;
// From the start of one sync to the start of the next.
const AGENT_EDIT_SYNC_GAP_MS = 10 * 1000;
const AGENT_EDIT_SYNC_TIMEOUT_MS = 5 * 60 * 1000;
const AGENT_EDIT_SYNC_NONE = Object.freeze([]);

// The archive and the copies that sync keeps hold no live tasks.
function agentEditSyncWatches(path) {
  return /\.md$/i.test(path) && !isDoneArchivePath(path) && !isConflictsNotePath(path);
}

// The tasks of a note that ask for an agent or link one on their own line,
// each with everything under it, as bob's agent task marker reads them. Blank
// lines and the order of the tasks say nothing.
function agentEditSyncTasks(text, folder) {
  if (!agentRequestsPossible(text) && !agentLinkMatchersFor(folder).prefilter.test(text)) {
    return AGENT_EDIT_SYNC_NONE;
  }
  const lines = text.split(/\r\n?|\n/);
  const found = [];
  for (const [index, task] of taskMarkdownIndex(lines, TASK_ANATOMY_DEFAULT_FILTER).tasks) {
    const armed = !TASK_TODO_CLOSED.has(task.statusSymbol) && taskTodoHasAgentTag(lines[index]);
    const links = agentLinkTokens(lines[index], folder).map((token) => token.pathPart);
    if (!armed && !links.length) continue;
    const block = lines.slice(index, task.lastIndex + 1).map((line) => line.trimEnd()).filter(Boolean);
    found.push({ armed, links, text: block.join("\n") });
  }
  return found;
}

// The tasks that differ between two versions of a note: as they were, then as
// they are. So a task that loses its `#agent` or is ticked off counts too.
function agentEditSyncChanged(before, after) {
  const missingFrom = (tasks) => {
    const texts = new Set(tasks.map((task) => task.text));
    return (task) => !texts.has(task.text);
  };
  return [...before.filter(missingFrom(after)), ...after.filter(missingFrom(before))];
}

class BobLedgerToolsAgentEditSyncMixin {
  setupAgentEditSync() {
    if (!Platform || Platform.isDesktopApp !== true) return;
    const { metadataCache, vault, workspace } = this.app;
    this.agentEditSync = {
      enabled: true,
      // Path → the note's agent tasks when last saved. A path that is not here
      // has none, once `seeded` says that every note was looked at.
      tasks: new Map(),
      seeded: false,
      editedAt: null,
      startedAt: -Infinity,
      running: false,
      timer: null,
    };
    void this.loadAgentEditSyncSetting();
    this.registerEvent(metadataCache.on("changed", (file, data) => this.agentEditSyncNoteSaved(file, data)));
    this.registerEvent(vault.on("rename", (file, oldPath) => this.agentEditSyncNoteRenamed(file, oldPath)));
    this.registerEvent(vault.on("delete", (file) => this.agentEditSync?.tasks.delete(file.path)));
    workspace.onLayoutReady(() => void this.seedAgentEditSync());
    this.register(() => {
      this.agentEditSyncTimers().clear(this.agentEditSync.timer);
      this.agentEditSync = null;
    });
  }

  agentEditSyncTimers() {
    return this.agentEditSyncClock || {
      now: () => performance.now(),
      set: (run, ms) => setTimeout(run, ms),
      clear: (handle) => clearTimeout(handle),
    };
  }

  // --- The setting -----------------------------------------------------------

  async loadAgentEditSyncSetting() {
    const state = this.agentEditSync;
    const stored = await this.loadLedgerToolsPluginData();
    state.enabled = !(stored && stored[AGENT_EDIT_SYNC_KEY] === false);
  }

  async saveAgentEditSyncSetting(enabled) {
    const state = this.agentEditSync;
    state.enabled = enabled;
    if (!enabled) {
      state.editedAt = null;
      this.scheduleAgentEditSync();
    }
    await this.saveLedgerToolsPluginDataPatch({ [AGENT_EDIT_SYNC_KEY]: enabled });
  }

  // --- What was edited -------------------------------------------------------

  // Learn the agent tasks there are, so that the first edit of any other task
  // in their notes is not taken for an edit of theirs.
  async seedAgentEditSync() {
    const state = this.agentEditSync;
    if (!state) return;
    const { metadataCache, vault } = this.app;
    const { prefilter } = agentLinkMatchersFor(this.agentWalkFolder());
    for (const file of vault.getMarkdownFiles()) {
      const cache = agentEditSyncWatches(file.path) ? metadataCache.getFileCache(file) : null;
      const mayHaveTasks = cache && (
        (cache.tags || []).some(({ tag }) => agentRequestsPossible(tag)) ||
        (cache.links || []).some(({ link }) => prefilter.test("[[" + link))
      );
      if (!mayHaveTasks || state.tasks.has(file.path)) continue;
      try {
        const text = await vault.cachedRead(file);
        if (!state.tasks.has(file.path)) this.rememberAgentEditSyncTasks(state, file.path, text);
      } catch (error) {
        // The note is gone, or its next save tells what is in it.
      }
    }
    state.seeded = true;
  }

  rememberAgentEditSyncTasks(state, path, text) {
    const tasks = agentEditSyncTasks(text, this.agentWalkFolder());
    if (tasks.length) state.tasks.set(path, tasks);
    else state.tasks.delete(path);
    return tasks;
  }

  // Obsidian saves a note every two seconds while it is typed in, and its
  // index then hands over the text.
  agentEditSyncNoteSaved(file, data) {
    const state = this.agentEditSync;
    if (!state || typeof data !== "string" || !agentEditSyncWatches(file.path)) return;
    const known = state.tasks.get(file.path);
    const tasks = this.rememberAgentEditSyncTasks(state, file.path, data);
    if (!known && !state.seeded) return;
    if (this.agentEditSyncConcerns(file.path, known || AGENT_EDIT_SYNC_NONE, tasks)) this.agentTaskEdited();
  }

  agentEditSyncNoteRenamed(file, oldPath) {
    const tasks = this.agentEditSync?.tasks;
    const known = tasks?.get(oldPath);
    if (!known) return;
    tasks.delete(oldPath);
    if (agentEditSyncWatches(file.path)) tasks.set(file.path, known);
  }

  // Whether an agent waits for, or works on, a task that differs. An agent
  // that finished, or that somebody bound by hand, reads no further edits.
  agentEditSyncConcerns(path, before, after) {
    return agentEditSyncChanged(before, after).some((task) =>
      task.armed || task.links.some((link) => agentNoteUnfinished(this.agentNoteFacts(link, path))));
  }

  // An open editor may hold an edit that is not saved yet.
  agentEditSyncIsTyping() {
    return this.app.workspace.getLeavesOfType("markdown").some(({ view }) => {
      const path = view?.file?.path;
      if (!path || !view.editor || !agentEditSyncWatches(path)) return false;
      const saved = this.agentEditSync.tasks.get(path) || AGENT_EDIT_SYNC_NONE;
      const shown = agentEditSyncTasks(view.editor.getValue(), this.agentWalkFolder());
      return this.agentEditSyncConcerns(path, saved, shown);
    });
  }

  // --- The sync --------------------------------------------------------------

  agentTaskEdited() {
    const state = this.agentEditSync;
    if (!state.enabled) return;
    state.editedAt = this.agentEditSyncTimers().now();
    this.scheduleAgentEditSync();
  }

  // One timer. An edit made while a sync runs waits for the end of it.
  scheduleAgentEditSync() {
    const state = this.agentEditSync;
    const timers = this.agentEditSyncTimers();
    timers.clear(state.timer);
    state.timer = null;
    if (state.editedAt === null || state.running) return;
    const due = Math.max(state.editedAt + AGENT_EDIT_SYNC_QUIET_MS, state.startedAt + AGENT_EDIT_SYNC_GAP_MS);
    state.timer = timers.set(() => {
      state.timer = null;
      if (this.agentEditSyncIsTyping()) this.agentTaskEdited();
      else void this.runAgentEditSync();
    }, Math.max(0, due - timers.now()));
  }

  async runAgentEditSync() {
    const state = this.agentEditSync;
    state.editedAt = null;
    state.startedAt = this.agentEditSyncTimers().now();
    state.running = true;
    const result = await bobSpawnJson(
      AGENT_EDIT_SYNC_ARGS,
      (stdout, stderr, exitCode) => ({ ok: exitCode === null, report: null }),
      {
        commandLabel: "bob vault-sync",
        execFile: this.agentEditSyncExecFile,
        resolveBobPath: () => this.apiStatsBobPath(),
        getVaultPath: () => this.statsVaultBasePath(),
        timeout: AGENT_EDIT_SYNC_TIMEOUT_MS,
      },
    );
    if (!result.ok) console.debug(`${result.message} The regular sync sends the edited task.`, result.detail);
    state.running = false;
    if (this.agentEditSync === state) this.scheduleAgentEditSync();
  }
}
