// Read-only relation-label journal mirror and api.relationLabels v1.
// bob-cli owns all writes; this mixin only reads through Obsidian's vault
// adapter and delegates desktop writes back to bob.
class BobLedgerToolsRelationLabelsMixin {
  initializeRelationLabels() {
    this.relationLabelsJournalFold = relationLabelFoldEvents([]);
    this.relationLabelsJournalWarnings = [];
    // True while the last read of the journal got all of it.
    this.relationLabelsJournalComplete = false;
    this.relationLabelsListeners = new Set();
    this.relationLabelsJournalTimer = null;
    this.relationLabelsJournalReadToken = 0;
    const plugin = this;
    this.relationLabelsApiValue = Object.freeze({
      version: RELATION_LABELS_SCHEMA_VERSION,
      rows: (query, options) => plugin.relationLabelsRows(query, options),
      hiddenCount: () => plugin.relationLabelsHiddenCount(),
      standing: (label, options) => plugin.relationLabelsStanding(label, options),
      closest: (label) => plugin.relationLabelsClosest(label),
      meaning: (label) => plugin.relationLabelMeaning(label),
      onChange: (listener) => plugin.onRelationLabelsChange(listener),
      hide: (label, options) => plugin.apiRelationLabelsHide(label, options),
      unhide: (label, options) => plugin.apiRelationLabelsUnhide(label, options),
      rename: (from, to, options) => plugin.apiRelationLabelsRename(from, to, options),
      describe: (label, text, options) => plugin.apiRelationLabelsDescribe(label, text, options),
    });
  }

  relationLabelsApi() {
    return this.relationLabelsApiValue;
  }

  relationLabelsPrefs() {
    const folded = this.relationLabelsJournalFold;
    return folded && folded.byKey && typeof folded.byKey === "object"
      ? folded.byKey
      : {};
  }

  relationLabelsEdges() {
    if (typeof this.flushRelationIndexPublish === "function") this.flushRelationIndexPublish();
    return this.relationIndexState && Array.isArray(this.relationIndexState.edges)
      ? this.relationIndexState.edges
      : [];
  }

  relationLabelsRows(query, options = {}) {
    try {
      return relationLabelApiRows(
        this.relationLabelsEdges(),
        this.relationLabelsPrefs(),
        query,
        options,
      );
    } catch (_error) {
      return [];
    }
  }

  // `effects` lists the labels config.yml gives an effect; the caller reads
  // that file. Null for a blank label, and for one that would be "new" while
  // the journal or the label index is not fully read: a caller must not ask
  // about a label it only failed to find.
  relationLabelsStanding(label, options = {}) {
    try {
      if (!relationLabelKey(label)) return null;
      const standing = relationLabelStanding(label, {
        prefs: this.relationLabelsPrefs(),
        effects: options && options.effects,
        links: (key) => {
          const row = relationLabelCatalogRows(this.relationLabelsEdges()).find((entry) => entry.key === key);
          return row ? row.count : 0;
        },
      });
      const read = this.relationLabelsJournalComplete && this.relationIndexReadyFlag === true;
      return standing === "new" && !read ? null : standing;
    } catch (_error) {
      return null;
    }
  }

  relationLabelsClosest(label) {
    try {
      return relationLabelClosest(
        label,
        relationLabelCatalogRows(this.relationLabelsEdges(), this.relationLabelsPrefs()),
      );
    } catch (_error) {
      return null;
    }
  }

  relationLabelsHiddenCount() {
    try {
      return this.relationLabelsRows("", { hidden: "include" })
        .filter((row) => row.hidden === true).length;
    } catch (_error) {
      return 0;
    }
  }

  onRelationLabelsChange(listener) {
    try {
      if (typeof listener !== "function") return () => {};
      this.relationLabelsListeners.add(listener);
      return () => {
        try {
          this.relationLabelsListeners.delete(listener);
        } catch (_error) {
          // Unsubscribe is best-effort.
        }
      };
    } catch (_error) {
      return () => {};
    }
  }

  relationLabelsNotifyChanged(reason) {
    try {
      const snapshot = this.relationLabelsRows("", { hidden: "include" });
      for (const listener of [...this.relationLabelsListeners]) {
        try {
          listener(snapshot, reason);
        } catch (_error) {
          // One listener cannot interrupt the other subscribers.
        }
      }
    } catch (_error) {
      // Notifications are best-effort.
    }
  }

