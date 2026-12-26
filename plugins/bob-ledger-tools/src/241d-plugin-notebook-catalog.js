// Notebook catalog cards in Reading view and Live Preview. Decorations
// never write note text; only the shared sync subprocess writes catalogs.

let notebookCatalogRefreshEffect = null;
function ensureNotebookCatalogRefresh() {
  if (notebookCatalogRefreshEffect) {
    return notebookCatalogRefreshEffect;
  }
  try {
    if (StateEffect && typeof StateEffect.define === "function") {
      notebookCatalogRefreshEffect = StateEffect.define();
    }
  } catch (error) {
    notebookCatalogRefreshEffect = null;
  }
  return notebookCatalogRefreshEffect;
}

class BobLedgerToolsNotebookCatalogMixin {
  setupNotebookCatalog() {
    try {
      this.notebookCatalogActive = true;
      this.notebookCatalogEpoch = (this.notebookCatalogEpoch || 0) + 1;
      if (!(this.notebookCatalogReadingWidgets instanceof Set)) {
        this.notebookCatalogReadingWidgets = new Set();
      }
      try {
        const extension = this.createNotebookCatalogExtension();
        if (extension && typeof this.registerEditorExtension === "function") {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview is best-effort.
      }
      try {
        if (typeof this.registerMarkdownPostProcessor === "function") {
          this.registerMarkdownPostProcessor(
            (el, ctx) => this.renderNotebookCatalogInReading(el, ctx),
            50,
          );
        }
      } catch (error) {
        // Reading view is best-effort.
      }
      try {
        this.notebookCatalogUnsubscribe = this.apiNotebookSubscribe((state) => {
          this.notebookCatalogLastState = state;
          this.scheduleNotebookCatalogRefresh();
        });
      } catch (error) {
        this.notebookCatalogUnsubscribe = null;
      }
    } catch (error) {
      // Catalog setup never throws.
    }
  }

  teardownNotebookCatalog() {
    this.notebookCatalogActive = false;
    this.notebookCatalogEpoch = (this.notebookCatalogEpoch || 0) + 1;
    try {
      if (typeof this.notebookCatalogUnsubscribe === "function") {
        this.notebookCatalogUnsubscribe();
      }
    } catch (error) {
      // Unsubscribe is best-effort.
    }
    this.notebookCatalogUnsubscribe = null;
    if (this.notebookCatalogRefreshTimer !== null && this.notebookCatalogRefreshTimer !== undefined) {
      this.notebookClearTimeout(this.notebookCatalogRefreshTimer);
    }
    this.notebookCatalogRefreshTimer = null;
    if (this.notebookCatalogReadingWidgets instanceof Set) {
      this.notebookCatalogReadingWidgets.clear();
    }
  }

  notebookCatalogState() {
    try {
      return typeof this.notebookReportState === "function"
        ? this.notebookReportState()
        : this.notebookCatalogLastState || { report: null, today: notebookLocalDate(), syncBusy: false };
    } catch (error) {
      return { report: null, today: "", syncBusy: false };
    }
  }

  notebookCatalogHandlers(sourcePath) {
    const plugin = this;
    return {
      openSummary: (model) => {
        void plugin.apiNotebookOpenSummary(model && model.path, sourcePath);
      },
      sync: () => {
        void plugin.apiNotebookCatalogSync();
      },
      retry: () => {
        void plugin.apiNotebookReport({ force: true });
      },
    };
  }

  notebookCatalogHue(sourcePath) {
    try {
      return notebookHostHueName(
        sourcePath,
        this.app && this.app.metadataCache,
        this.app && this.app.vault,
      );
    } catch (error) {
      return null;
    }
  }

  notebookCatalogPaintOptions(sourcePath, state) {
    const current = state || this.notebookCatalogState();
    let chipsEnabled = true;
    try {
      if (typeof this.notebookChipsVisible === "function") {
        chipsEnabled = this.notebookChipsVisible() !== false;
      }
    } catch (error) {
      chipsEnabled = true;
    }
    return {
      report: current.report || null,
      sourcePath,
      today: current.today || notebookLocalDate(),
      hue: this.notebookCatalogHue(sourcePath),
      metadataCache: this.app && this.app.metadataCache,
      vault: this.app && this.app.vault,
      handlers: this.notebookCatalogHandlers(sourcePath),
      chipsEnabled,
      outdated: Boolean(current.outdated),
      unavailable: Boolean(current.unavailable),
      errorModel: current.errorModel || null,
      syncErrorModel: current.syncErrorModel || null,
      checking: Boolean(current.checking),
    };
  }

  notebookCatalogRetryModel(sourcePath, state) {
    void sourcePath;
    const current = state || this.notebookCatalogState();
    return typeof notebookRetryActionModel === "function"
      ? notebookRetryActionModel(current)
      : null;
  }

  notebookCatalogStatusModel(sourcePath, state) {
    void sourcePath;
    const current = state || this.notebookCatalogState();
    return typeof notebookStatusModel === "function"
      ? notebookStatusModel(current)
      : null;
  }

  notebookCatalogSyncModel(sourcePath, state, headingPresent) {
    const current = state || this.notebookCatalogState();
    const catalog = notebookHostCatalog(current, sourcePath);
    const retry = this.notebookCatalogRetryModel(sourcePath, current);
    if (retry && !catalog) {
      return null;
    }
    const errorHint = current.syncErrorModel && current.syncErrorModel.hint
      ? current.syncErrorModel.hint
      : "";
    return notebookSyncActionModel(catalog, {
      busy: Boolean(current.syncBusy),
      errorHint,
      missingWithoutHeading: Boolean(catalog && catalog.state === "missing" && !headingPresent),
    });
  }

  notebookCatalogActionHost(el, heading, title, needsAnchor, doc) {
    if (heading) {
      return heading;
    }
    if (title) {
      return title;
    }
    if (!needsAnchor) {
      return null;
    }
    return typeof notebookEnsureRenderedAnchor === "function"
      ? notebookEnsureRenderedAnchor(el, doc)
      : null;
  }

  paintNotebookCatalogReading(el, sourcePath, isFragment = false) {
    const state = this.notebookCatalogState();
    const options = this.notebookCatalogPaintOptions(sourcePath, state);
    const reading = typeof propertyCardReadingViewFor === "function" ? propertyCardReadingViewFor(this.app, el) : null;
    options.view = reading?.view || null;
    const doc = notebookDomDoc(el);
    const callouts = notebookFindCallouts(el).filter((node) => !notebookInsideCode(node));
    for (const callout of callouts) {
      notebookPaintCallout(callout, options);
    }
    const heading = notebookFindNotebooksHeading(el);
    const title = heading ? null : notebookFindHostTitle(el);
    const catalog = typeof notebookHostCatalog === "function"
      ? notebookHostCatalog(state, sourcePath)
      : null;
    // Host-scope chrome; when no report has loaded yet, allow notes whose
    // rendered view holds a callout (the source-text region check lives in
    // Live Preview). Callout styling above stays unchanged.
    const mounted = propertyCardCabinetMountedInRoot?.(el, sourcePath, "notebooks") === true;
    const allowChrome = !mounted && (Boolean(catalog) || (!state.report && callouts.length > 0));
    let retryModel = this.notebookCatalogRetryModel(sourcePath, state);
    let syncModel = this.notebookCatalogSyncModel(sourcePath, state, Boolean(heading));
    let statusModel = this.notebookCatalogStatusModel(sourcePath, state);
    if (!allowChrome) {
      retryModel = null;
      syncModel = null;
      statusModel = null;
    }
    const fragment = isFragment === true;
    const needsAnchor = Boolean(
      options.chipsEnabled !== false
      && (retryModel || (syncModel && (syncModel.state === "missing" || syncModel.busy)) || statusModel),
    ) && !fragment;
    let actionHost = this.notebookCatalogActionHost(el, heading, title, needsAnchor && allowChrome, doc);
    if (!allowChrome) {
      // Keep H1 and rendered-anchor fallbacks host-only: never create an
      // anchor in a non-host note. Still allow leftover-host recovery below
      // so old chrome is cleaned.
      if (!heading && !title) {
        actionHost = null;
      } else if (!catalog) {
        // For non-hosts with a heading/title, keep the host for cleanup but
        // models are already nulled above so nothing new is painted.
      }
    }
    if (!actionHost && el && typeof el.querySelector === "function") {
      try {
        const painted = el.querySelector(
          `.${NOTEBOOK_RETRY_CLASS}, .${NOTEBOOK_SYNC_CLASS}, .${NOTEBOOK_STATUS_CLASS}`,
        );
        if (painted && painted.parentNode) {
          actionHost = painted.parentNode;
        }
      } catch (error) {
        // Leftover-host recovery is best-effort.
      }
    }
    if (options.chipsEnabled === false) {
      if (actionHost) {
        notebookRemovePainted(actionHost, NOTEBOOK_SYNC_CLASS);
        notebookRemovePainted(actionHost, NOTEBOOK_RETRY_CLASS);
        notebookRemovePainted(actionHost, NOTEBOOK_STATUS_CLASS);
      }
    } else if (actionHost) {
      if (syncModel && (heading || syncModel.state === "missing" || syncModel.busy || !title)) {
        notebookRemovePainted(actionHost, NOTEBOOK_RETRY_CLASS);
        notebookPaintSyncAction(actionHost, syncModel, options.handlers, doc);
      } else if (retryModel) {
        notebookRemovePainted(actionHost, NOTEBOOK_SYNC_CLASS);
        notebookPaintRetryAction(actionHost, retryModel, options.handlers, doc);
      } else {
        notebookRemovePainted(actionHost, NOTEBOOK_SYNC_CLASS);
        notebookRemovePainted(actionHost, NOTEBOOK_RETRY_CLASS);
      }
      if (statusModel) {
        notebookPaintStatus(actionHost, statusModel, options.handlers, doc);
      } else {
        notebookRemovePainted(actionHost, NOTEBOOK_STATUS_CLASS);
      }
    }
    return { callouts, heading, title, actionHost };
  }

  renderNotebookCatalogInReading(el, ctx) {
    try {
      if (!el || this.notebookCatalogActive === false) {
        return;
      }
      if (notebookInsideCode(el)) {
        return;
      }
      const sourcePath = ctx && typeof ctx.sourcePath === "string" ? ctx.sourcePath : "";
      if (!sourcePath) {
        return;
      }
      let sectionText = "";
      try {
        const section = ctx && typeof ctx.getSectionInfo === "function" ? ctx.getSectionInfo(el) : null;
        sectionText = section && typeof section.text === "string" ? section.text : "";
      } catch (error) {
        sectionText = "";
      }
      const isFragment = notebookCatalogFragmentRender(el, ctx, sectionText, this.app && this.app.metadataCache);
      this.paintNotebookCatalogReading(el, sourcePath, isFragment);
      if (!(this.notebookCatalogReadingWidgets instanceof Set)) {
        this.notebookCatalogReadingWidgets = new Set();
      }
      for (const existing of this.notebookCatalogReadingWidgets) {
        if (existing.el === el) {
          existing.ctx = ctx;
          existing.path = sourcePath;
          existing.isFragment = isFragment;
          return;
        }
      }
      const widget = { el, ctx, path: sourcePath, isFragment };
      this.notebookCatalogReadingWidgets.add(widget);
      if (ctx && typeof ctx.addChild === "function") {
        let child = null;
        try {
          if (typeof MarkdownRenderChild === "function") {
            child = new MarkdownRenderChild(el);
            child.onunload = () => {
              if (this.notebookCatalogReadingWidgets) {
                this.notebookCatalogReadingWidgets.delete(widget);
              }
            };
          }
        } catch (error) {
          child = null;
        }
        if (!child) {
          child = {
            unload: () => {
              if (this.notebookCatalogReadingWidgets) {
                this.notebookCatalogReadingWidgets.delete(widget);
              }
            },
          };
        }
        try {
          ctx.addChild(child);
        } catch (error) {
          // Older hosts may reject the child.
        }
      }
    } catch (error) {
      // Reading catalog paint never throws.
    }
  }

  refreshNotebookCatalogReading() {
    if (!(this.notebookCatalogReadingWidgets instanceof Set) || this.notebookCatalogReadingWidgets.size === 0) {
      return false;
    }
    let refreshed = false;
    for (const widget of Array.from(this.notebookCatalogReadingWidgets)) {
      try {
        this.paintNotebookCatalogReading(widget.el, widget.path, widget.isFragment === true);
        refreshed = true;
      } catch (error) {
        // One stale view never breaks the others.
      }
    }
    return refreshed;
  }

  notebookCatalogShouldRebuild(u) {
    try {
      if (!u || typeof u !== "object") {
        return false;
      }
      if (u.docChanged || u.viewportChanged) {
        return true;
      }
      const transactions = u.transactions || [];
      const effectType = ensureNotebookCatalogRefresh();
      for (const transaction of transactions) {
        const effects = transaction && transaction.effects !== undefined ? transaction.effects : null;
        if (!effects) {
          continue;
        }
        const list = Array.isArray(effects) ? effects : [effects];
        for (const effect of list) {
          if (!effect) {
            continue;
          }
          if (effectType && typeof effect.is === "function" && effect.is(effectType)) {
            return true;
          }
          if (effect === effectType) {
            return true;
          }
        }
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  notebookCatalogLivePath(view) {
    try {
      if (!editorInfoField || !editorLivePreviewField) {
        return null;
      }
      let live = null;
      try {
        live = view.state.field(editorLivePreviewField);
      } catch (error) {
        return null;
      }
      if (!live) {
        return null;
      }
      let info = null;
      try {
        info = view.state.field(editorInfoField);
      } catch (error) {
        return null;
      }
      const path = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      return path || null;
    } catch (error) {
      return null;
    }
  }

  buildNotebookCatalogDecorations(view) {
    try {
      if (!Decoration || !RangeSetBuilder || !WidgetType) {
        return Decoration ? Decoration.none : null;
      }
      const filePath = this.notebookCatalogLivePath(view);
      if (!filePath) {
        return Decoration.none;
      }
      let docText = "";
      try {
        docText = view.state.doc && typeof view.state.doc.toString === "function"
          ? view.state.doc.toString()
          : String(view.state.doc || "");
      } catch (error) {
        return Decoration.none;
      }
      const regions = notebookCatalogRegions(docText);
      const headingLine = notebookFindNotebooksHeadingLine(docText);
      const titleLine = headingLine < 0 ? notebookFindHostTitleLine(docText) : -1;
      const state = this.notebookCatalogState();
      // Host-scope all catalog chrome: only report-listed hosts get sync,
      // Retry, status, or an action anchor. When no report has loaded yet,
      // allow notes whose text holds a real callout or legacy region so the
      // first sync affordance can appear. Daily notes and other non-hosts
      // get no chrome at all.
      const catalog = typeof notebookHostCatalog === "function"
        ? notebookHostCatalog(state, filePath)
        : null;
      if (propertyCardCabinetMounted?.(view, filePath, "notebooks")) return Decoration.none;
      const hasLocalRegion = regions.length > 0;
      const allowChrome = Boolean(catalog) || (!state.report && hasLocalRegion);
      if (!allowChrome) {
        return Decoration.none;
      }
      const retryModel = this.notebookCatalogRetryModel(filePath, state);
      const syncModel = this.notebookCatalogSyncModel(filePath, state, headingLine >= 0);
      const hue = this.notebookCatalogHue(filePath);
      const pending = [];
      const plugin = this;
      const ActionWidget = class extends WidgetType {
        constructor(model, path) {
          super();
          this.model = model;
          this.path = path;
          this.key = `${model.kind || "sync"}|${model.state}|${model.busy ? "busy" : "idle"}|${model.label}`;
        }
        eq(other) {
          return Boolean(other && other.key === this.key && other.path === this.path);
        }
        toDOM() {
          const doc = typeof document !== "undefined" ? document : null;
          const holder = notebookCreateEl(doc, "span", "bob-notebook-sync-host");
          const host = holder || {
            appendChild: () => {},
            ownerDocument: doc,
          };
          const handlers = plugin.notebookCatalogHandlers(this.path);
          if (this.model.kind === "retry") {
            notebookPaintRetryAction(host, this.model, handlers, doc);
          } else {
            notebookPaintSyncAction(host, this.model, handlers, doc);
          }
          if (holder && holder.firstChild) {
            return holder;
          }
          if (holder) {
            notebookSetText(holder, this.model.label);
            holder.className = this.model.kind === "retry" ? NOTEBOOK_RETRY_CLASS : NOTEBOOK_SYNC_CLASS;
            return holder;
          }
          try {
            return document.createElement("span");
          } catch (error) {
            return null;
          }
        }
      };
      const addWidget = (lineIndex, model) => {
        if (!model) {
          return;
        }
        try {
          if (lineIndex < 0) {
            pending.push({
              from: 0,
              to: 0,
              spec: Decoration.widget({ widget: new ActionWidget(model, filePath), side: -1 }),
            });
            return;
          }
          const line = view.state.doc.line(lineIndex + 1);
          pending.push({
            from: line.to,
            to: line.to,
            spec: Decoration.widget({ widget: new ActionWidget(model, filePath), side: 1 }),
          });
        } catch (error) {
          // Skip one widget.
        }
      };
      let chipsEnabled = true;
      try {
        if (typeof this.notebookChipsVisible === "function") {
          chipsEnabled = this.notebookChipsVisible() !== false;
        }
      } catch (error) {
        chipsEnabled = true;
      }
      const actionModel = syncModel || retryModel;
      if (chipsEnabled && actionModel) {
        if (headingLine >= 0) {
          addWidget(headingLine, actionModel);
        } else if (titleLine >= 0 && (retryModel || actionModel.state === "missing" || actionModel.busy)) {
          addWidget(titleLine, actionModel);
        } else if (retryModel || actionModel.state === "missing" || actionModel.busy) {
          addWidget(-1, actionModel);
        }
      }
      if (hue && Decoration.line) {
        for (const region of regions) {
          if (region.calloutLine < 0) {
            continue;
          }
          try {
            const line = view.state.doc.line(region.calloutLine + 1);
            pending.push({
              from: line.from,
              to: line.from,
              spec: Decoration.line({
                attributes: { "data-root-hue": hue, class: "bob-notebook-callout-line" },
              }),
            });
          } catch (error) {
            // Line attributes are best-effort.
          }
        }
      }
      pending.sort((left, right) => left.from - right.from || left.to - right.to);
      const builder = new RangeSetBuilder();
      for (const range of pending) {
        try {
          builder.add(range.from, range.to, range.spec);
        } catch (error) {
          // Skip one range.
        }
      }
      try {
        return builder.finish();
      } catch (error) {
        return Decoration.none;
      }
    } catch (error) {
      try {
        return Decoration ? Decoration.none : null;
      } catch (inner) {
        return null;
      }
    }
  }

  notebookCatalogPaintEditorDom(view) {
    try {
      if (this.notebookCatalogActive === false) {
        return false;
      }
      const filePath = this.notebookCatalogLivePath(view);
      if (!filePath || !view || !view.dom) {
        return false;
      }
      const options = this.notebookCatalogPaintOptions(filePath);
      options.view = view;
      const callouts = notebookFindCallouts(view.dom).filter((node) => !notebookInsideCode(node));
      for (const callout of callouts) {
        notebookPaintCallout(callout, options);
      }
      return callouts.length > 0;
    } catch (error) {
      return false;
    }
  }

  createNotebookCatalogExtension() {
    try {
      if (!ViewPlugin || typeof ViewPlugin.fromClass !== "function") {
        return null;
      }
      if (!Decoration || !WidgetType || !RangeSetBuilder) {
        return null;
      }
      if (!editorInfoField || !editorLivePreviewField) {
        return null;
      }
      const plugin = this;
      const CatalogPluginClass = class {
        constructor(view) {
          try {
            this.decorations = plugin.buildNotebookCatalogDecorations(view);
          } catch (error) {
            this.decorations = Decoration ? Decoration.none : null;
          }
          this.lastPath = plugin.notebookCatalogLivePath(view);
          try {
            plugin.notebookCatalogPaintEditorDom(view);
          } catch (error) {
            // DOM paint is best-effort.
          }
        }
        update(u) {
          try {
            const nextPath = plugin.notebookCatalogLivePath(u.view);
            const pathChanged = nextPath !== this.lastPath;
            this.lastPath = nextPath;
            if (pathChanged || plugin.notebookCatalogShouldRebuild(u)) {
              this.decorations = plugin.buildNotebookCatalogDecorations(u.view);
            }
            plugin.notebookCatalogPaintEditorDom(u.view);
          } catch (error) {
            // Keep previous decorations on failure.
          }
        }
      };
      let extension = null;
      try {
        extension = ViewPlugin.fromClass(CatalogPluginClass, {
          decorations: (value) => value.decorations,
        });
      } catch (error) {
        return null;
      }
      try {
        return Prec && typeof Prec.highest === "function" ? Prec.highest(extension) : extension;
      } catch (error) {
        return extension;
      }
    } catch (error) {
      return null;
    }
  }

  refreshNotebookCatalogEditors() {
    try {
      const workspace = this.app && this.app.workspace;
      if (!workspace || typeof workspace.getLeavesOfType !== "function") {
        return;
      }
      const refreshEffect = ensureNotebookCatalogRefresh();
      const leaves = workspace.getLeavesOfType("markdown") || [];
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor ? leaf.view.editor.cm : null;
          if (cm && typeof cm.dispatch === "function" && refreshEffect) {
            cm.dispatch({ effects: refreshEffect.of(null) });
          }
          if (cm) {
            this.notebookCatalogPaintEditorDom(cm);
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh never throws.
    }
  }

  scheduleNotebookCatalogRefresh() {
    if (this.notebookCatalogActive === false) {
      return;
    }
    if (this.notebookCatalogRefreshTimer !== null && this.notebookCatalogRefreshTimer !== undefined) {
      return;
    }
    this.notebookCatalogRefreshTimer = this.notebookSetTimeout(() => {
      this.notebookCatalogRefreshTimer = null;
      try {
        this.refreshNotebookCatalogReading();
      } catch (error) {
        // Best-effort.
      }
      try {
        this.refreshNotebookCatalogEditors();
      } catch (error) {
        // Best-effort.
      }
    }, 150);
  }

  apiNotebookCatalogSync() {
    if (this.notebookCatalogActive === false) {
      return Promise.resolve({ ok: false, error: { code: "unloaded" } });
    }
    if (this.notebookSyncBusy) {
      return this.notebookSyncFlight || Promise.resolve({ ok: false, error: { code: "busy" } });
    }
    this.scheduleNotebookCatalogRefresh();
    return this.apiNotebookSync({ automatic: false });
  }

  // Owned scopes route to the shared property editor through focus-or-add
  // on the loose "summary" key (selects the row when present, Add with the
  // key prefilled and the value focused when missing); ordinary notebook
  // views and the File Properties sidebar keep native behavior. A failed
  // opener releases the scope before the native fallback so the focused
  // input is visible again. Never awaits: the opener is asynchronous and
  // this helper stays synchronous.
  notebookFocusSummaryProperty(view, attemptedCommands) {
    try {
      const owned = typeof this.propertyCardActualOwnership === "function"
        ? this.propertyCardActualOwnership({ view })
        : null;
      if (owned && owned.owned === true && typeof this.openPropertyEditor === "function") {
        const scope = owned.scope || null;
        const openerView = owned.view || null;
        const plugin = this;
        const onOpenerFailed = () => {
          try {
            if (typeof plugin.propertyCapabilityReleaseOwnedScope === "function") {
              plugin.propertyCapabilityReleaseOwnedScope(scope, openerView);
            }
          } catch (_) {}
          try {
            if (typeof plugin.notebookFocusSummaryPropertyNative === "function") {
              plugin.notebookFocusSummaryPropertyNative(view, true);
            }
          } catch (_) {}
        };
        void Promise.resolve()
          .then(() => plugin.openPropertyEditor({ filePath: owned.path, key: "summary" }))
          .then((outcome) => {
            if (outcome && outcome.ok === true) return;
            onOpenerFailed();
          }, onOpenerFailed);
        return true;
      }
    } catch (_) {}
    try {
      if (typeof this.notebookFocusSummaryPropertyNative === "function") {
        return this.notebookFocusSummaryPropertyNative(view, attemptedCommands);
      }
    } catch (_) {}
    return false;
  }

  // Native summary focus: DOM inputs first, then the File Properties
  // sidebar command. Owned scopes never reach here; the router above sends
  // them to the property editor instead, and the sidebar keeps native
  // behavior even when the main note is owned.
  notebookFocusSummaryPropertyNative(view, attemptedCommands) {
    try {
      const roots = [];
      if (view && view.contentEl) {
        roots.push(view.contentEl);
      }
      if (view && view.containerEl) {
        roots.push(view.containerEl);
      }
      if (view && view.metadataEditor && view.metadataEditor.containerEl) {
        roots.push(view.metadataEditor.containerEl);
      }
      const selectors = [
        '.metadata-property[data-property-key="summary"] input',
        '.metadata-property[data-property-key="summary"] textarea',
        '.metadata-property[data-property-key="summary"] .metadata-input',
        '[data-property-key="summary"] input',
        '[data-property-key="summary"] textarea',
      ];
      for (const root of roots) {
        if (!root || typeof root.querySelector !== "function") {
          continue;
        }
        for (const selector of selectors) {
          const node = root.querySelector(selector);
          if (node && typeof node.focus === "function") {
            node.focus({ preventScroll: true });
            if (typeof node.select === "function") {
              try {
                node.select();
              } catch (error) {
                // Select is optional.
              }
            }
            return true;
          }
        }
      }
      const editor = view && view.metadataEditor;
      if (editor && typeof editor.focus === "function") {
        editor.focus({ preventScroll: true });
        return true;
      }
      const commands = this.app && this.app.commands;
      if (!attemptedCommands && commands && typeof commands.executeCommandById === "function") {
        for (const id of notebookPropertyCommandIds()) {
          try {
            if (commands.executeCommandById(id)) {
              return this.notebookFocusSummaryProperty(view, true);
            }
          } catch (error) {
            continue;
          }
        }
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  async apiNotebookOpenSummary(path, sourcePath) {
    const target = String(path || "").trim();
    if (!target) {
      return { ok: false, focused: false };
    }
    let opened = false;
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        await workspace.openLinkText(target.replace(/\.md$/i, ""), sourcePath || "", false);
        opened = true;
      }
    } catch (error) {
      opened = false;
    }
    let view = null;
    try {
      const workspace = this.app && this.app.workspace;
      const wanted = target.replace(/\.md$/i, "");
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          const file = leaf && leaf.view && leaf.view.file;
          const path = file && typeof file.path === "string" ? file.path : "";
          if (path && notebookReportPath(path).replace(/\.md$/i, "") === wanted) {
            view = leaf.view;
            break;
          }
        } catch (error) {
          continue;
        }
      }
      if (!view) {
        view = workspace && typeof workspace.getActiveViewOfType === "function" && typeof MarkdownView === "function"
          ? workspace.getActiveViewOfType(MarkdownView)
          : workspace && workspace.getActiveViewOfType
            ? workspace.getActiveViewOfType("markdown")
            : null;
      }
      if (!view && workspace && workspace.activeLeaf) {
        view = workspace.activeLeaf.view;
      }
    } catch (error) {
      view = null;
    }
    const focused = opened ? this.notebookFocusSummaryProperty(view) : false;
    if (!opened) {
      try {
        new Notice("Could not open the notebook to edit its summary.");
      } catch (error) {
        // Notice is best-effort.
      }
      return { ok: false, focused: false };
    }
    if (!focused) {
      try {
        new Notice("Opened the notebook. Edit its summary in Properties (the summary field).");
      } catch (error) {
        // Notice is best-effort.
      }
    }
    return { ok: true, focused };
  }
}
