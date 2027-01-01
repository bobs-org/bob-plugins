// Idea note setting: turning a note's second note on or off also moves tasks,
// so the row takes no value. Choosing it previews `bob ideas enable` or
// `disable`, and Enter runs it (bob-cli docs/idea-notes.md). Bob decides which
// of the two applies and whether this machine may move tasks at all.
const PROPERTY_EDITOR_IDEA_NOTE_ID = "idea_note";
const PROPERTY_EDITOR_IDEA_NOTE_VERBS = Object.freeze({ ideas_enable: "enable", ideas_disable: "disable" });
const PROPERTY_EDITOR_IDEA_NOTE_UPDATE = "Update bob to turn an idea note on or off here.";
const PROPERTY_EDITOR_IDEA_NOTE_PREVIEW_TIMEOUT_MS = 30000;
// A run waits for the maintenance lock and syncs the vault before and after.
const PROPERTY_EDITOR_IDEA_NOTE_RUN_TIMEOUT_MS = 180000;
const PROPERTY_EDITOR_IDEA_NOTE_NAMED_TASKS = 3;

function propertyEditorIdeaNoteStage(stage) {
  return Boolean(stage && stage.settingStage === "idea-note");
}

function propertyEditorIdeaNoteArgs(verb, path, dryRun) {
  return ["ideas", verb, ...(dryRun ? ["-n"] : []), "-f", "json", "--", path];
}

// Bob exits 1 with a full report when it refuses, so a refusal is still a
// report here and the caller reads `ok` and `error` from it.
function propertyEditorIdeaNoteDecode(stdout, stderr) {
  let body = null;
  try { body = JSON.parse(String(stdout == null ? "" : stdout)); } catch (_) { body = null; }
  if (!propertyEditorSettingsObject(body) || body.schema_version !== 1 || typeof body.ok !== "boolean"
    || !propertyEditorSettingsObject(body.counts)) {
    return { ok: false, code: "unsupported", message: PROPERTY_EDITOR_IDEA_NOTE_UPDATE, detail: statsFirstLine(stderr) };
  }
  return { ok: true, report: body };
}

function propertyEditorIdeaNoteSpawn(plugin, verb, path, dryRun) {
  return bobSpawnJson(propertyEditorIdeaNoteArgs(verb, path, dryRun), propertyEditorIdeaNoteDecode, {
    execFile: plugin.ideaNoteExecFile,
    commandLabel: `bob ideas ${verb}`,
    resolveBobPath: () => typeof plugin.apiStatsBobPath === "function" ? plugin.apiStatsBobPath() : { path: "bob", source: "path" },
    getVaultPath: () => typeof plugin.statsVaultBasePath === "function" ? plugin.statsVaultBasePath() : null,
    timeout: dryRun ? PROPERTY_EDITOR_IDEA_NOTE_PREVIEW_TIMEOUT_MS : PROPERTY_EDITOR_IDEA_NOTE_RUN_TIMEOUT_MS,
    maxBuffer: BOB_SPAWN_MAX_BUFFER,
    firstLine: statsFirstLine,
  });
}

function propertyEditorIdeaNoteCount(count, one, many) {
  return `${Number.isInteger(count) ? count : 0} ${count === 1 ? one : many}`;
}

function propertyEditorIdeaNoteName(report) {
  const path = report && report.switch && report.switch.idea_note;
  return typeof path === "string" ? path.split("/").pop().replace(/\.md$/i, "") : "";
}

// What a run did, or would do: `creates sase_ideas and moves 78 parked tasks`.
function propertyEditorIdeaNoteSteps(verb, report, done) {
  const name = propertyEditorIdeaNoteName(report);
  const change = propertyEditorSettingsObject(report.switch) ? report.switch : {};
  const tasks = propertyEditorIdeaNoteCount(report.counts.moves, "task", "tasks");
  const say = (now, past) => done ? past : now;
  const steps = [];
  if (change.note === "created") steps.push(`${say("creates", "created")} ${name}`);
  if (verb === "enable") {
    steps.push(`${say("moves", "moved")} ${tasks}${change.note === "created" ? " there" : ` to ${name}`}`);
  } else {
    if (name) steps.push(`${say("brings", "brought")} ${tasks} home`);
    if (change.note === "deleted") steps.push(`${say("deletes", "deleted")} ${name}`);
    else if (change.key === "removed") steps.push(`${say("removes", "removed")} the idea_note key`);
  }
  return steps.join(" and ") || say("changes nothing", "nothing to change");
}

