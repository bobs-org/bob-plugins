// Root Card host (bob-cli-t6.2 card-core). Shared property-card host lifecycle
// and title-slot adoption, bank-grade fail-open, areas-report subscription,
// and the minute ticker for the midnight TIME rollover. Painting never writes
// and never spawns bob.
const ROOT_CARD_HOST_KIND = "root";
const ROOT_CARD_HOST_SURFACE_CLASS = "bob-root-card-surface";
const ROOT_CARD_READING_PRIORITY = 46;
const rootCardNodeSignatures = new WeakMap();

function rootCardParentIsRoot(frontmatter) {
  try {
    const parent = frontmatter && typeof frontmatter === "object" ? frontmatter.parent : "";
    let target = "";
    if (typeof trackCardLinkStem === "function") target = trackCardLinkStem(parent);
    else {
      let text = typeof parent === "string" ? parent.trim() : "";
      const wikilink = /^\[\[([^\]]+)\]\]$/.exec(text);
      if (wikilink) text = wikilink[1].split("|")[0].split("#")[0].trim();
      target = text.replace(/\.md$/i, "").trim();
    }
    return vaultRootIsLinkTarget(target);
  } catch (_) {
    return false;
  }
}

function rootCardPathIsDatedOrAllTime(path) {
  const key = vaultRootPathText(path);
  if (!key) return false;
  return key === "all_time.md" || /\d{4}/.test(key);
}

function rootCardPathCanChangeMembership(path, file, plugin) {
  const key = vaultRootPathText(path);
  if (!key) return false;
  if (/^[^/]+\.md$/i.test(key)) return true;
  try {
    const target = file && typeof file === "object" ? file : { path: key };
    const fm = plugin?.app?.metadataCache?.getFileCache?.(target)?.frontmatter;
    if (rootCardParentIsRoot(fm)) return true;
  } catch (_) {}
  return false;
}

function rootCardPathIsRelevant(path, file, plugin, options = {}) {
  const key = vaultRootPathText(path);
  if (!key) return false;
  if (vaultRootIsPath(key) || rootCardPathIsDatedOrAllTime(key)) return true;
  if (options.membership === true) return rootCardPathCanChangeMembership(key, file, plugin);
  return false;
}

function rootCardHandleSourceEvent(plugin, file, extraPath, options = {}) {
  if (plugin?.rootCardActive === false) return false;
  const paths = [];
  if (typeof extraPath === "string" && extraPath) paths.push(extraPath);
  if (file && typeof file.path === "string") paths.push(file.path);
  else if (typeof file === "string" && file) paths.push(file);
  for (const path of paths) {
    if (rootCardPathIsRelevant(path, file, plugin, options)) {
      try { plugin.scheduleRootCardRefresh?.(); } catch (_) {}
      return true;
    }
  }
  return false;
}

function rootCardMountedInSurface(root, sourcePath) {
  const path = vaultRootPathText(sourcePath);
  if (!root || !path) return false;
  try {
    for (const node of Array.from(root.querySelectorAll?.(`.${ROOT_CARD_SURFACE_CLASS}`) || [])) {
      if (vaultRootPathText(node.getAttribute?.(ROOT_CARD_MOUNT_ATTR)) !== path) continue;
      if (node.getAttribute?.("data-cm-widget") === "true") {
        if (root.matches?.(".cm-editor") && root.contains?.(node)) return true;
        continue;
      }
      if (propertyCardNodeBelongs(node, root)) return true;
    }
  } catch (_) {}
  return false;
}

function rootCardScopeDenied(scope, root) {
  for (const node of [scope, root]) {
    if (!node || typeof node.closest !== "function") continue;
    try {
      if (node.closest(".markdown-embed, .internal-embed, .hover-popover, .canvas-node, .print")) return true;
    } catch (_) {}
  }
  return false;
}

