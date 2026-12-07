// Gap Notes card API (api.gapNotes v1): feature detection plus the card
// open path. Bob decides offers and validates pins; this namespace only
// renders the card and applies the twin edit through the guarded writer.

function gapNotesSupportDecode(stdout, stderr, exitCode) {
  let body = null;
  try {
    body = JSON.parse(String(stdout == null ? "" : stdout));
  } catch (_error) {
    body = null;
  }
  if (body && typeof body === "object" && !Array.isArray(body) && body.schema_version === 1 && Array.isArray(body.gaps)) {
    return { ok: true, report: body };
  }
  if (Number.isInteger(exitCode) && exitCode === 0) {
    return { ok: true, report: body };
  }
  return {
    ok: false,
    code: "bad-shape",
    message: "bob gaps list returned an unexpected report.",
    detail: gapNoteFirstLine(stderr),
  };
}

// Bare `{date, pin}` opens fetch `bob gaps list` so the card can show
// the full kicker, mini-ribbon, and exact-pin prefill. Callers that
// already supplied context skip the fetch. Failures keep the bare pin.
async function gapNotesResolvePinRequest(plugin, request) {
  if (!request || request.kind === "offer") return request;
  if (request.start || request.end || request.initialText) return request;
  try {
    const fetched = await plugin.gapNotesSpawnFetch(
      ["gaps", "list", "-D", request.date, "-f", "json"],
      gapNoteListDecodeReport,
      "bob gaps list",
    );
    if (!fetched || !fetched.ok || !fetched.report) return request;
    const match = gapNoteMatchReportPin(fetched.report, request.pin);
    if (!match) return request;
    return gapNoteOpenRequest({
      date: request.date,
      pin: request.pin,
      gap: match.gap || undefined,
      initialText: match.text || undefined,
    }) || request;
  } catch (_error) {
    return request;
  }
}

class BobLedgerToolsGapNoteCardMixin {
  gapNotesApi() {
    return Object.freeze({
      version: GAP_NOTES_API_VERSION,
      supported: () => this.gapNotesSupported(),
      open: (args, options) => this.gapNotesOpen(args, options),
      offerForLine: (line) => this.gapNoteOfferForLine(line),
      claimGapRow: (editor, view) => this.gapNoteClaimRow(editor, view),
    });
  }

  gapNotesSupportCacheStore() {
    if (!this.gapNotesSupport || typeof this.gapNotesSupport !== "object") {
      this.gapNotesSupport = { checked: false, supported: false };
    }
    return this.gapNotesSupport;
  }

