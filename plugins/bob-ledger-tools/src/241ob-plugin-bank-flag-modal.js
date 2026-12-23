// Keyboard-first Bank Flag Card modal (`bob-key-card` shell).
// Supports removable marked rows, overlap warnings (`warn_allow_second`),
// `+ New task` / `↳ Add to existing · N` (`Ctrl+Tab`), destination home
// pills (`fixed_cash` default + `kelly`/recent + `Other…` area/project
// picker), `nav.api.proseField` note completion, `bobCardWireCloseKeys`
// (`Esc` / `Ctrl+[` / `q`), and `Enter` (stay) / `Shift+Enter` (jump).
// While a write runs the card is `busy`: it takes no keys, clicks, or edits
// and cannot be dismissed.

function bankFlagModalBase() {
  if (typeof Modal === "function") return Modal;
  return class BankFlagModalFallback {
    constructor(app) {
      this.app = app || null;
      this.contentEl = null;
      this.modalEl = null;
    }
    open() { this.onOpen?.(); }
    close() { this.onClose?.(); }
  };
}

function bankFlagEl(doc, tag, className, text = null, attrs = {}) {
  if (!doc || typeof doc.createElement !== "function") return null;
  const node = doc.createElement(tag);
  if (!node) return null;
  if (className) node.className = className;
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "disabled") node.disabled = value === true;
    else if (typeof node.setAttribute === "function") node.setAttribute(key, String(value));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function bankFlagAppend(parent, tag, className, text = null, attrs = {}) {
  const doc = parent && parent.ownerDocument;
  const node = bankFlagEl(doc, tag, className, text, attrs);
  if (node && parent && typeof parent.appendChild === "function") parent.appendChild(node);
  return node;
}

function bankFlagProseFieldApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const nav = plugins ? plugins["bob-navigation-hotkeys"] : null;
    const prose = nav && nav.api && nav.api.proseField;
    if (!prose || Number(prose.version) < 1 || typeof prose.attach !== "function") return null;
    return prose;
  } catch (_) {
    return null;
  }
}

class BankFlagCardModal extends bankFlagModalBase() {
  constructor(app, options = {}) {
    super(app);
    this.plugin = options.plugin || null;
    this.rows = Array.isArray(options.rows) ? options.rows.slice() : [];
    this.fromBasket = options.fromBasket === true;
    this.defaultHome = bankFlagRouteFromPath(options.defaultHome || "cash") || "cash";
    this.selectedHome = this.defaultHome;
    this.hasKelly = options.hasKelly === true;
    this.recentHomes = Array.isArray(options.recentHomes) ? options.recentHomes.slice() : [];
    this.existingTasks = Array.isArray(options.existingTasks) ? options.existingTasks.slice() : [];
    this.areas = Array.isArray(options.areas) ? options.areas : [];
    this.projects = Array.isArray(options.projects) ? options.projects : [];
    this.fallbackHomes = Array.isArray(options.fallbackHomes) ? options.fallbackHomes : [];
    this.originLocation = options.originLocation || null;
    this.onSubmit = typeof options.onSubmit === "function" ? options.onSubmit : null;
    this.onCancel = typeof options.onCancel === "function" ? options.onCancel : null;
    this.onOpenTask = typeof options.onOpenTask === "function" ? options.onOpenTask : null;

    const draft = options.draft && typeof options.draft === "object" ? options.draft : null;
    // Always default to `+ New task` mode and `cash` home on open.
    this.mode = "new";
    this.titleEdited = Boolean(draft && draft.titleEdited === true);
    this.titleValue = this.titleEdited && typeof draft.title === "string"
      ? draft.title
      : bankFlagSmartTitle(this.rows);
    this.noteValue = draft && typeof draft.note === "string" ? draft.note : "";
    const firstEligible = this.existingTasks.find((task) => !task.alreadyLinkedToSelected) || this.existingTasks[0] || null;
    this.selectedExistingTarget = firstEligible ? firstEligible.targetSpec : "";

    this.homePickerOpen = false;
    this.homePickerQuery = "";
    this.homePickerSelected = 0;
    this.busy = false;
    this.closed = false;
    this.committed = false;
    this.errorMessage = "";

    this.titleInputEl = null;
    this.noteInputEl = null;
    this.noteBandEl = null;
    this.homePickerInputEl = null;
    this.submitBtnEl = null;
    this.submitJumpBtnEl = null;
    this.proseBinding = null;
    this.appendTabEl = null;
    this.existingHostEl = null;
    this.painted = false;
    this.lateExistingTasks = null;
    this.keyScopeRef = null;
    this.keyDownListener = (event) => this.handleKeyDown(event);
  }

