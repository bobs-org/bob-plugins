class BobSaseSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.addClass("bob-sase-settings");
    new Setting(containerEl)
      .setName("Enable language server")
      .setDesc("Start SASE shortly after Obsidian opens, for help in task-owned SASE blocks. Desktop only.")
      .addToggle(toggle => toggle.setValue(plugin.settings.enabled)
        .onChange(enabled => plugin.configure({ enabled })));
    new Setting(containerEl)
      .setName("SASE executable")
      .setDesc("Absolute path to sase. Leave blank for automatic detection.")
      // bob-text: literal SASE executable path
      .addText(input => {
        input.setPlaceholder("~/.local/bin/sase").setValue(plugin.settings.sasePath);
        input.inputEl.addEventListener("change", () => plugin.configure({ sasePath: input.getValue().trim() }));
      });
  }
}

class BobSasePlugin extends Plugin {
  async onload() {
    const data = await this.loadData();
    this.settings = {
      enabled: data?.enabled !== false,
      sasePath: typeof data?.sasePath === "string" ? data.sasePath : "",
    };
    this.snapshots = new WeakMap();
    this.restoreSuggestions = saseGuardSuggestions(this);
    this.pending = new Map();
    this.readingCards = new Set();
    this.completions = new Set();
    this.registerMarkdownCodeBlockProcessor("sase", (source, el, ctx) =>
      saseReadingCard(this, source, el, ctx));
    this.api = Object.freeze({
      version: 1,
      fenceAt: (view, pos) => this.fenceAt(view, pos),
      isRecipeOpener: (view, line) => !!view?.state?.doc && this.snapshot(view.state.doc).openers.has(line),
      effectiveProject: (path, line) => this.documents?.effectiveProject(path, line) ?? null,
      isCompletionOpen: view => !!view?.state?.field?.(this.editor.popup, false)?.open,
      recipes: Object.freeze({
        version: 1,
        paint: sasePaintRecipe,
        check: (text, options) => saseCheckRecipe(this, text, options),
      }),
    });
    this.editor = saseEditorExtensions(this);
    this.registerEditorExtension(this.editor.extension);
    this.addCommand({
      id: "show-hover",
      name: "Show documentation at cursor",
      editorCheckCallback: (checking, editor) => {
        const view = editor.cm;
        const pos = view?.state.selection.main.head;
        if (!view || !saseDocument(this, saseEditorPath(view.state), this.fenceAt(view, pos))) return false;
        if (!checking) {
          saseHover(this, view, pos).then(card => {
            if (card && view.state.selection.main.head === pos) {
              view.dispatch({ effects: this.editor.show.of(card) });
            }
          });
        }
        return true;
      },
    });
    this.addCommand({
      id: "quick-fix",
      name: "Show quick fixes at cursor",
      editorCheckCallback: (checking, editor) => {
        const view = editor.cm;
        if (!view || view.state.readOnly) return false;
        const pos = view.state.selection.main.head;
        const fence = this.fenceAt(view, pos);
        const document = saseDocument(this, saseEditorPath(view.state), fence);
        if (!document || !saseIssuesAt(fence, document.diagnostics, pos).length) return false;
        return checking || !!view.plugin(this.editor.assist)?.fix(pos);
      },
    });
    this.addSettingTab(new BobSaseSettings(this.app, this));
    const { workspace, vault } = this.app;
    workspace.onLayoutReady(() => {
      this.refresh();
      this.warm();
    });
    for (const event of ["layout-change", "file-open", "active-leaf-change"]) {
      this.registerEvent(workspace.on(event, () => this.refresh()));
    }
    this.registerEvent(workspace.on("editor-change", (editor, info) => {
      if (info?.file) this.schedule(info.file.path, editor);
    }));
    this.registerEvent(workspace.on(SASE_TODOS_EVENT, () => this.schedulePaint(true)));
    this.registerEvent(vault.on("rename", () => this.refresh()));
    this.registerEvent(vault.on("modify", file => {
      if (this.documents?.notes.has(file.path)) this.schedule(file.path, null, true);
    }));
  }

