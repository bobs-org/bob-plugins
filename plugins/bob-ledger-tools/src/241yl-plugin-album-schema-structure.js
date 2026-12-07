// Nest (`>`), lift (`<`), and parent remove-and-lift for the Schema Card.
// Structure edits are pending arrangement transfers, batchable with sibling
// moves, and compile through the existing one-envelope save pipeline.

function schemaStructureChoiceLabel(choice) {
  if (typeof albumSchemaSubtrackChoiceLabel === "function") {
    return albumSchemaSubtrackChoiceLabel(choice);
  }
  const raw = String(choice?.label || choice?.value || "");
  const parts = typeof albumSchemaChoiceParts === "function"
    ? albumSchemaChoiceParts(raw)
    : { emoji: "", label: raw };
  const emoji = String(choice?.emoji || parts.emoji || "").trim();
  const label = String(parts.label || raw).trim();
  return [emoji, label].filter(Boolean).join(" ");
}

function schemaStructureFieldState(model, field) {
  if (typeof albumSchemaSubtrackFieldState === "function") {
    return albumSchemaSubtrackFieldState(model, field);
  }
  return { ready: false, eligible: false, held: false, tree: null };
}

function schemaStructureProjectedTree(modal, field) {
  try {
    if (modal?.schemaArrangement && typeof schemaArrangeChoiceTreeFromScopes === "function") {
      const projected = schemaArrangeChoiceTreeFromScopes(field, modal.schemaArrangement);
      if (projected && !projected.held) return projected;
    }
  } catch (_) {}
  try {
    return choiceTree.fromChoices(Array.isArray(field?.choices) ? field.choices : [], {
      list: field?.list === true,
    });
  } catch (_) {
    return null;
  }
}

function schemaStructureProbe(modal, kind) {
  const hide = { ok: false, hide: true, message: "" };
  try {
    const target = typeof modal?.schemaSelectedTarget === "function"
      ? modal.schemaSelectedTarget()
      : null;
    if (target?.kind !== "choice" || !target.field) return hide;
    if (modal?.schemaModel?.subtracksCapable !== true) return hide;
    const field = target.field;
    const state = schemaStructureFieldState(modal.schemaModel, field);
    if (!state.eligible) {
      return {
        ok: false, hide: false, reason: "list-field",
        message: "Subtracks need a single-value field.",
      };
    }
    if (state.held || !state.tree) {
      return {
        ok: false, hide: false, reason: "held-outline",
        message: "Outline held. Fix the Parent line before changing its structure.",
      };
    }
    try { modal.schemaEnsureArrangement?.(); } catch (_) {}
    const tree = schemaStructureProjectedTree(modal, field);
    if (!tree || tree.held) {
      return {
        ok: false, hide: false, reason: "held-outline",
        message: "Outline held. Fix the Parent line before changing its structure.",
      };
    }
    const id = String(target.choice?.value ?? "");
    if (!id) return hide;
    const attempted = kind === "lift" ? choiceTree.lift(tree, id) : choiceTree.nest(tree, id);
    if (attempted?.refused) {
      let message = String(attempted.copy || "");
      if (attempted.reason === "depth-cap") message = "Already 16 levels deep.";
      if (attempted.reason === "held-outline") {
        message = "Outline held. Fix the Parent line before changing its structure.";
      }
      if (attempted.reason === "list-field") message = "Subtracks need a single-value field.";
      return { ok: false, hide: false, reason: attempted.reason, message };
    }
    const fromScope = typeof schemaArrangeChoiceScopeFor === "function"
      ? schemaArrangeChoiceScopeFor(field, id, modal.schemaArrangement)
      : null;
    if (!fromScope) return { ok: false, hide: false, reason: "missing-scope", message: "Could not nest this choice." };
    let toScope = null;
    let index = 0;
    if (kind === "nest") {
      const siblings = choiceTree.siblingsOf(tree, id) || [];
      const previous = siblings[siblings.indexOf(id) - 1];
      toScope = schemaArrangeChoiceScope(field.key, previous);
      index = (modal.schemaArrangement?.projected(toScope) || []).length;
    } else {
      const parent = tree.parentOf?.[id] ?? null;
      const grandparent = parent == null ? null : (tree.parentOf?.[parent] ?? null);
      toScope = schemaArrangeChoiceScope(field.key, grandparent);
      const dest = modal.schemaArrangement?.projected(toScope) || [];
      index = dest.indexOf(parent) + 1;
    }
    return { ok: true, hide: false, field, id, fromScope, toScope, index, kind };
  } catch (_) {
    return hide;
  }
}

