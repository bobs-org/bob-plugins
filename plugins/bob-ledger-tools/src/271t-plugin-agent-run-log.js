// --- Log run: `d` on the Agent Card, and the runs that still stop --------------
// `BobLedgerToolsAgentRunLogMixin`, installed in `310-install-methods.js`. The
// rules and the words are `142y`. Bob does the write: this saves the open
// editors first, so that no autosave can undo it, and folds the log afterwards.
// Run again on the Task Card comes through `api.taskAgents.log` (`271p`).

const AGENT_RUN_LOG_SHOWN_MS = 4000;
const AGENT_RUN_LOG_POLL_MS = 40;

function agentRunLogPlainText(text) {
  return String(text).replace(/\r\n?/g, "\n");
}

// What a Markdown view holds, in either mode.
function agentRunLogViewText(view) {
  return agentRunLogPlainText(typeof view.getViewData === "function" ? view.getViewData() : view.editor.getValue());
}

// The zero-based lines of a task and of its Agent Log header, over a CodeMirror
// document, or null without the task. `log` is null without a log.
function agentRunLogPlace(doc, blockId) {
  const note = taskAnatomyNoteModelForDoc(doc);
  const lines = (note && agentWaitNoteFacts(note).blocks.get(blockId)) || [];
  if (lines.length !== 1) return null;
  const [task] = lines;
  const header = note.rows.find((row) => row.ownerLine === task && row.role === "log-header" && row.kind === "agent");
  return { task, log: header ? header.lineIndex : null };
}

function agentRunLogIsFolded(state, lineIndex) {
  const line = state.doc.line(lineIndex + 1);
  let folded = false;
  foldedRanges(state).between(line.from, line.to, (from) => {
    folded = folded || (from >= line.from && from <= line.to);
  });
  return folded;
}

// Whether a zero-based line is the task or one of the lines under it.
function agentRunLogOwns(doc, task, lineIndex) {
  const indent = (text) => /^[ \t]*/.exec(text)[0].replace(/\t/g, "    ").length;
  const own = indent(doc.line(task + 1).text);
  for (let at = task + 1; at <= lineIndex; at += 1) {
    const { text } = doc.line(at + 1);
    if (text.trim() && indent(text) <= own) return false;
  }
  return lineIndex >= task;
}

class BobLedgerToolsAgentRunLogMixin {
  agentRunLogEnabled() {
    return agentConfigSwitch(AGENT_RUN_LOG_CONFIG_KEY);
  }

  // --- The write -----------------------------------------------------------------

  agentRunLogViews(paths) {
    return this.app.workspace.getLeavesOfType("markdown")
      .map(({ view }) => view)
      .filter((view) => view && view.file && paths.includes(view.file.path));
  }

  // Bob reads and writes files, so every open editor of `paths` goes to disk
  // first. Resolves to whether the disk now holds what they show.
  async agentRunLogSave(paths) {
    try {
      const views = this.agentRunLogViews(paths);
      for (const view of views) await view.save();
      for (const view of views) {
        if (agentRunLogPlainText(await this.app.vault.read(view.file)) !== agentRunLogViewText(view)) return false;
      }
      return true;
    } catch (_error) {
      return false;
    }
  }

