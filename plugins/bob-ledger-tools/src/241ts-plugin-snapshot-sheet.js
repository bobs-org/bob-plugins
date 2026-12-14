// The Snapshot sheet. Its layout is built once and filled in, so nothing jumps
// when bob answers. Saving, hashing and printing belong to Bob Prose; the sheet
// never writes the note, and closing it never stops a request.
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
    void this.snapshotLoad();
  }

  onClose() {
    this.snapshotOpen = false;
    this.snapshotRequest += 1;
    this.contentEl?.removeEventListener?.("keydown", this.snapshotKeyHandler);
    this.snapshotKeyHandler = null;
    try { bobCardUnwireCloseKeys(this); } catch (_) {}
    if (this.snapshotPlugin?.proseSnapshotSheetModal === this) this.snapshotPlugin.proseSnapshotSheetModal = null;
    try { this.snapshotFocusBack?.(); } catch (_) {}
  }

  snapshotBuild() {
    const host = this.contentEl;
    const doc = host?.ownerDocument;
    if (!doc) return false;
    while (host.firstChild) host.removeChild(host.firstChild);
    const shell = proseSnapshotSheetEl(doc, host, "section", "bob-prose-snapshot-create");
    // A click on blank space keeps focus here, so Enter still works.
    shell.setAttribute("tabindex", "-1");
    const title = proseSnapshotSheetEl(doc, shell, "h2", "bob-prose-snapshot-create-title", "📸 Snapshot");
    proseSnapshotSheetEl(doc, title, "span", "bob-prose-snapshot-create-note", ` · ${this.snapshotTitle}`);

    const facts = proseSnapshotSheetEl(doc, shell, "div", "bob-prose-snapshot-create-facts");
    const labelKey = proseSnapshotSheetEl(doc, facts, "label", "bob-prose-snapshot-create-key", "Label");
    labelKey.setAttribute("for", "bob-prose-snapshot-label");
    // bob-text: literal snapshot label
    const label = proseSnapshotSheetEl(doc, facts, "input", "bob-prose-snapshot-create-label");
    label.type = "text";
    label.id = "bob-prose-snapshot-label";
    label.value = "";
    label.placeholder = "Optional. What is this version?";
    label.setAttribute("maxlength", "140");
    label.setAttribute("autocomplete", "off");
    const versionKey = proseSnapshotSheetEl(doc, facts, "span", "bob-prose-snapshot-create-key is-version");
    const version = proseSnapshotSheetEl(doc, facts, "span", "bob-prose-snapshot-create-value");
    const thirdKey = proseSnapshotSheetEl(doc, facts, "span", "bob-prose-snapshot-create-key");
    const third = proseSnapshotSheetEl(doc, facts, "span", "bob-prose-snapshot-create-value is-third");
    const thirdLead = proseSnapshotSheetEl(doc, third, "span", "bob-prose-snapshot-create-lead");
    const thirdName = proseSnapshotSheetEl(doc, third, "span", "bob-prose-snapshot-create-home");
    const change = proseSnapshotSheetEl(doc, third, "button", "bob-prose-snapshot-create-change", "change");
    change.type = "button";
    change.setAttribute("aria-label", "Change where the reading task goes");
    change.addEventListener("click", () => this.snapshotPickParent());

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
    const notes = proseSnapshotSheetEl(doc, shell, "div", "bob-prose-snapshot-create-notes");
    const status = proseSnapshotSheetEl(doc, shell, "p", "bob-prose-snapshot-create-status");
    status.setAttribute("role", "status");
    this.snapshotEls = {
      shell, label, versionKey, version, thirdKey, thirdLead, thirdName, change, primary, secondary, notes, status,
    };
    return true;
  }

  snapshotModel() {
    let copyLabel = "";
    try {
      const version = cabinetSnapshotsFindVersion(
        cabinetSnapshotsDataFor(this.snapshotPlugin, this.snapshotPath), this.snapshotPreview?.json?.version?.id,
      );
      if (version && cabinetSnapshotsReferencePath(version)) copyLabel = cabinetSnapshotsChip(this.snapshotPlugin, version).label;
    } catch (_) {}
    return proseSnapshotSheetModel(this.snapshotPreview, { copyLabel });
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
    const doc = els.notes.ownerDocument;
    while (els.notes.firstChild) els.notes.removeChild(els.notes.firstChild);
    const unread = proseSnapshotSheetUnreadLine(this.snapshotPlugin, this.snapshotPath, model.versionId);
    for (const line of [unread, ...model.warnings.slice(0, 3)]) {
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
    const api = this.snapshotPlugin?.proseSnapshotProviderApi?.();
    let preview = null;
    try {
      preview = api
        ? await api.snapshotPreview(this.snapshotPath, { parent: this.snapshotParent })
        : { ok: false, code: "needs-bob-prose", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE };
    } catch (error) {
      preview = { ok: false, code: "failed", message: String((error && error.message) || error) };
    }
    if (request !== this.snapshotRequest || !this.snapshotOpen) return null;
    this.snapshotPreview = preview || { ok: false, message: "" };
    this.snapshotPaint();
    return this.snapshotPreview;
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