function schemaStructureLiftRemoveInfo(model, target) {
  try {
    if (target?.kind !== "choice" || !target.field || !target.choice) return null;
    if (model?.subtracksCapable !== true) return null;
    const state = schemaStructureFieldState(model, target.field);
    if (!state.ready || !state.tree) return null;
    const id = String(target.choice.value ?? "");
    const kids = (state.tree.childrenOf?.[id] || []).slice();
    if (!kids.length) return null;
    const parentId = state.tree.parentOf?.[id] ?? null;
    const parentChoice = parentId
      ? (Array.isArray(target.field.choices) ? target.field.choices : [])
        .find((choice) => String(choice?.value ?? "") === String(parentId))
      : null;
    const dest = parentChoice
      ? schemaStructureChoiceLabel(parentChoice)
      : `the top of ${String(target.field.label || target.field.key || "this field")}`;
    return {
      field: target.field,
      choice: target.choice,
      id,
      kids,
      dest,
      label: schemaStructureChoiceLabel(target.choice),
    };
  } catch (_) {
    return null;
  }
}

function schemaStructureLiftRemoveCopy(info) {
  const n = info?.kids?.length || 0;
  const noun = n === 1 ? "subtrack" : "subtracks";
  const label = String(info?.label || "This choice");
  const dest = String(info?.dest || "the top");
  return `${label} has ${n} ${noun}. Move them first (p), or lift them to ${dest} and remove ${label}.`;
}

function schemaStructureLiftRemoveButton(info, latched) {
  if (latched) return "Saving as soon as bob confirms…";
  const n = Number(info?.kids?.length || 0);
  return `Lift ${n} & remove ⏎`;
}

