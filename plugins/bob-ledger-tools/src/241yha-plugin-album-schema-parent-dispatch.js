// Stage-registry dispatcher + shared Schema Card chrome for the Move stage.
// Split from 241yh to keep each hand-edited fragment at or below 1000 lines.
// Consults albumSchemaStageHandlers for the active stage kind before falling
// back to the card's base behavior.
(function schemaStageRegistryWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaStageRegistryWired) return;
    proto.__schemaStageRegistryWired = true;
    const baseDraft = proto.schemaCreateStageDraft;
    const baseEnter = proto.schemaStageEnter;
    const baseKeyDown = proto.schemaOnKeyDown;
    const baseAction = proto.schemaAction;
    const baseClick = proto.schemaOnClick;
    const baseInput = proto.schemaStageInput;
    const baseBuildOp = proto.schemaBuildStageOp;
    const baseBuildEl = typeof albumSchemaStageBuildEl === "function" ? albumSchemaStageBuildEl : null;
    const basePaintOptions = proto.schemaPaintOptions;

    proto.schemaPaintOptions = function schemaPaintOptionsRegistry(...args) {
      const options = basePaintOptions ? basePaintOptions.apply(this, args) : {};
      options.model = this.schemaModel;
      options.modal = this;
      return options;
    };

    proto.schemaCreateStageDraft = function schemaCreateStageDraftRegistry(stage) {
      const handler = albumSchemaStageHandler(stage?.kind);
      if (handler?.draft) {
        try {
          const draft = handler.draft(stage, this);
          if (draft) return draft;
        } catch (_) {}
      }
      return baseDraft.call(this, stage);
    };

    proto.schemaBuildStageOp = function schemaBuildStageOpRegistry(...args) {
      const handler = albumSchemaStageHandler(this?.stage?.kind);
      if (handler?.op) {
        try {
          const op = handler.op(this?.stage, this);
          if (op !== undefined) {
            if (op == null) return null;
            return Array.isArray(op) ? op : [op];
          }
        } catch (_) {}
      }
      return baseBuildOp.apply(this, args);
    };

    proto.schemaStageEnter = function schemaStageEnterRegistry(...args) {
      const handler = albumSchemaStageHandler(this?.stage?.kind);
      if (handler?.enter) {
        try {
          if (handler.enter(this?.stage, this, () => baseEnter.apply(this, args))) return;
        } catch (_) {}
      }
      return baseEnter.apply(this, args);
    };

    proto.schemaAction = function schemaActionRegistry(action, ...rest) {
      if (action === "parent") {
        this.schemaOpenParentPicker();
        return;
      }
      if (action === "parent-change") {
        try {
          if (this.stage?.kind === "choice-parent" && this.stageDraft) {
            this.stageDraft.parentPickerOpen = true;
            this.stageDraft.focusName = "parentFilter";
            try {
              const host = this.contentEl?.querySelector?.('[data-schema-region="stage"]') || null;
              if (host) { try { host.removeAttribute?.("data-stage-key"); } catch (_) {} }
            } catch (_) {}
            this.paintSchemaCard("stage");
            return;
          }
        } catch (_) {}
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
      return baseAction.call(this, action, ...rest);
    };

    proto.schemaOnClick = function schemaOnClickRegistry(event) {
      try {
        const button = event?.target?.closest?.("button[data-schema-action]");
        const raw = button ? String(button.getAttribute("data-schema-action") || "") : "";
        if (button && this.stage?.kind === "choice-parent"
          && (raw === "pick-parent" || raw === "pick-parent-none" || raw.startsWith("pick-parent:"))) {
          event.preventDefault?.();
          const value = raw === "pick-parent-none" ? ""
            : raw.startsWith("pick-parent:") ? raw.slice("pick-parent:".length)
            : button.getAttribute("data-choice-value");
          this.schemaPickParent(value);
          return;
        }
        const change = event?.target?.closest?.('button[data-schema-action="parent-change"]');
        if (change && this.stage?.kind === "choice-parent") {
          event.preventDefault?.();
          if (this.stageDraft) {
            this.stageDraft.parentPickerOpen = true;
            this.stageDraft.focusName = "parentFilter";
            try {
              const host = this.contentEl?.querySelector?.('[data-schema-region="stage"]') || null;
              if (host) { try { host.removeAttribute?.("data-stage-key"); } catch (_) {} }
            } catch (_) {}
            this.paintSchemaCard("stage");
          }
          return;
        }
      } catch (_) {}
      return baseClick.call(this, event);
    };

    proto.schemaStageInput = function schemaStageInputRegistry(event) {
      try {
        const handler = albumSchemaStageHandler(this?.stage?.kind);
        if (handler?.input && handler.input(event, this)) return;
      } catch (_) {}
      return baseInput.call(this, event);
    };

    proto.schemaOnKeyDown = function schemaOnKeyDownRegistry(event) {
      try {
        if (this.stage?.kind === "choice-parent") {
          const handler = albumSchemaStageHandler("choice-parent");
          if (handler?.keydown && handler.keydown(event, this)) return;
          if (!event || event.defaultPrevented || event.__schemaEscapeHandled) return;
          if (event.isComposing || event.keyCode === 229) return;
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
          return;
        }
      } catch (_) {}
      baseKeyDown.call(this, event);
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

    if (baseBuildEl) {
      albumSchemaStageBuildEl = function albumSchemaStageBuildElRegistry(stage, model, options, doc) {
        const handler = albumSchemaStageHandler(stage?.kind);
        if (handler?.build) {
          try {
            // Ensure the builder can repaint list-only via the live modal.
            const withModal = options?.modal ? options : { ...(options || {}), modal: null };
            const panel = handler.build(stage, model, withModal, doc);
            if (panel) return panel;
          } catch (_) {}
        }
        return baseBuildEl(stage, model, options, doc);
      };
    }

    const origPaintChip = typeof albumSchemaCardPaintChoiceChip === "function"
      ? albumSchemaCardPaintChoiceChip
      : null;
    if (origPaintChip) {
      albumSchemaCardPaintChoiceChip = function albumSchemaCardPaintChoiceChipParent(doc, host, field, choice, options) {
        const chip = origPaintChip(doc, host, field, choice, options);
        return albumSchemaApplyChoiceDepth(chip, field, choice);
      };
    }

    const origPaintStatus = typeof albumSchemaCardPaintStatus === "function"
      ? albumSchemaCardPaintStatus
      : null;
    if (origPaintStatus) {
      albumSchemaCardPaintStatus = function albumSchemaCardPaintStatusParent(card, options, doc) {
        origPaintStatus(card, options, doc);
        try {
          const host = typeof albumSchemaCardRegion === "function"
            ? albumSchemaCardRegion(card, "status")
            : null;
          if (!host || !doc) return;
          const report = options?.state?.preview || null;
          const modal = options?.modal || null;
          // The inline edit/add stages have their own shared Parent preview
          // painter. Let it render the move crumb and page consequence once.
          if (["choice", "choice-add"].includes(modal?.stage?.kind)) return;
          const target = modal?.stage?.kind === "choice-parent" && typeof albumSchemaTargetByKey === "function"
            ? albumSchemaTargetByKey(options?.model, modal.stage.targetKey)
            : null;
          const text = typeof albumChoiceTracksPreviewText === "function"
            ? (target?.field
              ? albumSchemaParentFormatPreview(report, options?.model, target.field, target?.choice?.value)
              : albumChoiceTracksPreviewText(report, options?.model))
            : "";
          if (!text) return;
          const line = notebookCreateEl(doc, "p", "bob-album-schema-tracks-preview");
          notebookSetText(line, text);
          host.appendChild(line);
          host.removeAttribute("hidden");
        } catch (_) {}
      };
    }

    const origAllActions = typeof albumSchemaCardAllActions === "function"
      ? albumSchemaCardAllActions
      : null;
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

    const origHintItems = typeof albumSchemaCardHintItems === "function"
      ? albumSchemaCardHintItems
      : null;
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
