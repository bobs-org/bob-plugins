// Snapshot sheet entry points: the command (and `gs`), the = row, the cabinet's
// button and row actions, Bob Project Tasks' Highlights commands, and the
// toasts every one of them shares. A prose note runs through Bob Prose as it
// always has; every other note runs through the shared SnapshotService, and
// bob's answer decides whether it can be kept at all.
class BobLedgerToolsSnapshotSheetMixin {
  setupSnapshotSheet() {
    this.proseSnapshotSheetModal = null;
    this.proseSnapshotSheetActive = true;
    try {
      this.addCommand({
        id: "open-prose-snapshot",
        name: "Snapshot this note",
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

  // True when the command should run for the active note. A refused kind
  // still runs it, so `gs` can show bob's sentence instead of doing nothing.
  // An older bob keeps today's rule: prose notes only.
  proseSnapshotSheetEligible(pathOverride = "") {
    if (this.proseSnapshotSheetActive === false) return false;
    const path = proseSnapshotSheetActivePath(this, pathOverride);
    if (!path || !/\.md$/i.test(path)) return false;
    try {
      if (proseSnapshotSheetIsProse(this, path)) return true;
      return this.noteSnapshotServiceAvailable() !== false;
    } catch (_) {
      return false;
    }
  }

  // `true`, `false`, or `null` until bob has answered once. Never spawns.
  noteSnapshotServiceAvailable() {
    try {
      return typeof this.snapshotServiceAvailable === "function" ? this.snapshotServiceAvailable() : false;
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

  // Which writer keeps this note: `prose` (Bob Prose's `bob prose snapshot`),
  // `notes` (`bob snapshots keep`), or "" when neither can.
  proseSnapshotSheetEngine(path) {
    if (proseSnapshotSheetIsProse(this, path)) {
      if (this.proseSnapshotProviderApi()) return "prose";
      return this.noteSnapshotServiceAvailable() === true ? "notes" : "";
    }
    return this.noteSnapshotServiceAvailable() === true ? "notes" : "";
  }

  // Opens the Snapshot sheet on any eligible note. `closed` presets `-C`.
  // `quiet` (Bob Project Tasks) answers instead of showing a notice whenever
  // the sheet can't help, and `onRefused` hears bob's refusal of a note the
  // sheet already opened for.
  async openProseSnapshotSheet(options = {}) {
    const quiet = options.quiet === true;
    const say = (message) => { if (!quiet) this.proseSnapshotSheetNotice(message); };
    if (this.proseSnapshotSheetActive === false) return { ok: false, reason: "unloaded" };
    if (this.proseSnapshotSheetDesktop() !== true) {
      say(PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE);
      return { ok: false, reason: "mobile" };
    }
    const path = proseSnapshotSheetActivePath(this, options.path || "");
    const prose = Boolean(path && proseSnapshotSheetIsProse(this, path));
    if (prose && !this.proseSnapshotSheetEngine(path)) {
      say(PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE);
      return { ok: false, reason: "needs-bob-prose" };
    }
    if (!prose) {
      if (path && this.noteSnapshotServiceAvailable() === null && typeof this.snapshotServiceEnsure === "function") {
        try { await this.snapshotServiceEnsure(); } catch (_) {}
      }
      if (!path || !/\.md$/i.test(path) || this.noteSnapshotServiceAvailable() !== true) {
        say(PROSE_SNAPSHOT_SHEET_MISSING_NOTICE);
        return { ok: false, reason: "not-prose" };
      }
      const species = noteSnapshotSheetSpecies(this, path);
      if (NOTE_SNAPSHOT_SHEET_REFUSED_SPECIES.includes(species)) {
        if (quiet) return { ok: false, reason: "not-eligible", species };
        return this.noteSnapshotSheetExplainRefusal(path, options);
      }
    }
    return this.proseSnapshotSheetShow(path, options);
  }

  // The same door under the name every species uses.
  openNoteSnapshotSheet(options = {}) {
    return this.openProseSnapshotSheet(options);
  }

  proseSnapshotSheetShow(path, options = {}) {
    const engine = this.proseSnapshotSheetEngine(path);
    const open = this.proseSnapshotSheetModal;
    if (open?.snapshotOpen && open.snapshotPath === path) return { ok: true, modal: open, path };
    try { open?.close?.(); } catch (_) {}
    const species = engine === "prose" ? "prose" : noteSnapshotSheetSpecies(this, path);
    const modal = new ProseSnapshotSheetModal(this.app, {
      plugin: this,
      path,
      engine,
      species,
      title: this.proseSnapshotSheetTitle(path, species),
      crumb: this.noteSnapshotSheetCrumb(path),
      hue: this.noteSnapshotSheetHue(path),
      embeds: engine === "notes" ? this.noteSnapshotSheetEmbeds(path) : 0,
      closed: options.closed === true,
      showHidden: options.showHidden === true,
      onRefused: typeof options.onRefused === "function" ? options.onRefused : null,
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

  // A kind bob refuses: ask bob, read-only and without saving, and show its
  // one teaching sentence. If bob would keep it after all, open the sheet.
  async noteSnapshotSheetExplainRefusal(path, options = {}) {
    let preview = null;
    try {
      preview = await this.noteSnapshotSheetAskBob(path);
    } catch (error) {
      preview = { ok: false, code: "failed", message: String((error && error.message) || error) };
    }
    if (preview?.ok === true && preview.json?.version) return this.proseSnapshotSheetShow(path, options);
    const message = String(preview?.message || "bob can't keep a snapshot of this note.");
    this.noteSnapshotSheetRefused(path, { code: String(preview?.code || "refused"), message }, null);
    return { ok: false, reason: String(preview?.code || "refused"), message };
  }

  async noteSnapshotSheetAskBob(path) {
    const refused = await this.snapshotServiceGate();
    if (refused) return refused;
    const args = snapshotServiceKeepArgs(snapshotServiceNotePath(path), {});
    const result = await snapshotServiceSpawnCapture(this.snapshotServiceBob(), args, this.snapshotServiceVaultPath(), {
      timeout: SNAPSHOT_SERVICE_PREVIEW_TIMEOUT_MS,
    });
    return snapshotServiceKeepResult(result, { preview: true });
  }

  // bob won't keep this note: its sentence, as one notice, or the caller's
  // own fallback (Bob Project Tasks prints the note the old way).
  noteSnapshotSheetRefused(path, refusal = {}, onRefused = null) {
    if (typeof onRefused === "function") {
      try {
        onRefused({ path, code: String(refusal.code || ""), message: String(refusal.message || "") });
        return;
      } catch (_) {}
    }
    this.proseSnapshotSheetNotice(String(refusal.message || "bob can't keep a snapshot of this note."), 8000);
  }

  // The album a track page or record belongs to, by name.
  noteSnapshotSheetCrumb(path) {
    try {
      const album = typeof this.snapshotServiceAlbumFor === "function" ? this.snapshotServiceAlbumFor(path) : "";
      if (!album || album === snapshotServiceNotePath(path)) return "";
      const title = noteSnapshotSheetFrontmatter(this, album).title;
      return typeof title === "string" && title.trim() ? title.trim() : proseSnapshotSheetNoteName(album);
    } catch (_) {
      return "";
    }
  }

  // The card's accent: the home area's hue, read from the album for its pages.
  noteSnapshotSheetHue(path) {
    try {
      if (typeof notebookHostHueName !== "function") return "";
      const album = typeof this.snapshotServiceAlbumFor === "function" ? this.snapshotServiceAlbumFor(path) : "";
      let cache = this.app?.metadataCache || null;
      try { cache = typeof propertyCardSettledMetadataCache === "function" ? propertyCardSettledMetadataCache(this.app) : cache; } catch (_) {}
      return String(notebookHostHueName(album || path, cache, this.app?.vault) || "");
    } catch (_) {
      return "";
    }
  }

  // How many notes this note embeds: bob keeps each one's exact bytes too.
  noteSnapshotSheetEmbeds(path) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      const embeds = file ? this.app?.metadataCache?.getFileCache?.(file)?.embeds : null;
      if (!Array.isArray(embeds)) return 0;
      const notes = new Set();
      for (const embed of embeds) {
        const link = String(embed?.link || "").split(/[#|]/)[0].trim();
        if (!link || (/\.[a-z0-9]+$/i.test(link) && !/\.md$/i.test(link))) continue;
        const target = this.app?.metadataCache?.getFirstLinkpathDest?.(link, path);
        if (target?.path && /\.md$/i.test(target.path) && target.path !== path) notes.add(target.path);
      }
      return notes.size;
    } catch (_) {
      return 0;
    }
  }

  proseSnapshotSheetTitle(path, species = "prose") {
    if (species !== "prose") {
      const title = noteSnapshotSheetFrontmatter(this, path).title;
      return typeof title === "string" && title.trim() ? title.trim() : proseSnapshotSheetNoteName(path);
    }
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
    const engine = options.engine || this.proseSnapshotSheetEngine(path);
    const api = engine === "prose" ? this.proseSnapshotProviderApi() : null;
    if (engine === "prose" && !api) return Promise.resolve({ ok: false, code: "needs-bob-prose", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE });
    if (engine !== "prose" && (engine !== "notes" || typeof this.snapshotServiceKeep !== "function")) {
      return Promise.resolve({ ok: false, code: "unsupported", message: PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE });
    }
    // Print options travel with a Retry, so it reprints what was asked for.
    const print = { closed: options.closed === true, showHidden: options.showHidden === true };
    const write = (request) => (engine === "prose"
      ? api.snapshotWrite(path, request)
      : this.snapshotServiceKeep(path, { ...request, ...print }));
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
        .then(() => write({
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
          if (toast && engine === "notes") toast.print = print;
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
        this.proseSnapshotSheetToastButton(notice, "Retry", async () => {
          const outcome = await this.proseSnapshotSheetPrint(path, toast.versionId, "", toast.print || {});
          if (!outcome.ok && outcome.code === "busy") {
            this.proseSnapshotSheetShowToast(path, {
              text: outcome.message || "Still printing. Try Retry again.",
              detail: "",
              action: "retry",
              versionId: toast.versionId,
              print: toast.print || {},
            });
          }
        });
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

  // Prints a reading copy of a version that is already kept. `print` carries
  // `closed` and `showHidden` for a note kept through `bob snapshots keep`.
  async proseSnapshotSheetPrint(path, versionId, versionName = "", print = {}) {
    const engine = this.proseSnapshotSheetEngine(path);
    const printing = engine === "prose"
      ? this.proseSnapshotProviderApi()?.snapshotPrinting?.(path)
      : this.snapshotServicePrinting?.(path);
    if (Array.isArray(printing) && printing.includes(versionId)) {
      const message = "Still printing that version. Try Retry again.";
      this.proseSnapshotSheetNotice(message, 5000);
      return { ok: false, code: "busy", message };
    }
    const outcome = await this.proseSnapshotSheetRun(path, {
      engine, snapshotId: versionId, versionName, closed: print?.closed === true, showHidden: print?.showHidden === true,
    });
    if (!outcome.ok) this.proseSnapshotSheetNotice(outcome.message, 8000);
    return outcome;
  }

  noteSnapshotSheetPrint(path, versionId, versionName = "", print = {}) {
    return this.proseSnapshotSheetPrint(path, versionId, versionName, print);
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