albumSchemaRegisterStageHandler("choice-lift-remove", {
  draft() {
    return {
      values: {},
      initialChoices: null,
      focusName: "",
      selectionStart: null,
      selectionEnd: null,
      selectionDirection: "none",
    };
  },
  op(stage, modal) {
    try {
      const target = typeof albumSchemaTargetByKey === "function"
        ? albumSchemaTargetByKey(modal?.schemaModel, stage?.targetKey)
        : null;
      if (target?.kind !== "choice" || !target.field || !target.choice) return null;
      const compiled = schemaArrangeCompileLiftRemove(target.field, target.choice.value);
      if (!compiled?.ok || !Array.isArray(compiled.ops) || !compiled.ops.length) return null;
      return compiled.ops;
    } catch (_) {
      return null;
    }
  },
  build(stage, model, options, doc) {
    if (!doc) return null;
    const target = typeof albumSchemaTargetByKey === "function"
      ? albumSchemaTargetByKey(model, stage?.targetKey)
      : null;
    const info = schemaStructureLiftRemoveInfo(model, target);
    const panel = notebookCreateEl(doc, "section", "bob-album-schema-stage");
    panel.setAttribute("data-schema-stage", "choice-lift-remove");
    panel.setAttribute("aria-labelledby", "bob-album-schema-stage-title");
    const title = notebookCreateEl(doc, "h3", "bob-album-schema-stage-title");
    title.setAttribute("id", "bob-album-schema-stage-title");
    notebookSetText(title, `Remove ${info?.label || "choice"}`);
    panel.appendChild(title);
    const teaching = notebookCreateEl(doc, "p", "bob-album-schema-identity-note");
    notebookSetText(teaching, schemaStructureLiftRemoveCopy(info));
    panel.appendChild(teaching);
    const buttons = notebookCreateEl(doc, "div", "bob-album-schema-stage-actions");
    buttons.setAttribute("data-schema-region", "stage-status");
    const latched = options?.enterLatched === true;
    const save = typeof albumSchemaStageAction === "function"
      ? albumSchemaStageAction(doc, buttons, schemaStructureLiftRemoveButton(info, latched), "apply", "is-primary")
      : albumSchemaCardButton(doc, buttons, schemaStructureLiftRemoveButton(info, latched), {
        action: "apply",
        className: "bob-album-schema-action is-primary",
      });
    save.setAttribute("data-schema-action", "apply");
    if (typeof albumSchemaStageAction === "function") {
      albumSchemaStageAction(doc, buttons, "Cancel esc", "cancel-stage");
    } else {
      albumSchemaCardButton(doc, buttons, "Cancel esc", { action: "cancel-stage" });
    }
    const locked = options?.stageLocked === true;
    if (locked) save.disabled = true;
    else save.disabled = options?.state?.canApply !== true && latched !== true;
    panel.appendChild(buttons);
    return panel;
  },
  keydown(event, modal) {
    try {
      if (!event || modal?.stage?.kind !== "choice-lift-remove") return false;
      const key = String(event.key || "").toLowerCase();
      if (key !== "p" || event.altKey || event.ctrlKey || event.metaKey) return false;
      const inText = typeof bobCardTypesText === "function"
        ? bobCardTypesText(event, modal.contentEl || modal.schemaCardEl?.())
        : Boolean(event.target?.closest?.("input,select,textarea"));
      if (inText) return false;
      event.preventDefault?.();
      try { modal.schemaCancelStage?.(); } catch (_) {}
      try { modal.schemaOpenParentPicker?.(event); } catch (_) {}
      return true;
    } catch (_) {
      return false;
    }
  },
});

Object.assign(AlbumSchemaCardModal.prototype, {
  schemaStructureProbe(kind) {
    return schemaStructureProbe(this, kind);
  },

  schemaStructureNestOrLift(kind, event) {
    try {
      if (this.stage || this.sessionState?.status === "applying" || !this.schemaFresh?.()) return false;
      const probe = schemaStructureProbe(this, kind);
      if (probe.hide) return false;
      if (!probe.ok) {
        this.schemaFieldJumpMiss?.(1, probe.message || "Could not change this outline.", event);
        return false;
      }
      this.schemaEnsureArrangement?.();
      if (!this.schemaArrangement || typeof this.schemaArrangement.transfer !== "function") return false;
      const before = typeof schemaArrangeCollectRects === "function"
        ? schemaArrangeCollectRects(this.schemaCardEl?.() || this.contentEl)
        : null;
      const result = this.schemaArrangement.transfer(
        probe.fromScope, probe.toScope, probe.id, probe.index,
      );
      if (!result || !result.ok) {
        this.schemaFieldJumpMiss?.(1, probe.kind === "lift"
          ? `${schemaStructureChoiceLabel(this.schemaSelectedTarget()?.choice)} is already top level`
          : "Could not nest this choice.", event);
        return false;
      }
      this.schemaHintMode = null;
      this.schemaArrangeConfirm = false;
      this.schemaClearEnterLatch?.();
      this.schemaArrangeSyncDraft?.();
      this.paintSchemaCard?.("body");
      try { schemaArrangePlayFlip(this.schemaCardEl?.() || this.contentEl, before); } catch (_) {}
      const projected = this.schemaArrangement.projected(probe.toScope) || [];
      const index = projected.indexOf(probe.id);
      const message = typeof albumSchemaOutlineMoveAnnounce === "function"
        ? albumSchemaOutlineMoveAnnounce(this.schemaModel, probe.toScope, probe.id, index, projected.length)
        : `${schemaArrangeAlbumLabelFor(this.schemaModel, probe.toScope, probe.id)}, position ${index + 1} of ${projected.length}`;
      schemaArrangeAnnounce(this.schemaCardEl?.() || this.contentEl, message);
      return true;
    } catch (_) {
      return false;
    }
  },

  schemaOpenLiftRemoveStage(targetKey = this.selectedKey, event = null) {
    try {
      if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
        this.schemaArrangeFlashPending?.();
        return false;
      }
      const target = typeof albumSchemaTargetByKey === "function"
        ? albumSchemaTargetByKey(this.schemaModel, targetKey)
        : this.schemaSelectedTarget?.();
      const info = schemaStructureLiftRemoveInfo(this.schemaModel, target);
      if (!info) return false;
      if (!this.schemaStage?.("choice-lift-remove", target?.key || targetKey)) return false;
      this.schemaQueueStagePreview?.(true);
      return true;
    } catch (_) {
      try { this.schemaFieldJumpMiss?.(1, "Could not remove this choice.", event); } catch (_) {}
      return false;
    }
  },
});

