// Guarded YAML parent offer after a props Source excursion
// (yaml-reparent-offer phase of plan:202612/ref_reparent_obsidian_gestures.md).
// On Done, a task-owned library ref whose parent changed gets an explicit
// offer: Enter runs `bob ref reparent`; Esc, q, and Ctrl+[ restore only the
// original parent span. Enter never auto-commits from the return itself.
const RefYamlReparentOfferModalBase = typeof Modal === "function" ? Modal : class {};

function refYamlOfferFrontmatter(plugin, notePath) {
  try {
    if (typeof refReparentPickerFrontmatter === "function") return refReparentPickerFrontmatter(plugin, notePath);
  } catch (_) {}
  return {};
}

function refYamlOfferEditorTexts(plugin, path) {
  try {
    if (typeof propertyEditorYamlEditorTexts === "function") return propertyEditorYamlEditorTexts(plugin && plugin.app, path);
  } catch (_) {}
  return [];
}

function refYamlOfferLeafShows(leaf, path) {
  try {
    const seen = leaf && leaf.view && leaf.view.file && leaf.view.file.path;
    const want = typeof refReparentNotePath === "function" ? refReparentNotePath(path) : String(path || "");
    const have = typeof refReparentNotePath === "function" ? refReparentNotePath(seen) : String(seen || "");
    return Boolean(want && have && want === have);
  } catch (_) {
    return false;
  }
}

class RefYamlReparentOfferModal extends RefYamlReparentOfferModalBase {
  constructor(app, plugin, session) {
    super(app);
    this.plugin = plugin;
    this.session = session;
    this.offerOpen = false;
    this.settled = false;
  }

  open() {
    if (this.offerOpen) return this;
    this.offerOpen = true;
    try {
      return super.open();
    } catch (error) {
      this.offerOpen = false;
      throw error;
    }
  }

  close() {
    if (!this.offerOpen) return super.close();
    this.offerOpen = false;
    if (!this.settled) {
      // A commit already in flight owns the outcome: closing the modal
      // cannot trigger a put-back over an applied or uncertain move.
      if (!this.session || this.session.committing !== true) this.queuePutBack();
    } else this.abandon("stale-excursion");
    return super.close();
  }

  registerScopeKeys() {
    try {
      if (!this.scope || typeof this.scope.register !== "function") return;
      this.scope.register([], "Escape", () => {
        this.queuePutBack();
        return false;
      });
      this.scope.register([], "q", (event) => {
        try {
          const target = event && event.target;
          const tag = target && target.tagName ? String(target.tagName).toUpperCase() : "";
          if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return false;
          if (target && target.isContentEditable === true) return false;
          if (target && typeof target.closest === "function" && target.closest("input,select,textarea,[contenteditable]")) return false;
        } catch (_) {}
        this.queuePutBack();
        return false;
      });
      this.scope.register(["Ctrl"], "[", () => {
        this.queuePutBack();
        return false;
      });
      this.scope.register([], "Enter", () => {
        if (this.session && this.session.decision && this.session.decision.executable === true) {
          void this.commitMove();
          return false;
        }
        return false;
      });
    } catch (_) {}
  }

