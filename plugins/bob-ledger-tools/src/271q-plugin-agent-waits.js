// --- Agent waits: the runtime behind the marks and `api.agentWaits` v1 --------
// `BobLedgerToolsAgentWaitsMixin`, installed in `310-install-methods.js`. It
// feeds the rule (`142u`) from what Obsidian already has: the relation index
// for note text and links, the metadata cache for agent notes, and the shared
// config for the setting. It runs no subprocess and writes nothing. While no
// label holds an agent it looks at nothing but that setting.

const AGENT_WAITS_TICK_NAME = "agent-waits";
const AGENT_WAITS_REFRESH_MS = 120;
const AGENT_WAITS_NO_LINES = Object.freeze(new Map());
// `tasks` maps a tagged task to its entry, by block ID and by line text.
// `targets` maps a task's locator to the entries that wait for it.
const AGENT_WAITS_NOTHING = Object.freeze({
  tasks: AGENT_WAITS_NO_LINES, targets: AGENT_WAITS_NO_LINES, paths: new Set(), rule: "", verdicts: "", signature: "",
});

function agentWaitsTextKey(path, text) {
  return `${path}\n${text.trimEnd()}`;
}

class BobLedgerToolsAgentWaitsMixin {
  resetAgentWaits() {
    this.agentWaitsListeners = new Set();
    this.agentWaitsRuleMemo = null;
    // Counts what the relation index does not: agent notes and note names.
    this.agentWaitsEpoch = 0;
    this.agentWaitsNames = null;
    this.agentWaitsModels = new WeakMap();
    this.agentWaitsDocs = new WeakMap();
    this.agentWaitsMemo = null;
    this.agentWaitsShown = AGENT_WAITS_NOTHING;
    this.agentWaitsTimer = null;
  }

  setupAgentWaits() {
    const changed = () => this.scheduleAgentWaitsRefresh();
    const stale = () => {
      this.agentWaitsEpoch += 1;
      changed();
    };
    const cleanups = [
      this.relationIndexOnChange(changed),
      // Any change to an agent note, from the agent walk's own listeners.
      this.taskAgentsSubscribe(stale),
      // Picks up an edit of the setting within a minute.
      this.subscribeMinuteTick(AGENT_WAITS_TICK_NAME, () => this.refreshAgentWaits()),
    ];
    for (const event of ["create", "delete", "rename"]) {
      this.registerEvent(this.app.vault.on(event, (file) => {
        if (!this.agentWaitsNames || !/\.md$/i.test(String(file && file.path || ""))) return;
        this.agentWaitsNames = null;
        stale();
      }));
    }
    this.register(() => {
      for (const cleanup of cleanups) cleanup();
      clearTimeout(this.agentWaitsTimer);
      this.agentWaitsTimer = null;
    });
  }

  // --- What the rule reads -----------------------------------------------------

  // The setting as last read. Null at first, so the first paint reads it.
  agentWaitsRule() {
    return this.agentWaitsRuleMemo ? this.agentWaitsRuleMemo.rule : this.agentWaitsReadRule();
  }

  // Re-stat the shared config. A device without one, such as a phone, has no
  // labels; a config that cannot be read holds an error and draws nothing.
  agentWaitsReadRule() {
    const known = this.agentWaitsRuleMemo;
    const snapshot = sharedConfigSnapshotSafe({});
    if (known && snapshot && snapshot.status === "unstable") return known.rule;
    const { status = "unavailable", configPath, fingerprint } = snapshot || {};
    const key = [status, configPath, fingerprint].join("\n");
    if (known && known.key === key) return known.rule;
    const isAbsent = status === "missing" || status === "unavailable";
    const rule = status === "ok" || isAbsent
      ? agentWaitRule(isAbsent ? null : snapshot.parsed)
      : agentWaitBrokenRule(`the config is ${status}`);
    this.agentWaitsRuleMemo = { key, rule };
    return rule;
  }

  // Everything an answer depends on, besides an editor's unsaved text.
  agentWaitsKey(rule) {
    return [rule.key, this.agentWalkFolder(), this.relationIndexState.generation, this.agentWaitsEpoch].join("\n");
  }

