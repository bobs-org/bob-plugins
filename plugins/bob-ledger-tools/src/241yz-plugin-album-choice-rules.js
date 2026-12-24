// Choice rule authoring for the Album Schema Card. Bob validates and writes
// the ops; this fragment only stages typed values and previews them.

function albumSchemaRuleFields(model, sourceKey) {
  return (Array.isArray(model?.fields) ? model.fields : []).filter((field) =>
    field && field.key !== sourceKey && field.list !== true,
  );
}

function albumAreaWikilink(area) {
  const raw = String(area?.link || area?.stem || "").trim();
  if (!raw) return "";
  if (/^\[\[[^\]]+\]\]$/.test(raw)) return raw;
  return `[[${raw.replace(/\.md$/i, "")}]]`;
}

function albumSchemaRuleAreaChoices(report) {
  const areas = Array.isArray(report?.areas) ? report.areas : [];
  const pathOf = (value) => String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "");
  const inboxPaths = new Set(areas
    .filter((area) => String(area.stem || "").toLowerCase() === "inbox"
      || pathOf(area.path).toLowerCase() === "inbox.md")
    .map((area) => pathOf(area.path)));
  const byPath = new Map(areas.map((area) => [pathOf(area.path), area]));
  const byStem = new Map(areas.map((area) => [String(area.stem || ""), area]));
  const resolveParent = (value) => {
    const parent = String(value || "").replace(/^\[\[|\]\]$/g, "");
    return byPath.get(pathOf(parent)) || byStem.get(parent.replace(/\.md$/i, "")) || null;
  };
  const allowed = areas.filter((area) => {
    const areaPath = pathOf(area?.path);
    if (inboxPaths.has(areaPath) || String(area?.stem || "").toLowerCase() === "inbox") return false;
    let parent = resolveParent(area?.parent);
    const seen = new Set();
    while (parent && !seen.has(pathOf(parent.path))) {
      const parentPath = pathOf(parent.path);
      seen.add(parentPath);
      if (inboxPaths.has(parentPath) || String(parent.stem || "").toLowerCase() === "inbox") return false;
      parent = resolveParent(parent.parent);
    }
    return true;
  });
  const roots = allowed.filter((area) => Number.isInteger(area?.depth) && area.depth === 1);
  const children = allowed.filter((area) => Number.isInteger(area?.depth) && area.depth > 1);
  const unplaced = allowed.filter((area) => area?.depth == null);
  return [...roots, ...children, ...unplaced].map((area) => {
    const ancestors = [];
    let parent = resolveParent(area.parent);
    const seen = new Set();
    while (parent && !seen.has(pathOf(parent.path))) {
      seen.add(pathOf(parent.path));
      ancestors.unshift(String(parent.title || parent.stem || ""));
      parent = resolveParent(parent.parent);
    }
    return {
      value: albumAreaWikilink(area),
      label: String(area.title || area.stem || area.path || ""),
      hue: String(area.hue || ""),
      summary: String(area.summary || ""),
      ancestorLabels: ancestors,
      root: Number.isInteger(area?.depth) && area.depth === 1,
    };
  });
}

function albumSchemaRuleRowsFromChoice(field, choice) {
  const rules = choice?.rules && typeof choice.rules === "object" ? choice.rules : {};
  const rows = [];
  const set = rules.set && typeof rules.set === "object" ? rules.set : {};
  for (const [key, value] of Object.entries(set)) rows.push({ mode: "set", field: key, value: String(value ?? "") });
  for (const key of Array.isArray(rules.require) ? rules.require : []) rows.push({ mode: "require", field: String(key), value: "" });
  const always = Array.isArray(field?.alwaysSets) ? field.alwaysSets : [];
  for (const key of always) {
    const row = rows.find((item) => item.mode === "set" && item.field === key);
    if (row) row.forced = true;
    else rows.push({ mode: "set", field: key, value: "", forced: true });
  }
  return rows;
}

function albumSchemaRuleRows(modal) {
  const count = Math.max(0, Math.min(20, Number(modal?.stageDraft?.values?.ruleRowsCount) || 0));
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      mode: String(modal.schemaStageRead(`ruleMode${index}`) || "require"),
      field: String(modal.schemaStageRead(`ruleField${index}`) || ""),
      value: String(modal.schemaStageRead(`ruleValue${index}`) ?? ""),
      forced: modal.stageDraft?.ruleRows?.[index]?.forced === true,
    });
  }
  return rows;
}

