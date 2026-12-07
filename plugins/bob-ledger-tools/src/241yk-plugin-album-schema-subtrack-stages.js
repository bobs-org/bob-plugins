// Subtrack authoring stages for the album Schema Card. The existing choice
// tree compiler remains the only route from a staged destination to bob ops.

function albumSchemaSubtrackFieldState(model, field) {
  if (!field || field.kind !== "choices" || field.list === true) {
    return { ready: false, eligible: false, held: false, tree: null };
  }
  if (model?.subtracksCapable !== true) {
    return { ready: false, eligible: true, held: false, tree: null };
  }
  try {
    const tree = choiceTree.fromChoices(field.choices || [], { list: false });
    return { ready: Boolean(tree && !tree.held), eligible: true, held: Boolean(tree?.held), tree };
  } catch (_) {
    return { ready: false, eligible: true, held: true, tree: null };
  }
}

function albumSchemaSubtrackChoiceLabel(choice) {
  if (!choice) return "";
  const parts = typeof albumSchemaChoiceParts === "function"
    ? albumSchemaChoiceParts(choice.label || choice.value || "")
    : { emoji: "", label: String(choice.label || choice.value || "") };
  const emoji = String(choice.emoji || parts.emoji || "").trim();
  const label = String(parts.label || choice.label || choice.value || "").trim();
  return [emoji, label].filter(Boolean).join(" ");
}

function albumSchemaSubtrackParentBreadcrumb(field, parent) {
  const key = parent == null ? "" : String(parent);
  if (!key) return "None · top level";
  const choices = Array.isArray(field?.choices) ? field.choices : [];
  const byValue = new Map(choices.map((choice) => [String(choice?.value ?? ""), choice]));
  const crumbs = [];
  let cursor = key;
  const seen = new Set();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const choice = byValue.get(cursor);
    if (!choice) break;
    crumbs.push(albumSchemaSubtrackChoiceLabel(choice));
    cursor = choice.parent == null ? "" : String(choice.parent);
  }
  return crumbs.length ? crumbs.reverse().join(" › ") : "None · top level";
}

function albumSchemaSubtrackStageTarget(modal, stage = modal?.stage) {
  const target = typeof albumSchemaTargetByKey === "function"
    ? albumSchemaTargetByKey(modal?.schemaModel, stage?.targetKey)
    : null;
  const field = target?.field || null;
  const editChoice = stage?.kind === "choice" ? target?.choice || null : null;
  return { target, field, editChoice };
}

function albumSchemaSubtrackStageParent(modal, stage = modal?.stage) {
  const draft = modal?.stageDraft || {};
  if (Object.prototype.hasOwnProperty.call(draft, "selectedParent")) {
    return String(draft.selectedParent ?? "");
  }
  if (stage?.kind === "choice") {
    const { editChoice } = albumSchemaSubtrackStageTarget(modal, stage);
    return editChoice?.parent == null ? "" : String(editChoice.parent);
  }
  return "";
}

function albumSchemaSubtrackStageCandidates(modal) {
  const stage = modal?.stage;
  const { target, field, editChoice } = albumSchemaSubtrackStageTarget(modal, stage);
  if (!field || !albumSchemaSubtrackFieldState(modal?.schemaModel, field).ready) {
    return { candidates: [], visible: [], target: { field, choice: editChoice } };
  }
  const mover = editChoice?.value;
  const candidates = albumSchemaParentCandidates(field, mover == null ? "" : String(mover));
  const draft = modal?.stageDraft || {};
  const filter = String(draft.values?.parentFilter || "");
  const prefix = String(draft.choiceDigitPrefix || "");
  const visible = albumSchemaParentFilterCandidates(candidates, filter, prefix);
  return { candidates, visible, target: { field, choice: editChoice || null }, source: target };
}

function albumSchemaSubtrackSiblingContext(field, stage, draft, target) {
  try {
    const tree = choiceTree.fromChoices(field?.choices || [], { list: false });
    if (!tree || tree.held) return { siblings: [], under: null };
    const parent = String(draft?.selectedParent ?? "");
    let siblings = (tree.childrenOf?.[parent] || []).map(String);
    let near = [];
    if (stage?.kind === "choice" && target?.choice) {
      const currentParent = target.choice.parent == null ? "" : String(target.choice.parent);
      const currentSiblings = (tree.childrenOf?.[currentParent] || []).map(String);
      const currentIndex = currentSiblings.indexOf(String(target.choice.value));
      siblings = siblings.filter((key) => key !== String(target.choice.value));
      if (parent === currentParent && currentIndex >= 0) {
        const before = currentSiblings.slice(0, currentIndex).filter((key) => key !== String(target.choice.value));
        const after = currentSiblings.slice(currentIndex + 1).filter((key) => key !== String(target.choice.value));
        near = before.reverse().concat(after);
      } else {
        near = siblings.slice().reverse();
      }
    } else if (stage?.parentLast === true || String(parent) !== String(stage?.initialParent ?? "")) {
      near = siblings.slice().reverse();
    } else if (target?.kind === "choice" && parent === String(target.choice?.parent ?? "")) {
      const index = siblings.indexOf(String(target.choice?.value ?? ""));
      near = index >= 0
        ? siblings.slice(0, index + 1).reverse().concat(siblings.slice(index + 1))
        : siblings.slice().reverse();
    } else {
      near = siblings.slice().reverse();
    }
    const choices = Array.isArray(field?.choices) ? field.choices : [];
    const byValue = new Map(choices.map((choice) => [String(choice?.value ?? ""), choice]));
    const rows = near.map((key) => byValue.get(key)).filter(Boolean).map((choice) => ({
      label: albumSchemaSubtrackChoiceLabel(choice),
      description: typeof albumSchemaChoiceDescription === "function"
        ? albumSchemaChoiceDescription(choice) || ""
        : String(choice.description || ""),
    }));
    const parentChoice = parent ? byValue.get(parent) || null : null;
    const under = parentChoice ? {
      label: albumSchemaSubtrackParentBreadcrumb(field, parent),
      description: typeof albumSchemaChoiceDescription === "function"
        ? albumSchemaChoiceDescription(parentChoice) || ""
        : String(parentChoice.description || ""),
    } : null;
    return { siblings: rows, under };
  } catch (_) {
    return { siblings: [], under: null };
  }
}