class BobLedgerToolsRootCardMixin {
  rootCardPropertyHost() {
    if (this._rootCardPropertyHost) return this._rootCardPropertyHost;
    const plugin = this;
    this._rootCardPropertyHost = createPropertyCardHost({
      plugin,
      kind: ROOT_CARD_HOST_KIND,
      readingPriority: ROOT_CARD_READING_PRIORITY,
      allowEmbedDisplay: false,
      titleOwnership: true,
      fields: {
        active: "rootCardActive",
        reading: "rootCardReading",
        readingPending: "rootCardReadingPending",
        readingTimers: "rootCardReadingTimers",
        editors: "rootCardEditors",
        editorScopes: "rootCardEditorScopes",
        refreshTimer: "rootCardRefreshTimer",
        keySlots: "rootCardKeySlots",
      },
      setTimeout: (fn, ms) => plugin.albumSetTimeout?.(fn, ms),
      clearTimeout: (id) => plugin.albumClearTimeout?.(id),
      pathOf: vaultRootPathText,
      readingRoot: (el) => plugin.rootCardReadingRoot(el),
      readingScope: (root) => plugin.rootCardReadingScope(root),
      acceptReading: (el, ctx) => Boolean(el && ctx?.sourcePath && !notebookInsideCode?.(el)),
      paintReading: (el, path) => plugin.paintRootCardReading(el, path),
      removeReading: (root, scope, path) => plugin.rootCardRemoveReading(root, scope, path),
      livePath: (view) => plugin.rootCardLivePath(view),
      buildDecorations: (view, update) => plugin.buildRootCardDecorations(view, update),
      shouldRebuild: (update) => {
        if (!editorLivePreviewField || !update?.startState || !update?.state) return false;
        try { return update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField); }
        catch (_) { return false; }
      },
      cleanEditor: (view) => plugin.rootCardCleanEditor(view),
      workspaceEvents: ["layout-change", "file-open", "active-leaf-change"],
      onSetup: () => plugin.rootCardOnSetup(),
      onDisposeStart: () => plugin.rootCardOnDisposeStart(),
      onDisposeEnd: () => plugin.rootCardOnDisposeEnd(),
    });
    return this._rootCardPropertyHost;
  }

  setupRootCard() {
    this.rootCardPropertyHost().setup();
  }

  teardownRootCard() {
    this.rootCardPropertyHost().dispose();
  }

  rootCardDesktop() {
    try { return typeof propertyCardDesktop === "function" && propertyCardDesktop() === true; }
    catch (_) { return false; }
  }

  rootCardReadingRoot(el) {
    try { return propertyCardReadingRoot(el); } catch (_) { return null; }
  }

  rootCardReadingScope(root) {
    try { return propertyCardReadingScope(root); } catch (_) { return root; }
  }

  rootCardFrontmatterFor(path) {
    try { return this.rootCardFrontmatter(path) || {}; } catch (_) { return {}; }
  }

  rootCardEligible(path, frontmatter) {
    const key = vaultRootPathText(path);
    if (!vaultRootIsPath(key)) return false;
    try {
      return propertyCardNoteSpecies({ path: key, frontmatter: frontmatter || this.rootCardFrontmatterFor(key) }) === ROOT_CARD_HOST_KIND;
    } catch (_) { return vaultRootIsPath(key); }
  }

  rootCardLivePreview(view) {
    try { return Boolean(editorLivePreviewField && view?.state?.field?.(editorLivePreviewField) === true); }
    catch (_) { return false; }
  }

  rootCardLivePath(view) {
    if (this.rootCardActive !== true || !this.rootCardDesktop() || !this.rootCardLivePreview(view)) return null;
    try {
      if (view?.dom?.closest?.(".markdown-embed, .internal-embed, .hover-popover, .canvas-node")) return null;
    } catch (_) {}
    let path = "";
    try { path = vaultRootPathText(view?.state?.field?.(editorInfoField)?.file?.path || view?.file?.path || ""); } catch (_) {}
    if (!path) {
      try { path = vaultRootPathText(this.app?.workspace?.getActiveFile?.()?.path || ""); } catch (_) {}
    }
    if (!path || !this.rootCardEligible(path, this.rootCardFrontmatterFor(path))) return null;
    return path;
  }

  rootCardAreasSnapshot() {
    try {
      if (typeof this.areasReportState === "function") return this.areasReportState();
    } catch (_) {}
    return { report: this.areasReport || null, unavailable: !this.areasReport, stale: false, error: this.areasReportError || null };
  }

  rootCardExistsByPath(path) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(vaultRootPathText(path));
      return Boolean(file && file.path);
    } catch (_) {
      return false;
    }
  }

  rootCardClock() {
    try {
      if (typeof this.minuteTickerClockNow === "function") {
        const now = this.minuteTickerClockNow();
        if (now instanceof Date && Number.isFinite(now.getTime())) return now;
      }
    } catch (_) {}
    return new Date();
  }

  rootCardModelFor(path, sourceText) {
    const key = vaultRootPathText(path);
    if (!this.rootCardEligible(key, this.rootCardFrontmatterFor(key))) return null;
    try {
      return vaultRootCardModel({
        path: key,
        frontmatter: this.rootCardFrontmatterFor(key),
        sourceText: typeof sourceText === "string" ? sourceText : this.rootCardSourceCache?.get?.(key),
        areas: this.rootCardAreasSnapshot(),
        clock: this.rootCardClock(),
        existsByPath: (target) => this.rootCardExistsByPath(target),
      });
    } catch (_) { return null; }
  }

  rootCardOpenSummary(path) {
    const filePath = vaultRootPathText(path) || vaultRootPath();
    if (typeof this.openPropertyEditor !== "function") return false;
    try { return this.openPropertyEditor({ filePath, key: "summary" }); } catch (_) { return false; }
  }

  rootCardOpenLint(path, key) {
    const filePath = vaultRootPathText(path) || vaultRootPath();
    if (typeof this.openPropertyEditor !== "function") return false;
    try { return this.openPropertyEditor({ filePath, key }); } catch (_) { return false; }
  }

  rootCardOpenPath(target, sourcePath, event) {
    const path = String(target || "").replace(/\.md$/i, "");
    if (!path) return false;
    try {
      const workspace = this.app?.workspace;
      if (!workspace || typeof workspace.openLinkText !== "function") return false;
      let pane = Boolean(event && (event.ctrlKey || event.metaKey));
      if (event && event.type === "auxclick" && event.button === 1) pane = "tab";
      try {
        if (typeof Keymap !== "undefined" && Keymap && typeof Keymap.isModEvent === "function") {
          pane = Keymap.isModEvent(event);
        }
      } catch (_) {}
      void workspace.openLinkText(path, sourcePath || vaultRootPath(), pane);
      return true;
    } catch (_) {
      return false;
    }
  }

  rootCardHoverLink(target, event, node, sourcePath) {
    try {
      this.app?.workspace?.trigger?.("hover-link", {
        event,
        source: "bob-root-card",
        hoverParent: node,
        targetEl: node,
        linktext: String(target || "").replace(/\.md$/i, ""),
        sourcePath: sourcePath || vaultRootPath(),
      });
    } catch (_) {}
  }

  rootCardRegisterSummaryKey() {
    if (this.rootCardSummaryKeyRegistered === true) return true;
    if (typeof this.registerPropertyCard !== "function") return false;
    this.rootCardSummaryKeyRegistered = this.registerPropertyCard({
      kind: ROOT_CARD_HOST_KIND,
      match: ({ path, frontmatter } = {}) => this.rootCardEligible(path, frontmatter),
      open: ({ path } = {}) => { void this.rootCardOpenSummary(path); },
    });
    return this.rootCardSummaryKeyRegistered;
  }

  rootCardUnregisterSummaryKey() {
    if (this.rootCardSummaryKeyRegistered === true) {
      try { this.unregisterPropertyCard?.(ROOT_CARD_HOST_KIND); } catch (_) {}
    }
    this.rootCardSummaryKeyRegistered = false;
  }

  rootCardOnSetup() {
    try { propertyCardFrontmatterCoordinatorBind?.(this, ROOT_CARD_HOST_KIND); } catch (_) {}
    try { this.rootCardFootBind?.(); } catch (_) {}
    this.rootCardRegisterSummaryKey();
    try {
      if (typeof this.apiAreasSubscribe === "function" && !this.rootCardAreasUnsub) {
        this.rootCardAreasUnsub = this.apiAreasSubscribe(() => this.scheduleRootCardRefresh());
      }
    } catch (_) {}
    try {
      if (typeof this.subscribeMinuteTick === "function" && !this.minuteTickerSubs?.has("root-card-day")) {
        this.subscribeMinuteTick("root-card-day", (now) => this.rootCardOnMinuteTick(now));
      }
    } catch (_) {}
    try {
      const cache = this.app?.metadataCache;
      if (cache && typeof cache.on === "function" && typeof this.registerEvent === "function" && !this.rootCardMetaBound) {
        this.rootCardMetaBound = true;
        this.registerEvent(cache.on("changed", (file) => rootCardHandleSourceEvent(this, file)));
      }
    } catch (_) {}
    try {
      const vault = this.app?.vault;
      if (vault && typeof vault.on === "function" && typeof this.registerEvent === "function" && !this.rootCardVaultBound) {
        this.rootCardVaultBound = true;
        this.registerEvent(vault.on("create", (file) => rootCardHandleSourceEvent(this, file, null, { membership: true })));
        this.registerEvent(vault.on("delete", (file) => rootCardHandleSourceEvent(this, file, null, { membership: true })));
        this.registerEvent(vault.on("rename", (file, oldPath) => {
          rootCardHandleSourceEvent(this, file, oldPath, { membership: true });
        }));
      }
    } catch (_) {}
  }

  rootCardOnMinuteTick(now) {
    try {
      const clock = now instanceof Date ? now : this.rootCardClock();
      const stamp = `${clock.getFullYear()}-${clock.getMonth()}-${clock.getDate()}`;
      if (this.rootCardDayStamp === stamp) return;
      this.rootCardDayStamp = stamp;
      this.scheduleRootCardRefresh();
    } catch (_) {}
  }

  rootCardOnDisposeStart() {
    try { this.rootCardReleaseFrontmatterKind?.(); } catch (_) {}
    try { this.rootCardFootUnbind?.(); } catch (_) {}
    this.rootCardUnregisterSummaryKey();
    try { this.rootCardAreasUnsub?.(); } catch (_) {}
    this.rootCardAreasUnsub = null;
    try { this.unsubscribeMinuteTick?.("root-card-day"); } catch (_) {}
  }

  rootCardOnDisposeEnd() {
    this.rootCardMetaBound = false;
    this.rootCardVaultBound = false;
    this.rootCardDayStamp = "";
  }

  rootCardReleaseFrontmatterKind() {
    try { return propertyCardFrontmatterCoordinatorReleaseKind?.(this, ROOT_CARD_HOST_KIND) || 0; }
    catch (_) { return 0; }
  }

  rootCardOwnMountedFrontmatter(scope, view, path, mount, sourceText, currentPath) {
    if (typeof propertyCardFrontmatterOwnMounted !== "function") return null;
    const plugin = this;
    const sourceFor = () => {
      if (view?.state?.doc && typeof view.state.doc.toString === "function") return view.state.doc.toString();
      return plugin.rootCardSourceCache?.get?.(vaultRootPathText(path));
    };
    return propertyCardFrontmatterOwnMounted(plugin, {
      scope,
      view: view && view.dom === scope ? view : null,
      path,
      kind: ROOT_CARD_HOST_KIND,
      mount,
      sourceText,
      getSource: sourceFor,
      currentPath,
      isCurrent: () => {
        const source = sourceFor();
        return Boolean(source && plugin.rootCardModelFor(path, source));
      },
      active: () => plugin.rootCardActive === true,
    });
  }

  rootCardPaintOptions(path, extra) {
    return {
      reducedMotion: propertyCardFootReducedMotion?.() === true,
      keyLive: extra?.keyLive === true,
      sourcePath: path,
      onAddSummary: () => { void this.rootCardOpenSummary(path); },
      onOpenLint: (key) => { void this.rootCardOpenLint(path, key); },
      onLink: (target, event) => { void this.rootCardOpenPath(target, path, event); },
      onHoverLink: (target, event, node) => this.rootCardHoverLink(target, event, node, path),
      footSpec: extra?.footSpec,
      appendFoot: (parent, currentModel, ownerDoc) => this.rootCardAppendFoot(parent, path, currentModel, ownerDoc, extra?.footSpec, extra),
    };
  }

  rootCardBuildMounted(model, options, doc) {
    let card = null;
    try { card = rootCardBuildEl(doc, model, options); } catch (_) {}
    if (!card) return null;
    try { card.setAttribute(ROOT_CARD_MOUNT_ATTR, model.path); } catch (_) {}
    return card;
  }

  rootCardSignature(model, extra = {}) {
    try {
      return JSON.stringify([
        model,
        extra?.footDigest || "",
        extra?.cabinetDigest || "",
        extra?.footOpen === true,
        extra?.editorAvailable === true,
        extra?.keyLive === true,
      ]);
    } catch (_) { return ""; }
  }

  rootCardFocusKey(node, doc) {
    try {
      const active = doc?.activeElement;
      if (!active || !node?.contains?.(active)) return "";
      for (const name of ["data-foot-focus", "data-lint-key"]) {
        const value = active.getAttribute?.(name);
        if (value) return `${name}:${value}`;
      }
      return active.getAttribute?.("aria-label") || "";
    } catch (_) { return ""; }
  }

  rootCardRestoreFocus(node, key) {
    if (!key || !node?.querySelector) return;
    try {
      const separator = key.indexOf(":");
      const name = separator >= 0 ? key.slice(0, separator) : "aria-label";
      const value = separator >= 0 ? key.slice(separator + 1) : key;
      const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(value) : value.replace(/["\\]/g, "\\$&");
      node.querySelector(`[${name}="${escaped}"]`)?.focus?.();
    } catch (_) {}
  }

  rootCardReadingAnchor(root) {
    try {
      return Array.from(root?.querySelectorAll?.("h1") || []).find((node) => !notebookInsideCode?.(node)) || null;
    } catch (_) { return null; }
  }

  rootCardBodyNodes(root, sourcePath, exclude = null) {
    const path = vaultRootPathText(sourcePath);
    return Array.from(root?.querySelectorAll?.(`.${ROOT_CARD_SURFACE_CLASS}`) || []).filter((node) => {
      if (node === exclude || !propertyCardNodeBelongs(node, root) || node.getAttribute?.("data-cm-widget") === "true") return false;
      const ownedPath = vaultRootPathText(node.getAttribute?.(ROOT_CARD_MOUNT_ATTR));
      return !path || !ownedPath || ownedPath === path;
    });
  }

  rootCardRemoveStrays(root, sourcePath) {
    const path = vaultRootPathText(sourcePath);
    for (const node of Array.from(root?.querySelectorAll?.(`.${ROOT_CARD_SURFACE_CLASS}`) || [])) {
      if (node.getAttribute?.("data-cm-widget") !== "true") continue;
      if (vaultRootPathText(node.getAttribute?.(ROOT_CARD_MOUNT_ATTR)) !== path) continue;
      try { node.remove?.(); } catch (_) {}
    }
  }

  paintRootCardReading(el, sourcePath) {
    const path = vaultRootPathText(sourcePath);
    const root = this.rootCardReadingRoot(el);
    const scope = this.rootCardReadingScope(root);
    if (!root || !path) return null;
    if (rootCardScopeDenied(scope, root) || !this.rootCardDesktop()) {
      this.rootCardRemoveReading(root, scope, path);
      return null;
    }
    this.rootCardRemoveStrays(root, path);
    void this.rootCardEnsureSource?.(path);
    const sourceText = this.rootCardSourceCache?.get?.(path);
    const model = this.rootCardModelFor(path, sourceText);
    const reading = scope?.classList?.contains?.("markdown-preview-view")
      ? propertyCardReadingViewFor(this.app, scope) : null;
    if (!model || (reading?.currentPath?.() && vaultRootPathText(reading.currentPath()) !== path)) {
      this.rootCardRemoveReading(root, scope, path);
      return null;
    }
    const doc = (typeof document !== "undefined" ? document : null) || root?.ownerDocument || null;
    if (!doc || typeof doc.createElement !== "function") {
      this.rootCardRemoveReading(root, scope, path);
      return null;
    }
    const adopted = propertyCardAdoptedEntry(scope);
    const slotNode = adopted && adopted.path === path && adopted.kind === ROOT_CARD_HOST_KIND && adopted.mode === "slot"
      ? adopted.node : null;
    const bodyNodes = this.rootCardBodyNodes(root, path, slotNode);
    let card = slotNode || bodyNodes[0] || null;
    const focusKey = this.rootCardFocusKey(card, doc);
    const extra = this.rootCardFootExtra(path, model);
    const options = this.rootCardPaintOptions(path, extra);
    const signature = this.rootCardSignature(model, {
      ...extra,
      editorAvailable: typeof this.openPropertyEditor === "function",
    });
    if (!card || rootCardNodeSignatures.get(card) !== signature) {
      let fresh = null;
      try { fresh = this.rootCardBuildMounted(model, options, doc); } catch (_) {}
      if (!fresh) {
        this.rootCardRemoveReading(root, scope, path);
        return null;
      }
      card = card ? propertyCardAdoptPatch(card, fresh) : fresh;
      rootCardNodeSignatures.set(card, signature);
    }
    for (const node of bodyNodes) if (node !== card) { try { node.remove?.(); } catch (_) {} }

    const plugin = this;
    const currentPath = reading?.currentPath || (() => "");
    const ownFrontmatter = (mount) => plugin.rootCardOwnMountedFrontmatter(
      scope, reading?.view || null, path, mount, plugin.rootCardSourceCache?.get?.(path), currentPath,
    );
    const adoption = propertyCardAdoptTitle(scope, card, {
      path,
      kind: ROOT_CARD_HOST_KIND,
      view: reading?.view || null,
      currentPath,
      recognizer: propertyCardHomeTitleRecognizer(model.title.text),
      onLost: () => this.scheduleRootCardRefresh(),
      onMount: (mount) => { void ownFrontmatter(mount); },
    });
    if (adoption.mode !== "slot") {
      try {
        const anchor = this.rootCardReadingAnchor(root);
        if (anchor?.parentNode?.insertBefore) anchor.parentNode.insertBefore(card, anchor.nextSibling || null);
        else if (root.insertBefore) root.insertBefore(card, root.firstChild || null);
        else root.prepend?.(card);
      } catch (_) {
        this.rootCardRemoveReading(root, scope, path);
        return null;
      }
      propertyCardFrontmatterReleaseMounted?.(scope, { plugin: this, kind: ROOT_CARD_HOST_KIND, path });
    } else {
      void ownFrontmatter(card);
    }
    scope?.classList?.add?.(ROOT_CARD_HOST_SURFACE_CLASS);
    this.rootCardTrackFoot?.(scope || root, path, card);
    this.rootCardRestoreFocus(card, focusKey);
    void this.rootCardEnsureSource?.(path);
    return card;
  }

  rootCardRemoveReading(root, scope = root, sourcePath = "") {
    const path = vaultRootPathText(sourcePath);
    if (!root) return;
    try { this.rootCardTrackFoot?.(scope, path, null); } catch (_) {}
    try { propertyCardAdoptRelease?.(scope, path || undefined, ROOT_CARD_HOST_KIND, { preserveFallback: true }); } catch (_) {}
    try { propertyCardFrontmatterReleaseMounted?.(scope, { plugin: this, kind: ROOT_CARD_HOST_KIND, path }); } catch (_) {}
    for (const node of Array.from(root.querySelectorAll?.(`.${ROOT_CARD_SURFACE_CLASS}`) || [])) {
      if (!propertyCardNodeBelongs(node, root)) continue;
      const ownedPath = vaultRootPathText(node.getAttribute?.(ROOT_CARD_MOUNT_ATTR));
      if (path && ownedPath && ownedPath !== path) continue;
      try { node.remove?.(); } catch (_) { try { node.parentNode?.removeChild?.(node); } catch (__) {} }
    }
    if (!Array.from(this.rootCardReading || []).some((item) => item.surface === root && item.path !== path)) {
      scope?.classList?.remove?.(ROOT_CARD_HOST_SURFACE_CLASS);
    }
  }

  rootCardSetEditorScope(view, enabled) {
    try {
      return this.rootCardPropertyHost().setEditorScope(view, enabled, {
        scopeOf: (root) => root?.closest?.(".markdown-source-view") || root?.closest?.(".markdown-preview-view") || root,
        mark: (scope) => scope?.classList?.add?.(ROOT_CARD_HOST_SURFACE_CLASS),
        unmark: (scope) => scope?.classList?.remove?.(ROOT_CARD_HOST_SURFACE_CLASS),
      });
    } catch (_) { return null; }
  }

  rootCardCleanEditor(view) {
    const scope = view?.dom || null;
    const path = vaultRootPathText(this.rootCardLivePath(view) || "");
    try { this.rootCardTrackFoot?.(scope, path, null); } catch (_) {}
    try { propertyCardAdoptRelease?.(scope, path || undefined, ROOT_CARD_HOST_KIND, { preserveFallback: true }); } catch (_) {}
    try { propertyCardFrontmatterReleaseMounted?.(scope, { plugin: this, kind: ROOT_CARD_HOST_KIND, path }); } catch (_) {}
    try { this.rootCardPropertyHost().cleanEditor(view, { unmark: (root) => root?.classList?.remove?.(ROOT_CARD_HOST_SURFACE_CLASS) }); } catch (_) {}
  }

  buildRootCardDecorations(view) {
    try {
      if (!Decoration || !RangeSetBuilder || !WidgetType || !view?.state?.doc) return Decoration?.none || null;
      const path = this.rootCardLivePath(view);
      if (!path) {
        this.rootCardCleanEditor(view);
        return Decoration.none;
      }
      const sourceText = view.state.doc.toString();
      this.rootCardRememberSource(path, sourceText);
      const model = this.rootCardModelFor(path, sourceText);
      if (!model) {
        this.rootCardCleanEditor(view);
        return Decoration.none;
      }
      const doc = view.dom?.ownerDocument || (typeof document !== "undefined" ? document : null);
      const extra = this.rootCardFootExtra(path, model);
      extra.keyLive = propertyCardFoldKeyLive?.(this, "live-preview") === true;
      const options = this.rootCardPaintOptions(path, extra);
      const signature = this.rootCardSignature(model, {
        ...extra,
        editorAvailable: typeof this.openPropertyEditor === "function",
        keyLive: extra.keyLive,
      });
      const adopted = propertyCardAdoptedEntry(view.dom);
      let card = adopted && adopted.path === path && adopted.kind === ROOT_CARD_HOST_KIND && adopted.mode === "slot"
        ? adopted.node : null;
      if (!card || rootCardNodeSignatures.get(card) !== signature) {
        const fresh = this.rootCardBuildMounted(model, options, doc);
        if (!fresh) {
          this.rootCardCleanEditor(view);
          return Decoration.none;
        }
        if (card) this.rootCardPatchLive(view, adopted, fresh, signature);
        else { card = fresh; rootCardNodeSignatures.set(card, signature); }
      }
      const plugin = this;
      const currentPath = () => plugin.rootCardLivePath(view) || "";
      const adoption = propertyCardAdoptTitle(view.dom, card, {
        path,
        kind: ROOT_CARD_HOST_KIND,
        view,
        currentPath,
        recognizer: propertyCardHomeTitleRecognizer(model.title.text),
        onLost: () => this.scheduleRootCardRefresh(),
        onMount: (mount) => {
          const text = view?.state?.doc?.toString?.() || sourceText;
          void plugin.rootCardOwnMountedFrontmatter(view.dom, view, path, mount, text, currentPath);
        },
      });
      this.rootCardTrackFoot?.(view.dom, path, card);
      if (adoption.mode === "slot") {
        void this.rootCardOwnMountedFrontmatter(view.dom, view, path, card, sourceText, currentPath);
        this.rootCardEnsureSource(path);
        return Decoration.none;
      }
      let frontmatterEnd = -1;
      try {
        if (typeof this.notebookHeaderFrontmatterEnd === "function") {
          frontmatterEnd = this.notebookHeaderFrontmatterEnd(sourceText);
        }
      } catch (_) {}
      const widget = new class extends WidgetType {
        constructor() { super(); this.path = path; this.signature = signature; }
        eq(other) { return Boolean(other && other.path === this.path && other.signature === this.signature); }
        toDOM() {
          card.setAttribute?.("data-cm-widget", "true");
          card.setAttribute?.(ROOT_CARD_MOUNT_ATTR, path);
          return card;
        }
        destroy() {}
      }();
      let at = 0;
      if (frontmatterEnd >= 0) {
        try {
          const nextLine = frontmatterEnd + 2;
          at = nextLine <= (view.state.doc.lines || 0)
            ? view.state.doc.line(nextLine).from : view.state.doc.length || 0;
        } catch (_) {}
      }
      const builder = new RangeSetBuilder();
      builder.add(at, at, Decoration.widget({ widget, side: 1 }));
      this.rootCardEnsureSource(path);
      return builder.finish();
    } catch (_) {
      try { this.rootCardCleanEditor(view); } catch (__) {}
      return Decoration?.none || null;
    }
  }

  rootCardPatchLive(view, adopted, fresh, signature) {
    try {
      const patched = propertyCardAdoptPatch(adopted.node, fresh);
      rootCardNodeSignatures.set(patched, signature);
      if (adopted.pending === true) return true;
      const effect = this.rootCardPropertyHost().ensureRefreshEffect();
      if (effect && typeof view.dispatch === "function") view.dispatch({ effects: effect.of({ refresh: true }) });
      else this.scheduleRootCardRefresh();
      return true;
    } catch (_) { return false; }
  }

  rootCardJumpYaml(path, key, line) {
    try {
      if (typeof this.homeCardJumpYaml === "function") return this.homeCardJumpYaml(path, key, line);
    } catch (_) {}
    return false;
  }

  scheduleRootCardRefresh() {
    try { this.rootCardPropertyHost()?.scheduleRefresh?.(); } catch (_) {}
  }
}