function albumSchemaStageDraftReader(options) {
  const draft = options?.stageDraft || { values: {} };
  return {
    stageDraft: draft,
    schemaStageRead(name) {
      return Object.prototype.hasOwnProperty.call(draft.values || {}, name) ? draft.values[name] : undefined;
    },
  };
}

function albumSchemaRuleDraftValues(draft, rows) {
  draft.ruleRows = rows.map((row) => ({ forced: row.forced === true }));
  draft.values.ruleRowsCount = rows.length;
  rows.forEach((row, index) => {
    draft.values[`ruleMode${index}`] = row.mode;
    draft.values[`ruleField${index}`] = row.field;
    draft.values[`ruleValue${index}`] = row.value;
  });
  return draft;
}

function albumSchemaRuleOps(rows, model) {
  const set = {};
  const require = [];
  for (const row of rows) {
    if (!row.field) continue;
    if (row.mode === "set") {
      const target = (Array.isArray(model?.fields) ? model.fields : [])
        .find((field) => field.key === row.field);
      const value = String(row.value ?? "");
      const numeric = Number(value);
      const converted = target?.kind === "number" && value.trim() !== "" && Number.isFinite(numeric)
        ? numeric
        : value;
      if (converted === "" || converted == null) continue;
      set[row.field] = converted;
    }
    else if (row.mode === "require" && !require.includes(row.field)) require.push(row.field);
  }
  const ops = {};
  if (Object.keys(set).length) ops.set = set;
  if (require.length) ops.require = require;
  return Object.keys(ops).length ? ops : null;
}

function albumSchemaRuleCanonical(rules) {
  if (!rules || typeof rules !== "object") return null;
  const out = {};
  if (rules.set && typeof rules.set === "object" && !Array.isArray(rules.set)) {
    const set = Object.fromEntries(
      Object.entries(rules.set).sort(([left], [right]) => left.localeCompare(right)),
    );
    if (Object.keys(set).length) out.set = set;
  }
  if (Array.isArray(rules.require)) {
    const require = [...new Set(rules.require.map(String))].sort();
    if (require.length) out.require = require;
  }
  return Object.keys(out).length ? out : null;
}

function albumSchemaRuleValueInput(doc, host, name, target, value, model, disabled) {
  const row = notebookCreateEl(doc, "label", "bob-album-schema-rule-value");
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-control-label");
  notebookSetText(caption, "Value");
  row.appendChild(caption);
  let input;
  const homes = albumSchemaHomeChoices(model, target);
  let choices = homes || (Array.isArray(target?.choices) ? target.choices : []);
  // A rule may name a closed project, which is not on offer. Without its own
  // option the select would go blank and saving would drop the rule.
  if (homes && target.kind === "root" && value && !homes.some((choice) => choice.value === value)) {
    choices = [...homes, { value, label: value }];
  }
  if (choices.length) {
    input = notebookCreateEl(doc, "select", "bob-album-schema-input");
    const blank = notebookCreateEl(doc, "option", "");
    blank.setAttribute("value", "");
    notebookSetText(blank, "Choose a value");
    input.appendChild(blank);
    choices.forEach((choice, index) => {
      const option = notebookCreateEl(doc, "option", "");
      option.setAttribute("value", String(choice.value || ""));
      const prefix = homes ? `${index + 1}. ` : "";
      notebookSetText(option, `${prefix}${choice.label || choice.value}`);
      input.appendChild(option);
    });
  } else {
    // bob-text: literal album schema rule value, not note prose
    input = notebookCreateEl(doc, "input", "bob-album-schema-input");
    const kind = String(target?.kind || "text").toLowerCase();
    input.setAttribute("type", kind === "number" ? "number" : kind === "date" ? "date" : "text");
    if (kind === "number") input.setAttribute("step", "any");
  }
  input.setAttribute("data-schema-input", name);
  input.setAttribute("aria-label", `${target?.label || target?.key || "Target field"} value`);
  input.disabled = disabled === true;
  input.value = value;
  row.appendChild(input);
  host.appendChild(row);
  return row;
}

