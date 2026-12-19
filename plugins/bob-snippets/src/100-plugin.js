class BobSnippetsPlugin extends SnippetsPluginBase {
  syncStatusPillFromActiveView() {
    if (!this.statusPill) return;
    const workspace = this.app && this.app.workspace;
    let mdView = null;
    if (workspace && typeof workspace.getActiveViewOfType === "function" && SnippetsMarkdownView) {
      try {
        mdView = workspace.getActiveViewOfType(SnippetsMarkdownView);
      } catch (error) {
        mdView = null;
      }
    }
    if (mdView && typeof mdView.getMode === "function" && mdView.getMode() === "preview") {
      mdView = null;
    }
    const cmView = mdView && mdView.editor && mdView.editor.cm ? mdView.editor.cm : null;
    const vimState = cmView ? snippetsResolveVimState(cmView, this.app) : null;
    this.statusPill.syncFromView(cmView, undefined, { vimState });
  }

  async onload() {
    this._unloaded = false;
    this.settings = Object.assign({}, snippetsDefaultSettings());
    this.store = snippetsCreateStore({
      settings: this.settings,
      onChange: () => {
        this.snapshot = this.store.snapshot;
        this.status = this.store.status;
      },
    });
    this.snapshot = this.store.snapshot;
    this.status = this.store.status;

    this.cm6Extension = snippetsCreateCm6Extension({
      app: () => this.app,
      getSnapshot: () => (this.store ? this.store.snapshot : snippetsBuildFallbackSnapshot()),
      getSettings: () => this.settings || snippetsDefaultSettings(),
      onSessionStateChange: (view, sessionState, meta) => {
        if (this.statusPill) this.statusPill.syncFromView(view, sessionState, meta);
      },
    });

    this.statusPill = snippetsCreateStatusPill(this, {
      sessionField: this.cm6Extension ? this.cm6Extension.snippetSessionField : null,
      onClear: (view) => {
        if (this.cm6Extension) {
          this.cm6Extension.clearSession(view, { restoreFocus: true });
        }
      },
    });

    if (this.cm6Extension && typeof this.registerEditorExtension === "function") {
      this.registerEditorExtension(this.cm6Extension.extensions);
    }

    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
      this.registerEvent(workspace.on("active-leaf-change", () => this.syncStatusPillFromActiveView()));
      this.registerEvent(workspace.on("file-open", () => this.syncStatusPillFromActiveView()));
    }
    if (typeof window !== "undefined" && typeof this.registerDomEvent === "function") {
      this.registerDomEvent(window, "focus", () => {
        if (this.store && typeof this.store.checkOnFocus === "function") {
          this.store.checkOnFocus();
        }
      });
    }

    let stored = null;
    try {
      stored = typeof this.loadData === "function" ? await this.loadData() : null;
    } catch (error) {
      stored = null;
    }
    if (this._unloaded) return;
    if (stored && typeof stored === "object") {
      this.settings = Object.assign({}, snippetsDefaultSettings(), stored);
      if (this.store && typeof this.store.updateSettings === "function") {
        this.store.updateSettings(this.settings);
      }
    }

    const startRefresh = () => {
      if (this._unloaded || !this.store) return Promise.resolve();
      return Promise.resolve(snippetsStartStore(this.store)).then(() => {
        if (this._unloaded || !this.store) return;
        this.snapshot = this.store.snapshot;
        this.status = this.store.status;
      }).catch(() => {
        // Catalog reload is best-effort; the fallback snapshot stays live.
      });
    };

    if (workspace && typeof workspace.onLayoutReady === "function") {
      workspace.onLayoutReady(() => {
        void startRefresh();
      });
    } else {
      await startRefresh();
    }
  }

  onunload() {
    this._unloaded = true;
    try {
      if (this.store && typeof this.store.dispose === "function") this.store.dispose();
    } catch (error) {
      // Teardown is best-effort.
    }
    try {
      if (this.cm6Extension && typeof this.cm6Extension.dispose === "function") this.cm6Extension.dispose();
    } catch (error) {
      // Teardown is best-effort.
    }
    try {
      if (this.statusPill && typeof this.statusPill.destroy === "function") this.statusPill.destroy();
    } catch (error) {
      // Teardown is best-effort.
    }
  }
}
