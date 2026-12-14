// Beats sheet entry points: palette command, plugin method, caret snapshot.
class BobLedgerToolsBeatsSheetMixin {
  setupBeatsSheet() {
    this.beatsSheetModal = null;
    this.beatsSheetActive = true;
    try {
      this.addCommand({
        id: "open-beats",
        name: "Open beats",
        callback: () => { void this.openBeatsSheet(); },
      });
    } catch (_) {}
  }

  teardownBeatsSheet() {
    this.beatsSheetActive = false;
    try { this.beatsSheetModal?.close?.(); } catch (_) {}
    this.beatsSheetModal = null;
  }

  beatsSheetDesktop() {
    try {
      if (typeof this.recordSheetDesktop === "function") return this.recordSheetDesktop() === true;
      if (typeof albumHeaderIsDesktopPlatform === "function") return albumHeaderIsDesktopPlatform() === true;
    } catch (_) {}
    return false;
  }

  beatsSheetNotice(message) {
    try { new Notice(message); } catch (_) {}
  }

  openBeatsSheet(options = {}) {
    if (this.beatsSheetActive === false) return { ok: false, reason: "unloaded" };
    if (this.beatsSheetDesktop() !== true) {
      this.beatsSheetNotice(BEATS_SHEET_MOBILE_NOTICE);
      return { ok: false, reason: "mobile" };
    }
    const target = beatsSheetResolve(this, options);
    if (!target?.plan) {
      this.beatsSheetNotice(BEATS_SHEET_MISSING_NOTICE);
      return { ok: false, reason: "unbound" };
    }
    const snapshot = beatsSheetSnapshot(this, target.notePath);
    try { this.beatsSheetModal?.close?.(); } catch (_) {}
    const modal = new BeatsSheetModal(this.app, {
      plugin: this,
      target,
      plan: target.plan,
      snapshot,
    });
    this.beatsSheetModal = modal;
    try { modal.open(); } catch (_) {}
    return { ok: true, modal, plan: target.plan, kind: target.kind };
  }
}
