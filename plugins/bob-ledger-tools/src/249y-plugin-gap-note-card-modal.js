// Gap Note card modal: the note card from the Gap Notes visual language.
// The kicker and prompt come verbatim from bob's offer display; the
// mini-ribbon draws offer.before/after and the client computes nothing.
// USED BEFORE attaches through nav's api.logRecall with kind "gap"; the
// fill chip copies `x=~HHMM`. `q` types; Esc and Ctrl+[ back out; a blank
// Enter skips and writes nothing.

function gapNoteLogRecallApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const holder = plugins && plugins["bob-navigation-hotkeys"];
    const logs = holder && holder.api && holder.api.logRecall;
    return logs && Number(logs.version) >= 1 && typeof logs.attach === "function" ? logs : null;
  } catch (_error) {
    return null;
  }
}

function gapNoteCopyChipsApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const holder = plugins && plugins["bob-chips"];
    const copyChips = holder && holder.api && holder.api.copyChips;
    return copyChips && Number(copyChips.version) >= 1 && typeof copyChips.copy === "function" ? copyChips : null;
  } catch (_error) {
    return null;
  }
}

// BLT fragments load in stub test environments without Obsidian's Modal:
// follow the album-schema-card convention and fall back to a no-op base so
// merely loading the bundle never throws. The card only opens on desktop,
// where Modal is always present.
function gapNoteModalBase() {
  if (typeof Modal === "function") return Modal;
  return class GapNoteModalFallback {
    constructor(app) {
      this.app = app || null;
    }
    open() {}
    close() {}
  };
}

class GapNoteModal extends gapNoteModalBase() {
  constructor(app, plugin, request, options = {}) {
    super(app);
    this.plugin = plugin || null;
    this.request = request;
    this.dateText = gapNoteCardDate(request);
    this.pin = gapNoteCardPin(request);
    this.offer = request && request.kind === "offer" ? request.offer : null;
    this.onDone = options && typeof options.onDone === "function" ? options.onDone : null;
    this.settled = false;
    this.saving = false;
    this.inputEl = null;
    this.errorEl = null;
    this.recallHandle = null;
  }

  gapNoteKicker() {
    if (this.offer) return this.offer.display.kicker;
    const contextKicker = gapNotePinContextKicker(this.request);
    if (contextKicker) return contextKicker;
    return `GAP · ${this.pin.slice(0, 2)}:${this.pin.slice(2)}`;
  }

  gapNoteRibbon() {
    if (this.offer) return gapNoteMiniRibbonText(this.offer);
    if (this.request && (this.request.before || this.request.after)) {
      return gapNoteMiniRibbonText({
        before: this.request.before || null,
        after: this.request.after || null,
        open: this.request.open === true,
      });
    }
    return "";
  }

  gapNotePrompt() {
    if (this.offer && this.offer.display.prompt) return this.offer.display.prompt;
    return "What filled it?";
  }

  gapNoteFill() {
    if (this.offer && this.offer.fill) return this.offer.fill;
    return gapNoteFillText(this.pin);
  }

