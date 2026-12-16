// The Snapshot sheet. Its layout is built once and filled in, so nothing jumps
// when bob answers. Saving, hashing and printing belong to the SnapshotService
// (Bob Prose for prose notes); the sheet never writes the note, and closing it
// never stops a request. A prose note keeps its label-first layout. Every other
// eligible note gets the species rows: Keeps, Version, Prints, Task, Label, and
// Options where a print flag means something.
function proseSnapshotSheetEl(doc, parent, tag, cls, text = "") {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  parent.appendChild(node);
  return node;
}

function proseSnapshotSheetSetText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

function proseSnapshotSheetModalBase() {
  if (typeof Modal === "function") return Modal;
  return class SnapshotSheetFallback {
    constructor(app) { this.app = app; }
  };
}

class ProseSnapshotSheetModal extends proseSnapshotSheetModalBase() {
  constructor(app, settings = {}) {
    super(app);
    this.snapshotPlugin = settings.plugin || null;
    this.snapshotPath = proseSnapshotSheetCleanPath(settings.path);
    this.snapshotTitle = String(settings.title || proseSnapshotSheetNoteName(this.snapshotPath));
    this.snapshotFocusBack = typeof settings.focusBack === "function" ? settings.focusBack : null;
    this.snapshotPreview = null;
    this.snapshotParent = "";
    this.snapshotRequest = 0;
    this.snapshotBusy = false;
    this.snapshotRefusal = "";
    this.snapshotOpen = false;
    this.snapshotEls = null;
    this.snapshotKeyHandler = null;
    this.snapshotEngine = settings.engine === "notes" ? "notes" : "prose";
    this.snapshotSpecies = String(settings.species || (this.snapshotEngine === "prose" ? "prose" : "note"));
    this.snapshotCrumb = String(settings.crumb || "");
    this.snapshotHue = String(settings.hue || "");
    this.snapshotEmbeds = Number.isInteger(settings.embeds) ? settings.embeds : 0;
    this.snapshotClosedPreset = settings.closed === true;
    this.snapshotOptions = { closed: settings.closed === true, showHidden: settings.showHidden === true };
    this.snapshotOnRefused = typeof settings.onRefused === "function" ? settings.onRefused : null;
    this.snapshotBadge = "";
  }

  onOpen() {
    this.snapshotOpen = true;
    try { this.modalEl?.classList?.add?.("bob-prose-snapshot-create-modal"); } catch (_) {}
    this.snapshotBuild();
    this.snapshotPaint();
    this.snapshotKeyHandler = (event) => this.snapshotHandleKeydown(event);
    this.contentEl?.addEventListener?.("keydown", this.snapshotKeyHandler);
    try { bobCardWireCloseKeys(this, { backOut: () => this.close() }); } catch (_) {}
    try { this.snapshotEls?.label?.focus?.(); } catch (_) {}
    this.snapshotMetadataRef = null;
    try {
      const cache = this.app?.metadataCache || null;
      if (cache && typeof cache.on === "function") {
        this.snapshotMetadataRef = cache.on("changed", (file) => this.snapshotMetadataChanged(file));
      }
    } catch (_) {
      this.snapshotMetadataRef = null;
    }
    this.snapshotServiceRef = null;
    try {
      const plugin = this.snapshotPlugin || null;
      if (plugin && typeof plugin.snapshotServiceSubscribe === "function") {
        this.snapshotServiceRef = plugin.snapshotServiceSubscribe(() => {
          try {
            if (this.snapshotOpen) this.snapshotPaint();
          } catch (_) {}
        });
      }
    } catch (_) {
      this.snapshotServiceRef = null;
    }
    void this.snapshotLoad();
  }

