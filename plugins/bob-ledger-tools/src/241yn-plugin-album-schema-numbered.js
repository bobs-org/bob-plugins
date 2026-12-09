// Album Schema Card numbered toggle: `n` queues field.set numbered through
// the existing guarded preview/apply pipeline. Choices-only fields opt
// their track pages into prose-style section numbers; the effective flag
// stays `field.numbered === true` while `field.numberedAuthored` keeps
// authored presence apart (absent `null`, explicit `false`).
function albumSchemaCardNumberedEligible(field) {
  return Boolean(field) && field.kind === "choices";
}

Object.assign(AlbumSchemaCardModal.prototype, {
  schemaNumberedEligible(field) {
    if (typeof albumSchemaCardNumberedEligible === "function") {
      try {
        return albumSchemaCardNumberedEligible(field);
      } catch (_) {}
    }
    return Boolean(field) && field.kind === "choices";
  },

  schemaToggleNumberedSelected(event) {
    if (this.schemaModel?.trackNumbersCapable !== true) return;
    if (!this.session || !this.schemaFresh() || this.sessionState?.status === "applying") {
      this.paintSchemaCard?.("session");
      return;
    }
    const target = this.schemaSelectedTarget();
    let field = null;
    if (target?.kind === "field") field = target.field;
    else if (target?.kind === "choice") field = target.field;
    else {
      try {
        this.schemaFieldJumpMiss?.(1, "Numbering applies to a Choices field.", event);
      } catch (_) {}
      return;
    }
    if (!this.schemaNumberedEligible(field)) {
      try {
        this.schemaFieldJumpMiss?.(1, "Numbering applies to a Choices field.", event);
      } catch (_) {}
      return;
    }
    const effective = field.numbered === true;
    const op = effective
      ? { op: "field.set", field: field.key, unset: ["numbered"] }
      : { op: "field.set", field: field.key, set: { numbered: true } };
    this.schemaQueueOp(op, target.key);
  },
});

(function schemaNumberedWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaNumberedWired) return;
    proto.__schemaNumberedWired = true;
    const origDraft = proto.schemaCreateStageDraft;
    const origBuildOp = proto.schemaBuildStageOp;
    const origAction = proto.schemaAction;
    const origKeyDown = proto.schemaOnKeyDown;

    proto.schemaCreateStageDraft = function schemaCreateStageDraftNumbered(stage) {
      const draft = origDraft.call(this, stage);
      try {
        if (draft && stage?.kind === "field") {
          const target = typeof albumSchemaTargetByKey === "function"
            ? albumSchemaTargetByKey(this.schemaModel, stage.targetKey)
            : null;
          const field = target?.field || null;
          if (field && field.kind === "choices" && this.schemaModel?.trackNumbersCapable === true) {
            if (!draft.values) draft.values = {};
            if (!Object.prototype.hasOwnProperty.call(draft.values, "fieldNumbered")) {
              draft.values.fieldNumbered = field.numbered === true;
            }
          }
        }
      } catch (_) {}
      return draft;
    };

    proto.schemaBuildStageOp = function schemaBuildStageOpNumbered(...args) {
      const base = origBuildOp.apply(this, args);
      try {
        if (this.stage?.kind !== "field") return base;
        const target = typeof albumSchemaTargetByKey === "function"
          ? albumSchemaTargetByKey(this.schemaModel, this.stage.targetKey)
          : null;
        const field = target?.field || null;
        if (!field || field.kind !== "choices") return base;
        if (this.schemaModel?.trackNumbersCapable !== true) return base;
        let checked = null;
        try {
          checked = this.schemaChecked("fieldNumbered");
        } catch (_) {
          checked = this.stageDraft?.values?.fieldNumbered === true;
        }
        if (typeof checked !== "boolean") return base;
        if (checked === (field.numbered === true)) return base;
        const set = checked ? { numbered: true } : {};
        const unset = checked ? [] : ["numbered"];
        if (base == null) {
          return { op: "field.set", field: field.key, set, unset };
        }
        if (Array.isArray(base)) return base;
        if (!base || base.op !== "field.set" || base.field !== field.key) return base;
        return {
          ...base,
          set: { ...(base.set || {}), ...set },
          unset: [...(Array.isArray(base.unset) ? base.unset : []), ...unset],
        };
      } catch (_) {
        return base;
      }
    };

    proto.schemaAction = function schemaActionNumbered(action, ...rest) {
      if (action === "toggle-numbered") {
        try {
          if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
            this.schemaArrangeFlashPending?.();
            return;
          }
        } catch (_) {}
        this.schemaToggleNumberedSelected();
        return;
      }
      return origAction.call(this, action, ...rest);
    };

    proto.schemaOnKeyDown = function schemaOnKeyDownNumbered(event) {
      origKeyDown.call(this, event);
      try {
        if (!event || event.defaultPrevented || event.__schemaEscapeHandled) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (this.stage) return;
        if (this.schemaHintMode) return;
        if (this.sessionState?.status === "applying") return;
        if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "n") return;
        const inText = typeof bobCardTypesText === "function"
          ? bobCardTypesText(event, this.contentEl || this.schemaCardEl?.())
          : Boolean(event.target?.closest?.("input,select,textarea"));
        if (inText) return;
        if (this.schemaModel?.trackNumbersCapable !== true) return;
        event.preventDefault?.();
        this.schemaToggleNumberedSelected(event);
      } catch (_) {}
    };
  } catch (_) {}
})();
