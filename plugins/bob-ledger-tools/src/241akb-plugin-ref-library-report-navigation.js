// Navigation-only access to the shared reference index. Cached lookup stays
// synchronous; explicit actions can acquire a cold/stale index asynchronously.
Object.assign(BobLedgerToolsRefLibraryReportMixin.prototype, {
  refLibraryReportReferenceForProject(projectPath) {
    const project = refLibraryReportPath(projectPath);
    const rows = this.refLibraryReportSnapshot && this.refLibraryReportSnapshot.rowsByPath;
    if (!project || !(rows instanceof Map)) return null;
    const matches = [];
    for (const row of rows.values()) {
      if (row && row.book_status === "valid" && row.book
        && refLibraryReportPath(row.book.project) === project) matches.push(row);
    }
    return matches.length === 1 ? matches[0] : null;
  },

  // Internal API: this lookup is cached and never spawns.
  apiRefLibraryReferenceForProject(projectPath) {
    const row = this.refLibraryReportReferenceForProject(projectPath);
    return row ? { path: row.path, row } : null;
  },

  // Explicit asynchronous acquisition for source-opening actions. Fetch only
  // when the current list snapshot is cold or stale; cached reads stay passive.
  apiRefLibraryReportRequest(options = {}) {
    if (this.refLibraryReportActive === false) return Promise.resolve(this.refLibraryReportState());
    const opts = options && typeof options === "object" ? options : {};
    const current = this.refLibraryReportState();
    if (opts.force !== true && current.snapshot && current.stale !== true && !current.error) {
      return Promise.resolve(current);
    }
    if (!(this.refLibraryReportSubscribers instanceof Map)) this.refLibraryReportSubscribers = new Map();
    const token = {};
    this.refLibraryReportSubscribers.set(token, { callback() {}, path: "", residencePath: "" });
    let request;
    try {
      request = this.refLibraryReportStartFetch();
    } catch (error) {
      request = Promise.reject(error);
    }
    return Promise.resolve(request).then(() => this.refLibraryReportState()).finally(() => {
      this.refLibraryReportSubscribers.delete(token);
      if (!this.refLibraryReportHasConsumers()) {
        this.refLibraryReportClearTimeout(this.refLibraryReportRevalidateTimer);
        this.refLibraryReportRevalidateTimer = null;
        this.refLibraryReportTrailingReady = false;
        this.refLibraryReportReleaseEvents();
      }
    });
  },
});