  onClose() {
    this.snapshotOpen = false;
    this.snapshotRequest += 1;
    this.contentEl?.removeEventListener?.("keydown", this.snapshotKeyHandler);
    this.snapshotKeyHandler = null;
    try {
      const cache = this.app?.metadataCache || null;
      if (cache && typeof cache.offref === "function" && this.snapshotMetadataRef) cache.offref(this.snapshotMetadataRef);
    } catch (_) {}
    this.snapshotMetadataRef = null;
    try {
      if (typeof this.snapshotServiceRef === "function") this.snapshotServiceRef();
    } catch (_) {}
    this.snapshotServiceRef = null;
    try { bobCardUnwireCloseKeys(this); } catch (_) {}
    if (this.snapshotPlugin?.proseSnapshotSheetModal === this) this.snapshotPlugin.proseSnapshotSheetModal = null;
    try { this.snapshotFocusBack?.(); } catch (_) {}
  }

  snapshotMetadataChanged(file) {
    try {
      if (!this.snapshotOpen || this.snapshotEngine !== "notes") return;
      const path = file?.path || "";
      if (snapshotServiceNotePath(path) !== snapshotServiceNotePath(this.snapshotPath)) return;
      const plugin = this.snapshotPlugin || null;
      if (!plugin) return;
      const species = typeof noteSnapshotSheetSpecies === "function" ? noteSnapshotSheetSpecies(plugin, this.snapshotPath) : this.snapshotSpecies;
      const title = typeof plugin.proseSnapshotSheetTitle === "function" ? plugin.proseSnapshotSheetTitle(this.snapshotPath, species) : this.snapshotTitle;
      const crumb = typeof plugin.noteSnapshotSheetCrumb === "function" ? plugin.noteSnapshotSheetCrumb(this.snapshotPath) : this.snapshotCrumb;
      let changed = false;
      if (species && species !== this.snapshotSpecies) {
        this.snapshotSpecies = species;
        changed = true;
      }
      if (title && title !== this.snapshotTitle) {
        this.snapshotTitle = title;
        changed = true;
        try {
          const note = this.contentEl?.querySelector?.(".bob-prose-snapshot-create-note");
          if (note) note.textContent = ` · ${title}`;
        } catch (_) {}
      }
      if (typeof crumb === "string" && crumb !== this.snapshotCrumb) {
        this.snapshotCrumb = crumb;
        changed = true;
      }
      if (changed) this.snapshotPaint();
    } catch (_) {}
  }