  async gapNotesSpawnFetch(args, decode, commandLabel) {
    const resolved = typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" };
    return bobSpawnJson(args, decode, {
      resolved,
      commandLabel,
      getVaultPath: () => {
        try {
          return typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null;
        } catch (_error) {
          return null;
        }
      },
      timeout: BOB_SPAWN_TIMEOUT_MS,
      maxBuffer: BOB_SPAWN_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  async gapNotesSupported() {
    try {
      const cached = this.gapNotesSupportCacheStore();
      if (cached.checked) return cached.supported;
      if (typeof this.logHistoryIsDesktop === "function" && !this.logHistoryIsDesktop()) {
        cached.checked = true;
        cached.supported = false;
        return false;
      }
      const result = await this.gapNotesSpawnFetch(["gaps", "list", "-f", "json"], gapNotesSupportDecode, "bob gaps list");
      if (result && result.ok) {
        cached.checked = true;
        cached.supported = true;
        return true;
      }
      if (result && gapNoteIsUnsupportedResult(result)) {
        cached.checked = true;
        cached.supported = false;
        return false;
      }
      return false;
    } catch (_error) {
      return false;
    }
  }

  async gapNotesOpen(args, options = {}) {
    try {
      const request = gapNoteOpenRequest(args);
      if (!request) return { ok: false, reason: "invalid-request" };
      if (typeof this.logHistoryIsDesktop === "function" && !this.logHistoryIsDesktop()) {
        return { ok: false, reason: "unavailable" };
      }
      const supported = await this.gapNotesSupported();
      if (!supported) {
        try {
          new Notice("Gap Notes need a newer bob — update bob-cli and try again.");
        } catch (_error) {}
        return { ok: false, reason: "unsupported" };
      }
      const resolved = await gapNotesResolvePinRequest(this, request);
      const offer = resolved.kind === "offer" ? resolved.offer : null;
      const outerDone = options && typeof options.onDone === "function" ? options.onDone : null;
      const modal = new GapNoteModal(this.app, this, resolved, {
        onDone: (result) => {
          // A skipped offer is a dismissal: later prompts for the same key
          // stay silent until the gap grows by a full threshold.
          try {
            if (offer && result && result.skipped === true) this.gapNoteOfferRemember(offer);
          } catch (_error) {}
          if (outerDone) {
            try {
              outerDone(result);
            } catch (_error) {}
          }
        },
      });
      try {
        modal.open();
      } catch (error) {
        return { ok: false, reason: "open-failed", message: String(error && error.message || error) };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: "open-failed", message: String(error && error.message || error) };
    }
  }

  // Ctrl+Enter/Alt+G entry point for a `## Gaps` row of a canonical daily
  // note. Resolves true when the key is claimed: the card opened, or a
  // Notice explained why the row cannot hold a note. Resolves false when
  // the cursor is not on a gap row, so the caller falls through.
  async gapNoteClaimRow(editor, view) {
    try {
      const precheck = gapNoteRowClaimPrecheck(editor, view);
      if (!precheck) return false;
      if (typeof this.logHistoryIsDesktop === "function" && !this.logHistoryIsDesktop()) {
        return false;
      }
      const supported = await this.gapNotesSupported();
      if (!supported) return false;
      const fetched = await this.gapNotesSpawnFetch(
        ["gaps", "list", "-D", precheck.date, "-f", "json"],
        gapNoteListDecodeReport,
        "bob gaps list",
      );
      if (!fetched || !fetched.ok || !fetched.report) return false;
      const match = gapNoteClaimMatchReport(fetched.report, precheck.line);
      if (!match) return false;
      if (match.kind === "stale") {
        try {
          new Notice(`Gap row is stale (${match.reason || "stale"}) — nothing written.`);
        } catch (_error) {}
        return true;
      }
      if (match.kind === "covered") {
        try {
          new Notice(gapNoteRefusalMessage("gap_note_pin_covered"));
        } catch (_error) {}
        return true;
      }
      if (match.kind === "outside") {
        try {
          new Notice(gapNoteRefusalMessage("gap_note_outside_span"));
        } catch (_error) {}
        return true;
      }
      const opened = await this.gapNotesOpen(
        { date: precheck.date, pin: match.pin, gap: match.gap || undefined, initialText: match.text || undefined },
        undefined,
      );
      return Boolean(opened && opened.ok === true);
    } catch (_error) {
      return false;
    }
  }

  gapNotesNavWriter() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const nav = plugins && plugins["bob-navigation-hotkeys"];
      if (nav && typeof nav.writeLinkPickerNoteChange === "function") {
        return { plugin: nav, write: nav.writeLinkPickerNoteChange };
      }
      return null;
    } catch (_error) {
      return null;
    }
  }

  gapNoteOpenEditorForPath(path) {
    try {
      const leaf = typeof findOpenMarkdownLeafByPath === "function" ? findOpenMarkdownLeafByPath(this.app, path) : null;
      const view = leaf && typeof getMarkdownLeafViewByPath === "function" ? getMarkdownLeafViewByPath(leaf, path) : null;
      const editor = view && view.editor;
      return editor && typeof editor.getValue === "function" ? editor : null;
    } catch (_error) {
      return null;
    }
  }

  async gapNoteReadCurrent(path, file) {
    const editor = this.gapNoteOpenEditorForPath(path);
    if (editor) return String(editor.getValue() || "");
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.read !== "function" || !file) {
      throw new Error("The daily note could not be read.");
    }
    return String(await vault.read(file));
  }

