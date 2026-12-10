// Ref Card Chapters cabinet provider (bob-cli-wa.7.1.2). Absorbs the stored
// `[!chapters]` catalog when the hide plan and matching are valid. Paint
// reads the cached detail only; subscriptions live on mount, never paint.
const cabinetChaptersSubscriptions = new WeakMap();
const cabinetChaptersLastApplies = new Map();

function cabinetChaptersSourceFor(plugin, context = {}) {
  try {
    if (typeof context.source === "string" && context.source) return context.source;
  } catch (_) {}
  try {
    if (typeof propertyCardCabinetContextSource === "function") {
      const source = propertyCardCabinetContextSource(context, context.path);
      if (typeof source === "string" && source) return source;
    }
  } catch (_) {}
  try {
    const path = cabinetChaptersPath(context.path);
    const cached = plugin?.refNoteCardSourceCache?.get?.(path);
    if (typeof cached === "string") return cached;
  } catch (_) {}
  return "";
}

function cabinetChaptersSnapshotFor(plugin, context = {}) {
  try {
    const path = cabinetChaptersPath(context.path);
    const species = String(context.species || "");
    if (!path || species !== "ref") return null;
    const source = cabinetChaptersSourceFor(plugin, { ...context, path });
    if (!source || !source.trim()) return null;
    const scans = typeof propertyCardCatalogRegions === "function" ? propertyCardCatalogRegions(source) : null;
    const scan = scans && scans.chapters ? scans.chapters : { regions: [], damage: null };
    if (scan.damage || !Array.isArray(scan.regions) || scan.regions.length === 0) return null;
    const region = scan.regions[0];
    const spec = typeof propertyCardCabinetRegionSpec === "function"
      ? propertyCardCabinetRegionSpec(CABINET_CHAPTERS_KIND) : null;
    if (typeof propertyCardCatalogRegionRowsManaged === "function"
      && !propertyCardCatalogRegionRowsManaged(region, spec || { kind: CABINET_CHAPTERS_KIND, callout: "chapters" })) {
      return null;
    }
    const parsed = cabinetChaptersParseRegion(region);
    if (!parsed) return null;
    const book = cabinetChaptersBookFor(plugin, path);
    if (!book) return null;
    const detail = cabinetChaptersCachedDetail(plugin, path);
    const join = cabinetChaptersJoin(parsed, detail, book, plugin);
    // Cabinets absorb only when working: require a valid join so the
    // stored callout fails open while detail is incomplete or mismatched.
    if (!join || join.match !== "valid") return null;
    const hidePlan = typeof propertyCardCatalogRegionForHide === "function"
      ? propertyCardCatalogRegionForHide(source, CABINET_CHAPTERS_KIND) : null;
    if (!hidePlan || hidePlan.damage) return null;
    const header = cabinetChaptersHeader(join, book);
    return {
      path, source, region, parsed, book, detail, join, hidePlan, header,
    };
  } catch (_) {
    return null;
  }
}

function cabinetChaptersAppliesFor(plugin, context = {}) {
  try {
    const snapshot = cabinetChaptersSnapshotFor(plugin, context);
    if (!snapshot) return null;
    const key = snapshot.path;
    try { cabinetChaptersLastApplies.set(key, snapshot); } catch (_) {}
    return {
      summary: snapshot.header.summary,
      count: snapshot.header.count,
      meta: snapshot.header.meta,
      metaTitle: snapshot.header.metaTitle || snapshot.header.meta,
      plan: snapshot.hidePlan,
      region: snapshot.region,
      join: snapshot.join,
    };
  } catch (_) {
    return null;
  }
}

function cabinetChaptersPaintKeyFor(plugin, path) {
  try {
    const key = cabinetChaptersPath(path);
    if (!key) return "";
    const snapshot = cabinetChaptersSnapshotFor(plugin, { path: key, species: "ref" });
    if (!snapshot) {
      const book = cabinetChaptersBookFor(plugin, key);
      const detail = cabinetChaptersCachedDetail(plugin, key);
      return JSON.stringify([key, book && book.project || "", detail && detail.status || ""]);
    }
    return cabinetChaptersPaintDigest(snapshot.join, snapshot.book, snapshot.hidePlan);
  } catch (_) {
    return "";
  }
}

function cabinetChaptersSubscriptionsFor(plugin) {
  let store = cabinetChaptersSubscriptions.get(plugin);
  if (!(store instanceof Map)) {
    store = new Map();
    try { cabinetChaptersSubscriptions.set(plugin, store); } catch (_) {}
  }
  return store;
}

function cabinetChaptersReleaseSubscription(plugin, path) {
  try {
    const key = cabinetChaptersPath(path);
    const store = cabinetChaptersSubscriptions.get(plugin);
    const entry = store instanceof Map && key ? store.get(key) : null;
    if (entry && typeof entry.release === "function") {
      try { entry.release(); } catch (_) {}
    }
    if (store instanceof Map && key) store.delete(key);
  } catch (_) {}
}

