// Ctrl+Enter applies bob's completed-link retirement to today's ledger inside
// the gesture (plan:202612/ctrl_enter_ledger_links.md). It runs once, in the
// reference queue, after successor picks and before any jump or walk step.
// `todayLinksPath` on a gesture's options and context is both the opt-in and
// the day it started on. Nothing here throws or shows a notice: whatever a
// refused write leaves behind is reconcile's to repair.

// Replace only the changed lines, in one undo step.
function applyTodayLinkEdit(editor, before, after, lineFor, joinHistory) {
  const shared = Math.min(before.length, after.length);
  let start = 0;
  while (start < shared && before[start] === after[start]) start += 1;
  let tail = 0;
  while (tail < shared - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  // Widen to whole lines so an emoji or a CRLF pair is never split.
  start = start > 0 ? before.lastIndexOf("\n", start - 1) + 1 : 0;
  const newline = before.indexOf("\n", before.length - tail);
  tail = newline < 0 ? 0 : before.length - newline;
  const insert = after.slice(start, after.length - tail);

  const lines = todayLinkLines(after);
  const cursor = editor.getCursor();
  const line = Math.min(lineFor(cursor.line), lines.length - 1);
  const position = { line, ch: Math.min(cursor.ch, lines[line].length) };
  const cm = editor.cm;
  if (cm && typeof cm.dispatch === "function" && cm.state?.doc?.length === before.length && !before.includes("\r")) {
    const offset = lines.slice(0, line).reduce((sum, text) => sum + text.length + 1, position.ch);
    cm.dispatch({
      changes: { from: start, to: before.length - tail, insert },
      selection: { anchor: offset },
      // CodeMirror joins a compose event to the preceding undo step.
      userEvent: joinHistory ? "input.type.compose" : "bob.todayLinks",
    });
    return;
  }
  const from = snoozeEditorPosition(before, start);
  const to = snoozeEditorPosition(before, before.length - tail);
  if (typeof editor.transaction === "function") {
    editor.transaction({ changes: [{ from, to, text: insert }], selection: { from: position } });
    return;
  }
  editor.replaceRange(insert, from, to);
  editor.setCursor(position);
}

class TaskStatusCyclerTodayLinksMixin {
  todayLinksGesturePath() {
    try {
      return todayDailyPath(this.app) || "";
    } catch (_error) {
      return "";
    }
  }

  // Carry the opt-in into a finalize or reopen context. `wrotePath` is the note
  // the gesture just edited; in today's own note that edit is the preceding one.
  addTodayLinksContext(context, options, wrotePath) {
    if (!options || !options.todayLinksPath) return;
    context.todayLinksPath = options.todayLinksPath;
    if (wrotePath === context.todayLinksPath && context.activePath === wrotePath) {
      this.noteTodayLinksOwnEdit(context, context.editor);
    }
  }

  noteTodayLinksOwnEdit(context, editor) {
    context.todayLinksOwnEdit = { editor, text: editor.getValue() };
  }

  todayLinksResolver() {
    const resolver = cyclerTookMetadataResolver(this.app);
    return (linkPath, originPath) => resolver.resolve(originPath, linkPath);
  }

  // Live editors showing `path`: the gesture's own, then the active pane, then
  // the rest. Read from the workspace every time, since a pane can close or
  // load another note. A reading view shows the saved file, and its hidden
  // editor may be out of date, so it does not count.
  todayLinksEditors(path, context) {
    const workspace = this.app && this.app.workspace;
    const views = [];
    if (workspace && typeof workspace.getActiveViewOfType === "function") {
      views.push(workspace.getActiveViewOfType(MarkdownView));
    }
    if (workspace && typeof workspace.getLeavesOfType === "function") {
      for (const leaf of workspace.getLeavesOfType("markdown")) views.push(leaf && leaf.view);
    }
    const editors = new Set(views
      .filter((view) => view && view.file && view.file.path === path &&
        view.editor && typeof view.editor.getValue === "function" &&
        !(typeof view.getMode === "function" && view.getMode() === "preview"))
      .map((view) => view.editor));
    return editors.has(context.editor)
      ? [...new Set([context.editor, ...editors])]
      : [...editors];
  }

  // Current text of a note, or null when it is missing or its panes disagree.
  async readTodayLinksNote(path, context) {
    const texts = this.todayLinksEditors(path, context).map((editor) => editor.getValue());
    if (texts.length > 0) return texts.every((text) => text === texts[0]) ? texts[0] : null;
    const file = this.app.vault.getAbstractFileByPath(path);
    const text = file ? await this.app.vault.read(file) : null;
    return typeof text === "string" ? text : null;
  }

  async todayLinksTaskSymbol(identity, path, dayText, context) {
    const text = identity.path === path ? dayText : await this.readTodayLinksNote(identity.path, context);
    return typeof text === "string" ? todayLinkTaskSymbol(text, identity.blockId) : null;
  }

  // A status written to disk reaches the note's open pane a moment later. Give
  // it that moment instead of trusting the pane's old text.
  async settleTodayLinksPanes(identities, context, reached) {
    const { vault } = this.app;
    for (const { path, blockId } of identities) {
      const shows = (text) => reached(todayLinkTaskSymbol(String(text || ""), blockId));
      const stale = () => this.todayLinksEditors(path, context).some((editor) => !shows(editor.getValue()));
      for (let wait = 0; wait < 10 && stale(); wait += 1) {
        if (!shows(await vault.read(vault.getAbstractFileByPath(path)))) break;
        await new Promise((resolve) => { setTimeout(resolve, 20); });
      }
    }
  }

  async doneTodayLinkIdentities(identities, path, dayText, context) {
    const done = [];
    for (const identity of identities) {
      if (await this.todayLinksTaskSymbol(identity, path, dayText, context) === "x") done.push(identity);
    }
    return done;
  }

  async retireTodayTaskLinksNow(closedIdentities, context = {}) {
    const closed = normalizeTaskReferenceIdentities(closedIdentities);
    // Closing a task again, by any gesture, outdates what its last close did.
    for (const identity of closed) this.takeTodayLinksReceipt(identity);
    const path = context.todayLinksPath;
    if (!path || closed.length === 0) return;
    try {
      const wanted = this.closedTaskRetirementIdentities(closed, context, path);
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (await this.retireTodayTaskLinksOnce(wanted, path, context) !== "conflict") return;
      }
      console.error("Left today's Task Links to reconcile: the note kept changing", path);
    } catch (error) {
      console.error("Could not retire today's Task Links", error);
    }
  }

  async retireTodayTaskLinksOnce(wanted, path, context) {
    if (this.todayLinksGesturePath() !== path) return "stopped";
    if (!this.app.vault.getAbstractFileByPath(path)) return "stopped";
    await this.settleTodayLinksPanes(wanted, context, (symbol) => symbol === "x");
    const before = await this.readTodayLinksNote(path, context);
    if (before === null) return "stopped";
    const done = await this.doneTodayLinkIdentities(wanted, path, before, context);
    const plan = planTodayTaskLinkRetirement(before, path, done, this.todayLinksResolver());
    if (!plan.changed) return "unchanged";
    const after = await this.agreeTodayLinkEntries(plan, path);
    const still = await this.doneTodayLinkIdentities(done, path, before, context);
    if (still.length !== done.length) return "conflict";
    const outcome = await this.writeTodayLinksNote(path, before, after, context, plan.lineFor);
    if (outcome === "written") this.rememberTodayLinksReceipt(path, plan.retired, before, after);
    return outcome;
  }

  // Let the open entries this pass changed match the links they still hold.
  async agreeTodayLinkEntries(plan, path) {
    try {
      const themes = getSuccessorTaskThemesApi(this.app);
      if (
        plan.touchedEntryLines.length === 0 ||
        !themes || typeof themes.agreeLedgerEntries !== "function" ||
        typeof themes.available !== "function" || themes.available()?.available !== true
      ) return plan.text;
      const outcome = await themes.agreeLedgerEntries({
        content: plan.text, path, entryLines: plan.touchedEntryLines,
      });
      const unknown = Array.isArray(outcome.unrepaired) &&
        outcome.unrepaired.some((item) => item && item.code === "unknown_link");
      // Agreement only renames rows; the cursor and receipt rely on that.
      return !unknown && typeof outcome.content === "string" &&
        todayLinkLines(outcome.content).length === todayLinkLines(plan.text).length
        ? outcome.content
        : plan.text;
    } catch (_error) {
      return plan.text;
    }
  }

  // Write once, only over the exact planned input. "conflict" left the note
  // untouched and is worth one retry; "stopped" is not.
  async writeTodayLinksNote(path, before, after, context, lineFor) {
    if (this.todayLinksGesturePath() !== path) return "stopped";
    const editors = this.todayLinksEditors(path, context);
    if (editors.length > 0) {
      if (editors.some((editor) => editor.getValue() !== before)) return "conflict";
      const editor = editors[0];
      const own = context.todayLinksOwnEdit;
      const selection = context.todayLinksSelection;
      const selected = selection && selection.editor === editor
        ? this.findActiveSelectedTaskBlockLinkLine(editor, selection.candidate).targetLine
        : null;
      applyTodayLinkEdit(editor, before, after, lineFor, Boolean(own && own.editor === editor && own.text === before));
      if (editor.getValue() !== after) return "stopped";
      if (selected !== null) {
        selection.candidate = { ...selection.candidate, activeLine: lineFor(selected) };
      }
      return "written";
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file) return "stopped";
    let written = false;
    await this.app.vault.process(file, (text) => {
      if (
        text !== before || this.todayLinksEditors(path, context).length > 0 ||
        this.todayLinksGesturePath() !== path
      ) return text;
      written = true;
      return after;
    });
    return written ? "written" : "conflict";
  }

  // In-memory section bytes around the last close of one task, so reopening it
  // the same day can put the plan back. Took keeps its own receipts.
  rememberTodayLinksReceipt(path, retired, before, after) {
    if (retired.length !== 1) return;
    const section = (text) => {
      const range = todayLinkSectionRange(text);
      return text.slice(range.start, range.end);
    };
    this.todayLinksReceipts = this.todayLinksReceipts || new Map();
    this.todayLinksReceipts.set(retired[0], {
      day: formatLocalDate(), path, before: section(before), after: section(after),
    });
  }

  takeTodayLinksReceipt(identity) {
    const receipts = this.todayLinksReceipts;
    if (!receipts) return null;
    const day = formatLocalDate();
    for (const [key, receipt] of receipts) {
      if (receipt.day !== day) receipts.delete(key);
    }
    const key = retirementIdentityKey(identity.path, identity.blockId);
    const receipt = receipts.get(key) || null;
    receipts.delete(key);
    return receipt;
  }

  async restoreTodayTaskLinksNow(reopenedIdentities, context = {}) {
    const path = context.todayLinksPath;
    for (const identity of normalizeTaskReferenceIdentities(reopenedIdentities)) {
      const receipt = this.takeTodayLinksReceipt(identity);
      if (!receipt || receipt.path !== path) continue;
      try {
        const reopened = (symbol) => DEPENDENCY_OPEN_TASK_SYMBOLS.has(symbol);
        await this.settleTodayLinksPanes([identity], context, reopened);
        const before = await this.readTodayLinksNote(path, context);
        const range = before === null ? null : todayLinkSectionRange(before);
        if (!range || before.slice(range.start, range.end) !== receipt.after) continue;
        const symbol = await this.todayLinksTaskSymbol(identity, path, before, context);
        if (!reopened(symbol)) continue;
        const after = before.slice(0, range.start) + receipt.before + before.slice(range.end);
        const resolve = this.todayLinksResolver();
        const wanted = retirementIdentityKey(identity.path, identity.blockId);
        const linksTask = (line) => getBlockLinkTokenCandidates(line)
          .some((link) => todayLinkIdentityKey(link, path, resolve) === wanted);
        await this.writeTodayLinksNote(path, before, after, context,
          (line) => todayLinkRestoredLine(before, after, line, linksTask));
      } catch (error) {
        console.error("Could not restore today's Task Links", error);
      }
    }
  }
}