  snapshotBuild() {
    const host = this.contentEl;
    const doc = host?.ownerDocument;
    if (!doc) return false;
    while (host.firstChild) host.removeChild(host.firstChild);
    const notes = this.snapshotEngine === "notes";
    const shell = proseSnapshotSheetEl(doc, host, "section", "bob-prose-snapshot-create");
    // A click on blank space keeps focus here, so Enter still works.
    shell.setAttribute("tabindex", "-1");
    shell.setAttribute("data-engine", this.snapshotEngine);
    noteSnapshotSheetApplyHue(shell, this.snapshotHue);
    const kicker = proseSnapshotSheetEl(doc, shell, "div", "bob-snapshot-sheet-kicker");
    const title = proseSnapshotSheetEl(doc, shell, "h2", "bob-prose-snapshot-create-title", "📸 Snapshot");
    proseSnapshotSheetEl(doc, title, "span", "bob-prose-snapshot-create-note", ` · ${this.snapshotTitle}`);

    const facts = proseSnapshotSheetEl(doc, shell, "div", "bob-prose-snapshot-create-facts");
    const fact = (key, cls = "") => {
      const keyEl = proseSnapshotSheetEl(doc, facts, "span", `bob-prose-snapshot-create-key${cls ? ` ${cls}` : ""}`, key);
      const valueEl = proseSnapshotSheetEl(doc, facts, "span", "bob-prose-snapshot-create-value");
      return [keyEl, valueEl];
    };
    const labelRow = () => {
      const labelKey = proseSnapshotSheetEl(doc, facts, "label", "bob-prose-snapshot-create-key", "Label");
      labelKey.setAttribute("for", "bob-prose-snapshot-label");
      // bob-text: literal snapshot label
      const input = proseSnapshotSheetEl(doc, facts, "input", "bob-prose-snapshot-create-label");
      input.type = "text";
      input.id = "bob-prose-snapshot-label";
      input.value = "";
      input.placeholder = "Optional. What is this version?";
      input.setAttribute("maxlength", "140");
      input.setAttribute("autocomplete", "off");
      return input;
    };
    let label = null;
    let keepsKey = null;
    let keeps = null;
    if (notes) [keepsKey, keeps] = fact("Keeps");
    else label = labelRow();
    const [versionKey, version] = fact("", "is-version");
    let printsKey = null;
    let prints = null;
    if (notes) [printsKey, prints] = fact("Prints");
    const [thirdKey, third] = fact("");
    third.classList.add("is-third");
    const thirdLead = proseSnapshotSheetEl(doc, third, "span", "bob-prose-snapshot-create-lead");
    const thirdName = proseSnapshotSheetEl(doc, third, "span", "bob-prose-snapshot-create-home");
    const change = proseSnapshotSheetEl(doc, third, "button", "bob-prose-snapshot-create-change", "change");
    change.type = "button";
    change.setAttribute("aria-label", "Change where the reading task goes");
    change.addEventListener("click", () => this.snapshotPickParent());
    let optionsKey = null;
    let options = null;
    if (notes) {
      label = labelRow();
      [optionsKey, options] = fact("Options");
      options.classList.add("bob-snapshot-sheet-options");
      options.setAttribute("role", "group");
      options.setAttribute("aria-label", "Print options");
    }

    const actions = proseSnapshotSheetEl(doc, shell, "div", "bob-prose-snapshot-create-actions");
    const action = (key, cls, hint, markdownOnly) => {
      const button = proseSnapshotSheetEl(doc, actions, "button", `bob-prose-snapshot-create-action ${cls}`);
      button.type = "button";
      const text = proseSnapshotSheetEl(doc, button, "span", "bob-prose-snapshot-create-action-label");
      proseSnapshotSheetEl(doc, button, "kbd", "", hint).setAttribute("aria-hidden", "true");
      const dek = proseSnapshotSheetEl(doc, actions, "span", "bob-prose-snapshot-create-dek");
      dek.id = `bob-prose-snapshot-dek-${key}`;
      button.setAttribute("aria-describedby", dek.id);
      button.addEventListener("click", () => { void this.snapshotSubmit(markdownOnly); });
      return { button, text, dek };
    };
    const primary = action("reading", "mod-cta", "⏎", false);
    const secondary = action("markdown", "is-secondary", "⇧⏎", true);
    const notesEl = proseSnapshotSheetEl(doc, shell, "div", "bob-prose-snapshot-create-notes");
    const status = proseSnapshotSheetEl(doc, shell, "p", "bob-prose-snapshot-create-status");
    status.setAttribute("role", "status");
    this.snapshotEls = {
      shell, kicker, label, versionKey, version, thirdKey, thirdLead, thirdName, change, primary, secondary, notes: notesEl, status,
      keepsKey, keeps, printsKey, prints, optionsKey, options, optionInputs: new Map(),
    };
    this.snapshotBadge = "";
    this.snapshotPaintKicker(this.snapshotSpecies);
    return true;
  }