(function schemaStructureWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaStructureWired) return;
    proto.__schemaStructureWired = true;

    const origLoud = proto.schemaArrangeIsLoud;
    proto.schemaArrangeIsLoud = function schemaArrangeIsLoudStructure() {
      const base = typeof origLoud === "function"
        ? origLoud.call(this)
        : { loud: false, reasons: [] };
      try {
        const structure = typeof schemaArrangeStructureDeltas === "function"
          ? schemaArrangeStructureDeltas(this.schemaArrangement, this.schemaModel)
          : null;
        if (structure && (structure.nests > 0 || structure.lifts > 0)) {
          const reasons = Array.isArray(base?.reasons) ? base.reasons.slice() : [];
          if (!reasons.includes("parent")) reasons.push("parent");
          return { loud: true, reasons };
        }
      } catch (_) {}
      return base || { loud: false, reasons: [] };
    };

    const origRemove = proto.schemaRemoveSelected;
    proto.schemaRemoveSelected = function schemaRemoveSelectedStructure(...args) {
      try {
        if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
          this.schemaArrangeFlashPending?.();
          return;
        }
        const target = this.schemaSelectedTarget?.();
        if (schemaStructureLiftRemoveInfo(this.schemaModel, target)) {
          this.schemaOpenLiftRemoveStage(target.key);
          return;
        }
      } catch (_) {}
      return origRemove.apply(this, args);
    };

    const origAction = proto.schemaAction;
    proto.schemaAction = function schemaActionStructure(action, ...rest) {
      if (action === "nest") {
        this.schemaStructureNestOrLift?.("nest");
        return;
      }
      if (action === "lift") {
        this.schemaStructureNestOrLift?.("lift");
        return;
      }
      return origAction.call(this, action, ...rest);
    };

    const origKeyDown = proto.schemaOnKeyDown;
    proto.schemaOnKeyDown = function schemaOnKeyDownStructure(event) {
      try {
        if (!event || event.isComposing || event.keyCode === 229) return origKeyDown.call(this, event);
        if (event.defaultPrevented || event.__schemaEscapeHandled) return;
        const textTarget = typeof bobCardTypesText === "function"
          ? bobCardTypesText(event, this.contentEl || this.schemaCardEl?.())
          : Boolean(event.target?.closest?.("input,select,textarea"));
        if (!this.stage && !textTarget && !event.altKey && !event.ctrlKey && !event.metaKey
          && this.sessionState?.status !== "applying"
          && (event.key === ">" || event.key === "<")) {
          const target = this.schemaSelectedTarget?.();
          if (target?.kind === "choice" && this.schemaModel?.subtracksCapable === true) {
            event.preventDefault?.();
            this.schemaStructureNestOrLift?.(event.key === ">" ? "nest" : "lift", event);
            return;
          }
        }
      } catch (_) {}
      return origKeyDown.call(this, event);
    };

    const origAllActions = albumSchemaCardAllActions;
    albumSchemaCardAllActions = function albumSchemaCardAllActionsStructure(model, options) {
      const actions = (origAllActions(model, options) || []).slice();
      const target = typeof albumSchemaTargetByKey === "function"
        ? albumSchemaTargetByKey(model, options?.selectedKey)
        : null;
      if (target?.kind !== "choice" || model?.subtracksCapable !== true) {
        return actions.filter((item) => item.action !== "nest" && item.action !== "lift");
      }
      const modal = options?.modal || null;
      const gated = options?.fresh !== true || Boolean(options?.state?.busy) || Boolean(options?.stage);
      const nestOk = !gated && Boolean(modal && schemaStructureProbe(modal, "nest").ok);
      const liftOk = !gated && Boolean(modal && schemaStructureProbe(modal, "lift").ok);
      const nestRow = { action: "nest", text: "Nest under previous  >", enabled: nestOk };
      const liftRow = { action: "lift", text: "Lift out  <", enabled: liftOk };
      const at = actions.findIndex((item) => item.action === "move-to");
      if (!actions.some((item) => item.action === "nest")) {
        if (at >= 0) actions.splice(at + 1, 0, nestRow, liftRow);
        else actions.push(nestRow, liftRow);
      }
      return actions;
    };

    const origHintItems = albumSchemaCardHintItems;
    albumSchemaCardHintItems = function albumSchemaCardHintItemsStructure(model, options) {
      const items = (origHintItems(model, options) || []).slice();
      if (options?.stage || options?.arrange?.dirty || options?.arrange?.hintMode) return items;
      const target = typeof albumSchemaTargetByKey === "function"
        ? albumSchemaTargetByKey(model, options?.selectedKey)
        : null;
      if (target?.kind !== "choice" || model?.subtracksCapable !== true) {
        return items.filter((item) => item.action !== "nest" && item.action !== "lift");
      }
      const modal = options?.modal || null;
      const nest = schemaStructureProbe(modal, "nest");
      const lift = schemaStructureProbe(modal, "lift");
      const at = items.findIndex((item) => item.action === "move-down" || item.keys === "⌥J/K");
      const rows = [];
      if (nest.ok && !items.some((item) => item.action === "nest")) {
        rows.push({ keys: ">", label: "nest", action: "nest", enabled: true });
      }
      if (lift.ok && !items.some((item) => item.action === "lift")) {
        rows.push({ keys: "<", label: "lift", action: "lift", enabled: true });
      }
      if (rows.length) {
        if (at >= 0) items.splice(at + 1, 0, ...rows);
        else items.push(...rows);
      }
      return items;
    };

    const origPaintStageStatus = albumSchemaCardPaintStageStatus;
    albumSchemaCardPaintStageStatus = function albumSchemaCardPaintStageStatusStructure(card, options) {
      origPaintStageStatus(card, options);
      try {
        if (options?.stage?.kind !== "choice-lift-remove") return;
        const save = (typeof albumSchemaCardRegion === "function"
          ? albumSchemaCardRegion(card, "stage")
          : null)?.querySelector?.('[data-schema-action="apply"]');
        if (!save) return;
        const target = typeof albumSchemaTargetByKey === "function"
          ? albumSchemaTargetByKey(options?.model, options.stage.targetKey)
          : null;
        const info = schemaStructureLiftRemoveInfo(options?.model, target);
        const label = schemaStructureLiftRemoveButton(info, options?.enterLatched === true);
        notebookSetText(save, label);
        save.setAttribute("aria-label", label);
      } catch (_) {}
    };
  } catch (_) {}
})();