  async gapNoteApplyEdit(path, file, before, after) {
    const navWriter = this.gapNotesNavWriter();
    if (navWriter) {
      return await navWriter.write.call(navWriter.plugin, path, file, before, after);
    }
    const editor = this.gapNoteOpenEditorForPath(path);
    if (editor) {
      if (String(editor.getValue() || "") !== before) {
        throw new Error(`Gap Note preimage changed: ${path}`);
      }
      if (typeof editor.setValue !== "function") throw new Error("The open editor cannot be written.");
      editor.setValue(after);
      if (String(editor.getValue() || "") !== after) {
        throw new Error(`Gap Note editor transaction failed: ${path}`);
      }
      return after;
    }
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.process !== "function" || !file) {
      throw new Error("Vault content updates are unavailable.");
    }
    let applied = false;
    const written = await vault.process(file, (content) => {
      if (String(content || "") !== before) {
        throw new Error(`Gap Note preimage changed: ${path}`);
      }
      applied = true;
      return after;
    });
    if (!applied) throw new Error(`Gap Note file transaction failed: ${path}`);
    return typeof written === "string" ? written : after;
  }

  async gapNoteCardCopyFill(fill) {
    try {
      const chips = gapNoteCopyChipsApi(this.app);
      if (chips) {
        const outcome = await chips.copy(fill);
        if (outcome !== false) return true;
      }
    } catch (_error) {}
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(fill);
        return true;
      }
    } catch (_error) {}
    return false;
  }

  async gapNoteCardSave(request, text) {
    try {
      const dateText = gapNoteCardDate(request);
      const pin = gapNoteCardPin(request);
      if (!dateText || !pin) {
        return { ok: false, error: { code: "invalid-request", message: gapNoteRefusalMessage("invalid-request", "That gap could not be identified — nothing written.") } };
      }
      const trimmed = String(text == null ? "" : text).trim();
      if ([...trimmed].length > GAP_NOTE_MAX_CHARS) {
        return { ok: false, error: { code: "gap_note_too_long", message: gapNoteRefusalMessage("gap_note_too_long") } };
      }
      const path = gapNoteDailyPathForDate(this.app, dateText);
      if (!path) {
        return { ok: false, error: { code: "no_daily_note", message: gapNoteRefusalMessage("no_daily_note") } };
      }
      const vault = this.app && this.app.vault;
      const file = vault && typeof vault.getAbstractFileByPath === "function" ? vault.getAbstractFileByPath(path) : null;
      if (!file) {
        return { ok: false, error: { code: "no_daily_note", message: gapNoteRefusalMessage("no_daily_note") } };
      }
      try {
        const leaf = typeof findOpenMarkdownLeafByPath === "function" ? findOpenMarkdownLeafByPath(this.app, path) : null;
        const view = leaf && typeof getMarkdownLeafViewByPath === "function" ? getMarkdownLeafViewByPath(leaf, path) : null;
        if (view && typeof view.save === "function") await view.save();
      } catch (error) {
        return { ok: false, error: { code: "save-failed", message: "The daily note could not be saved — nothing written." } };
      }
      let before;
      try {
        before = await this.gapNoteReadCurrent(path, file);
      } catch (error) {
        return { ok: false, error: { code: "unavailable", message: String(error && error.message || "The daily note could not be read — nothing written.") } };
      }
      const pinMinutes = gapNotesParsePin(pin);
      const dryRun = await this.gapNotesSpawnFetch(
        gapNoteSpawnArgs(dateText, pin, trimmed, true),
        gapNoteDecodeNoteReport,
        "bob gaps note",
      );
      if (!dryRun || !dryRun.ok) {
        const failure = dryRun && typeof dryRun === "object" ? dryRun : {};
        return {
          ok: false,
          error: { code: failure.code || "refused", message: gapNoteRefusalMessage(failure.code, failure.message) },
        };
      }
      const applied = gapNotesModel.upsert(before, pinMinutes, trimmed);
      if (!applied || applied.ok !== true) {
        return { ok: false, error: { code: (applied && applied.refusal) || "refused", message: gapNoteRefusalMessage(applied && applied.refusal, "The note could not be placed — nothing written.") } };
      }
      const after = applied.postimage;
      if (after !== before) {
        try {
          await this.gapNoteApplyEdit(path, file, before, after);
        } catch (error) {
          const message = String(error && error.message || "");
          const code = /preimage changed/i.test(message) ? "stale_note" : "write-failed";
          return { ok: false, error: { code, message: gapNoteRefusalMessage(code, "The daily note changed — review the current note, then retry.") } };
        }
      }
      try {
        if (typeof this.apiLogsNoteUsed === "function") this.apiLogsNoteUsed(GAP_NOTE_RECALL_KIND, trimmed);
      } catch (_error) {}
      const receipt = dryRun.report && dryRun.report.note && typeof dryRun.report.note === "object"
        ? dryRun.report.note
        : { at: pin, text: trimmed, line: 0, start: "", end: "", minutes: 0, open: false };
      return { ok: true, receipt };
    } catch (error) {
      return { ok: false, error: { code: "failed", message: String(error && error.message || "The note could not be saved — nothing written.") } };
    }
  }
}
