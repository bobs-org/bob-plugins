// --- Gmail task indicator: child-wire index --------------------------------
// Tasks caches only the task line and `metadataCache` only positions, so the
// text of a child bullet has to be read. A note is read only when it could
// hold a child wire: it has an open `#task` row, and another list line links
// a mail note. Reads happen off the paint path, through `vault.cachedRead`.

class BobLedgerToolsGmailTasksIndexMixin {
  // Also drops every read in flight: a settled read checks its own record
  // is still the one in the map.
  gmailTasksIndexReset() {
    this.gmailTasksIndex = new Map();
    this.gmailTasksIndexDirty = new Set();
    this.gmailTasksMailPaths = new Set();
    this.gmailTasksIndexRescan = true;
  }

  gmailTasksIndexSubscribe() {
    if (typeof this.registerEvent !== "function") return;
    const { metadataCache, vault } = this.app;
    this.registerEvent(metadataCache.on("changed", (file) => this.gmailTasksOnFile(file && file.path)));
    this.registerEvent(metadataCache.on("deleted", (file) => this.gmailTasksOnFile(file && file.path)));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      this.gmailTasksOnFile(oldPath);
      this.gmailTasksOnFile(file && file.path);
    }));
    // The first `resolved` means every note is parsed; later ones follow
    // each save and carry no file, so `changed` covers those.
    let resolved = false;
    this.registerEvent(metadataCache.on("resolved", () => {
      if (resolved) return;
      resolved = true;
      this.gmailTasksIndexRescan = true;
      this.scheduleGmailTasksStatusBar();
    }));
  }

  // One note changed, moved or went away. Everything else on a task row
  // reaches the pill through the Tasks cache and the freshness memo.
  gmailTasksOnFile(path) {
    try {
      if (!this.gmailTasksEl || typeof path !== "string" || !path.endsWith(".md")) return;
      const wasMail = this.gmailTasksMailPaths.has(path);
      const isMail = this.gmailTasksIsMail(path);
      // A link anywhere may have gained or lost its mail note.
      if (wasMail !== isMail) this.gmailTasksIndexRescan = true;
      const indexed = this.gmailTasksIndex.has(path) || this.gmailTasksIsCandidate(path);
      if (indexed) this.gmailTasksIndexDirty.add(path);
      if (!wasMail && !isMail && !indexed) return;
      this.scheduleGmailTasksStatusBar();
    } catch (error) {
      // The minute tick recounts anyway.
    }
  }

  gmailTasksFileCache(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file ? this.app.metadataCache.getFileCache(file) : null;
  }

  gmailTasksIsMail(path) {
    const cache = this.gmailTasksFileCache(path);
    return blockMarkIsMailFrontmatter(cache && cache.frontmatter);
  }

  gmailTasksIsCandidate(path) {
    const lowered = path.toLowerCase();
    if (lowered.includes("_conflicts") || lowered.includes("_templates")) return false;
    const cache = this.gmailTasksFileCache(path);
    if (!cache || !cache.links || !cache.listItems || !cache.tags) return false;
    const open = new Set();
    const bullets = new Set();
    for (const item of cache.listItems) {
      const line = item.position.start.line;
      if (item.task === undefined) bullets.add(line);
      else if (GMAIL_TASKS_OPEN_STATUSES.includes(item.task)) open.add(line);
    }
    if (!cache.tags.some(({ tag, position }) => tag === "#task" && open.has(position.start.line))) {
      return false;
    }
    return cache.links.some(({ link, position }) =>
      bullets.has(position.start.line) &&
      this.gmailTaskResolveMail(String(link).split("#")[0].replace(/\.md$/i, ""), path) !== null);
  }

  // Brings the index up to date and says whether it can be counted:
  // `ready`, `pending` while a read is in flight, or `failed`.
  gmailTasksIndexSync() {
    if (this.gmailTasksIndexRescan) {
      this.gmailTasksIndexRescan = false;
      const paths = this.app.vault.getMarkdownFiles().map((file) => file.path);
      this.gmailTasksMailPaths = new Set(paths.filter((path) => this.gmailTasksIsMail(path)));
      const candidates = new Set(paths.filter((path) => this.gmailTasksIsCandidate(path)));
      for (const path of this.gmailTasksIndex.keys()) {
        if (!candidates.has(path)) this.gmailTasksIndex.delete(path);
      }
      for (const path of candidates) {
        if (!this.gmailTasksIndex.has(path)) this.gmailTasksIndexDirty.add(path);
      }
    }
    for (const path of this.gmailTasksIndexDirty) {
      if (this.gmailTasksIsCandidate(path)) this.gmailTasksIndexRead(path);
      else this.gmailTasksIndex.delete(path);
    }
    this.gmailTasksIndexDirty.clear();
    let status = "ready";
    for (const record of this.gmailTasksIndex.values()) {
      if (record.status === "reading") return "pending";
      if (record.status === "failed") status = "failed";
    }
    return status;
  }

  gmailTasksIndexRead(path) {
    const record = { status: "reading", rows: [] };
    this.gmailTasksIndex.set(path, record);
    const settle = (status, rows) => {
      // A newer change, a delete or an unload has replaced this read.
      if (this.gmailTasksIndex.get(path) !== record) return;
      record.status = status;
      record.rows = rows;
      this.scheduleGmailTasksStatusBar();
    };
    const { vault } = this.app;
    Promise.resolve()
      .then(() => vault.cachedRead(vault.getAbstractFileByPath(path)))
      .then((text) => settle("ready", gmailTasksChildRows(text)))
      .catch(() => settle("failed", []));
  }

  gmailTasksIndexRetryFailed() {
    for (const [path, record] of this.gmailTasksIndex) {
      if (record.status === "failed") this.gmailTasksIndexDirty.add(path);
    }
  }

  gmailTasksChildren(row) {
    const record = this.gmailTasksIndex.get(row.path);
    return record ? gmailTasksChildrenOf(row, record.rows) : [];
  }
}
