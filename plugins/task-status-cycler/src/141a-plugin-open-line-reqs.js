// Requirement birth minutes on o / O scaffolds and the `- [` assist
// (bob-cli-z1.6). A req scaffold flush gates each new req root with one
// flush minute (`planOpenLineReqStamp`). The `O → ⌃[ → o` creation session
// keeps the reqs written with a new task plain: it starts when an `O` task
// scaffold settles and ends on blur, a leaf or file switch, leaving the task
// block, any other cycler command or open-line gesture, or after
// `OPEN_LINE_REQ_SESSION_IDLE_MS` without activity.
class TaskStatusCyclerOpenLineReqsMixin {
  // `api.reqInstants` (namespace v1) from bob-ledger-tools, or null.
  getReqInstantsApi() {
    return reqInstantsApiOf(this.app);
  }

  // Milliseconds for the creation session's idle cap; overridable in tests.
  getReqSessionNow() {
    return Date.now();
  }

  // Begin a creation session for the task at `ownerIndex` of `contents`,
  // written through `cm` in `path`. Replaces any earlier session.
  startReqCreationSession(cm, path, contents, ownerIndex) {
    this.endReqCreationSession("restart");
    const ownerText = openLineReqSessionOwnerText(contents, ownerIndex);
    if (!cm || ownerText === null) return false;
    const session = {
      cm,
      path: path || null,
      ownerText,
      range: openLineReqSessionRange(contents, ownerText, ownerIndex),
      lastActivity: this.getReqSessionNow(),
    };
    session.onBlur = () => this.endReqCreationSession("blur");
    session.onCursor = () => this.checkReqCreationSessionCursor(session);
    if (typeof cm.on === "function") {
      cm.on("blur", session.onBlur);
      cm.on("cursorActivity", session.onCursor);
    }
    this.reqCreationSession = session;
    return true;
  }

  endReqCreationSession(_reason) {
    const session = this.reqCreationSession;
    if (!session) return false;
    this.reqCreationSession = null;
    const cm = session.cm;
    if (cm && typeof cm.off === "function") {
      cm.off("blur", session.onBlur);
      cm.off("cursorActivity", session.onCursor);
    }
    return true;
  }

  // The live session for `cm` / `path`, or null; an idle one ends here.
  liveReqCreationSession(cm, path) {
    const session = this.reqCreationSession;
    if (!session) return null;
    if (session.cm !== cm || (session.path && path && session.path !== path)) return null;
    if (this.getReqSessionNow() - session.lastActivity > OPEN_LINE_REQ_SESSION_IDLE_MS) {
      this.endReqCreationSession("idle");
      return null;
    }
    return session;
  }

  // Whether a req written at `lineIndex` of `contents` belongs to the live
  // creation session: same editor and note, within the idle cap, and owned
  // by the session's task. A req on another task ends the session.
  reqCreationSessionCovers(cm, path, contents, lineIndex) {
    const session = this.liveReqCreationSession(cm, path);
    if (!session) return false;
    const ownerIndex = openLineOwnerTaskIndex(contents, lineIndex);
    if (openLineReqSessionOwnerText(contents, ownerIndex) !== session.ownerText) {
      this.endReqCreationSession("owner");
      return false;
    }
    return true;
  }

  // Record creation activity and re-read the task block from `contents`.
  touchReqCreationSession(cm, contents) {
    const session = this.reqCreationSession;
    if (!session || session.cm !== cm) return false;
    session.lastActivity = this.getReqSessionNow();
    const hint = session.range ? session.range.ownerLine : 0;
    session.range = openLineReqSessionRange(contents, session.ownerText, hint);
    if (!session.range) this.endReqCreationSession("owner");
    return true;
  }

  // Leaving the task block ends the session. Typing in a pending scaffold
  // and the cycler's own open-line writes never do.
  checkReqCreationSessionCursor(session) {
    if (this.reqCreationSession !== session || this.reqCreationSessionBusy) return;
    const pending = this.openLineScaffold;
    if (pending && pending.cm === session.cm) return;
    const cm = session.cm;
    const cursor = cm && typeof cm.getCursor === "function" ? cm.getCursor() : null;
    const line = cursor && typeof cursor.line === "number" ? cursor.line : null;
    const range = session.range;
    if (!range || line === null || line < range.ownerLine || line > range.lastLine) {
      this.endReqCreationSession("cursor");
    }
  }

  // After `o` / `O` armed a scaffold: a req scaffold on the session task is
  // a creation req; any other gesture ends the session.
  noteOpenLineScaffoldSession(cm, path) {
    const pending = this.openLineScaffold;
    const scaffold = pending && pending.cm === cm ? pending.scaffold : null;
    if (!scaffold || scaffold.kind !== "req") {
      this.endReqCreationSession("gesture");
      return false;
    }
    if (!this.reqCreationSession) return false;
    const contents = this.getCodeMirrorContents(cm);
    if (!this.reqCreationSessionCovers(cm, path, contents, scaffold.lineIndex)) return false;
    scaffold.creationReq = true;
    this.touchReqCreationSession(cm, contents);
    return true;
  }

