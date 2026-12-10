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
      return propertyCardCabinetContextSource(context, context.path) || "";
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
    const join = cabinetChaptersJoin(parsed, detail, book);
    if (!join || join.match === "invalid") return null;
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
      metaTitle: snapshot.header.meta,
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
    let snapshot = cabinetChaptersLastApplies.get(key);
    const live = cabinetChaptersSnapshotFor(plugin, { path: key, species: "ref", source: snapshot && snapshot.source });
    if (live) snapshot = live;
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
  try {
    const key = cabinetChaptersPath(path);
    if (!key || !plugin || typeof plugin.apiRefLibraryDetailSubscribe !== "function") return false;
    const store = cabinetChaptersSubscriptionsFor(plugin);
    if (store.has(key)) return true;
    const release = plugin.apiRefLibraryDetailSubscribe(() => {
      try { plugin.scheduleRefNoteCardRefresh?.(); } catch (_) {}
    }, { path: key });
    if (typeof release !== "function") return false;
    store.set(key, { release });
    return true;
  } catch (_) {
    return false;
  }
}

function cabinetChaptersMountClaim(plugin, context = {}) {
  try {
    cabinetChaptersEnsureSubscription(plugin, context.path);
    if (typeof propertyCardCabinetHostMountClaim === "function") {
      return propertyCardCabinetHostMountClaim(CABINET_CHAPTERS_KIND, plugin, context);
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
  }) || cabinetChaptersLastApplies.get(path);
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
      onStackMounted: (context) => cabinetChaptersEnsureSubscription(plugin, context && context.path),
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
