// Track Card UX (bob-cli-tz track_card_ux): quick navigation to the source
// record, a first-edit nudge for generated pages, lazy refresh on open, and a
// confirmed restore for a track page edited by hand.
const TRACK_CARD_EDIT_BURST_MS = 650;
const TRACK_CARD_RESTORE_WAIT_MS = 20000;
const TRACK_CARD_MACHINE_WRITE_ANNOTATION = "bob-track-card-machine-write";
let trackCardUxTransaction = null;
try {
  trackCardUxTransaction = require("@codemirror/state").Transaction || null;
} catch (_) {
  trackCardUxTransaction = null;
}
const TrackCardModalBase = typeof Modal === "function" ? Modal : class {};

function trackCardPositionLine(value) {
  const line = Number(value?.position?.start?.line);
  return Number.isInteger(line) && line >= 0 ? line : null;
}

// Track headings are one level deeper than their source record. A cursor
// under an H3+ therefore opens the corresponding source heading one level up;
// a cursor in the record section opens its source title. Metadata-cache lines
// and CodeMirror cursor lines are both zero-based. Chapter pages interleave
// section headings (whose meta line links under `<album>/tracks/` with a `↓`
// alias) with record headings (whose meta line links to a record with a `↗`
// alias): classification is by that meta-link target, so a section link is
// never opened as a record.
function trackCardSectionLinkTarget(target) {
  try {
    const text = String(target || "").replace(/\\/g, "/").split("#")[0].split("^")[0];
    return /\/tracks\//i.test(text);
  } catch (_) {
    return false;
  }
}