  // File one run. Resolves to `{ ok, report, keptForTag, shown }` or to
  // `{ ok: false, code, message }`, and never rejects. `shown` resolves once the
  // open editors of the task's note have the new text, or to false.
  async agentRunLogRun({ file, stem, state, keepRecipe = false }) {
    const args = (keep) => agentRunLogArgs(stem, state, keep);
    if (!file || !args(false)) return { ok: false, code: "unavailable" };
    let task;
    try {
      task = this.agentCardTaskLink(file);
      if (!task.note) throw new Error("no note");
    } catch (_error) {
      return { ok: false, code: "task_not_found" };
    }
    const { note, blockId } = task;
    if (!(await this.agentRunLogSave([note.path, file.path]))) return { ok: false, code: "save-failed" };
    // A tag that is there already asks for the next run, with this very recipe.
    let keptForTag = false;
    try {
      const { text, line } = await this.agentCardBoundTask(file);
      keptForTag = line > 0 && agentWaitIsTagged(text.split(/\r\n?|\n/)[line - 1]);
    } catch (_error) {
      return { ok: false, code: "task_not_found" };
    }
    const before = this.agentRunLogViews([note.path]).map((view) => [view, this.agentRunLogLook(view, blockId)]);
    let result;
    try {
      const spawn = typeof this.agentCardSpawnJson === "function" ? this.agentCardSpawnJson.bind(this) : bobSpawnJson;
      result = await spawn(args(keepRecipe || keptForTag), agentRunLogDecode, {
        commandLabel: "bob agents drop --log",
        resolveBobPath: () => this.apiStatsBobPath(),
        getVaultPath: () => (typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null),
      });
    } catch (_error) {
      result = null;
    }
    if (!result || !result.ok) return result || { ok: false, code: "spawn-failed", message: "" };
    return { ...result, keptForTag, shown: this.agentRunLogShow(note, blockId, before) };
  }

  // --- The editors around it -----------------------------------------------------

  // What to put back afterwards: whether the log was open, and whether the
  // cursor was on this task. Null where there is no editor to look at.
  agentRunLogLook(view, blockId) {
    try {
      if (typeof view.getMode === "function" && view.getMode() !== "source") return null;
      const { state } = view.editor.cm;
      const place = agentRunLogPlace(state.doc, blockId);
      if (!place) return null;
      const cursor = state.doc.lineAt(state.selection.main.head).number - 1;
      return {
        isOpen: place.log !== null && !agentRunLogIsFolded(state, place.log),
        isHere: agentRunLogOwns(state.doc, place.task, cursor),
      };
    } catch (_error) {
      return null;
    }
  }