  // The species badge in the card's accent hue, and the album a page belongs to.
  snapshotPaintKicker(species) {
    const kicker = this.snapshotEls?.kicker;
    if (!kicker || this.snapshotBadge === species) return;
    this.snapshotBadge = species;
    const doc = kicker.ownerDocument;
    while (kicker.firstChild) kicker.removeChild(kicker.firstChild);
    let badge = null;
    try {
      badge = typeof propertyCardBuildIdentityBadge === "function" ? propertyCardBuildIdentityBadge(doc, { kind: species }) : null;
    } catch (_) {
      badge = null;
    }
    if (!badge) {
      badge = proseSnapshotSheetEl(doc, kicker, "span", "bob-property-card-identity");
      proseSnapshotSheetEl(doc, badge, "span", "bob-property-card-identity-word", species === "note" ? "Note" : species);
    } else {
      kicker.appendChild(badge);
    }
    this.snapshotEls.shell.setAttribute("data-species", species);
    if (this.snapshotCrumb && NOTE_SNAPSHOT_SHEET_ALBUM_FAMILY.includes(species) && species !== "album") {
      proseSnapshotSheetEl(doc, kicker, "span", "bob-snapshot-sheet-crumb", this.snapshotCrumb);
    }
  }

  // One checkbox per print flag that means something for this note.
  snapshotPaintOptions(rows) {
    const els = this.snapshotEls;
    if (!els?.options) return;
    const keys = rows.map((row) => row.key).join("|");
    if (els.options.getAttribute("data-keys") !== keys) {
      const doc = els.options.ownerDocument;
      while (els.options.firstChild) els.options.removeChild(els.options.firstChild);
      els.optionInputs = new Map();
      for (const row of rows) {
        const wrap = proseSnapshotSheetEl(doc, els.options, "label", "bob-snapshot-sheet-option");
        wrap.title = row.title;
        const input = proseSnapshotSheetEl(doc, wrap, "input", "");
        input.type = "checkbox";
        input.setAttribute("data-snapshot-option", row.key);
        input.addEventListener("change", () => this.snapshotToggleOption(row.key, input.checked === true));
        proseSnapshotSheetEl(doc, wrap, "span", "", row.label);
        els.optionInputs.set(row.key, input);
      }
      els.options.setAttribute("data-keys", keys);
    }
    for (const row of rows) {
      const input = els.optionInputs.get(row.key);
      if (!input) continue;
      input.checked = row.checked === true;
      input.disabled = this.snapshotBusy;
    }
    els.options.hidden = !rows.length;
    els.optionsKey.hidden = !rows.length;
  }

  snapshotToggleOption(key, checked) {
    if (!this.snapshotOpen || this.snapshotBusy || !(key in this.snapshotOptions)) return;
    this.snapshotOptions = { ...this.snapshotOptions, [key]: checked === true };
    this.snapshotRefusal = "";
    // What prints, and whether a copy exists, depends on the options.
    this.snapshotPreview = null;
    this.snapshotPaint();
    void this.snapshotLoad();
  }

  snapshotModel() {
    if (this.snapshotEngine === "notes") return this.snapshotNotesModel();
    let copyLabel = "";
    try {
      const version = cabinetSnapshotsFindVersion(
        cabinetSnapshotsDataFor(this.snapshotPlugin, this.snapshotPath), this.snapshotPreview?.json?.version?.id,
      );
      if (version && cabinetSnapshotsReferencePath(version)) copyLabel = cabinetSnapshotsChip(this.snapshotPlugin, version).label;
    } catch (_) {}
    return proseSnapshotSheetModel(this.snapshotPreview, { copyLabel });
  }

  snapshotSubject() {
    try {
      return this.snapshotPlugin?.snapshotServiceSubject?.(this.snapshotPath) || null;
    } catch (_) {
      return null;
    }
  }

  snapshotNotesModel() {
    let copyLabel = "";
    try {
      const ref = this.snapshotPreview?.json?.reading?.ref;
      if (typeof ref === "string" && ref) copyLabel = cabinetSnapshotsReferenceInfo(this.snapshotPlugin, { readings: [{ path: ref }] }).label;
    } catch (_) {}
    return noteSnapshotSheetModel(this.snapshotPreview, {
      species: this.snapshotSpecies,
      subject: this.snapshotSubject(),
      targetName: this.snapshotTitle,
      embeds: this.snapshotEmbeds,
      copyLabel,
      options: { ...this.snapshotOptions, closedPreset: this.snapshotClosedPreset },
    });
  }