  onOpen() {
    const session = this.session;
    const host = this.contentEl;
    this.registerScopeKeys();
    if (!host) {
      this.queuePutBack();
      return;
    }
    if (typeof host.empty === "function") host.empty();
    const useObsidian = typeof host.createDiv === "function";
    if (this.modalEl && typeof this.modalEl.setAttribute === "function") {
      this.modalEl.setAttribute("role", "dialog");
      this.modalEl.setAttribute("aria-modal", "true");
      this.modalEl.setAttribute("aria-label", session.decision.prompt || "Move the reading task?");
    }
    if (useObsidian) {
      const title = host.createDiv({ cls: "bob-ref-yaml-offer-title" });
      if (session.decision.executable === true) {
        title.appendText("Move the reading task to ");
        title.createEl("strong", { text: session.decision.route });
        title.appendText("?");
      } else {
        title.setText(session.decision.reason || "That parent cannot move the reading task.");
      }
      const hint = host.createDiv({ cls: "bob-ref-yaml-offer-hint" });
      hint.setText(session.decision.executable === true
        ? (session.decision.hint || refYamlOfferHint())
        : "Esc put back");
      const actions = host.createDiv({ cls: "bob-ref-yaml-offer-actions" });
      let moveButton = null;
      if (session.decision.executable === true) {
        moveButton = actions.createEl("button", { cls: "mod-cta", text: "Move", attr: { type: "button" } });
        moveButton.addEventListener("click", () => { void this.commitMove(); });
      }
      const putBack = actions.createEl("button", { text: "Put back", attr: { type: "button" } });
      putBack.addEventListener("click", () => this.queuePutBack());
      const keyHost = this.modalEl || host;
      if (keyHost && typeof keyHost.addEventListener === "function") {
        keyHost.addEventListener("keydown", (event) => this.handleKeydown(event));
      }
      // Enter is the explicit consent gesture advertised by the offer. Put
      // focus on its Move action so keyboard input reaches this layer even
      // when the Props Source button that opened it was removed.
      try { if (moveButton && typeof moveButton.focus === "function") moveButton.focus(); } catch (_) {}
    }
    this.paintReason();
  }

  onClose() {
    const session = this.session;
    if (session && this.plugin && this.plugin.refYamlOfferActive === this) {
      try { this.plugin.refYamlOfferActive = null; } catch (_) {}
    }
    if (session && session.returnFocus && typeof session.returnFocus.focus === "function") {
      try {
        if (session.returnFocus.isConnected === false) return;
        if (typeof document !== "undefined" && document && typeof document.contains === "function") {
          try {
            if (!document.contains(session.returnFocus)) return;
          } catch (_) {}
        }
        session.returnFocus.focus();
      } catch (_) {}
    }
  }

  paintReason() {
    const session = this.session;
    if (!session || !this.contentEl) return;
    const host = this.contentEl;
    let status = null;
    try {
      status = typeof host.querySelector === "function"
        ? host.querySelector(".bob-ref-yaml-offer-status")
        : null;
    } catch (_) { status = null; }
    if (!status && typeof host.createDiv === "function") {
      status = host.createDiv({ cls: "bob-ref-yaml-offer-status", attr: { role: "status", "aria-live": "polite" } });
    }
    if (status) {
      const text = session.announced || "";
      if (typeof status.setText === "function") status.setText(text);
      else status.textContent = text;
    }
  }

  announce(message) {
    const session = this.session;
    if (session) session.announced = String(message || "");
    try { if (typeof Notice !== "undefined") new Notice(message); } catch (_) {}
    this.paintReason();
  }

