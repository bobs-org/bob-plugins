// Track Card lifecycle fragment (bob-cli-tz track_card): setup/teardown and
// refresh scheduling. Same script scope as the host core; installed as
// BobLedgerToolsTrackCardLifecycleMixin.

// Managed `parent` of a track page: the album note for a root track, else the
// parent track encoded in the path's ancestor chain. Identity is the path
// grammar, never a vault read.
function trackCardManagedParentPath(path) {
  try {
    const parsed = trackCardParsePath(path);
    if (!parsed) return "";
    const ancestors = Array.isArray(parsed.ancestors) ? parsed.ancestors : [];
    if (!ancestors.length) return `${parsed.stem}.md`;
    const parentValue = ancestors[ancestors.length - 1];
    const parentAncestors = ancestors.slice(0, -1);
    return [parsed.stem, "tracks", parsed.field, ...parentAncestors, `${parentValue}.md`].join("/");
  } catch (_) {
    return "";
  }
}

function trackCardFrontmatterForPath(plugin, path) {
  try {
    const key = trackCardPath(path);
    if (!key) return null;
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(key) || { path: key };
    const cache = plugin?.app?.metadataCache?.getFileCache?.(file);
    const fm = cache?.frontmatter;
    return fm && typeof fm === "object" && !Array.isArray(fm) ? fm : null;
  } catch (_) {
    return null;
  }
}

function trackCardPathIsAlbumNote(path, plugin) {
  const key = trackCardPath(path);
  if (!key) return false;
  const frontmatter = trackCardFrontmatterForPath(plugin, key) || {};
  try {
    if (typeof propertyCardNoteSpecies === "function"
      && propertyCardNoteSpecies({ path: key, frontmatter }) === "album") {
      return true;
    }
  } catch (_) {}
  try {
    if (typeof noteCardAlbumKind === "function" && noteCardAlbumKind(frontmatter) === true) return true;
  } catch (_) {}
  return false;
}

function trackCardPathIsCacheable(path, plugin) {
  const key = trackCardPath(path);
  if (!key) return false;
  if (typeof trackCardParsePath === "function" && trackCardParsePath(key)) return true;
  try {
    if (plugin?.trackCardSourceCache?.has?.(key)) return true;
  } catch (_) {}
  return false;
}

function trackCardCollectOpenPaths(plugin) {
  const found = [];
  const seen = new Set();
  const add = (leaf) => {
    try {
      const key = trackCardPath(leaf?.view?.file?.path);
      if (!key || seen.has(key)) return;
      if (typeof trackCardParsePath === "function" && !trackCardParsePath(key)) return;
      seen.add(key);
      found.push(key);
    } catch (_) {}
  };
  try {
    for (const leaf of plugin?.app?.workspace?.getLeavesOfType?.("markdown") || []) add(leaf);
  } catch (_) {}
  try { add(plugin?.app?.workspace?.activeLeaf); } catch (_) {}
  try { plugin?.app?.workspace?.iterateAllLeaves?.((leaf) => add(leaf)); } catch (_) {}
  return found;
}

function trackCardHasOpenLeaf(plugin) {
  return trackCardCollectOpenPaths(plugin).length > 0;
}

function trackCardPathIsRelevant(path, plugin) {
  const key = trackCardPath(path);
  if (!key) return false;
  if (typeof trackCardParsePath === "function" && trackCardParsePath(key)) return true;
  if (trackCardPathIsAlbumNote(key, plugin)) return true;
  const related = [];
  try { related.push(...trackCardCollectOpenPaths(plugin)); } catch (_) {}
  try {
    const cache = plugin?.trackCardSourceCache;
    if (cache instanceof Map) related.push(...cache.keys());
  } catch (_) {}
  for (const other of related) {
    try {
      if (typeof trackCardManagedParentPath === "function" && trackCardManagedParentPath(other) === key) return true;
      const parsed = typeof trackCardParsePath === "function" ? trackCardParsePath(other) : null;
      if (parsed && `${parsed.stem}.md` === key) return true;
    } catch (_) {}
  }
  return false;
}

function trackCardHandleSourceEvent(plugin, file, extraPath) {
  if (plugin?.trackCardActive !== true) return false;
  const paths = [];
  if (typeof extraPath === "string" && extraPath) paths.push(extraPath);
  if (file && typeof file.path === "string") paths.push(file.path);
  else if (typeof file === "string" && file) paths.push(file);
  let relevant = false;
  for (const path of paths) {
    if (trackCardPathIsCacheable(path, plugin)) {
      try { plugin.trackCardInvalidateSource?.(path); } catch (_) {}
    }
    if (trackCardPathIsRelevant(path, plugin)) relevant = true;
  }
  if (relevant && trackCardHasOpenLeaf(plugin)) {
    try { plugin.scheduleTrackCardRefresh?.(); } catch (_) {}
  }
  return relevant;
}

