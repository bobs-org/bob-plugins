// The Took answer card. It selects from Bob's offer and never computes a
// ledger window or writes a note; callers own the capture request.

function tookCardModalBase() {
  if (typeof Modal === "function") return Modal;
  return class TookCardModalFallback {
    constructor(app) { this.app = app || null; }
    open() {}
    close() {}
  };
}

class TookCardModal extends tookCardModalBase() {
  constructor(app, provisional, options = {}) {
    super(app);
    this.provisional = provisional;
    this.offer = null;
    this.slotIndex = 0;
    this.duration = 1;
    this.armedDigit = null;
    this.settled = false;
    this.rawMode = false;
    this.onDone = typeof options.onDone === "function" ? options.onDone : null;
    this.validateRaw = typeof options.validateRaw === "function" ? options.validateRaw : null;
    this.ribbonHost = null;
    this.keycaps = null;
    this.slotsEl = null;
    this.rawInput = null;
    this.messageEl = null;
    this.announcementEl = null;
    this.tokenEl = null;
  }

  onOpen() {
    const { contentEl } = this;
    if (contentEl && typeof contentEl.empty === "function") contentEl.empty();
    else if (contentEl) while (contentEl.firstChild) contentEl.removeChild(contentEl.firstChild);
    if (this.modalEl && typeof this.modalEl.addClass === "function") {
      this.modalEl.addClass("bob-took-modal");
      this.modalEl.setAttribute("role", "dialog");
      this.modalEl.setAttribute("aria-modal", "true");
      this.modalEl.setAttribute("aria-label", "How long did it take?");
    }
    if (contentEl && typeof contentEl.addClass === "function") contentEl.addClass("bob-took-card");
    const header = contentEl.createDiv({ cls: "bob-took-header" });
    header.createDiv({ cls: "bob-took-done", text: "✓ DONE" });
    header.createDiv({ cls: "bob-took-title", text: this.provisional.title });
    const type = this.currentName();
    const typeLabel = header.createDiv({ cls: "bob-took-type", text: type ? `● ${type}` : "" });
    const hue = this.currentHue();
    if (hue && typeLabel && typeLabel.classList) typeLabel.classList.add("bob-day-strip-hue-" + hue);
    contentEl.createDiv({ cls: "bob-took-prompt", text: "How long did it take?" });
    this.ribbonHost = contentEl.createDiv({ cls: "bob-took-ribbon" });
    this.renderRibbon();
    this.slotsEl = contentEl.createDiv({ cls: "bob-took-slots", attr: { role: "toolbar", "aria-label": "Time window" } });
    this.renderSlots();
    this.keycaps = contentEl.createDiv({ cls: "bob-took-keycaps", attr: { role: "radiogroup", "aria-label": "Duration in five-minute blocks" } });
    this.renderKeycaps();
    this.tokenEl = contentEl.createDiv({ cls: "bob-took-token", attr: { "aria-label": "Manual capture token" } });
    this.rawHost = contentEl.createDiv({ cls: "bob-took-raw-host" });
    this.messageEl = contentEl.createDiv({ cls: "bob-took-message", attr: { role: "status", "aria-live": "polite" } });
    this.announcementEl = contentEl.createDiv({ cls: "bob-took-sr-only", attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" } });
    contentEl.createDiv({ cls: "bob-took-footer", text: "~ / tab slot · h / l duration · 0 no session · = edit · esc keep open" });
    contentEl.addEventListener("keydown", (event) => this.handleKey(event));
    this.updateSelection("How long did it take? Waiting for Bob's time-window offer.");
  }

  currentName() {
    return this.offer && this.offer.name ? this.offer.name : this.provisional.name;
  }

  currentHue() {
    return tookCardThemeHue(this.offer && this.offer.hue ? this.offer.hue : this.provisional.hue);
  }

  currentSlot() {
    return this.offer && this.offer.slots ? this.offer.slots[this.slotIndex] || null : null;
  }

  currentOption() {
    return tookCardOption(this.offer, this.slotIndex, this.duration);
  }

  applyDefault() {
    if (!this.offer || !this.offer.default) return;
    this.slotIndex = this.offer.default.slot;
    this.duration = this.offer.default.n;
  }

  acceptOffer(raw) {
    if (this.settled) return false;
    const offer = tookCardNormalizeOffer(raw);
    if (!offer) {
      this.showError("Bob did not return an eligible time-window offer.");
      return false;
    }
    this.offer = offer;
    this.applyDefault();
    this.renderSlots();
    this.renderKeycaps();
    this.renderRibbon();
    this.updateSelection("Bob's time-window offer is ready.");
    return true;
  }

  renderSlots() {
    if (!this.slotsEl) return;
    if (typeof this.slotsEl.empty === "function") this.slotsEl.empty();
    else this.slotsEl.textContent = "";
    const slots = this.offer && Array.isArray(this.offer.slots) ? this.offer.slots : [];
    const labels = slots.length ? slots : [{ label: "ending now" }];
    labels.forEach((slot, index) => {
      const button = this.slotsEl.createEl("button", {
        cls: "bob-took-slot" + (index === this.slotIndex ? " is-selected" : ""),
        text: tookCardSlotDescription(slot),
        attr: { type: "button", "aria-pressed": index === this.slotIndex ? "true" : "false", "data-slot-index": index },
      });
      button.addEventListener("click", () => {
        this.slotIndex = index;
        this.armedDigit = null;
        this.renderSlots();
        this.updateSelection("Time window changed.");
      });
    });
  }

  renderKeycaps() {
    if (!this.keycaps) return;
    if (typeof this.keycaps.empty === "function") this.keycaps.empty();
    else this.keycaps.textContent = "";
    for (let n = 1; n <= 9; n += 1) {
      const option = tookCardOption(this.offer, this.slotIndex, n);
      const button = this.keycaps.createEl("button", {
        cls: "bob-took-keycap" + (n === this.duration ? " is-selected" : ""),
        text: `${tookCardNumberKeycap(n)}  ${option ? option.minutes : n * 5}m`,
        attr: {
          type: "button",
          role: "radio",
          "aria-checked": n === this.duration ? "true" : "false",
          tabindex: n === this.duration ? "0" : "-1",
          "data-duration": String(n),
        },
      });
      button.addEventListener("click", () => {
        this.duration = n;
        this.armedDigit = null;
        this.renderKeycaps();
        this.updateSelection("Duration highlighted.");
      });
    }
  }

  focusSelectedKeycap() {
    try {
      const button = this.keycaps && this.keycaps.children
        ? Array.from(this.keycaps.children).find((child) => child.getAttribute("aria-checked") === "true")
        : null;
      if (button && typeof button.focus === "function") button.focus();
    } catch (_error) {}
  }

  renderRibbon() {
    if (!this.ribbonHost) return;
    if (typeof this.ribbonHost.empty === "function") this.ribbonHost.empty();
    else this.ribbonHost.textContent = "";
    const ribbon = this.provisional.ribbon;
    if (!ribbon || ribbon.present === false || typeof dayRibbonRenderNode !== "function") {
      this.ribbonHost.createDiv({ cls: "bob-took-ribbon-empty", text: "Today's time ribbon is unavailable." });
      return;
    }
    const option = this.currentOption();
    const ghostWindow = option && option.window;
    const ghost = ghostWindow && ghostWindow.end > ghostWindow.start ? {
      kind: "session",
      start: ghostWindow.start,
      end: ghostWindow.end,
      minutes: option.minutes,
      name: this.currentName() || "Took",
      type: this.currentName(),
      hue: this.currentHue(),
      clock: this.offer && this.offer.clock === "off" ? "off" : "worked",
      running: false,
      tooltip: `Proposed ${ghostWindow.start}–${ghostWindow.end}`,
      tookGhost: true,
    } : null;
    const view = {
      ...ribbon,
      segments: ghost ? [...(ribbon.segments || []), ghost] : (ribbon.segments || []).slice(),
      summary: ribbon.summary || "Today's time ribbon and proposed Took window",
    };
    let node = null;
    try {
      const doc = this.ribbonHost.ownerDocument || (this.containerEl && this.containerEl.ownerDocument) || document;
      node = dayRibbonRenderNode(doc, view, "themes", {}, {}, ribbon.liveMinute, { interactive: false });
    } catch (_error) {}
    if (!node) {
      this.ribbonHost.createDiv({ cls: "bob-took-ribbon-empty", text: "Today's time ribbon is unavailable." });
      return;
    }
    this.ribbonHost.appendChild(node);
    if (ghost) this.paintGhost(node, view.segments.length - 1, this.offer && this.offer.clock === "off");
  }

  paintGhost(node, index, offClock) {
    try {
      const track = node && node.children && node.children[1];
      const part = track && Array.from(track.children || []).find((child) =>
        child && child.getAttribute && child.getAttribute("data-ribbon-index") === String(index),
      );
      if (!part) return;
      if (part.classList && typeof part.classList.add === "function") {
        part.classList.add("bob-took-ribbon-ghost");
        if (offClock) part.classList.add("bob-took-ribbon-ghost-off-clock");
      }
      part.setAttribute("aria-hidden", "true");
    } catch (_error) {}
  }

  updateSelection(prefix) {
    if (this.settled) return;
    this.renderKeycaps();
    this.renderRibbon();
    const slot = this.currentSlot();
    const option = this.currentOption();
    const parts = [];
    if (prefix && (!option || prefix !== option.message)) parts.push(prefix);
    parts.push(tookCardSlotDescription(slot));
    if (option) {
      parts.push(`${option.minutes} minutes`);
      if (option.window) parts.push(`${option.window.start}–${option.window.end}`);
      if (option.message) parts.push(option.message);
      else if (slot && slot.gap && slot.gap.note) parts.push(`gap has a note: ◦ ${slot.gap.note}`);
      else if (option.verdict === "refuse") parts.push("No free window for this duration.");
    } else if (!this.offer) {
      parts.push("Waiting for Bob's time-window offer; digit keys still submit to Bob for validation.");
    }
    if (this.armedDigit !== null) parts.push(`Press ${this.armedDigit} again to confirm this window.`);
    const message = parts.join(" · ");
    if (this.messageEl) this.messageEl.setText ? this.messageEl.setText(message) : (this.messageEl.textContent = message);
    if (this.announcementEl) this.announcementEl.setText ? this.announcementEl.setText(message) : (this.announcementEl.textContent = message);
    if (this.tokenEl) {
      const token = option && option.manual ? option.manual : this.offer ? "x=…" : "Waiting for Bob's token";
      this.tokenEl.setText ? this.tokenEl.setText(token) : (this.tokenEl.textContent = token);
    }
  }

  showError(message) {
    const text = String(message || "Bob could not record that duration.");
    if (this.messageEl) this.messageEl.setText ? this.messageEl.setText(text) : (this.messageEl.textContent = text);
    if (this.announcementEl) this.announcementEl.setText ? this.announcementEl.setText(text) : (this.announcementEl.textContent = text);
  }

  setRawMode() {
    if (!this.rawHost || this.rawMode) return;
    this.rawMode = true;
    const option = this.currentOption();
    const current = option && option.answer ? option.answer : this.offer && this.offer.default ? this.offer.default.answer : "";
    const wrap = this.rawHost.createDiv({ cls: "bob-took-raw" });
    wrap.createSpan({ cls: "bob-took-raw-label", text: "x=" });
    // bob-text: literal Took duration token
    this.rawInput = wrap.createEl("input", {
      cls: "bob-took-raw-input",
      attr: { type: "text", "aria-label": "Raw Took answer token", autocomplete: "off", spellcheck: "false" },
    });
    this.rawInput.value = current;
    this.rawInput.addEventListener("keydown", (event) => this.handleKey(event));
    this.rawInput.focus();
    this.updateSelection("Edit the raw answer token, then press Enter.");
  }

  async submitRaw() {
    if (this.settled || !this.rawInput) return;
    const answer = String(this.rawInput.value == null ? "" : this.rawInput.value).trim();
    if (!answer) {
      this.showError("Enter a duration token, for example 1 or 3!.");
      return;
    }
    if (this.validateRaw) {
      let outcome;
      try {
        outcome = await this.validateRaw(answer, Object.freeze({ showError: (message) => this.showError(message) }));
      } catch (error) {
        outcome = { ok: false, message: String(error && error.message || error) };
      }
      if (outcome === false || (outcome && outcome.ok === false)) {
        this.showError(outcome && outcome.message ? outcome.message : "Bob could not record that answer.");
        return;
      }
    }
    this.finish({ answer });
  }

  handleDigit(n) {
    if (!this.offer) {
      this.finish({ answer: String(n) });
      return;
    }
    const option = tookCardOption(this.offer, this.slotIndex, n);
    if (!option || option.verdict === "refuse" || !option.answer) {
      this.duration = n;
      this.armedDigit = null;
      this.updateSelection("No free window for that duration.");
      return;
    }
    const slot = this.currentSlot();
    this.duration = n;
    if (tookCardOptionIsDirty(option, slot)) {
      if (this.armedDigit === n) {
        this.finish({ answer: option.answer });
        return;
      }
      this.armedDigit = n;
      this.updateSelection(option.message || "This window needs a second keypress to confirm.");
      return;
    }
    this.armedDigit = null;
    this.finish({ answer: option.answer });
  }

  commitHighlighted() {
    if (!this.offer) {
      this.finish({ answer: "1" });
      return;
    }
    const option = this.currentOption();
    if (!option || option.verdict === "refuse" || !option.answer) {
      this.updateSelection(option && option.message ? option.message : "No free window for this duration.");
      return;
    }
    this.finish({ answer: option.answer });
  }

  cycleSlot(amount) {
    const slots = this.offer && this.offer.slots ? this.offer.slots : [];
    if (!slots.length) return;
    this.slotIndex = (this.slotIndex + amount + slots.length) % slots.length;
    if (!tookCardOption(this.offer, this.slotIndex, this.duration)) {
      const first = slots[this.slotIndex].options[0];
      if (first) this.duration = first.n;
    }
    this.armedDigit = null;
    this.renderSlots();
    this.updateSelection("Time window changed.");
    this.focusSelectedKeycap();
  }

  moveDuration(amount) {
    this.duration = Math.max(1, Math.min(9, this.duration + amount));
    this.armedDigit = null;
    this.updateSelection("Duration highlighted.");
    this.focusSelectedKeycap();
  }

  cancel(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.finish({ cancel: true });
  }

  handleKey(event) {
    if (!event || this.settled || event.isComposing || event.keyCode === 229) return;
    const key = String(event.key || "");
    const ctrl = event.ctrlKey === true;
    const meta = event.metaKey === true;
    const alt = event.altKey === true;
    const shift = event.shiftKey === true;
    const inRaw = Boolean(this.rawMode && event.target === this.rawInput);
    if (ctrl && !meta && !alt && !shift && (key === "[" || event.code === "BracketLeft")) {
      this.cancel(event);
      return;
    }
    if (key === "Escape" && !ctrl && !meta && !alt) {
      this.cancel(event);
      return;
    }
    if (inRaw) {
      if (key === "Enter" && !ctrl && !meta && !alt && !shift) {
        event.preventDefault();
        event.stopPropagation();
        void this.submitRaw();
      }
      return;
    }
    if (key === "q" && !ctrl && !meta && !alt) {
      this.cancel(event);
      return;
    }
    if (/^[1-9]$/.test(key) && !ctrl && !meta && !alt) {
      event.preventDefault();
      event.stopPropagation();
      this.handleDigit(Number(key));
      return;
    }
    if (key === "0" && !ctrl && !meta && !alt) {
      event.preventDefault();
      event.stopPropagation();
      this.finish({ answer: "0" });
      return;
    }
    if (key === "Enter" && !ctrl && !meta && !alt) {
      event.preventDefault();
      event.stopPropagation();
      this.commitHighlighted();
      return;
    }
    if (key === "=" && !ctrl && !meta && !alt) {
      event.preventDefault();
      event.stopPropagation();
      this.setRawMode();
      return;
    }
    if (key === "Tab" || key === "~" || key === "ArrowUp" || key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      this.cycleSlot(key === "ArrowUp" || (key === "Tab" && shift) ? -1 : 1);
      return;
    }
    if (key === "h" || key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      this.moveDuration(-1);
      return;
    }
    if (key === "l" || key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      this.moveDuration(1);
    }
  }

  finish(result) {
    if (this.settled) return;
    this.settled = true;
    try { this.close(); } catch (_error) {}
    try { if (this.onDone) this.onDone(result); } catch (_error) {}
  }

  onClose() {
    if (!this.settled) {
      this.settled = true;
      try { if (this.onDone) this.onDone({ cancel: true }); } catch (_error) {}
    }
    this.rawInput = null;
  }
}

function tookCardNumberKeycap(n) {
  return ["", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨"][n] || String(n);
}

