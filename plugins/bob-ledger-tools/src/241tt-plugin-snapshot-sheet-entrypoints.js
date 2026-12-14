// Snapshot sheet entry points: the command (and `gs`), the = row, the cabinet's
// button and row actions, and the toasts every one of them shares.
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

  // The write service, or null when Bob Prose or bob is too old for it. bob's
  // own capability list decides once a prose note has been read.
  proseSnapshotProviderApi() {
    try {
      const api = this.app?.plugins?.plugins?.["bob-articles"]?.api?.prose;
      if (typeof api?.snapshotPreview !== "function" || typeof api.snapshotWrite !== "function") return null;
      return api.snapshotAvailable?.() === false ? null : api;
    } catch (_) {
      return null;
    }
  }

  async openProseSnapshotSheet(options = {}) {
    if (this.proseSnapshotSheetActive === false) return { ok: false, reason: "unloaded" };
    if (this.proseSnapshotSheetDesktop() !== true) {
      this.proseSnapshotSheetNotice(PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE);
      return { ok: false, reason: "mobile" };
    }
    const path = proseSnapshotSheetActivePath(this, options.path || "");
    if (!path || !proseSnapshotSheetIsProse(this, path)) {
      this.proseSnapshotSheetNotice(PROSE_SNAPSHOT_SHEET_MISSING_NOTICE);
      return { ok: false, reason: "not-prose" };
    }
    if (!this.proseSnapshotProviderApi()) {
      this.proseSnapshotSheetNotice(PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE);
      return { ok: false, reason: "needs-bob-prose" };
    }
    const open = this.proseSnapshotSheetModal;
    if (open?.snapshotOpen && open.snapshotPath === path) return { ok: true, modal: open, path };
    try { open?.close?.(); } catch (_) {}
    const modal = new ProseSnapshotSheetModal(this.app, {
      plugin: this,
      path,
      title: this.proseSnapshotSheetTitle(path),
      focusBack: this.proseSnapshotSheetFocusBack(path),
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
    return { ok: true, modal, path };
  }

  proseSnapshotSheetTitle(path) {
    try {
      return proseNoteCardTitleParts(this.proseNoteCardFrontmatter?.(path), path).text;
    } catch (_) {
      return proseSnapshotSheetNoteName(path);
    }
  }

  // Puts the caret back where it was: the note's editor, if it had one open.
  proseSnapshotSheetFocusBack(path) {
    try {
      const view = typeof this.getActiveMarkdownView === "function"
        ? this.getActiveMarkdownView()
        : this.app?.workspace?.getActiveViewOfType?.(MarkdownView);
      if (view?.file?.path !== path || view.getMode?.() === "preview" || typeof view.editor?.focus !== "function") return null;
      return () => { if (view.file?.path === path) view.editor.focus(); };
    } catch (_) {
      return null;
    }
  }

  // The existing area and project picker, choosing a home without moving
  // anything. Returns false when it can't open.
  proseSnapshotSheetPickParent(path, current, onChoose) {
    try {
      const session = refReparentPickerCreateSession(this, path, {
        onChoose,
        currentParent: String(current || "").replace(/\.md$/i, ""),
        title: "Choose where the reading task goes",
        subtitle: "For this snapshot only",
      });
      const modal = new RefReparentPickerModal(this.app, this, session);
      this.refReparentPickerActive = modal;
      modal.open();
      return modal.pickerOpen === true;
    } catch (_) {
      return false;
    }
  }

  // Runs one request and tells Bryan how it went. Resolves as soon as the text
  // is kept, or with the reason it wasn't. The rest happens on its own, so it
  // survives the sheet. Never guesses: bob's answer decides each toast.
  proseSnapshotSheetRun(path, options = {}) {
    const api = this.proseSnapshotProviderApi();
    if (!api) return Promise.resolve({ ok: false, code: "needs-bob-prose", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE });
    const snapshotId = String(options.snapshotId || "");
    return new Promise((resolve) => {
      let keptShown = false;
      if (snapshotId) {
        this.proseSnapshotSheetNotice(`Printing ${options.versionName || "the kept text"}…`);
        resolve({ ok: true, code: "printing" });
      }
      const onKept = (kept) => {
        keptShown = true;
        this.proseSnapshotSheetNotice(`${proseSnapshotSheetVersionName(kept)} kept`);
        resolve({ ok: true, code: "kept" });
      };
      Promise.resolve()
        .then(() => api.snapshotWrite(path, {
          label: options.label || "",
          markdownOnly: options.markdownOnly === true,
          parent: options.parent || "",
          snapshotId,
          again: options.again === true,
          onKept,
        }))
        .catch((error) => ({ ok: false, code: "failed", message: String((error && error.message) || error) }))
        .then((result) => {
          const toast = proseSnapshotSheetToast(result, { markdownOnly: options.markdownOnly === true, keptShown });
          // An open sheet shows a refusal itself, beside the label it keeps.
          const inSheet = toast?.kind === "refused" && !snapshotId && options.sheetOpen?.() === true;
          if (toast && !inSheet) this.proseSnapshotSheetShowToast(path, toast);
          resolve(toast?.kind === "refused"
            ? { ok: false, code: result?.code || "refused", message: toast.text }
            : { ok: true, code: toast?.kind || "kept" });
        });
    });
  }

  proseSnapshotSheetShowToast(path, toast) {
    if (this.proseSnapshotSheetActive === false) return null;
    try {
      const notice = new Notice(toast.text, toast.action ? 12000 : toast.detail ? 8000 : 5000);
      const host = notice?.noticeEl;
      if (typeof host?.createEl !== "function") return notice;
      host.classList?.add?.("bob-prose-snapshot-toast");
      if (toast.detail) host.createEl("div", { cls: "bob-prose-snapshot-toast-detail", text: toast.detail });
      if (toast.action === "retry" && toast.versionId) {
        this.proseSnapshotSheetToastButton(notice, "Retry", () => this.proseSnapshotSheetPrint(path, toast.versionId));
      } else if (toast.action === "open" && toast.ref) {
        this.proseSnapshotSheetToastButton(notice, "Open", (event) => this.proseSnapshotSheetOpenReading(path, toast.ref, event));
      }
      return notice;
    } catch (_) {
      return null;
    }
  }

  proseSnapshotSheetToastButton(notice, label, run) {
    const button = notice.noticeEl.createEl("button", { cls: "bob-prose-snapshot-toast-action", text: label });
    button.addEventListener("click", (event) => {
      event?.stopPropagation?.();
      notice.hide?.();
      void run(event);
    });
    return button;
  }

  // Obsidian would create an empty note for a path it hasn't indexed yet, so
  // wait a moment for the new reference to appear.
  async proseSnapshotSheetOpenReading(path, ref, event = null) {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (this.app?.vault?.getAbstractFileByPath?.(ref)) return cabinetSnapshotsOpenReference(this, ref, path, event);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.proseSnapshotSheetNotice("Obsidian hasn't picked up the reading copy yet. Try its chip in the Snapshots cabinet.");
    return false;
  }

  // Prints a reading copy of a version that is already kept.
  async proseSnapshotSheetPrint(path, versionId, versionName = "") {
    const api = this.proseSnapshotProviderApi();
    if (api?.snapshotPrinting?.(path)?.includes?.(versionId)) return { ok: false, code: "busy" };
    const outcome = await this.proseSnapshotSheetRun(path, { snapshotId: versionId, versionName });
    if (!outcome.ok) this.proseSnapshotSheetNotice(outcome.message, 8000);
    return outcome;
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
      group: "settings",
    };
  } catch (_) {
    return null;
  }
}
