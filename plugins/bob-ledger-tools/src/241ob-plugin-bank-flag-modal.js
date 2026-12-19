// Keyboard-first Bank Flag Card modal (`bob-key-card` shell).
// Supports removable marked rows, overlap warnings (`warn_allow_second`),
// `+ New task` / `↳ Add to existing · N` (`Ctrl+Tab`), destination home
// pills (`fixed_cash` default + `kelly`/recent + `Other…` area/project
// picker), `nav.api.proseField` note completion, `bobCardWireCloseKeys`
// (`Esc` / `Ctrl+[` / `q`), and `Enter` (stay) / `Shift+Enter` (jump).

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
    this.escapeScopeRef = null;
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
          this.escapeScopeRef = this.scope.register([], "Escape", (event) => {
            bobCardConsume(event);
            this.handleBackOut(event);
            return false;
          });
        } catch (_) {
          this.escapeScopeRef = null;
        }
        if (typeof bobCardWireCloseKeys === "function") {
          bobCardWireCloseKeys(this, {
            backOut: (event) => this.handleBackOut(event),
          });
        }
      }
      this.contentEl?.addEventListener?.("keydown", this.keyDownListener, true);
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
      if (this.escapeScopeRef && this.scope && typeof this.scope.unregister === "function") {
        this.scope.unregister(this.escapeScopeRef);
      }
    } catch (_) {}
    this.escapeScopeRef = null;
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

  handleBackOut(event) {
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
    if (!this.busy) {
      this.persistDraft();
      this.close();
    }
    return true;
  }

  setExistingTasks(tasks) {
    if (this.closed || !Array.isArray(tasks)) return;
    this.existingTasks = tasks.slice();
    const stillExists = this.existingTasks.some((task) => task.targetSpec === this.selectedExistingTarget);
    if (!stillExists) {
      const firstEligible = this.existingTasks.find((task) => !task.alreadyLinkedToSelected) || this.existingTasks[0] || null;
      this.selectedExistingTarget = firstEligible ? firstEligible.targetSpec : "";
    }
    if (!this.homePickerOpen) this.paint();
  }

  removeRow(rowKey) {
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
    if (!clean) return;
    this.selectedHome = clean;
    this.errorMessage = "";
    this.paint();
  }

  toggleMode(nextMode = null) {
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

  handleKeyDown(event) {
    if (!event || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    if (this.homePickerOpen) {
      this.handleHomePickerKey(event);
      return;
    }
    if (this.handleProseKeyDown(event)) return;

    if (event.ctrlKey && !event.altKey && !event.metaKey && event.key === "Tab") {
      bobCardConsume(event);
      this.toggleMode();
      return;
    }

    const closeKind = typeof bobCardCloseKey === "function" ? bobCardCloseKey(event) : null;
    if (closeKind === "escape" || closeKind === "ctrl-bracket") {
      bobCardConsume(event);
      this.handleBackOut(event);
      return;
    }
    if (closeKind === "q") {
      const panel = this.modalEl || this.contentEl || null;
      const typing = typeof bobCardTypesText === "function" ? bobCardTypesText(event, panel) : false;
      if (!typing) {
        bobCardConsume(event);
        this.handleBackOut(event);
      }
      return;
    }

    if (this.mode === "append" && (event.key === "ArrowDown" || event.key === "ArrowUp" ||
        (event.ctrlKey && ["n", "N", "p", "P"].includes(event.key)))) {
      if (this.existingTasks.length > 0) {
        bobCardConsume(event);
        const dir = (event.key === "ArrowUp" || (event.ctrlKey && (event.key === "p" || event.key === "P"))) ? -1 : 1;
        const idx = this.existingTasks.findIndex((t) => t.targetSpec === this.selectedExistingTarget);
        const nextIdx = idx < 0 ? 0 : (idx + dir + this.existingTasks.length) % this.existingTasks.length;
        this.selectedExistingTarget = this.existingTasks[nextIdx].targetSpec;
        this.paint();
      }
      return;
    }

    const target = event.target;
    if (target && typeof target.getAttribute === "function") {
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
          const nextBtn = this.contentEl?.querySelector?.(`[data-flag-home="${next.route}"]`);
          nextBtn?.focus?.();
        }
        return;
      }
      if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        if (target.getAttribute("data-flag-home-other") === "true") {
          bobCardConsume(event);
          this.homePickerOpen = true;
          this.homePickerQuery = "";
          this.homePickerSelected = 0;
          this.paint();
          this.focusPrimaryControl(false);
          return;
        }
        if (homeRoute && homeRoute !== this.selectedHome) {
          bobCardConsume(event);
          this.selectHome(homeRoute);
          const sameBtn = this.contentEl?.querySelector?.(`[data-flag-home="${homeRoute}"]`);
          sameBtn?.focus?.();
          return;
        }
        if (target.getAttribute("data-flag-action-button") === "true") {
          return;
        }
      }
    }

    if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      bobCardConsume(event);
      void this.submit(event.shiftKey === true);
    }
  }

  async submit(jumpToTask = false) {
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
    this.busy = true;
    this.errorMessage = "";
    this.syncSubmitDisabled();
    try {
      const result = this.onSubmit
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
          })
        : { ok: true };
      if (!result || result.ok !== true) {
        this.busy = false;
        this.errorMessage = (result && result.message) || "Could not flag bank rows.";
        this.paint();
        return false;
      }
      this.committed = true;
      this.busy = false;
      this.close();
      return true;
    } catch (error) {
      this.busy = false;
      this.errorMessage = (error && error.message) || "Could not flag bank rows.";
      this.paint();
      return false;
    }
  }

  paintHomePicker(root, doc) {
    bankFlagAppend(root, "h2", "bob-bank-flag-title bob-key-card-title", "Choose destination home");
    // bob-text: literal destination home picker filter
    this.homePickerInputEl = bankFlagAppend(root, "input", "bob-bank-flag-picker-input", null, {
      type: "text",
      placeholder: "Filter areas and open projects…",
      "aria-label": "Filter destination homes",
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
      btn.addEventListener?.("click", () => {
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
      removeBtn?.addEventListener?.("click", () => this.removeRow(rowKey));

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
        openBtn?.addEventListener?.("click", () => {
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
        dropBtn?.addEventListener?.("click", () => this.removeRow(rowKey));
      }
    }
  }

  paint() {
    const content = this.contentEl;
    if (!content) return;
    this.detachProseField();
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
    newTab?.addEventListener?.("click", () => this.toggleMode("new"));
    const appendTab = bankFlagAppend(
      tabs,
      "button",
      `bob-bank-flag-tab${this.mode === "append" ? " is-active" : ""}`,
      `↳ Add to existing · ${this.existingTasks.length}`,
      {
        type: "button",
        role: "tab",
        "aria-selected": this.mode === "append" ? "true" : "false",
        "data-flag-tab": "append",
        "data-flag-action-button": "true",
      },
    );
    appendTab?.addEventListener?.("click", () => this.toggleMode("append"));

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
        pillBtn?.addEventListener?.("click", () => this.selectHome(pill.route));
      }
      const otherBtn = bankFlagAppend(pillsHost, "button", "bob-bank-flag-pill is-other", "Other…", {
        type: "button",
        "data-flag-home-other": "true",
      });
      otherBtn?.addEventListener?.("click", () => {
        this.homePickerOpen = true;
        this.homePickerQuery = "";
        this.homePickerSelected = 0;
        this.paint();
        this.focusPrimaryControl(false);
      });
    } else {
      const existingHost = bankFlagAppend(root, "div", "bob-bank-flag-existing", null, { role: "listbox" });
      if (this.existingTasks.length === 0) {
        bankFlagAppend(existingHost, "p", "bob-bank-flag-empty", "No open flag tasks yet — press Ctrl+Tab to create a new one.");
      } else {
        for (const task of this.existingTasks) {
          const selected = task.targetSpec === this.selectedExistingTarget;
          const item = bankFlagAppend(
            existingHost,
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
          item.addEventListener?.("click", () => {
            if (task.alreadyLinkedToSelected) return;
            this.selectedExistingTarget = task.targetSpec;
            this.paint();
          });
        }
      }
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
    this.submitBtnEl?.addEventListener?.("click", () => { void this.submit(false); });

    this.submitJumpBtnEl = bankFlagAppend(actions, "button", "mod-ghost bob-bank-flag-submit-jump", "⇧↵ Flag & open", {
      type: "button",
      disabled: !this.canSubmit(),
      "data-flag-submit": "jump",
      "data-flag-action-button": "true",
    });
    this.submitJumpBtnEl?.addEventListener?.("click", () => { void this.submit(true); });

    bankFlagAppend(
      root,
      "p",
      "bob-bank-flag-footer bob-key-card-footer",
      "↵ flag & stay · ⇧↵ flag & open · Ctrl+Tab switch mode · Esc / q / Ctrl+[ cancel",
    );
  }
}
