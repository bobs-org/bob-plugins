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

  snippetsActiveMarkdownView() {
    const workspace = this.app && this.app.workspace;
    if (!workspace || typeof workspace.getActiveViewOfType !== "function" || !SnippetsMarkdownView) {
      return null;
    }
    try {
      const view = workspace.getActiveViewOfType(SnippetsMarkdownView);
      if (view && typeof view.getMode === "function" && view.getMode() === "preview") return null;
      return view || null;
    } catch (error) {
      return null;
    }
  }

  snippetsEditorText(editor) {
    if (!editor) return null;
    try {
      if (typeof editor.getValue === "function") return editor.getValue();
    } catch (error) {
      return null;
    }
    return null;
  }

  snippetsEditorSelectionOffsets(editor, docText) {
    const text = typeof docText === "string" ? docText : "";
    try {
      if (typeof editor.listSelections === "function") {
        const selections = editor.listSelections();
        if (Array.isArray(selections) && selections.length > 0) {
          const sel = selections[0];
          const anchor = sel && sel.anchor;
          const head = sel && sel.head;
          if (anchor && head && typeof editor.posToOffset === "function") {
            return {
              from: editor.posToOffset(anchor),
              to: editor.posToOffset(head),
            };
          }
        }
      }
      if (typeof editor.getCursor === "function" && typeof editor.posToOffset === "function") {
        const cursor = editor.getCursor();
        const offset = editor.posToOffset(cursor);
        return { from: offset, to: offset };
      }
    } catch (error) {
      // Fall through to caret-at-end.
    }
    return { from: text.length, to: text.length };
  }

  async updateSnippetSettings(patch) {
    if (!patch || typeof patch !== "object") return;
    const previous = this.settings || snippetsDefaultSettings();
    this.settings = snippetsSanitizeSettings({ ...previous, ...patch });
    const pathsChanged = previous.executablePath !== this.settings.executablePath ||
      previous.configPath !== this.settings.configPath;
    const hintsChanged = previous.showTabstopHints !== this.settings.showTabstopHints;
    if (this.store && typeof this.store.updateSettings === "function") {
      this.store.updateSettings(this.settings);
    }
    try {
      if (typeof this.saveData === "function") await this.saveData(this.settings);
    } catch (error) {
      // Settings persistence is best-effort.
    }
    if (this._unloaded) return;
    if (hintsChanged) {
      const views = new Set([this.snippetsActiveMarkdownView()?.editor?.cm]);
      for (const leaf of this.app?.workspace?.getLeavesOfType?.("markdown") || []) {
        views.add(leaf.view?.editor?.cm);
      }
      for (const view of views) {
        if (view) this.cm6Extension?.refreshView(view);
      }
      this.syncStatusPillFromActiveView();
    }
    if (pathsChanged && this.store) {
      this.store.startWatch();
      await this.reloadCatalog();
    }
  }

  async reloadCatalog(options = {}) {
    if (!this.store || typeof this.store.reload !== "function") return this.store;
    const result = await this.store.reload();
    this.snapshot = this.store.snapshot;
    this.status = this.store.status;
    if (options.notify && !this._unloaded && SnippetsNotice) {
      new SnippetsNotice(snippetsSettingsStatusText(this.snapshot, this.status), 2500);
    }
    return result;
  }

  async openSnippetsConfig() {
    let configPath = "";
    try {
      if (this.store && typeof this.store.resolveConfigPath === "function") {
        configPath = this.store.resolveConfigPath();
      } else {
        configPath = snippetsResolveConfigPath(this.settings && this.settings.configPath, {});
      }
    } catch (error) {
      configPath = "";
    }
    if (!configPath) {
      if (SnippetsNotice) {
        try {
          new SnippetsNotice("Snippets config path is unavailable.");
        } catch (error) {
          // Notice is best-effort.
        }
      }
      return null;
    }
    try {
      const electron = snippetsOptionalNodeModule("electron");
      const shell = electron && electron.shell;
      if (shell && typeof shell.openPath === "function") {
        await shell.openPath(configPath);
        return configPath;
      }
    } catch (error) {
      // Fall through to the vault-relative open attempt.
    }
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        await workspace.openLinkText(configPath, "", false);
        return configPath;
      }
    } catch (error) {
      // Opening is best-effort.
    }
    if (SnippetsNotice) {
      try {
        new SnippetsNotice(configPath);
      } catch (error) {
        // Notice is best-effort.
      }
    }
    return configPath;
  }

  snippetsCapturePickerOrigin() {
    const view = this.snippetsActiveMarkdownView();
    if (!view) return null;
    const editor = view.editor || null;
    const docText = this.snippetsEditorText(editor);
    if (typeof docText !== "string") return null;
    let filePath = "";
    try {
      if (view.file && typeof view.file.path === "string") filePath = view.file.path;
    } catch (error) {
      filePath = "";
    }
    const offsets = this.snippetsEditorSelectionOffsets(editor, docText);
    let sessionSnapshot = null;
    try {
      const cmView = editor && editor.cm ? editor.cm : null;
      if (cmView && cmView.state && this.cm6Extension && this.cm6Extension.snippetSessionField) {
        sessionSnapshot = cmView.state.field(this.cm6Extension.snippetSessionField, false) || null;
      }
    } catch (error) {
      sessionSnapshot = null;
    }
    return snippetsPickerCaptureOrigin({
      view,
      filePath,
      docText,
      selectionFrom: offsets.from,
      selectionTo: offsets.to,
      sessionSnapshot,
      catalogRevision: this.snapshot && this.snapshot.revision,
    });
  }

  snippetsPickerCatalog(origin) {
    const sase = snippetsSaseCatalogAt(this.store, this.app, origin.view?.editor?.cm,
      origin.filePath, origin.selectionFrom, origin.selectionTo);
    if (sase) return sase;
    const { snapshot, status } = this.store || this;
    return { snapshot, status };
  }

  snippetsInsertEntryAtOrigin(entry, origin, options = {}) {
    if (!entry) return { ok: false, reason: "no-entry", message: "No snippet selected." };
    if (!origin) return { ok: false, reason: "no-origin", message: "The note changed while the picker was open." };
    const view = this.snippetsActiveMarkdownView();
    if (!view) return { ok: false, reason: "no-view", message: "No active Markdown editor." };
    if (origin.view && origin.view !== view) {
      return { ok: false, reason: "view-changed", message: "The note changed while the picker was open." };
    }
    const editor = view.editor || null;
    const docText = this.snippetsEditorText(editor);
    if (typeof docText !== "string") {
      return { ok: false, reason: "no-doc", message: "The note changed while the picker was open." };
    }
    let filePath = "";
    try {
      if (view.file && typeof view.file.path === "string") filePath = view.file.path;
    } catch (error) {
      filePath = "";
    }
    const check = snippetsPickerValidateOrigin(origin, { view: origin.view || view, filePath, docText });
    if (!check.ok) {
      return { ok: false, reason: check.reason, message: "The note changed while the picker was open." };
    }
    // A same-length edit can remove a fence or change its leading project
    // without changing the selected bytes. Never insert a stale preview.
    const { snapshot, project } = this.snippetsPickerCatalog(origin);
    if (options.catalog && (snapshot.profile !== options.catalog.snapshot.profile ||
        project !== options.catalog.project)) {
      return { ok: false, reason: "scope-changed", message: "The snippet scope or project changed. Reopen the picker." };
    }
    const lineInfo = snippetsPickerLineIndentFor(docText, origin.selectionFrom);
    const gate = snippetsPickerInsertPositionAllowed(entry, {
      lineText: lineInfo.lineText,
      isFrontmatter: Boolean(options.isFrontmatter),
    });
    if (!gate.ok) {
      return { ok: false, reason: gate.reason, message: "Snippets cannot expand there." };
    }
    const cmView = editor && editor.cm ? editor.cm : null;
    if (cmView && this.cm6Extension && typeof this.cm6Extension.dispatchExpand === "function") {
      try {
        const rangeStart = origin.selectionFrom;
        const rangeEnd = origin.selectionTo;
        this.cm6Extension.dispatchExpand(cmView, entry, rangeStart, rangeEnd, lineInfo.lineText, snapshot, entry.trigger);
        if (typeof cmView.focus === "function") cmView.focus();
        else if (typeof view.editor.focus === "function") view.editor.focus();
        return { ok: true, via: "cm6" };
      } catch (error) {
        return { ok: false, reason: "cm6-failed", message: "The note changed while the picker was open." };
      }
    }
    try {
      const planned = snippetsPickerPlanInsert(entry, origin, docText);
      if (editor && typeof editor.setValue === "function") {
        editor.setValue(planned.text);
      } else if (editor && typeof editor.replaceRange === "function" && typeof editor.offsetToPos === "function") {
        editor.replaceRange(
          planned.rendered,
          editor.offsetToPos(origin.selectionFrom),
          editor.offsetToPos(origin.selectionTo),
        );
      } else if (editor && typeof editor.replaceSelection === "function") {
        editor.replaceSelection(planned.rendered);
      } else {
        return { ok: false, reason: "no-editor", message: "The note changed while the picker was open." };
      }
      try {
        if (editor && typeof editor.setCursor === "function" && typeof editor.offsetToPos === "function") {
          editor.setCursor(editor.offsetToPos(planned.selectionFrom));
        }
      } catch (error) {
        // Caret restore is best-effort on the fallback path.
      }
      return { ok: true, via: "editor" };
    } catch (error) {
      return { ok: false, reason: "insert-failed", message: "The note changed while the picker was open." };
    }
  }

  openSnippetPicker(options = {}) {
    const origin = this.snippetsCapturePickerOrigin();
    if (!origin) {
      if (SnippetsNotice) {
        try {
          new SnippetsNotice("Open a Markdown note to insert a snippet.");
        } catch (error) {
          // Notice is best-effort.
        }
      }
      return null;
    }
    const catalog = this.snippetsPickerCatalog(origin);
    const { snapshot, status } = catalog;
    const modal = new SnippetsPickerModal(this.app, this, {
      snapshot,
      status,
      settings: this.settings,
      origin,
      openConfig: () => this.openSnippetsConfig(),
      onInsert: entry => this.snippetsInsertEntryAtOrigin(entry, origin, { catalog }),
    });
    try {
      modal.open();
    } catch (error) {
      return null;
    }
    return modal;
  }

  expandSnippetAtCursor() {
    const view = this.snippetsActiveMarkdownView();
    if (!view || !view.editor || !view.editor.cm) {
      if (SnippetsNotice) {
        try {
          new SnippetsNotice("Open a Markdown note to expand a snippet.");
        } catch (error) {
          // Notice is best-effort.
        }
      }
      return false;
    }
    const cmView = view.editor.cm;
    if (!this.cm6Extension || typeof this.cm6Extension.handleTab !== "function") return false;
    return this.cm6Extension.handleTab(cmView) === true;
  }

  snippetsBuildApi() {
    const plugin = this;
    const listeners = this.snippetsApiListeners || (this.snippetsApiListeners = new Set());
    const notify = (fn) => {
      try {
        fn(plugin.api);
      } catch (error) {
        // Listener errors never break the API.
      }
    };
    this.snippetsNotifyApiListeners = () => {
      for (const fn of Array.from(listeners)) notify(fn);
    };
    const api = {
      version: 1,
      get snapshot() {
        return plugin.store ? plugin.store.snapshot : plugin.snapshot;
      },
      get status() {
        return plugin.store ? plugin.store.status : plugin.status;
      },
      resolveAt(lineText, caretCh, context = {}) {
        try {
          const snapshot = plugin.store ? plugin.store.snapshot : plugin.snapshot;
          return snippetsResolveTriggerAt(snapshot, lineText, caretCh, Object.assign({}, context, {
            settings: plugin.settings,
          }));
        } catch (error) {
          return null;
        }
      },
      rankPicker(query) {
        try {
          const snapshot = plugin.store ? plugin.store.snapshot : plugin.snapshot;
          return snippetsPickerRankSnapshot(snapshot, query);
        } catch (error) {
          return [];
        }
      },
      isSessionActive(view) {
        const field = plugin.cm6Extension?.snippetSessionField;
        return Boolean(field && view?.state?.field?.(field, false));
      },
      openPicker(pickerOptions = {}) {
        try {
          return plugin.openSnippetPicker(pickerOptions);
        } catch (error) {
          return null;
        }
      },
      reload() {
        return plugin.reloadCatalog();
      },
      onChange(fn) {
        if (typeof fn !== "function") return () => {};
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
    };
    return Object.freeze({ snippets: Object.freeze(api) });
  }

  snippetsEmitApiChanged() {
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.trigger === "function") {
        workspace.trigger("bob-snippets:api-changed");
      }
    } catch (error) {
      // Event emission is best-effort.
    }
  }

  snippetsHandleCtrlGKeydown(event) {
    if (!event || event.ctrlKey !== true || event.metaKey === true || event.altKey === true) return false;
    if (event.key !== "g" && event.key !== "G") return false;
    const view = this.snippetsActiveMarkdownView();
    if (!view) return false;
    const cmView = view.editor && view.editor.cm ? view.editor.cm : null;
    const vimState = cmView ? snippetsResolveVimState(cmView, this.app) : null;
    if (vimState && !snippetsIsVimInsertOnly(vimState) && !snippetsIsVimNormal(vimState)) return false;
    if (snippetsHasPendingVimInput(vimState)) return false;
    if (cmView && (snippetsHasBlockingPopupOrIme(cmView, this.app) || snippetsHasOpenModalOrMenu(cmView))) {
      return false;
    }
    const doc = (typeof document !== "undefined" ? document : null);
    if (doc && snippetsCtrlGOverlayOpen(doc)) return false;
    if (!this.snippetsCtrlGLeader) return false;
    const armed = this.snippetsCtrlGLeader.arm(doc || cmView?.dom?.ownerDocument || null, { vimState });
    if (!armed) return false;
    if (typeof event.preventDefault === "function") event.preventDefault();
    if (typeof event.stopPropagation === "function") event.stopPropagation();
    return true;
  }

  async onload() {
    this._unloaded = false;
    this.settings = snippetsSanitizeSettings(Object.assign({}, snippetsDefaultSettings()));
    this.snippetsApiListeners = new Set();
    this.store = snippetsCreateStore({
      settings: this.settings,
      onChange: () => {
        this.snapshot = this.store.snapshot;
        this.status = this.store.status;
        if (typeof this.snippetsNotifyApiListeners === "function") {
          this.snippetsNotifyApiListeners();
        }
      },
    });
    this.snapshot = this.store.snapshot;
    this.status = this.store.status;

    this.cm6Extension = snippetsCreateCm6Extension({
      app: () => this.app,
      getStore: () => this.store,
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

    this.api = this.snippetsBuildApi();

    this.snippetsCtrlGLeader = snippetsCreateCtrlGLeader({
      app: () => this.app,
      getSettings: () => this.settings,
      openPicker: () => this.openSnippetPicker(),
      reloadCatalog: () => this.reloadCatalog({ notify: true }),
      onCtrlG: (event) => this.snippetsHandleCtrlGKeydown(event),
    });

    const keymapLeaderInstalled = this.snippetsCtrlGLeader.install();
    const ctrlGTarget = typeof window !== "undefined" ? window : (typeof document !== "undefined" ? document : null);
    if (!keymapLeaderInstalled && typeof this.registerDomEvent === "function" && ctrlGTarget) {
      try {
        this.registerDomEvent(ctrlGTarget, "keydown", (event) => this.snippetsHandleCtrlGKeydown(event), true);
      } catch (error) {
        // Ctrl+G leader is best-effort.
      }
    }

    try {
      if (typeof this.addCommand === "function") {
        this.addCommand({
          id: "insert-snippet",
          name: "Insert snippet\u2026",
          callback: () => this.openSnippetPicker(),
        });
        this.addCommand({
          id: "expand-at-cursor",
          name: "Expand snippet at cursor",
          callback: () => this.expandSnippetAtCursor(),
        });
        this.addCommand({
          id: "reload-catalog",
          name: "Reload snippet catalog",
          callback: () => this.reloadCatalog({ notify: true }),
        });
        this.addCommand({
          id: "open-config",
          name: "Open snippets.yml",
          callback: () => this.openSnippetsConfig(),
        });
      }
    } catch (error) {
      // Command registration is best-effort in headless stubs.
    }

    try {
      if (typeof SnippetsPluginSettingTab === "function" && typeof this.addSettingTab === "function") {
        this.addSettingTab(new SnippetsSettingTab(this.app, this));
      }
    } catch (error) {
      // Settings tab is best-effort.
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
      this.settings = snippetsSanitizeSettings(Object.assign({}, snippetsDefaultSettings(), stored));
      if (this.store && typeof this.store.updateSettings === "function") {
        this.store.updateSettings(this.settings);
      }
    }

    this.snippetsEmitApiChanged();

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
      if (this.snippetsCtrlGLeader && typeof this.snippetsCtrlGLeader.dispose === "function") {
        this.snippetsCtrlGLeader.dispose();
      }
    } catch (error) {
      // Teardown is best-effort.
    }
    this.snippetsCtrlGLeader = null;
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
    this.snippetsEmitApiChanged();
  }
}
