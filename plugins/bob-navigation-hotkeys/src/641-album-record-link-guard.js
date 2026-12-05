// Missing record links in album folders belong to bob albums sync, not
// Templater's generic note creation path.
Object.assign(BobNavigationHotkeysNotesMoveMixin.prototype, {
  isAlbumFolderCreationTarget(creation) {
    const folderPath = normalizeVaultRelativePath(creation && creation.folderPath || "")
      .replace(/^\/+|\/+$/g, "");
    if (!folderPath || folderPath.includes("/")) {
      return false;
    }

    const albumFile = this.app.vault.getAbstractFileByPath(`${folderPath}.md`);
    if (!this.isMarkdownFile(albumFile)) {
      return false;
    }
    try {
      const frontmatter = this.app.metadataCache.getFileCache(albumFile)?.frontmatter;
      return Boolean(frontmatter && isAlbumType(frontmatter.type));
    } catch (error) {
      return false;
    }
  },

  requestAlbumSyncForMissingRecord() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const ledger = plugins && plugins["bob-ledger-tools"];
      if (ledger && typeof ledger.albumScheduleSync === "function") {
        ledger.albumScheduleSync("missing-record-link");
      } else if (ledger && typeof ledger.apiAlbumSync === "function") {
        void ledger.apiAlbumSync({ automatic: true });
      }
    } catch (error) {
      // A failed optional sync request must not make link navigation unsafe.
    }
  },

  // A canonical track creation target: `<stem>/tracks/<field>/<ancestors…>/<value>.md`
  // whose stem names an album (`<stem>.md` with `type: [[album]]`). Missing
  // tracks belong to `bob albums sync`, never to Obsidian or Templater note
  // creation.
  isAlbumTrackCreationTarget(creation) {
    const path = normalizeVaultRelativePath(creation && creation.path || "");
    const parts = String(path || "").split("/");
    if (parts.length < 4 || parts.some((part) => !part)) {
      return false;
    }
    if (parts[1] !== "tracks") {
      return false;
    }
    if (!/\.md$/i.test(parts[parts.length - 1])) {
      return false;
    }
    const stem = parts[0];
    if (!stem || !parts[2] || !parts[parts.length - 1].replace(/\.md$/i, "")) {
      return false;
    }

    const albumFile = this.app.vault.getAbstractFileByPath(`${stem}.md`);
    if (!this.isMarkdownFile(albumFile)) {
      return false;
    }
    try {
      const frontmatter = this.app.metadataCache.getFileCache(albumFile)?.frontmatter;
      return Boolean(frontmatter && isAlbumType(frontmatter.type));
    } catch (error) {
      return false;
    }
  },

  // The live creation target for a missing canonical track link, or null
  // when the target exists, is not a track, or track helpers are missing.
  isMissingTrackLinkTarget(target, sourcePath) {
    try {
      if (typeof this.getCreationTargetForLinkTarget !== "function") {
        return null;
      }
      const creation = this.getCreationTargetForLinkTarget(target);
      if (!creation || typeof this.isAlbumTrackCreationTarget !== "function") {
        return null;
      }
      if (!this.isAlbumTrackCreationTarget(creation)) {
        return null;
      }
      if (
        typeof this.resolveLinkTargetFile === "function" &&
        this.resolveLinkTargetFile(target, sourcePath)
      ) {
        return null;
      }
      return creation;
    } catch (error) {
      return null;
    }
  },

  // A missing canonical track never creates a note. Instead it shows the
  // teaching notice, runs one shared sync flight, and opens the generated
  // page once it exists.
  missingTrackAlbumTitle(stem) {
    const key = String(stem || "").trim();
    if (!key) return "album";
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const ledger = plugins && plugins["bob-ledger-tools"];
      const state = ledger && typeof ledger.albumReportState === "function"
        ? ledger.albumReportState()
        : null;
      const report = state && state.report ? state.report : null;
      let entry = null;
      try {
        if (report && report.albumsByStem instanceof Map) entry = report.albumsByStem.get(key) || null;
      } catch (_) {
        entry = null;
      }
      if (!entry && report && Array.isArray(report.albums)) {
        entry = report.albums.find((item) => item && item.stem === key) || null;
      }
      const title = entry && typeof entry.title === "string" ? entry.title.trim() : "";
      if (title) return title;
    } catch (_) {}
    return key;
  },

  // A missing canonical track never creates a note. Instead it shows the
  // teaching notice, runs one shared sync flight, and opens the generated
  // page once it exists.
  async openMissingTrackThroughSync(creation) {
    const path = normalizeVaultRelativePath(creation && creation.path || "");
    const stem = path.split("/")[0] || "album";
    const label = this.missingTrackAlbumTitle(stem);
    try {
      new Notice(`This track hasn't been generated yet — syncing ${label}…`);
    } catch (error) {
      // The sync and open still run when notices are unavailable.
    }
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const ledger = plugins && plugins["bob-ledger-tools"];
      if (ledger && typeof ledger.trackCardSyncMissingPath === "function") {
        const outcome = await ledger.trackCardSyncMissingPath(path);
        if (outcome?.handled !== true && typeof ledger.apiAlbumSync === "function") {
          await ledger.apiAlbumSync({ automatic: true });
        } else if (outcome?.handled !== true && typeof ledger.albumScheduleSync === "function") {
          ledger.albumScheduleSync("missing-track-link");
        }
      } else if (ledger && typeof ledger.apiAlbumSync === "function") {
        // `apiAlbumSync` coalesces with a running flight: one sync no
        // matter how many missing-track links are opened at once. Track pages
        // use the ledger's path/report-generation episode when that API exists.
        await ledger.apiAlbumSync({ automatic: true });
      } else if (ledger && typeof ledger.albumScheduleSync === "function") {
        ledger.albumScheduleSync("missing-track-link");
      }
    } catch (error) {
      // A failed optional sync still falls through to the existence check.
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (this.isMarkdownFile(file)) {
      return this.openMarkdownFileWithLeafReuse(file, "Could not open track");
    }
    try {
      new Notice(`Still no track at ${path} — run Sync albums and retry`);
    } catch (error) {
      // The failed open is itself the signal.
    }
    return false;
  },
});
