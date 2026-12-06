// Schema Card Parent picker and nested choice display. `p` opens a
// pre-order picker that excludes the choice and its descendants, queues
// `choice.set {parent}` through the guarded session, and paints bob's
// `tracks` consequence. Esc / q / Ctrl+[ close the picker.
function albumSchemaParentEligible(field) {
  return Boolean(field) && field.kind === "choices" && field.list !== true;
}

function albumSchemaChoiceDepthOf(field, choice) {
  if (!field || field.hasNesting !== true) return null;
  if (Number.isInteger(choice?.depth)) return choice.depth;
  return 0;
}

function albumSchemaApplyChoiceDepth(chip, field, choice) {
  if (!chip) return chip;
  const depth = albumSchemaChoiceDepthOf(field, choice);
  if (!Number.isInteger(depth)) return chip;
  try { chip.setAttribute("data-depth", String(depth)); } catch (_) {}
  try { chip.setAttribute("style", `--bob-choice-depth: ${depth}`); } catch (_) {}
  return chip;
}

function albumSchemaParentPaintPicker(doc, panel, field, choice, options) {
  const candidates = typeof albumChoiceParentCandidates === "function"
    ? albumChoiceParentCandidates(field?.choices || [], choice?.value, { list: field?.list === true })
    : [{ value: "", label: "No parent", none: true, code: "1", depth: 0, ancestorLabels: [] }];
  const values = options?.stageDraft?.values || {};
  const filter = Object.prototype.hasOwnProperty.call(values, "parentFilter")
    ? String(values.parentFilter || "")
    : "";
  const prefix = String(options?.stageDraft?.choiceDigitPrefix || "");
  const selected = Object.prototype.hasOwnProperty.call(options?.stageDraft || {}, "selectedParent")
    ? options.stageDraft.selectedParent
    : (choice?.parent == null ? "" : String(choice.parent));
  const locked = options?.stageLocked === true;
  const input = albumSchemaControl(doc, panel, "Filter parents", "text", "parentFilter", filter, { disabled: locked });
  try { input?.setAttribute?.("placeholder", "Filter parents"); } catch (_) {}
  const visible = typeof recordCardFilterChoices === "function"
    ? recordCardFilterChoices(candidates, filter, prefix)
    : candidates.filter((row) => {
      if (prefix && !String(row.code || "").startsWith(prefix)) return false;
      if (!filter.trim()) return true;
      const text = filter.trim().toLowerCase();
      return String(row.label || "").toLowerCase().includes(text)
        || String(row.value || "").toLowerCase().includes(text);
    });
  if (prefix) {
    const pending = notebookCreateEl(doc, "span", "bob-album-schema-parent-pending");
    notebookSetText(pending, `${prefix}…`);
    panel.appendChild(pending);
  }
  const list = notebookCreateEl(doc, "div", "bob-album-schema-parent-list");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Parent choices");
  const filtering = Boolean(filter.trim());
  if (!visible.length) {
    const empty = notebookCreateEl(doc, "p", "bob-album-schema-parent-empty");
    notebookSetText(empty, filter ? "No matching parents." : "No parent choices.");
    list.appendChild(empty);
  }
  for (const row of visible) {
    const button = albumSchemaStageAction(doc, list, "", "pick-parent", "bob-album-schema-parent-choice");
    button.setAttribute("role", "option");
    button.setAttribute("data-choice-value", row.value);
    button.setAttribute("aria-label", row.none ? "No parent" : `Parent ${row.label}`);
    if (String(row.value) === String(selected)) {
      const cls = `${button.getAttribute("class") || ""} is-selected`.trim();
      button.setAttribute("class", cls);
      button.setAttribute("aria-selected", "true");
    } else {
      button.setAttribute("aria-selected", "false");
    }
    if (locked) button.disabled = true;
    if (!filtering && Number.isInteger(row.depth) && row.depth > 0) {
      button.setAttribute("data-depth", String(row.depth));
      button.setAttribute("style", `--bob-choice-depth: ${row.depth}`);
    }
    if (row.code) {
      const badge = notebookCreateEl(doc, "kbd", "bob-album-schema-parent-badge");
      notebookSetText(badge, String(row.code));
      button.appendChild(badge);
    }
    if (filtering && Array.isArray(row.ancestorLabels) && row.ancestorLabels.length) {
      const crumb = notebookCreateEl(doc, "span", "bob-album-schema-parent-crumb");
      notebookSetText(crumb, `${row.ancestorLabels.join(" › ")} ›`);
      button.appendChild(crumb);
    }
    const name = notebookCreateEl(doc, "span", "bob-album-schema-parent-label");
    notebookSetText(name, row.label);
    button.appendChild(name);
  }
  panel.appendChild(list);
  return { candidates, visible };
}

