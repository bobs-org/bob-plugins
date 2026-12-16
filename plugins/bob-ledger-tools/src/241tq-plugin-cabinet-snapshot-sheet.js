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
    this.snapshotView = "full";
    this.snapshotDiffCache = { since: null, in: null };
    this.snapshotRequest = 0;
    this.snapshotKeyHandler = null;
    this.snapshotBodyEl = null;
    this.snapshotStatusEl = null;
    this.snapshotCopyButton = null;
    this.snapshotOlderButton = null;
    this.snapshotNewerButton = null;
    this.snapshotViewButtons = null;
    this.snapshotRenderOwner = null;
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
      this.contentEl?.classList?.add?.("bob-prose-snapshot-sheet");
    } catch (_) {}
    this.snapshotPaint();
    this.snapshotKeyHandler = (event) => this.snapshotHandleKeydown(event);
    try { this.contentEl?.addEventListener?.("keydown", this.snapshotKeyHandler); } catch (_) {}
    // Obsidian focuses the first button once onOpen returns. Take it back.
    setTimeout(() => { try { this.contentEl?.querySelector?.(".bob-prose-snapshot-sheet-content")?.focus?.(); } catch (_) {} }, 0);
  }

  onClose() {
    this.snapshotRequest += 1;
    this.snapshotReleaseRender();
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
    if (event.key === "Tab") {
      event.preventDefault?.();
      this.snapshotCycleView(event.shiftKey ? -1 : 1);
      return true;
    }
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

  snapshotAvailableViews() {
    const api = this.snapshotPlugin?.proseNoteCardProviderApi?.();
    if (api && typeof api.diffSnapshot === "function") return CABINET_SNAPSHOTS_DIFF_VIEWS.slice();
    return ["full"];
  }

  snapshotCycleView(direction) {
    const views = this.snapshotAvailableViews();
    const index = Math.max(0, views.indexOf(this.snapshotView));
    const next = views[(index + direction + views.length) % views.length];
    return this.snapshotSetView(next);
  }

  snapshotSetView(view) {
    const views = this.snapshotAvailableViews();
    if (!views.includes(view)) return false;
    this.snapshotView = view;
    this.snapshotSyncViewButtons();
    if (this.snapshotBodyEl) {
      const version = this.snapshotCurrentVersion();
      this.snapshotBodyEl.setAttribute("aria-label", this.snapshotViewLabel(version));
    }
    void this.snapshotLoadCurrentView();
    return true;
  }

  snapshotViewLabel(version) {
    const ordinal = version?.ordinal ?? "";
    if (this.snapshotView === "since") return `Changes since version ${ordinal}`;
    if (this.snapshotView === "in") return `Changes in version ${ordinal}`;
    return `Full text, version ${ordinal}`;
  }

  snapshotSyncViewButtons() {
    const views = this.snapshotAvailableViews();
    for (const [name, button] of Object.entries(this.snapshotViewButtons || {})) {
      if (!button) continue;
      const active = name === this.snapshotView;
      if (active) button.classList?.add?.("is-active");
      else button.classList?.remove?.("is-active");
      button.setAttribute("aria-pressed", active ? "true" : "false");
      if (views.includes(name)) button.removeAttribute?.("hidden");
      else button.setAttribute?.("hidden", "hidden");
    }
  }

  snapshotStep(direction) {
    const versions = this.snapshotData?.versions || [];
    for (let index = this.snapshotVersionIndex + direction; index >= 0 && index < versions.length; index += direction) {
      if (versions[index]?.text === "not_kept") continue;
      this.snapshotVersionIndex = index;
      this.snapshotText = null;
      this.snapshotDiffCache = { since: null, in: null };
      this.snapshotPaint();
      return true;
    }
    return false;
  }

  // Header and view hooks. A note sheet (241tqb) overrides them; a prose
  // version reads as its words and its one reading copy.
  snapshotHeaderKicker() {
    return null;
  }

  snapshotHeaderMeta(doc, version) {
    const metadata = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-sheet-meta");
    metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", cabinetSnapshotsDateLabel(version.captured)));
    metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "", cabinetSnapshotsWordCount(version.words)));
    if (version.label) metadata.appendChild(cabinetSnapshotsSheetEl(doc, "span", "bob-prose-snapshot-label", version.label));
    return metadata;
  }

  snapshotHeaderChips(doc, header, version) {
    const referencePath = cabinetSnapshotsReferencePath(version);
    const badge = cabinetSnapshotsChip(this.snapshotPlugin, version, this.snapshotPath);
    const chip = cabinetSnapshotsSheetEl(doc, referencePath ? "button" : "span", "bob-prose-snapshot-sheet-chip", badge.label);
    chip.title = badge.title;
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
  }

  snapshotViewSpecs() {
    return [
      ["full", "Full text", "Full text (Tab)"],
      ["since", "Changes since", "Changes since this version (Tab)"],
      ["in", "Changes in", "Changes in this version (Tab)"],
    ];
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
    const kicker = this.snapshotHeaderKicker(doc, version);
    if (kicker) identity.appendChild(kicker);
    const title = cabinetSnapshotsSheetEl(doc, "h2", "bob-prose-snapshot-sheet-title", `v${version.ordinal}`);
    identity.appendChild(title);
    identity.appendChild(this.snapshotHeaderMeta(doc, version));
    header.appendChild(identity);
    this.snapshotHeaderChips(doc, header, version);
    shell.appendChild(header);

    const controls = cabinetSnapshotsSheetEl(doc, "nav", "bob-prose-snapshot-sheet-controls");
    controls.setAttribute("aria-label", "Version controls");
    this.snapshotViewButtons = {};
    const views = this.snapshotAvailableViews();
    for (const [name, label, aria] of this.snapshotViewSpecs()) {
      const button = cabinetSnapshotsSheetEl(doc, "button", "bob-prose-snapshot-view", label);
      button.type = "button";
      button.setAttribute("data-snapshot-view", name);
      button.setAttribute("aria-label", aria);
      if (!views.includes(name)) button.setAttribute("hidden", "hidden");
      button.addEventListener("click", () => this.snapshotSetView(name));
      this.snapshotViewButtons[name] = button;
      controls.appendChild(button);
    }
    this.snapshotSyncViewButtons();

    this.snapshotOlderButton = cabinetSnapshotsSheetEl(doc, "button", "bob-prose-snapshot-step", "← Older");
    this.snapshotOlderButton.type = "button";
    this.snapshotOlderButton.setAttribute("aria-label", "Older version ([)");
    this.snapshotOlderButton.disabled = !this.snapshotCanStep(-1);
    this.snapshotOlderButton.addEventListener("click", () => this.snapshotStep(-1));
    controls.appendChild(this.snapshotOlderButton);
    this.snapshotNewerButton = cabinetSnapshotsSheetEl(doc, "button", "", "Newer →");
    this.snapshotNewerButton.type = "button";
    this.snapshotNewerButton.setAttribute("aria-label", "Newer version (])");
    this.snapshotNewerButton.disabled = !this.snapshotCanStep(1);
    this.snapshotNewerButton.addEventListener("click", () => this.snapshotStep(1));
    controls.appendChild(this.snapshotNewerButton);

    this.snapshotCopyButton = cabinetSnapshotsSheetEl(doc, "button", "bob-prose-snapshot-copy", "Copy Markdown");
    this.snapshotCopyButton.type = "button";
    this.snapshotCopyButton.setAttribute("aria-label", "Copy Markdown (y)");
    this.snapshotCopyButton.disabled = version.text !== "kept";
    this.snapshotCopyButton.addEventListener("click", () => { void this.snapshotCopyMarkdown(); });
    controls.appendChild(this.snapshotCopyButton);

    shell.appendChild(controls);

    this.snapshotStatusEl = cabinetSnapshotsSheetEl(doc, "p", "bob-prose-snapshot-sheet-status", "Loading saved Markdown…");
    this.snapshotStatusEl.setAttribute("role", "status");
    shell.appendChild(this.snapshotStatusEl);
    this.snapshotBodyEl = cabinetSnapshotsSheetEl(doc, "div", `bob-prose-snapshot-sheet-body ${this.snapshotReadingClasses()}`.trim());
    this.snapshotBodyEl.setAttribute("aria-label", this.snapshotViewLabel(version));
    shell.appendChild(this.snapshotBodyEl);
    // Painting replaces the focused control, so the sheet takes focus back. Its
    // keys stay live from the first paint through every step.
    shell.setAttribute("tabindex", "-1");
    host.appendChild(shell);
    try { shell.focus?.(); } catch (_) {}
    void this.snapshotLoadCurrentView();
    return true;
  }

  snapshotLoadCurrentView() {
    if (this.snapshotView === "full") return this.snapshotLoadText();
    return this.snapshotLoadDiff(this.snapshotView);
  }

  async snapshotLoadText() {
    const version = this.snapshotCurrentVersion();
    if (!version || version.text === "damaged") {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Bob marked this saved text as damaged.";
      return { ok: false, code: "damaged" };
    }
    if (typeof this.snapshotText === "string") {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "";
      await this.snapshotRenderMarkdown(this.snapshotText);
      return { ok: true, text: this.snapshotText };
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
      await this.snapshotRenderMarkdown(result.text);
      return result;
    } catch (error) {
      if (request !== this.snapshotRequest) return { ok: false, code: "stale" };
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = String(error?.message || "Bob could not read this saved version.");
      return { ok: false, code: "snapshot-read-failed" };
    }
  }

  async snapshotLoadDiff(view) {
    const version = this.snapshotCurrentVersion();
    const previous = cabinetSnapshotsPreviousVersion(this.snapshotData, version);
    const blocked = cabinetSnapshotsDiffUnavailable(view, version, previous);
    if (blocked) {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = blocked;
      if (this.snapshotBodyEl) {
        this.snapshotBodyEl.empty?.();
        while (!this.snapshotBodyEl.empty && this.snapshotBodyEl.firstChild) {
          this.snapshotBodyEl.removeChild(this.snapshotBodyEl.firstChild);
        }
      }
      return { ok: false, code: "unavailable" };
    }
    const cached = this.snapshotDiffCache[view];
    if (view === "in" && cached?.diff) {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "";
      cabinetSnapshotsRenderDiff(
        this.snapshotBodyEl?.ownerDocument, this.snapshotBodyEl, cached.diff,
        cabinetSnapshotsDiffEmptyMessage(view),
      );
      return { ok: true, report: cached.diff };
    }
    const api = this.snapshotPlugin?.proseNoteCardProviderApi?.();
    if (!api || typeof api.diffSnapshot !== "function") {
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Comparing versions needs an updated Bob Prose plugin.";
      return { ok: false, code: "unavailable" };
    }
    const request = ++this.snapshotRequest;
    if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Loading comparison…";
    try {
      let options;
      let buffer = null;
      if (view === "since") {
        buffer = await cabinetSnapshotsLiveBuffer(this.snapshotPlugin, this.snapshotPath);
        if (typeof buffer !== "string") {
          if (request !== this.snapshotRequest) return { ok: false, code: "stale" };
          if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Bob could not read the live note.";
          return { ok: false, code: "live-unreadable" };
        }
        if (cached?.buffer === buffer && cached.diff) {
          if (request !== this.snapshotRequest) return { ok: false, code: "stale" };
          if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "";
          cabinetSnapshotsRenderDiff(
            this.snapshotBodyEl?.ownerDocument, this.snapshotBodyEl, cached.diff,
            cabinetSnapshotsDiffEmptyMessage(view),
          );
          return { ok: true, report: cached.diff };
        }
        options = { from: version.id, stdin: buffer };
      } else {
        options = { from: previous.id, to: version.id };
      }
      const result = await api.diffSnapshot(this.snapshotPath, options);
      if (request !== this.snapshotRequest || this.snapshotPlugin?.proseSnapshotVersionModal !== this) {
        return result;
      }
      if (!result || result.ok !== true) {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = result?.message || "Bob could not compare these versions.";
        return result || { ok: false, code: "bad-result" };
      }
      const diff = cabinetSnapshotsDecodeDiff(result.report);
      if (!diff) {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Bob returned an incomplete comparison.";
        return { ok: false, code: "bad-shape" };
      }
      this.snapshotDiffCache[view] = view === "since" ? { buffer, diff } : { diff };
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "";
      cabinetSnapshotsRenderDiff(
        this.snapshotBodyEl?.ownerDocument, this.snapshotBodyEl, diff,
        cabinetSnapshotsDiffEmptyMessage(view),
      );
      return { ok: true, report: diff };
    } catch (error) {
      if (request !== this.snapshotRequest) return { ok: false, code: "stale" };
      if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = String(error?.message || "Bob could not compare these versions.");
      return { ok: false, code: "diff-failed" };
    }
  }

  // Renders into a fresh node, then swaps it in: a slow render of one version
  // can't land under another, and a failed one can't leave half a page.
  async snapshotRenderMarkdown(markdown) {
    const body = this.snapshotBodyEl;
    if (!body) return false;
    const doc = body.ownerDocument;
    let page = cabinetSnapshotsSheetEl(doc, "div", "bob-prose-snapshot-page markdown-rendered");
    this.snapshotReleaseRender();
    try {
      const { Component, MarkdownRenderer: renderer } = require("obsidian");
      const owner = new Component();
      this.snapshotRenderOwner = owner;
      owner.load();
      await renderer.render(this.app, markdown, page, this.snapshotPath, owner);
      if (this.snapshotRenderOwner !== owner || this.snapshotView !== "full") return false;
    } catch (_) {
      page = cabinetSnapshotsSheetEl(doc, "pre", "bob-prose-snapshot-source", markdown);
    }
    if (this.snapshotBodyEl !== body) return false;
    while (body.firstChild) body.removeChild(body.firstChild);
    body.appendChild(page);
    return true;
  }

  // Bob Prose marks an open prose note with its reading look. Wear the same.
  snapshotReadingClasses() {
    try {
      const leaves = this.app?.workspace?.getLeavesOfType?.("markdown") || [];
      const root = leaves.find((leaf) => leaf?.view?.file?.path === this.snapshotPath)?.view?.containerEl;
      return ["bob-article", "bob-article-serif"]
        .filter((name) => root?.classList?.contains?.(name) || root?.querySelector?.(`.${name}`)).join(" ");
    } catch (_) {
      return "";
    }
  }

  snapshotReleaseRender() {
    const owner = this.snapshotRenderOwner;
    this.snapshotRenderOwner = null;
    try { owner?.unload?.(); } catch (_) {}
  }

  // The comparison views never need the source, so fetch it when asked.
  async snapshotSourceText() {
    if (typeof this.snapshotText === "string") return this.snapshotText;
    const version = this.snapshotCurrentVersion();
    const api = this.snapshotPlugin?.proseNoteCardProviderApi?.();
    if (version?.text !== "kept" || typeof api?.printSnapshot !== "function") return null;
    const result = await api.printSnapshot(this.snapshotPath, version.id);
    if (result?.ok !== true || typeof result.text !== "string") return null;
    if (this.snapshotCurrentVersion() === version) this.snapshotText = result.text;
    return result.text;
  }

  async snapshotCopyMarkdown() {
    try {
      const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== "function") {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Clipboard is unavailable.";
        return false;
      }
      const source = await this.snapshotSourceText();
      if (source === null) {
        if (this.snapshotStatusEl) this.snapshotStatusEl.textContent = "Bob could not read this saved version.";
        return false;
      }
      await clipboard.writeText(source);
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