  // The rule over the vault. `live` is `{ path, doc }` of the editor that asks:
  // its text comes before the saved note's.
  agentWaitsReader(live) {
    return new AgentWaits({
      rule: this.agentWaitsRule(),
      folder: this.agentWalkFolder(),
      note: (path) => this.agentWaitsNote(path, live),
      resolve: (from, name) => {
        if (!this.agentWaitsNames && name !== "") {
          this.agentWaitsNames = agentWaitNoteIndex(this.app.vault.getMarkdownFiles().map((file) => file.path));
        }
        return agentWaitResolve(this.agentWaitsNames, from, name);
      },
      facts: (linkPath) => {
        const facts = this.agentWalkFacts(linkPath, null);
        // The agent walk reports back once the note is indexed.
        if (facts === AGENT_WALK_UNINDEXED) this.taskAgentsUnindexed = true;
        return facts;
      },
      statusType: (symbol) => this.taskLinkMarkStatusTypeFor(symbol),
    });
  }

  // A note's model, null when there is no such note, or undefined while its
  // text is on the way: the relation index reads it, then reports a change.
  agentWaitsNote(path, live) {
    if (live && live.path === path) return taskAnatomyNoteModelForDoc(live.doc) || undefined;
    const overlay = this.relationIndexOverlay;
    const isOverlay = Boolean(overlay && overlay.path === path);
    const source = isOverlay ? overlay : this.relationIndexFiles.get(path);
    if (source) {
      let note = this.agentWaitsModels.get(source);
      if (!note) {
        note = (isOverlay && this.agentWaitsEditorNote(source.content)) || taskAnatomyNoteModel(source.content);
        this.agentWaitsModels.set(source, note);
      }
      return note;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || Array.isArray(file.children)) return null;
    this.relationIndexScheduleTargetRead(file);
    return undefined;
  }

  // The active editor's own model, which its other marks have built already.
  agentWaitsEditorNote(content) {
    const view = getActiveMarkdownView(this.app);
    const doc = view && view.editor && view.editor.cm && view.editor.cm.state.doc;
    return doc && taskTodoDocText(doc) === content ? taskAnatomyNoteModelForDoc(doc) : null;
  }

  // --- Answers -------------------------------------------------------------------

  // What each tagged task of an open editor waits for, by zero-based line. A
  // task without a wait label, or whose answer is still being read, is absent.
  agentWaitsForDoc(path, doc) {
    try {
      const rule = this.agentWaitsRule();
      if (!rule.holds || !path) return AGENT_WAITS_NO_LINES;
      const key = this.agentWaitsKey(rule);
      const known = this.agentWaitsDocs.get(doc);
      if (known && known.key === key && known.path === path) return known.lines;
      const requests = agentRequestsForDoc(doc);
      const lines = new Map();
      if (requests.size && taskTodoDocText(doc).includes(AGENT_WAIT_BLOCK_WORD)) {
        const reader = this.agentWaitsReader({ path, doc });
        for (const line of requests.keys()) {
          reader.pending = false;
          const waits = reader.waitsFor(path, line);
          if (waits.length && !reader.pending) lines.set(line, waits);
        }
      }
      this.agentWaitsDocs.set(doc, { key, path, lines });
      return lines;
    } catch (error) {
      return AGENT_WAITS_NO_LINES;
    }
  }

  // Every tagged task in the vault that a wait label holds or has let go.
  agentWaitsSnapshot() {
    try {
      const rule = this.agentWaitsRule();
      if (!rule.holds) return AGENT_WAITS_NOTHING;
      const key = this.agentWaitsKey(rule);
      if (!this.agentWaitsMemo || this.agentWaitsMemo.key !== key) {
        this.agentWaitsMemo = { key, snapshot: this.agentWaitsBuildSnapshot(rule) };
      }
      return this.agentWaitsMemo.snapshot;
    } catch (error) {
      return AGENT_WAITS_NOTHING;
    }
  }

  // The notes that hold a link with a wait label.
  agentWaitsSources(rule) {
    return new Set(this.relationIndexState.edges
      .filter((edge) => rule.labels.has(relationLabelKey(edge.label)))
      .map((edge) => edge.source.path));
  }