function trackCardOpenRecordTarget(headings, links, cursorLine, frontmatter = null) {
  try {
    const ordered = (Array.isArray(headings) ? headings : [])
      .filter((heading) => heading && Number.isInteger(Number(heading.level))
        && typeof heading.heading === "string" && trackCardPositionLine(heading) !== null)
      .slice()
      .sort((left, right) => trackCardPositionLine(left) - trackCardPositionLine(right));
    if (!ordered.length) return null;
    const linkEntries = (Array.isArray(links) ? links : [])
      .map((link) => ({
        line: trackCardPositionLine(link),
        link: typeof link?.link === "string" ? link.link.trim() : "",
        col: Number(link?.position?.start?.col || 0),
      }))
      .filter((entry) => entry.line !== null && entry.link)
      .sort((left, right) => left.line - right.line || left.col - right.col);
    const lineOf = (heading) => trackCardPositionLine(heading);
    const headingKind = (index) => {
      const heading = ordered[index];
      const start = lineOf(heading);
      const next = index + 1 < ordered.length ? lineOf(ordered[index + 1]) : Number.POSITIVE_INFINITY;
      const first = linkEntries.find((entry) => entry.line > start && entry.line < next) || null;
      if (!first) return "record";
      return trackCardSectionLinkTarget(first.link) ? "section" : "record";
    };
    const kinds = ordered.map((_, index) => headingKind(index));
    const numberedPage = typeof trackCardNumberingEnabled === "function"
      && trackCardNumberingEnabled(frontmatter);
    const displayedHeading = (heading) => {
      const strictKind = numberedPage && typeof trackCardStrictHeadingKind === "function"
        ? trackCardStrictHeadingKind(heading, ordered, links)
        : "body";
      const raw = String(heading?.heading || "").trim();
      return numberedPage && (strictKind === "section" || strictKind === "record")
        && typeof trackCardDenumber === "function"
        ? trackCardDenumber(raw)
        : raw;
    };
    const recordIndices = ordered
      .map((_, index) => index)
      .filter((index) => kinds[index] === "record");
    if (!recordIndices.length) return null;
    const line = Number.isInteger(cursorLine) && cursorLine >= 0 ? cursorLine : 0;
    let recordPosition = -1;
    for (const index of recordIndices) {
      if (lineOf(ordered[index]) <= line) recordPosition = index;
      else break;
    }
    // Edits in frontmatter still get a useful route to the first member.
    if (recordPosition < 0) recordPosition = recordIndices[0];
    const targetIndex = recordPosition;
    const targetHeading = ordered[targetIndex];
    const targetStart = lineOf(targetHeading);
    const targetNext = targetIndex + 1 < ordered.length ? lineOf(ordered[targetIndex + 1]) : Number.POSITIVE_INFINITY;
    let ownLink = linkEntries.find((entry) => entry.line > targetStart && entry.line < targetNext) || null;
    let sectionIndex = targetIndex;
    while (!ownLink && sectionIndex >= 0) {
      // Nested body headings share their record's meta link: climb to the
      // nearest enclosing record heading at a shallower level.
      let ancestor = -1;
      const level = Number(ordered[sectionIndex]?.level);
      for (let scan = sectionIndex - 1; scan >= 0; scan -= 1) {
        if (kinds[scan] !== "record") continue;
        if (Number(ordered[scan]?.level) < level) {
          ancestor = scan;
          break;
        }
      }
      if (ancestor < 0) {
        // Flat fallback: the enclosing H2's first link, as before.
        const h2Ancestor = (() => {
          for (let scan = targetIndex; scan >= 0; scan -= 1) {
            if (Number(ordered[scan]?.level) === 2) return scan;
          }
          return -1;
        })();
        if (h2Ancestor >= 0 && h2Ancestor !== sectionIndex) {
          sectionIndex = h2Ancestor;
          const h2Start = lineOf(ordered[h2Ancestor]);
          const h2Next = h2Ancestor + 1 < ordered.length ? lineOf(ordered[h2Ancestor + 1]) : Number.POSITIVE_INFINITY;
          // For flat pages the record link sits after the H2 but before any
          // deeper heading; search the wider H2 range.
          const wide = linkEntries.find((entry) => entry.line > h2Start && entry.line < h2Next
            && !trackCardSectionLinkTarget(entry.link)) || null;
          if (wide) {
            ownLink = wide;
            sectionIndex = h2Ancestor;
            break;
          }
        }
        break;
      }
      sectionIndex = ancestor;
      const ancestorStart = lineOf(ordered[ancestor]);
      const ancestorNext = ancestor + 1 < ordered.length ? lineOf(ordered[ancestor + 1]) : Number.POSITIVE_INFINITY;
      ownLink = linkEntries.find((entry) => entry.line > ancestorStart && entry.line < ancestorNext
        && !trackCardSectionLinkTarget(entry.link)) || null;
      if (ownLink) break;
      // Keep climbing: a body heading under a body heading.
      if (Number(ordered[ancestor]?.level) <= 2) break;
    }
    if (!ownLink || trackCardSectionLinkTarget(ownLink.link)) return null;
    const targetPath = String(ownLink.link || "").trim().replace(/#.*$/, "").replace(/\^.*$/, "");
    const headingText = displayedHeading(targetHeading);
    // The label is the enclosing H2 record/section title, as before for flat pages.
    let labelHeading = targetHeading;
    for (let scan = targetIndex; scan >= 0; scan -= 1) {
      if (Number(ordered[scan]?.level) === 2) {
        labelHeading = ordered[scan];
        break;
      }
    }
    const label = displayedHeading(labelHeading);
    if (!targetPath || !headingText || !label) return null;
    const sourceLevel = Number(targetHeading.level) === 2 ? 1 : Number(targetHeading.level) - 1;
    return Object.freeze({
      linkText: targetPath + "#" + headingText,
      label,
      heading: headingText,
      sourceLevel,
    });
  } catch (_) {
    return null;
  }
}

function trackCardIsMachineWrite(update) {
  try {
    if (!update || update.trackCardMachineWrite === true
      || update.blocksMachineWrite === true || update.relationsMachineWrite === true
      || update.annotation === TRACK_CARD_MACHINE_WRITE_ANNOTATION) return true;
    const transactions = Array.isArray(update.transactions) ? update.transactions : [];
    return transactions.some((transaction) => {
      if (!transaction) return false;
      if (transaction.annotation === TRACK_CARD_MACHINE_WRITE_ANNOTATION
        || transaction.addToHistory === false) return true;
      if (trackCardUxTransaction?.addToHistory && typeof transaction.annotation === "function") {
        try {
          if (transaction.annotation(trackCardUxTransaction.addToHistory) === false) return true;
        } catch (_) {}
      }
      const annotations = Array.isArray(transaction.annotations) ? transaction.annotations : [];
      return annotations.some((annotation) => {
        const type = annotation?.type;
        const name = String(type?.name || type || annotation?.annotation || "");
        return /machine.?write|bob.?write|generated.?write/i.test(name);
      });
    });
  } catch (_) {
    return false;
  }
}

function trackCardEditUpdateEligible(update, cachedSpecies, modalOpen = false) {
  if (!update || update.docChanged !== true || cachedSpecies !== "track" || modalOpen) return false;
  if (trackCardIsMachineWrite(update)) return false;
  return !(update.view && update.view.composing === true);
}

function trackCardAlbumTracksCapability(report) {
  return Boolean(report && Array.isArray(report.capabilities)
    && report.capabilities.includes("album_tracks_v1"));
}

class TrackCardRestoreModal extends TrackCardModalBase {
  constructor(plugin, path) {
    super(plugin.app);
    this.trackCardPlugin = plugin;
    this.trackPath = trackCardPath(path);
    this.busy = false;
  }

  onOpen() {
    const content = this.contentEl;
    content?.empty?.();
    content?.createEl?.("h2", { text: "Restore this track?" });
    content?.createEl?.("p", {
      text: "This track was edited by hand. Restore moves it to system trash and regenerates it from its records.",
    });
    const actions = content?.createDiv?.({ cls: "modal-button-container" })
      || content?.createEl?.("div", { cls: "modal-button-container" });
    if (!actions) return;
    const cancel = actions.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    this.restoreButton = actions.createEl("button", { text: "Restore and regenerate", cls: "mod-warning" });
    this.restoreButton.addEventListener("click", () => this.confirmRestore());
    this.restoreButton.focus?.();
    try {
      if (typeof bobCardWireCloseKeys === "function") {
        bobCardWireCloseKeys(this, { backOut: () => this.close() });
      }
    } catch (_) {}
  }

  async confirmRestore() {
    if (this.busy) return false;
    this.busy = true;
    if (this.restoreButton) this.restoreButton.disabled = true;
    let restored = false;
    try { restored = await this.trackCardPlugin.trackCardRestoreEdited(this.trackPath); } catch (_) {}
    if (restored) {
      this.close();
      return true;
    }
    this.busy = false;
    if (this.restoreButton) this.restoreButton.disabled = false;
    return false;
  }

  onClose() {
    try { if (typeof bobCardUnwireCloseKeys === "function") bobCardUnwireCloseKeys(this); } catch (_) {}
    try { this.contentEl?.empty?.(); } catch (_) {}
    if (this.trackCardPlugin?.trackCardRestoreModal === this) {
      this.trackCardPlugin.trackCardRestoreModal = null;
    }
  }
}

class BobLedgerToolsTrackCardUxMixin {
  setupTrackCardUx() {
    if (this.trackCardUxActive === true) return;
    this.trackCardUxActive = true;
    this.trackCardEditorSpecies = new WeakMap();
    this.trackCardEditBursts = new Map();
    this.trackCardOpenFlights = new Map();
    this.trackCardSyncEpisodes = new Map();

    this.addCommand?.({
      id: "open-track-record",
      name: "Open track record at this section",
      editorCallback: (editor, view) => { void this.trackCardOpenRecordAtCursor(editor, view); },
    });

    if (EditorView?.updateListener && typeof EditorView.updateListener.of === "function") {
      try {
        this.registerEditorExtension?.(
          EditorView.updateListener.of((update) => this.trackCardHandleEditorUpdate(update)),
        );
      } catch (_) {}
    }
    const workspace = this.app?.workspace;
    if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
      try {
        this.registerEvent(workspace.on("file-open", (file) => {
          void this.trackCardHandleFileOpen(file);
        }));
      } catch (_) {}
    }
  }

  teardownTrackCardUx() {
    this.trackCardUxActive = false;
    for (const burst of this.trackCardEditBursts?.values?.() || []) {
      try { this.albumClearTimeout?.(burst.timer); } catch (_) {}
    }
    this.trackCardEditBursts?.clear?.();
    this.trackCardOpenFlights?.clear?.();
    this.trackCardSyncEpisodes?.clear?.();
    try { this.trackCardRestoreWaitCancel?.(); } catch (_) {}
    this.trackCardRestoreWaitCancel = null;
    this.trackCardEditorSpecies = null;
  }

  trackCardCacheEditorSpecies(view, species) {
    if (!view || this.trackCardUxActive !== true) return;
    if (!(this.trackCardEditorSpecies instanceof WeakMap)) this.trackCardEditorSpecies = new WeakMap();
    this.trackCardEditorSpecies.set(view, species === "track" ? "track" : null);
  }

  trackCardModalOpen(view) {
    try {
      const doc = view?.dom?.ownerDocument || (typeof document !== "undefined" ? document : null);
      return Boolean(doc?.querySelector?.(".modal-container"));
    } catch (_) {
      return false;
    }
  }

  trackCardHandleEditorUpdate(update) {
    const view = update?.view;
    // This cached lookup is the full non-track path: no active-view, modal,
    // metadata-cache, or document work runs for other editor views.
    if (!view || this.trackCardEditorSpecies?.get?.(view) !== "track") return false;
    if (!trackCardEditUpdateEligible(update, "track", this.trackCardModalOpen(view))) return false;
    const active = typeof getActiveMarkdownView === "function" ? getActiveMarkdownView(this.app) : null;
    if (!active?.file || !active.editor) return false;
    if (active.editor.cm && active.editor.cm !== view) return false;
    const path = trackCardPath(active.file.path);
    if (!trackCardParsePath(path)) return false;

    if (!(this.trackCardEditBursts instanceof Map)) this.trackCardEditBursts = new Map();
    let burst = this.trackCardEditBursts.get(view);
    if (burst) {
      this.albumClearTimeout?.(burst.timer);
      burst.timer = this.albumSetTimeout?.(() => {
        if (this.trackCardEditBursts?.get(view) === burst) this.trackCardEditBursts.delete(view);
      }, TRACK_CARD_EDIT_BURST_MS);
      return false;
    }
    const head = update.state?.selection?.main?.head;
    burst = {
      view,
      editor: active.editor,
      path,
      position: Number.isInteger(head) ? head : 0,
      timer: null,
      notice: null,
    };
    burst.timer = this.albumSetTimeout?.(() => {
      if (this.trackCardEditBursts?.get(view) === burst) this.trackCardEditBursts.delete(view);
    }, TRACK_CARD_EDIT_BURST_MS);
    this.trackCardEditBursts.set(view, burst);
    this.trackCardShowEditNotice(burst);
    return true;
  }

  trackCardOpenTargetFor(path, position) {
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(trackCardPath(path));
      const cache = file && this.app?.metadataCache?.getFileCache?.(file);
      let line = 0;
      const cm = this.app?.workspace?.getActiveViewOfType?.(MarkdownView)?.editor?.cm;
      if (Number.isInteger(position) && cm?.state?.doc?.lineAt) {
        line = cm.state.doc.lineAt(Math.max(0, Math.min(position, cm.state.doc.length))).number - 1;
      } else if (Number.isInteger(position)) {
        line = position;
      }
      return trackCardOpenRecordTarget(cache?.headings, cache?.links, line, this.trackCardFrontmatter?.(trackCardPath(path)));
    } catch (_) {
      return null;
    }
  }

  async trackCardOpenTarget(target, sourcePath, event) {
    if (!target?.linkText) return false;
    try {
      const workspace = this.app?.workspace;
      if (!workspace || typeof workspace.openLinkText !== "function") return false;
      const newLeaf = event && (event.ctrlKey === true || event.metaKey === true) ? "tab" : false;
      await workspace.openLinkText(target.linkText, trackCardPath(sourcePath), newLeaf);
      return true;
    } catch (_) {
      return false;
    }
  }

  trackCardFirstRecordTarget(cache, frontmatter = null) {
    try {
      const target = trackCardOpenRecordTarget(cache?.headings, cache?.links, 0, frontmatter);
      // Cursor at line 0 already resolves to the first section when one
      // exists, so this is the first-record fallback for cursors outside
      // any record section.
      return target || null;
    } catch (_) {
      return null;
    }
  }

  async trackCardOpenRecordAtCursor(editor, view, event) {
    const sourcePath = trackCardPath(view?.file?.path);
    if (!trackCardParsePath(sourcePath)
      || !this.trackCardEligible?.(sourcePath, this.trackCardFrontmatter?.(sourcePath))) {
      new Notice("Open a generated track to use this command");
      return false;
    }
    let line = 0;
    try {
      const cm = view?.editor?.cm || editor?.cm || null;
      const head = cm?.state?.selection?.main?.head;
      if (Number.isInteger(head) && cm?.state?.doc?.lineAt) {
        line = cm.state.doc.lineAt(Math.max(0, Math.min(head, cm.state.doc.length))).number - 1;
      } else {
        const cursor = editor?.getCursor?.();
        if (Number.isInteger(cursor?.line)) line = cursor.line;
      }
    } catch (_) {}
    try {
      const cache = this.app?.metadataCache?.getFileCache?.(view.file);
      const frontmatter = this.trackCardFrontmatter?.(sourcePath);
      const target = trackCardOpenRecordTarget(cache?.headings, cache?.links, line, frontmatter);
      if (target && await this.trackCardOpenTarget(target, sourcePath, event)) return true;
      const first = this.trackCardFirstRecordTarget(cache, frontmatter);
      if (first && await this.trackCardOpenTarget(first, sourcePath, event)) return true;
    } catch (_) {}
    new Notice("No record section at this location");
    return false;
  }

  async trackCardOpenRecordFromCard(path, event) {
    const sourcePath = trackCardPath(path);
    if (!trackCardParsePath(sourcePath)
      || !this.trackCardEligible?.(sourcePath, this.trackCardFrontmatter?.(sourcePath))) {
      new Notice("Open a generated track to use this command");
      return false;
    }
    try {
      const file = this.app?.vault?.getAbstractFileByPath?.(sourcePath);
      const cache = file ? this.app?.metadataCache?.getFileCache?.(file) : null;
      const frontmatter = this.trackCardFrontmatter?.(sourcePath);
      const atCursor = typeof this.trackCardOpenTargetFor === "function"
        ? this.trackCardOpenTargetFor(sourcePath, null)
        : null;
      // The cursor target already resolves to its enclosing section; when
      // the cursor is outside any record section it still yields the first
      // section via line 0, so prefer it and fall back to the explicit first
      // record only when the cursor lookup has no cache.
      const target = atCursor || this.trackCardFirstRecordTarget(cache, frontmatter);
      if (target && await this.trackCardOpenTarget(target, sourcePath, event)) return true;
    } catch (_) {}
    new Notice("No record section at this location");
    return false;
  }

  trackCardEditNoticeText(path) {
    try {
      const model = typeof this.trackCardModelFor === "function" ? this.trackCardModelFor(path) : null;
      const choice = model && typeof model.label === "string" && model.label.trim()
        ? model.label.trim()
        : "";
      const plural = model && typeof model.plural === "string" && model.plural.trim()
        ? model.plural.trim()
        : "records";
      const singular = model && typeof model.singular === "string" && model.singular.trim()
        ? model.singular.trim().toLowerCase()
        : "record";
      if (choice) {
        return `Tracks are generated — this edit stops bob from refreshing ${choice}. Edit the ${singular} instead.`;
      }
    } catch (_) {}
    return "Tracks are generated — this edit stops bob from refreshing this track. Edit the record instead.";
  }

  trackCardShowEditNotice(burst) {
    const target = this.trackCardOpenTargetFor(burst.path, burst.position);
    const notice = new Notice(this.trackCardEditNoticeText(burst.path), 10000);
    burst.notice = notice;
    try {
      const host = notice?.noticeEl;
      if (!host || typeof host.createEl !== "function") return notice;
      if (target) {
        const open = host.createEl("button", { text: "Open " + target.label });
        open.setAttribute?.("aria-label", "Open " + target.label);
        open.addEventListener("click", (event) => {
          void this.trackCardOpenTarget(target, burst.path, event);
          notice.hide?.();
        });
      }
      const undo = host.createEl("button", { text: "Undo" });
      undo.addEventListener("click", () => {
        this.trackCardUndoEditBurst(burst);
        notice.hide?.();
      });
    } catch (_) {}
    return notice;
  }

  trackCardUndoEditBurst(burst) {
    try {
      const active = typeof getActiveMarkdownView === "function" ? getActiveMarkdownView(this.app) : null;
      if (!active?.file || trackCardPath(active.file.path) !== burst.path
        || (active.editor?.cm && active.editor.cm !== burst.view)) {
        new Notice("The track is no longer active");
        return false;
      }
      const execute = this.app?.commands?.executeCommandById;
      if (typeof execute === "function") {
        execute.call(this.app.commands, "editor:undo");
        return true;
      }
      if (typeof burst.editor?.undo === "function") {
        burst.editor.undo();
        return true;
      }
    } catch (_) {}
    return false;
  }

  trackCardHandleFileOpen(file) {
    const path = trackCardPath(file?.path || file);
    if (this.trackCardUxActive !== true || !trackCardParsePath(path)
      || !this.trackCardEligible?.(path, this.trackCardFrontmatter?.(path))) return Promise.resolve(false);
    if (!(this.trackCardOpenFlights instanceof Map)) this.trackCardOpenFlights = new Map();
    const existing = this.trackCardOpenFlights.get(path);
    if (existing) return existing;
    let flight = null;
    flight = Promise.resolve()
      .then(() => this.trackCardRefreshOnOpen(path))
      .catch(() => false)
      .finally(() => {
        if (this.trackCardOpenFlights?.get(path) === flight) this.trackCardOpenFlights.delete(path);
      });
    this.trackCardOpenFlights.set(path, flight);
    return flight;
  }

  trackCardSyncMissingPath(path) {
    const key = trackCardPath(path);
    if (this.trackCardUxActive !== true || !trackCardParsePath(key)
      || !this.trackCardEligible?.(key, this.trackCardFrontmatter?.(key))) {
      return Promise.resolve({ handled: false });
    }
    if (!(this.trackCardOpenFlights instanceof Map)) this.trackCardOpenFlights = new Map();
    const existing = this.trackCardOpenFlights.get(key);
    if (existing) return existing;
    let flight = null;
    flight = Promise.resolve()
      .then(() => this.trackCardRefreshMissingPath(key))
      .catch(() => ({ handled: this.trackCardSyncEpisodes?.has?.(key) === true }))
      .finally(() => {
        if (this.trackCardOpenFlights?.get(key) === flight) this.trackCardOpenFlights.delete(key);
      });
    this.trackCardOpenFlights.set(key, flight);
    return flight;
  }

  async trackCardRefreshMissingPath(path) {
    let state = typeof this.albumReportState === "function" ? this.albumReportState() : null;
    if (!state?.report || state.stale === true) {
      if (typeof this.apiAlbumReport !== "function") return { handled: false };
      state = await this.apiAlbumReport({ wait: true });
    }
    if (!state?.report || state.stale === true
      || !trackCardAlbumTracksCapability(state.report)
      || typeof this.apiAlbumSync !== "function") return { handled: false };
    this.trackCardClearSyncedEpisodes(state);
    const model = this.trackCardModelFor?.(path);
    if (!model || (model.state !== "stale" && model.state !== "missing")) {
      return { handled: true, result: null };
    }
    if (!this.trackCardRequestSync(path, state)) {
      const running = this.albumSyncFlight;
      return { handled: true, result: running ? await running : null };
    }
    // Request through the scheduled path so the per-report episode is
    // recorded, then start that same sync now because the link guard waits
    // for the generated file before opening it.
    const result = await this.apiAlbumSync({ automatic: true });
    return { handled: true, result };
  }

  async trackCardRefreshOnOpen(path) {
    let state = typeof this.albumReportState === "function" ? this.albumReportState() : null;
    if (!state?.report || state.stale === true) {
      if (typeof this.apiAlbumReport !== "function") return false;
      state = await this.apiAlbumReport({ wait: true });
    }
    if (!state?.report || state.stale === true
      || !trackCardAlbumTracksCapability(state.report)) return false;
    this.trackCardClearSyncedEpisodes(state);
    const model = this.trackCardModelFor?.(path);
    if (!model || (model.state !== "stale" && model.state !== "missing")) return false;
    return this.trackCardRequestSync(path, state);
  }

  trackCardClearSyncedEpisodes(reportState) {
    const episodes = this.trackCardSyncEpisodes;
    const state = reportState || this.albumReportState?.();
    if (!(episodes instanceof Map) || !state?.report || state.stale === true) return;
    for (const [path, episode] of episodes) {
      const generationAdvanced = Number(state.reportGeneration) > Number(episode.reportGeneration);
      const reportChanged = state.report !== episode.report;
      if (generationAdvanced || reportChanged) episodes.delete(path);
    }
  }

  trackCardRequestSync(path, reportState) {
    const state = reportState || this.albumReportState?.();
    if (!trackCardAlbumTracksCapability(state?.report) || typeof this.albumScheduleSync !== "function") return false;
    if (!(this.trackCardSyncEpisodes instanceof Map)) this.trackCardSyncEpisodes = new Map();
    const reportGeneration = Number.isInteger(state.reportGeneration) ? state.reportGeneration : -1;
    const previous = this.trackCardSyncEpisodes.get(path);
    if (previous && previous.reportGeneration === reportGeneration && previous.report === state.report) return false;
    this.trackCardSyncEpisodes.set(path, { reportGeneration, report: state.report });
    this.albumScheduleSync("track-card-stale-open");
    return true;
  }

  trackCardConfirmRestore(path) {
    const key = trackCardPath(path);
    const model = this.trackCardModelFor?.(key);
    if (!key || model?.state !== "edited") {
      new Notice("This track is no longer edited by hand");
      return false;
    }
    try { this.trackCardRestoreModal?.close?.(); } catch (_) {}
    const modal = new TrackCardRestoreModal(this, key);
    this.trackCardRestoreModal = modal;
    modal.open();
    return true;
  }

  async trackCardRestoreEdited(path) {
    const key = trackCardPath(path);
    if (!trackCardParsePath(key) || !this.trackCardEligible?.(key, this.trackCardFrontmatter?.(key))) return false;
    let state = null;
    try {
      state = this.albumReportState?.();
      if (!state?.report || state.stale === true) {
        if (typeof this.apiAlbumReport !== "function") return false;
        state = await this.apiAlbumReport({ wait: true });
      }
    } catch (error) {
      new Notice(error?.message || "Could not refresh the album report before restoring");
      return false;
    }
    if (!trackCardAlbumTracksCapability(state?.report)
      || this.trackCardModelFor?.(key)?.state !== "edited") {
      new Notice("This track is no longer edited by hand");
      this.scheduleTrackCardRefresh?.();
      return false;
    }
    const vault = this.app?.vault;
    const file = vault?.getAbstractFileByPath?.(key);
    if (!file || typeof vault?.trash !== "function") {
      new Notice("Could not find the edited track to restore");
      return false;
    }
    try {
      await vault.trash(file, true);
    } catch (error) {
      new Notice(error?.message || "Could not move the edited track to system trash");
      return false;
    }
    let regenerated = null;
    try {
      regenerated = this.trackCardWaitForVaultPath(key);
      this.albumScheduleSync?.("track-card-restore");
    } catch (error) {
      try { this.trackCardRestoreWaitCancel?.(); } catch (_) {}
      new Notice(error?.message || "Could not schedule the track restore");
      return false;
    }
    const restoredFile = await regenerated;
    if (!restoredFile) {
      new Notice("Track was removed, but could not be regenerated. Run Sync albums.");
      return false;
    }
    try {
      if (typeof this.apiAlbumReport === "function") await this.apiAlbumReport({ wait: true });
      const workspace = this.app?.workspace;
      if (typeof workspace?.openLinkText === "function") {
        await workspace.openLinkText(key.replace(/\.md$/i, ""), key, false);
      }
      return true;
    } catch (_) {
      new Notice("Track was regenerated, but could not be reopened");
      return false;
    }
  }

  trackCardWaitForVaultPath(path) {
    const key = trackCardPath(path);
    const vault = this.app?.vault;
    const read = () => vault?.getAbstractFileByPath?.(key) || null;
    const existing = read();
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const refs = [];
      const finish = (file) => {
        if (settled) return;
        settled = true;
        this.albumClearTimeout?.(timer);
        for (const event of refs) {
          try {
            if (typeof vault?.offref === "function") vault.offref(event.ref);
            else vault?.off?.(event.name, event.callback);
          } catch (_) {}
        }
        if (this.trackCardRestoreWaitCancel === cancel) this.trackCardRestoreWaitCancel = null;
        resolve(file || null);
      };
      const check = (candidate) => {
        if (trackCardPath(candidate?.path) !== key) return;
        const file = read();
        if (file) finish(file);
      };
      const cancel = () => finish(null);
      this.trackCardRestoreWaitCancel = cancel;
      if (vault && typeof vault.on === "function") {
        for (const name of ["create", "rename"]) {
          const callback = (candidate) => check(candidate);
          try { refs.push({ name, callback, ref: vault.on(name, callback) }); } catch (_) {}
        }
      }
      timer = this.albumSetTimeout?.(() => finish(null), TRACK_CARD_RESTORE_WAIT_MS);
      const afterListen = read();
      if (afterListen) finish(afterListen);
    });
  }
}