  snapshotNotesLines(model) {
    const unread = noteSnapshotSheetUnreadLine(this.snapshotSubject(), model.target || snapshotServiceRoute(this.snapshotPath), {
      exceptId: model.versionId, targetName: this.snapshotTitle, page: model.page,
    });
    return [unread, ...model.notes, ...model.warnings.slice(0, 3)];
  }

  snapshotPaint() {
    const els = this.snapshotEls;
    if (!els) return false;
    const model = this.snapshotModel();
    els.shell.setAttribute("data-state", this.snapshotBusy ? "keeping" : model.kind);
    proseSnapshotSheetSetText(els.versionKey, model.version.key);
    proseSnapshotSheetSetText(els.version, model.version.text);
    proseSnapshotSheetSetText(els.thirdKey, model.third.key);
    proseSnapshotSheetSetText(els.thirdLead, model.third.lead);
    proseSnapshotSheetSetText(els.thirdName, model.third.name);
    els.thirdName.title = model.third.path;
    els.change.hidden = !model.third.changeable;
    els.change.disabled = this.snapshotBusy;
    for (const [view, spec] of [[els.primary, model.primary], [els.secondary, model.secondary]]) {
      proseSnapshotSheetSetText(view.text, spec.label);
      proseSnapshotSheetSetText(view.dek, spec.dek);
    }
    els.primary.button.disabled = this.snapshotBusy || model.primary.disabled;
    els.secondary.button.disabled = this.snapshotBusy || model.secondary.disabled;
    // A kept version's label can't change. Hand focus on before the field locks.
    const locked = model.kind === "unchanged";
    if (locked && !els.label.disabled && els.label.ownerDocument.activeElement === els.label) {
      try { els.primary.button.focus(); } catch (_) {}
    }
    els.label.disabled = locked;
    els.label.readOnly = this.snapshotBusy;
    if (this.snapshotEngine === "notes") {
      this.snapshotPaintKicker(model.species);
      proseSnapshotSheetSetText(els.keeps, model.keeps.text);
      proseSnapshotSheetSetText(els.prints, model.prints?.text || "");
      els.prints.hidden = !model.prints;
      els.printsKey.hidden = !model.prints;
      this.snapshotPaintOptions(model.options);
    }
    const doc = els.notes.ownerDocument;
    while (els.notes.firstChild) els.notes.removeChild(els.notes.firstChild);
    const lines = this.snapshotEngine === "notes"
      ? this.snapshotNotesLines(model)
      : [proseSnapshotSheetUnreadLine(this.snapshotPlugin, this.snapshotPath, model.versionId), ...model.warnings.slice(0, 3)];
    for (const line of lines) {
      if (line) proseSnapshotSheetEl(doc, els.notes, "p", "", line);
    }
    const refusal = this.snapshotRefusal || model.message;
    if (this.snapshotBusy) this.snapshotSetStatus("Keeping this text…");
    else this.snapshotSetStatus(refusal, Boolean(refusal));
    return true;
  }

  snapshotSetStatus(text, refused = false) {
    const status = this.snapshotEls?.status;
    if (!status) return;
    proseSnapshotSheetSetText(status, String(text || ""));
    status.setAttribute("data-kind", refused ? "refusal" : "");
  }