  async agentRunLogShow(note, blockId, before) {
    const until = Date.now() + AGENT_RUN_LOG_SHOWN_MS;
    let shown = true;
    for (const [view, look] of before) {
      try {
        for (;;) {
          if (!view.file || view.file.path !== note.path) break;
          if (agentRunLogPlainText(await this.app.vault.read(note)) === agentRunLogViewText(view)) {
            if (look) this.agentRunLogTidy(view, blockId, look);
            break;
          }
          if (Date.now() >= until) {
            shown = false;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, AGENT_RUN_LOG_POLL_MS));
        }
      } catch (_error) {
        shown = false;
      }
    }
    return shown;
  }

  // Fold the log, unless it was open, and keep the cursor on the task.
  agentRunLogTidy(view, blockId, { isOpen, isHere }) {
    try {
      const { cm } = view.editor;
      const { state } = cm;
      const place = agentRunLogPlace(state.doc, blockId);
      if (!place) return false;
      const spec = {};
      if (place.log !== null && !isOpen && foldable && foldEffect && !agentRunLogIsFolded(state, place.log)) {
        const header = state.doc.line(place.log + 1);
        const range = foldable(state, header.from, header.to);
        if (range) spec.effects = foldEffect.of(range);
      }
      const { head } = state.selection.main;
      const at = state.doc.lineAt(head).number - 1;
      const hidden = place.log !== null && !isOpen && at > place.log && agentRunLogOwns(state.doc, place.log, at);
      if ((isHere && at !== place.task) || hidden) {
        const task = state.doc.line(place.task + 1);
        const column = head - state.doc.lineAt(head).from;
        spec.selection = { anchor: Math.min(task.from + column, task.to) };
      }
      if (spec.effects || spec.selection) cm.dispatch(spec);
      return true;
    } catch (_error) {
      return false;
    }
  }

  // --- The Agent Card -------------------------------------------------------------

  async agentRunLogFromCard(modal) {
    const { model } = modal;
    if (modal.closed || modal.agentCardActionPending || !model || !model.logKind || !modal.agentCardHasAction("drop")) {
      return { ok: false, code: "unavailable" };
    }
    const stem = agentCardSafeStem(model.agentStem);
    const isOwn = Boolean(stem) && stem === agentCardSafeStem(modal.stem);
    const wasLogged = model.pill.state === "logged";
    modal.agentCardActionStarted();
    const result = isOwn
      ? await this.agentRunLogRun({ file: modal.file, stem, state: model.runState })
      : { ok: false, code: "unavailable" };
    try { new Notice(agentRunLogNotice(result)); } catch (_error) {}
    if (result.ok) modal.filed = true;
    if (modal.closed) return result;
    // Without a change to the agent note, the cache has nothing to report.
    if (result.ok && (wasLogged || result.report.changed === false)) modal.agentCardRefreshFromCache();
    else modal.agentCardActionFinished(result.ok);
    return result;
  }

  // --- api.taskAgents --------------------------------------------------------------

  // Files the run of one `forTask` entry before its task runs again. The task
  // keeps its recipe. `text` is the task's line. Resolves to `{ ok, shown,
  // message }`; `message` says why not.
  async taskAgentsLog(entry, { path, text } = {}) {
    const refuse = (code) => ({ ok: false, shown: false, message: agentRunLogProblem({ code }) });
    try {
      const runLog = this.agentRunLogEnabled();
      if (!runLog) return refuse("run_log_off");
      const { file, facts } = this.agentCardNote(entry.pathPart, path, null);
      const context = { runLog, stem: entry.stem, lineText: text, folder: this.agentWalkFolder() };
      if (agentRunLogKind(facts, context) !== "log" || facts.agent !== entry.stem) return refuse("state_conflict");
      const result = await this.agentRunLogRun({ file, stem: entry.stem, state: facts.state, keepRecipe: true });
      if (!result.ok) return { ok: false, shown: false, message: agentRunLogProblem(result) };
      return { ok: true, shown: await result.shown, message: "" };
    } catch (_error) {
      return refuse("");
    }
  }

  // The logged runs that the next one still waits for, as `{ name, machine }`:
  // nobody has confirmed yet that they are over. `line` is zero-based.
  taskAgentsStopping({ path, contents, line } = {}) {
    try {
      if (!/agent log/i.test(String(contents || ""))) return Object.freeze([]);
      return this.agentRunLogStopping(path, taskAnatomyNoteModel(contents), line);
    } catch (_error) {
      return Object.freeze([]);
    }
  }

  agentRunLogStopping(path, note, line) {
    const stopping = [];
    if (note && agentWaitNoteFacts(note).logs.has(line)) {
      const machines = this.agentMachines();
      for (const { pathPart, stem } of agentLogRunsOf(note, line, this.agentWalkFolder())) {
        const { facts } = this.agentCardNote(pathPart, path, machines);
        if (!agentRunIsLogged(facts) || facts.logSettledAt) continue;
        stopping.push(Object.freeze({ name: agentWalkName(facts.agent, stem), machine: agentRunMachineName(facts) }));
      }
    }
    return Object.freeze(stopping);
  }

  // --- The `#agent` capsule ---------------------------------------------------------

  // What the capsule says besides its machine: the run it waits for, then the
  // link in today's note. `source` is the capsule's place, `{ doc, line }` in an
  // editor or `{ contents, line }` in a rendered note, with a zero-based line.
  agentCapsuleLines(path, text, { doc, contents, line }) {
    let waits = "";
    try {
      const note = doc ? taskAnatomyNoteModelForDoc(doc) : this.agentRunLogRenderedNote(contents);
      if (note && agentWaitNoteFacts(note).logs.has(line)) {
        // Only such a capsule can change with an agent note.
        this.agentRunLogCapsules = true;
        waits = agentStoppingRunsText(this.agentRunLogStopping(path, note, line));
      }
    } catch (_error) {
      waits = "";
    }
    return [waits && `Waits for ${waits}`, this.agentTodayCapsuleLine(path, text)].filter(Boolean).join("\n");
  }

  // The model of a rendered note, or null when it can hold no Agent Log. The
  // capsules of one note ask one after the other, so the last one is kept.
  agentRunLogRenderedNote(contents) {
    if (!/agent log/i.test(contents)) return null;
    const last = this.agentRunLogRendered;
    if (last && last.contents === contents) return last.note;
    const note = taskAnatomyNoteModel(contents);
    this.agentRunLogRendered = { contents, note };
    return note;
  }

  setupAgentRunLog() {
    this.agentRunLogCapsules = false;
    this.register(this.taskAgentsSubscribe(() => {
      if (!this.agentRunLogCapsules) return;
      this.agentRunLogCapsules = false;
      this.refreshTaskTagMarkEditors();
      this.refreshAgentWaitCapsulesInReading();
    }));
  }
}