function albumSchemaSubtrackContextLine(doc, word, text, title = "") {
  const line = notebookCreateEl(doc, "p", "bob-album-schema-description-neighbor bob-album-schema-subtrack-context-line");
  notebookSetText(line, `${word} · ${text}`);
  if (title) line.setAttribute("title", title);
  return line;
}

function albumSchemaSubtrackContextEl(doc, field, stage, draft, target) {
  const context = notebookCreateEl(doc, "div", "bob-album-schema-description-nearby bob-album-schema-subtrack-context");
  const { siblings, under } = albumSchemaSubtrackSiblingContext(field, stage, draft, target);
  const shown = siblings.slice(0, 3);
  const labels = shown.map((row) => row.description
    ? `${row.label} — ${row.description}`
    : row.label);
  if (siblings.length > shown.length) labels.push(`+${siblings.length - shown.length}`);
  if (!labels.length) labels.push("none yet");
  const siblingText = labels.join(" · ");
  const siblingTitle = siblings.map((row) => row.description
    ? `${row.label} — ${row.description}`
    : row.label).join(" · ");
  context.appendChild(albumSchemaSubtrackContextLine(doc, "Siblings", siblingText, siblingTitle));
  if (under) {
    const text = under.description ? `${under.label} — ${under.description}` : under.label;
    context.appendChild(albumSchemaSubtrackContextLine(doc, "Under", text, text));
  }
  return context;
}

function albumSchemaSubtrackMoveParentChanged(modal) {
  if (modal?.stage?.kind !== "choice") return false;
  const { editChoice } = albumSchemaSubtrackStageTarget(modal);
  if (!editChoice) return false;
  const current = editChoice.parent == null ? "" : String(editChoice.parent);
  return albumSchemaSubtrackStageParent(modal) !== current;
}

function albumSchemaSubtrackSlotHint(field, stage, draft, target, parent) {
  if (stage?.kind === "choice" && target?.choice) {
    const current = target.choice.parent == null ? "" : String(target.choice.parent);
    if (parent === current) {
      const tree = choiceTree.fromChoices(field?.choices || [], { list: false });
      const siblings = tree && !tree.held ? (tree.childrenOf?.[parent] || []).map(String) : [];
      const index = siblings.indexOf(String(target.choice.value));
      if (index <= 0) return "first";
      const previous = (field.choices || []).find((choice) => String(choice?.value ?? "") === siblings[index - 1]);
      return previous ? `after ${albumSchemaSubtrackChoiceLabel(previous)}` : "first";
    }
    return albumSchemaParentSlotHint(field, parent || null);
  }
  if (stage?.kind === "choice-add" && stage.parentLast !== true
    && target?.kind === "choice" && parent === String(target.choice?.parent ?? "")) {
    return `after ${albumSchemaSubtrackChoiceLabel(target.choice)}`;
  }
  const hint = albumSchemaParentSlotHint(field, parent || null);
  return String(hint || "first").replace(/^top level · /, "");
}

function albumSchemaSubtrackInsertAfter(parent, anchor, node) {
  if (!parent || !anchor || !node) return false;
  try {
    if (typeof parent.insertBefore === "function") {
      parent.insertBefore(node, anchor.nextSibling || null);
      return true;
    }
    const children = Array.from(parent.children || []);
    const index = children.indexOf(anchor);
    if (index < 0) return false;
    for (const child of children) parent.removeChild(child);
    children.splice(index + 1, 0, node);
    for (const child of children) parent.appendChild(child);
    return true;
  } catch (_) {
    return false;
  }
}

function albumSchemaSubtrackInsertAfterTitle(panel, title, node) {
  if (!panel || !title || !node) return false;
  try {
    if (typeof panel.insertBefore === "function") {
      panel.insertBefore(node, title.nextSibling || null);
      return true;
    }
    const children = Array.from(panel.children || []);
    const index = children.indexOf(title);
    if (index < 0) return false;
    for (const child of children) panel.removeChild(child);
    children.splice(index + 1, 0, node);
    for (const child of children) panel.appendChild(child);
    return true;
  } catch (_) {
    return false;
  }
}

