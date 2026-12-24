// Agent instructions setting: whole sentences on the shared List stage. Each
// item is one line, commas stay inside it, and nothing is suggested. A value
// Bob cannot read opens as YAML, because a list of what survived parsing would
// drop the rest on save.
const PROPERTY_EDITOR_INSTRUCTIONS_ID = "agent_instructions";
const PROPERTY_EDITOR_INSTRUCTIONS_UNREADABLE = /(?:^|_)(?:not_text|multiline|comment_dropped|unreadable)$/;
const PROPERTY_EDITOR_INSTRUCTIONS_FALLBACK = "agent_instructions must be text or a list of text items.";
const PROPERTY_EDITOR_INSTRUCTIONS_FOLD_NOTE = "Line breaks became spaces — each instruction is one line.";

function propertyEditorInstructionsItems(value) {
  return homeCardAgentInstructionItems(value) || [];
}

function propertyEditorInstructionsStage(stage) {
  return Boolean(stage && stage.settingId === PROPERTY_EDITOR_INSTRUCTIONS_ID && stage.settingStage === "list");
}

// Why Bob cannot read this value, or "" when the list stage is safe. Bob's own
// message wins; the value's shape is the backstop for a report without one.
function propertyEditorInstructionsProblem(modal, entry) {
  const row = entry && entry.row;
  if (!row || row.settingId !== PROPERTY_EDITOR_INSTRUCTIONS_ID || row.settingDeclared !== true) return "";
  const shared = Array.isArray(modal && modal.report && modal.report.warnings) ? modal.report.warnings : [];
  const findings = [
    ...(Array.isArray(row.issues) ? row.issues : []),
    ...shared.filter((warning) => propertyEditorSettingMatchesWarning(warning, row.settingId)),
  ].filter((issue) => issue && (issue.severity === "error"
    || PROPERTY_EDITOR_INSTRUCTIONS_UNREADABLE.test(String(issue.code || ""))));
  const messages = findings.map((issue) => String(issue.message || "").trim()).filter(Boolean);
  if (messages.length) return [...new Set(messages)].join(" · ");
  const source = propertyEditorSettingsDeclaredSource(modal, entry);
  const opaque = Boolean(source && source.row.opaque === true);
  if (!findings.length && !opaque && homeCardAgentInstructionItems(row.settingValue)) return "";
  const diagnostic = source && typeof source.row.diagnostic === "string" ? source.row.diagnostic.trim() : "";
  return diagnostic || PROPERTY_EDITOR_INSTRUCTIONS_FALLBACK;
}

function propertyEditorInstructionsBuild(current, draft) {
  const before = propertyEditorInstructionsItems(current);
  const items = Array.isArray(draft && draft.items) ? draft.items.slice() : before.slice();
  const extra = bobSoftLineFold(draft && draft.itemDraft).value.trim();
  if (extra) items.push(extra);
  const changed = propertyEditorSettingStageChanged(PROPERTY_EDITOR_INSTRUCTIONS_ID, before, items);
  const op = items.length
    ? propertyEditorSettingSetOp(PROPERTY_EDITOR_INSTRUCTIONS_ID, items)
    : propertyEditorSettingClearOp(PROPERTY_EDITOR_INSTRUCTIONS_ID);
  return { ok: true, value: items, warnLong: false, changed, ops: changed ? [op] : [] };
}

propertyEditorRegisterSettingStageHandler(PROPERTY_EDITOR_INSTRUCTIONS_ID, {
  kind: "list", wireKind: "list", items: propertyEditorInstructionsItems, suggest: false,
});

