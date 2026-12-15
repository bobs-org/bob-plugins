// Keyboard-first Align sheet. Rows start at bob's defaults, so `g B Enter`
// applies them. Every change asks bob for a fresh preview, and Enter writes
// exactly what that preview planned (`-w -e <token>`). Only the album changes.
// Esc, q, and Ctrl+[ back out one layer, then close.
const AlignSheetModalBase = typeof albumSchemaCardModalBase === "function"
  ? albumSchemaCardModalBase()
  : class AlignSheetFallback {
    constructor(app) { this.app = app; }
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); }
  };

const ALIGN_SHEET_STALE_CODES = Object.freeze(["align_stale", "stale_schema", "stale_note"]);

class AlignSheetModal extends AlignSheetModalBase {
  constructor(app, options = {}) {
    super(app);
    this.alignPlugin = options.plugin || null;
    this.alignTarget = options.target || null;
    this.alignPlan = options.plan || null;
    this.alignChoices = alignSheetChoices(this.alignPlan);
    this.focused = this.alignPlan?.items?.[0]?.id || "";
    this.layer = null;
    this.picker = null;
    this.describing = null;
    this.confirm = null;
    this.refusal = null;
    this.notice = null;
    this.busy = "";
    this.busyWrite = false;
    this.undo = this.alignPlugin?.alignSheetUndoFor?.(this.alignTarget?.stem) || null;
    this.previewFlight = null;
    this.previewAgain = false;
    this.closed = false;
    this.composing = false;
    if (!this.contentEl) {
      const doc = options.doc || app?.document || (typeof document !== "undefined" ? document : null);
      this.contentEl = doc?.createElement?.("div") || { children: [], appendChild() {}, querySelector() { return null; }, querySelectorAll() { return []; } };
      this.modalEl = this.contentEl;
      this.containerEl = this.contentEl;
    }
  }

  open() {
    if (typeof super.open === "function") return super.open();
    this.onOpen();
  }

  close() {
    if (this.closed) return;
    this.onClose();
    try { if (typeof super.close === "function") super.close(); } catch (_) {}
  }

  alignUi() {
    return {
      choices: this.alignChoices,
      focused: this.focused,
      layer: this.layer,
      picker: this.picker,
      describing: this.describing,
      confirm: this.confirm,
      refusal: this.refusal,
      notice: this.notice,
      undo: Boolean(this.undo),
      busy: this.busy,
      busyWrite: this.busyWrite,
      pending: alignSheetPending(this.alignPlan, this.alignChoices),
      moves: this.alignPlan?.moves || [],
      onCycle: (id) => { this.alignFocus(id); this.alignCycle(1); },
      onPick: (index) => this.alignPick(index),
      onDescribeSave: () => this.alignDescribeSave(),
      onConfirm: (ok) => this.alignConfirm(ok),
      onUndo: () => { void this.alignUndo(); },
      onBack: () => this.alignBackOut(),
      onFooter: (key) => this.alignFooter(key),
      onOpenAlbum: (path, event) => this.alignOpenAlbum(path, event),
      onHoverAlbum: (event, node, path) => propertyCardFootAdapterHoverLink(this.alignPlugin, event, node, path, this.alignTarget?.notePath || ""),
    };
  }