Object.assign(AlbumSchemaCardModal.prototype, {
  schemaParentEligible(field) {
    return albumSchemaParentEligible(field) && this.schemaModel?.subtracksCapable === true;
  },

  schemaOpenParentPicker(event) {
    if (!this.session || !this.schemaFresh() || this.sessionState?.status === "applying") {
      this.paintSchemaCard?.("session");
      return;
    }
    try {
      if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
        this.schemaArrangeFlashPending?.();
        return;
      }
    } catch (_) {}
    const target = this.schemaSelectedTarget();
    if (target?.kind !== "choice" || !this.schemaParentEligible(target.field)) {
      try {
        this.schemaFieldJumpMiss?.(1, "Parent applies to a single-value choice.", event);
      } catch (_) {}
      return;
    }
    this.schemaStage("choice-parent", target.key);
  },

  schemaPickParent(value) {
    const target = albumSchemaTargetByKey(this.schemaModel, this.stage?.targetKey || this.selectedKey);
    if (target?.kind !== "choice" || !target.field || !target.choice) {
      this.schemaCancelStage?.();
      return;
    }
    const parent = value == null || value === "" ? null : String(value);
    const current = target.choice.parent == null || target.choice.parent === ""
      ? null
      : String(target.choice.parent);
    if (current === parent) {
      this.schemaCancelStage?.();
      return;
    }
    if (!this.schemaParentEligible(target.field)) {
      this.schemaCancelStage?.();
      return;
    }
    const compiled = schemaArrangeCompileParent(target.field, target.choice.value, parent);
    if (!compiled?.ok || !Array.isArray(compiled.ops)) {
      this.schemaCancelStage?.();
      return;
    }
    this.schemaQueueOp(compiled.ops, target.key);
  },

  schemaParentDigit(digit) {
    const target = albumSchemaTargetByKey(this.schemaModel, this.stage?.targetKey);
    const field = target?.field;
    const choice = target?.choice;
    if (!field || !choice) return;
    const candidates = typeof albumChoiceParentCandidates === "function"
      ? albumChoiceParentCandidates(field.choices || [], choice.value, { list: field.list === true })
      : [];
    const filter = String(this.stageDraft?.values?.parentFilter || "");
    const prefix = String(this.stageDraft?.choiceDigitPrefix || "");
    const visible = typeof recordCardFilterChoices === "function"
      ? recordCardFilterChoices(candidates, filter, prefix)
      : candidates;
    const step = typeof recordCardDigitStep === "function"
      ? recordCardDigitStep({ choices: candidates, visible, prefix, digit })
      : { kind: "none" };
    if (step.kind === "pick" && step.choice) {
      this.schemaPickParent(step.choice.value);
      return;
    }
    if (step.kind === "prefix") {
      if (!this.stageDraft) this.stageDraft = { values: {} };
      this.stageDraft.choiceDigitPrefix = step.prefix;
      this.paintSchemaCard("stage");
    }
  },
});