  setupRelationLabelsJournal() {
    try {
      const vault = this.app && this.app.vault;
      if (!vault || typeof vault.on !== "function") return;
      const changed = (file, oldPath) => {
        const paths = [file && file.path, oldPath].filter((path) => typeof path === "string");
        if (paths.some((path) =>
          path.startsWith(`${RELATION_LABELS_JOURNAL_DIR}/`) && path.endsWith(".jsonl"),
        )) {
          this.scheduleRelationLabelsJournalRefresh("vault");
        }
      };
      for (const event of ["create", "modify", "delete"]) {
        this.registerEvent(vault.on(event, (file) => changed(file)));
      }
      this.registerEvent(vault.on("rename", (file, oldPath) => changed(file, oldPath)));
      // Obsidian fires no vault events under `.bob/`, so a sentence written
      // in a terminal or the capture panel is read on the way back here.
      if (typeof this.registerDomEvent === "function" && typeof window !== "undefined" && window) {
        this.registerDomEvent(window, "focus", () =>
          this.scheduleRelationLabelsJournalRefresh("window-focus"),
        );
      }
      void this.refreshRelationLabelsJournal("startup");
    } catch (_error) {
      // The API remains readable with an empty preference fold.
    }
  }

  scheduleRelationLabelsJournalRefresh(reason) {
    try {
      if (this.relationLabelsJournalTimer !== null) return;
      const schedule =
        typeof window !== "undefined" && typeof window.setTimeout === "function"
          ? window.setTimeout
          : setTimeout;
      this.relationLabelsJournalTimer = schedule(() => {
        this.relationLabelsJournalTimer = null;
        void this.refreshRelationLabelsJournal(reason || "vault");
      }, RELATION_LABELS_JOURNAL_REFRESH_MS);
    } catch (_error) {
      // Scheduling is best-effort.
    }
  }

  async refreshRelationLabelsJournal(reason) {
    void reason;
    const token = ++this.relationLabelsJournalReadToken;
    try {
      const adapter = this.app && this.app.vault && this.app.vault.adapter;
      if (!adapter || typeof adapter.list !== "function" || typeof adapter.read !== "function") {
        return this.relationLabelsPrefs();
      }
      let listed = null;
      try {
        listed = await adapter.list(RELATION_LABELS_JOURNAL_DIR);
      } catch (_error) {
        // Bob creates the directory on its first write, so a missing one is
        // an empty journal. Any other failure keeps what was read before.
        const missing = typeof adapter.exists === "function" &&
          !(await adapter.exists(RELATION_LABELS_JOURNAL_DIR));
        if (token !== this.relationLabelsJournalReadToken) return this.relationLabelsPrefs();
        if (!missing) {
          this.relationLabelsJournalComplete = false;
          return this.relationLabelsPrefs();
        }
      }
      const names = listed && Array.isArray(listed.files) ? listed.files.slice() : [];
      names.sort(relationLabelCodepointCompare);
      const events = [];
      const warnings = [];
      let malformed = 0;
      let complete = true;
      for (const name of names) {
        if (typeof name !== "string" || !name.endsWith(".jsonl")) continue;
        const base = name.split("/").pop();
        let text;
        try {
          text = await adapter.read(`${RELATION_LABELS_JOURNAL_DIR}/${base}`);
        } catch (_error) {
          complete = false;
          continue;
        }
        String(text || "").split("\n").forEach((line, index) => {
          if (!line.trim()) return;
          const event = relationLabelParseJournalLine(line, base, index + 1);
          if (event) events.push(event);
          else {
            malformed += 1;
            if (warnings.length < 8) {
              warnings.push(`skipping malformed relation journal line ${base}:${index + 1}`);
            }
          }
        });
      }
      if (token !== this.relationLabelsJournalReadToken) return this.relationLabelsPrefs();
      if (malformed > 8) warnings.push(`skipped ${malformed} malformed relation journal lines`);
      const fold = relationLabelFoldEvents(events);
      // Coming back to the window reads the journal again. Say nothing when
      // it had nothing new, so an open label list is not drawn again.
      const changed = complete !== this.relationLabelsJournalComplete ||
        JSON.stringify(fold) !== JSON.stringify(this.relationLabelsJournalFold);
      this.relationLabelsJournalFold = fold;
      this.relationLabelsJournalWarnings = warnings;
      this.relationLabelsJournalComplete = complete;
      if (changed) {
        this.refreshRelationLabelPills();
        this.relationLabelsNotifyChanged("journal");
      }
      return this.relationLabelsPrefs();
    } catch (_error) {
      return this.relationLabelsPrefs();
    }
  }

  relationLabelsIsDesktop() {
    try {
      return typeof Platform !== "undefined" && Platform && Platform.isDesktopApp === true;
    } catch (_error) {
      return false;
    }
  }