function albumSchemaRuleFieldSelect(doc, host, name, selected, fields, disabled) {
  const row = notebookCreateEl(doc, "label", "bob-album-schema-rule-field");
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-control-label");
  notebookSetText(caption, "Field");
  row.appendChild(caption);
  const select = notebookCreateEl(doc, "select", "bob-album-schema-input");
  select.setAttribute("data-schema-input", name);
  select.setAttribute("aria-label", "Rule target field");
  const blank = notebookCreateEl(doc, "option", "");
  blank.setAttribute("value", "");
  notebookSetText(blank, "Choose a field");
  select.appendChild(blank);
  fields.forEach((field, index) => {
    const option = notebookCreateEl(doc, "option", "");
    option.setAttribute("value", String(field.key));
    notebookSetText(option, `${index + 1}. ${field.label || field.key}`);
    select.appendChild(option);
  });
  select.value = selected;
  select.disabled = disabled === true;
  row.appendChild(select);
  host.appendChild(row);
  return select;
}

function albumSchemaRuleBuilder(doc, panel, modal, stage, model) {
  if (!model?.choiceRulesCapable || !["choice", "choice-add"].includes(stage?.kind)) return;
  const target = albumSchemaTargetByKey(model, stage.targetKey);
  const field = target?.field;
  if (!field || field.kind !== "choices" || field.list === true) return;
  const group = notebookCreateEl(doc, "section", "bob-album-schema-rule-builder");
  group.setAttribute("aria-label", "When selected rules");
  const heading = notebookCreateEl(doc, "h3", "bob-album-schema-rule-heading");
  notebookSetText(heading, "When selected");
  group.appendChild(heading);
  const eligible = albumSchemaRuleFields(model, field.key);
  const rows = albumSchemaRuleRows(modal);
  rows.forEach((rule, index) => {
    const forced = rule.forced === true
      || (rule.mode === "set" && (Array.isArray(field.alwaysSets) ? field.alwaysSets : []).includes(rule.field));
    const row = notebookCreateEl(doc, "div", "bob-album-schema-rule-row");
    const mode = notebookCreateEl(doc, "select", "bob-album-schema-input");
    mode.setAttribute("data-schema-input", `ruleMode${index}`);
    mode.setAttribute("aria-label", "Rule action");
    [["set", "Set value"], ["require", "Require field"]].forEach(([value, label]) => {
      const option = notebookCreateEl(doc, "option", "");
      option.setAttribute("value", value);
      notebookSetText(option, label);
      mode.appendChild(option);
    });
    mode.value = rule.mode;
    mode.disabled = forced;
    row.appendChild(mode);
    const selectedField = eligible.find((candidate) => candidate.key === rule.field) || eligible[0] || null;
    albumSchemaRuleFieldSelect(doc, row, `ruleField${index}`, selectedField?.key || "", eligible, forced);
    if (rule.mode === "set" && selectedField) {
      albumSchemaRuleValueInput(doc, row, `ruleValue${index}`, selectedField, rule.value, model, false);
    }
    if (!forced) {
      const remove = notebookCreateEl(doc, "button", "bob-album-schema-rule-remove");
      remove.setAttribute("type", "button");
      remove.setAttribute("data-schema-action", `rule-remove:${index}`);
      notebookSetText(remove, "Remove");
      row.appendChild(remove);
    }
    group.appendChild(row);
  });
  const add = notebookCreateEl(doc, "button", "bob-album-schema-rule-add");
  add.setAttribute("type", "button");
  add.setAttribute("data-schema-action", "rule-add");
  notebookSetText(add, rows.length ? "+ Add rule" : "+ Add when selected rule");
  add.disabled = eligible.length === 0;
  group.appendChild(add);
  const current = target?.choice;
  const currentRules = current?.rules || {};
  const nextRules = albumSchemaRuleOps(rows, model);
  if (Number(current?.count) > 0 && JSON.stringify(albumSchemaRuleCanonical(currentRules)) !== JSON.stringify(albumSchemaRuleCanonical(nextRules))) {
    const consequence = notebookCreateEl(doc, "p", "bob-album-schema-rule-consequence");
    notebookSetText(consequence, `${current.count} existing records would need review. This editor does not change records.`);
    group.appendChild(consequence);
  }
  const actions = panel.querySelector?.('[data-schema-region="stage-status"]');
  if (actions && typeof panel.insertBefore === "function") panel.insertBefore(group, actions);
  else panel.appendChild(group);
}