  agentWaitsBuildSnapshot(rule) {
    const reader = this.agentWaitsReader(null);
    const entries = [];
    for (const path of this.agentWaitsSources(rule)) {
      const note = this.agentWaitsNote(path, null);
      if (!note) continue;
      for (const [line, { blocked }] of agentRequestIndex(note.texts, note.markdown)) {
        reader.pending = false;
        const waits = reader.waitsFor(path, line);
        if (!waits.length || reader.pending) continue;
        const { blockId, title } = reader.task({ path, line });
        entries.push(Object.freeze({ path, line, text: note.texts[line], blockId, title, blocked, waits }));
      }
    }
    const tasks = new Map();
    const targets = new Map();
    const paths = new Set();
    for (const entry of entries) {
      paths.add(entry.path);
      const text = agentWaitsTextKey(entry.path, entry.text);
      // Two tasks with one text: neither line says which of them it is.
      tasks.set(text, tasks.has(text) ? null : entry);
      if (entry.blockId) tasks.set(agentWaitLocator(entry.path, entry.blockId), entry);
      const locators = agentWaitsUnfinished(entry.waits).map((wait) => wait.locator).filter(Boolean);
      for (const locator of new Set(locators)) {
        paths.add(agentWaitLocated(locator).path);
        targets.set(locator, [...(targets.get(locator) || []), entry]);
      }
    }
    const named = (entry) => [entry.path, entry.blockId || `${entry.line} ${entry.text}`];
    return Object.freeze({
      tasks,
      targets,
      paths,
      rule: rule.key,
      // What the waiting tasks say, and everything both ends say.
      verdicts: JSON.stringify(entries.map((entry) => [...named(entry), entry.waits])),
      signature: JSON.stringify([rule.key, entries.map((entry) => [...named(entry), entry.title, entry.blocked, entry.waits])]),
    });
  }

  // What the tagged task on a line waits for, or null. `target` holds its
  // `blockId`, its line's `text`, or both.
  agentWaitsOf(path, { blockId, text }) {
    const { tasks } = this.agentWaitsSnapshot();
    if (!tasks.size) return null;
    const entry = (blockId && tasks.get(agentWaitLocator(path, blockId))) ||
      (typeof text === "string" && tasks.get(agentWaitsTextKey(path, text)));
    return entry ? entry.waits : null;
  }

  // How many tasks, open or closed, have an agent that started from the work of
  // `{ path, blockId }`. A run that began before that work first ended did not:
  // its link came later.
  agentWaitsStartedFrom({ path, blockId }) {
    try {
      const rule = this.agentWaitsRule();
      const target = rule.holds ? this.agentWaitsPlace({ path, blockId }) : null;
      if (!target) return 0;
      const folder = this.agentWalkFolder();
      const runs = (note, place) => agentWalkLinks(note.texts[place.line], folder)
        .map(({ linkPath }) => this.agentCardNote(linkPath, place.path, null).facts);
      const ends = runs(this.agentWaitsNote(path, null), target)
        .map((facts) => Date.parse((facts && facts.endedAt) || "")).filter(Number.isFinite);
      const landed = ends.length ? Math.min(...ends) : -Infinity;
      const reader = this.agentWaitsReader(null);
      const locator = agentWaitLocator(path, blockId);
      let count = 0;
      for (const source of this.agentWaitsSources(rule)) {
        const note = this.agentWaitsNote(source, null);
        if (!note) continue;
        for (const line of agentWaitNoteFacts(note).rows.keys()) {
          const place = { path: source, line };
          if (reader.startsAfter(place, locator) && runs(note, place).some((facts) =>
            agentWaitRunStarted(facts) && !(Date.parse(facts.launchedAt || "") < landed))) count += 1;
        }
      }
      return count;
    } catch (error) {
      return 0;
    }
  }

  // --- Changes ------------------------------------------------------------------

  scheduleAgentWaitsRefresh() {
    if (this.agentWaitsTimer) return;
    this.agentWaitsTimer = setTimeout(() => {
      this.agentWaitsTimer = null;
      this.refreshAgentWaits();
    }, AGENT_WAITS_REFRESH_MS);
  }