function cabinetChaptersReleaseAllForPlugin(plugin) {
  try {
    const store = cabinetChaptersSubscriptions.get(plugin);
    if (!(store instanceof Map)) return;
    for (const entry of store.values()) {
      try { if (typeof entry.release === "function") entry.release(); } catch (_) {}
    }
    store.clear();
  } catch (_) {}
  try { cabinetChaptersLastApplies.clear(); } catch (_) {}
}

function cabinetChaptersEnsureSubscription(plugin, path) {
  const key = cabinetChaptersPath(path);
  if (!key || !plugin || typeof plugin.apiRefLibraryDetailSubscribe !== "function") return false;
  const store = cabinetChaptersSubscriptionsFor(plugin);
  if (store.has(key)) return true;
  let release = null;
  try {
    const entry = {
      refs: 1,
      release: null,
      refreshSignature: null,
    };
    store.set(key, entry);
    release = plugin.apiRefLibraryDetailSubscribe((state) => {
      const signature = JSON.stringify([
        state?.status || "",
        state?.stale === true,
        state?.error?.code || "",
        state?.book?.project || "",
      ]);
      const old = entry.refreshSignature;
      entry.refreshSignature = signature;
      if (old === null || old === signature || state?.status === "loading") return;
      try { plugin.scheduleRefNoteCardRefresh?.(); } catch (_) {}
    }, { path: key, request: false });
    if (typeof release !== "function") {
      store.delete(key);
      return false;
    }
    entry.release = release;
    try {
      if (typeof plugin.apiRefLibraryDetailRequest === "function") {
        void plugin.apiRefLibraryDetailRequest(key).catch(() => {});
      }
    } catch (_) {}
    return true;
  } catch (_) {
    try { if (typeof release === "function") release(); } catch (_) {}
    store.delete(key);
    return false;
  }
}

function cabinetChaptersAcquireSubscription(plugin, path) {
  try {
    const key = cabinetChaptersPath(path);
    if (!key || !plugin || typeof plugin.apiRefLibraryDetailSubscribe !== "function") return () => false;
    const store = cabinetChaptersSubscriptionsFor(plugin);
    const existing = store.get(key);
    if (existing) {
      existing.refs = Math.max(0, Number(existing.refs) || 0) + 1;
      let held = true;
      return () => {
        if (!held) return false;
        held = false;
        existing.refs = Math.max(0, existing.refs - 1);
        if (existing.refs === 0 && store.get(key) === existing) {
          try { existing.release?.(); } catch (_) {}
          store.delete(key);
        }
        return true;
      };
    }
    if (!cabinetChaptersEnsureSubscription(plugin, key)) return () => false;
    const entry = store.get(key);
    if (!entry) return () => false;
    // The first stack lease was created by EnsureSubscription above.
    let held = true;
    return () => {
      if (!held) return false;
      held = false;
      entry.refs = Math.max(0, Number(entry.refs) - 1);
      if (entry.refs === 0 && store.get(key) === entry) {
        try { entry.release?.(); } catch (_) {}
        store.delete(key);
      }
      return true;
    };
  } catch (_) {
    return () => false;
  }
}

function cabinetChaptersMountCandidate(plugin, context = {}) {
  try {
    const path = cabinetChaptersPath(context.path);
    const stack = context.stack;
    // Live decorations assemble detached and attach right after onStackMounted,
    // so isConnected cannot gate the subscription: the per-path detail lease is
    // shared and safe to acquire early. Embeds and print still never mount.
    if (!path || !stack || plugin?.app?.isMobile === true) return false;
    const card = stack.closest?.("[data-card-kind]");
    if (card?.getAttribute?.("data-card-kind") !== "ref") return false;
    if (stack.closest?.(".markdown-embed, .internal-embed, .hover-popover, .canvas-node, .print")) return false;
    if (typeof window !== "undefined" && window?.matchMedia?.("print")?.matches) return false;
    const source = cabinetChaptersSourceFor(plugin, { ...context, path, species: "ref" });
    // Subscribe before the ref report arrives so the report load fans out
    // to a detail request via refLibraryDetailIndexUpdated. Full context
    // carries the live view source so the first mount sees the catalog
    // even when the source cache is still cold.
    const scans = typeof propertyCardCatalogRegions === "function" ? propertyCardCatalogRegions(source) : null;
    const scan = scans?.chapters;
    if (!scan || scan.damage || !Array.isArray(scan.regions) || scan.regions.length !== 1) return false;
    const spec = typeof propertyCardCabinetRegionSpec === "function"
      ? propertyCardCabinetRegionSpec(CABINET_CHAPTERS_KIND) : null;
    if (typeof propertyCardCatalogRegionRowsManaged === "function"
      && !propertyCardCatalogRegionRowsManaged(scan.regions[0], spec || { kind: CABINET_CHAPTERS_KIND, callout: "chapters" })) return false;
    return Boolean(cabinetChaptersParseRegion(scan.regions[0]));
  } catch (_) {
    return false;
  }
}

