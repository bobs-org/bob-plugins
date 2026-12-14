// Read-only sheet for one saved prose version. It asks Bob Prose for the
// verified Markdown only when the sheet opens or changes versions.
function cabinetSnapshotsSheetEl(doc, tag, cls, text = "") {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function cabinetSnapshotsOpenReference(plugin, path, sourcePath, event = null) {
  try {
    if (!path || typeof plugin?.homeCardOpenPath !== "function") return false;
    void plugin.homeCardOpenPath(path, sourcePath, event);
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetSnapshotsModalBase() {
  if (typeof Modal === "function") return Modal;
  return class SnapshotModalFallback {
    constructor(app) { this.app = app; }
  };
}

class ProseSnapshotVersionModal extends cabinetSnapshotsModalBase() {
  constructor(app, settings = {}) {
    super(app);
    this.snapshotPlugin = settings.plugin || null;
    this.snapshotPath = cabinetSnapshotsPath(settings.path);
    this.snapshotData = settings.data || null;
    this.snapshotVersionId = String(settings.versionId || "");
    this.snapshotVersionIndex = Math.max(0, (this.snapshotData?.versions || []).findIndex((version) => version.id === this.snapshotVersionId));
    this.snapshotText = null;
    this.snapshotRequest = 0;
    this.snapshotKeyHandler = null;
    this.snapshotBodyEl = null;
    this.snapshotStatusEl = null;
    this.snapshotCopyButton = null;
    this.snapshotOlderButton = null;
    this.snapshotNewerButton = null;
  }

  snapshotCurrentVersion() {
    return this.snapshotData?.versions?.[this.snapshotVersionIndex] || null;
  }

  snapshotCanStep(direction) {
    const versions = this.snapshotData?.versions || [];
    for (let index = this.snapshotVersionIndex + direction; index >= 0 && index < versions.length; index += direction) {
      if (versions[index]?.text !== "not_kept") return true;
    }
    return false;
  }

  onOpen() {
    try {
      this.modalEl?.classList?.add?.("bob-prose-snapshot-modal");
      if (this.modalEl?.style) {
        this.modalEl.style.width = "min(76rem, calc(100vw - 2rem))";
        this.modalEl.style.maxWidth = "calc(100vw - 2rem)";
      }
      this.contentEl?.classList?.add?.("bob-prose-snapshot-sheet");
    } catch (_) {}
    this.snapshotPaint();
    this.snapshotKeyHandler = (event) => this.snapshotHandleKeydown(event);
    try { this.contentEl?.addEventListener?.("keydown", this.snapshotKeyHandler); } catch (_) {}
    void this.snapshotLoadText();
  }

  onClose() {
    this.snapshotRequest += 1;
    try { this.contentEl?.removeEventListener?.("keydown", this.snapshotKeyHandler); } catch (_) {}
    this.snapshotKeyHandler = null;
    if (this.snapshotPlugin?.proseSnapshotVersionModal === this) this.snapshotPlugin.proseSnapshotVersionModal = null;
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
    if (target?.closest?.("input,select,textarea,[contenteditable='true']")) return false;
    if (event.key === "[") {
      event.preventDefault?.();
      this.snapshotStep(-1);
      return true;
    }
    if (event.key === "]") {
      event.preventDefault?.();
      this.snapshotStep(1);
      return true;
    }
    if (event.key?.toLowerCase?.() === "y") {
      event.preventDefault?.();
      void this.snapshotCopyMarkdown();
      return true;
    }
    return false;
  }

  snapshotStep(direction) {
    const versions = this.snapshotData?.versions || [];
    for (let index = this.snapshotVersionIndex + direction; index >= 0 && index < versions.length; index += direction) {
      if (versions[index]?.text === "not_kept") continue;
      this.snapshotVersionIndex = index;
      this.snapshotText = null;
      this.snapshotPaint();
      void this.snapshotLoadText();
      return true;
    }
    return false;
  }

  snapshotPaint() {
    const host = this.contentEl;
    const doc = host?.ownerDocument;
    if (!host || !doc) return false;
    host.empty?.();
    while (!host.empty && host.firstChild) host.removeChild(host.firstChild);
    const version = this.snapshotCurrentVersion();
    if (!version) return false;
    const shell = cabinetSnapshotsSheetEl(doc, "section", "bob-prose-snapshot-sheet-content");
    const header = cabinetSnapshotsSheetEl(doc, "header", "bob-prose-snapshot-sheet-header");
    const identity = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-sheet-identity");
    const title = cabinetSnapshotsSheetEl(doc, "h2", "bob-prose-snapshot-sheet-title", `v${version.ordinal}`);
    identity.appendChild(title);
    const metadata = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-sheet-meta");
    metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", cabinetSnapshotsDateLabel(version.captured)));
    metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", cabinetSnapshotsWordCount(version.words)));
    if (version.label) metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-label", version.label));
    identity.appendChild(metadata);
    header.appendChild(identity);

    const referencePath = cabinetSnapshotsReferencePath(version);
    const chip = cabinetSnapshotsSheetEl(doc, referencePath ? "button" : "span", "bob-prose-snapshot-sheet-chip", cabinetSnapshotsChip(this.snapshotPlugin, version).label);
    chip.title = cabinetSnapshotsChip(this.snapshotPlugin, version).title;
    if (referencePath) {
      chip.type = "button";
      chip.setAttribute("aria-label", `Open reading copy: ${chip.textContent}`);
      chip.addEventListener("click", (event) => {
        event.preventDefault?.();
        cabinetSnapshotsOpenReference(this.snapshotPlugin, referencePath, this.snapshotPath, event);
        this.close();
      });
    }
    header.appendChild(chip);
    shell.appendChild(header);

    const controls = cabinetSnapshotsSheetEl(doc, "nav", "bob-prose-snapshot-sheet-controls");
    controls.setAttribute("aria-label", "Version controls");
    this.snapshotOlderButton = cabinetSnapshotsSheetEl(doc, "button", "", "← Older");
    this.snapshotOlderButton.type = "button";
    this.snapshotOlderButton.setAttribute("aria-label", "Older version ([)");
    this.snapshotOlderButton.disabled = !this.snapshotCanStep(-1);
    this.snapshotOlderButton.addEventListener("click", () => this.snapshotStep(-1));
    controls.appendChild(this.snapshotOlderButton);

    const fullText = cabinetSnapshotsSheetEl(doc, "button", "is-active", "Full text");
    fullText.type = "button";
    fullText.setAttribute("aria-pressed", "true");
    fullText.disabled = true;
    controls.appendChild(fullText);

    this.snapshotNewerButton = cabinetSnapshotsSheetEl(doc, "button", "", "Newer →");
    this.snapshotNewerButton.type = "button";
    this.snapshotNewerButton.setAttribute("aria-label", "Newer version (])");
    this.snapshotNewerButton.disabled = !this.snapshotCanStep(1);
    this.snapshotNewerButton.addEventListener("click", () => this.snapshotStep(1));
    controls.appendChild(this.snapshotNewerButton);

    this.snapshotCopyButton = cabinetSnapshotsSheetEl(doc, "button", "bob-prose-snapshot-copy", "Copy Markdown");
    this.snapshotCopyButton.type = "button";
    this.snapshotCopyButton.setAttribute("aria-label", "Copy Markdown (y)");
    this.snapshotCopyButton.disabled = this.snapshotText === null;
    this.snapshotCopyButton.addEventListener("click", () => { void this.snapshotCopyMarkdown(); });
    controls.appendChild(this.snapshotCopyButton);

    const close = cabinetSnapshotsSheetEl(doc, "button", "bob-prose-snapshot-close", "Close");
    close.type = "button";
    close.setAttribute("aria-label", "Close version sheet (Esc)");
    close.addEventListener("click", () => this.close());
    controls.appendChild(close);
    shell.appendChild(controls);

    this.snapshotStatusEl = cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-sheet-status", "Loading saved Markdown…");
    this.snapshotStatusEl.setAttribute("role", "status");
    shell.appendChild(this.snapshotStatusEl);
    this.snapshotBodyEl = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-sheet-body");
    this.snapshotBodyEl.setAttribute("aria-label", `Full text, version ${version.ordinal}`);
    shell.appendChild(this.snapshotBodyEl);
    host.appendChild(shell);
    return true;
  }

  async snapshotLoadText() {
    const version = this.snapshotCurrentVersion();
    if (!version || version.text === "damaged") {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Bob marked this saved text as damaged.";
      return { ok: false, code: "damaged" };
    }
    const api = this.snapshotPlugin?.proseNoteCardProviderApi?.();
    if (!api || typeof api.printSnapshot !== "function") {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Reading saved text needs an updated Bob Prose plugin.";
      return { ok: false, code: "unavailable" };
    }
    const request = ++this.snapshotRequest;
    if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Loading saved Markdown…";
    try {
      const result = await api.printSnapshot(this.snapshotPath, version.id);
      if (request !== this.snapshotRequest || this.snapshotPlugin?.proseSnapshotVersionModal !== this) return result;
      if (!result || result.ok !== true || typeof result.text !== "string") {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = result?.message || "Bob could not read this saved version.";
        return result || { ok: false, code: "bad-result" };
      }
      this.snapshotText = result.text;
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "";
      if (this.snapshotCopyButton) this.snapshotCopyButton.disabled = false;
      await this.snapshotRenderMarkdown(result.text);
      return result;
    } catch (error) {
      if (request !== this.snapshotRequest) return { ok: false, code: "stale" };
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = String(error?.message || "Bob could not read this saved version.");
      return { ok: false, code: "snapshot-read-failed" };
    }
  }

  async snapshotRenderMarkdown(markdown) {
    const body = this.snapshotBodyEl;
    if (!body) return false;
    body.empty?.();
    while (!body.empty && body.firstChild) body.removeChild(body.firstChild);
    try {
      const renderer = require("obsidian").MarkdownRenderer;
      if (renderer && typeof renderer.render === "function") {
        await renderer.render(this.app, markdown, body, this.snapshotPath, this);
        return true;
      }
      if (renderer && typeof renderer.renderMarkdown === "function") {
        await renderer.renderMarkdown(markdown, body, this.snapshotPath, this);
        return true;
      }
    } catch (_) {}
    const pre = cabinetSnapshotsSheetEl(body.ownerDocument, "pre", "bob-prose-snapshot-source", markdown);
    body.appendChild(pre);
    return true;
  }

  async snapshotCopyMarkdown() {
    if (typeof this.snapshotText !== "string") return false;
    try {
      const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== "function") {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Clipboard is unavailable.";
        return false;
      }
      await clipboard.writeText(this.snapshotText);
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Markdown copied.";
      return true;
    } catch (_) {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Could not copy Markdown.";
      return false;
    }
  }
}

function cabinetSnapshotsOpenVersion(plugin, path, data, version) {
  try {
    if (!plugin || !version) return false;
    const referencePath = cabinetSnapshotsReferencePath(version);
    if (version.text === "not_kept") return cabinetSnapshotsOpenReference(plugin, referencePath, path);
    try { plugin.proseSnapshotVersionModal?.close?.(); } catch (_) {}
    const modal = new ProseSnapshotVersionModal(plugin.app, { plugin, path, data, versionId: version.id });
    plugin.proseSnapshotVersionModal = modal;
    if (typeof modal.open === "function") modal.open();
    else modal.onOpen?.();
    return true;
  } catch (_) {
    return false;
  }
}
