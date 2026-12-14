// Snapshot sheet entry points: palette command, = row, cabinet button, and
// the version-sheet chips' Retry / Create reading task actions.
class BobLedgerToolsSnapshotSheetMixin {
  setupSnapshotSheet() {
    this.proseSnapshotSheetModal = null;
    this.proseSnapshotSheetActive = true;
    try {
      this.addCommand({
        id: "open-prose-snapshot",
        name: "Snapshot this prose note",
        checkCallback: (checking) => {
          if (!this.proseSnapshotSheetEligible()) return false;
          if (checking) return true;
          void this.openProseSnapshotSheet();
          return true;
        },
      });
    } catch (_) {}
  }

  teardownSnapshotSheet() {
    this.proseSnapshotSheetActive = false;
    try {
      this.proseSnapshotSheetModal?.close?.();
    } catch (_) {}
    this.proseSnapshotSheetModal = null;
  }

  proseSnapshotSheetDesktop() {
    try {
      if (typeof this.recordSheetDesktop === "function") return this.recordSheetDesktop() === true;
      if (typeof albumHeaderIsDesktopPlatform === "function") return albumHeaderIsDesktopPlatform() === true;
    } catch (_) {}
    try {
      return Platform?.isDesktopApp === true;
    } catch (_) {
      return false;
    }
  }

  proseSnapshotSheetNotice(message, timeout) {
    try {
      new Notice(String(message), timeout);
    } catch (_) {}
  }

  proseSnapshotSheetEligible(pathOverride = "") {
    if (this.proseSnapshotSheetActive === false) return false;
    const path = proseSnapshotSheetActivePath(this, pathOverride);
    if (!path) return false;
    try {
      return proseSnapshotSheetIsProse(this, path);
    } catch (_) {
      return false;
    }
  }

  proseSnapshotProviderApi() {
    try {
      const articles = this.app?.plugins?.plugins?.["bob-articles"];
      const api = articles?.api?.prose;
      if (api && typeof api.snapshotPreview === "function" && typeof api.snapshotWrite === "function") return api;
    } catch (_) {}
    return null;
  }

  async openProseSnapshotSheet(options = {}) {
    if (this.proseSnapshotSheetActive === false) return { ok: false, reason: "unloaded" };
    if (this.proseSnapshotSheetDesktop() !== true) {
      this.proseSnapshotSheetNotice(PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE);
      return { ok: false, reason: "mobile" };
    }
    const target = proseSnapshotSheetResolve(this, options);
    if (!target?.path || !proseSnapshotSheetIsProse(this, target.path)) {
      this.proseSnapshotSheetNotice(PROSE_SNAPSHOT_SHEET_MISSING_NOTICE);
      return { ok: false, reason: "not-prose" };
    }
    const api = this.proseSnapshotProviderApi();
    if (!api) {
      this.proseSnapshotSheetNotice("Snapshots need an updated Bob Prose plugin.");
      return { ok: false, reason: "needs-bob-prose" };
    }
    let preview = null;
    try {
      preview = await api.snapshotPreview(target.path, {});
    } catch (error) {
      preview = { ok: false, code: "spawn-error", message: String((error && error.message) || error) };
    }
    if (!preview || preview.ok !== true) {
      const detail = preview && (preview.message || preview?.json?.error) ? String(preview.message || preview.json.error) : "bob could not preview this snapshot.";
      this.proseSnapshotSheetNotice(detail, 8000);
      return { ok: false, reason: "preview-failed", detail, preview };
    }
    try {
      this.proseSnapshotSheetModal?.close?.();
    } catch (_) {}
    const modal = new ProseSnapshotSheetModal(this.app, {
      plugin: this,
      path: target.path,
      preview,
      label: "",
      parent: "",
    });
    this.proseSnapshotSheetModal = modal;
    try {
      modal.open();
    } catch (error) {
      if (this.proseSnapshotSheetModal === modal) this.proseSnapshotSheetModal = null;
      const detail = String((error && error.message) || error || "unknown error");
      this.proseSnapshotSheetNotice(`Could not open the Snapshot sheet: ${detail}`, 8000);
      return { ok: false, reason: "open-failed", detail };
    }
    return { ok: true, modal, path: target.path, preview };
  }

  proseSnapshotSheetRetry(path, versionId) {
    const api = this.proseSnapshotProviderApi();
    if (!api) {
      this.proseSnapshotSheetNotice("Snapshots need an updated Bob Prose plugin.");
      return Promise.resolve({ ok: false, code: "needs-bob-prose" });
    }
    return api.snapshotWrite(path, { snapshotId: versionId }).then((result) => {
      const toast = proseSnapshotSheetToastForResult(result);
      this.proseSnapshotSheetNotice(toast.text, 8000);
      try {
        this.scheduleProseNoteCardRefresh?.();
      } catch (_) {}
      return result;
    });
  }

  proseSnapshotSheetCreateReadingTask(path, versionId) {
    const api = this.proseSnapshotProviderApi();
    if (!api) {
      this.proseSnapshotSheetNotice("Snapshots need an updated Bob Prose plugin.");
      return Promise.resolve({ ok: false, code: "needs-bob-prose" });
    }
    return api.snapshotWrite(path, { snapshotId: versionId }).then((result) => {
      const toast = proseSnapshotSheetToastForResult(result);
      this.proseSnapshotSheetNotice(toast.text, 8000);
      try {
        this.scheduleProseNoteCardRefresh?.();
      } catch (_) {}
      return result;
    });
  }
}

function proseSnapshotSheetPropertyRow(plugin, path) {
  try {
    if (!proseSnapshotSheetIsProse(plugin, path)) return null;
    if (typeof plugin?.proseSnapshotProviderApi !== "function" || !plugin.proseSnapshotProviderApi()) return null;
    return {
      id: "prose-snapshot::open",
      index: null,
      row: {
        key: "Snapshot",
        line: null,
        end_line: null,
        value: "Keep this text, then print a reading copy",
        kind: "text",
        role: "snapshot",
        owner: "prose snapshot",
        editor: null,
        reason: "Opens the Snapshot sheet for this prose note.",
        duplicate: false,
        opaque: false,
        propertyEntryType: "prose-snapshot",
      },
      entryType: "prose-snapshot",
      source: false,
      group: "prose",
    };
  } catch (_) {
    return null;
  }
}