function albumSchemaSubtrackPickerPaint(modal, panel, row, field, stage, options, doc) {
  const draft = modal?.stageDraft || options?.stageDraft || {};
  const target = stage?.kind === "choice"
    ? albumSchemaSubtrackStageTarget(modal, stage).target
    : { field, choice: null };
  const listHost = notebookCreateEl(doc, "div", "bob-album-schema-parent-picker");
  const label = notebookCreateEl(doc, "label", "bob-album-schema-control");
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-control-label");
  notebookSetText(caption, "Filter parents");
  label.appendChild(caption);
  // bob-text: literal album schema parent picker filter
  const input = notebookCreateEl(doc, "input", "bob-album-schema-input bob-album-schema-parent-filter");
  input.setAttribute("type", "text");
  input.setAttribute("data-schema-input", "parentFilter");
  input.setAttribute("id", "bob-album-schema-stage-parent-filter");
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", "bob-album-schema-stage-parent-listbox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("placeholder", "Filter parents");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("spellcheck", "false");
  input.value = String(draft.values?.parentFilter || "");
  if (options?.stageLocked === true) input.disabled = true;
  label.appendChild(input);
  listHost.appendChild(label);
  const pickState = albumSchemaSubtrackStageCandidates(modal);
  const selected = albumSchemaSubtrackStageParent(modal, stage);
  albumSchemaParentEnsureHighlight(modal, pickState.visible, pickState.candidates);
  if (!String(draft.parentHighlight ?? "")
    && pickState.candidates.some((row) => String(row.value) === selected)) {
    draft.parentHighlight = selected;
  }
  const list = albumSchemaParentPaintList(
    modal,
    listHost,
    target || { field, choice: null },
    pickState.candidates,
    pickState.visible,
    options,
  );
  try {
    if (list) list.setAttribute("id", "bob-album-schema-stage-parent-listbox");
    for (const button of Array.from(list?.querySelectorAll?.("button[data-choice-value]") || [])) {
      const value = String(button.getAttribute("data-choice-value") ?? "");
      button.setAttribute("id", `parent-${value || "none"}`);
    }
    const highlight = String(draft.parentHighlight ?? "");
    if (highlight || pickState.visible.some((item) => String(item.value) === "")) {
      input.setAttribute("aria-activedescendant", `parent-${highlight || "none"}`);
    }
  } catch (_) {}
  albumSchemaSubtrackInsertAfter(panel, row, listHost);
  return { input, list };
}

function albumSchemaSubtrackRefreshPicker(modal) {
  try {
    const panel = modal?.contentEl?.querySelector?.('[data-schema-stage="choice"], [data-schema-stage="choice-add"]') || null;
    if (!panel) return false;
    const field = albumSchemaSubtrackStageTarget(modal).field;
    if (!field) return false;
    const input = panel.querySelector?.('[data-schema-input="parentFilter"]') || null;
    const picker = panel.querySelector?.(".bob-album-schema-parent-picker") || null;
    const list = picker?.querySelector?.('[data-schema-parent-list="1"]') || null;
    if (!input || !list) return false;
    let start = null;
    let end = null;
    let direction = "none";
    try {
      if (typeof input.selectionStart === "number") {
        start = input.selectionStart;
        end = input.selectionEnd;
        direction = input.selectionDirection || "none";
      }
    } catch (_) {}
    const pickState = albumSchemaSubtrackStageCandidates(modal);
    albumSchemaParentEnsureHighlight(modal, pickState.visible, pickState.candidates);
    albumSchemaRegionEmpty(list);
    albumSchemaParentPaintList(
      modal,
      picker,
      pickState.target || { field, choice: null },
      pickState.candidates,
      pickState.visible,
      modal.schemaPaintOptions?.() || {},
    );
    const nextList = picker.querySelector?.('[data-schema-parent-list="1"]') || null;
    if (nextList) {
      nextList.setAttribute("id", "bob-album-schema-stage-parent-listbox");
      for (const button of Array.from(nextList.querySelectorAll?.("button[data-choice-value]") || [])) {
        const value = String(button.getAttribute("data-choice-value") ?? "");
        button.setAttribute("id", `parent-${value || "none"}`);
      }
    }
    const highlight = String(modal.stageDraft?.parentHighlight ?? "");
    if (highlight || pickState.visible.some((item) => String(item.value) === "")) {
      input.setAttribute("aria-activedescendant", `parent-${highlight || "none"}`);
    } else input.removeAttribute?.("aria-activedescendant");
    if (start != null && typeof input.setSelectionRange === "function") {
      input.setSelectionRange(start, end, direction);
    }
    return true;
  } catch (_) {
    return false;
  }
}

function albumSchemaSubtrackOpenPicker(modal) {
  const stage = modal?.stage;
  const { field } = albumSchemaSubtrackStageTarget(modal, stage);
  if (!field || !albumSchemaSubtrackFieldState(modal?.schemaModel, field).ready) return false;
  const draft = modal.stageDraft || (modal.stageDraft = { values: {} });
  if (!draft.values) draft.values = {};
  draft.parentReturnFocusName = draft.focusName || (stage?.kind === "choice-add" ? "choiceLabel" : "choiceLabel");
  draft.values.parentFilter = "";
  draft.choiceDigitPrefix = "";
  draft.parentPickerOpen = true;
  draft.parentHighlight = albumSchemaSubtrackStageParent(modal, stage);
  draft.focusName = "parentFilter";
  albumSchemaParentForceStage(modal);
  return true;
}

function albumSchemaSubtrackClosePicker(modal, event) {
  const draft = modal?.stageDraft;
  if (!draft) return false;
  draft.parentPickerOpen = false;
  draft.values.parentFilter = "";
  draft.choiceDigitPrefix = "";
  draft.focusName = draft.parentReturnFocusName || (modal.stage?.kind === "choice-add" ? "choiceLabel" : "choiceLabel");
  draft.parentReturnFocusName = null;
  albumSchemaParentForceStage(modal);
  try { modal.schemaMarkEscapeHandled?.(event); } catch (_) { event?.preventDefault?.(); }
  return true;
}