  // Repaint what draws a wait, when some wait has changed.
  refreshAgentWaits() {
    this.agentWaitsReadRule();
    const before = this.agentWaitsShown;
    const after = this.agentWaitsSnapshot();
    if (after.signature === before.signature) return false;
    this.agentWaitsShown = after;
    this.refreshAgentWaitMarks();
    if (after.verdicts !== before.verdicts) {
      // The capsule's sentence names the waits, and so do links to the task.
      this.refreshTaskTagMarkEditors();
      this.refreshAgentWaitCapsulesInReading();
    }
    // The setting also says which relation rows carry agent marks.
    if (after.verdicts !== before.verdicts || after.rule !== before.rule) this.scheduleTaskLinkAgentMarksRefresh();
    for (const subscription of Array.from(this.agentWaitsListeners)) {
      if (!this.agentWaitsListeners.has(subscription)) continue;
      try {
        subscription.listener();
      } catch (error) {
        // One bad listener never silences the others.
      }
    }
    return true;
  }

  // --- api.agentWaits v1 -----------------------------------------------------------

  agentWaitsApi() {
    return Object.freeze({
      version: 1,
      labels: () => Object.freeze(Array.from(this.agentWaitsRule().labels.values())),
      forTask: (task) => this.agentWaitsForTask(task),
      waitingOn: (task) => this.agentWaitsWaitingOn(task),
      subscribe: (listener) => this.agentWaitsSubscribe(listener),
    });
  }

  // The place of `{ path, text }` or `{ path, blockId }`, over the text on
  // screen, or null. A line that occurs twice names no task.
  agentWaitsPlace({ path, blockId, text }) {
    this.refreshRelationIndexOverlay();
    this.flushRelationIndexPublish();
    const note = this.agentWaitsNote(String(path || ""), null);
    if (!note) return null;
    const id = blockId || (taskTodoTrailingBlockId(String(text || "")) || {}).id;
    const wanted = String(text || "").trimEnd();
    const lines = (id && agentWaitNoteFacts(note).blocks.get(id)) ||
      Array.from(note.markdown.tasks.keys()).filter((line) => note.texts[line].trimEnd() === wanted);
    return lines.length === 1 && note.markdown.tasks.has(lines[0]) ? { path, line: lines[0] } : null;
  }

  // What a task waits for, tagged or not, or null: no label holds an agent, no
  // such task, or a note is still being read.
  agentWaitsForTask(task) {
    try {
      if (!this.agentWaitsRule().holds) return null;
      const place = this.agentWaitsPlace(task || {});
      if (!place) return null;
      const reader = this.agentWaitsReader(null);
      const waits = reader.waitsFor(place.path, place.line);
      if (reader.pending) return null;
      const chip = agentWaitChip(waits);
      return Object.freeze({
        ready: !chip,
        chip,
        waits: Object.freeze(waits.map((wait) => {
          const { path, blockId } = wait.locator ? agentWaitLocated(wait.locator) : { path: null, blockId: null };
          const note = path && this.agentWaitsNote(path, null);
          const text = note ? note.texts[agentWaitNoteFacts(note).blocks.get(blockId)[0]] : null;
          return Object.freeze({ ...wait, words: AGENT_WAIT_REASONS[wait.reason][1], path, blockId, text });
        })),
      });
    } catch (error) {
      return null;
    }
  }

  // The tagged open tasks that still wait for a task. `startsNext` means that
  // checking the task off is all that one of them still needs.
  agentWaitsWaitingOn(task) {
    try {
      if (!this.agentWaitsRule().holds) return AGENT_WAIT_NONE;
      const place = this.agentWaitsPlace(task || {});
      const note = place && this.agentWaitsNote(place.path, null);
      const block = note && taskTodoTrailingBlockId(note.texts[place.line]);
      const locator = block && agentWaitLocator(place.path, block.id);
      return Object.freeze(((locator && this.agentWaitsSnapshot().targets.get(locator)) || []).map((entry) => {
        const open = agentWaitsUnfinished(entry.waits);
        const { path, line, text, blockId, title } = entry;
        return Object.freeze({
          path, line, text, blockId, title,
          state: open.find((wait) => wait.locator === locator).state,
          startsNext: !entry.blocked && open.every((wait) => wait.locator === locator),
        });
      }));
    } catch (error) {
      return AGENT_WAIT_NONE;
    }
  }

  agentWaitsSubscribe(listener) {
    if (typeof listener !== "function") return () => {};
    const subscription = { listener };
    this.agentWaitsListeners.add(subscription);
    return () => { this.agentWaitsListeners.delete(subscription); };
  }
}
