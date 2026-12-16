// Prose Snapshot writes (Bob Prose). Bob Ledger Tools' shared SnapshotService
// does the work: it saves the buffer, proves the disk holds that text, runs one
// write at a time per note, and passes on bob's early `version_kept` line. Bob
// Prose hands it the note, its own bob path, its editor lookup, its plan
// refresh, and its repaint, so `api.prose.snapshot*` behave as before.
const ARTICLE_SNAPSHOT_CAPABILITY = "prose_snapshot_write_v1";
const ARTICLE_SNAPSHOT_SERVICE_MESSAGE = "Snapshots need the Bob Ledger Tools plugin.";

function proseSnapshotCleanPath(value) {
  if (typeof value !== "string") return "";
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "..")) return "";
  return path;
}

// Ledger Tools' `api.snapshots`, or null while it is missing or loading.
BobArticlesPlugin.prototype.articleSnapshotService = function articleSnapshotService() {
  try {
    const api = this.app?.plugins?.plugins?.["bob-ledger-tools"]?.api?.snapshots;
    if (!api || typeof api.prose?.write !== "function" || typeof api.prose?.preview !== "function") return null;
    return api;
  } catch (_) {
    return null;
  }
};

BobArticlesPlugin.prototype.articleSnapshotServiceOptions = function articleSnapshotServiceOptions(options = {}) {
  const resolved = articleResolveBobPath(this.settings && this.settings.bobPath);
  return {
    ...options,
    binary: resolved.path,
    viewFor: (path) => (typeof this.articleViewForPath === "function" ? this.articleViewForPath(path) : null),
    refresh: (path) => this.articleSnapshotRefreshPlan(path),
    notify: (path) => this.articleProseNotify(path),
  };
};

// Reread the note's plan, and so its history, from bob. Only an open note has
// one; a closed note gets a fresh plan when it opens.
BobArticlesPlugin.prototype.articleSnapshotRefreshPlan = async function articleSnapshotRefreshPlan(path) {
  const notePath = proseSnapshotCleanPath(path);
  if (!notePath || this.articleProseUnloaded === true) return false;
  try {
    const view = typeof this.articleViewForPath === "function" ? this.articleViewForPath(notePath) : null;
    if (!view || !view.editor || typeof this.articleRefreshOutlineFromBuffer !== "function") return false;
    await this.articleRefreshOutlineFromBuffer(notePath, view);
    return true;
  } catch (_) {
    return false;
  }
};

BobArticlesPlugin.prototype.articleSnapshotBusy = function articleSnapshotBusy(path) {
  try {
    return Boolean(this.articleSnapshotService()?.busy?.(path));
  } catch (_) {
    return false;
  }
};

// The versions whose reading copy is being made right now, by id.
BobArticlesPlugin.prototype.articleSnapshotPrinting = function articleSnapshotPrinting(path) {
  try {
    const ids = this.articleSnapshotService()?.printing?.(path);
    return Array.isArray(ids) ? ids : [];
  } catch (_) {
    return [];
  }
};

// `null` until bob has described itself in a plan report.
BobArticlesPlugin.prototype.articleSnapshotAvailable = function articleSnapshotAvailable() {
  const capabilities = this.articleBobCapabilities;
  return Array.isArray(capabilities) ? capabilities.includes(ARTICLE_SNAPSHOT_CAPABILITY) : null;
};

BobArticlesPlugin.prototype.articleSnapshotPreview = async function articleSnapshotPreview(path, options = {}) {
  const service = this.articleSnapshotService();
  if (!service) return { ok: false, code: "needs-ledger-tools", message: ARTICLE_SNAPSHOT_SERVICE_MESSAGE };
  return service.prose.preview(path, this.articleSnapshotServiceOptions(options));
};

// Without `snapshotId` this keeps the note's current text. With one it prints a
// reading copy of a version already kept, so the note itself is never consulted.
BobArticlesPlugin.prototype.articleSnapshotWrite = function articleSnapshotWrite(path, options = {}) {
  const service = this.articleSnapshotService();
  if (!service) return Promise.resolve({ ok: false, code: "needs-ledger-tools", message: ARTICLE_SNAPSHOT_SERVICE_MESSAGE });
  return service.prose.write(path, this.articleSnapshotServiceOptions(options));
};