// Visible album key for the Track Card: what the card renders from the
// album bus. Report uses object identity (stabilized in 241m when the list
// output is unchanged); errors use code + message because each failed list
// builds a new error object; sync uses the running/failed/idle snapshot.
function trackCardAlbumRefreshKey(plugin, state) {
  let report = null;
  try {
    report = typeof plugin?.trackCardReport === "function" ? plugin.trackCardReport() : null;
  } catch (_) {
    report = null;
  }
  if (!report) {
    try { report = state?.report || null; } catch (_) { report = null; }
  }
  let errorCode = "";
  let errorMessage = "";
  try {
    const error = state?.error || null;
    if (error) {
      errorCode = typeof error.code === "string" ? error.code : "";
      errorMessage = typeof error.message === "string" ? error.message : "";
    }
  } catch (_) {}
  let sync = "idle";
  try {
    const snapshot = typeof plugin?.trackCardSyncSnapshot === "function" ? plugin.trackCardSyncSnapshot() : "idle";
    sync = typeof snapshot === "string" && snapshot ? snapshot : "idle";
  } catch (_) {
    sync = "idle";
  }
  return { report, errorCode, errorMessage, sync };
}

function trackCardAlbumRefreshKeyEquals(left, right) {
  if (!left || !right) return false;
  try {
    return left.report === right.report
      && left.errorCode === right.errorCode
      && left.errorMessage === right.errorMessage
      && left.sync === right.sync;
  } catch (_) {
    return false;
  }
}

// Album-bus subscriber: always clear synced episodes (state maintenance),
// then refresh only when a track page is open in some leaf and the visible
// album key differs from the last notification that scheduled a refresh.
// While no track leaf is open the remembered key is cleared, so the first
// notification after a track page opens refreshes.
function trackCardHandleAlbumState(plugin, state) {
  try { plugin?.trackCardClearSyncedEpisodes?.(state); } catch (_) {}
  let hasLeaf = false;
  try { hasLeaf = trackCardHasOpenLeaf(plugin) === true; } catch (_) { hasLeaf = false; }
  if (!hasLeaf) {
    try { plugin.trackCardLastAlbumRefreshKey = null; } catch (_) {}
    return false;
  }
  let key = null;
  try { key = trackCardAlbumRefreshKey(plugin, state); } catch (_) { key = null; }
  let last = null;
  try { last = plugin.trackCardLastAlbumRefreshKey || null; } catch (_) { last = null; }
  if (last && key && trackCardAlbumRefreshKeyEquals(last, key)) return false;
  try { plugin.trackCardLastAlbumRefreshKey = key; } catch (_) {}
  try { plugin?.scheduleTrackCardRefresh?.(); } catch (_) {}
  return true;
}

class BobLedgerToolsTrackCardLifecycleMixin {
  trackCardOnSetup() {
    this.trackCardActive = true;
    this.trackCardEpoch = (this.trackCardEpoch || 0) + 1;
    if (!(this.trackCardSourceCache instanceof Map)) this.trackCardSourceCache = new Map();
    if (!(this.trackCardSourceFlights instanceof Map)) this.trackCardSourceFlights = new Map();
    if (!(this.trackCardSurfaceScopes instanceof Set)) this.trackCardSurfaceScopes = new Set();
    if (!(this.trackCardFootTracked instanceof Set)) this.trackCardFootTracked = new Set();
    try { this.trackCardSetupSecnoLook?.(); } catch (_) {}
    try { this.setupTrackCardUx?.(); } catch (_) {}
    try { propertyCardFrontmatterCoordinatorBind?.(this, TRACK_CARD_HOST_KIND); } catch (_) {}
    try {
      if (typeof propertyCardFootAdapterBind === "function") {
        propertyCardFootAdapterBind(this, {
          pendingKey: "trackCardFootPendingScroll",
          untoggleKey: "trackCardFootUntoggle",
          unresolverKey: "trackCardFootUnresolver",
          refresh: () => this.scheduleTrackCardRefresh?.(),
          livePath: (view) => this.trackCardLivePath?.(view) || "",
        });
      }
    } catch (_) {}
    try {
      if (typeof this.apiAlbumSubscribe === "function" && typeof this.register === "function") {
        const release = this.apiAlbumSubscribe((state) => {
          trackCardHandleAlbumState(this, state);
        });
        if (typeof release === "function") this.register(release);
      }
    } catch (_) {}
    try {
      const cache = this.app?.metadataCache;
      if (cache && typeof cache.on === "function" && typeof this.registerEvent === "function" && !this.trackCardMetaBound) {
        this.trackCardMetaBound = true;
        this.registerEvent(cache.on("changed", (file) => trackCardHandleSourceEvent(this, file)));
      }
      const vault = this.app?.vault;
      if (vault && typeof vault.on === "function" && typeof this.registerEvent === "function" && !this.trackCardVaultBound) {
        this.trackCardVaultBound = true;
        this.registerEvent(vault.on("create", (file) => trackCardHandleSourceEvent(this, file)));
        this.registerEvent(vault.on("modify", (file) => trackCardHandleSourceEvent(this, file)));
        this.registerEvent(vault.on("rename", (file, oldPath) => {
          try { propertyCardFootRenamePath?.(oldPath, file?.path); } catch (_) {}
          trackCardHandleSourceEvent(this, file, oldPath);
        }));
        this.registerEvent(vault.on("delete", (file) => {
          try { propertyCardFootReleasePath?.(file?.path); } catch (_) {}
          trackCardHandleSourceEvent(this, file);
        }));
      }
    } catch (_) {}
  }