  // The req stamps a flushing scaffold adds on top of `base` (its note
  // stamps, or null) for `contents` and the live `cursor`.
  planOpenLineScaffoldReqStamp(pending, contents, cursor, base) {
    const scaffold = pending.scaffold;
    if (!scaffold || (scaffold.kind !== "req" && scaffold.reqs !== true)) return base;
    const creation = scaffold.creationReq === true || scaffold.creationNote === true;
    if (creation) this.touchReqCreationSession(pending.cm, contents);
    const api = this.getReqInstantsApi();
    if (!api || creation) return base;
    const clock = typeof this.getWitnessClock === "function" ? this.getWitnessClock() : null;
    const reqs = planOpenLineReqStamp(base ? base.updated : contents, scaffold, clock && clock.minute, {
      gate: api.gate,
      cursor: base ? { line: base.cursorLine, ch: base.cursorCh } : cursor,
    });
    return openLineMergeStampPlans(base, reqs);
  }

  openLineScaffoldOwnsView(pending, view) {
    if (!pending || !view) return false;
    return Boolean(
      (pending.cm && (pending.cm.cm6 === view || pending.cm === view.cm)) ||
        (pending.editor && pending.editor.cm === view),
    );
  }

  // The `- [` assist expanded a req at `info.lineIndex` of `view`. Upgrade
  // the pending o / O scaffold to gate it, or arm a req scaffold so a typed
  // req stamps on insert-leave like an `o` req. A pending `O` task keeps the
  // req plain (its creation session). Never prunes what the user typed.
  handleReqTypingExpanded(view, info) {
    if (!view || !info || !Number.isInteger(info.lineIndex)) return false;
    if (!this.getReqInstantsApi()) return false;
    const doc = view.state && view.state.doc;
    if (!doc || typeof doc.toString !== "function") return false;
    const pending = this.openLineScaffold;
    if (this.openLineScaffoldOwnsView(pending, view)) {
      return this.upgradeOpenLineScaffoldForReq(pending, doc.toString(), info);
    }
    // A scaffold left in another pane finishes before this one arms.
    if (pending) this.flushOpenLineScaffold("assist");
    const contents = view.state.doc.toString();
    const cm = view.cm;
    if (
      !cm ||
      typeof cm.on !== "function" ||
      typeof cm.getLine !== "function" ||
      typeof cm.replaceRange !== "function"
    ) {
      return false;
    }
    const markdown = this.app && this.app.workspace &&
      typeof this.app.workspace.getActiveViewOfType === "function"
      ? this.app.workspace.getActiveViewOfType(MarkdownView)
      : null;
    const editor = markdown && markdown.editor && markdown.editor.cm === view
      ? markdown.editor
      : null;
    const path = editor && markdown.file ? markdown.file.path || null : null;
    const lineText = taskReqDocument(contents).texts[info.lineIndex] || "";
    this.armOpenLineScaffold(cm, {
      kind: "insert",
      scaffold: { kind: "req", lineIndex: info.lineIndex, emptyText: lineText, prune: false },
    }, path, editor, null);
    const armed = this.openLineScaffold;
    if (!armed || armed.cm !== cm) return false;
    if (this.reqCreationSessionCovers(cm, path, contents, info.lineIndex)) {
      armed.scaffold.creationReq = true;
      this.touchReqCreationSession(cm, contents);
    }
    return true;
  }

  upgradeOpenLineScaffoldForReq(pending, contents, info) {
    const scaffold = pending.scaffold;
    if (!scaffold || scaffold.kind === "task") return false;
    if (scaffold.kind !== "req") scaffold.reqs = true;
    if (info.rehomed === true || !scaffold.surroundings) {
      // The expansion moved the line (or the scaffold kept no surroundings):
      // the session's written lines are this req alone from here on.
      const surroundings = openLineCaptureNoteStampSurroundings(contents, info.lineIndex);
      if (surroundings) scaffold.surroundings = surroundings;
      if (info.rehomed === true) {
        scaffold.lineIndex = info.lineIndex;
        scaffold.drawerLineIndex = null;
        scaffold.drawerEmptyText = null;
      }
    }
    if (
      scaffold.creationReq !== true &&
      scaffold.creationNote !== true &&
      this.reqCreationSessionCovers(pending.cm, pending.path, contents, info.lineIndex)
    ) {
      scaffold.creationReq = true;
    }
    return true;
  }
}