function albumSchemaAlwaysSetsBuilder(doc, panel, modal, stage, model) {
  if (!model?.choiceRulesCapable || stage?.kind !== "field") return;
  const target = albumSchemaTargetByKey(model, stage.targetKey);
  const field = target?.field;
  if (!field || field.kind !== "choices" || field.list === true) return;
  const group = notebookCreateEl(doc, "fieldset", "bob-album-schema-always-sets");
  const legend = notebookCreateEl(doc, "legend", "");
  notebookSetText(legend, "Always sets");
  group.appendChild(legend);
  const candidates = albumSchemaRuleFields(model, field.key);
  candidates.forEach((candidate) => {
    const label = notebookCreateEl(doc, "label", "bob-album-schema-always-set-option");
    // bob-text: literal Always sets checkbox label, not note prose
    const input = notebookCreateEl(doc, "input", "");
    input.setAttribute("type", "checkbox");
    input.setAttribute("data-schema-input", `alwaysSets:${candidate.key}`);
    input.checked = thisValue(modal, candidate.key, field.alwaysSets || []);
    const text = notebookCreateEl(doc, "span", "");
    notebookSetText(text, candidate.label || candidate.key);
    label.appendChild(input);
    label.appendChild(text);
    group.appendChild(label);
  });
  const oldSets = Array.isArray(field.alwaysSets) ? field.alwaysSets : [];
  const nextSets = candidates.filter((candidate) => thisValue(modal, candidate.key, oldSets)).map((candidate) => candidate.key);
  if (JSON.stringify([...oldSets].sort()) !== JSON.stringify([...nextSets].sort())) {
    const affected = (field.choices || []).reduce((sum, choice) => {
      const count = Number(choice?.count);
      return sum + (Number.isInteger(count) && count > 0 ? count : 0);
    }, 0);
    const consequence = notebookCreateEl(doc, "p", "bob-album-schema-rule-consequence");
    notebookSetText(consequence, `${affected} existing records would need review. This editor does not change records.`);
    group.appendChild(consequence);
    const missing = nextSets.filter((key) => (field.choices || []).some((choice) =>
      !Object.prototype.hasOwnProperty.call(choice?.rules?.set || {}, key),
    ));
    if (missing.length) {
      const note = notebookCreateEl(doc, "p", "bob-album-schema-always-sets-note");
      notebookSetText(note, `Add a set value for ${missing.join(", ")} to every choice before saving Always sets.`);
      group.appendChild(note);
    }
  }
  const actions = panel.querySelector?.('[data-schema-region="stage-status"]');
  if (actions && typeof panel.insertBefore === "function") panel.insertBefore(group, actions);
  else panel.appendChild(group);
}

function thisValue(modal, key, values) {
  return modal.schemaStageRead(`alwaysSets:${key}`) === true
    || (modal.schemaStageRead(`alwaysSets:${key}`) === undefined && values.includes(key));
}

function albumSchemaRuleChange(current, rows, model) {
  const rules = albumSchemaRuleOps(rows, model);
  const oldRules = current?.rules && typeof current.rules === "object" ? current.rules : null;
  if (!rules && !oldRules) return null;
  return rules || null;
}

function albumSchemaRuleMergeOp(op, matches, update) {
  const ops = Array.isArray(op) ? op.map((item) => item && typeof item === "object" ? { ...item } : item) : (op ? [{ ...op }] : []);
  const index = ops.findIndex((item) => item && matches(item));
  if (index >= 0) ops[index] = update(ops[index]);
  else ops.push(update(null));
  return Array.isArray(op) ? ops : (ops.length === 1 ? ops[0] : ops);
}

function albumSchemaRuleMergeChoice(op, stage, target, rules) {
  if (stage.kind === "choice-add") {
    return albumSchemaRuleMergeOp(op,
      (item) => item.op === "choice.add" && item.field === target.field.key,
      (item) => ({ ...(item || { op: "choice.add", field: target.field.key }), rules }));
  }
  return albumSchemaRuleMergeOp(op,
    (item) => item.op === "choice.set" && item.field === target.field.key && item.value === target.choice?.value,
    (item) => ({
      ...(item || { op: "choice.set", field: target.field.key, value: target.choice.value }),
      set: { ...(item?.set || {}), rules },
    }));
}

