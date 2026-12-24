// Album Schema Card walk_by toggle: `w` queues walk_by.set through the
// existing guarded preview/apply pipeline. Eligible single-value choices
// fields set the walk; the current walk field unsets it. On a root album the
// `area` or `root` field steps through authored, disabled, and the default.
Object.assign(AlbumSchemaCardModal.prototype, {
  schemaWalkEligible(field) {
    if (!field || field.list === true) return false;
    if (field.kind === "choices") return true;
    return albumSchemaIsHomeField(this.schemaModel, field)
      && (field.kind !== "area" || this.schemaModel?.areaFieldCapable === true);
  },

  schemaToggleWalkSelected(event) {
    if (this.schemaModel?.walkEditable !== true) return;
    if (!this.session || !this.schemaFresh() || this.sessionState?.status === "applying") {
      this.paintSchemaCard?.("session");
      return;
    }
    const target = this.schemaSelectedTarget();
    if (target?.kind !== "field") return;
    const field = target.field;
    if (!this.schemaWalkEligible(field)) {
      try {
        this.schemaFieldJumpMiss?.(1, "Record walks group only by a single-value choices field.", event);
      } catch (_) {}
      return;
    }
    let next = field.key;
    if (albumSchemaIsHomeField(this.schemaModel, field)) {
      const origin = String(this.schemaModel.walkByOrigin || "none");
      if (origin === "root_default") next = field.key;
      else if (origin === "authored" && this.schemaModel.walkBy === field.key) next = false;
      else if (origin === "disabled") next = null;
      else if (this.schemaModel.walkBy === field.key) next = null;
    } else if (field.key === this.schemaModel.walkBy) {
      next = null;
    }
    this.schemaQueueOp({ op: "walk_by.set", field: next }, target.key);
  },
});

(function schemaWalkWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaWalkWired) return;
    proto.__schemaWalkWired = true;
    const origAction = proto.schemaAction;
    const origKeyDown = proto.schemaOnKeyDown;

    proto.schemaAction = function schemaActionWalk(action, ...rest) {
      if (action === "toggle-walk") {
        try {
          if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
            this.schemaArrangeFlashPending?.();
            return;
          }
        } catch (_) {}
        this.schemaToggleWalkSelected();
        return;
      }
      return origAction.call(this, action, ...rest);
    };

    proto.schemaOnKeyDown = function schemaOnKeyDownWalk(event) {
      origKeyDown.call(this, event);
      try {
        if (!event || event.defaultPrevented || event.__schemaEscapeHandled) return;
        if (event.isComposing || event.keyCode === 229) return;
        if (this.stage) return;
        if (this.schemaHintMode) return;
        if (this.sessionState?.status === "applying") return;
        if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== "w") return;
        const inText = typeof bobCardTypesText === "function"
          ? bobCardTypesText(event, this.contentEl || this.schemaCardEl?.())
          : Boolean(event.target?.closest?.("input,select,textarea"));
        if (inText) return;
        if (this.schemaModel?.walkEditable !== true) return;
        event.preventDefault?.();
        this.schemaToggleWalkSelected(event);
      } catch (_) {}
    };
  } catch (_) {}
})();