function cabinetChaptersMountStack(plugin, context = {}) {
  if (!cabinetChaptersMountCandidate(plugin, context)) return null;
  // Eager detail: fetch on mount even while closed so the drawer shows
  // ready rows as soon as the reader opens it in either surface.
  return cabinetChaptersAcquireSubscription(plugin, context.path);
}

function cabinetChaptersMountClaim(plugin, context = {}) {
  try {
    const snapshot = cabinetChaptersSnapshotFor(plugin, {
      path: context.path,
      species: context.species || "ref",
      source: context.source,
      frontmatter: context.frontmatter,
    });
    if (!snapshot || snapshot.join?.match !== "valid") return null;
    const doc = context.panel?.ownerDocument;
    if (!doc || typeof doc.createElement !== "function") return null;
    const probe = doc.createElement("div");
    if (!cabinetChaptersBuildBody(plugin, { doc, container: probe, path: snapshot.path, join: snapshot.join })) return null;
    if (typeof propertyCardCabinetHostMountClaim === "function") {
      return propertyCardCabinetHostMountClaim(CABINET_CHAPTERS_KIND, plugin, {
        ...context,
        applied: context.applied,
      });
    }
  } catch (_) {}
  return null;
}

function cabinetChaptersBuildBodyFor(plugin, context = {}) {
  const path = cabinetChaptersPath(context.path);
  const snapshot = cabinetChaptersSnapshotFor(plugin, {
    path,
    species: context.species || "ref",
    source: context.source,
    frontmatter: context.frontmatter,
    plugin,
  });
  if (!snapshot || !snapshot.join) {
    throw new Error("The chapters cabinet body has no stored catalog.");
  }
  const ok = cabinetChaptersBuildBody(plugin, {
    doc: context.doc,
    container: context.container,
    path,
    join: snapshot.join,
  });
  if (!ok) throw new Error("The chapters cabinet body failed to render.");
}

function cabinetChaptersResetForTests() {
  try { cabinetChaptersLastApplies.clear(); } catch (_) {}
  return true;
}

function cabinetChaptersRegisterProvider(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return () => false;
    if (typeof propertyCardRegisterCabinetProvider !== "function") return () => false;
    if (typeof plugin.cabinetChaptersUnregister === "function") return plugin.cabinetChaptersUnregister;
    const provider = {
      applies: (context) => cabinetChaptersAppliesFor(plugin, context || {}),
      paintKey: (path) => cabinetChaptersPaintKeyFor(plugin, path),
      buildBody: (context) => cabinetChaptersBuildBodyFor(plugin, context || {}),
      deferWhileHidden: true,
      onMounted: (context) => cabinetChaptersMountClaim(plugin, context || {}),
      onStackMounted: (context) => cabinetChaptersMountStack(plugin, context || {}),
      onBuildError: () => {},
      repaintNative: () => {},
    };
    const unregister = propertyCardRegisterCabinetProvider(plugin, CABINET_CHAPTERS_KIND, provider);
    if (typeof unregister !== "function") return () => false;
    const release = () => {
      let ok = false;
      try { ok = unregister() === true; } catch (_) {}
      try { cabinetChaptersReleaseAllForPlugin(plugin); } catch (_) {}
      try {
        if (plugin.cabinetChaptersUnregister === release) plugin.cabinetChaptersUnregister = null;
      } catch (_) {}
      return ok;
    };
    try { plugin.cabinetChaptersUnregister = release; } catch (_) {}
    return release;
  } catch (_) {
    return () => false;
  }
}

function cabinetChaptersTeardownPlugin(plugin) {
  try {
    if (plugin && typeof plugin.cabinetChaptersUnregister === "function") {
      const release = plugin.cabinetChaptersUnregister;
      plugin.cabinetChaptersUnregister = null;
      try { release(); } catch (_) {}
    }
  } catch (_) {}
  try { cabinetChaptersReleaseAllForPlugin(plugin); } catch (_) {}
}

class BobLedgerToolsCabinetChaptersMixin {
  setupCabinetChapters() {
    if (this.cabinetChaptersSetupDone === true) return false;
    this.cabinetChaptersSetupDone = true;
    try {
      if (typeof cabinetChaptersRegisterProvider === "function") cabinetChaptersRegisterProvider(this);
    } catch (_) {}
    return true;
  }

  teardownCabinetChapters() {
    this.cabinetChaptersSetupDone = false;
    try {
      if (typeof cabinetChaptersTeardownPlugin === "function") cabinetChaptersTeardownPlugin(this);
    } catch (_) {}
    return true;
  }
}