  onOpen() {
    const { contentEl } = this;
    if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
    else if (contentEl) while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
    if (this.modalEl && typeof this.modalEl.addClass === "function") {
      this.modalEl.addClass("bob-gap-note-modal");
      this.modalEl.setAttribute("role", "dialog");
      this.modalEl.setAttribute("aria-modal", "true");
      this.modalEl.setAttribute("aria-label", this.gapNoteKicker());
    }
    if (contentEl && typeof contentEl.addClass === "function") contentEl.addClass("bob-gap-note-card");
    const header = contentEl.createDiv({ cls: "bob-gap-note-header" });
    header.createDiv({ cls: "bob-gap-note-ring", text: "◦" });
    header.createDiv({ cls: "bob-gap-note-kicker", text: this.gapNoteKicker() });
    const ribbonText = this.gapNoteRibbon();
    if (ribbonText) {
      contentEl.createDiv({ cls: "bob-gap-note-ribbon", text: ribbonText });
    }
    const inputWrap = contentEl.createDiv({ cls: "bob-gap-note-input-wrap" });
    // bob-text: literal gap note phrase; recall only, never completes [[ and the writer keeps one line
    this.inputEl = inputWrap.createEl("input", {
      cls: "bob-gap-note-input",
      attr: { type: "text", placeholder: this.gapNotePrompt(), "aria-label": this.gapNotePrompt(), autocomplete: "off", spellcheck: "false" },
    });
    if (this.inputEl && typeof this.request.initialText === "string" && this.request.initialText && !this.inputEl.value) {
      try {
        this.inputEl.value = this.request.initialText;
      } catch (_error) {}
    }
    this.inputEl.addEventListener("input", () => this.gapNoteClearError());
    this.inputEl.addEventListener("keydown", (event) => this.handleCardKey(event));
    const bandHost = contentEl.createDiv({ cls: "bob-gap-note-recall" });
    this.attachRecallBand(bandHost);
    this.errorEl = contentEl.createDiv({ cls: "bob-gap-note-error", attr: { role: "status", "aria-live": "polite" } });
    const actions = contentEl.createDiv({ cls: "bob-gap-note-actions" });
    const noteButton = actions.createEl("button", { cls: "mod-cta bob-gap-note-note", text: "↵ note it" });
    noteButton.addEventListener("click", () => { void this.confirmNote(); });
    const skipButton = actions.createEl("button", { cls: "mod-ghost bob-gap-note-skip", text: "esc skip" });
    skipButton.addEventListener("click", () => this.skipNote());
    // The fill chip records live time: hide it on past days, where x=~HHMM
    // fills the wrong clock.
    const fill = gapNoteIsTodayDate(this.dateText) ? this.gapNoteFill() : null;
    if (fill) {
      const fillButton = actions.createEl("button", { cls: "mod-ghost bob-gap-note-fill", text: `record it ${fill} ⧉` });
      fillButton.setAttribute("title", "Copy the fill to record this time instead");
      fillButton.addEventListener("click", () => { void this.copyFill(); });
    }
    contentEl.createDiv({ cls: "bob-gap-note-footer", text: "↵ note it · esc skip" });
    contentEl.addEventListener("keydown", (event) => this.handleCardKey(event));
    const win = this.gapNoteWindow();
    if (win && typeof win.setTimeout === "function") {
      win.setTimeout(() => {
        try {
          if (this.inputEl && typeof this.inputEl.focus === "function") this.inputEl.focus();
        } catch (_error) {}
      }, 0);
    }
  }

  gapNoteWindow() {
    try {
      if (this.containerEl && this.containerEl.ownerDocument && this.containerEl.ownerDocument.defaultView) {
        return this.containerEl.ownerDocument.defaultView;
      }
    } catch (_error) {}
    return typeof window !== "undefined" ? window : null;
  }

  attachRecallBand(bandHost) {
    try {
      const api = gapNoteLogRecallApi(this.app);
      if (!api) return null;
      this.recallHandle = api.attach({
        inputEl: this.inputEl,
        kind: GAP_NOTE_RECALL_KIND,
        bandHost,
        density: "roomy",
        arrowKeys: true,
        ownKeys: false,
        app: this.app,
      });
      return this.recallHandle;
    } catch (_error) {
      this.recallHandle = null;
      return null;
    }
  }

  gapNoteRecallHandle() {
    return this.recallHandle && typeof this.recallHandle === "object" ? this.recallHandle : null;
  }

  offerBandKey(event) {
    const handle = this.gapNoteRecallHandle();
    if (!handle || typeof handle.handleKeydown !== "function") return false;
    try {
      return handle.handleKeydown(event) === true;
    } catch (_error) {
      return false;
    }
  }

  recallIsActive() {
    try {
      const handle = this.gapNoteRecallHandle();
      return Boolean(handle && typeof handle.isRecalling === "function" && handle.isRecalling());
    } catch (_error) {
      return false;
    }
  }

  backOutOrSkip(event) {
    try {
      const handle = this.gapNoteRecallHandle();
      if (handle && typeof handle.backOut === "function" && handle.backOut() === true) {
        if (event) {
          event.preventDefault();
          event.stopPropagation();
        }
        return true;
      }
    } catch (_error) {}
    this.skipNote();
    if (event) {
      try { event.preventDefault(); } catch (_ignored) {}
      try { event.stopPropagation(); } catch (_ignored) {}
    }
    return true;
  }