function propertyEditorIdeaNoteProblem(error) {
  const source = propertyEditorSettingsObject(error) ? error : {};
  return {
    code: String(source.code || "failed"),
    message: String(source.message || "bob ideas failed."),
    hint: String(source.hint || source.detail || ""),
  };
}

// The stage's lines for one preview: what it does, what to know, and whether
// Enter may run it.
function propertyEditorIdeaNotePreview(verb, outcome) {
  const report = outcome && outcome.ok === true ? outcome.report : null;
  if (!report) return { phase: "refused", problem: propertyEditorIdeaNoteProblem(outcome), notes: [] };
  const left = (Array.isArray(report.pairs) ? report.pairs : [])
    .flatMap((pair) => pair && Array.isArray(pair.left) ? pair.left : []);
  const notes = left.slice(0, PROPERTY_EDITOR_IDEA_NOTE_NAMED_TASKS)
    .map((task) => `Stays: ${[task.title, task.message].filter(Boolean).join(" — ")}`);
  if (left.length > notes.length) {
    const more = propertyEditorIdeaNoteCount(left.length - notes.length, "more task stays", "more tasks stay");
    notes.push(`${more}. bob ideas check lists every one.`);
  }
  const refusal = report.ok !== true ? report.error : report.cannot_apply;
  if (report.ok !== true || refusal) {
    return { phase: "refused", problem: propertyEditorIdeaNoteProblem(refusal), notes };
  }
  for (const warning of Array.isArray(report.warnings) ? report.warnings : []) {
    if (typeof warning === "string" && warning) notes.push(warning);
  }
  const files = propertyEditorIdeaNoteCount(report.counts.files, "note changes", "notes change");
  const steps = propertyEditorIdeaNoteSteps(verb, report, false);
  return { phase: "ready", problem: null, notes, text: `${steps[0].toUpperCase()}${steps.slice(1)}. ${files}.` };
}

function propertyEditorPaintIdeaNoteStage(doc, host, options) {
  const panel = propertyEditorCreateEl(doc, "section", "bob-property-editor-stage is-setting is-idea-note");
  const title = `${options.key} · turn ${options.turn}`;
  panel.setAttribute("data-property-stage", options.stageId);
  panel.setAttribute("data-setting-id", PROPERTY_EDITOR_IDEA_NOTE_ID);
  panel.setAttribute("data-idea-note-phase", options.phase);
  panel.setAttribute("aria-label", title);
  const line = (className, text, parent = panel) => {
    if (!text) return null;
    const element = propertyEditorCreateEl(doc, "div", className);
    propertyEditorSetText(element, text);
    parent.appendChild(element);
    return element;
  };
  line("bob-property-editor-stage-title", title);
  const preview = line("bob-property-editor-stage-preview", options.previewText);
  preview?.setAttribute("role", "status");
  preview?.setAttribute("aria-live", "polite");
  for (const note of options.notes) line("bob-property-editor-stage-note", note);
  const actions = propertyEditorCreateEl(doc, "div", "bob-property-editor-stage-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Idea note actions");
  const button = (action, label, disabled) => {
    const element = propertyEditorCreateEl(doc, "button", `bob-property-editor-stage-${action}`);
    element.setAttribute("type", "button");
    element.setAttribute("data-property-stage-action", action);
    element.disabled = disabled;
    propertyEditorSetText(element, label);
    actions.appendChild(element);
  };
  button("save", `Turn ${options.turn}`, options.phase !== "ready");
  button("cancel", "Cancel", options.phase === "running");
  panel.appendChild(actions);
  host.appendChild(panel);
  return { panel, input: null, band: null };
}

const propertyEditorPaintStageBeforeIdeaNote = propertyEditorPaintStage;
propertyEditorPaintStage = function propertyEditorPaintStageWithIdeaNote(doc, host, options, modal) {
  if (!doc || !host || !propertyEditorIdeaNoteStage(options)) {
    return propertyEditorPaintStageBeforeIdeaNote(doc, host, options, modal);
  }
  return propertyEditorPaintIdeaNoteStage(doc, host, options);
};

const propertyEditorActivateBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorActivate;
const propertyEditorStageViewBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorStageView;
const propertyEditorSaveStageBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorSaveStage;
const propertyEditorSyncPreviewBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorStageSyncPreview;
const propertyEditorReconcileBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorReconcile;
const propertyEditorKeyBeforeIdeaNote = PropertyEditorModal.prototype.propertyEditorOnKeyDown;
Object.assign(PropertyEditorModal.prototype, {
  async propertyEditorActivate(entry) {
    const row = entry && entry.row;
    if (!row || row.settingId !== PROPERTY_EDITOR_IDEA_NOTE_ID) return propertyEditorActivateBeforeIdeaNote.call(this, entry);
    if (this.closed) return false;
    if (this.pendingApply) return this.propertyEditorRefuseWhileSaving?.();
    if (row.settingDisabled === true) return propertyEditorSettingsNotice(this, "locked", row.disabledReason);
    const verb = PROPERTY_EDITOR_IDEA_NOTE_VERBS[row.settingAction];
    if (!verb || !this.propertyPlugin) return propertyEditorSettingsNotice(this, "unavailable", PROPERTY_EDITOR_IDEA_NOTE_UPDATE);
    if (this.stage) this.propertyEditorCancelStage({ quiet: true });
    this.stageSeq = (this.stageSeq || 0) + 1;
    this.stage = {
      id: this.stageSeq, rowId: entry.id, key: row.key, line: null, kind: "idea-note", wireKind: "text",
      settingId: PROPERTY_EDITOR_IDEA_NOTE_ID, settingStage: "idea-note", verb, value: "", items: [], itemDraft: "",
      revision: 0, previewText: "", suggestionIndex: -1, suggestionCatalog: [], notes: [], phase: "checking",
    };
    return this.propertyEditorPreviewIdeaNote();
  },

  async propertyEditorPreviewIdeaNote() {
    const stage = this.stage;
    stage.revision += 1;
    const revision = stage.revision;
    Object.assign(stage, { phase: "checking", previewText: "Checking which tasks would move…", notes: [] });
    this.refusal = null;
    this.announce = "";
    this.status = propertyEditorStatusChecking();
    this.paintPropertyEditor();
    const outcome = await propertyEditorIdeaNoteSpawn(this.propertyPlugin, stage.verb, this.filePath, true);
    if (this.closed || this.stage !== stage || stage.revision !== revision) return false;
    const preview = propertyEditorIdeaNotePreview(stage.verb, outcome);
    Object.assign(stage, { phase: preview.phase, notes: preview.notes });
    if (preview.problem) return this.propertyEditorRefuseIdeaNote(preview.problem);
    stage.previewText = preview.text;
    this.status = { kind: "ready", text: `Enter turns it ${stage.verb === "enable" ? "on" : "off"} · Esc cancels` };
    this.announce = preview.text;
    this.paintPropertyEditor();
    return { ok: true, stage };
  },

  propertyEditorRefuseIdeaNote(problem) {
    this.stage.phase = "refused";
    this.stage.previewText = problem.message;
    if (problem.hint) this.stage.notes = [problem.hint, ...this.stage.notes];
    return propertyEditorSettingsNotice(this, problem.code, problem.message, problem.hint);
  },

  async propertyEditorSaveStage() {
    const stage = this.stage;
    if (!propertyEditorIdeaNoteStage(stage)) return propertyEditorSaveStageBeforeIdeaNote.call(this);
    if (this.closed || this.pendingApply || stage.phase !== "ready") return null;
    const plugin = this.propertyPlugin;
    const turn = stage.verb === "enable" ? "on" : "off";
    this.pendingApply = true;
    Object.assign(stage, { phase: "running", previewText: `Turning it ${turn}. Bob syncs the vault too, so this can take a minute.`, notes: [] });
    this.status = { kind: "checking", text: `Turning the idea note ${turn}…` };
    this.paintPropertyEditor();
    let outcome;
    try {
      // Bob reads the files, so what is still in an editor has to be there.
      plugin.taskSettleFlushPending?.();
      const saved = await plugin.projectLifecycleSaveOpenMarkdownViews();
      outcome = saved && saved.ok === true ? await propertyEditorIdeaNoteSpawn(plugin, stage.verb, this.filePath, false) : saved;
    } catch (error) {
      outcome = { ok: false, code: "failed", message: error?.message || "bob ideas failed." };
    } finally {
      this.pendingApply = false;
    }
    const report = outcome && outcome.ok === true ? outcome.report : null;
    const problem = report && report.ok === true ? null : propertyEditorIdeaNoteProblem(report ? report.error : outcome);
    if (problem && problem.code === "timeout") {
      problem.message = "Bob did not answer in time. It may still have turned the idea note " + `${turn}.`;
      problem.hint = "Run bob ideas list to see.";
    }
    const text = problem ? problem.message
      : `Idea note ${turn}: ${propertyEditorIdeaNoteSteps(stage.verb, report, true)}.`;
    const warnings = report && Array.isArray(report.warnings) ? report.warnings.filter((item) => typeof item === "string" && item) : [];
    if (this.closed || this.stage !== stage) {
      try { new Notice([text, ...warnings].join("\n")); } catch (_) {}
      return outcome;
    }
    if (problem) {
      this.propertyEditorRefuseIdeaNote(problem);
      return outcome;
    }
    this.propertyEditorCancelStage({ quiet: true });
    let shown = null;
    try { shown = await plugin.apiPropertyShow(this.filePath); } catch (_) { shown = null; }
    if (this.closed) return outcome;
    if (shown && shown.ok === true && shown.report) this.propertyEditorReconcile(shown.report);
    this.refusal = null;
    this.status = { kind: "saved", text: [`✓ ${text}`, ...warnings].join(" · ") };
    this.announce = text;
    this.paintPropertyEditor();
    return outcome;
  },

  propertyEditorStageView() {
    const stage = this.stage;
    if (!propertyEditorIdeaNoteStage(stage)) return propertyEditorStageViewBeforeIdeaNote.call(this);
    const entry = this.propertyEditorStageFindRow(stage);
    return entry && {
      stageId: stage.id, key: entry.row.key, row: entry.row, kind: stage.kind, settingId: stage.settingId,
      settingStage: stage.settingStage, phase: stage.phase, turn: stage.verb === "enable" ? "on" : "off",
      previewText: stage.previewText, notes: stage.notes.slice(),
    };
  },

  // The props session has no draft of this stage, so it has nothing to say.
  propertyEditorStageSyncPreview() {
    if (!propertyEditorIdeaNoteStage(this.stage)) return propertyEditorSyncPreviewBeforeIdeaNote.call(this);
  },

  propertyEditorReconcile(report) {
    const before = this.report && this.report.fingerprint;
    propertyEditorReconcileBeforeIdeaNote.call(this, report);
    const stage = this.stage;
    if (this.closed || this.pendingApply || !propertyEditorIdeaNoteStage(stage)) return;
    if (before === (this.report && this.report.fingerprint)) return;
    // The note changed under the preview. Ask again, unless it was switched.
    const entry = propertyEditorSettingsFindEntry(this, stage.rowId);
    if (!entry || PROPERTY_EDITOR_IDEA_NOTE_VERBS[entry.row.settingAction] !== stage.verb) {
      this.propertyEditorCancelStage();
      return;
    }
    void this.propertyEditorPreviewIdeaNote();
  },

  propertyEditorOnKeyDown(event) {
    if (!propertyEditorIdeaNoteStage(this.stage)) return propertyEditorKeyBeforeIdeaNote.call(this, event);
    const modified = event.ctrlKey === true || event.metaKey === true || event.altKey === true;
    if (event.key === "Enter" && !modified) {
      event.preventDefault?.();
      event.stopPropagation?.();
      if (event.repeat === true || this.pendingApply) return;
      const focused = event.target?.closest?.("[data-property-stage-action]")?.getAttribute?.("data-property-stage-action");
      if (focused === "cancel") this.propertyEditorCancelStage();
      else void this.propertyEditorSaveStage();
      return;
    }
    const action = propertyEditorKeyAction(event);
    // Moving away cancels, as on every stage. Nothing else applies here.
    if (action && !["close", "up", "down", "top", "bottom"].includes(action)) {
      event.preventDefault?.();
      event.stopPropagation?.();
      return;
    }
    return propertyEditorKeyBeforeIdeaNote.call(this, event);
  },
});
