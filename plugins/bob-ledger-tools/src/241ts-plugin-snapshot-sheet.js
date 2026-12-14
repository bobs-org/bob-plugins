// Snapshot sheet: two labelled outcomes, toasts, retry, and focus-safe keys.
// Saving and hashing stay in Bob Prose; this sheet never writes the note.
function proseSnapshotSheetEl(doc, tag, cls, text = "") {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function proseSnapshotSheetModalBase() {
  if (typeof Modal === "function") return Modal;
  return class SnapshotSheetFallback {
    constructor(app) {
      this.app = app;
    }
  };
}

class ProseSnapshotSheetModal extends proseSnapshotSheetModalBase() {
  constructor(app, settings = {}) {
    super(app);
    this.snapshotPlugin = settings.plugin || null;
    this.snapshotPath = proseSnapshotSheetCleanPath(settings.path);
    this.snapshotPreview = settings.preview || null;
    this.snapshotLabel = typeof settings.label === "string" ? settings.label : "";
    this.snapshotParent = typeof settings.parent === "string" ? settings.parent : "";
    this.snapshotRequest = 0;
    this.snapshotWriting = false;
    this.snapshotKeptToast = false;
    this.snapshotKeyHandler = null;
    this.snapshotBodyEl = null;
    this.snapshotStatusEl = null;
    this.snapshotLabelInput = null;
    this.snapshotPrimaryButton = null;
    this.snapshotSecondaryButton = null;
    this.snapshotTaskRow = null;
  }

  snapshotProseApi() {
    try {
      const articles = this.app?.plugins?.plugins?.["bob-articles"];
      const api = articles?.api?.prose;
      if (api && typeof api.snapshotWrite === "function") return { api, articles };
    } catch (_) {}
    try {
      const api = this.snapshotPlugin?.proseSnapshotProviderApi?.();
      if (api && typeof api.snapshotWrite === "function") return { api, articles: null };
    } catch (_) {}
    return { api: null, articles: null };
  }

  onOpen() {
    try {
      this.modalEl?.classList?.add?.("bob-prose-snapshot-create-modal");
      if (this.modalEl?.style) {
        this.modalEl.style.width = "min(52rem, calc(100vw - 2rem))";
        this.modalEl.style.maxWidth = "calc(100vw - 2rem)";
      }
      this.contentEl?.classList?.add?.("bob-prose-snapshot-create-sheet");
    } catch (_) {}
    this.snapshotPaint();
    this.snapshotKeyHandler = (event) => this.snapshotHandleKeydown(event);
    try {
      this.contentEl?.addEventListener?.("keydown", this.snapshotKeyHandler);
    } catch (_) {}
    try {
      this.snapshotLabelInput?.focus?.();
      this.snapshotLabelInput?.select?.();
    } catch (_) {}
  }

  onClose() {
    this.snapshotRequest += 1;
    try {
      this.contentEl?.removeEventListener?.("keydown", this.snapshotKeyHandler);
    } catch (_) {}
    this.snapshotKeyHandler = null;
    if (this.snapshotPlugin?.proseSnapshotSheetModal === this) this.snapshotPlugin.proseSnapshotSheetModal = null;
  }

  onEscapeKey(event) {
    event?.preventDefault?.();
    this.close();
    return false;
  }

  snapshotCloseKind(event) {
    try {
      if (typeof bobCardCloseKey === "function") {
        const kind = bobCardCloseKey(event);
        if (kind) return kind;
      }
    } catch (_) {}
    if (event?.key === "Escape") return "escape";
    if (event?.ctrlKey && event.key === "[") return "ctrl-bracket";
    if (event?.shiftKey && event?.key === "Enter") return null;
    if (event?.key === "q" && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const target = event.target;
      if (!target?.closest?.("input,select,textarea,[contenteditable='true']")) return "q";
    }
    return null;
  }

  snapshotHandleKeydown(event) {
    const closeKind = this.snapshotCloseKind(event);
    if (closeKind) {
      event.preventDefault?.();
      event.stopPropagation?.();
      this.close();
      return true;
    }
    const target = event?.target;
    const inLabel = Boolean(target?.closest?.("input,select,textarea,[contenteditable='true']"));
    if (event.key === "Enter" && (event.shiftKey || !inLabel)) {
      if (event.shiftKey && inLabel) {
        event.preventDefault?.();
        void this.snapshotSubmit(false);
        return true;
      }
      if (!inLabel) {
        event.preventDefault?.();
        void this.snapshotSubmit(false);
        return true;
      }
    }
    return false;
  }

  snapshotViewModel() {
    return proseSnapshotSheetPreviewState(this.snapshotPreview);
  }

  snapshotPaint() {
    const host = this.contentEl;
    const doc = host?.ownerDocument;
    if (!host || !doc) return false;
    host.empty?.();
    while (!host.empty && host.firstChild) host.removeChild(host.firstChild);
    const model = this.snapshotViewModel();
    const shell = proseSnapshotSheetEl(doc, "section", "bob-prose-snapshot-create-content");
    const header = proseSnapshotSheetEl(doc, "header", "bob-prose-snapshot-create-header");
    header.appendChild(proseSnapshotSheetEl(doc, "h2", "bob-prose-snapshot-create-title", "📸 Snapshot"));
    const noteName = this.snapshotPath.split("/").pop() || this.snapshotPath;
    header.appendChild(proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-note", noteName));
    shell.appendChild(header);

    const labelRow = proseSnapshotSheetEl(doc, "label", "bob-prose-snapshot-create-label-row");
    labelRow.appendChild(proseSnapshotSheetEl(doc, "span", "", "Label"));
    this.snapshotLabelInput = doc.createElement("input");
    this.snapshotLabelInput.type = "text";
    this.snapshotLabelInput.placeholder = "Optional. What is this version?";
    this.snapshotLabelInput.value = this.snapshotLabel;
    this.snapshotLabelInput.setAttribute("aria-label", "Snapshot label");
    this.snapshotLabelInput.addEventListener("input", () => {
      this.snapshotLabel = this.snapshotLabelInput.value;
    });
    this.snapshotLabelInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault?.();
        event.stopPropagation?.();
        void this.snapshotSubmit(true);
      }
    });
    labelRow.appendChild(this.snapshotLabelInput);
    shell.appendChild(labelRow);

    const meta = proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-meta");
    meta.appendChild(proseSnapshotSheetEl(doc, "span", "", model.headline || ""));
    if (model.taskNote) {
      this.snapshotTaskRow = proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-task");
      this.snapshotTaskRow.appendChild(proseSnapshotSheetEl(doc, "span", "", "Task goes to "));
      const taskName = doc.createElement("strong");
      taskName.textContent = model.taskNote.split("/").pop() || model.taskNote;
      taskName.title = model.taskNote;
      this.snapshotTaskRow.appendChild(taskName);
      const change = proseSnapshotSheetEl(doc, "button", "bob-prose-snapshot-create-change", "change");
      change.type = "button";
      change.addEventListener("click", () => this.snapshotPickParent());
      this.snapshotTaskRow.appendChild(change);
      meta.appendChild(this.snapshotTaskRow);
    }
    if (model.kind === "unchanged") {
      meta.appendChild(proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-unchanged", model.headline));
    }
    const unread = proseSnapshotSheetUnreadLine(this.snapshotPreview?.json?.snapshots || this.snapshotPreview);
    if (unread) meta.appendChild(proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-unread", unread));
    shell.appendChild(meta);

    const actions = proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-actions");
    this.snapshotPrimaryButton = proseSnapshotSheetEl(doc, "button", "bob-prose-snapshot-create-primary", "");
    this.snapshotPrimaryButton.type = "button";
    this.snapshotSecondaryButton = proseSnapshotSheetEl(doc, "button", "bob-prose-snapshot-create-secondary", "");
    this.snapshotSecondaryButton.type = "button";
    if (model.kind === "unchanged") {
      this.snapshotPrimaryButton.textContent = model.primary || "Create reading task";
      this.snapshotPrimaryButton.disabled = false;
      this.snapshotPrimaryButton.addEventListener("click", () => {
        void this.snapshotSubmit(false);
      });
      this.snapshotSecondaryButton.textContent = "Markdown only";
      this.snapshotSecondaryButton.disabled = true;
      this.snapshotSecondaryButton.title = "Nothing new to keep";
      const hint = proseSnapshotSheetEl(doc, "div", "bob-prose-snapshot-create-hint", "Nothing new to keep");
      actions.appendChild(this.snapshotPrimaryButton);
      actions.appendChild(this.snapshotSecondaryButton);
      shell.appendChild(actions);
      shell.appendChild(hint);
    } else {
      this.snapshotPrimaryButton.innerHTML = "";
      this.snapshotPrimaryButton.appendChild(proseSnapshotSheetEl(doc, "span", "", "Snapshot + reading task ⏎"));
      const primaryDek = proseSnapshotSheetEl(doc, "small", "", "Keeps this text, prints a PDF, and adds a task to read it.");
      this.snapshotPrimaryButton.appendChild(primaryDek);
      this.snapshotPrimaryButton.addEventListener("click", () => {
        void this.snapshotSubmit(false);
      });
      this.snapshotSecondaryButton.innerHTML = "";
      this.snapshotSecondaryButton.appendChild(proseSnapshotSheetEl(doc, "span", "", "Markdown only ⇧⏎"));
      const secondaryDek = proseSnapshotSheetEl(doc, "small", "", "Keeps this text. No PDF, no task.");
      this.snapshotSecondaryButton.appendChild(secondaryDek);
      this.snapshotSecondaryButton.disabled = model.markdownOnlyEnabled === false;
      this.snapshotSecondaryButton.addEventListener("click", () => {
        void this.snapshotSubmit(true);
      });
      actions.appendChild(this.snapshotPrimaryButton);
      actions.appendChild(this.snapshotSecondaryButton);
      shell.appendChild(actions);
    }

    this.snapshotStatusEl = proseSnapshotSheetEl(doc, "p", "bob-prose-snapshot-create-status");
    this.snapshotStatusEl.setAttribute("role", "status");
    shell.appendChild(this.snapshotStatusEl);
    this.snapshotBodyEl = shell;
    host.appendChild(shell);
    return true;
  }

  snapshotNotice(text, timeout = 5000) {
    try {
      new Notice(String(text), timeout);
    } catch (_) {}
  }

  snapshotSetStatus(text) {
    if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = String(text || "");
  }

  snapshotPickParent() {
    try {
      if (typeof this.snapshotPlugin?.openRefReparentPicker === "function") {
        void this.snapshotPlugin.openRefReparentPicker({ path: this.snapshotPath }).then((picked) => {
          if (picked && typeof picked.note === "string" && picked.note.trim()) {
            this.snapshotParent = picked.note.trim();
            this.snapshotPaint();
          }
        });
        return;
      }
    } catch (_) {}
    this.snapshotNotice("The area and project picker is unavailable here.");
  }

  async snapshotSubmit(markdownOnly) {
    if (this.snapshotWriting) return { ok: false, code: "busy" };
    const request = ++this.snapshotRequest;
    const labelCheck = (() => {
      try {
        if (typeof proseSnapshotLabelValid === "function") return null;
      } catch (_) {}
      return null;
    })();
    void labelCheck;
    this.snapshotLabel = this.snapshotLabelInput ? this.snapshotLabelInput.value : this.snapshotLabel;
    if (/\r|\n/.test(this.snapshotLabel) || this.snapshotLabel.trim().length > 140) {
      this.snapshotSetStatus("Label must be one line of at most 140 characters.");
      return { ok: false, code: "bad-label" };
    }
    const { api } = this.snapshotProseApi();
    if (!api) {
      this.snapshotSetStatus("Snapshots need an updated Bob Prose plugin.");
      return { ok: false, code: "needs-bob-prose" };
    }
    this.snapshotWriting = true;
    this.snapshotKeptToast = false;
    if (this.snapshotPrimaryButton) this.snapshotPrimaryButton.disabled = true;
    if (this.snapshotSecondaryButton) this.snapshotSecondaryButton.disabled = true;
    this.snapshotSetStatus(markdownOnly ? "Keeping this text…" : "Keeping this text, then printing…");
    const onKept = (kept) => {
      if (request !== this.snapshotRequest) return;
      const ordinal = kept && Number.isInteger(kept.ordinal) ? kept.ordinal : null;
      const label = ordinal ? `v${ordinal}` : "version";
      if (!this.snapshotKeptToast) {
        this.snapshotKeptToast = true;
        this.snapshotNotice(`${label} kept`);
      }
      this.snapshotSetStatus(`${label} kept · printing…`);
    };
    let result = null;
    try {
      result = await api.snapshotWrite(this.snapshotPath, {
        label: this.snapshotLabel.trim(),
        markdownOnly,
        parent: this.snapshotParent,
        onKept,
      });
    } catch (error) {
      result = { ok: false, code: "spawn-error", message: String((error && error.message) || error) };
    }
    if (request !== this.snapshotRequest) return result || { ok: false, code: "stale" };
    this.snapshotWriting = false;
    if (!result || result.ok !== true) {
      const toast = proseSnapshotSheetToastForResult(result);
      this.snapshotSetStatus((result && (result.message || result?.json?.error)) || "bob could not finish the snapshot.");
      this.snapshotNotice(toast.text === "version kept · reading copy failed" ? toast.text : `${toast.text}`, 8000);
      if (this.snapshotPrimaryButton) this.snapshotPrimaryButton.disabled = false;
      if (this.snapshotSecondaryButton) this.snapshotSecondaryButton.disabled = false;
      return result || { ok: false, code: "write-failed" };
    }
    const toast = proseSnapshotSheetToastForResult(result);
    if (!this.snapshotKeptToast && toast.kind !== "unchanged") this.snapshotNotice(proseSnapshotSheetToastForKept(result?.json?.version));
    if (toast.kind === "ready" || toast.kind === "kept" || toast.kind === "unchanged") {
      this.snapshotNotice(toast.text);
      try {
        this.snapshotPlugin?.scheduleProseNoteCardRefresh?.();
      } catch (_) {}
      this.close();
      return result;
    }
    this.snapshotNotice(toast.text, 8000);
    this.snapshotSetStatus(`${toast.text} — Retry prints the saved text.`);
    if (this.snapshotPrimaryButton) this.snapshotPrimaryButton.disabled = false;
    if (this.snapshotSecondaryButton) this.snapshotSecondaryButton.disabled = false;
    return { ...result, retryable: true };
  }

  async snapshotRetry(versionId) {
    const { api } = this.snapshotProseApi();
    if (!api) {
      this.snapshotSetStatus("Snapshots need an updated Bob Prose plugin.");
      return { ok: false, code: "needs-bob-prose" };
    }
    this.snapshotSetStatus("Retrying the saved text…");
    let result = null;
    try {
      result = await api.snapshotWrite(this.snapshotPath, { snapshotId: versionId, onKept: null });
    } catch (error) {
      result = { ok: false, code: "spawn-error", message: String((error && error.message) || error) };
    }
    const toast = proseSnapshotSheetToastForResult(result);
    this.snapshotNotice(toast.text, 8000);
    this.snapshotSetStatus(toast.text);
    try {
      this.snapshotPlugin?.scheduleProseNoteCardRefresh?.();
    } catch (_) {}
    return result;
  }
}

function proseSnapshotSheetResolve(plugin, options = {}) {
  const path = proseSnapshotSheetActivePath(plugin, options.path || "");
  if (!path) return null;
  return { path };
}