  // `operands` follow `--`, so one that starts with a dash is not a flag.
  relationLabelsWriteSpawn(args, via, operands = []) {
    if (!this.relationLabelsIsDesktop()) {
      return Promise.resolve({
        ok: false,
        code: "desktop_only",
        message: "Relation-label writes need the desktop app.",
        detail: "",
      });
    }
    return bobSpawnJson(
      [
        ...args, "--via", via || RELATION_LABELS_VIA, "-f", "json",
        ...(operands.length ? ["--", ...operands] : []),
      ],
      relationLabelsDecodeWrite,
      {
        commandLabel: "bob relations",
        resolveBobPath: () =>
          typeof this.apiStatsBobPath === "function"
            ? this.apiStatsBobPath()
            : { path: "bob", source: "path" },
        getVaultPath: () => this.statsVaultBasePath(),
        timeout: BOB_SPAWN_TIMEOUT_MS,
        maxBuffer: BOB_SPAWN_MAX_BUFFER,
        firstLine: statsFirstLine,
      },
    );
  }

  async apiRelationLabelsWriteAftermath(result) {
    if (result && result.ok) {
      try {
        await this.refreshRelationLabelsJournal("write");
      } catch (_error) {
        // The bob write succeeded; the read refresh cannot roll it back.
      }
      this.relationLabelsNotifyChanged("write");
    }
    return result;
  }

  async apiRelationLabelsHide(label, options = {}) {
    const name = String(label || "").trim();
    if (!name) return { ok: false, code: "invalid_label", message: "Name a relation label to hide." };
    const opts = options && typeof options === "object" ? options : {};
    const args = ["relations", "hide", name];
    if (opts.allowUnused === true) args.push("--allow-unused");
    try {
      return this.apiRelationLabelsWriteAftermath(
        await this.relationLabelsWriteSpawn(args, opts.via),
      );
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob relations hide failed." };
    }
  }

  async apiRelationLabelsUnhide(label, options = {}) {
    const name = String(label || "").trim();
    if (!name) return { ok: false, code: "invalid_label", message: "Name a relation label to unhide." };
    const opts = options && typeof options === "object" ? options : {};
    try {
      return this.apiRelationLabelsWriteAftermath(
        await this.relationLabelsWriteSpawn(["relations", "unhide", name], opts.via),
      );
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob relations unhide failed." };
    }
  }

  // Rename relation labels through bob's previewed vault rewrite. Dry runs
  // return their report without refreshing the journal; writes refresh the
  // read-only mirror after bob has committed.
  async apiRelationLabelsRename(from, to, options = {}) {
    try {
      const source = String(from || "").trim();
      const target = String(to || "").trim();
      if (!source || !target) {
        return { ok: false, code: "invalid_label", message: "Rename needs two relation labels." };
      }
      const opts = options && typeof options === "object" ? options : {};
      const args = ["relations", "rename", source, target];
      if (opts.dryRun === true) args.push("--dry-run");
      if (opts.merge === true) args.push("--merge");
      const result = await this.relationLabelsWriteSpawn(args, opts.via);
      return opts.dryRun === true
        ? result
        : this.apiRelationLabelsWriteAftermath(result);
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob relations rename failed." };
    }
  }

  // Give a label its one sentence, or replace the one it has. Bob owns the
  // limits, so only blank input is refused here.
  async apiRelationLabelsDescribe(label, text, options = {}) {
    try {
      const name = String(label || "").trim();
      const description = String(text || "").trim();
      if (!name) return { ok: false, code: "invalid_label", message: "Name a relation label to describe." };
      if (!description) {
        return { ok: false, code: "invalid_description", message: "Write one sentence saying what the label means." };
      }
      const opts = options && typeof options === "object" ? options : {};
      return await this.apiRelationLabelsWriteAftermath(
        await this.relationLabelsWriteSpawn(["relations", "describe"], opts.via, [name, description]),
      );
    } catch (_error) {
      return { ok: false, code: "failed", message: "bob relations describe failed." };
    }
  }

  teardownRelationLabelsJournal() {
    if (this.relationLabelsJournalTimer !== null && typeof clearTimeout === "function") {
      clearTimeout(this.relationLabelsJournalTimer);
    }
    this.relationLabelsJournalTimer = null;
    this.relationLabelsJournalReadToken += 1;
    if (this.relationLabelsListeners) this.relationLabelsListeners.clear();
  }
}

const RELATION_LABELS_JOURNAL_REFRESH_MS = 3000;