function albumSchemaSubtrackPickParent(modal, value) {
  const stage = modal?.stage;
  const { field, editChoice } = albumSchemaSubtrackStageTarget(modal, stage);
  if (!field || !albumSchemaSubtrackFieldState(modal?.schemaModel, field).ready) return false;
  const draft = modal.stageDraft || (modal.stageDraft = { values: {} });
  if (!draft.values) draft.values = {};
  const next = value == null ? "" : String(value);
  const candidates = albumSchemaParentCandidates(field, editChoice?.value ?? "");
  if (!candidates.some((row) => String(row.value) === next)) return false;
  const previous = albumSchemaSubtrackStageParent(modal, stage);
  const returnFocus = draft.parentReturnFocusName || (stage?.kind === "choice-add" ? "choiceLabel" : "choiceLabel");
  draft.selectedParent = next;
  draft.parentHighlight = next;
  draft.values.parentFilter = "";
  draft.choiceDigitPrefix = "";
  draft.parentPickerOpen = false;
  draft.parentReturnFocusName = null;
  draft.focusName = returnFocus;
  if (stage?.kind === "choice-add") {
    const initialParent = String(stage.initialParent ?? "");
    if (stage.subtrack === true || next !== initialParent) {
      stage.parentLast = true;
      stage.parentPicked = true;
      stage.targetKey = next ? `choice:${field.key}:${next}` : `field:${field.key}`;
    } else {
      stage.parentLast = stage.initialParentLast === true;
      stage.parentPicked = false;
      stage.targetKey = stage.initialTargetKey || stage.targetKey;
    }
  }
  if (previous !== next) modal.schemaClearEnterLatch?.();
  if (stage?.kind === "choice" || String(draft.values.choiceLabel || "").trim()) {
    modal.schemaQueueStagePreview?.(true);
  }
  modal.schemaGhostEnsure?.();
  modal.paintSchemaCard?.("body");
  return true;
}

function albumSchemaSubtrackMoveHighlight(modal, delta) {
  const state = albumSchemaSubtrackStageCandidates(modal);
  const draft = modal.stageDraft || (modal.stageDraft = { values: {} });
  const moved = albumSchemaParentMoveHighlight(
    state.candidates,
    state.visible,
    draft.parentHighlight,
    delta,
  );
  draft.parentHighlight = moved.highlight;
  albumSchemaSubtrackRefreshPicker(modal);
  if (moved.bumped) {
    try { schemaArrangeAnnounce(modal.schemaCardEl?.() || modal.contentEl, "Already at the end of the parent list."); } catch (_) {}
  }
  return true;
}

function albumSchemaSubtrackParentRow(doc, model, stage, options) {
  const modal = options?.modal || { stage, stageDraft: options?.stageDraft, schemaModel: model };
  const { target, field, editChoice } = albumSchemaSubtrackStageTarget(modal, stage);
  if (!field || !albumSchemaSubtrackFieldState(model, field).ready) return null;
  const draft = options?.stageDraft || modal.stageDraft || {};
  const selected = Object.prototype.hasOwnProperty.call(draft, "selectedParent")
    ? String(draft.selectedParent ?? "")
    : editChoice?.parent == null ? "" : String(editChoice.parent);
  const current = editChoice?.parent == null ? "" : String(editChoice.parent);
  const row = notebookCreateEl(doc, "div", "bob-album-schema-parent-row bob-album-schema-parent-stage-row");
  const label = notebookCreateEl(doc, "span", "bob-album-schema-parent-row-label");
  notebookSetText(label, "Parent");
  row.appendChild(label);
  const dest = notebookCreateEl(doc, "span", "bob-album-schema-parent-dest");
  let text;
  if (stage.kind === "choice" && selected !== current) {
    text = `${albumSchemaSubtrackParentBreadcrumb(field, current)} → ${albumSchemaSubtrackParentBreadcrumb(field, selected)} · ${albumSchemaSubtrackSlotHint(field, stage, draft, target, selected)}`;
  } else {
    text = `${albumSchemaSubtrackParentBreadcrumb(field, selected)} · ${albumSchemaSubtrackSlotHint(field, stage, draft, target, selected)}`;
  }
  notebookSetText(dest, text);
  dest.setAttribute("aria-label", text);
  row.appendChild(dest);
  const change = notebookCreateEl(doc, "button", "bob-album-schema-action is-quiet bob-album-schema-parent-change");
  change.setAttribute("type", "button");
  change.setAttribute("data-schema-action", "parent-change");
  change.setAttribute("aria-label", "Change Parent (Alt+P)");
  notebookSetText(change, "Change… ⌥P");
  if (options?.stageLocked === true) change.disabled = true;
  row.appendChild(change);
  return row;
}

function albumSchemaSubtrackBuildStage(stage, model, options, doc, baseBuild) {
  const panel = baseBuild(stage, model, options, doc);
  if (!panel || !["choice", "choice-add"].includes(stage?.kind)) return panel;
  const target = albumSchemaTargetByKey(model, stage.targetKey);
  const field = target?.field || null;
  if (!field || !albumSchemaSubtrackFieldState(model, field).ready) return panel;
  const title = panel.querySelector?.("h3") || panel.children?.[0] || null;
  const draft = options?.stageDraft || {};
  const parent = albumSchemaSubtrackStageParent(options?.modal || { stage, stageDraft: draft, schemaModel: model }, stage);
  if (stage.kind === "choice-add" && title) {
    notebookSetText(title, parent ? "New subtrack" : "New choice");
  }
  const modal = options?.modal || { stage, stageDraft: draft, schemaModel: model };
  const row = albumSchemaSubtrackParentRow(doc, model, stage, { ...options, modal, stageDraft: draft });
  if (row && title) albumSchemaSubtrackInsertAfterTitle(panel, title, row);
  if (row && draft.parentPickerOpen === true) {
    // Paint the shared picker directly below the row. The list uses the same
    // model, filtering, candidate caps, and exclusion copy as the Move stage.
    albumSchemaSubtrackPickerPaint(modal, panel, row, field, stage, options, doc);
  }
  const description = panel.querySelector?.('[data-description-field="choiceDescription"]') || null;
  if (description && typeof albumSchemaDescriptionsCapable === "function" && albumSchemaDescriptionsCapable(model)) {
    const prior = description.querySelector?.(".bob-album-schema-description-nearby") || null;
    if (prior) {
      try { prior.parentNode?.removeChild?.(prior); } catch (_) {}
    }
    description.appendChild(albumSchemaSubtrackContextEl(doc, field, stage, draft, target));
  }
  return panel;
}