  async snapshotLoad() {
    const request = ++this.snapshotRequest;
    const plugin = this.snapshotPlugin;
    const api = this.snapshotEngine === "notes" ? null : plugin?.proseSnapshotProviderApi?.();
    let preview = null;
    try {
      if (this.snapshotEngine === "notes") {
        preview = typeof plugin?.snapshotServicePreview === "function"
          ? await plugin.snapshotServicePreview(this.snapshotPath, { parent: this.snapshotParent, ...this.snapshotOptions })
          : { ok: false, code: "unsupported", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE };
      } else {
        preview = api
          ? await api.snapshotPreview(this.snapshotPath, { parent: this.snapshotParent })
          : { ok: false, code: "needs-bob-prose", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE };
      }
    } catch (error) {
      preview = { ok: false, code: "failed", message: String((error && error.message) || error) };
    }
    if (request !== this.snapshotRequest || !this.snapshotOpen) return null;
    this.snapshotPreview = preview || { ok: false, message: "" };
    // bob says this note can never be kept: its sentence replaces the sheet.
    if (this.snapshotEngine === "notes" && this.snapshotRefuseIfClosing()) return this.snapshotPreview;
    this.snapshotPaint();
    return this.snapshotPreview;
  }

  snapshotRefuseIfClosing() {
    const model = this.snapshotNotesModel();
    if (!model.closing) return false;
    const onRefused = this.snapshotOnRefused;
    const path = this.snapshotPath;
    // Closing puts the caret back where it was.
    this.close();
    try {
      this.snapshotPlugin?.noteSnapshotSheetRefused?.(path, { code: model.code, message: model.message }, onRefused);
    } catch (_) {}
    return true;
  }

  snapshotHandleKeydown(event) {
    if (event?.key !== "Enter" || event.isComposing || event.keyCode === 229
      || event.ctrlKey || event.metaKey || event.altKey) return false;
    const onButton = Boolean(event.target?.closest?.("button"));
    // A focused button keeps its own Enter. Shift+Enter means Markdown only
    // everywhere, the label field included.
    if (onButton && !event.shiftKey) {
      if (event.repeat) event.preventDefault?.();
      return false;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (!event.repeat) void this.snapshotSubmit(event.shiftKey === true);
    return true;
  }

  snapshotPickParent() {
    const current = this.snapshotModel().third.path;
    const opened = this.snapshotPlugin?.proseSnapshotSheetPickParent?.(this.snapshotPath, current, (route) => {
      if (!this.snapshotOpen || this.snapshotBusy) return;
      this.snapshotParent = route;
      this.snapshotRefusal = "";
      void this.snapshotLoad();
    });
    if (opened) return;
    this.snapshotRefusal = "The area and project picker isn't available right now.";
    this.snapshotPaint();
  }

  // Resolves once the text is kept, or with the reason it wasn't. The reading
  // copy goes on without the sheet.
  async snapshotSubmit(markdownOnly) {
    if (this.snapshotBusy) return { ok: false, code: "busy" };
    const model = this.snapshotModel();
    if ((markdownOnly ? model.secondary : model.primary).disabled) return { ok: false, code: "unavailable" };
    const kept = model.kind === "unchanged" && model.versionId;
    const options = {
      engine: this.snapshotEngine,
      closed: this.snapshotOptions.closed === true,
      showHidden: this.snapshotOptions.showHidden === true,
      markdownOnly,
      parent: this.snapshotParent,
      label: kept ? "" : this.snapshotEls?.label?.value || "",
      snapshotId: kept ? model.versionId : "",
      again: Boolean(kept && model.again),
      versionName: kept ? model.versionName : "",
      sheetOpen: () => this.snapshotOpen,
    };
    this.snapshotBusy = true;
    this.snapshotRefusal = "";
    // A pending preview is moot now; the write reads the note again.
    this.snapshotRequest += 1;
    this.snapshotPaint();
    const outcome = await this.snapshotPlugin.proseSnapshotSheetRun(this.snapshotPath, options);
    this.snapshotBusy = false;
    if (!this.snapshotOpen) return outcome;
    if (outcome.ok) {
      this.close();
      return outcome;
    }
    this.snapshotRefusal = outcome.message;
    this.snapshotPaint();
    try { if (!this.snapshotEls.label.disabled) this.snapshotEls.label.focus(); } catch (_) {}
    if (model.kind === "loading") void this.snapshotLoad();
    return outcome;
  }
}
