// Align sheet entry points: the Align outline command (palette, Command Mode,
// `gB`, the Outline header's `⇄ Align N` chip, the Album Card strip), the bob
// spawns behind it, and the Undo it keeps per album.
//
// Opening saves the post and the album first, so the preview and the write
// read the same saved bytes and the preview's token covers both. A write takes
// the album writer's turn (`apiAlbumUpdateApply`'s serialization and refresh),
// and Undo replays its inverse_ops through `bob albums update`.
class BobLedgerToolsAlignSheetMixin {
  setupAlignSheet() {
    this.alignSheetModal = null;
    this.alignSheetActive = true;
    this.alignSheetUndoByStem = new Map();
    try {
      this.addCommand({
        id: "align-outline",
        name: "Align outline",
        callback: () => { void this.openAlignSheet(); },
      });
    } catch (_) {}
  }

  teardownAlignSheet() {
    this.alignSheetActive = false;
    try { this.alignSheetModal?.close?.(); } catch (_) {}
    this.alignSheetModal = null;
  }

  alignSheetNotice(message) {
    try { new Notice(message); } catch (_) {}
  }

  alignSheetSpawn(args, label) {
    return bobSpawnJson(args, alignSheetDecodeReport, {
      commandLabel: label,
      resolveBobPath: () => (typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" }),
      getVaultPath: () => (typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null),
      timeout: typeof ALBUM_UPDATE_TIMEOUT_MS === "number" ? ALBUM_UPDATE_TIMEOUT_MS : BOB_SPAWN_TIMEOUT_MS,
      maxBuffer: typeof ALBUM_UPDATE_MAX_BUFFER === "number" ? ALBUM_UPDATE_MAX_BUFFER : BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  // A read-only preview with the sheet's overrides.
  alignSheetRun(note, overrides = {}) {
    return this.alignSheetSpawn(alignSheetArgs(note, overrides), "bob prose align");
  }

  // `-w -e <token>` in the album writer's turn. The outcome carries the align
  // report as `align` and its update report as `report`, so the writer's
  // refresh sees a write it made.
  alignSheetWrite(target, overrides = {}, expect = "") {
    const spawn = async () => {
      const outcome = await this.alignSheetSpawn(
        alignSheetArgs(target.notePath, { ...overrides, expect, write: true }), "bob prose align -w");
      if (!outcome?.ok) return outcome;
      const align = outcome.report;
      if (align.ok) return { ok: true, report: align.update, align };
      return {
        ok: false,
        code: align.error?.code || "refused",
        message: align.error?.message || "bob prose align refused the write.",
        hint: align.error?.hint || "",
        report: align.update || undefined,
        align,
      };
    };
    if (typeof this.apiAlbumUpdateApply !== "function") return spawn();
    return this.apiAlbumUpdateApply(target.stem, "", { ownPath: target.albumPath, spawn });
  }

  // The last Align write per album, while the album still is what it left.
  alignSheetRememberUndo(stem, plan, albumPath = "") {
    const key = String(stem || "");
    if (!key || !plan?.inverseOps?.length || !plan.afterFingerprint) return null;
    const record = {
      stem: key,
      albumPath: albumPath || plan.album?.path || "",
      inverseOps: plan.inverseOps.map((op) => (op && typeof op === "object" ? { ...op } : op)),
      afterFingerprint: plan.afterFingerprint,
    };
    if (!(this.alignSheetUndoByStem instanceof Map)) this.alignSheetUndoByStem = new Map();
    this.alignSheetUndoByStem.set(key, record);
    // The Schema Card's Undo can take the same write back.
    try { this.albumSchemaRememberUndo?.(key, record.inverseOps, record.afterFingerprint); } catch (_) {}
    return record;
  }

  alignSheetUndoFor(stem) {
    const record = this.alignSheetUndoByStem?.get?.(String(stem || "")) || null;
    if (!record) return null;
    const album = this.albumReport?.albumsByPath?.get?.(albumReportPath(record.albumPath));
    const fingerprint = album?.schema_fingerprint || album?.schemaFingerprint || "";
    // An album edited since the write can't be undone from here.
    if (fingerprint && fingerprint !== record.afterFingerprint) return null;
    return record;
  }

  alignSheetForgetUndo(stem) {
    try { this.alignSheetUndoByStem?.delete?.(String(stem || "")); } catch (_) {}
  }

  alignSheetUndoWrite(record) {
    const envelope = albumUpdateEnvelopeText(record.afterFingerprint, record.inverseOps);
    return this.apiAlbumUpdateApply(record.stem, envelope, { ownPath: record.albumPath });
  }

  alignSheetDesktop() {
    return typeof this.beatsSheetDesktop === "function" ? this.beatsSheetDesktop() === true : true;
  }

  // Save, preview, then open the sheet, or say the two agree and open nothing.
  async openAlignSheet(options = {}) {
    if (this.alignSheetActive === false) return { ok: false, reason: "unloaded" };
    if (!this.alignSheetDesktop()) {
      this.alignSheetNotice(ALIGN_SHEET_MOBILE_NOTICE);
      return { ok: false, reason: "mobile" };
    }
    const target = alignSheetResolve(this, options);
    if (!target) {
      this.alignSheetNotice(ALIGN_SHEET_MISSING_NOTICE);
      return { ok: false, reason: "unbound" };
    }
    if (!alignSheetCapable(this.albumReport)) {
      this.alignSheetNotice(ALIGN_SHEET_UPGRADE_NOTICE);
      return { ok: false, reason: "capability" };
    }
    if (this.alignSheetOpening) return { ok: false, reason: "busy" };
    this.alignSheetOpening = true;
    try {
      if (typeof albumSchemaSaveOpenEditors === "function") {
        const saved = await albumSchemaSaveOpenEditors(this, [target.notePath, target.albumPath]);
        if (saved?.ok === false && saved.code === "save-failed") {
          this.alignSheetNotice(`Align needs the post saved first: ${saved.message}`);
          return { ok: false, reason: "save-failed" };
        }
      }
      const outcome = await this.alignSheetRun(target.notePath);
      if (!outcome?.ok) {
        this.alignSheetNotice(`Align could not run: ${outcome?.message || "bob prose align failed."}`);
        return { ok: false, reason: "spawn", code: outcome?.code || "failed" };
      }
      const plan = outcome.report;
      if (!plan.ok) {
        const error = plan.error || {};
        this.alignSheetNotice(`Align: ${error.message || "bob refused."}${error.hint ? ` ${error.hint}` : ""}`);
        return { ok: false, reason: "refused", code: error.code || plan.state };
      }
      if (!plan.items.length) {
        this.alignSheetNotice(ALIGN_SHEET_AGREE_NOTICE);
        return { ok: true, agreed: true, plan };
      }
      if (this.alignSheetActive === false) return { ok: false, reason: "unloaded" };
      try { this.alignSheetModal?.close?.(); } catch (_) {}
      const modal = new AlignSheetModal(this.app, { plugin: this, target, plan });
      this.alignSheetModal = modal;
      try {
        modal.open();
      } catch (error) {
        if (this.alignSheetModal === modal) this.alignSheetModal = null;
        const detail = String(error?.message || error || "unknown error");
        this.alignSheetNotice(`Could not open the Align sheet: ${detail}`);
        return { ok: false, reason: "open-failed", detail };
      }
      return { ok: true, modal, plan, kind: target.kind };
    } finally {
      this.alignSheetOpening = false;
    }
  }
}