const propertyEditorPaintStageBeforeInstructions = propertyEditorPaintStage;
propertyEditorPaintStage = function propertyEditorPaintStageWithInstructions(doc, host, options, modal) {
  if (!doc || !host || !propertyEditorInstructionsStage(options)) {
    return propertyEditorPaintStageBeforeInstructions(doc, host, options, modal);
  }
  let input = options.keptInput || null;
  if (!input) {
    // bob-text: prose S16 one-line agent instruction that wraps as it grows.
    input = propertyEditorCreateEl(doc, "textarea", "bob-property-editor-stage-input is-instruction");
    input.value = String(options.itemDraft || "");
    bobSoftLineAttach(input, {
      onFold: () => {
        if (!propertyEditorInstructionsStage(modal && modal.stage)) return;
        modal.stage.instructionsFoldNote = PROPERTY_EDITOR_INSTRUCTIONS_FOLD_NOTE;
        modal.paintPropertyEditor?.();
      },
    });
  }
  const painted = propertyEditorPaintStageBeforeInstructions(doc, host, { ...options, keptInput: input }, modal);
  painted?.panel?.classList?.add?.("is-instructions");
  input.setAttribute("autocomplete", "off");
  bobSoftLineAutosize(input);
  return painted;
};

const propertyEditorActivateBeforeInstructions = PropertyEditorModal.prototype.propertyEditorActivate;
const propertyEditorResolveBeforeInstructions = PropertyEditorModal.prototype.propertyEditorResolveSettingStage;
const propertyEditorStageViewBeforeInstructions = PropertyEditorModal.prototype.propertyEditorStageView;
const propertyEditorAddItemBeforeInstructions = PropertyEditorModal.prototype.propertyEditorStageAddItem;
Object.assign(PropertyEditorModal.prototype, {
  propertyEditorResolveSettingStage(entry) {
    const problem = propertyEditorInstructionsProblem(this, entry);
    if (problem) return { ok: false, message: problem };
    return propertyEditorResolveBeforeInstructions.call(this, entry);
  },

  async propertyEditorActivate(entry) {
    const problem = this.closed || this.pendingApply || entry?.row?.settingDisabled === true
      ? "" : propertyEditorInstructionsProblem(this, entry);
    if (problem) return this.propertyEditorOpenInstructionsYaml(entry, problem);
    return propertyEditorActivateBeforeInstructions.call(this, entry);
  },

  // The YAML stage edits the source row but stays on the settings row, which
  // replaces the source row in the list.
  async propertyEditorOpenInstructionsYaml(entry, problem) {
    const source = propertyEditorSettingsDeclaredSource(this, entry);
    if (!source) return propertyEditorSettingsNotice(this, "yaml-unavailable", problem, "y opens YAML.");
    if (this.stage) this.propertyEditorCancelStage({ quiet: true });
    const opened = await this.propertyEditorStartYamlStage({
      id: entry.id, row: source.row, yamlOrdinal: source.selection.ordinal,
    });
    if (this.closed) return false;
    if (opened !== true) {
      if (this.stage) return false;
      const cause = this.refusal && this.refusal.message && this.refusal.message !== problem ? this.refusal.message : "";
      return propertyEditorSettingsNotice(this, "yaml-unavailable", problem, [cause, "y opens YAML."].filter(Boolean).join(" "));
    }
    this.stage.diagnostic = [problem, this.stage.diagnostic].filter(Boolean).join(" · ");
    this.announce = problem;
    this.paintPropertyEditor();
    return { ok: true, stage: this.stage };
  },

  propertyEditorStageView() {
    const view = propertyEditorStageViewBeforeInstructions.call(this);
    if (view && propertyEditorInstructionsStage(this.stage)) {
      view.helpNote = this.stage.instructionsFoldNote || view.row.help || "";
    }
    return view;
  },

  propertyEditorStageAddItem(raw = null) {
    if (!propertyEditorInstructionsStage(this.stage)) return propertyEditorAddItemBeforeInstructions.call(this, raw);
    this.stage.instructionsFoldNote = "";
    return propertyEditorAddItemBeforeInstructions.call(this, bobSoftLineFold(raw == null ? this.stage.itemDraft : raw).value);
  },
});
