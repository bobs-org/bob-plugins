// Record sheet chrome in Reading view and Live Preview. Widgets never
// rewrite Markdown; Source mode keeps native YAML.

// Embedded record sheets (hover popovers, embeds) always fail open: the
// hide class never applies inside an embed scope, so embedded notes keep
// their own Properties.
function recordSheetScopeIsEmbed(scope) {
  return propertyCardScopeIsEmbed(scope);
}

class BobLedgerToolsRecordSheetMixin {
  recordPropertyCardHost() {
    if (this._recordPropertyCardHost) return this._recordPropertyCardHost;
    const plugin = this;
    this._recordPropertyCardHost = createPropertyCardHost({
      plugin,
      kind: "record",
      readingPriority: 49,
      allowEmbedDisplay: true,
      titleOwnership: true,
      fields: {
        active: "recordSheetActive",
        reading: "recordSheetReading",
        readingPending: "recordSheetReadingPending",
        readingTimers: "recordSheetReadingTimers",
        editors: "recordSheetEditors",
        editorScopes: "recordSheetEditorScopes",
        refreshTimer: "recordSheetRefreshTimer",
      },
      setTimeout: (fn, ms) => plugin.albumSetTimeout?.(fn, ms),
      clearTimeout: (id) => plugin.albumClearTimeout?.(id),
      pathOf: recordSheetPath,
      readingRoot: (el) => plugin.recordSheetReadingRoot(el),
      readingScope: (root) => plugin.recordSheetReadingScope(root),
      acceptReading: (el, ctx) => Boolean(el && ctx?.sourcePath && !notebookInsideCode(el)),
      paintReading: (el, path) => plugin.paintRecordSheetReading(el, path),
      removeReading: (root, scope, path) => plugin.recordSheetRemoveReading(root, scope, path),
      onBind: (widget, el, ctx) => {
        widget.viewFallback = false;
        let albumPath = "";
        try {
          albumPath = plugin.recordSheetCardModelFor?.(ctx.sourcePath)?.identity?.albumPath || "";
        } catch (_) {
          albumPath = "";
        }
        widget.albumPath = albumPath || plugin.recordSheetGateFor(ctx.sourcePath)?.albumPath || "";
        plugin.recordSheetEnsureWalkSource(ctx.sourcePath);
      },
      onUnbind: () => { plugin.recordSheetNotifyOwnership(); },
      onResolveSurface: (widget, root) => {
        if (!root) plugin.recordSheetRemoveStrays(widget.el, widget.path);
      },
      livePath: (view) => plugin.recordSheetLivePath(view),
      // Forward the host's CodeMirror update so viewport-only rebuilds can
      // skip BuildMounted. A one-arg wrapper dropped it and froze Live Preview.
      buildDecorations: (view, update) => plugin.buildRecordSheetDecorations(view, update),
      shouldRebuild: (update) => {
        const liveChanged = editorLivePreviewField && update.startState && update.state
          ? (() => {
            try {
              return update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField);
            } catch (_) {
              return false;
            }
          })()
          : false;
        // Pure cursor motion rebuilds only when it crosses the walk-line
        // reveal boundary; anything else reuses the cached decorations.
        // Document, viewport, path, and refresh-effect changes rebuild
        // through the shared host predicate, never through this gate.
        if (liveChanged) return true;
        return recordSheetSelectionNeedsRebuild(update?.view, update, plugin);
      },
      editorAttributes: (view) => plugin.recordSheetEditorAttributes(view),
      cleanEditor: (view) => plugin.recordSheetCleanEditor(view),
      workspaceEvents: ["layout-change", "file-open"],
      onWorkspaceEvent: () => plugin.scheduleRecordSheetReadingViewMount(),
      onSetup: () => {
        try { propertyCardFrontmatterCoordinatorBind?.(plugin, "record"); } catch (_) {}
        if (!(plugin.recordSheetEditorCache instanceof WeakMap)) plugin.recordSheetEditorCache = new WeakMap();
        if (!(plugin.recordSheetCollapsed instanceof Map)) plugin.recordSheetCollapsed = new Map();
        plugin.recordSheetFoldUnregister = typeof propertyCardRegisterFoldKind === "function"
          ? propertyCardRegisterFoldKind(plugin, "record", {
            toggle(path) {
              plugin.recordSheetSetCollapsed(path, !plugin.recordSheetIsCollapsed(path));
              return true;
            },
          })
          : null;
        if (!(plugin.recordSheetOverlays instanceof Map)) plugin.recordSheetOverlays = new Map();
        if (!(plugin.recordSheetOverlayTimers instanceof Map)) plugin.recordSheetOverlayTimers = new Map();
        if (!(plugin.recordSheetSourceCache instanceof Map)) plugin.recordSheetSourceCache = new Map();
        if (!(plugin.recordSheetSourceFlights instanceof Map)) plugin.recordSheetSourceFlights = new Map();
        if (!(plugin.recordSheetFootPendingScroll instanceof Set)) plugin.recordSheetFootPendingScroll = new Set();
        try {
          if (typeof propertyCardFootOnToggle === "function" && !plugin.recordSheetFootUntoggle) {
            plugin.recordSheetFootUntoggle = propertyCardFootOnToggle((path, open) => {
              if (open) plugin.recordSheetFootPendingScroll?.add?.(propertyCardFootPath(path));
              plugin.scheduleRecordSheetRefresh();
            });
          }
        } catch (_) {}
        try {
          if (typeof propertyCardFootRegisterPathResolver === "function" && !plugin.recordSheetFootUnresolver) {
            plugin.recordSheetFootUnresolver = propertyCardFootRegisterPathResolver((view) => {
              try {
                return plugin.recordSheetLivePath(view) || "";
              } catch (_) {
                return "";
              }
            });
          }
        } catch (_) {}
        try {
          const vault = plugin.app?.vault;
          if (vault && typeof vault.on === "function" && typeof plugin.registerEvent === "function") {
            plugin.registerEvent(vault.on("rename", (file, oldPath) => {
              try {
                if (typeof propertyCardFootRenamePath === "function") {
                  propertyCardFootRenamePath(oldPath, file?.path);
                }
              } catch (_) {}
              plugin.scheduleRecordSheetRefresh();
            }));
            plugin.registerEvent(vault.on("delete", (file) => {
              try {
                if (typeof propertyCardFootReleasePath === "function") {
                  propertyCardFootReleasePath(file?.path);
                }
              } catch (_) {}
              plugin.scheduleRecordSheetRefresh();
            }));
          }
        } catch (_) {}
        plugin.recordSheetOwnedKey = plugin.recordSheetOwnedKey || "";
        plugin.recordSheetDomBuilds = plugin.recordSheetDomBuilds || 0;
        plugin.recordSheetDay = plugin.recordSheetToday();
        plugin.recordSheetUnsubscribe = plugin.apiAlbumSubscribe?.((state) => {
          plugin.recordSheetLastState = state;
          const today = state && typeof state.today === "string" ? state.today : "";
          if (today) plugin.recordSheetDay = today;
          plugin.scheduleRecordSheetRefresh();
        }) || null;
        try {
          const cache = plugin.app?.metadataCache;
          if (cache && typeof cache.on === "function" && typeof plugin.registerEvent === "function") {
            plugin.registerEvent(cache.on("changed", (file) => {
              plugin.recordSheetOnMetadata(file);
              plugin.scheduleRecordSheetReadingViewMount();
            }));
          }
        } catch (_) {}
      },
      onDisposeStart: () => {
        try { plugin.recordSheetFoldUnregister?.(); } catch (_) {}
        plugin.recordSheetFoldUnregister = null;
        for (const path of plugin.recordSheetCollapsed?.keys?.() || []) {
          try { propertyCardFoldClearPendingReveal?.(path); } catch (_) {}
        }
        try { propertyCardFrontmatterCoordinatorReleaseKind?.(plugin, "record"); } catch (_) {}
        try { plugin.recordSheetFootUntoggle?.(); } catch (_) {}
        plugin.recordSheetFootUntoggle = null;
        try { plugin.recordSheetFootUnresolver?.(); } catch (_) {}
        plugin.recordSheetFootUnresolver = null;
        plugin.recordSheetUnsubscribe?.();
        plugin.recordSheetUnsubscribe = null;
        plugin.albumClearTimeout?.(plugin.recordSheetReadingViewMountTimer);
        plugin.recordSheetReadingViewMountTimer = null;
        for (const scope of plugin.recordSheetNativePropertiesScopes?.keys() || []) {
          plugin.recordSheetClearNativeProperties(scope);
        }
        for (const timer of plugin.recordSheetOverlayTimers?.values?.() || []) {
          plugin.albumClearTimeout?.(timer);
        }
      },
      onDisposeEnd: () => {
        plugin.recordSheetCollapsed?.clear?.();
        plugin.recordSheetFootPendingScroll?.clear?.();
        try {
          if (typeof propertyCardFootResetAll === "function") propertyCardFootResetAll();
        } catch (_) {}
        plugin.recordSheetOverlayTimers?.clear?.();
        plugin.recordSheetOverlays?.clear?.();
        plugin.recordSheetSourceCache?.clear?.();
        plugin.recordSheetSourceFlights?.clear?.();
        plugin.recordSheetOwnedKey = "";
      },
      onRefresh: () => { plugin.recordSheetNotifyOwnership(); },
    });
    return this._recordPropertyCardHost;
  }

  setupRecordSheet() {
    this.recordPropertyCardHost().setup();
  }

  teardownRecordSheet() {
    this.recordPropertyCardHost().dispose();
  }

  refreshRecordSheetForRollover(now = new Date()) {
    if (!this.recordSheetActive) return false;
    const today = this.recordSheetToday(now);
    if (!today || today === this.recordSheetDay) return false;
    this.recordSheetDay = today;
    this.scheduleRecordSheetRefresh();
    return true;
  }

  recordSheetToday(now = new Date()) {
    return typeof albumLocalDate === "function" ? albumLocalDate(now) : "";
  }

  recordSheetOnMetadata(file) {
    if (!this.recordSheetActive) return;
    const path = recordSheetPath(file && file.path);
    if (!path) return;
    if (this.recordSheetOverlayMatchesFrontmatter(path)) {
      this.recordSheetPushOverlay(path, null);
    }
    const owns = this.recordSheetOwnsPath(path);
    const openPath = this.recordSheetHasOpenPath(path);
    if (owns || openPath) {
      this.recordSheetSourceCache?.delete?.(path);
      this.recordSheetSourceFlights?.delete?.(path);
      this.recordSheetEnsureWalkSource(path);
    }
    // A metadata edit can make an open ordinary note eligible for a Record
    // Card again. Keep observing the open path after the first edit removes
    // ownership so the inverse transition can rebuild its sheet and hide
    // class without requiring the user to reopen the note.
    if (owns || this.recordSheetWatchesParent(path) || openPath) {
      this.scheduleRecordSheetRefresh();
    }
  }

  recordSheetHasOpenPath(path) {
    const wanted = recordSheetPath(path);
    if (!wanted) return false;
    try {
      return (this.app?.workspace?.getLeavesOfType?.("markdown") || []).some((leaf) =>
        recordSheetPath(leaf?.view?.file?.path) === wanted);
    } catch (_) {
      return false;
    }
  }

  recordSheetWatchesParent(path) {
    const want = recordSheetPath(path);
    for (const widget of this.recordSheetReading || []) {
      if (recordSheetPath(widget.albumPath) === want) return true;
    }
    for (const view of this.recordSheetEditors || []) {
      const cached = this.recordSheetEditorCache?.get?.(view);
      if (cached && recordSheetPath(cached.albumPath) === want) return true;
    }
    return false;
  }

  recordSheetState() {
    try {
      return typeof this.albumReportState === "function"
        ? this.albumReportState()
        : this.recordSheetLastState || null;
    } catch (_) {
      return this.recordSheetLastState || null;
    }
  }

  recordSheetDesktop() {
    return typeof albumHeaderIsDesktopPlatform === "function"
      ? albumHeaderIsDesktopPlatform()
      : false;
  }

  recordSheetFrontmatter(path) {
    let base = null;
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      const cache = file
        ? (typeof propertyCardSettledFileCache === "function"
          ? propertyCardSettledFileCache(this.app, file)
          : this.app?.metadataCache?.getFileCache?.(file))
        : null;
      base = cache && cache.frontmatter && typeof cache.frontmatter === "object" ? cache.frontmatter : null;
    } catch (_) {
      base = null;
    }
    try {
      if (typeof this.propertyOverlayFor === "function"
        && typeof propertyOverlayPaintFrontmatter === "function") {
        const overlay = this.propertyOverlayFor(path);
        if (overlay) return propertyOverlayPaintFrontmatter(base || {}, overlay);
      }
    } catch (_) {}
    return base;
  }

  recordSheetCache(path) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      return file
        ? (typeof propertyCardSettledFileCache === "function"
          ? propertyCardSettledFileCache(this.app, file)
          : this.app?.metadataCache?.getFileCache?.(file))
        : null;
    } catch (_) {
      return null;
    }
  }

  recordSheetGateFor(path) {
    const filePath = recordSheetPath(path);
    if (!filePath) return recordSheetFail("missing-path");
    return recordSheetGate({
      path: filePath,
      frontmatter: this.recordSheetFrontmatter(filePath),
      report: this.recordSheetState()?.report || null,
      desktop: this.recordSheetDesktop(),
      metadataCache: typeof propertyCardSettledMetadataCache === "function"
        ? propertyCardSettledMetadataCache(this.app) : this.app?.metadataCache,
      vault: this.app?.vault,
    });
  }

  recordSheetOwnsPath(path) {
    if (!this.recordSheetActive) return false;
    try {
      return this.recordSheetGateFor(path)?.mount === true;
    } catch (_) {
      return false;
    }
  }

  recordSheetIsCollapsed(path) {
    const key = recordSheetPath(path);
    const map = this.recordSheetCollapsed instanceof Map ? this.recordSheetCollapsed : new Map();
    this.recordSheetCollapsed = map;
    const stored = key && map.has(key) ? map.get(key) : null;
    const choice = typeof propertyCardFoldRestamp === "function"
      ? propertyCardFoldRestamp(propertyCardFoldChoiceFromStored(stored), "")
      : (typeof propertyCardFoldChoiceFromStored === "function" ? propertyCardFoldChoiceFromStored(stored) : null);
    if (key && choice && choice !== stored) map.set(key, choice);
    const open = typeof propertyCardFoldResolve === "function"
      ? propertyCardFoldResolve({
        choice,
        problems: "",
        foldDefault: typeof propertyCardSpecies === "function" ? propertyCardSpecies("record")?.foldDefault : true,
      })
      : stored !== true;
    return open !== true;
  }

  recordSheetSetCollapsed(path, collapsed) {
    const key = recordSheetPath(path);
    if (!(this.recordSheetCollapsed instanceof Map)) this.recordSheetCollapsed = new Map();
    if (key) {
      this.recordSheetCollapsed.set(key, typeof propertyCardFoldChoice === "function"
        ? propertyCardFoldChoice(collapsed !== true, "")
        : collapsed === true);
    }
    this.scheduleRecordSheetRefresh();
  }


  refreshRecordSheetOverlay(path, overlay) {
    const key = recordSheetPath(path);
    if (!key) return;
    if (!(this.recordSheetOverlays instanceof Map)) this.recordSheetOverlays = new Map();
    if (overlay) this.recordSheetOverlays.set(key, overlay);
    else this.recordSheetOverlays.delete(key);
    this.scheduleRecordSheetRefresh();
  }

  recordSheetPushOverlay(path, overlay, options = {}) {
    const key = recordSheetPath(path);
    if (!key) return null;
    if (!(this.recordSheetOverlayTimers instanceof Map)) this.recordSheetOverlayTimers = new Map();
    this.albumClearTimeout?.(this.recordSheetOverlayTimers.get(key));
    this.recordSheetOverlayTimers.delete(key);
    this.refreshRecordSheetOverlay(key, overlay || null);
    if (!overlay) return null;
    const ttl = Number.isFinite(options.ttlMs) && options.ttlMs >= 0
      ? options.ttlMs
      : RECORD_SHEET_OVERLAY_TTL_MS;
    if (ttl === 0) return overlay;
    const token = overlay;
    const timer = this.albumSetTimeout?.(() => {
      this.recordSheetOverlayTimers?.delete(key);
      if (this.recordSheetOverlays?.get?.(key) === token) {
        this.refreshRecordSheetOverlay(key, null);
      }
    }, ttl);
    if (timer !== undefined && timer !== null) this.recordSheetOverlayTimers.set(key, timer);
    return overlay;
  }

  recordSheetOverlayMatchesFrontmatter(path) {
    const key = recordSheetPath(path);
    const overlay = this.recordSheetOverlays?.get?.(key);
    if (!overlay || !overlay.properties || typeof overlay.properties !== "object") return false;
    const frontmatter = this.recordSheetFrontmatter(key) || {};
    const keys = new Set([
      ...Object.keys(overlay.properties),
      ...(Array.isArray(overlay.unsetKeys) ? overlay.unsetKeys.filter((item) => typeof item === "string") : []),
    ]);
    for (const propKey of keys) {
      const expected = Object.prototype.hasOwnProperty.call(overlay.properties, propKey)
        ? overlay.properties[propKey]
        : null;
      const actual = Object.prototype.hasOwnProperty.call(frontmatter, propKey) ? frontmatter[propKey] : null;
      const want = expected === undefined ? null : expected;
      const have = actual === undefined ? null : actual;
      if (JSON.stringify(want) !== JSON.stringify(have)) return false;
    }
    return keys.size > 0;
  }

  recordSheetHue(path) {
    try {
      return typeof notebookHostHueName === "function"
        ? notebookHostHueName(path, typeof propertyCardSettledMetadataCache === "function"
          ? propertyCardSettledMetadataCache(this.app) : this.app?.metadataCache, this.app?.vault)
        : "";
    } catch (_) {
      return "";
    }
  }

  recordSheetSubscription(path) {
    if (typeof bankSubscriptionIsRecordPath === "function" && !bankSubscriptionIsRecordPath(path)) return null;
    if (typeof bankSubscriptionHeaderModel !== "function") return null;
    try { this.ensureSubscriptionSurfacesSubscribe?.(); } catch (_) {}
    try {
      return bankSubscriptionHeaderModel(this.subscriptionSurfacesReport, path);
    } catch (_) {
      return null;
    }
  }

  recordSheetNotifyOwnership() {
    const owned = new Set();
    for (const widget of this.recordSheetReading || []) {
      const path = recordSheetPath(widget.path);
      if (path && this.recordSheetOwnsPath(path)) owned.add(path);
    }
    for (const view of this.recordSheetEditors || []) {
      const cached = this.recordSheetEditorCache?.get?.(view);
      const path = recordSheetPath(cached?.path || this.recordSheetLivePath(view));
      if (path && this.recordSheetOwnsPath(path)) owned.add(path);
    }
    const next = [...owned].sort().join("\0");
    if (next === this.recordSheetOwnedKey) return;
    this.recordSheetOwnedKey = next;
    this.scheduleSubscriptionSurfacesRefresh?.();
  }

  recordSheetModelFor(path, sourceText) {
    const gate = this.recordSheetGateFor(path);
    if (!gate.mount) return null;
    const cache = this.recordSheetCache(path);
    const state = this.recordSheetState();
    const currentSource = typeof sourceText === "string"
      ? sourceText
      : this.recordSheetSourceCache?.get?.(recordSheetPath(path));
    const heading = sourceText
      ? recordSheetFirstHeading(sourceText)
      : recordSheetHeadingFromCache(cache);
    const model = recordSheetModel({
      path,
      frontmatter: this.recordSheetFrontmatter(path) || {},
      report: state?.report || null,
      sourceText: currentSource,
      heading,
      clock: { now: new Date(), today: this.recordSheetDay || undefined },
      overlay: this.recordSheetOverlays?.get?.(recordSheetPath(path)) || null,
      metadataCache: typeof propertyCardSettledMetadataCache === "function"
        ? propertyCardSettledMetadataCache(this.app) : this.app?.metadataCache,
      vault: this.app?.vault,
      collapsed: this.recordSheetIsCollapsed(path),
      hue: this.recordSheetHue(path),
      subscription: this.recordSheetSubscription(path),
      gate,
    });
    const beats = model ? recordSheetBeatContext(state?.report, model.albumPath, recordSheetStemOf(model.path)) : null;
    if (beats) model.beats = beats;
    if (typeof recordWalkRequestSync === "function") recordWalkRequestSync(this, model?.walk);
    if (model?.walk) this.recordWalkAttachGroupRail?.(path, currentSource, model.walk);
    return model;
  }

  recordSheetOptions(path, model, surface = "reading") {
    return {
      sourcePath: path,
      hue: model?.hue || this.recordSheetHue(path),
      keyLive: typeof propertyCardFoldKeyLive === "function" ? propertyCardFoldKeyLive(this, surface) : false,
      handlers: {
        openPath: (target, event) => { void this.recordSheetOpenPath(target, path, event); },
        hoverLink: (event, targetEl, linktext) => this.recordSheetHoverLink(event, targetEl, linktext, path),
        toggleCollapsed: (next) => this.recordSheetSetCollapsed(path, next),
        jumpYaml: (key, line) => { void this.recordSheetJumpYaml(path, key, line); },
        jumpAlbumYaml: (line) => { void this.recordSheetJumpAlbumYaml(model?.albumPath, line); },
        openEdit: () => { void this.openRecordCard?.({ filePath: path }); },
        openField: (key) => { void this.openRecordCard?.({ filePath: path, field: key }); },
        openStage: (key) => { void this.openRecordCard?.({ filePath: path, field: key, stage: true }); },
      },
    };
  }

  async recordSheetOpenPath(target, sourcePath, event) {
    const path = recordSheetPath(target);
    if (!path) return { ok: false };
    try {
      const workspace = this.app?.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        const pane = typeof albumHeaderLinkPane === "function"
          ? albumHeaderLinkPane(event)
          : Boolean(event?.ctrlKey || event?.metaKey || event?.shiftKey || (event?.type === "auxclick" && event?.button === 1));
        await workspace.openLinkText(path.replace(/\.md$/i, ""), sourcePath || "", pane);
        return { ok: true };
      }
    } catch (_) {}
    return { ok: false };
  }

  recordSheetHoverLink(event, targetEl, linktext, sourcePath) {
    try {
      this.app?.workspace?.trigger?.("hover-link", {
        event,
        source: "bob-record-sheet",
        hoverParent: targetEl,
        targetEl,
        linktext: String(linktext || ""),
        sourcePath: String(sourcePath || ""),
      });
    } catch (_) {}
  }

  recordSheetMarkdownLeaf(path) {
    const target = recordSheetPath(path);
    try {
      const leaves = this.app?.workspace?.getLeavesOfType?.("markdown") || [];
      return leaves.find((leaf) => recordSheetPath(leaf?.view?.file?.path) === target)
        || this.app?.workspace?.getMostRecentLeaf?.()
        || this.app?.workspace?.activeLeaf
        || null;
    } catch (_) {
      return null;
    }
  }

  async recordSheetReadSource(path) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      if (file && this.app?.vault && typeof this.app.vault.read === "function") {
        return await this.app.vault.read(file);
      }
    } catch (_) {}
    try {
      const adapter = this.app?.vault?.adapter;
      if (adapter && typeof adapter.read === "function") return await adapter.read(path);
    } catch (_) {}
    return "";
  }

  recordSheetEnsureWalkSource(path) {
    const key = recordSheetPath(path);
    if (!key || !this.recordSheetActive) return null;
    if (!(this.recordSheetSourceCache instanceof Map)) this.recordSheetSourceCache = new Map();
    if (!(this.recordSheetSourceFlights instanceof Map)) this.recordSheetSourceFlights = new Map();
    if (this.recordSheetSourceCache.has(key)) return Promise.resolve(this.recordSheetSourceCache.get(key));
    if (this.recordSheetSourceFlights.has(key)) return this.recordSheetSourceFlights.get(key);
    const flight = Promise.resolve()
      .then(() => this.recordSheetReadSource(key))
      .then((source) => {
        if (!this.recordSheetActive || this.recordSheetSourceFlights.get(key) !== flight) return "";
        const text = String(source == null ? "" : source);
        this.recordSheetSourceCache.set(key, text);
        this.scheduleRecordSheetRefresh();
        return text;
      })
      .catch(() => "")
      .finally(() => {
        if (this.recordSheetSourceFlights.get(key) === flight) this.recordSheetSourceFlights.delete(key);
      });
    this.recordSheetSourceFlights.set(key, flight);
    return flight;
  }

  // The foot passes the inventory's exact 1-based source line (including
  // duplicate occurrences); without one, fall back to the first key line.
  async recordSheetJumpYaml(recordPath, key, line) {
    const path = recordSheetPath(recordPath);
    if (!path) return { ok: false, reason: "missing path" };
    if (Number.isInteger(line) && line > 0) return this.recordSheetOpenSource(path, line);
    let target = 1;
    try {
      const source = await this.recordSheetReadSource(path);
      target = recordSheetYamlKeyLine(source, key);
    } catch (_) {
      target = 1;
    }
    return this.recordSheetOpenSource(path, target);
  }

  async recordSheetJumpAlbumYaml(albumPath, line) {
    const path = recordSheetPath(albumPath);
    if (!path) return { ok: false, reason: "missing path" };
    const targetLine = Number.isInteger(line) && line > 0 ? line : 1;
    return this.recordSheetOpenSource(path, targetLine);
  }

  async recordSheetOpenSource(path, line) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path) || { path };
      const leaf = this.recordSheetMarkdownLeaf(path);
      if (leaf && typeof leaf.openFile === "function") {
        await leaf.openFile(file, { state: { mode: "source", source: true } });
      } else if (leaf && typeof leaf.setViewState === "function") {
        const current = typeof leaf.getViewState === "function" ? leaf.getViewState() : { type: "markdown", state: {} };
        await leaf.setViewState({
          ...(current || {}),
          type: "markdown",
          state: { ...((current && current.state) || {}), mode: "source", source: true, file: path },
        });
      } else if (this.app?.workspace?.openLinkText) {
        await this.app.workspace.openLinkText(path.replace(/\.md$/i, ""), path, false);
      }
      // Both Live Preview and raw YAML use mode: "source". Reopening the
      // same file can retain its current editor, so explicitly switch that view.
      if (typeof leaf?.view?.setState === "function") {
        await leaf.view.setState({
          ...(leaf.view.getState?.() || {}), mode: "source", source: true,
        }, { history: false });
      }
      if (leaf) this.app?.workspace?.setActiveLeaf?.(leaf, { focus: true });
      const editor = leaf?.view?.editor;
      const cursorLine = Number.isInteger(line) && line > 0 ? line - 1 : 0;
      if (editor && typeof editor.setCursor === "function") {
        editor.setCursor({ line: cursorLine, ch: 0 });
        if (typeof editor.scrollIntoView === "function") {
          editor.scrollIntoView({ from: { line: cursorLine, ch: 0 }, to: { line: cursorLine, ch: 0 } }, true);
        }
        editor.focus?.();
      }
      return { ok: true, line: cursorLine + 1 };
    } catch (_) {
      return { ok: false, reason: "source jump failed" };
    }
  }

  recordSheetReadingRoot(el) {
    return propertyCardReadingRoot(el);
  }

  recordSheetReadingScope(root) {
    return propertyCardReadingScope(root);
  }

  recordSheetNodeBelongs(node, root) {
    return propertyCardNodeBelongs(node, root);
  }

  recordSheetRemoveStrays(root, sourcePath) {
    for (const node of Array.from(root?.querySelectorAll?.(`.${RECORD_SHEET_CLASS}`) || [])) {
      if (node.getAttribute?.("data-cm-widget") === "true") continue;
      if (!node.closest?.(".cm-widgetBuffer, .cm-content")) continue;
      if (recordSheetPath(node.getAttribute?.("data-record-source")) !== recordSheetPath(sourcePath)) continue;
      node.remove?.();
    }
  }

  recordSheetBuildMounted(model, options, doc, extra = {}) {
    this.recordSheetDomBuilds = (this.recordSheetDomBuilds || 0) + 1;
    const sheet = recordSheetBuildEl(model, options, doc);
    const body = model && model.identity ? model.body : model;
    if (sheet && body) recordSheetAppendSubscriptionBand(sheet, body, options);
    // The rail is the card's floor, outside the collapsible body, in every
    // return: Reading and Live Preview, identity-only, broken-schema, and
    // collapsed. recordSheetAppendFoot is a no-op without the kit. Dock the
    // rail after the foot so it stays the last child even without insertBefore.
    if (sheet) this.recordSheetAppendFoot(sheet, model, options, doc, extra && extra.footSpec);
    if (sheet && extra.includeRail && extra.walk && typeof recordWalkRailBuildEl === "function") {
      const rail = recordWalkRailBuildEl(extra.walk, options, doc);
      if (rail) {
        sheet.classList.add("has-record-walk");
        if (typeof propertyCardFloorDock === "function") propertyCardFloorDock(sheet, rail);
        else sheet.appendChild(rail);
      }
    }
    return sheet;
  }

  recordSheetHasFrontmatterOnlyBody(source) {
    const text = String(source == null ? "" : source);
    const end = this.notebookHeaderFrontmatterEnd?.(text) ?? -1;
    if (end < 0) return false;
    return text.split(/\r?\n/).slice(end + 1).join("\n").trim() === "";
  }

  recordSheetReadingViewSurface(view) {
    try {
      const mode = typeof view?.getMode === "function" ? view.getMode() : "";
      if (mode && mode !== "preview") return null;
      const container = view?.containerEl || view?.contentEl || view?.dom;
      if (!container) return null;
      const preview = container.matches?.(".markdown-preview-view")
        ? container : container.querySelector?.(".markdown-preview-view");
      if (!preview) return null;
      const sizer = preview.querySelector?.(".markdown-preview-sizer");
      return this.recordSheetReadingRoot(sizer || preview);
    } catch (_) {
      return null;
    }
  }

  scheduleRecordSheetReadingViewMount() {
    if (!this.recordSheetActive || this.recordSheetReadingViewMountTimer != null) return;
    this.recordSheetReadingViewMountTimer = this.albumSetTimeout(() => {
      this.recordSheetReadingViewMountTimer = null;
      void this.mountRecordSheetFrontmatterOnlyViews();
    }, 0);
  }

  async mountRecordSheetFrontmatterOnlyViews() {
    if (!this.recordSheetActive) return;
    const workspace = this.app?.workspace;
    let leaves = [];
    try { leaves = workspace?.getLeavesOfType?.("markdown") || []; } catch (_) {}
    const seen = new Set();
    for (const leaf of leaves) {
      if (!this.recordSheetActive) return;
      const view = leaf?.view;
      const path = recordSheetPath(view?.file?.path);
      const surface = this.recordSheetReadingViewSurface(view);
      if (!path || !surface) continue;
      const source = await this.recordSheetReadSource(path);
      if (!this.recordSheetActive) return;
      if (!this.recordSheetHasFrontmatterOnlyBody(source)) continue;
      let widget = Array.from(this.recordSheetReading || []).find((item) =>
        item.viewFallback === true && item.view === view);
      if (widget && (widget.path !== path || widget.surface !== surface)) {
        this.recordSheetReading.delete(widget);
        this.recordSheetRemoveReading(widget.surface, widget.scope, widget.path);
        widget = null;
      }
      const owner = Array.from(this.recordSheetReading || []).find((item) =>
        item.surface === surface && item.path === path);
      if (owner && owner !== widget) {
        seen.add(owner);
        continue;
      }
      if (!widget) {
        widget = { el: surface, path, surface, scope: this.recordSheetReadingScope(surface), view, viewFallback: true };
        this.recordSheetReading.add(widget);
      }
      seen.add(widget);
    }
    for (const widget of Array.from(this.recordSheetReading || [])) {
      if (widget.viewFallback !== true || seen.has(widget)) continue;
      this.recordSheetReading.delete(widget);
      this.recordSheetRemoveReading(widget.surface, widget.scope, widget.path);
    }
    this.refreshRecordSheetReading();
  }

  recordSheetSetEditorHide(view, model) {
    try {
      const scope = this.recordSheetEditorScopes?.get?.(view) || view?.dom;
      if (!scope || !scope.classList) return;
      if (model?.hideEligible === true && !recordSheetScopeIsEmbed(scope)) scope.classList.add?.(RECORD_SHEET_HIDES_CLASS);
      else scope.classList.remove?.(RECORD_SHEET_HIDES_CLASS);
      this.recordSheetSetNativeProperties(scope, model);
    } catch (_) {}
  }

  renderRecordSheetInReading(el, ctx) {
    this.recordPropertyCardHost().renderInReading(el, ctx);
  }

  recordSheetBindReading(el, ctx, root) {
    return this.recordPropertyCardHost().bindReading(el, ctx, root);
  }

  refreshRecordSheetReading() {
    this.recordPropertyCardHost().refreshReading();
  }

  recordSheetLivePath(view) {
    try {
      return this.notebookCatalogLivePath?.(view) || null;
    } catch (_) {
      return null;
    }
  }

  recordSheetLivePreview(view) {
    try {
      if (editorLivePreviewField && view?.state?.field) {
        return view.state.field(editorLivePreviewField) === true;
      }
    } catch (_) {}
    return false;
  }

  recordSheetAnchor(view, text) {
    const anchor = this.notebookHeaderLiveAnchor?.(text) ?? -1;
    const frontmatterEnd = this.notebookHeaderFrontmatterEnd?.(text) ?? -1;
    let at = 0;
    if (anchor >= 0) {
      at = view.state.doc.line(anchor + 1).to;
    } else if (frontmatterEnd >= 0) {
      const nextLine = frontmatterEnd + 2;
      at = nextLine <= (view.state.doc.lines || 0)
        ? view.state.doc.line(nextLine).from
        : (view.state.doc.length || 0);
    }
    return at;
  }

  recordSheetSetEditorScope(view, enabled) {
    this.recordPropertyCardHost().setEditorScope(view, enabled, {
      scopeOf: (root) => {
        try {
          if (!root.matches?.(".cm-editor")) return root.closest?.(".cm-editor") || root;
        } catch (_) {}
        return root;
      },
      mark: (scope) => { scope?.classList?.add?.(RECORD_SHEET_SURFACE_CLASS); },
      unmark: (scope) => {
        this.recordSheetClearNativeProperties(scope);
        scope?.classList?.remove?.(RECORD_SHEET_SURFACE_CLASS);
        scope?.classList?.remove?.(RECORD_SHEET_HIDES_CLASS);
      },
    });
  }

  recordSheetCleanEditor(view) {
    try { propertyCardFrontmatterReleaseMounted?.(view?.dom, { plugin: this, kind: "record" }); } catch (_) {}
    try {
      const cached = this.recordSheetEditorCache?.get?.(view);
      if (typeof propertyCardFootReleaseScope === "function") {
        propertyCardFootReleaseScope(view?.dom, cached?.path);
      }
    } catch (_) {}
    this.recordSheetReleaseAdoption?.(view?.dom);
    this.recordPropertyCardHost().cleanEditor(view, {
      unmark: (scope) => {
        this.recordSheetClearNativeProperties(scope);
        scope?.classList?.remove?.(RECORD_SHEET_SURFACE_CLASS);
        scope?.classList?.remove?.(RECORD_SHEET_HIDES_CLASS);
      },
    });
    try { this.recordSheetEditorCache?.delete?.(view); } catch (_) {}
    this.recordSheetNotifyOwnership();
  }

  createRecordSheetExtension() {
    return this.recordPropertyCardHost().createExtension();
  }

  recordSheetEditorAttributes(view) {
    // CodeMirror replaces the editor's class attribute on focus/tab changes.
    // Declare our existing ownership through its facet so a mounted sheet never
    // temporarily exposes duplicate native fields while waiting for a rebuild.
    const scope = this.recordSheetEditorScopes?.get(view);
    if (!this.recordSheetActive || !scope) return {};
    const classes = [RECORD_SHEET_SURFACE_CLASS];
    if (this.recordSheetNativePropertiesScopes?.has(scope)) classes.push(RECORD_SHEET_HIDES_CLASS);
    return { class: classes.join(" ") };
  }

  refreshRecordSheetEditors() {
    this.recordPropertyCardHost().refreshEditors();
  }

  scheduleRecordSheetRefresh() {
    this.recordPropertyCardHost().scheduleRefresh();
  }
}