  handleKeydown(event) {
    if (!event || !this.offerOpen) return;
    const hasCtrl = event.ctrlKey === true;
    const hasMeta = event.metaKey === true;
    const hasAlt = event.altKey === true;
    const inText = (() => {
      try {
        const target = event.target;
        if (!target) return false;
        if (target.isContentEditable === true) return true;
        if (typeof target.closest === "function" && target.closest("input,select,textarea,[contenteditable]")) return true;
        const tag = target.tagName ? String(target.tagName).toUpperCase() : "";
        return tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA";
      } catch (_) {
        return false;
      }
    })();
    if (event.key === "Escape" || event.key === "Esc") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.queuePutBack();
      return;
    }
    if (hasCtrl && !hasMeta && !hasAlt && (event.code === "BracketLeft" || event.key === "[")) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.queuePutBack();
      return;
    }
    if (!hasCtrl && !hasMeta && !hasAlt && (event.key === "q" || event.key === "Q") && !inText) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      this.queuePutBack();
      return;
    }
    if (event.key === "Enter" && this.session && this.session.decision.executable === true) {
      if (typeof event.preventDefault === "function") event.preventDefault();
      if (typeof event.stopPropagation === "function") event.stopPropagation();
      void this.commitMove();
    }
  }

  abandon(reason) {
    const session = this.session;
    if (!session || session.result) return;
    const result = { handled: true, ok: false, action: "stale", reason: reason || "stale-excursion" };
    session.result = result;
    const done = session.onDone;
    if (typeof done === "function") {
      try { done(result); } catch (_) {}
    }
  }

  finish(result) {
    if (this.settled) return;
    this.settled = true;
    const session = this.session;
    if (session) session.result = result;
    try { this.close(); } catch (_) {}
    const done = session && session.onDone;
    if (typeof done === "function" && session && session.result === result) {
      try { done(result); } catch (_) {}
    }
  }

  queuePutBack() {
    if (this.settled) return;
    const session = this.session;
    if (!session) return;
    // One offer session has mutually exclusive apply and put-back: never
    // restore while a commit is in flight.
    if (session.committing === true) return;
    if (session.putBackInFlight) return;
    session.putBackInFlight = true;
    void this.runPutBack();
  }

  async runPutBack() {
    const session = this.session;
    const plugin = this.plugin;
    try {
      // Dismissal revalidates before writing: a stale excursion, replaced
      // record, navigation, or unload disposes without writing.
      try {
        const gated = await refYamlOfferRevalidateSession(plugin, session);
        if (!gated.ok) {
          if (gated.reason === "stale-excursion" || gated.reason === "stale") {
            this.finish({ handled: true, ok: false, action: "stale", reason: "stale-excursion", message: gated.message });
            return;
          }
        }
      } catch (_) {}
      const restored = await plugin.refYamlPutBackParent(session);
      this.finish(restored);
    } catch (error) {
      this.finish({
        handled: true,
        ok: false,
        action: "conflict",
        reason: "save-failed",
        message: String((error && error.message) || error || "Couldn't put the original parent back."),
      });
    }
  }

  async commitMove() {
    const session = this.session;
    const plugin = this.plugin;
    if (!session || this.settled || session.committing) return false;
    if (session.decision.executable !== true) return false;
    // Claim the mutation first so a double Enter shares one apply; the
    // async revalidation below still disposes stale sessions without
    // writing.
    session.committing = true;
    // Verify the live leaf, excursion, generation, identity, and changed
    // preimage before Enter starts the mutation.
    try {
      const gated = await refYamlOfferRevalidateSession(plugin, session);
      if (!gated.ok) {
        try {
          session.committing = false;
        } catch (_) {}
        this.announce(gated.message || "That excursion is no longer current.");
        if (gated.reason === "stale-excursion" || gated.reason === "stale") {
          this.finish({ handled: true, ok: false, action: "stale", reason: "stale-excursion", message: gated.message });
        }
        return false;
      }
    } catch (_) {}
    try {
      const moved = await plugin.refYamlApplyParentMove(session);
      if (!moved) return false;
      if (moved.keepOpen === true) {
        this.announce(moved.message || "That parent was refused.");
        return false;
      }
      // A dismissal that landed while committing must not have restored:
      // queuePutBack already refused while committing, so finishing here
      // settles the single outcome without a second write.
      this.finish(moved);
      return true;
    } finally {
      session.committing = false;
    }
  }
}

function refYamlOfferSeqOf(plugin) {
  try {
    const value = plugin && plugin.refYamlOfferSeq;
    return Number.isInteger(value) ? value : 0;
  } catch (_) {
    return 0;
  }
}