// --- The question before a run is stopped, inside the card ------------------------

AgentCardModal.prototype.agentRunLogAsk = function () {
  if (this.logQuestionEl) return true;
  const { logQuestion } = this.model;
  const doc = this.agentCardDoc();
  const actions = this.cardEl && this.cardEl.querySelector(".bob-agent-card-actions");
  if (!logQuestion || !doc || !actions) return false;
  const el = agentCardEl(doc, "div", "bob-agent-run-log-question");
  el.setAttribute("role", "group");
  el.setAttribute("aria-labelledby", "bob-agent-run-log-title");
  el.appendChild(agentCardEl(doc, "div", "bob-agent-run-log-title", logQuestion.title)).setAttribute("id", "bob-agent-run-log-title");
  el.appendChild(agentCardEl(doc, "div", "bob-agent-run-log-detail", logQuestion.detail)).setAttribute("id", "bob-agent-run-log-detail");
  const buttons = el.appendChild(agentCardEl(doc, "div", "bob-agent-run-log-buttons"));
  const button = (key, keyName, label, className, run) => {
    const made = buttons.appendChild(agentCardEl(doc, "button", className));
    made.setAttribute("type", "button");
    made.setAttribute("aria-keyshortcuts", keyName);
    made.appendChild(agentCardEl(doc, "kbd", "bob-agent-card-key", key));
    made.appendChild(agentCardEl(doc, "span", "bob-agent-card-action-label", label));
    made.addEventListener("click", (event) => {
      bobCardConsume(event);
      run();
    });
    return made;
  };
  const confirm = button("↵", "Enter", AGENT_RUN_LOG_LABELS.stop, "mod-warning", () => this.agentRunLogConfirm());
  confirm.setAttribute("aria-describedby", "bob-agent-run-log-detail");
  this.logBackEl = button("esc", "Escape", "Back", "", () => this.agentRunLogCancel());
  actions.setAttribute("hidden", "");
  actions.parentNode.insertBefore(el, actions);
  this.logQuestionEl = el;
  this.cardEl.querySelector(".bob-agent-card-hint").textContent = "↵ stop and log · esc back";
  confirm.focus?.();
  return true;
};

AgentCardModal.prototype.agentRunLogClose = function () {
  const el = this.logQuestionEl;
  this.logQuestionEl = null;
  this.logBackEl = null;
  if (!el) return false;
  el.parentNode.removeChild(el);
  this.cardEl.querySelector(".bob-agent-card-actions").removeAttribute("hidden");
  this.cardEl.querySelector(".bob-agent-card-hint").textContent = this.model.hint;
  return true;
};

AgentCardModal.prototype.agentRunLogCancel = function () {
  if (this.agentRunLogClose()) this.agentCardFocus();
};

AgentCardModal.prototype.agentRunLogConfirm = function () {
  if (!this.agentRunLogClose()) return;
  this.agentCardFocus();
  void this.agentCardPlugin.agentRunLogFromCard(this);
};

// Only Enter answers. A second `d` never confirms the first one.
AgentCardModal.prototype.agentRunLogQuestionKey = function (event) {
  if (!agentCardPlainKey(event, "enter")) return;
  bobCardConsume(event);
  if (this.logBackEl && event.target && this.logBackEl.contains(event.target)) this.agentRunLogCancel();
  else this.agentRunLogConfirm();
};