  canSubmit() {
    if (this.busy || this.closed || this.rows.length === 0) return false;
    if (this.mode === "append") {
      if (!this.selectedExistingTarget) return false;
      const selected = this.existingTasks.find((task) => task.targetSpec === this.selectedExistingTarget);
      if (selected && selected.alreadyLinkedToSelected) return false;
      return true;
    }
    return Boolean(String(this.titleValue || "").trim()) && Boolean(this.selectedHome);
  }

  destinationFilePath() {
    if (this.mode === "append" && this.selectedExistingTarget) {
      const selected = this.existingTasks.find((task) => task.targetSpec === this.selectedExistingTarget);
      if (selected && selected.path) return selected.path;
    }
    const route = bankFlagRouteFromPath(this.selectedHome || this.defaultHome);
    return route ? `${route}.md` : "cash.md";
  }

  persistDraft() {
    if (this.committed || !this.plugin) return;
    if (typeof this.plugin.bankFlagSaveDraft === "function") {
      this.plugin.bankFlagSaveDraft({
        title: this.titleValue,
        titleEdited: this.titleEdited,
        note: this.noteValue,
      });
    }
    if (this.onCancel) {
      try {
        this.onCancel({
          title: this.titleValue,
          titleEdited: this.titleEdited,
          note: this.noteValue,
        });
      } catch (_) {}
    }
  }

  onOpen() {
    try {
      this.modalEl?.addClass?.("bob-bank-flag-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", "Flag bank rows");
      this.contentEl?.addClass?.("bob-bank-flag-card");
      this.contentEl?.addClass?.("bob-key-card");
      if (this.scope && typeof this.scope.register === "function") {
        try {
          // First, because the close-key handler answers `true` for keys it
          // leaves alone, and a defined answer stops later handlers.
          this.keyScopeRef = this.scope.register(null, null, (event) =>
            (this.handleKeyDown(event) ? false : undefined));
        } catch (_) {
          this.keyScopeRef = null;
        }
        if (typeof bobCardWireCloseKeys === "function") {
          bobCardWireCloseKeys(this, {
            backOut: (event) => this.handleBackOut(event),
          });
        }
      }
      if (!this.keyScopeRef) {
        this.contentEl?.addEventListener?.("keydown", this.keyDownListener, true);
      }
    } catch (_) {}
    this.paint();
    this.focusPrimaryControl(true);
  }

