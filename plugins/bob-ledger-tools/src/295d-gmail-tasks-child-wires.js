// --- Gmail tasks: mail index -----------------------------------------------
// What the GMAIL review group (`111`) and the status-bar pill (`295c`) know
// about mail: every mail note's thread facts, and the link-only child bullets
// of open tasks. It runs on desktop and mobile, with or without the pill.
//
// Tasks caches only the task line and `metadataCache` only positions, so the
// text of a child bullet has to be read. A note is read only when it could
// hold a child wire: it has an open `#task` row, and another list line links
// a mail note. Reads happen off the paint path, through `vault.cachedRead`.

const GMAIL_TASKS_INDEX_TICK = "gmail-tasks-index";

class BobLedgerToolsGmailTasksIndexMixin {
  setupGmailTasksIndex() {
    if (this.gmailTasksIndex instanceof Map) return;
    this.gmailTasksIndexTimer = null;
    this.gmailTasksIndexReset();
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.onLayoutReady === "function") {
      workspace.onLayoutReady(() => {
        if (!(this.gmailTasksIndex instanceof Map)) return;
        this.gmailTasksIndexSubscribe();
        this.scheduleGmailTasksIndex();
      });
    }
    if (typeof this.subscribeMinuteTick === "function") {
      this.subscribeMinuteTick(GMAIL_TASKS_INDEX_TICK, () => this.gmailTasksIndexRetryFailed());
    }
  }

  teardownGmailTasksIndex() {
    try {
      if (this.gmailTasksIndexTimer) clearTimeout(this.gmailTasksIndexTimer);
      this.unsubscribeMinuteTick(GMAIL_TASKS_INDEX_TICK);
    } catch (error) {
      // Best-effort.
    }
    this.gmailTasksIndexTimer = null;
    this.gmailTasksIndexReset();
    this.gmailTasksIndex = null;
  }

  // Also drops every read in flight: a settled read checks its own record
  // is still the one in the map.
  gmailTasksIndexReset() {
    this.gmailTasksIndex = new Map();
    this.gmailTasksIndexDirty = new Set();
    // Mail note path -> the facts the review reads, as one comparable key.
    this.gmailTasksMailFacts = new Map();
    this.gmailTasksIndexRescan = true;
    this.gmailTasksIndexMoved = false;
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
      this.scheduleGmailTasksIndex();
    }));
  }

  // Brings the index up to date shortly, then the pill when there is one.
  scheduleGmailTasksIndex() {
    this.scheduleGmailTasksStatusBar();
    if (this.gmailTasksIndexTimer || this.burstRefreshWasTornDown) return;
    this.gmailTasksIndexTimer = setTimeout(() => {
      this.gmailTasksIndexTimer = null;
      try {
        if (!this.burstRefreshWasTornDown) this.gmailTasksIndexSync();
      } catch (error) {
        // The next change syncs again; until then rows keep their base group.
      }
    }, GMAIL_TASKS_DEBOUNCE_MS);
    if (typeof this.gmailTasksIndexTimer.unref === "function") this.gmailTasksIndexTimer.unref();
  }

  // One note changed, moved or went away. Everything else on a task row
  // reaches the review and the pill through the Tasks cache.
  gmailTasksOnFile(path) {
    try {
      if (!(this.gmailTasksIndex instanceof Map) || typeof path !== "string" || !path.endsWith(".md")) return;
      const before = this.gmailTasksMailFacts.get(path);
      const facts = this.gmailTasksMailFactsKey(path);
      // A link anywhere may have gained or lost its mail note.
      if ((before === undefined) !== (facts === undefined)) this.gmailTasksIndexRescan = true;
      this.gmailTasksSetMailFacts(path, facts);
      const indexed = this.gmailTasksIndex.has(path) || this.gmailTasksIsCandidate(path);
      if (indexed) this.gmailTasksIndexDirty.add(path);
      if (before === facts && !indexed) return;
      this.scheduleGmailTasksIndex();
    } catch (error) {
      // The next change or rescan catches up.
    }
  }

  // Only what the review reads, so another edit to a mail note changes
  // nothing. Undefined for a note that is not mail.
  gmailTasksMailFactsKey(path) {
    const cache = this.gmailTasksFileCache(path);
    const facts = mailNoteFactsFromFrontmatter(cache && cache.frontmatter);
    return facts ? JSON.stringify([facts.who, facts.turn, facts.turnSince]) : undefined;
  }

  gmailTasksSetMailFacts(path, facts) {
    if (this.gmailTasksMailFacts.get(path) === facts) return;
    this.gmailTasksIndexMoved = true;
    if (facts === undefined) this.gmailTasksMailFacts.delete(path);
    else this.gmailTasksMailFacts.set(path, facts);
  }

  gmailTasksFileCache(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    return file ? this.app.metadataCache.getFileCache(file) : null;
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
  // `ready`, `pending` while a read is in flight, or `failed`. Tells the
  // review once when any fact or wire it reads has changed.
  gmailTasksIndexSync() {
    if (this.gmailTasksIndexRescan) {
      this.gmailTasksIndexRescan = false;
      const paths = this.app.vault.getMarkdownFiles().map((file) => file.path);
      const live = new Set(paths);
      for (const path of [...this.gmailTasksMailFacts.keys()]) {
        if (!live.has(path)) this.gmailTasksSetMailFacts(path, undefined);
      }
      for (const path of paths) this.gmailTasksSetMailFacts(path, this.gmailTasksMailFactsKey(path));
      const candidates = new Set(paths.filter((path) => this.gmailTasksIsCandidate(path)));
      for (const path of [...this.gmailTasksIndex.keys()]) {
        if (!candidates.has(path)) this.gmailTasksIndexDrop(path);
      }
      for (const path of candidates) {
        if (!this.gmailTasksIndex.has(path)) this.gmailTasksIndexDirty.add(path);
      }
    }
    for (const path of this.gmailTasksIndexDirty) {
      if (this.gmailTasksIsCandidate(path)) this.gmailTasksIndexRead(path);
      else this.gmailTasksIndexDrop(path);
    }
    this.gmailTasksIndexDirty.clear();
    if (this.gmailTasksIndexMoved) {
      this.gmailTasksIndexMoved = false;
      this.freshnessMailChanged();
    }
    let status = "ready";
    for (const record of this.gmailTasksIndex.values()) {
      if (record.status === "reading") return "pending";
      if (record.status === "failed") status = "failed";
    }
    return status;
  }

  gmailTasksIndexDrop(path) {
    const record = this.gmailTasksIndex.get(path);
    if (record) this.gmailTasksMarkMovedWires(path, record.rows, []);
    this.gmailTasksIndex.delete(path);
  }

  gmailTasksIndexRead(path) {
    // The last known children stand until the read settles, so a row does
    // not leave GMAIL for a moment on every save of its note.
    const last = this.gmailTasksIndex.get(path);
    const record = { status: "reading", rows: last ? last.rows : [] };
    this.gmailTasksIndex.set(path, record);
    const settle = (status, rows) => {
      // A newer change, a delete or an unload has replaced this read.
      if (!(this.gmailTasksIndex instanceof Map) || this.gmailTasksIndex.get(path) !== record) return;
      this.gmailTasksMarkMovedWires(path, record.rows, rows);
      record.status = status;
      record.rows = rows;
      this.scheduleGmailTasksIndex();
    };
    const { vault } = this.app;
    Promise.resolve()
      .then(() => vault.cachedRead(vault.getAbstractFileByPath(path)))
      .then((text) => settle("ready", gmailTasksChildRows(text)))
      .catch(() => settle("failed", []));
  }

  // Marks the review stale when new rows wire a task to other mail notes
  // than the old ones did. Edits around a task, or to its own text, do not.
  gmailTasksMarkMovedWires(path, before, after) {
    const wired = ({ text }, children) =>
      gmailTaskWires(text, children, (target) => this.gmailTaskResolveMail(target, path))
        .map((wire) => wire.path)
        .join("\n");
    const moved = (rows, others) => rows.some((row) =>
      wired(row, row.children) !==
        wired(row, gmailTasksChildrenOf({ lineNumber: row.line, rawLine: row.text }, others)));
    if (after.length ? moved(after, before) : moved(before, [])) this.gmailTasksIndexMoved = true;
  }

  gmailTasksIndexRetryFailed() {
    if (!(this.gmailTasksIndex instanceof Map)) return;
    for (const [path, record] of this.gmailTasksIndex) {
      if (record.status === "failed") this.gmailTasksIndexDirty.add(path);
    }
    if (this.gmailTasksIndexDirty.size) this.scheduleGmailTasksIndex();
  }

  gmailTasksChildren(row) {
    const record = this.gmailTasksIndex instanceof Map ? this.gmailTasksIndex.get(row.path) : null;
    return record ? gmailTasksChildrenOf(row, record.rows) : [];
  }
}