function albumSchemaSubtrackMergeParentOps(baseOp, compiled, field, value) {
  const before = Array.isArray(baseOp) ? baseOp.slice() : baseOp ? [baseOp] : [];
  const parentOps = Array.isArray(compiled?.ops) ? compiled.ops.map((op) => ({ ...op })) : [];
  if (!parentOps.length) return baseOp;
  const setOps = parentOps.filter((op) => op?.op === "choice.set"
    && String(op.field || "") === String(field.key || "")
    && String(op.value ?? "") === String(value ?? ""));
  const additions = parentOps.filter((op) => !setOps.includes(op));
  const mergedSet = {};
  for (const op of setOps) Object.assign(mergedSet, op.set || {});
  const extras = [];
  for (const op of before) {
    if (op?.op === "choice.set" && String(op.field || "") === String(field.key || "")
      && String(op.value ?? "") === String(value ?? "")) {
      Object.assign(mergedSet, op.set || {});
    } else if (op) extras.push(op);
  }
  const output = [];
  if (Object.keys(mergedSet).length) {
    output.push({ op: "choice.set", field: String(field.key), value: String(value), set: mergedSet });
  }
  output.push(...additions, ...extras);
  return output.length === 1 ? output[0] : output;
}

function albumSchemaSubtrackPreviewEntry(report, fieldKey) {
  const tracks = Array.isArray(report?.tracks) ? report.tracks : [];
  return tracks.find((entry) => String(entry?.field || "") === String(fieldKey || "")) || null;
}