(function schemaParentWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaParentWired) return;
    proto.__schemaParentWired = true;
    const origAction = proto.schemaAction;
    const origKeyDown = proto.schemaOnKeyDown;
    const origClick = proto.schemaOnClick;
    const origEnter = proto.schemaStageEnter;
    const origDraft = proto.schemaCreateStageDraft;
    const origPaintOptions = proto.schemaPaintOptions;
    const origBuildEl = typeof albumSchemaStageBuildEl === "function" ? albumSchemaStageBuildEl : null;
    const origPaintChip = typeof albumSchemaCardPaintChoiceChip === "function" ? albumSchemaCardPaintChoiceChip : null;
    const origPaintStatus = typeof albumSchemaCardPaintStatus === "function" ? albumSchemaCardPaintStatus : null;
    const origAllActions = typeof albumSchemaCardAllActions === "function" ? albumSchemaCardAllActions : null;
    const origHintItems = typeof albumSchemaCardHintItems === "function" ? albumSchemaCardHintItems : null;

    proto.schemaPaintOptions = function schemaPaintOptionsParent(...args) {
      const options = origPaintOptions ? origPaintOptions.apply(this, args) : {};
      options.model = this.schemaModel;
      return options;
    };

    proto.schemaCreateStageDraft = function schemaCreateStageDraftParent(stage) {
      if (stage?.kind === "choice-parent") {
        const target = albumSchemaTargetByKey(this.schemaModel, stage.targetKey);
        const parent = target?.choice?.parent == null ? "" : String(target.choice.parent);
        return {
          values: { parentFilter: "" },
          initialChoices: null,
          focusName: "parentFilter",
          selectedParent: parent,
          choiceDigitPrefix: "",
          selectionStart: null,
          selectionEnd: null,
          selectionDirection: "none",
        };
      }
      return origDraft.call(this, stage);
    };

    proto.schemaStageEnter = function schemaStageEnterParent() {
      if (this.stage?.kind === "choice-parent") {
        const selected = this.stageDraft && Object.prototype.hasOwnProperty.call(this.stageDraft, "selectedParent")
          ? this.stageDraft.selectedParent
          : "";
        this.schemaPickParent(selected);
        return;
      }
      return origEnter.call(this);
    };

    proto.schemaAction = function schemaActionParent(action, ...rest) {
      if (action === "parent") {
        this.schemaOpenParentPicker();
        return;
      }
      if (action === "pick-parent-none") {
        this.schemaPickParent(null);
        return;
      }
      if (typeof action === "string" && action.startsWith("pick-parent:")) {
        this.schemaPickParent(action.slice("pick-parent:".length));
        return;
      }
      return origAction.call(this, action, ...rest);
    };

    proto.schemaOnClick = function schemaOnClickParent(event) {
      const button = event?.target?.closest?.('button[data-schema-action="pick-parent"]');
      if (button) {
        event.preventDefault?.();
        const value = button.getAttribute("data-choice-value");
        this.schemaPickParent(value);
        return;
      }
      return origClick.call(this, event);
    };

    proto.schemaOnKeyDown = function schemaOnKeyDownParent(event) {
      try {
        if (this.stage?.kind === "choice-parent") {
          if (!event || event.isComposing || event.keyCode === 229) return;
          if (event.defaultPrevented || event.__schemaEscapeHandled) return;
          const closeKind = this.schemaCloseKind?.(event);
          if (closeKind && this.schemaShouldBackOutForKind?.(closeKind, event)) {
            this.schemaBackOut(event);
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault?.();
            this.schemaStageEnter();
            return;
          }
          const digit = String(event.key || "");
          if (/^\d$/.test(digit) && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault?.();
            this.schemaParentDigit(digit);
            return;
          }
          return;
        }
      } catch (_) {}
      origKeyDown.call(this, event);
      try {
        if (!event || event.defaultPrevented || event.__schemaEscapeHandled) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (this.stage) return;
        if (this.schemaHintMode) return;
        if (this.sessionState?.status === "applying") return;
        if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "p") return;
        const inText = typeof bobCardTypesText === "function"
          ? bobCardTypesText(event, this.contentEl || this.schemaCardEl?.())
          : Boolean(event.target?.closest?.("input,select,textarea"));
        if (inText) return;
        event.preventDefault?.();
        this.schemaOpenParentPicker(event);
      } catch (_) {}
    };

    if (origBuildEl) {
      albumSchemaStageBuildEl = function albumSchemaStageBuildElParent(stage, model, options, doc) {
        if (stage?.kind === "choice-parent" && doc) {
          const panel = notebookCreateEl(doc, "section", "bob-album-schema-stage");
          panel.setAttribute("data-schema-stage", stage.kind);
          panel.setAttribute("aria-labelledby", "bob-album-schema-stage-title");
          const title = notebookCreateEl(doc, "h3", "bob-album-schema-stage-title");
          title.setAttribute("id", "bob-album-schema-stage-title");
          const target = albumSchemaTargetByKey(model, stage.targetKey);
          notebookSetText(title, `Parent of ${target?.choice?.label || "choice"}`);
          panel.appendChild(title);
          albumSchemaParentPaintPicker(doc, panel, target?.field, target?.choice, options);
          const buttons = notebookCreateEl(doc, "div", "bob-album-schema-stage-actions");
          buttons.setAttribute("data-schema-region", "stage-status");
          const save = albumSchemaStageAction(doc, buttons, "Save ⏎", "apply", "is-primary");
          save.setAttribute("data-schema-action", "apply");
          const cancel = albumSchemaStageAction(doc, buttons, "Cancel esc", "cancel-stage");
          const locked = options?.stageLocked === true;
          if (locked) { save.disabled = true; cancel.disabled = true; }
          panel.appendChild(buttons);
          return panel;
        }
        return origBuildEl(stage, model, options, doc);
      };
    }

    if (origPaintChip) {
      albumSchemaCardPaintChoiceChip = function albumSchemaCardPaintChoiceChipParent(doc, host, field, choice, options) {
        const chip = origPaintChip(doc, host, field, choice, options);
        return albumSchemaApplyChoiceDepth(chip, field, choice);
      };
    }

    if (origPaintStatus) {
      albumSchemaCardPaintStatus = function albumSchemaCardPaintStatusParent(card, options, doc) {
        origPaintStatus(card, options, doc);
        try {
          const host = typeof albumSchemaCardRegion === "function"
            ? albumSchemaCardRegion(card, "status")
            : null;
          const report = options?.state?.preview || null;
          const text = typeof albumChoiceTracksPreviewText === "function"
            ? albumChoiceTracksPreviewText(report, options?.model)
            : "";
          if (!host || !doc || !text) return;
          const line = notebookCreateEl(doc, "p", "bob-album-schema-tracks-preview");
          notebookSetText(line, text);
          host.appendChild(line);
          host.removeAttribute("hidden");
        } catch (_) {}
      };
    }

    if (origAllActions) {
      albumSchemaCardAllActions = function albumSchemaCardAllActionsParent(model, options) {
        const actions = origAllActions(model, options) || [];
        const target = typeof albumSchemaTargetByKey === "function"
          ? albumSchemaTargetByKey(model, options?.selectedKey)
          : null;
        if (target?.kind === "choice" && albumSchemaParentEligible(target.field)
          && model?.subtracksCapable === true) {
          const state = options?.state || {};
          const gated = options?.fresh !== true || Boolean(state.busy) || Boolean(options?.stage);
          const arrangeGated = Boolean(options?.arrange?.dirty) || Boolean(options?.arrange?.hintMode);
          const at = actions.findIndex((item) => item.action === "add-choice");
          const row = {
            action: "parent",
            text: "Parent",
            enabled: !gated && !arrangeGated,
          };
          if (at >= 0) actions.splice(at + 1, 0, row);
          else actions.push(row);
        }
        return actions;
      };
    }

    if (origHintItems) {
      albumSchemaCardHintItems = function albumSchemaCardHintItemsParent(model, options) {
        const items = origHintItems(model, options) || [];
        if (options?.stage) return items;
        const target = typeof albumSchemaTargetByKey === "function"
          ? albumSchemaTargetByKey(model, options?.selectedKey)
          : null;
        if (target?.kind === "choice" && albumSchemaParentEligible(target.field)
          && model?.subtracksCapable === true) {
          const state = options?.state || {};
          const gated = options?.fresh !== true || Boolean(state.busy) || Boolean(options?.stage);
          const at = items.findIndex((item) => item.action === "add-choice");
          const row = { keys: "p", label: "parent", action: "parent", enabled: !gated };
          if (at >= 0) items.splice(at + 1, 0, row);
          else {
            const yaml = items.findIndex((item) => item.action === "yaml");
            if (yaml >= 0) items.splice(yaml, 0, row);
            else items.push(row);
          }
        }
        return items;
      };
    }
  } catch (_) {}
})();