  async configure(patch) {
    Object.assign(this.settings, patch);
    this.cancelScans();
    clearTimeout(this.warmTimer);
    this.documents?.shutdown();
    this.documents = undefined;
    this.resumeCompletions();
    this.schedulePaint(true);
    this.refresh();
    await this.saveData(this.settings);
  }

  // Cache by immutable Text, so Tab sees this exact transaction even before
  // the debounced server update. Selection changes need no workspace scans.
  snapshot(doc) {
    if (!this.snapshots.has(doc)) {
      const fences = saseFences(doc);
      this.snapshots.set(doc, { fences, openers: new Set(fences.map(f => f.openIndex)) });
    }
    return this.snapshots.get(doc);
  }

  fences(doc) {
    return typeof doc === "string" ? saseFences(doc) : this.snapshot(doc).fences;
  }

  fenceAt(view, pos) {
    const doc = view?.state?.doc ?? view?.editor?.cm?.state?.doc ?? view?.cm?.state?.doc;
    if (!doc) return null;
    return this.fences(doc).find(fence =>
      pos >= fence.from && pos <= fence.to && sasePosition(fence, pos) !== null) ?? null;
  }

  views(preferredEditor) {
    const views = new Map();
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      if (!view?.file) continue;
      const path = view.file.path;
      if (preferredEditor && views.get(path)?.editor === preferredEditor) continue;
      if (!views.has(path) || view.getMode?.() !== "preview") views.set(path, view);
    }
    return views;
  }

  // Scans also keep the cards' machine pills current, so they run with the
  // language server off. Only `scan` decides whether to start it.
  schedule(path, editor, refresh = false) {
    if (this.unloaded || Platform?.isMobile) return;
    const last = this.pending.get(path);
    clearTimeout(last?.timer);
    const job = { editor: editor || last?.editor, refresh: refresh || last?.refresh };
    job.timer = setTimeout(() => {
      this.pending.delete(path);
      // A pane may have switched notes during the debounce. Read only an
      // editor that still belongs to this path, never the saved event object.
      const view = this.views(job.editor).get(path);
      if (view) this.scan(path, view, job.refresh);
      else this.documents?.update(path, []);
    }, 80);
    this.pending.set(path, job);
  }

  refresh() {
    if (this.unloaded || Platform?.isMobile) return;
    clearTimeout(this.layoutTimer);
    this.layoutTimer = setTimeout(() => {
      const views = this.views();
      for (const path of this.documents?.notes.keys() ?? []) {
        if (!views.has(path)) this.documents.update(path, []);
      }
      for (const [path, view] of views) {
        if (!this.pending.has(path)) this.scan(path, view);
      }
    }, 0);
  }

  scan(path, view, refresh) {
    const source = view.getMode?.() === "preview" ? null : view.editor;
    const doc = source?.cm?.state?.doc ?? source?.getValue?.() ?? view.getViewData?.() ?? "";
    const fences = this.fences(doc);
    if (fences.length) this.refreshMachines();
    if (fences.length && this.settings.enabled) this.connect();
    this.documents?.update(path, fences, refresh);
  }

  // Read the machine list off the render path, so Live Preview paints never
  // touch node builtins. Only after the first recipe, like `saseRuntime` below,
  // and never on mobile: notes without recipes need no pill. Without a valid
  // list every pill goes, because a broken one would call each machine unknown.
  // Cards are painted before the first read, so a changed list repaints them
  // all, with or without a language server.
  refreshMachines() {
    if (Platform?.isMobile) return;
    const read = taskSaseMachinesRead();
    const machines = read && !read.invalid && read.machines.length ? read : null;
    if (JSON.stringify(machines) === JSON.stringify(this.saseMachines ?? null)) return;
    this.saseMachines = machines;
    this.schedulePaint(true);
  }

  // The first recipe and the warm start share one server. `undefined` means
  // nothing has asked for it yet, `null` that this host can't run it.
  connect() {
    if (this.documents === undefined) {
      const runtime = saseRuntime(this.settings, this.app.vault.adapter.getBasePath?.());
      const resume = () => this.resumeCompletions();
      this.documents = runtime ? new SaseDocuments(runtime, {
        onAnalysis: () => this.schedulePaint(),
        onSync: resume, onReady: resume, onLost: resume,
        giveUp: () => new Notice("Bob SASE stopped after repeated language server failures. Toggle it in settings to retry."),
      }) : null;
      if (!runtime) resume();
    }
    return this.documents;
  }

  // Take the cold start of a few seconds while nobody waits for it.
  warm(delay = 5000) {
    if (this.unloaded || !this.settings.enabled || Platform?.isMobile) return;
    clearTimeout(this.warmTimer);
    this.warmTimer = setTimeout(() => {
      // A recipe came first. It started the server or found none to start.
      if (this.documents !== undefined) return;
      if (this.connect()) this.documents.client.start(true);
      // Let the first recipe look again, in case sase is installed by then.
      else this.documents = undefined;
    }, delay);
  }

  get starting() {
    const client = this.documents?.client;
    return this.settings.enabled && !Platform?.isMobile && !this.unloaded &&
      this.documents !== null && !client?.ready && !client?.stopped;
  }

  // The server became ready, went away, or reopened a document. This can run
  // inside an editor update, so look at the open sessions once it finishes.
  resumeCompletions() {
    if (this.resuming) return;
    this.resuming = true;
    queueMicrotask(() => {
      this.resuming = false;
      if (this.unloaded) return;
      for (const completion of this.completions) completion.resume();
    });
  }

  // Coalesce replies for all the blocks in a note. Repaint split panes
  // together without touching their selection or scheduling another sync. One
  // `reset` reaches every editor, even when it joins a paint already waiting.
  schedulePaint(reset = false) {
    if (this.unloaded) return;
    this.paintReset ||= reset;
    if (this.paintTimer) return;
    this.paintTimer = setTimeout(() => {
      const everywhere = this.paintReset;
      this.paintTimer = null;
      this.paintReset = false;
      for (const paint of this.readingCards) paint();
      for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
        const cm = view?.editor?.cm;
        if (!cm?.dispatch || cm.destroyed || (!everywhere && !this.documents?.notes.has(view.file?.path))) continue;
        cm.dispatch({ effects: this.editor.refresh.of(null) });
      }
    }, 0);
  }

  cancelScans() {
    clearTimeout(this.paintTimer);
    this.paintTimer = null;
    this.paintReset = false;
    clearTimeout(this.layoutTimer);
    for (const job of this.pending.values()) clearTimeout(job.timer);
    this.pending.clear();
  }

  onunload() {
    this.unloaded = true;
    this.restoreSuggestions?.();
    this.readingCards.clear();
    this.cancelScans();
    clearTimeout(this.warmTimer);
    this.documents?.shutdown();
  }
}

module.exports = BobSasePlugin;
module.exports.helpers = {
  resolveSase, saseRuntime, taskSaseFences, saseFences, saseOffset, sasePosition,
  saseDecodeTokens, saseLexicalTokens, saseDiagnosticSpans, saseHighlights, saseHover,
  saseSnippet, saseEdits, saseCompletionEdits, saseQuickFixes, saseIssuesAt, saseCompletionKey,
  saseToken, saseRequestFor, saseKeyChoice, saseReplyApplies, saseRows, saseQueries, saseNarrow, saseChoose,
  saseWindow, saseLabelParts, saseDocLines, saseKind,
  saseCardBadges, saseCardData, saseRenderCard, saseCardBody, saseSameCard, saseTodos, saseCardFold, saseCardOffset, saseMatchesDigest, saseReadingIndex,
  saseUri, saseProject, taskSaseOwnerArmed, taskSaseMachinesNormalize, taskSaseMachinePillFor,
  taskSaseMachinesRead, taskSaseMachinePill, taskSaseMachineTitle, SaseFrames, SaseRpc, SaseClient, SaseDocuments,
};