(function schemaSubtrackStagesWire() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaSubtrackStagesWired) return;
    proto.__schemaSubtrackStagesWired = true;

    const baseCreateDraft = proto.schemaCreateStageDraft;
    proto.schemaCreateStageDraft = function schemaCreateStageDraftSubtrack(stage) {
      const draft = baseCreateDraft.call(this, stage);
      if (!draft || !["choice", "choice-add"].includes(stage?.kind)) return draft;
      const { target, field, editChoice } = albumSchemaSubtrackStageTarget(this, stage);
      if (!field || !albumSchemaSubtrackFieldState(this.schemaModel, field).ready) return draft;
      if (!draft.values) draft.values = {};
      let initialParent = "";
      if (stage.kind === "choice") initialParent = editChoice?.parent == null ? "" : String(editChoice.parent);
      else if (stage.subtrack === true && target?.kind === "choice") initialParent = String(target.choice?.value ?? "");
      else if (target?.kind === "choice") initialParent = target.choice?.parent == null ? "" : String(target.choice.parent);
      stage.initialParent = initialParent;
      stage.initialTargetKey = stage.targetKey;
      stage.initialParentLast = stage.parentLast === true;
      if (stage.kind === "choice-add" && stage.subtrack === true) stage.parentLast = true;
      draft.selectedParent = initialParent;
      draft.parentPickerOpen = false;
      draft.parentReturnFocusName = null;
      draft.values.parentFilter = "";
      const candidates = albumSchemaParentCandidates(field, editChoice?.value ?? "");
      draft.parentHighlight = albumSchemaParentInitialHighlight(candidates, initialParent);
      return draft;
    };

    proto.schemaStartAddSubtrack = function schemaStartAddSubtrack(targetKey = this.selectedKey, event = null) {
      const target = albumSchemaTargetByKey(this.schemaModel, targetKey);
      if (target?.kind !== "choice" || !target.field) return false;
      const state = albumSchemaSubtrackFieldState(this.schemaModel, target.field);
      if (!state.eligible) {
        this.schemaFieldJumpMiss?.(1, "Subtracks need a single-value field.", event);
        return false;
      }
      if (this.schemaModel?.subtracksCapable !== true) return false;
      if (state.held || !state.tree) {
        this.schemaFieldJumpMiss?.(1, "Outline held. Fix the Parent line before changing its structure.", event);
        return false;
      }
      const depth = choiceTree.depthOf(state.tree, String(target.choice.value));
      if (depth >= choiceTree.MAX_DEPTH) {
        this.schemaFieldJumpMiss?.(1, "Already 16 levels deep.", event);
        return false;
      }
      return this.schemaStage("choice-add", target.key, null, { subtrack: true, parentLast: true });
    };

    const baseBuildStage = typeof albumSchemaStageBuildEl === "function" ? albumSchemaStageBuildEl : null;
    if (baseBuildStage) {
      albumSchemaStageBuildEl = function albumSchemaStageBuildElSubtrack(stage, model, options, doc) {
        return albumSchemaSubtrackBuildStage(stage, model, options, doc, baseBuildStage);
      };
    }

    const baseBuildOp = proto.schemaBuildStageOp;
    proto.schemaBuildStageOp = function schemaBuildStageOpSubtrack(...args) {
      const base = baseBuildOp.apply(this, args);
      try {
        if (this.stage?.kind !== "choice" || !albumSchemaSubtrackMoveParentChanged(this)) return base;
        const { field, editChoice } = albumSchemaSubtrackStageTarget(this);
        if (!field || !editChoice) return null;
        const selected = albumSchemaSubtrackStageParent(this);
        const compiled = schemaArrangeCompileParent(field, editChoice.value, selected || null);
        if (!compiled?.ok || !Array.isArray(compiled.ops)) {
          this.stageDraft.parentError = "Parent could not be changed safely. Refresh the album report and try again.";
          return null;
        }
        this.stageDraft.parentError = "";
        return albumSchemaSubtrackMergeParentOps(base, compiled, field, editChoice.value);
      } catch (_) {
        return base;
      }
    };

    const baseStageInput = proto.schemaStageInput;
    proto.schemaStageInput = function schemaStageInputSubtrack(event) {
      const input = event?.target;
      const name = input?.getAttribute?.("data-schema-input");
      if (["choice", "choice-add"].includes(this.stage?.kind)
        && name === "parentFilter" && this.stageDraft?.parentPickerOpen === true) {
        this.stageDraft.values.parentFilter = String(input.value ?? "");
        this.stageDraft.focusName = "parentFilter";
        const state = albumSchemaSubtrackStageCandidates(this);
        albumSchemaParentEnsureHighlight(this, state.visible, state.candidates);
        albumSchemaSubtrackRefreshPicker(this);
        return;
      }
      return baseStageInput.call(this, event);
    };

    const baseAction = proto.schemaAction;
    proto.schemaAction = function schemaActionSubtrack(action, ...rest) {
      if (["choice", "choice-add"].includes(this.stage?.kind)) {
        if (action === "parent-change") {
          if (!albumSchemaSubtrackOpenPicker(this)) {
            this.schemaFieldJumpMiss?.(1, "Parent changes need a valid single-value Choices outline.");
          }
          return;
        }
        if (typeof action === "string" && action.startsWith("pick-parent:")) {
          albumSchemaSubtrackPickParent(this, action.slice("pick-parent:".length));
          return;
        }
      }
      if (action === "add-subtrack") {
        this.schemaStartAddSubtrack?.(this.selectedKey);
        return;
      }
      return baseAction.call(this, action, ...rest);
    };

    const baseClick = proto.schemaOnClick;
    proto.schemaOnClick = function schemaOnClickSubtrack(event) {
      const button = event?.target?.closest?.("button[data-schema-action]") || null;
      const action = String(button?.getAttribute?.("data-schema-action") || "");
      if (action === "add-subtrack") {
        event.preventDefault?.();
        const key = String(button.getAttribute("data-target-key") || "");
        const index = this.schemaTargets().findIndex((target) => target.key === key);
        if (index >= 0) {
          this.selectedKey = key;
          this.selectedIndex = index;
        }
        this.schemaStartAddSubtrack?.(key, event);
        return;
      }
      if (["choice", "choice-add"].includes(this.stage?.kind)
        && action.startsWith("pick-parent:")) {
        event.preventDefault?.();
        albumSchemaSubtrackPickParent(this, action.slice("pick-parent:".length));
        return;
      }
      return baseClick.call(this, event);
    };

    const baseKeyDown = proto.schemaOnKeyDown;
    proto.schemaOnKeyDown = function schemaOnKeyDownSubtrack(event) {
      if (!event || event.isComposing || event.keyCode === 229) return baseKeyDown.call(this, event);
      if (event.defaultPrevented || event.__schemaEscapeHandled) return;
      const stageKind = this.stage?.kind;
      const textTarget = typeof bobCardTypesText === "function"
        ? bobCardTypesText(event, this.contentEl || this.schemaCardEl?.())
        : Boolean(event.target?.closest?.("input,select,textarea,[contenteditable='true']"));
      if (["choice", "choice-add"].includes(stageKind)) {
        const closeKind = this.schemaCloseKind?.(event);
        if (this.stageDraft?.parentPickerOpen === true && closeKind
          && this.schemaShouldBackOutForKind?.(closeKind, event)) {
          albumSchemaSubtrackClosePicker(this, event);
          return;
        }
        if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyP") {
          event.preventDefault?.();
          albumSchemaSubtrackOpenPicker(this);
          return;
        }
        if (this.stageDraft?.parentPickerOpen === true) {
          const filter = String(this.stageDraft.values?.parentFilter || "");
          const state = albumSchemaSubtrackStageCandidates(this);
          if (event.key === "Enter") {
            event.preventDefault?.();
            const highlight = String(this.stageDraft.parentHighlight ?? (state.visible[0]?.value ?? ""));
            albumSchemaSubtrackPickParent(this, highlight);
            return;
          }
          if (event.key === "ArrowDown" || (event.ctrlKey && String(event.key).toLowerCase() === "n")) {
            event.preventDefault?.(); albumSchemaSubtrackMoveHighlight(this, 1); return;
          }
          if (event.key === "ArrowUp" || (event.ctrlKey && String(event.key).toLowerCase() === "p")) {
            event.preventDefault?.(); albumSchemaSubtrackMoveHighlight(this, -1); return;
          }
          if (event.key === "Home") {
            event.preventDefault?.();
            this.stageDraft.parentHighlight = String(state.visible[0]?.value ?? "");
            albumSchemaSubtrackRefreshPicker(this);
            return;
          }
          if (event.key === "End") {
            event.preventDefault?.();
            this.stageDraft.parentHighlight = String(state.visible[state.visible.length - 1]?.value ?? "");
            albumSchemaSubtrackRefreshPicker(this);
            return;
          }
          if (!filter.trim() && /^[0-9]$/.test(String(event.key || ""))) {
            const step = albumSchemaParentDigitStep({
              candidates: state.candidates,
              visible: state.visible,
              prefix: this.stageDraft.choiceDigitPrefix,
              digit: event.key,
              filtering: false,
            });
            if (step.kind === "pick") {
              event.preventDefault?.(); albumSchemaSubtrackPickParent(this, step.choice.value); return;
            }
            if (step.kind === "prefix") {
              event.preventDefault?.();
              this.stageDraft.choiceDigitPrefix = step.prefix;
              this.stageDraft.parentHighlight = step.highlight || this.stageDraft.parentHighlight;
              albumSchemaSubtrackRefreshPicker(this);
              return;
            }
          }
          if (textTarget) return;
        }
        return baseKeyDown.call(this, event);
      }
      if (!this.stage && !textTarget && !this.schemaHintMode
        && this.sessionState?.status !== "applying"
        && !(typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty())
        && !event.altKey && !event.ctrlKey && !event.metaKey
        && (event.key === "C" || (event.code === "KeyC" && event.shiftKey))) {
        const target = this.schemaSelectedTarget();
        if (target?.kind === "choice") {
          const fieldState = albumSchemaSubtrackFieldState(this.schemaModel, target.field);
          if (fieldState.eligible && this.schemaModel?.subtracksCapable === true) {
            event.preventDefault?.();
            this.schemaStartAddSubtrack?.(target.key, event);
            return;
          }
        }
      }
      if (!this.stage && !textTarget && !event.altKey && !event.ctrlKey && !event.metaKey
        && String(event.key || "").toLowerCase() === "p") {
        const target = this.schemaSelectedTarget();
        const state = albumSchemaSubtrackFieldState(this.schemaModel, target?.field);
        if (target?.kind === "choice" && state.eligible && state.held
          && this.schemaModel?.subtracksCapable === true) {
          event.preventDefault?.();
          this.schemaFieldJumpMiss?.(1, "Outline held. Fix the Parent line before changing its structure.", event);
          return;
        }
      }
      return baseKeyDown.call(this, event);
    };

    const baseAllActions = albumSchemaCardAllActions;
    albumSchemaCardAllActions = function albumSchemaCardAllActionsSubtrack(model, options) {
      const actions = (baseAllActions(model, options) || []).slice();
      const target = albumSchemaTargetByKey(model, options?.selectedKey);
      if (target?.kind !== "choice") return actions;
      const state = albumSchemaSubtrackFieldState(model, target.field);
      if (!state.ready) {
        return actions.filter((item) => item.action !== "parent" && item.action !== "add-subtrack");
      }
      const gated = options?.fresh !== true || Boolean(options?.state?.busy)
        || Boolean(options?.stage) || Boolean(options?.arrange?.dirty) || Boolean(options?.arrange?.hintMode);
      const addChoice = actions.find((item) => item.action === "add-choice");
      if (addChoice) addChoice.text = "Add choice  c";
      const at = actions.findIndex((item) => item.action === "add-choice");
      const row = { action: "add-subtrack", text: "Add subtrack  C", enabled: !gated };
      if (!actions.some((item) => item.action === "add-subtrack")) {
        if (at >= 0) actions.splice(at + 1, 0, row);
        else actions.push(row);
      }
      const parent = actions.find((item) => item.action === "parent");
      if (parent) parent.text = "Parent…  p";
      return actions;
    };

    const baseHintItems = albumSchemaCardHintItems;
    albumSchemaCardHintItems = function albumSchemaCardHintItemsSubtrack(model, options) {
      const items = (baseHintItems(model, options) || []).slice();
      if (options?.stage) return items;
      const target = albumSchemaTargetByKey(model, options?.selectedKey);
      if (target?.kind !== "choice") return items;
      const state = albumSchemaSubtrackFieldState(model, target.field);
      const addChoice = items.find((item) => item.action === "add-choice");
      if (addChoice) addChoice.label = "choice";
      if (!state.ready) return items.filter((item) => item.action !== "parent" && item.action !== "add-subtrack");
      const parent = items.find((item) => item.action === "parent");
      if (parent) parent.label = "parent";
      if (!items.some((item) => item.action === "add-subtrack")) {
        const row = { keys: "C", label: "subtrack", action: "add-subtrack", enabled: true };
        const at = items.findIndex((item) => item.action === "add-choice");
        if (at >= 0) items.splice(at + 1, 0, row);
        else items.push(row);
      }
      return items;
    };

    const basePaintChip = albumSchemaCardPaintChoiceChip;
    albumSchemaCardPaintChoiceChip = function albumSchemaCardPaintChoiceChipSubtrack(doc, host, field, choice, options) {
      const chip = basePaintChip(doc, host, field, choice, options);
      try {
        const state = albumSchemaSubtrackFieldState(options?.model, field);
        if (!chip || options?.editable !== true || !state.ready) return chip;
        const wrapper = notebookCreateEl(doc, "div", `bob-album-schema-choice-with-action${options?.selectedKey === `choice:${field.key}:${choice.value}` ? " is-selected" : ""}`);
        wrapper.setAttribute("role", "presentation");
        wrapper.setAttribute("data-subtrack-choice", String(choice.value));
        if (chip.getAttribute?.("data-depth") != null) {
          wrapper.setAttribute("data-depth", chip.getAttribute("data-depth"));
          const style = chip.getAttribute("style");
          if (style) wrapper.setAttribute("style", style);
        }
        const action = notebookCreateEl(doc, "button", "bob-album-schema-add-subtrack");
        action.setAttribute("type", "button");
        action.setAttribute("data-schema-action", "add-subtrack");
        action.setAttribute("data-target-key", `choice:${field.key}:${choice.value}`);
        const label = albumSchemaSubtrackChoiceLabel(choice);
        action.setAttribute("aria-label", `Add subtrack under ${label} (C)`);
        action.setAttribute("title", `Add subtrack under ${label} (C)`);
        notebookSetText(action, "＋");
        const locked = options?.fresh !== true || Boolean(options?.state?.busy)
          || Boolean(options?.stage) || Boolean(options?.arrange?.dirty) || Boolean(options?.arrange?.hintMode);
        if (locked) action.disabled = true;
        try { host.removeChild(chip); } catch (_) {}
        wrapper.appendChild(chip);
        wrapper.appendChild(action);
        host.appendChild(wrapper);
        return chip;
      } catch (_) {
        return chip;
      }
    };

    const baseArrangeNode = albumSchemaCardDecorateArrangeNode;
    albumSchemaCardDecorateArrangeNode = function albumSchemaCardDecorateArrangeNodeSubtrack(node, id, deltas, saving) {
      baseArrangeNode(node, id, deltas, saving);
      try {
        const wrapper = node?.parentNode;
        if (!wrapper?.classList?.contains?.("bob-album-schema-choice-with-action")) return;
        wrapper.setAttribute("data-arrange-id", String(id));
        node.removeAttribute?.("data-arrange-id");
        const nodeClass = String(node.getAttribute?.("class") || "");
        const classes = ["is-arrange-moved", "is-arrange-saving"];
        for (const name of classes) {
          if (nodeClass.split(/\s+/).includes(name)) wrapper.classList?.add?.(name);
        }
      } catch (_) {}
    };

    const basePaintField = albumSchemaCardPaintFieldRow;
    albumSchemaCardPaintFieldRow = function albumSchemaCardPaintFieldRowSubtrack(doc, host, field, options) {
      const row = basePaintField(doc, host, field, options);
      try {
        const state = albumSchemaSubtrackFieldState(options?.model, field);
        if (!row || !state.held || !state.eligible) return row;
        const details = (state.tree?.problems || []).map((problem) => String(problem?.kind || "invalid Parent value")).join(", ");
        const badge = notebookCreateEl(doc, "span", "bob-album-schema-outline-held");
        badge.setAttribute("role", "note");
        badge.setAttribute("aria-label", details
          ? `Outline held: ${details}. Select this field and press y to fix the Parent line.`
          : "Outline held. Select this field and press y to fix the Parent line.");
        badge.setAttribute("title", details || "Invalid Parent value");
        notebookSetText(badge, "Outline held · y");
        row.appendChild(badge);
      } catch (_) {}
      return row;
    };

    const basePaintStageStatus = albumSchemaCardPaintStageStatus;
    albumSchemaCardPaintStageStatus = function albumSchemaCardPaintStageStatusSubtrack(card, options) {
      basePaintStageStatus(card, options);
      try {
        if (options?.stage?.kind !== "choice" || !albumSchemaSubtrackMoveParentChanged(options?.modal)) return;
        const save = albumSchemaCardRegion(card, "stage")?.querySelector?.('[data-schema-action="apply"]');
        if (!save) return;
        const label = options?.enterLatched === true ? "Saving as soon as bob confirms…" : "Move & save ⏎";
        notebookSetText(save, label);
        save.setAttribute("aria-label", label);
      } catch (_) {}
    };

    const basePaintStatus = albumSchemaCardPaintStatus;
    albumSchemaCardPaintStatus = function albumSchemaCardPaintStatusSubtrack(card, options, doc) {
      basePaintStatus(card, options, doc);
      try {
        const stage = options?.stage;
        if (!stage || !["choice", "choice-add"].includes(stage.kind)) return;
        const modal = options?.modal || null;
        const target = albumSchemaTargetByKey(options?.model, stage.targetKey);
        const field = target?.field;
        const report = options?.state?.preview || null;
        const entry = field ? albumSchemaSubtrackPreviewEntry(report, field.key) : null;
        if (!entry) return;
        let choiceKey = "";
        let isCreate = false;
        if (stage.kind === "choice" && target?.choice) {
          choiceKey = String(target.choice.value);
        } else {
          const change = (Array.isArray(entry.choices) ? entry.choices : []).find((row) =>
            Array.isArray(row?.before) && row.before.length === 0
            && Array.isArray(row?.after) && row.after.length > 0);
          if (!change) return;
          choiceKey = String(change.key || "");
          isCreate = true;
        }
        let text = albumSchemaParentFormatPreview(report, options?.model, field, choiceKey);
        if (isCreate && text.startsWith("Creates ")) text += " · new page";
        if (!text) return;
        const host = albumSchemaCardRegion(card, "status");
        if (!host) return;
        const line = notebookCreateEl(doc, "p", "bob-album-schema-tracks-preview");
        notebookSetText(line, text);
        host.appendChild(line);
        host.removeAttribute("hidden");
      } catch (_) {}
    };
  } catch (_) {}
})();

(function schemaSubtrackDispatchWire() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaSubtrackDispatchWired) return;
    proto.__schemaSubtrackDispatchWired = true;
    const oldAction = proto.schemaAction;
    proto.schemaAction = function schemaActionSubtrackDispatch(action, ...rest) {
      if (action === "parent") {
        const target = this.schemaSelectedTarget();
        const state = albumSchemaSubtrackFieldState(this.schemaModel, target?.field);
        if (target?.kind === "choice" && state.eligible && !state.ready && state.held) {
          this.schemaFieldJumpMiss?.(1, "Outline held. Fix the Parent line before changing its structure.");
          return;
        }
      }
      return oldAction.call(this, action, ...rest);
    };
  } catch (_) {}
})();