  handleCardKey(event) {
    if (!event || this.settled) return;
    if (event.isComposing || event.keyCode === 229) return;
    const key = String(event.key || "");
    const hasCtrl = event.ctrlKey === true;
    const hasMeta = event.metaKey === true;
    const hasAlt = event.altKey === true;
    const hasShift = event.shiftKey === true;
    if (hasCtrl && !hasMeta && !hasAlt && !hasShift && (event.code === "BracketLeft" || key === "[")) {
      event.preventDefault();
      event.stopPropagation();
      this.backOutOrSkip(null);
      return;
    }
    if (key === "Escape" && !hasCtrl && !hasMeta && !hasAlt) {
      event.preventDefault();
      event.stopPropagation();
      this.backOutOrSkip(null);
      return;
    }
    const inInput = Boolean(event.target === this.inputEl);
    if (inInput && key === "Enter" && !hasCtrl && !hasMeta && !hasAlt && !hasShift) {
      event.preventDefault();
      event.stopPropagation();
      void this.confirmNote();
      return;
    }
    if (inInput && !hasMeta && !hasAlt) {
      if ((hasCtrl && (key === "n" || key === "N" || key === "p" || key === "P")) || key === "ArrowDown" || key === "ArrowUp") {
        if (this.offerBandKey(event)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }
    }
  }

  gapNoteClearError() {
    try {
      if (this.errorEl && typeof this.errorEl.setText === "function") this.errorEl.setText("");
      else if (this.errorEl) this.errorEl.textContent = "";
    } catch (_error) {}
  }

  gapNoteShowError(message) {
    try {
      if (this.errorEl && typeof this.errorEl.setText === "function") this.errorEl.setText(message);
      else if (this.errorEl) this.errorEl.textContent = message;
    } catch (_error) {}
    try {
      if (this.inputEl && typeof this.inputEl.focus === "function") this.inputEl.focus();
    } catch (_ignored) {}
  }

  skipNote() {
    if (this.settled) return;
    this.settled = true;
    this.detachRecall();
    try { this.close(); } catch (_error) {}
    this.reportDone({ ok: true, skipped: true });
  }

  async copyFill() {
    if (this.settled) return;
    const fill = this.gapNoteFill();
    if (!fill) return;
    let copied = false;
    try {
      if (this.plugin && typeof this.plugin.gapNoteCardCopyFill === "function") {
        copied = await this.plugin.gapNoteCardCopyFill(fill);
      }
    } catch (_error) {
      copied = false;
    }
    if (copied !== true) {
      try {
        const chips = gapNoteCopyChipsApi(this.app);
        if (chips) copied = (await chips.copy(fill)) !== false;
      } catch (_error) {
        copied = false;
      }
    }
    if (copied === true) {
      try {
        new Notice(gapNoteCardCopy.fillCopied(fill));
      } catch (_error) {}
    } else {
      try {
        new Notice(`Copy this fill by hand: ${fill}`);
      } catch (_error) {}
    }
  }

  async confirmNote() {
    if (this.settled || this.saving) return;
    const text = this.inputEl ? String(this.inputEl.value == null ? "" : this.inputEl.value) : "";
    if (!text.trim()) {
      this.skipNote();
      return;
    }
    if (!this.plugin || typeof this.plugin.gapNoteCardSave !== "function") {
      this.gapNoteShowError(gapNoteRefusalMessage("unavailable", "Saving needs the Gap Notes writer — update Bob Ledger Tools."));
      return;
    }
    this.saving = true;
    let outcome = null;
    try {
      outcome = await this.plugin.gapNoteCardSave(this.request, text);
    } catch (error) {
      outcome = { ok: false, error: { message: String(error && error.message || error) } };
    }
    this.saving = false;
    if (this.settled) return;
    if (outcome && outcome.ok === true) {
      this.settled = true;
      this.detachRecall();
      try { this.close(); } catch (_error) {}
      try {
        new Notice(gapNoteCardCopy.saveNotice(outcome.receipt));
      } catch (_error) {}
      this.reportDone({ ok: true, receipt: outcome.receipt || null });
      return;
    }
    const error = (outcome && outcome.error) || {};
    this.gapNoteShowError(gapNoteRefusalMessage(error.code, error.message));
  }

  detachRecall() {
    try {
      if (this.recallHandle && typeof this.recallHandle.detach === "function") this.recallHandle.detach();
    } catch (_error) {}
    this.recallHandle = null;
  }

  reportDone(result) {
    try {
      if (this.onDone) this.onDone(result);
    } catch (_error) {}
  }

  onClose() {
    if (!this.settled) {
      this.settled = true;
      this.reportDone({ ok: true, skipped: true });
    }
    this.detachRecall();
    this.inputEl = null;
    this.errorEl = null;
  }
}