  onClose() {
    if (!this.closed) {
      this.closed = true;
      if (!this.committed) this.persistDraft();
    }
    this.detachProseField();
    try {
      if (this.keyScopeRef && this.scope && typeof this.scope.unregister === "function") {
        this.scope.unregister(this.keyScopeRef);
      }
    } catch (_) {}
    this.keyScopeRef = null;
    try {
      if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this);
    } catch (_) {}
    try {
      this.contentEl?.removeEventListener?.("keydown", this.keyDownListener, true);
    } catch (_) {}
    try {
      this.plugin?.bankFlagModalClosed?.(this);
    } catch (_) {}
  }

  // Obsidian's × and backdrop call this too, so a write in flight holds it.
  close() {
    if (this.busy) return;
    super.close();
  }

  // For plugin unload, which cannot wait for a write.
  forceClose() {
    this.busy = false;
    this.close();
  }

  // Obsidian binds Escape to this method before `onOpen` runs.
  onEscapeKey(event) {
    bobCardConsume(event);
    this.handleBackOut(event);
    return false;
  }

  // Click handlers go through here so none can act while a write runs.
  bindClick(node, action) {
    node?.addEventListener?.("click", () => {
      if (!this.busy && !this.closed) action();
    });
  }

  focusPrimaryControl(selectText = false) {
    try {
      if (this.homePickerOpen && this.homePickerInputEl && typeof this.homePickerInputEl.focus === "function") {
        this.homePickerInputEl.focus();
        return;
      }
      if (this.mode === "new" && this.titleInputEl && typeof this.titleInputEl.focus === "function") {
        this.titleInputEl.focus();
        if (selectText && typeof this.titleInputEl.select === "function") {
          this.titleInputEl.select();
        }
        return;
      }
      if (this.noteInputEl && typeof this.noteInputEl.focus === "function") {
        this.noteInputEl.focus();
      }
    } catch (_) {}
  }

  // One layer at a time: the note's `[[` popup, the home picker, the card.
  handleBackOut(event) {
    if (this.busy) return true;
    if (this.proseBinding?.handle) {
      try {
        if (this.proseBinding.handle.backOut?.(event) === true) return true;
      } catch (_) {}
    }
    if (this.homePickerOpen) {
      this.homePickerOpen = false;
      this.errorMessage = "";
      this.paint();
      this.focusPrimaryControl(false);
      return true;
    }
    this.persistDraft();
    this.close();
    return true;
  }

  setExistingTasks(tasks) {
    if (this.closed || !Array.isArray(tasks)) return;
    if (this.busy) {
      this.lateExistingTasks = tasks;
      return;
    }
    this.existingTasks = tasks.slice();
    const stillExists = this.existingTasks.some((task) => task.targetSpec === this.selectedExistingTarget);
    if (!stillExists) {
      const firstEligible = this.existingTasks.find((task) => !task.alreadyLinkedToSelected) || this.existingTasks[0] || null;
      this.selectedExistingTarget = firstEligible ? firstEligible.targetSpec : "";
    }
    this.refreshExistingTasks();
  }

  // Update the count and list in place. The fields stay, so typing, the caret,
  // and an open `[[` popup survive a late list reply or a selection move.
  refreshExistingTasks() {
    if (this.homePickerOpen) return;
    if (this.appendTabEl) this.appendTabEl.textContent = this.appendTabLabel();
    if (this.mode !== "append" || !this.existingHostEl) return;
    const focus = bankFlagCaptureFocus(this.contentEl);
    this.paintExistingItems();
    this.syncSubmitDisabled();
    if (focus.attr === "data-flag-existing-target" && !bankFlagRestoreFocus(this.contentEl, focus)) {
      this.focusPrimaryControl(false);
    }
  }

  appendTabLabel() {
    return `↳ Add to existing · ${this.existingTasks.length}`;
  }

  removeRow(rowKey) {
    if (this.busy) return false;
    const index = this.rows.findIndex((row) => bankFlagRowKey(row) === rowKey);
    if (index < 0) return false;
    this.rows.splice(index, 1);
    if (this.fromBasket && this.plugin && this.plugin.bankFlagBasket) {
      this.plugin.bankFlagBasket.removeByKey(rowKey);
      if (typeof this.plugin.bankFlagNotifySurfaces === "function") {
        this.plugin.bankFlagNotifySurfaces();
      } else {
        this.plugin.refreshBankMarks?.();
        this.plugin.refreshBankStagingBars?.();
        try { this.plugin.updateFreshnessStatusBar?.(); } catch (_) {}
      }
    }
    if (!this.titleEdited) {
      this.titleValue = bankFlagSmartTitle(this.rows);
    }
    this.errorMessage = "";
    this.paint();
    return true;
  }

  selectHome(route) {
    const clean = bankFlagRouteFromPath(route);
    if (!clean || this.busy) return;
    this.selectedHome = clean;
    this.errorMessage = "";
    this.paint();
  }

  toggleMode(nextMode = null) {
    if (this.busy) return;
    const target = nextMode || (this.mode === "new" ? "append" : "new");
    if (target === "append" && this.existingTasks.length === 0) {
      this.mode = "append";
    } else {
      this.mode = target === "append" ? "append" : "new";
    }
    this.homePickerOpen = false;
    this.errorMessage = "";
    this.paint();
    this.focusPrimaryControl(this.mode === "new");
  }

  syncSubmitDisabled() {
    const ok = this.canSubmit();
    if (this.submitBtnEl) this.submitBtnEl.disabled = !ok;
    if (this.submitJumpBtnEl) this.submitJumpBtnEl.disabled = !ok;
  }

  detachProseField() {
    const binding = this.proseBinding;
    this.proseBinding = null;
    try { binding?.handle?.detach?.(); } catch (_) {}
  }

  syncProseField() {
    if (this.closed || this.homePickerOpen || !this.noteInputEl || !this.noteBandEl) {
      this.detachProseField();
      return;
    }
    const api = bankFlagProseFieldApi(this.app);
    if (!api) return;
    if (this.proseBinding && this.proseBinding.handle) {
      if (this.proseBinding.inputEl !== this.noteInputEl || this.proseBinding.bandHost !== this.noteBandEl) {
        try {
          this.proseBinding.handle.rebind?.({ inputEl: this.noteInputEl, bandHost: this.noteBandEl });
        } catch (_) {}
        this.proseBinding.inputEl = this.noteInputEl;
        this.proseBinding.bandHost = this.noteBandEl;
      }
      return;
    }
    let handle = null;
    try {
      handle = api.attach({
        inputEl: this.noteInputEl,
        bandHost: this.noteBandEl,
        sourcePath: () => this.destinationFilePath(),
        links: true,
        tasks: true,
        mode: "inline",
        density: "roomy",
        ownKeys: false,
        arrowKeys: true,
      });
    } catch (_) {
      handle = null;
    }
    if (handle && typeof handle.handleKeydown === "function") {
      this.proseBinding = {
        handle,
        inputEl: this.noteInputEl,
        bandHost: this.noteBandEl,
      };
    }
  }

  handleProseKeyDown(event) {
    const binding = this.proseBinding;
    if (!binding || !binding.handle || !event || event.target !== binding.inputEl) return false;
    let wasOpen = false;
    try { wasOpen = binding.handle.isLinkOpen?.() === true; } catch (_) {}
    let consumed = false;
    try { consumed = binding.handle.handleKeydown(event) === true; } catch (_) {}
    if (!consumed && wasOpen && event.key === "Enter") consumed = true;
    if (!consumed) return false;
    bobCardConsume(event);
    this.noteValue = String(binding.inputEl.value ?? "");
    return true;
  }

  pickerCandidates() {
    return bankFlagDestinationCandidates({
      areas: this.areas,
      projects: this.projects,
      fallback: this.fallbackHomes,
      query: this.homePickerQuery,
    });
  }

  handleHomePickerKey(event) {
    const closeKind = typeof bobCardCloseKey === "function" ? bobCardCloseKey(event) : null;
    if (closeKind === "escape" || closeKind === "ctrl-bracket") {
      bobCardConsume(event);
      this.handleBackOut(event);
      return true;
    }
    if (closeKind === "q" && event.target !== this.homePickerInputEl) {
      bobCardConsume(event);
      this.handleBackOut(event);
      return true;
    }
    const items = this.pickerCandidates();
    if (event.key === "ArrowDown" || (event.ctrlKey && (event.key === "n" || event.key === "N"))) {
      bobCardConsume(event);
      if (items.length > 0) {
        this.homePickerSelected = (this.homePickerSelected + 1) % items.length;
        this.paintHomePickerList();
      }
      return true;
    }
    if (event.key === "ArrowUp" || (event.ctrlKey && (event.key === "p" || event.key === "P"))) {
      bobCardConsume(event);
      if (items.length > 0) {
        this.homePickerSelected = (this.homePickerSelected - 1 + items.length) % items.length;
        this.paintHomePickerList();
      }
      return true;
    }
    if (event.key === "Enter") {
      if (event.target?.getAttribute?.("data-flag-picker-route")) return false;
      bobCardConsume(event);
      const picked = items[this.homePickerSelected] || null;
      if (picked) {
        this.selectedHome = picked.route;
        this.homePickerOpen = false;
        this.paint();
        this.focusPrimaryControl(false);
      }
      return true;
    }
    return false;
  }

  // True when the card used the key. Anything else keeps its native meaning:
  // typing, Tab, and Enter on a focused button.
  handleKeyDown(event) {
    if (!event || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return false;
    if (this.busy) {
      bobCardConsume(event);
      return true;
    }
    if (this.homePickerOpen) return this.handleHomePickerKey(event);
    if (this.handleProseKeyDown(event)) return true;

    if (event.ctrlKey && !event.altKey && !event.metaKey && event.key === "Tab") {
      bobCardConsume(event);
      this.toggleMode();
      return true;
    }

    const closeKind = typeof bobCardCloseKey === "function" ? bobCardCloseKey(event) : null;
    if (closeKind === "q" && bobCardTypesText(event, this.modalEl || this.contentEl || null)) return false;
    if (closeKind) {
      bobCardConsume(event);
      this.handleBackOut(event);
      return true;
    }

    const target = event.target && typeof event.target.getAttribute === "function" ? event.target : null;
    if (this.mode === "append" && (event.key === "ArrowDown" || event.key === "ArrowUp" ||
        (event.ctrlKey && ["n", "N", "p", "P"].includes(event.key)))) {
      if (this.existingTasks.length === 0) return false;
      bobCardConsume(event);
      const dir = (event.key === "ArrowUp" || (event.ctrlKey && (event.key === "p" || event.key === "P"))) ? -1 : 1;
      const idx = this.existingTasks.findIndex((t) => t.targetSpec === this.selectedExistingTarget);
      const nextIdx = idx < 0 ? 0 : (idx + dir + this.existingTasks.length) % this.existingTasks.length;
      this.selectedExistingTarget = this.existingTasks[nextIdx].targetSpec;
      const onItem = target?.getAttribute("data-flag-existing-target") != null;
      this.refreshExistingTasks();
      // Focus follows the selection only when it was already in the list.
      if (onItem) this.focusControl("data-flag-existing-target", this.selectedExistingTarget);
      return true;
    }

    if (target) {
      const homeRoute = target.getAttribute("data-flag-home");
      if (homeRoute && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        bobCardConsume(event);
        const pills = bankFlagDestinationPills({
          defaultHome: this.defaultHome,
          hasKelly: this.hasKelly,
          recentHomes: this.recentHomes,
          selectedHome: this.selectedHome,
        });
        const idx = pills.findIndex((p) => p.route === homeRoute);
        if (idx >= 0 && pills.length > 0) {
          const delta = event.key === "ArrowLeft" ? -1 : 1;
          const next = pills[(idx + delta + pills.length) % pills.length];
          this.selectHome(next.route);
          this.focusControl("data-flag-home", next.route);
        }
        return true;
      }
      if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (target.getAttribute("data-flag-home-other") === "true") {
          bobCardConsume(event);
          this.openHomePicker();
          return true;
        }
        if (homeRoute && homeRoute !== this.selectedHome) {
          bobCardConsume(event);
          this.selectHome(homeRoute);
          return true;
        }
        const existing = target.getAttribute("data-flag-existing-target");
        if (existing && existing !== this.selectedExistingTarget) {
          bobCardConsume(event);
          this.selectExistingTask(existing);
          return true;
        }
        if (target.getAttribute("data-flag-action-button") === "true") return false;
      }
    }

    if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      bobCardConsume(event);
      // A held Enter that just picked a home must not also flag.
      if (event.repeat !== true) void this.submit(event.shiftKey === true, ["Enter"]);
      return true;
    }
    return false;
  }

  focusControl(attr, value) {
    if (!bankFlagRestoreFocus(this.contentEl, { where: "inside", attr, value })) {
      this.focusPrimaryControl(false);
    }
  }

  openHomePicker() {
    this.homePickerOpen = true;
    this.homePickerQuery = "";
    this.homePickerSelected = 0;
    this.paint();
    this.focusPrimaryControl(false);
  }

  selectExistingTask(targetSpec) {
    this.selectedExistingTarget = targetSpec;
    this.refreshExistingTasks();
  }

  // Lock the card for one write and say so on the chosen button. Inputs turn
  // read-only rather than disabled so they keep focus and the caret.
  beginWrite(jumpToTask) {
    const focus = bankFlagCaptureFocus(this.contentEl);
    this.busy = true;
    this.errorMessage = "";
    this.detachProseField();
    const chosen = jumpToTask ? this.submitJumpBtnEl : this.submitBtnEl;
    if (chosen) chosen.textContent = this.mode === "append" ? "Appending…" : "Flagging…";
    this.contentEl?.setAttribute?.("aria-busy", "true");
    for (const node of Array.from(this.contentEl?.querySelectorAll?.("button, input") || [])) {
      if (String(node.tagName).toUpperCase() === "INPUT") node.readOnly = true;
      else node.disabled = true;
    }
    return focus;
  }

  failWrite(message, focus) {
    return this.endWrite(message || "Could not flag bank rows.", focus);
  }

  // Hand the card back after a write that did not land. An empty message is a
  // no to the TODO question, which needs no error.
  endWrite(message, focus) {
    if (this.closed) return false;
    this.busy = false;
    this.errorMessage = message;
    this.contentEl?.setAttribute?.("aria-busy", "false");
    const late = this.lateExistingTasks;
    this.lateExistingTasks = null;
    if (late) this.setExistingTasks(late);
    this.paint(focus);
    return false;
  }

  // `openingKeys` are the keys that started this write, if any did.
  async submit(jumpToTask = false, openingKeys = []) {
    if (!this.canSubmit()) return false;
    if (this.mode === "new") {
      const checkTitle = bankFlagValidateSingleLineProse(this.titleValue, {
        allowEmpty: false,
        forbidTaskTag: true,
        emptyMessage: "Enter a task title.",
      });
      if (!checkTitle.ok) {
        this.errorMessage = checkTitle.message;
        this.paint();
        return false;
      }
    }
    const checkNote = bankFlagValidateSingleLineProse(this.noteValue, {
      allowEmpty: true,
      forbidTaskTag: false,
    });
    if (!checkNote.ok) {
      this.errorMessage = checkNote.message;
      this.paint();
      return false;
    }
    const focus = this.beginWrite(jumpToTask === true);
    const held = bankFlagTrackHeldKeys(this.contentEl, openingKeys);
    let result = null;
    try {
      result = this.onSubmit
        ? await this.onSubmit({
            mode: this.mode,
            rows: this.rows.slice(),
            fromBasket: this.fromBasket,
            title: this.mode === "new" && this.titleEdited ? this.titleValue.trim() : null,
            titleEdited: this.titleEdited,
            note: checkNote.value,
            route: this.mode === "new" ? this.selectedHome : null,
            append: this.mode === "append" ? this.selectedExistingTarget : null,
            jumpToTask: jumpToTask === true,
            originLocation: this.originLocation,
            heldKeys: held.now,
          })
        : { ok: true };
    } catch (error) {
      return this.failWrite(error && error.message, focus);
    } finally {
      held.stop();
    }
    if (result && result.kept) return this.endWrite("", focus);
    if (!result || result.ok !== true) return this.failWrite(result && result.message, focus);
    this.committed = true;
    this.busy = false;
    if (!this.closed) this.close();
    return true;
  }

  paintHomePicker(root, doc) {
    bankFlagAppend(root, "h2", "bob-bank-flag-title bob-key-card-title", "Choose destination home");
    // bob-text: literal destination home picker filter
    this.homePickerInputEl = bankFlagAppend(root, "input", "bob-bank-flag-picker-input", null, {
      type: "text",
      placeholder: "Filter areas and open projects…",
      "aria-label": "Filter destination homes",
      "data-flag-picker-input": "true",
      autocomplete: "off",
      spellcheck: "false",
    });
    if (this.homePickerInputEl) {
      this.homePickerInputEl.value = this.homePickerQuery;
      this.homePickerInputEl.addEventListener?.("input", () => {
        this.homePickerQuery = String(this.homePickerInputEl.value ?? "");
        this.homePickerSelected = 0;
        this.paintHomePickerList();
      });
    }
    this.homePickerListEl = bankFlagAppend(root, "div", "bob-bank-flag-picker-list", null, { role: "listbox" });
    this.paintHomePickerList();
    const footer = bankFlagAppend(root, "p", "bob-bank-flag-footer bob-key-card-footer",
      "↵ select · ↑↓ navigate · Esc back", { doc: doc ? "1" : null });
    void footer;
  }

  paintHomePickerList() {
    if (!this.homePickerListEl) return;
    if (typeof this.homePickerListEl.empty === "function") this.homePickerListEl.empty();
    else if (typeof this.homePickerListEl.replaceChildren === "function") this.homePickerListEl.replaceChildren();
    else this.homePickerListEl.textContent = "";

    const items = this.pickerCandidates();
    if (this.homePickerSelected >= items.length) {
      this.homePickerSelected = Math.max(0, items.length - 1);
    }
    if (items.length === 0) {
      bankFlagAppend(this.homePickerListEl, "p", "bob-bank-flag-empty", "No matching areas or projects.");
      return;
    }
    items.forEach((item, index) => {
      const btn = bankFlagAppend(
        this.homePickerListEl,
        "button",
        `bob-bank-flag-picker-item bob-key-card-row${index === this.homePickerSelected ? " is-selected" : ""}`,
        null,
        { type: "button", "data-flag-picker-route": item.route },
      );
      if (!btn) return;
      bankFlagAppend(btn, "span", "bob-bank-flag-picker-label", item.label);
      bankFlagAppend(btn, "span", "bob-bank-flag-picker-meta", `${item.kind} · ${item.route}`);
      this.bindClick(btn, () => {
        this.selectedHome = item.route;
        this.homePickerOpen = false;
        this.paint();
        this.focusPrimaryControl(false);
      });
    });
  }

  paintRows(root) {
    const list = bankFlagAppend(root, "div", "bob-bank-flag-rows", null, {
      "aria-label": "Selected bank rows",
    });
    if (this.rows.length === 0) {
      bankFlagAppend(list, "p", "bob-bank-flag-empty", "No rows selected — close to mark rows.");
      return;
    }
    for (const row of this.rows) {
      const rowKey = bankFlagRowKey(row);
      const wrap = bankFlagAppend(list, "div", "bob-bank-flag-row-wrap");
      const item = bankFlagAppend(wrap, "div", "bob-bank-flag-row");
      bankFlagAppend(item, "span", "bob-bank-flag-row-date", bankFlagShortDate(row.date) || row.date || "");
      const amtClass = row.cents > 0 ? "bob-bank-flag-row-amount is-in" : "bob-bank-flag-row-amount";
      bankFlagAppend(item, "span", amtClass, bankFlagDisplayAmount(row.cents));
      bankFlagAppend(item, "span", "bob-bank-flag-row-payee", row.payee || "");
      if (row.note) {
        bankFlagAppend(item, "span", "bob-bank-flag-row-note", `— ${row.note}`);
      }
      const removeBtn = bankFlagAppend(item, "button", "bob-bank-flag-row-remove", "×", {
        type: "button",
        "aria-label": `Remove ${row.payee || "row"}`,
        "data-flag-remove": rowKey,
        "data-flag-action-button": "true",
      });
      this.bindClick(removeBtn, () => this.removeRow(rowKey));

      const openWarnings = bankFlagRowOverlapWarnings(row);
      for (const warn of openWarnings) {
        const badge = bankFlagAppend(wrap, "div", "bob-bank-flag-overlap-warning", null, {
          role: "status",
        });
        const label = bankFlagCleanTaskTitle(warn.title || "") || warn.target || "open inquiry";
        bankFlagAppend(badge, "span", "bob-bank-flag-overlap-text", `⚠ Already flagged: ${label}`);
        const openBtn = bankFlagAppend(badge, "button", "bob-bank-flag-overlap-btn", "Open existing", {
          type: "button",
          "data-flag-open-existing": `${bankFlagRouteFromPath(warn.path)}#^${warn.id}`,
          "data-flag-action-button": "true",
        });
        this.bindClick(openBtn, () => {
          this.committed = true;
          this.close();
          if (this.onOpenTask) {
            void this.onOpenTask({ path: warn.path, id: warn.id, target: warn.target, rowPath: row.path });
          }
        });
        const dropBtn = bankFlagAppend(badge, "button", "bob-bank-flag-overlap-btn", "Remove from basket", {
          type: "button",
          "data-flag-drop-overlap": rowKey,
          "data-flag-action-button": "true",
        });
        this.bindClick(dropBtn, () => this.removeRow(rowKey));
      }
    }
  }

  paintExistingItems() {
    const host = this.existingHostEl;
    if (typeof host.empty === "function") host.empty();
    else host.replaceChildren?.();
    if (this.existingTasks.length === 0) {
      bankFlagAppend(host, "p", "bob-bank-flag-empty", "No open flag tasks yet — press Ctrl+Tab to create a new one.");
      return;
    }
    for (const task of this.existingTasks) {
      const selected = task.targetSpec === this.selectedExistingTarget;
      const item = bankFlagAppend(
        host,
        "button",
        `bob-bank-flag-existing-item bob-key-card-row${selected ? " is-selected" : ""}${task.alreadyLinkedToSelected ? " is-linked" : ""}`,
        null,
        {
          type: "button",
          "data-flag-existing-target": task.targetSpec,
          disabled: task.alreadyLinkedToSelected,
        },
      );
      if (!item) continue;
      bankFlagAppend(item, "span", "bob-bank-flag-existing-title", task.title);
      const countBit = task.rowCount > 0 ? ` · ${task.rowCount} rows` : "";
      const suffix = task.alreadyLinkedToSelected ? " · already linked" : "";
      bankFlagAppend(item, "span", "bob-bank-flag-existing-meta", `${task.route}.md${countBit}${suffix}`);
      this.bindClick(item, () => {
        if (!task.alreadyLinkedToSelected) this.selectExistingTask(task.targetSpec);
      });
    }
  }

  // Rebuild the card, then put focus back on the same control (or the primary
  // field when it is gone). `focus` overrides the snapshot taken here.
  paint(focus = null) {
    const content = this.contentEl;
    if (!content) return;
    const snapshot = focus || (this.painted ? bankFlagCaptureFocus(content) : null);
    this.painted = true;
    this.paintCard(content);
    if (snapshot && !bankFlagRestoreFocus(content, snapshot)) this.focusPrimaryControl(false);
  }

  paintCard(content) {
    this.detachProseField();
    this.appendTabEl = null;
    this.existingHostEl = null;
    try {
      if (typeof content.empty === "function") content.empty();
      else if (typeof content.replaceChildren === "function") content.replaceChildren();
      else content.textContent = "";
    } catch (_) {}

    const doc = content.ownerDocument || this.app?.document ||
      (typeof document !== "undefined" ? document : null);
    const root = bankFlagEl(doc, "section", "bob-bank-flag-card-body");
    if (!root) return;
    content.appendChild?.(root);

    if (this.homePickerOpen) {
      this.paintHomePicker(root, doc);
      return;
    }

    const header = bankFlagAppend(root, "div", "bob-bank-flag-header");
    const countLabel = this.rows.length === 1 ? "1 bank row" : `${this.rows.length} bank rows`;
    bankFlagAppend(header, "h2", "bob-bank-flag-title bob-key-card-title", `Flag ${countLabel}`);
    bankFlagAppend(header, "span", "bob-bank-flag-subtotals", bankFlagFormatTotals(this.rows, " · "));

    this.paintRows(root);

    const tabs = bankFlagAppend(root, "div", "bob-bank-flag-tabs", null, { role: "tablist" });
    const newTab = bankFlagAppend(
      tabs,
      "button",
      `bob-bank-flag-tab${this.mode === "new" ? " is-active" : ""}`,
      "+ New task",
      {
        type: "button",
        role: "tab",
        "aria-selected": this.mode === "new" ? "true" : "false",
        "data-flag-tab": "new",
        "data-flag-action-button": "true",
      },
    );
    this.bindClick(newTab, () => this.toggleMode("new"));
    this.appendTabEl = bankFlagAppend(
      tabs,
      "button",
      `bob-bank-flag-tab${this.mode === "append" ? " is-active" : ""}`,
      this.appendTabLabel(),
      {
        type: "button",
        role: "tab",
        "aria-selected": this.mode === "append" ? "true" : "false",
        "data-flag-tab": "append",
        "data-flag-action-button": "true",
      },
    );
    this.bindClick(this.appendTabEl, () => this.toggleMode("append"));

    if (this.mode === "new") {
      const titleGroup = bankFlagAppend(root, "div", "bob-bank-flag-field");
      bankFlagAppend(titleGroup, "label", "bob-bank-flag-label", "Title");
      // bob-text: literal bank flag task title; single line without [[ or (( completion
      this.titleInputEl = bankFlagAppend(titleGroup, "input", "bob-bank-flag-input", null, {
        type: "text",
        "aria-label": "Flag task title",
        "data-flag-title-input": "true",
        autocomplete: "off",
      });
      if (this.titleInputEl) {
        this.titleInputEl.value = this.titleValue;
        this.titleInputEl.addEventListener?.("input", () => {
          this.titleValue = String(this.titleInputEl.value ?? "");
          this.titleEdited = this.titleValue !== bankFlagSmartTitle(this.rows);
          this.errorMessage = "";
          this.syncSubmitDisabled();
        });
      }

      const destGroup = bankFlagAppend(root, "div", "bob-bank-flag-field");
      bankFlagAppend(destGroup, "label", "bob-bank-flag-label", "Destination");
      const pillsHost = bankFlagAppend(destGroup, "div", "bob-bank-flag-pills", null, { role: "radiogroup" });
      const pills = bankFlagDestinationPills({
        defaultHome: this.defaultHome,
        hasKelly: this.hasKelly,
        recentHomes: this.recentHomes,
        selectedHome: this.selectedHome,
      });
      for (const pill of pills) {
        const selected = pill.route === this.selectedHome;
        const pillBtn = bankFlagAppend(
          pillsHost,
          "button",
          `bob-bank-flag-pill${selected ? " is-selected" : ""}`,
          pill.label,
          {
            type: "button",
            role: "radio",
            "aria-checked": selected ? "true" : "false",
            "data-flag-home": pill.route,
          },
        );
        this.bindClick(pillBtn, () => this.selectHome(pill.route));
      }
      const otherBtn = bankFlagAppend(pillsHost, "button", "bob-bank-flag-pill is-other", "Other…", {
        type: "button",
        "data-flag-home-other": "true",
      });
      this.bindClick(otherBtn, () => this.openHomePicker());
    } else {
      this.existingHostEl = bankFlagAppend(root, "div", "bob-bank-flag-existing", null, { role: "listbox" });
      this.paintExistingItems();
    }

    const noteGroup = bankFlagAppend(root, "div", "bob-bank-flag-field");
    bankFlagAppend(noteGroup, "label", "bob-bank-flag-label", "Note (optional)");
    // bob-text: prose S19 optional bank flag task note uses nav proseField
    this.noteInputEl = bankFlagAppend(noteGroup, "input", "bob-bank-flag-input", null, {
      type: "text",
      placeholder: "Why is this flagged? (supports [[ links)",
      "aria-label": "Flag task note",
      "data-flag-note-input": "true",
      autocomplete: "off",
    });
    if (this.noteInputEl) {
      this.noteInputEl.value = this.noteValue;
      this.noteInputEl.addEventListener?.("input", () => {
        this.noteValue = String(this.noteInputEl.value ?? "");
        this.errorMessage = "";
      });
    }
    this.noteBandEl = bankFlagAppend(noteGroup, "div", "bob-bank-flag-note-band");
    this.syncProseField();

    if (this.errorMessage) {
      bankFlagAppend(root, "p", "bob-bank-flag-error", this.errorMessage, { role: "alert" });
    }

    const actions = bankFlagAppend(root, "div", "bob-bank-flag-actions");
    const submitLabel = this.mode === "append" ? "↵ Append rows" : "↵ Flag rows";
    this.submitBtnEl = bankFlagAppend(actions, "button", "mod-cta bob-bank-flag-submit", submitLabel, {
      type: "button",
      disabled: !this.canSubmit(),
      "data-flag-submit": "stay",
      "data-flag-action-button": "true",
    });
    this.bindClick(this.submitBtnEl, () => { void this.submit(false); });

    this.submitJumpBtnEl = bankFlagAppend(actions, "button", "mod-ghost bob-bank-flag-submit-jump", "⇧↵ Flag & open", {
      type: "button",
      disabled: !this.canSubmit(),
      "data-flag-submit": "jump",
      "data-flag-action-button": "true",
    });
    this.bindClick(this.submitJumpBtnEl, () => { void this.submit(true); });

    bankFlagAppend(
      root,
      "p",
      "bob-bank-flag-footer bob-key-card-footer",
      "↵ flag & stay · ⇧↵ flag & open · Ctrl+Tab switch mode · Esc / q / Ctrl+[ cancel",
    );
  }
}