(function schemaChoiceRuleWire() {
  try {
    const build = albumSchemaStageBuildEl;
    albumSchemaStageBuildEl = function albumSchemaStageBuildRules(stage, model, options, doc) {
      const panel = build.call(this, stage, model, options, doc);
      if (!panel) return panel;
      // An album that files by root has its one home field already.
      const filesByRoot = (model?.fields || []).some((field) => field.kind === "root" && albumSchemaIsHomeField(model, field));
      if (stage?.kind === "field-add" && model?.rootAlbum === true && model?.areaFieldCapable === true && !filesByRoot) {
        const kind = panel.querySelector?.('[data-schema-input="newFieldKind"]');
        const hasArea = Array.from(kind?.querySelectorAll?.("option") || []).some((option) => option.value === "area");
        if (kind && !hasArea) {
          const option = notebookCreateEl(doc, "option", "");
          option.setAttribute("value", "area");
          notebookSetText(option, "area");
          kind.appendChild(option);
        }
      }
      const draftReader = albumSchemaStageDraftReader(options);
      albumSchemaRuleBuilder(doc, panel, draftReader, stage, model);
      albumSchemaAlwaysSetsBuilder(doc, panel, draftReader, stage, model);
      return panel;
    };
    const proto = AlbumSchemaCardModal.prototype;
    const createDraft = proto.schemaCreateStageDraft;
    proto.schemaCreateStageDraft = function schemaCreateStageDraftRules(stage) {
      const draft = createDraft.call(this, stage);
      if (["choice", "choice-add"].includes(stage?.kind) && this.schemaModel?.choiceRulesCapable) {
        const target = albumSchemaTargetByKey(this.schemaModel, stage.targetKey);
        const rows = albumSchemaRuleRowsFromChoice(target?.field, stage.kind === "choice" ? target?.choice : null);
        albumSchemaRuleDraftValues(draft, rows);
      }
      if (stage?.kind === "field") {
        const target = albumSchemaTargetByKey(this.schemaModel, stage.targetKey);
        for (const key of target?.field?.alwaysSets || []) draft.values[`alwaysSets:${key}`] = true;
      }
      return draft;
    };
    const buildOp = proto.schemaBuildStageOp;
    proto.schemaBuildStageOp = function schemaBuildStageOpRules(...args) {
      const op = buildOp.apply(this, args);
      const stage = this.stage;
      const model = this.schemaModel;
      if (!stage || !model?.choiceRulesCapable) return op;
      if (stage.kind === "field") {
        const target = albumSchemaTargetByKey(model, stage.targetKey);
        const field = target?.field;
        if (!field || field.kind !== "choices" || field.list === true) return op;
        const alwaysSets = albumSchemaRuleFields(model, field.key)
          .filter((candidate) => this.schemaChecked(`alwaysSets:${candidate.key}`))
          .map((candidate) => candidate.key);
        const old = Array.isArray(field.alwaysSets) ? field.alwaysSets : [];
        if (JSON.stringify(old) === JSON.stringify(alwaysSets)) return op;
        return albumSchemaRuleMergeOp(op,
          (item) => item.op === "field.set" && item.field === field.key,
          (item) => {
            const result = { ...(item || { op: "field.set", field: field.key }), set: { ...(item?.set || {}) } };
            result.set.always_sets = alwaysSets;
            result.unset = (Array.isArray(item?.unset) ? item.unset : []).filter((key) => key !== "always_sets");
            return result;
          });
      }
      if (!["choice", "choice-add"].includes(stage.kind)) return op;
      const target = albumSchemaTargetByKey(model, stage.targetKey);
      const field = target?.field;
      if (!field || field.kind !== "choices" || field.list === true) return op;
      const rows = albumSchemaRuleRows(this);
      const rules = albumSchemaRuleChange(target.choice, rows, model);
      if (stage.kind === "choice-add") {
        if (!op) return op;
        return rules ? albumSchemaRuleMergeChoice(op, stage, target, rules) : op;
      }
      const existing = target.choice?.rules && typeof target.choice.rules === "object" ? target.choice.rules : null;
      if (JSON.stringify(albumSchemaRuleCanonical(existing)) === JSON.stringify(albumSchemaRuleCanonical(rules))) return op;
      return albumSchemaRuleMergeChoice(op, stage, target, rules);
    };
    const action = proto.schemaAction;
    proto.schemaAction = async function schemaActionRules(name, ...args) {
      if (name === "rule-add") {
        this.schemaCaptureStageValuesFromDom();
        const count = Math.max(0, Number(this.stageDraft?.values?.ruleRowsCount) || 0);
        const fields = albumSchemaRuleFields(this.schemaModel, albumSchemaTargetByKey(this.schemaModel, this.stage?.targetKey)?.field?.key);
        if (count >= 20 || !fields.length) return;
        this.stageDraft.values.ruleRowsCount = count + 1;
        this.stageDraft.ruleRows = [...(this.stageDraft.ruleRows || []), { forced: false }];
        this.stageDraft.values[`ruleMode${count}`] = "require";
        this.stageDraft.values[`ruleField${count}`] = fields[0].key;
        this.stageDraft.values[`ruleValue${count}`] = "";
        this.stageDraft.focusName = `ruleMode${count}`;
        const stageHost = this.contentEl?.querySelector?.('[data-schema-region="stage"]');
        stageHost?.removeAttribute?.("data-stage-key");
        this.paintSchemaCard("stage");
        this.schemaQueueStagePreview(false);
        return;
      }
      if (String(name || "").startsWith("rule-remove:")) {
        this.schemaCaptureStageValuesFromDom();
        const remove = Number(String(name).split(":").pop());
        const rows = albumSchemaRuleRows(this).filter((_, index) => index !== remove);
        albumSchemaRuleDraftValues(this.stageDraft, rows);
        const stageHost = this.contentEl?.querySelector?.('[data-schema-region="stage"]');
        stageHost?.removeAttribute?.("data-stage-key");
        this.paintSchemaCard("stage");
        this.schemaQueueStagePreview(false);
        return;
      }
      return action.call(this, name, ...args);
    };
    const stageInput = proto.schemaStageInput;
    proto.schemaStageInput = function schemaStageInputRules(event) {
      const name = event?.target?.getAttribute?.("data-schema-input") || "";
      stageInput.call(this, event);
      const fieldChange = /^ruleField(\d+)$/.exec(name);
      if (fieldChange) {
        this.stageDraft.values[`ruleValue${fieldChange[1]}`] = "";
        this.schemaQueueStagePreview(false);
      }
      if (/^(ruleField|ruleMode)\d+$/.test(name) || name.startsWith("alwaysSets:")) {
        const stageHost = this.contentEl?.querySelector?.('[data-schema-region="stage"]');
        stageHost?.removeAttribute?.("data-stage-key");
        this.paintSchemaCard("stage");
      }
    };
    const keydown = proto.schemaOnKeyDown;
    proto.schemaOnKeyDown = function schemaOnKeyDownRules(event) {
      keydown.call(this, event);
      if (!event || event.defaultPrevented || event.isComposing || event.keyCode === 229
        || this.stage || this.schemaHintMode || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || String(event.key || "").toLowerCase() !== "r" || !this.schemaModel?.choiceRulesCapable) return;
      const target = this.schemaSelectedTarget();
      if (target?.kind !== "choice") return;
      event.preventDefault?.();
      this.schemaStage("choice", target.key, "ruleMode0");
      if (!this.schemaInput("ruleMode0")) this.schemaAction("rule-add");
    };
    const onOpen = proto.onOpen;
    proto.onOpen = function onOpenRuleAreas(...args) {
      const result = onOpen.apply(this, args);
      const needsAreas = this.schemaModel?.fields?.some((field) => field?.kind === "area")
        || this.schemaModel?.fields?.some((field) => Array.isArray(field?.alwaysSets) && field.alwaysSets.length);
      if (needsAreas && typeof this.schemaPlugin?.apiAreasReport === "function") {
        Promise.resolve(this.schemaPlugin.apiAreasReport({ wait: true })).then((state) => {
          if (!this.closed && state?.report) {
            this.schemaModel.areaChoices = albumSchemaRuleAreaChoices(state.report);
            this.paintSchemaCard?.();
          }
        }).catch(() => {});
      }
      return result;
    };
  } catch (_) {}
})();
