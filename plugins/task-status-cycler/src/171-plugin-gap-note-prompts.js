// Gap Note prompt after a Ctrl+Enter Pomodoro close: once the close has
// landed and the successor UI has settled, save the note, ask bob for the
// open tail the close left behind (`bob gaps offer -l LINE`), and open the
// note card when an undismissed offer comes back. Best effort throughout:
// a missing view, an older Bob Ledger Tools without the offer API, a stale
// disk read, or a relocated line all stay silent and never block the close.

function gapNoteCloseLedgerApi(app) {
  try {
    const plugins = app && app.plugins;
    const holder = plugins && plugins.plugins && plugins.plugins["bob-ledger-tools"]
      ? plugins.plugins["bob-ledger-tools"]
      : plugins && typeof plugins.getPlugin === "function"
        ? plugins.getPlugin("bob-ledger-tools")
        : null;
    const api = holder && holder.api ? holder.api : null;
    const gapNotes = api && api.gapNotes ? api.gapNotes : null;
    if (!gapNotes || Number(gapNotes.version) < 2) return null;
    if (typeof gapNotes.offerForLine !== "function") return null;
    if (typeof gapNotes.open !== "function") return null;
    return gapNotes;
  } catch (_error) {
    return null;
  }
}

class TaskStatusCyclerGapNotePromptsMixin {
  // Gap Note row claim (api.gapNotes v3): the `## Gaps` row Ctrl+Enter
  // path. The frozen `{ claimGapRow }` pair, or null when ledger-tools is
  // missing, older, or malformed. Never throws.
  gapNotesClaimApi() {
    try {
      const plugins = this.app && this.app.plugins;
      const holder = plugins && plugins.plugins && plugins.plugins["bob-ledger-tools"]
        ? plugins.plugins["bob-ledger-tools"]
        : plugins && typeof plugins.getPlugin === "function"
          ? plugins.getPlugin("bob-ledger-tools")
          : null;
      const api = holder && holder.api ? holder.api : null;
      const gapNotes = api && api.gapNotes ? api.gapNotes : null;
      if (!gapNotes || !(Number(gapNotes.version) >= 3)) return null;
      if (typeof gapNotes.claimGapRow !== "function") return null;
      return gapNotes;
    } catch (_error) {
      return null;
    }
  }

  // Sync gate for the gap-row claim: the cursor sits on a column-0
  // `- **…**` row of a canonical `YYYYMMDD` daily note. Ledger-tools
  // re-checks authoritatively inside `claimGapRow`; a decline falls back
  // to the ordinary toggle, so this gate stays loose on purpose.
  cyclerGapRowLikelyAtCursor(editor, view) {
    try {
      const path = view && view.file && typeof view.file.path === "string" ? view.file.path : null;
      if (typeof path !== "string" || !/(^|\/)(\d{4})(\d{2})(\d{2})\.md$/i.test(path)) return false;
      if (!editor || typeof editor.getCursor !== "function" || typeof editor.getValue !== "function") return false;
      const cursor = editor.getCursor();
      if (!cursor || !Number.isInteger(cursor.line) || cursor.line < 0) return false;
      // Prefer the single cursor line: Ctrl+Enter runs this on every
      // keypress, so never copy the whole buffer to find one row.
      if (typeof editor.getLine === "function") {
        try {
          const row = editor.getLine(cursor.line);
          if (typeof row === "string") return /^- \*\*.+\*\*/.test(row);
        } catch (_error) {}
      }
      if (typeof editor.getValue !== "function") return false;
      const lines = String(editor.getValue() || "").split("\n");
      const row = lines[cursor.line];
      return typeof row === "string" && /^- \*\*.+\*\*/.test(row);
    } catch (_error) {
      return false;
    }
  }
  async maybePromptGapNoteAfterPomodoroClose(context = {}) {
    try {
      const active = context && typeof context === "object" ? context : {};
      const editor = active.editor || null;
      const sourcePath = typeof active.sourcePath === "string" ? active.sourcePath : "";
      const closingEntry = active.closingEntry || null;
      if (!editor || !sourcePath || !closingEntry) return { prompted: false };
      let dailyPath = null;
      try {
        dailyPath = todayDailyPath(this.app);
      } catch (_error) {
        dailyPath = null;
      }
      if (!dailyPath || sourcePath !== dailyPath) {
        return { prompted: false, reason: "not-today" };
      }
      const gapNotes = gapNoteCloseLedgerApi(this.app);
      if (!gapNotes) return { prompted: false, reason: "unavailable" };
      let view = active.markdownView || null;
      if (!view) {
        try {
          const workspace = this.app && this.app.workspace;
          const candidate = workspace && typeof workspace.getActiveViewOfType === "function"
            ? workspace.getActiveViewOfType(MarkdownView)
            : null;
          if (candidate && candidate.file && candidate.file.path === sourcePath) {
            view = candidate;
          }
        } catch (_error) {
          view = null;
        }
      }
      if (view && typeof view.save === "function") {
        try {
          await view.save();
        } catch (_error) {}
      }
      let lines = [];
      try {
        lines = this.getEditorLineTexts(editor) || [];
      } catch (_error) {
        lines = [];
      }
      let relocated = null;
      try {
        relocated = this.relocateSuccessorClosingEntry(lines, {
          lineText: closingEntry.lineText,
          name: closingEntry.name,
        });
      } catch (_error) {
        relocated = null;
      }
      if (!Number.isInteger(relocated)) {
        return { prompted: false, reason: "line-unknown" };
      }
      let fetched = null;
      try {
        fetched = await gapNotes.offerForLine(relocated + 1);
      } catch (_error) {
        fetched = null;
      }
      if (!fetched || !fetched.offer) {
        return { prompted: false, reason: (fetched && fetched.reason) || "no-offer" };
      }
      let opened = null;
      try {
        opened = await gapNotes.open({ offer: fetched.offer });
      } catch (_error) {
        opened = null;
      }
      if (!opened || opened.ok !== true) {
        return { prompted: false, reason: (opened && opened.reason) || "open-failed" };
      }
      return { prompted: true };
    } catch (_error) {
      return { prompted: false, reason: "failed" };
    }
  }
}