async function refYamlOfferRevalidateSession(plugin, session) {
  try {
    if (!session || !session.notePath) return { ok: false, reason: "missing-note", message: "That reference is gone." };
    if (!session.decision || !session.decision.changed || !session.decision.original) {
      return { ok: false, reason: "missing-span", message: "The original parent is no longer available." };
    }
    if (session.seq !== refYamlOfferSeqOf(plugin)) {
      return { ok: false, reason: "stale-excursion", message: "That excursion is no longer current." };
    }
    // Current leaf must still show the note.
    try {
      if (typeof refYamlOfferLeafShows === "function" && session.leaf) {
        if (!refYamlOfferLeafShows(session.leaf, session.notePath)) {
          return { ok: false, reason: "stale-excursion", message: "That excursion is no longer current." };
        }
      }
    } catch (_) {}
    // Excursion record must still be current and not replaced. Skip when
    // the host has no excursion tracking (unit harness) or the record is
    // not a managed excursion (no album path and not in the map).
    try {
      const hasMap = plugin && plugin.albumYamlExcursions instanceof Map;
      const looksExcursion = session.record && (typeof session.record.albumPath === "string" || typeof session.record.albumPath === "object");
      if (hasMap && looksExcursion && session.leaf && session.record) {
        if (typeof plugin.albumYamlExcursionStillCurrent === "function") {
          if (!plugin.albumYamlExcursionStillCurrent(session.leaf, session.record)) {
            return { ok: false, reason: "stale-excursion", message: "That excursion is no longer current." };
          }
        } else if (typeof plugin.albumYamlExcursionForLeaf === "function") {
          if (plugin.albumYamlExcursionForLeaf(session.leaf) !== session.record) {
            return { ok: false, reason: "stale-excursion", message: "That excursion is no longer current." };
          }
        }
      }
    } catch (_) {}
    if (plugin && plugin.albumYamlExcursionDisposed === true) {
      return { ok: false, reason: "stale-excursion", message: "That excursion is no longer current." };
    }
    // Note identity: the vault file must still exist.
    try {
      const vault = plugin && plugin.app && plugin.app.vault;
      if (vault && typeof vault.getAbstractFileByPath === "function") {
        if (!vault.getAbstractFileByPath(session.notePath)) {
          return { ok: false, reason: "missing-note", message: "That reference is gone." };
        }
      }
    } catch (_) {}
    // Changed parent preimage must still match disk: a later parent edit
    // needs a fresh Done, never the old choice.
    try {
      if (typeof plugin.refYamlReadNoteSource === "function") {
        const live = await plugin.refYamlReadNoteSource(session.notePath);
        if (typeof live === "string") {
          const current = refYamlParentSpan(live);
          const changed = session.decision.changed && session.decision.changed.span;
          if (changed && (current.raw !== changed.raw || current.state !== changed.state)) {
            return { ok: false, reason: "stale", message: "The parent changed again — close and try again." };
          }
        }
      }
    } catch (_) {}
    return { ok: true };
  } catch (_) {
    return { ok: false, reason: "stale-excursion", message: "That excursion could not be rechecked." };
  }
}

class BobLedgerToolsRefYamlReparentOfferMixin {
  setupRefYamlReparentOffer() {
    try {
      if (!Number.isInteger(this.refYamlOfferSeq)) this.refYamlOfferSeq = 0;
      if (!this.refYamlOfferActive) this.refYamlOfferActive = null;
    } catch (_) {}
  }

  teardownRefYamlReparentOffer() {
    try {
      this.refYamlOfferSeq = refYamlOfferSeqOf(this) + 1;
    } catch (_) {}
    try {
      const active = this.refYamlOfferActive;
      this.refYamlOfferActive = null;
      if (active && active.offerOpen === true) {
        try { active.settled = true; } catch (_) {}
        try { active.close(); } catch (_) {}
      }
    } catch (_) {}
  }

  refYamlCaptureFromEditor(path, source, report) {
    try {
      return refYamlCaptureParentBaseline({
        path,
        source,
        report,
        frontmatter: refYamlOfferFrontmatter(this, path),
      });
    } catch (_) {
      return null;
    }
  }

  async refYamlReadNoteSource(path) {
    try {
      if (typeof propertyEditorEntryReadSource === "function") {
        return await propertyEditorEntryReadSource(this, path);
      }
    } catch (_) {}
    return null;
  }

  refYamlEditorsConflict(path, diskText) {
    const texts = refYamlOfferEditorTexts(this, path);
    return texts.some((text) => typeof text === "string" && text !== diskText);
  }