  paintAlignSheet() {
    if (this.closed) return false;
    if (this.composing) return false;
    const host = this.contentEl;
    const doc = host?.ownerDocument || this.app?.document;
    if (!host || !doc || !this.alignPlan) return false;
    alignSheetPaint(doc, host, this.alignPlan, this.alignUi());
    if (this.layer === "describe") {
      try { host.querySelector?.("[data-align-input='describe']")?.focus?.(); } catch (_) {}
    } else if (this.layer === "match") {
      try { host.querySelector?.(`[data-choice-index="${this.picker?.selected || 0}"]`)?.focus?.(); } catch (_) {}
    } else {
      try { host.querySelector?.(`[data-align-item="${this.focused}"]`)?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
    }
    return true;
  }

  alignCurrent() {
    return alignSheetItem(this.alignPlan, this.focused);
  }

  alignFocus(id) {
    if (alignSheetItem(this.alignPlan, id)) this.focused = id;
  }

  alignMove(delta) {
    this.focused = alignSheetMove(this.alignPlan, this.focused, delta);
    this.paintAlignSheet();
  }

  alignCycle(delta) {
    const item = this.alignCurrent();
    if (!item || this.busyWrite) return;
    const current = this.alignChoices.chosen.get(item.id) || item.default;
    const next = alignSheetNextAction(item, current, delta);
    if (next === current) return;
    alignSheetChoose(this.alignPlan, this.alignChoices, item.id, next);
    this.alignChanged();
  }

  alignSkip() {
    const item = this.alignCurrent();
    const skip = alignSheetSkipAction(item);
    if (!item || !skip || this.busyWrite) return;
    if ((this.alignChoices.chosen.get(item.id) || item.default) === skip) return;
    alignSheetChoose(this.alignPlan, this.alignChoices, item.id, skip);
    this.alignChanged();
  }

  // A changed row repaints at once and asks bob for the matching preview.
  alignChanged() {
    this.refusal = null;
    this.paintAlignSheet();
    void this.alignPreview();
  }

  // Previews coalesce: one runs at a time, and the last change always gets
  // its own. A refused preview keeps the rows and says why.
  alignPreview() {
    if (this.previewFlight) {
      this.previewAgain = true;
      return this.previewFlight;
    }
    const run = async () => {
      do {
        this.previewAgain = false;
        if (!this.busyWrite) this.busy = "previewing…";
        this.paintAlignSheet();
        const overrides = alignSheetOverrides(this.alignPlan, this.alignChoices);
        let outcome;
        try {
          outcome = await this.alignPlugin.alignSheetRun(this.alignTarget.notePath, overrides);
        } catch (error) {
          outcome = { ok: false, code: "failed", message: String(error?.message || error || "bob prose align failed.") };
        }
        if (this.closed) return outcome;
        this.alignAdopt(outcome);
      } while (this.previewAgain && !this.closed);
      return null;
    };
    const flight = run().finally(() => {
      if (this.previewFlight === flight) this.previewFlight = null;
      if (!this.busyWrite) this.busy = "";
      this.paintAlignSheet();
    });
    this.previewFlight = flight;
    return flight;
  }

  alignAdopt(outcome) {
    const plan = outcome?.ok ? outcome.report : null;
    if (!plan) {
      this.refusal = { code: outcome?.code || "failed", message: outcome?.message || "bob prose align failed.", hint: outcome?.detail || "", preview: true };
      return false;
    }
    if (!plan.ok) {
      this.refusal = { ...(plan.error || { code: "refused", message: "bob refused this plan." }), preview: true };
      return false;
    }
    this.alignPlan = plan;
    this.alignChoices = alignSheetAdopt(plan, this.alignChoices);
    if (!alignSheetItem(plan, this.focused)) this.focused = plan.items[0]?.id || "";
    return true;
  }

  // Enter applies what the newest preview planned. A reorder asks first.
  async alignApply(confirmed = false) {
    if (this.busyWrite || this.closed) return null;
    if (this.previewFlight) await this.previewFlight;
    // A plan bob refused to preview can't be written; a write's own refusal
    // above a fresh plan can.
    if (this.closed || this.refusal?.preview || !alignSheetPending(this.alignPlan, this.alignChoices)) {
      this.paintAlignSheet();
      return null;
    }
    const confirm = confirmed ? null : alignSheetConfirmFor(this.alignPlan, this.alignChoices);
    if (confirm) {
      this.confirm = confirm;
      this.layer = "confirm";
      this.paintAlignSheet();
      return null;
    }
    this.confirm = null;
    this.layer = null;
    this.busyWrite = true;
    this.busy = "writing…";
    this.notice = null;
    this.refusal = null;
    this.paintAlignSheet();
    const overrides = alignSheetOverrides(this.alignPlan, this.alignChoices);
    let outcome;
    try {
      outcome = await this.alignPlugin.alignSheetWrite(this.alignTarget, overrides, this.alignPlan.expect);
    } catch (error) {
      outcome = { ok: false, code: "failed", message: String(error?.message || error || "bob prose align -w failed.") };
    }
    this.busyWrite = false;
    this.busy = "";
    const applied = outcome?.align?.ok === true && outcome.align.state === "applied";
    if (applied) {
      const plan = outcome.align;
      const count = plan.pending;
      this.undo = this.alignPlugin.alignSheetRememberUndo?.(this.alignTarget.stem, plan, this.alignTarget.albumPath) || null;
      this.refusal = null;
      this.notice = `Wrote ${count === 1 ? "1 change" : `${count} changes`} to ${plan.album?.title || "the album"}.`;
    } else if (ALIGN_SHEET_STALE_CODES.includes(outcome?.code)) {
      this.refusal = {
        code: outcome.code,
        message: "The post or album changed since this preview, so nothing was written.",
        hint: "The plan below is fresh again; check it, then press Enter.",
      };
    } else {
      this.refusal = {
        code: outcome?.code || "failed",
        message: outcome?.message || "bob prose align -w failed.",
        hint: outcome?.hint || outcome?.detail || "",
      };
    }
    if (this.closed) return outcome;
    const refusal = this.refusal;
    await this.alignPreview();
    // A refusal stays in sight above the fresh plan; the preview cleared it.
    if (refusal && !this.refusal) this.refusal = refusal;
    this.paintAlignSheet();
    return outcome;
  }

  alignConfirm(ok) {
    if (!ok) {
      this.confirm = null;
      this.layer = null;
      this.paintAlignSheet();
      return null;
    }
    return this.alignApply(true);
  }

  // `u` sends the write's inverse_ops through `bob albums update`, the
  // Schema Card's own path, against the fingerprint the write left.
  async alignUndo() {
    if (!this.undo || this.busyWrite || this.closed) return null;
    if (this.previewFlight) await this.previewFlight;
    this.busyWrite = true;
    this.busy = "undoing…";
    this.paintAlignSheet();
    let outcome;
    try {
      outcome = await this.alignPlugin.alignSheetUndoWrite(this.undo);
    } catch (error) {
      outcome = { ok: false, code: "failed", message: String(error?.message || error || "Undo failed.") };
    }
    this.busyWrite = false;
    this.busy = "";
    const undone = outcome?.ok === true && outcome.report?.ok === true;
    if (undone) {
      this.alignPlugin.alignSheetForgetUndo?.(this.undo.stem);
      this.undo = null;
      this.refusal = null;
      this.notice = "Undone: the album is back as it was.";
    } else {
      const error = outcome?.report?.error || outcome?.error || outcome || {};
      const stale = typeof albumIsStaleUpdateCode === "function" && albumIsStaleUpdateCode(error.code);
      this.refusal = {
        code: error.code || "failed",
        message: stale ? "The album changed after Align wrote it, so Undo would overwrite that change." : (error.message || "Undo failed."),
        hint: stale ? "Nothing was undone. Change it back from the Schema Card." : (error.hint || ""),
      };
    }
    if (this.closed) return outcome;
    const refusal = this.refusal;
    await this.alignPreview();
    if (refusal && !this.refusal) this.refusal = refusal;
    this.paintAlignSheet();
    return outcome;
  }

  alignMatchOpen() {
    const item = this.alignCurrent();
    if (!item || this.busyWrite) return;
    const rows = alignSheetMatchChoices(this.alignPlan, this.alignChoices, item.id);
    const title = item.heading
      ? `Match “${item.heading.text}” to an album section`
      : `Match “${item.choice?.label || item.id}” to a heading`;
    this.picker = { title, rows, selected: Math.max(0, rows.findIndex((row) => row.current)) };
    this.layer = "match";
    this.paintAlignSheet();
  }

  alignPickMove(delta) {
    const rows = this.picker?.rows || [];
    if (!rows.length) return;
    this.picker.selected = ((this.picker.selected || 0) + delta + rows.length) % rows.length;
    this.paintAlignSheet();
  }

  alignPick(index) {
    const choice = this.picker?.rows?.[index];
    this.picker = null;
    this.layer = null;
    if (!choice) {
      this.paintAlignSheet();
      return;
    }
    alignSheetChoose(this.alignPlan, this.alignChoices, choice.id, choice.action);
    this.focused = choice.id;
    this.alignChanged();
  }

  alignDescribeOpen() {
    const item = this.alignCurrent();
    if (!item?.key || this.busyWrite) return;
    const text = this.alignChoices.described.has(item.id) ? this.alignChoices.described.get(item.id) : item.description;
    this.describing = { id: item.id, label: item.heading?.text || item.key, text: text || "" };
    this.layer = "describe";
    this.paintAlignSheet();
  }

  alignDescribeSave() {
    const editing = this.describing;
    const input = this.contentEl?.querySelector?.("[data-align-input='describe']");
    const text = String(input?.value ?? editing?.text ?? "").trim();
    this.describing = null;
    this.layer = null;
    if (!editing) return this.paintAlignSheet();
    this.alignChoices.described.set(editing.id, text);
    // A description only travels with a section the row adds.
    const item = alignSheetItem(this.alignPlan, editing.id);
    const action = this.alignChoices.chosen.get(editing.id) || item?.default;
    if (item && action !== "add" && action !== "split" && item.actions.includes("add")) {
      alignSheetChoose(this.alignPlan, this.alignChoices, item.id, "add");
    }
    this.alignChanged();
  }

  alignHelpToggle() {
    this.layer = this.layer === "help" ? null : "help";
    this.paintAlignSheet();
  }

  alignFooter(key) {
    if (key === "footer:cycle") return this.alignCycle(1);
    if (key === "footer:match") return this.alignMatchOpen();
    if (key === "footer:skip") return this.alignSkip();
    if (key === "footer:describe") return this.alignDescribeOpen();
    if (key === "footer:apply") return this.alignApply();
    if (key === "footer:undo") return this.alignUndo();
    if (key === "footer:help") return this.alignHelpToggle();
    return null;
  }

  // The header's album link leaves the sheet for the album.
  alignOpenAlbum(path, event) {
    const plugin = this.alignPlugin;
    const source = this.alignTarget?.notePath || "";
    this.close();
    try { void plugin?.homeCardOpenPath?.(path, source, event); } catch (_) {}
  }

  alignBackOut() {
    if (this.layer) {
      this.layer = null;
      this.picker = null;
      this.describing = null;
      this.confirm = null;
      this.paintAlignSheet();
      return;
    }
    this.close();
  }

  alignOnKeyDown(event) {
    if (this.closed || !event || event.isComposing || this.composing) return;
    const closeKind = bobCardCloseKey(event);
    if (closeKind && !(closeKind === "q" && bobCardTypesText(event, this.modalEl || this.contentEl))) {
      event.preventDefault?.();
      event.stopPropagation?.();
      this.alignBackOut();
      return;
    }
    const key = event.key;
    const ctrl = event.ctrlKey === true && event.altKey !== true && event.metaKey !== true;
    const down = key === "j" || key === "ArrowDown" || (ctrl && (key === "n" || key === "N"));
    const up = key === "k" || key === "ArrowUp" || (ctrl && (key === "p" || key === "P"));
    if (this.layer === "describe") {
      if (key === "Enter") {
        event.preventDefault?.();
        if (event.target?.closest?.("[data-align-key='describe:cancel']")) this.alignBackOut();
        else this.alignDescribeSave();
      }
      return;
    }
    if (this.layer === "confirm") {
      if (key === "Enter") {
        event.preventDefault?.();
        void this.alignConfirm(!event.target?.closest?.("[data-align-key='confirm:cancel']"));
      }
      return;
    }
    if (this.layer === "help") {
      if (key === "?" || key === "Enter") {
        event.preventDefault?.();
        this.alignHelpToggle();
      }
      return;
    }
    if (this.layer === "match") {
      if (down || up) {
        event.preventDefault?.();
        this.alignPickMove(down ? 1 : -1);
      } else if (key === "Enter") {
        event.preventDefault?.();
        if (event.target?.closest?.("[data-align-key='match:cancel']")) this.alignBackOut();
        else this.alignPick(this.picker?.selected || 0);
      }
      return;
    }
    if (down || up) { event.preventDefault?.(); this.alignMove(down ? 1 : -1); return; }
    if (key === " " || key === "Spacebar" || key === "Tab") {
      event.preventDefault?.();
      this.alignCycle(key === "Tab" && event.shiftKey ? -1 : 1);
      return;
    }
    if (key === "m") { event.preventDefault?.(); this.alignMatchOpen(); return; }
    if (key === "x") { event.preventDefault?.(); this.alignSkip(); return; }
    if (key === "d") { event.preventDefault?.(); this.alignDescribeOpen(); return; }
    if (key === "u") { event.preventDefault?.(); void this.alignUndo(); return; }
    if (key === "Enter") { event.preventDefault?.(); void this.alignApply(); return; }
    if (key === "?") { event.preventDefault?.(); this.alignHelpToggle(); }
  }

  alignOnClick(event) {
    const row = event?.target?.closest?.("[data-align-item]");
    const id = row?.getAttribute?.("data-align-item");
    if (id && id !== this.focused && !event?.target?.closest?.("button")) {
      this.focused = id;
      this.paintAlignSheet();
    }
  }

  onEscapeKey(event) {
    event?.preventDefault?.();
    this.alignBackOut();
    return false;
  }

  onOpen() {
    try {
      this.modalEl?.classList?.add?.("bob-beats-sheet-modal", "bob-align-sheet-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", "Align outline");
      this.contentEl?.classList?.add?.("bob-beats-sheet-host");
      if (this.modalEl?.style) {
        this.modalEl.style.width = "min(46rem, calc(100vw - 2rem))";
        this.modalEl.style.maxWidth = "calc(100vw - 2rem)";
      }
    } catch (_) {}
    this.paintAlignSheet();
    this.alignClickListener = (event) => this.alignOnClick(event);
    this.alignKeyListener = (event) => this.alignOnKeyDown(event);
    try { this.contentEl?.addEventListener?.("click", this.alignClickListener); } catch (_) {}
    try { this.contentEl?.addEventListener?.("keydown", this.alignKeyListener); } catch (_) {}
    try { this.contentEl?.addEventListener?.("compositionstart", () => { this.composing = true; }); } catch (_) {}
    try { this.contentEl?.addEventListener?.("compositionend", () => { this.composing = false; }); } catch (_) {}
    try {
      if (typeof bobCardWireCloseKeys === "function") bobCardWireCloseKeys(this, { backOut: () => this.alignBackOut() });
    } catch (_) {}
    try {
      const root = this.modalEl?.ownerDocument || this.contentEl?.ownerDocument;
      this.alignDomKeyListener = (event) => {
        if (this.closed || event?.__schemaEscapeHandled || event?.defaultPrevented || event?.target?.isConnected === false) return;
        const panel = this.modalEl || this.contentEl;
        try {
          if (panel && event?.target && typeof panel.contains === "function" && panel.contains(event.target)) return;
        } catch (_) {}
        this.alignOnKeyDown(event);
      };
      root?.addEventListener?.("keydown", this.alignDomKeyListener, true);
      this.alignDomKeyRoot = root;
    } catch (_) {}
  }

  onClose() {
    if (this.closed) return;
    this.closed = true;
    try { if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this); } catch (_) {}
    try { this.alignDomKeyRoot?.removeEventListener?.("keydown", this.alignDomKeyListener, true); } catch (_) {}
    try { this.contentEl?.removeEventListener?.("click", this.alignClickListener); } catch (_) {}
    try { this.contentEl?.removeEventListener?.("keydown", this.alignKeyListener); } catch (_) {}
    try { this.contentEl?.empty?.(); } catch (_) {}
    if (this.alignPlugin?.alignSheetModal === this) this.alignPlugin.alignSheetModal = null;
  }
}