  trackCardOnDisposeStart() {
    this.trackCardActive = false;
    this.trackCardEpoch = (this.trackCardEpoch || 0) + 1;
    try { this.trackCardLastAlbumRefreshKey = null; } catch (_) {}
    try { this.trackCardClearReadingSecnos?.(); } catch (_) {}
    try { trackCardReleaseHeaderClaims((entry) => entry.plugin === this); } catch (_) {}
    try { this.trackCardSourceFlights?.clear?.(); } catch (_) {}
    try { this.teardownTrackCardUx?.(); } catch (_) {}
    try { propertyCardFrontmatterCoordinatorReleaseKind?.(this, TRACK_CARD_HOST_KIND); } catch (_) {}
    try {
      if (typeof propertyCardFootAdapterUnbind === "function") {
        propertyCardFootAdapterUnbind(this, {
          pendingKey: "trackCardFootPendingScroll",
          untoggleKey: "trackCardFootUntoggle",
          unresolverKey: "trackCardFootUnresolver",
          tracked: this.trackCardFootTracked,
        });
      }
    } catch (_) {}
    this.trackCardMetaBound = false;
    this.trackCardVaultBound = false;
  }

  trackCardOnDisposeEnd() {
    try { this.trackCardLastAlbumRefreshKey = null; } catch (_) {}
    try { this.trackCardSourceCache?.clear?.(); } catch (_) {}
    try { this.trackCardSourceFlights?.clear?.(); } catch (_) {}
    try { this.trackCardSurfaceScopes?.clear?.(); } catch (_) {}
    try { this.trackCardFootTracked?.clear?.(); } catch (_) {}
    try { this.trackCardReleaseAllLiveRegions?.(); } catch (_) {}
    try { trackCardReleaseHeaderClaims(); } catch (_) {}
  }

  scheduleTrackCardRefresh() {
    try { this.trackCardPropertyHost()?.scheduleRefresh?.(); } catch (_) {}
  }

  // A vault or cache change makes the confirmed source stale. Reading header
  // claims were vouched for by that source, so they release now and re-claim
  // only after a fresh read repaints; Live Preview claims revalidate against
  // the editor document in the absorb StateField on every change.
  trackCardInvalidateSource(path) {
    const key = trackCardPath(path);
    if (!key) return false;
    try { this.trackCardSourceCache?.delete?.(key); } catch (_) {}
    try { this.trackCardSourceFlights?.delete?.(key); } catch (_) {}
    try { trackCardReleaseHeaderClaims((entry) => entry.plugin === this && entry.mode === "reading" && entry.path === key); } catch (_) {}
    return true;
  }

  trackCardRememberSource(path, text) {
    const key = trackCardPath(path);
    if (!key || typeof text !== "string") return text;
    if (!(this.trackCardSourceCache instanceof Map)) this.trackCardSourceCache = new Map();
    if (!(this.trackCardSourceFlights instanceof Map)) this.trackCardSourceFlights = new Map();
    // Mark a pending vault read stale before recording editor bytes; its
    // completion checks the flight identity and cannot overwrite this text.
    this.trackCardSourceFlights.delete(key);
    if (typeof propertyCardFootAdapterRememberSource === "function") {
      return propertyCardFootAdapterRememberSource(this.trackCardSourceCache, key, text);
    }
    this.trackCardSourceCache.set(key, text);
    return text;
  }

  trackCardEnsureSource(path) {
    if (!(this.trackCardSourceCache instanceof Map)) this.trackCardSourceCache = new Map();
    if (!(this.trackCardSourceFlights instanceof Map)) this.trackCardSourceFlights = new Map();
    if (typeof propertyCardFootAdapterEnsureSource !== "function") return null;
    return propertyCardFootAdapterEnsureSource(this, path, {
      cache: this.trackCardSourceCache,
      flights: this.trackCardSourceFlights,
      active: () => this.trackCardActive === true,
      read: (key) => this.trackCardReadSource(key),
      refresh: () => this.scheduleTrackCardRefresh?.(),
    });
  }

  // The card's own source read, separate from Obsidian's view load (both use
  // vault.read). Holding this read keeps the card's source cold while the
  // view itself still renders; the real-Obsidian mounts suite relies on it.
  trackCardReadSource(path) {
    if (typeof propertyCardFootAdapterReadSource !== "function") return Promise.resolve(null);
    return propertyCardFootAdapterReadSource(this, path);
  }
}
