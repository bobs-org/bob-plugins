class TaskStatusCyclerOpenLineMixin {
  getCodeMirrorContents(cm) {
    if (!cm) return "";
    if (typeof cm.getValue === "function") {
      return String(cm.getValue() || "");
    }
    const lines = [];
    const last =
      typeof cm.lastLine === "function"
        ? cm.lastLine()
        : typeof cm.lineCount === "function"
          ? cm.lineCount() - 1
          : -1;
    if (last < 0 && typeof cm.getLine === "function") {
      let index = 0;
      while (typeof cm.getLine(index) === "string") {
        lines.push(cm.getLine(index));
        index += 1;
      }
      return lines.join("\n");
    }
    for (let index = 0; index <= last; index += 1) {
      lines.push(typeof cm.getLine === "function" ? cm.getLine(index) || "" : "");
    }
    return lines.join("\n");
  }

  getCodeMirrorLineCount(cm) {
    if (!cm) return 0;
    if (typeof cm.lineCount === "function") return cm.lineCount();
    if (typeof cm.lastLine === "function") return cm.lastLine() + 1;
    const contents = this.getCodeMirrorContents(cm);
    return taskReqDocument(contents).texts.length;
  }

  replaceCodeMirrorTextMinimally(cm, nextText, origin) {
    if (!cm || typeof cm.replaceRange !== "function") return false;
    const current = this.getCodeMirrorContents(cm);
    const replacement = openLineHunkReplacement(current, String(nextText == null ? "" : nextText));
    if (!replacement) return false;
    if (origin === undefined) {
      cm.replaceRange(replacement.text, replacement.from, replacement.to);
    } else {
      cm.replaceRange(replacement.text, replacement.from, replacement.to, origin);
    }
    return true;
  }

  applyOpenLinePlanToCodeMirror(cm, plan) {
    if (!plan || !cm || typeof cm.replaceRange !== "function") {
      return false;
    }
    if (plan.kind === "replace") {
      this.replaceCodeMirrorTextMinimally(cm, plan.updated);
      if (typeof cm.setCursor === "function") {
        cm.setCursor(plan.cursorLine, plan.cursorCh);
      }
      return true;
    }
    if (plan.kind !== "insert") return false;
    const ending = taskBlockDocumentLineEnding(this.getCodeMirrorContents(cm));
    const inserted = plan.lines.join(ending);
    const lineCount = this.getCodeMirrorLineCount(cm);
    if (plan.insertBeforeLine >= lineCount) {
      const last = Math.max(lineCount - 1, 0);
      const lastText = typeof cm.getLine === "function" ? cm.getLine(last) || "" : "";
      const finalEnding = plan.trailingNewline ? ending : "";
      cm.replaceRange(`${ending}${inserted}${finalEnding}`, { line: last, ch: lastText.length });
    } else {
      cm.replaceRange(`${inserted}${ending}`, { line: plan.insertBeforeLine, ch: 0 });
    }
    if (typeof cm.setCursor === "function") {
      cm.setCursor(plan.cursorLine, plan.cursorCh);
    }
    return true;
  }

  recordOpenLineJump(plan, path) {
    if (!plan || !plan.recordJump || !path) return;
    const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
    const api = plugins && plugins["bob-navigation-hotkeys"] && plugins["bob-navigation-hotkeys"].api;
    if (!api || typeof api.recordJump !== "function") return;
    try {
      api.recordJump(
        { path, line: plan.originLine, ch: plan.originCh || 0 },
        { path, line: plan.cursorLine, ch: plan.cursorCh },
      );
    } catch (_error) {
      // Jump history is best-effort; the insert still lands.
    }
  }

  armOpenLineScaffold(cm, plan, path, editor, origin) {
    this.disarmOpenLineScaffold();
    if (!plan || !plan.scaffold) return;
    if (plan.kind !== "insert" && plan.kind !== "replace") return;
    const scaffold = Object.assign({}, plan.scaffold);
    if ((scaffold.kind === "note" || scaffold.kind === "req") && cm) {
      const surroundings = openLineCaptureNoteStampSurroundings(
        this.getCodeMirrorContents(cm),
        scaffold.lineIndex,
      );
      if (surroundings) scaffold.surroundings = surroundings;
    }
    this.openLineScaffold = {
      cm,
      editor: editor || cm,
      path: path || null,
      scaffold,
      origin: origin && typeof origin.line === "number"
        ? { line: origin.line, ch: origin.ch || 0 }
        : null,
    };
    const onMode = (args) => {
      const mode = args && args.mode;
      if (mode && mode !== "insert" && mode !== "replace") {
        this.flushOpenLineScaffold("insert-leave");
      }
    };
    const onBlur = () => this.flushOpenLineScaffold("blur");
    this.openLineScaffold.onMode = onMode;
    this.openLineScaffold.onBlur = onBlur;
    if (cm && typeof cm.on === "function") {
      cm.on("vim-mode-change", onMode);
      cm.on("blur", onBlur);
    }
  }

  disarmOpenLineScaffold() {
    const pending = this.openLineScaffold;
    if (!pending) return;
    const cm = pending.cm;
    if (cm && typeof cm.off === "function") {
      if (pending.onMode) cm.off("vim-mode-change", pending.onMode);
      if (pending.onBlur) cm.off("blur", pending.onBlur);
    }
    this.openLineScaffold = null;
  }

  openLineScaffoldLivePath(pending) {
    if (!pending) return null;
    const editor = pending.editor || pending.cm;
    return this.taskSettleLiveEditorPath(editor) || this.taskSettleLiveEditorPath(pending.cm);
  }

  openLineScaffoldTaskIdentity(cm, scaffold) {
    if (!scaffold || scaffold.kind !== "task") return null;
    if (!cm || typeof cm.getLine !== "function") return null;
    const lineIndex = scaffold.lineIndex;
    if (!Number.isInteger(lineIndex) || lineIndex < 0) return null;
    const lineCount = this.getCodeMirrorLineCount(cm);
    if (lineIndex >= lineCount) return null;
    const lineText = cm.getLine(lineIndex);
    if (typeof lineText !== "string") return null;
    if (typeof openLineScaffoldIsEmpty === "function" &&
        openLineScaffoldIsEmpty(lineText, scaffold.emptyText)) {
      return null;
    }
    if (typeof isProperObsidianTaskLine === "function" && !isProperObsidianTaskLine(lineText)) {
      return null;
    }
    return this.snapshotTaskSettleIdentity(lineText, lineIndex);
  }

  // The CodeMirror 6 view behind a pending scaffold, or null when neither
  // the Vim adapter nor the editor exposes one holding `contents`.
  openLineScaffoldView(pending, contents) {
    const candidates = [
      pending.cm && pending.cm.cm6,
      pending.editor && pending.editor.cm,
    ];
    return candidates.find((view) => {
      const doc = view && view.state && view.state.doc;
      return Boolean(
        doc &&
          typeof doc.line === "function" &&
          typeof view.dispatch === "function" &&
          doc.toString() === contents,
      );
    }) || null;
  }

  // Dispatch the stamps as one isolated transaction. The Vim adapter's
  // `replaceRange` drops its origin and tags the edit `input.type.compose`,
  // which CodeMirror merges into the typing it follows, so one Undo would
  // take the typed note away with the stamp.
  dispatchOpenLineNoteStamp(view, stamped, userEvent = "bob.noteStamp") {
    const doc = view.state.doc;
    let anchor = doc.line(stamped.cursorLine + 1).from + stamped.cursorCh;
    const changes = stamped.changes.map((change) => {
      if (change.line < stamped.cursorLine) {
        anchor += change.insert.length - (change.to - change.from);
      }
      const start = doc.line(change.line + 1).from;
      return {
        from: start + change.from,
        to: start + change.to,
        insert: change.insert,
      };
    });
    const { isolateHistory } = cyclerReqTypingLoadCodeMirror();
    view.dispatch({
      changes,
      selection: { anchor },
      annotations: isolateHistory ? [isolateHistory.of("full")] : [],
      userEvent,
    });
  }

  flushOpenLineScaffold(_reason) {
    const pending = this.openLineScaffold;
    if (!pending) return false;
    // Disarm first so duplicate insert-leave/blur/leaf callbacks are inert.
    this.disarmOpenLineScaffold();
    const storedPath = pending.path || null;
    const livePath = this.openLineScaffoldLivePath(pending);
    if (storedPath && livePath && livePath !== storedPath) {
      return false;
    }
    const cm = pending.cm;
    if (!cm || typeof cm.getLine !== "function" || typeof cm.replaceRange !== "function") {
      return false;
    }
    const contents = this.getCodeMirrorContents(cm);
    const pruned = pruneOpenLineScaffold(contents, pending.scaffold);
    if (pruned !== null) {
      const liveCursor = typeof cm.getCursor === "function"
        ? cm.getCursor()
        : { line: 0, ch: 0 };
      this.replaceCodeMirrorTextMinimally(cm, pruned);
      const next = openLinePrunedCursor(contents, pruned, liveCursor, pending.origin);
      const ch = this.getCodeMirrorLineClampedCh(cm, next.line, next.ch);
      this.setCodeMirrorCursor(cm, next.line, ch);
      if (pending.scaffold.creationReq === true) this.touchReqCreationSession(cm, pruned);
      return true;
    }
    const kind = pending.scaffold ? pending.scaffold.kind : null;
    if (kind === "note" || kind === "req" || (pending.scaffold && pending.scaffold.reqs)) {
      const liveCursor = typeof cm.getCursor === "function"
        ? cm.getCursor()
        : { line: 0, ch: 0 };
      let stamped = null;
      if (kind === "note") {
        const stamp = typeof this.getTaskLogStamp === "function"
          ? this.getTaskLogStamp()
          : "";
        // The owner's birth minute gates the lead; without the ledger-tools
        // resolver every note is stamped, as before companions existed.
        const instantsApi = typeof this.getTaskInstantsApi === "function"
          ? this.getTaskInstantsApi()
          : null;
        stamped = planOpenLineNoteStamp(contents, pending.scaffold, stamp, {
          cursor: liveCursor,
          resolveInstants: instantsApi ? instantsApi.resolve : null,
        });
      }
      // New req roots take the flush minute through `api.reqInstants`;
      // without it (or in a creation session) they stay plain.
      const notes = stamped;
      stamped = this.planOpenLineScaffoldReqStamp(pending, contents, liveCursor, stamped);
      if (!stamped) return false;
      const userEvent = stamped === notes ? "bob.noteStamp" : "bob.reqStamp";
      const view = this.openLineScaffoldView(pending, contents);
      if (view) {
        this.dispatchOpenLineNoteStamp(view, stamped, userEvent);
        return true;
      }
      this.replaceCodeMirrorTextMinimally(cm, stamped.updated, userEvent);
      const ch = this.getCodeMirrorLineClampedCh(cm, stamped.cursorLine, stamped.cursorCh);
      this.setCodeMirrorCursor(cm, stamped.cursorLine, ch);
      return true;
    }
    const editor = pending.editor && typeof pending.editor.getValue === "function"
      ? pending.editor
      : (typeof cm.getValue === "function" ? cm : null);
    const settlePath = storedPath || livePath;
    const identity = this.openLineScaffoldTaskIdentity(cm, pending.scaffold);
    if (identity) this.beginOpenLineTaskCreationSession(pending, cm, settlePath);
    if (!editor || !settlePath || !this.resolveTaskSettleApi()) return false;
    if (!identity) return false;
    let result;
    try {
      result = this.applyTaskSettleToEditor(editor, settlePath, {
        identity,
        joinHistory: true,
        today: typeof this.getCreatedDateString === "function"
          ? this.getCreatedDateString()
          : undefined,
      });
    } catch (_error) {
      return false;
    }
    // The settle may move the task; the session follows its text.
    this.touchReqCreationSession(cm, this.getCodeMirrorContents(cm));
    return !!(result && result.applied === true);
  }

  // An `O` task that leaves insert with a title opens its creation session:
  // the reqs `o` writes on it next stay plain (`141a-plugin-open-line-reqs`).
  beginOpenLineTaskCreationSession(pending, cm, path) {
    if (!pending || !pending.scaffold || pending.scaffold.kind !== "task") return false;
    return this.startReqCreationSession(
      cm,
      path || null,
      this.getCodeMirrorContents(cm),
      pending.scaffold.lineIndex,
    );
  }

  registerOpenLineScaffoldPrune() {
    if (!this.app || !this.app.workspace || typeof this.app.workspace.on !== "function") {
      return false;
    }
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.flushOpenLineScaffold("leaf");
        this.endReqCreationSession("leaf");
      }),
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.flushOpenLineScaffold("file-open");
        this.endReqCreationSession("file-open");
      }),
    );
    return true;
  }

  applyVimOpenLine(cm, direction) {
    if (
      !cm ||
      typeof cm.getCursor !== "function" ||
      typeof cm.getLine !== "function" ||
      typeof cm.replaceRange !== "function" ||
      typeof cm.setCursor !== "function"
    ) {
      return;
    }
    const cursor = cm.getCursor();
    if (!cursor || typeof cursor.line !== "number") {
      return;
    }
    const contents = this.getCodeMirrorContents(cm);
    const today =
      typeof this.getCreatedDateString === "function"
        ? this.getCreatedDateString()
        : formatLocalDate();
    // `O` writes the task's birth, so it witnesses its own minute; without
    // the ledger-tools resolver (which reads companions) it stays date-only.
    const minute = typeof this.getWitnessedCreatedMinute === "function" &&
      this.getTaskInstantsApi()
      ? this.getWitnessedCreatedMinute(today)
      : null;
    const plan = planOpenLine(contents, cursor.line, direction, today, minute);
    if (!plan || plan.kind === "refuse") {
      if (plan && plan.notice) new Notice(plan.notice);
      return;
    }
    // The gesture's own insert and cursor move never end a creation session;
    // `noteOpenLineScaffoldSession` decides once the scaffold is armed.
    this.reqCreationSessionBusy = true;
    try {
      if (!this.applyOpenLinePlanToCodeMirror(cm, plan)) return;
      if (plan.notice) new Notice(plan.notice);
      const view = this.app && this.app.workspace
        ? this.app.workspace.getActiveViewOfType(MarkdownView)
        : null;
      const path = (view && view.file && view.file.path) || null;
      this.recordOpenLineJump(plan, path);
      this.armOpenLineScaffold(cm, plan, path, view && view.editor, {
        line: cursor.line,
        ch: cursor.ch || 0,
      });
      this.noteOpenLineScaffoldSession(cm, path);
    } finally {
      this.reqCreationSessionBusy = false;
    }
    this.enterVimInsertMode(cm);
  }

  finishOpenLineNoteScaffold() {
    const pending = this.openLineScaffold;
    if (!pending || !pending.scaffold || pending.scaffold.kind !== "note") {
      return false;
    }
    return this.flushOpenLineScaffold("note-key");
  }

  applyOpenNoteKey(cm, editor, planned) {
    if (
      !cm ||
      typeof cm.getCursor !== "function" ||
      typeof cm.getLine !== "function" ||
      typeof cm.replaceRange !== "function" ||
      typeof cm.setCursor !== "function"
    ) {
      return false;
    }
    if (!planned) this.finishOpenLineNoteScaffold();
    const fromTask = Boolean(
      this.openLineScaffold &&
        this.openLineScaffold.scaffold &&
        this.openLineScaffold.scaffold.kind === "task",
    );
    const cursor = cm.getCursor();
    if (!cursor || typeof cursor.line !== "number") return false;
    const plan = planned || planOpenNoteKey(this.getCodeMirrorContents(cm), cursor.line);
    if (!plan || (plan.kind !== "insert" && plan.kind !== "replace")) {
      if (plan && plan.notice) new Notice(plan.notice);
      return false;
    }
    if (!this.applyOpenLinePlanToCodeMirror(cm, plan)) return false;
    if (plan.notice) new Notice(plan.notice);
    const view = this.app && this.app.workspace
      ? this.app.workspace.getActiveViewOfType(MarkdownView)
      : null;
    const path = (view && view.file && view.file.path)
      || (editor && editor.file && editor.file.path)
      || null;
    this.armOpenLineScaffold(cm, plan, path, editor || (view && view.editor), {
      line: cursor.line,
      ch: cursor.ch || 0,
    });
    if (fromTask && this.openLineScaffold && this.openLineScaffold.scaffold.kind === "note") {
      this.openLineScaffold.scaffold.creationNote = true;
    }
    // A nearest-edge scroll can leave the new note under the status bar.
    this.scheduleCenterEditorLineInView(cm, plan.cursorLine, plan.cursorCh);
    const mode = typeof this.getCurrentVimMode === "function"
      ? this.getCurrentVimMode(cm)
      : "normal";
    if (mode !== "insert" && mode !== "replace") this.enterVimInsertMode(cm);
    return true;
  }

  handleOpenTaskNoteCommand(checking, editor, view) {
    if (!(view instanceof MarkdownView)) return false;
    const editorCm = editor && editor.cm && editor.cm.cm;
    const viewCm = view.editMode && view.editMode.editor && view.editMode.editor.cm
      ? view.editMode.editor.cm.cm
      : null;
    const cm = editorCm || viewCm || editor;
    if (
      !cm ||
      typeof cm.getCursor !== "function" ||
      typeof cm.getLine !== "function" ||
      typeof cm.replaceRange !== "function" ||
      typeof cm.setCursor !== "function"
    ) {
      return false;
    }
    if (!checking) this.finishOpenLineNoteScaffold();
    const cursor = cm.getCursor();
    if (!cursor || !Number.isInteger(cursor.line)) return false;
    const plan = planOpenNoteKey(this.getCodeMirrorContents(cm), cursor.line);
    if (!plan || (plan.kind !== "insert" && plan.kind !== "replace")) {
      if (!checking && plan && plan.notice) new Notice(plan.notice);
      return false;
    }
    if (checking) return true;
    return this.applyOpenNoteKey(cm, view.editor || editor, plan);
  }
}