  async refYamlWriteNoteSource(path, nextText, expectedText) {
    const vault = this.app && this.app.vault;
    let live = null;
    try {
      live = await this.refYamlReadNoteSource(path);
    } catch (_) {
      live = null;
    }
    if (typeof live !== "string") {
      return { ok: false, reason: "save-failed", message: "Couldn't read the note to restore its parent." };
    }
    if (typeof expectedText === "string" && live !== expectedText) {
      return { ok: false, reason: "stale", message: "The note changed — put-back refused." };
    }
    if (this.refYamlEditorsConflict(path, live)) {
      return { ok: false, reason: "conflicting-editor", message: "The note is open with other unsaved edits — put-back refused." };
    }
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path)
      : null;
    if (!file || typeof vault.modify !== "function") {
      return { ok: false, reason: "save-failed", message: "Couldn't write the restored parent." };
    }
    // Guarded atomic parent-span edit: the caller already computed
    // `nextText` from a preimage-checked span. Reject ambiguous shapes
    // without losing recovery state; never blindly overwrite.
    try {
      const planned = refYamlParentSpan(nextText);
      if (planned.state === "duplicate" || planned.state === "unclosed" || planned.state === "malformed") {
        return { ok: false, reason: planned.state, message: "The restored parent is ambiguous — put-back refused." };
      }
    } catch (_) {}
    try {
      await vault.modify(file, nextText);
    } catch (error) {
      return { ok: false, reason: "save-failed", message: String((error && error.message) || error) };
    }
    // Verify the saved result still carries the intended parent span.
    try {
      const reread = await this.refYamlReadNoteSource(path);
      if (typeof reread === "string" && reread !== nextText) {
        // Disk disagrees with what was written (concurrent writer or
        // failed flush): keep recovery state and report the failure.
        if (this.refYamlEditorsConflict(path, reread)) {
          return { ok: false, reason: "conflicting-editor", message: "The note changed while restoring — put-back needs a fresh Done." };
        }
        const want = refYamlParentSpan(nextText);
        const got = refYamlParentSpan(reread);
        if (want.raw !== got.raw || want.state !== got.state) {
          return { ok: false, reason: "save-failed", message: "The restored parent did not stick — try again." };
        }
      }
    } catch (_) {}
    try {
      const leaves = this.app && this.app.workspace && typeof this.app.workspace.getLeavesOfType === "function"
        ? this.app.workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          if (!refYamlOfferLeafShows(leaf, path)) continue;
          const editor = leaf.view && leaf.view.editor;
          if (editor && typeof editor.getValue === "function" && editor.getValue() === live && typeof editor.setValue === "function") {
            editor.setValue(nextText);
          }
        } catch (_) {}
      }
    } catch (_) {}
    return { ok: true };
  }

  async refYamlPutBackParent(session) {
    const path = session && session.notePath;
    const original = session && session.decision && session.decision.original;
    const changed = session && session.decision && session.decision.changed && session.decision.changed.span;
    if (!path || !original || !changed) {
      return { handled: true, ok: false, action: "conflict", reason: "missing-span", message: "The original parent is no longer available." };
    }
    // Dismissal writes verify the live excursion before touching the vault.
    try {
      const gated = await refYamlOfferRevalidateSession(this, session);
      if (!gated.ok) {
        if (gated.reason === "stale-excursion" || gated.reason === "stale") {
          return { handled: true, ok: false, action: "stale", reason: "stale-excursion", message: gated.message };
        }
        return { handled: true, ok: false, action: "conflict", reason: gated.reason, message: gated.message };
      }
    } catch (_) {}
    let live = null;
    try { live = await this.refYamlReadNoteSource(path); } catch (_) { live = null; }
    if (typeof live !== "string") {
      return { handled: true, ok: false, action: "conflict", reason: "save-failed", message: "Couldn't read the note to restore its parent." };
    }
    // Revalidate after the read: navigation, a replacement excursion, or
    // unload disposes stale callbacks without writing.
    try {
      const gated = await refYamlOfferRevalidateSession(this, session);
      if (!gated.ok) {
        if (gated.reason === "stale-excursion" || gated.reason === "stale") {
          return { handled: true, ok: false, action: "stale", reason: "stale-excursion", message: gated.message };
        }
        return { handled: true, ok: false, action: "conflict", reason: gated.reason, message: gated.message };
      }
      const current = refYamlParentSpan(live);
      if (current.raw !== changed.raw || current.state !== changed.state) {
        return { handled: true, ok: false, action: "stale", reason: "stale-excursion", message: "The parent changed again — put-back refused." };
      }
    } catch (_) {}
    const planned = refYamlRestoreParentSpan(live, original, changed);
    if (!planned.ok) {
      const message = planned.reason === "stale"
        ? "The parent changed again — put-back refused."
        : planned.reason === "duplicate"
          ? "Duplicate parent keys cannot be put back blindly."
          : "Couldn't restore the original parent.";
      return { handled: true, ok: false, action: "conflict", reason: planned.reason, message };
    }
    if (planned.changed !== true) {
      return { handled: true, ok: true, action: "put-back", restored: false };
    }
    const written = await this.refYamlWriteNoteSource(path, planned.content, live);
    if (!written.ok) {
      return { handled: true, ok: false, action: "conflict", reason: written.reason, message: written.message };
    }
    return { handled: true, ok: true, action: "put-back", restored: true };
  }

  async refYamlApplyParentMove(session) {
    const path = session && session.notePath;
    const route = session && session.decision && session.decision.route;
    if (!path || !route) {
      return { handled: true, ok: false, keepOpen: true, message: "Changing where a reference lives needs the reference and a parent." };
    }
    // Enter verifies the live excursion, identity, and changed preimage
    // before starting the mutation; the reference-only Done save does not
    // protect task notes, so affected buffers are saved here too.
    try {
      const gated = await refYamlOfferRevalidateSession(this, session);
      if (!gated.ok) {
        return { handled: true, ok: false, action: "conflict", reason: gated.reason, message: gated.message };
      }
    } catch (_) {}
    try {
      if (typeof this.refYamlReadNoteSource === "function") {
        const exists = this.app && this.app.vault && typeof this.app.vault.getAbstractFileByPath === "function"
          ? this.app.vault.getAbstractFileByPath(path)
          : null;
        if (!exists) {
          return { handled: true, ok: false, action: "conflict", reason: "missing-note", message: "That reference is gone." };
        }
      }
    } catch (_) {}
    // Save the reference and both residence notes before the disk-based
    // CLI move. Production workspaces enumerate leaves via iterateAllLeaves;
    // the unit harness lacks it and Done already saved the reference, so
    // skip there. The picker path saves through the same helper.
    let savedViewSnapshots = [];
    let expectedRelated = null;
    try {
      const workspace = this && this.app && this.app.workspace;
      if (typeof refReparentPickerSaveViews === "function" && workspace && typeof workspace.iterateAllLeaves === "function") {
        expectedRelated = {
          reference: {
            path,
            task: {
              from: session.decision && session.decision.original && session.decision.original.route,
              to: route,
            },
          },
        };
        const affectedPaths = typeof refReparentPickerRelatedPaths === "function"
          ? refReparentPickerRelatedPaths(path, expectedRelated)
          : [path];
        const saved = await refReparentPickerSaveViews(this, affectedPaths);
        if (!saved || saved.ok !== true) {
          return { handled: true, ok: false, keepOpen: true, action: "conflict", reason: saved ? saved.code : "save-failed", message: (saved && saved.message) || "Open notes could not be saved; save them and try again." };
        }
        savedViewSnapshots = typeof refReparentPickerSnapshotOpenViews === "function"
          ? refReparentPickerSnapshotOpenViews(this, affectedPaths)
          : [];
        const regated = await refYamlOfferRevalidateSession(this, session);
        if (!regated.ok) {
          return { handled: true, ok: false, action: "conflict", reason: regated.reason, message: regated.message };
        }
      }
    } catch (_) {}
    let result = null;
    try {
      result = await this.apiRefReparent(path, route, { dryRun: false });
    } catch (error) {
      result = { ok: false, status: "failed", refresh: false, nothingWritten: true, message: String((error && error.message) || error) };
    }
    let described = null;
    try {
      described = typeof this.refReparentApi === "function" ? this.refReparentApi().describe(result) : null;
    } catch (_) { described = null; }
    if (result && result.refresh === true) {
      try {
        if (typeof refReparentPickerRefresh === "function") {
          await refReparentPickerRefresh(this, result, savedViewSnapshots, path, expectedRelated);
        }
      } catch (_) {}
      return {
        handled: true,
        ok: true,
        action: "moved",
        result,
        message: described ? described.toast : (result.message || "The move finished."),
      };
    }
    if (result && result.nothingWritten === true) {
      return {
        handled: true,
        ok: false,
        keepOpen: true,
        action: "refused",
        result,
        message: described ? described.toast : (result.message || "That parent was refused."),
      };
    }
    return {
      handled: true,
      ok: false,
      action: "conflict",
      result,
      message: described ? described.toast : (result && result.message) || "The move did not report back.",
    };
  }

  propertyEditorYamlOfferAfterDone(leaf, record, context = {}) {
    if (!record || !record.parentBaseline) return Promise.resolve({ handled: false });
    // Initialize lifecycle state in production: first use has no teardown
    // yet, so normalize the sequence before capturing the generation.
    try {
      if (!Number.isInteger(this.refYamlOfferSeq)) this.refYamlOfferSeq = 0;
      if (typeof this.setupRefYamlReparentOffer === "function") this.setupRefYamlReparentOffer();
    } catch (_) {}
    const decision = refYamlOfferDecide({
      baseline: record.parentBaseline,
      source: typeof context.source === "string" ? context.source : "",
      availability: typeof this.refReparentAvailability === "function" ? this.refReparentAvailability() : { available: false },
    });
    if (!decision || decision.kind === "none") return Promise.resolve({ handled: false });
    if (record.offerPromise) return record.offerPromise;
    const seq = refYamlOfferSeqOf(this);
    const run = this.refYamlPresentOffer(leaf, record, decision, context, seq).finally(() => {
      if (record.offerPromise === run) record.offerPromise = null;
    });
    record.offerPromise = run;
    return run;
  }

  refYamlPresentOffer(leaf, record, decision, context, seq) {
    const plugin = this;
    return new Promise((resolve) => {
      try {
        if (refYamlOfferSeqOf(this) !== seq) {
          resolve({ handled: true, ok: false, action: "stale", reason: "stale-excursion" });
          return;
        }
        const session = {
          notePath: record.notePath || (record.parentBaseline && record.parentBaseline.notePath) || "",
          decision,
          leaf,
          record,
          seq,
          source: context.source,
          returnFocus: context.returnFocus || null,
          announced: decision.executable === true ? "" : (decision.reason || ""),
          onDone: (result) => {
            if (refYamlOfferSeqOf(plugin) !== seq) {
              resolve({ handled: true, ok: false, action: "stale", reason: "stale-excursion" });
              return;
            }
            resolve(result && typeof result === "object" ? result : { handled: true, ok: false, action: "conflict" });
          },
        };
        const modal = new RefYamlReparentOfferModal(this.app, this, session);
        this.refYamlOfferActive = modal;
        modal.open();
        if (modal.offerOpen !== true) {
          resolve({ handled: true, ok: false, action: "conflict", reason: "open-failed", message: "Couldn't open the move offer." });
        }
      } catch (error) {
        resolve({
          handled: true,
          ok: false,
          action: "conflict",
          reason: "open-failed",
          message: String((error && error.message) || error),
        });
      }
    });
  }
}
