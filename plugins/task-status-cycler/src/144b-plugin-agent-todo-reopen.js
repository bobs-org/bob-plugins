// Ask before a gesture reopens a closed #agent task that still has TODOs. A
// closed task always counts zero, so the question is about the block as the
// reopen would leave it. One gesture asks once: all of its rows go into one
// review, a yes is a pass, and every write checks its own row against that
// pass on the exact text it is about to change. A reopen that bob plans asks
// with bob's own report instead.

const TODO_GUARD_REOPEN_STALE_NOTICE =
  "The note changed before the task could be reopened; it stays closed";
// Keys that may still be down when the card opens.
const TODO_GUARD_CYCLE_KEYS = Object.freeze(["Alt", "[", "]"]);
// None for Ctrl+Enter: its gesture guard keeps the release of Enter from the
// card, which would then wait for it and never take Enter as a no. The card
// ignores the repeats of a held key anyway.
const TODO_GUARD_TOGGLE_KEYS = Object.freeze([]);
// What a gesture without a tagged reopen gets: nothing was asked.
const TODO_GUARD_NO_PASS = Object.freeze({ guard: null, approval: null });

// One task that a gesture is about to reopen. `line` is zero-based in `text`.
function todoGuardReopenRow(path, text, { line, lineText }, nextSymbol) {
  return { path, text: String(text), line, lineText: String(lineText || ""), nextSymbol };
}

function todoGuardTargetRow(target, nextSymbol) {
  const { file, sourceText, line, taskStatus } = target;
  return todoGuardReopenRow(
    file && file.path, sourceText, { line, lineText: taskStatus && taskStatus.lineText }, nextSymbol,
  );
}

// Whether the row goes from closed to open with a tag on it. Everything else
// (a close, a change between open lanes, an untagged task) is never asked about.
function todoGuardReopens({ lineText, nextSymbol }) {
  if (!nextSymbol || ["x", "-"].includes(nextSymbol) || !/#agent/i.test(lineText)) return false;
  const status = getTaskStatusForLine(lineText);
  return Boolean(status) && ["x", "-"].includes(status.symbol) && isProperObsidianTaskLine(lineText);
}

// The row in a later version of its note: where it was, or the only line that
// still reads the same.
function todoGuardFindLine(lines, { line, lineText }) {
  if (lines[line] === lineText) return line;
  const at = lines.indexOf(lineText);
  return at === -1 || lines.indexOf(lineText, at + 1) !== -1 ? null : at;
}

class TaskStatusCyclerAgentTodoReopenMixin {
  // A repeating task takes its steps back from the next occurrence, so its
  // block after the reopen is not the one on the page. Null when there is
  // nothing to take back.
  todoGuardReversedBlock(lines, line) {
    const api = this.resolveTaskRecurApi();
    const plan = api && typeof api.planReopenReversal === "function"
      ? api.planReopenReversal({
        contents: lines.join("\n"), closedLine: line, clock: this.cyclerRecurringCommitClock(),
      })
      : null;
    if (!plan || plan.state !== "pristine") return null;
    const after = String(plan.postimage).split("\n");
    const [root] = todoGuardNewTaskLines(lines, after);
    const block = root === undefined ? null : getListItemBlockRange(after, root);
    return block && after.slice(root, block.endLine + 1);
  }

  // The guard's request for these reopens, or null when a row is gone from its
  // note. Rows are applied from the bottom up, so the lines above stay put.
  todoGuardReopenRequest(rows) {
    const request = { gesture: "reopen", before: {}, after: {}, targets: [] };
    for (const path of new Set(rows.map((row) => row.path))) {
      const own = rows.filter((row) => row.path === path);
      const lines = own[0].text.split(/\r?\n/);
      const at = own.map((row) => todoGuardFindLine(lines, row));
      if (at.includes(null)) return null;
      request.before[path] = lines.join("\n");
      const targets = [];
      for (const line of Array.from(new Set(at)).sort((left, right) => right - left)) {
        const status = getTaskStatusForLine(lines[line], line);
        const length = lines.length;
        const block = isRecurringTaskLine(status.lineText) ? this.todoGuardReversedBlock(lines, line) : null;
        if (block) {
          lines.splice(line, getListItemBlockRange(lines, line).endLine - line + 1, ...block);
        } else {
          lines[line] = `${status.lineText.slice(0, status.statusStart)} ${status.lineText.slice(status.statusEnd)}`;
        }
        for (const target of targets) target.after.line += lines.length - length;
        targets.push({ before: { path, line: line + 1 }, after: { path, line: line + 1 } });
      }
      request.after[path] = lines.join("\n");
      request.targets.push(...targets);
    }
    return request;
  }

  // Asks once about every tagged row. Resolves to the pass that the writes
  // need, or to null when nothing may be written.
  async askBeforeReopen(rows, { openingKeys = TODO_GUARD_TOGGLE_KEYS } = {}) {
    const tagged = rows.filter(todoGuardReopens);
    if (tagged.length === 0) return TODO_GUARD_NO_PASS;
    try {
      const request = this.todoGuardReopenRequest(tagged);
      if (!request) {
        new Notice(TODO_GUARD_REOPEN_STALE_NOTICE);
        return null;
      }
      const guard = this.agentTodoGuardApi();
      if (guard) {
        const { confirmed, approval } = await guard.confirm(request, { openingKeys });
        return confirmed ? { guard, approval } : null;
      }
      if (!this.todoGuardRequestMayAsk(request)) return TODO_GUARD_NO_PASS;
      this.showTodoGuardMissing();
    } catch (error) {
      console.error("Could not check the task for TODOs", error);
      new Notice("Could not check the task for TODOs; it stays closed");
    }
    return null;
  }

  todoGuardRequestMayAsk({ after, targets }) {
    return targets.some((target) => todoGuardMayAsk(after[target.after.path], target.after.line - 1));
  }

  // Whether a pass still covers one row of the text about to be written, with
  // a notice when it does not.
  reopenHolds(pass, row) {
    if (row && !todoGuardReopens(row)) return true;
    const request = row && this.todoGuardReopenRequest([row]);
    if (request && (pass.guard
      ? pass.guard.verify(pass.approval, request, { partial: true })
      : !this.todoGuardRequestMayAsk(request))) return true;
    new Notice(TODO_GUARD_REOPEN_STALE_NOTICE);
    return false;
  }

  // The line of an asked row in `text`, or null once the pass does not cover it.
  reopenLineNow(pass, row, text) {
    const line = todoGuardFindLine(text.split(/\r?\n/), row);
    return this.reopenHolds(pass, line === null ? null : { ...row, text, line }) ? line : null;
  }

  // --- Rows in the active editor ---------------------------------------------

  // Asks about the task in this editor, and about `targets`, the embedded tasks
  // that reopen with it. Resolves to the pass and the row as the editor has it
  // now, or to null when nothing may be written.
  async askBeforeLocalReopen(editor, path, taskStatus, nextSymbol, { targets = [], openingKeys } = {}) {
    const row = todoGuardReopenRow(path, this.getEditorSnapshotText(editor), taskStatus, nextSymbol);
    const pass = await this.askBeforeReopen(
      [row, ...targets.map((target) => todoGuardTargetRow(target, " "))], { openingKeys },
    );
    if (!pass || !todoGuardReopens(row)) return pass && { pass, taskStatus };
    const livePath = this.structureSettleEditorPath(editor, null);
    const text = livePath && livePath !== path ? "" : this.getEditorSnapshotText(editor);
    const line = this.reopenLineNow(pass, row, text);
    if (line === null) return null;
    // The settle of an earlier tap runs when the card takes the focus and can
    // move the task away from the cursor, which is where Tasks writes.
    const cursor = editor.getCursor();
    if (!cursor || cursor.line !== line) editor.setCursor({ line, ch: 0 });
    return { pass, taskStatus: getTaskStatusForLine(editor.getLine(line), line) };
  }

  // True when a cycled reopen has to ask first; it then writes after a yes. A
  // reopen with nothing to ask about stays synchronous.
  deferCycleReopen(editor, path, taskStatus, nextSymbol) {
    const row = todoGuardReopenRow(path, this.getEditorSnapshotText(editor), taskStatus, nextSymbol);
    if (!todoGuardReopens(row)) return false;
    const request = this.todoGuardReopenRequest([row]);
    const guard = this.agentTodoGuardApi();
    const review = request && guard ? guard.check(request) : null;
    if (guard ? review && !review.ask : request && !this.todoGuardRequestMayAsk(request)) return false;
    void this.askBeforeLocalReopen(editor, path, taskStatus, nextSymbol, { openingKeys: TODO_GUARD_CYCLE_KEYS })
      .then((live) => live && this.applyCycledLocalTask(editor, path, live.taskStatus, nextSymbol))
      .catch((error) => console.error("Could not reopen the task", error));
    return true;
  }

  // Ctrl+Enter on a closed task row reopens its embedded target with it.
  async askBeforeCheckboxReopen(editor, path, taskStatus, candidate) {
    const nextSymbol = getNextOpenDoneSymbol(taskStatus);
    if (nextSymbol !== " ") return { pass: TODO_GUARD_NO_PASS, taskStatus };
    const target = await this.resolveReopenableTarget(candidate, { editor, activePath: path, originPath: path });
    return this.askBeforeLocalReopen(editor, path, taskStatus, nextSymbol, { targets: target ? [target] : [] });
  }

  // A reopened Pomodoro takes its closed linked tasks with it. Targets in the
  // archive are left out: bob restores those and asks for itself.
  async askBeforePomodoroReopen(editor, path, pomodoroStatus, candidates, context) {
    const rows = [todoGuardReopenRow(path, this.getEditorSnapshotText(editor), pomodoroStatus, " ")];
    for (const candidate of candidates) {
      const target = await this.resolveReopenableTarget(candidate, context);
      if (target && !isDoneArchivePath(target.file.path)) rows.push(todoGuardTargetRow(target, " "));
    }
    return this.askBeforeReopen(rows);
  }

  async resolveReopenableTarget(candidate, context) {
    if (!candidate) return null;
    try {
      const target = await this.resolveTranscludedBlockTarget(
        candidate, context, { taskStatusPredicate: isTranscludedReopenableStatus },
      );
      return target && target.file ? target : null;
    } catch (_error) {
      return null; // The write resolves it again, and skips it the same way.
    }
  }

  // --- Counted cycles ----------------------------------------------------------

  // Every row that a counted cycle is about to write: a task line of this note,
  // or the `target` of an embed or a dependency link.
  async cycleRangeRows(
    activePath, lines, startLine, endLine, direction, context, editorLineFor, cursor, isLaneSkippedRangeLine,
  ) {
    const rows = [];
    for (let line = startLine; line <= endLine; line += 1) {
      if (typeof isLaneSkippedRangeLine === "function" && isLaneSkippedRangeLine(line)) continue;
      const lineText = String(lines[line] || "");
      if (cyclerBankLineKind(activePath, lineText) !== null) continue;
      const taskStatus = getTaskStatusForLine(lineText, line);
      if (taskStatus) {
        if (!isCyclableTaskStatus(taskStatus)) continue;
        if (
          taskStatus.symbol === BLOCKED_TASK_STATUS_SYMBOL &&
          isProjectBlockedResidentTaskInDocument(lines.join("\n"), activePath, line)
        ) continue;
        rows.push({ taskStatus, nextSymbol: this.getAdjacentSymbol(taskStatus.symbol, direction), target: null });
        continue;
      }
      if (!context) continue;
      const linkFromLine = isTaskLinkGestureLine(lineText)
        ? getTaskBlockLinkTargetFromLine
        : getTranscludedTaskTargetFromLine;
      const link = linkFromLine(
        lineText, activePath, editorLineFor(line), cursor && line === startLine ? cursor.ch : null,
      );
      if (!link) continue;
      let target = null;
      try {
        target = await this.resolveTranscludedBlockTarget(
          link, context, { taskStatusPredicate: isCyclableTaskStatus },
        );
      } catch (_error) {
        target = null;
      }
      if (!target || !target.file) continue;
      rows.push({
        taskStatus: target.taskStatus,
        nextSymbol: this.getAdjacentSymbol(target.taskStatus.symbol, direction),
        target,
      });
    }
    return rows;
  }

  // Everything a counted cycle asks before its first write: the mail it would
  // archive, the TODOs it would send, then the answer it has to file. A no to
  // any of them leaves every row alone. Resolves to true, false, or how to
  // start the cycle over (`fileQuestionForRange`).
  async confirmCycleRange(
    editor, activePath, lines, startLine, endLine, direction, context, editorLineFor, cursor, isLaneSkippedRangeLine,
  ) {
    const rows = await this.cycleRangeRows(
      activePath, lines, startLine, endLine, direction, context, editorLineFor, cursor, isLaneSkippedRangeLine,
    );
    const mail = await this.confirmCyclerMailCloseRange(editor, activePath, rows, context);
    if (!mail || mail.confirmed !== true) return false;
    const text = lines.join("\n");
    const pass = (context && context.reopenPass) ||
      await this.askBeforeReopen(rows.map(({ taskStatus, nextSymbol, target }) => (target
        ? todoGuardTargetRow(target, nextSymbol)
        : todoGuardReopenRow(activePath, text, taskStatus, nextSymbol))), { openingKeys: TODO_GUARD_CYCLE_KEYS });
    if (!pass) return false;
    if (pass !== TODO_GUARD_NO_PASS) {
      // The range writes by line number, so any other edit ends it.
      if (this.getEditorLineTexts(editor).join("\n") !== text) {
        new Notice(TODO_GUARD_REOPEN_STALE_NOTICE);
        return false;
      }
      if (context) context.reopenPass = pass;
    }
    const question = await this.askQuestionClose(mail.closes, { context, openingKeys: TODO_GUARD_CYCLE_KEYS });
    if (!question || !question.filing) return Boolean(question);
    return this.fileQuestionForRange(question, editor, activePath, [startLine, endLine], context);
  }

  // Whether the gesture's pass still covers the task on exactly this line.
  editorReopenHolds(context, editor, taskStatus, nextSymbol) {
    const pass = context && context.reopenPass;
    if (!pass || !todoGuardReopens({ lineText: taskStatus.lineText, nextSymbol })) return true;
    return this.reopenHolds(pass, editor.getLine(taskStatus.line) !== taskStatus.lineText ? null : todoGuardReopenRow(
      context.activePath, this.getEditorSnapshotText(editor), taskStatus, nextSymbol,
    ));
  }

  // --- Linked, embedded and repeating tasks ------------------------------------

  // Every status write to a linked or embedded task goes through here.
  async replaceResolvedTranscludedTaskLine(
    resolvedTarget,
    context,
    forcedNextSymbol = null,
    options = {},
  ) {
    // Delegated navigation boundary: a resolved target that is a bank row
    // never takes a transcluded write.
    if (this.cyclerBankTransclusionIsBank(resolvedTarget)) {
      return false;
    }
    if (resolvedTarget && this.cyclerReqTargetIsReq(resolvedTarget.sourceText, resolvedTarget.line)) {
      try {
        const info = this.cyclerReqInfoForText(resolvedTarget.sourceText, resolvedTarget.line);
        new Notice(info ? cyclerReqRefuse(info, "transclusion") : CYCLER_REQ_LANE_COPY);
      } catch (error) {}
      return false;
    }
    const mail = await this.confirmCyclerMailCloseForResolvedWrite(
      resolvedTarget, context, forcedNextSymbol,
    );
    if (!mail || mail.confirmed !== true) return false;
    const row = todoGuardTargetRow(
      resolvedTarget, forcedNextSymbol || getNextOpenDoneSymbol(resolvedTarget.taskStatus),
    );
    let write = options;
    if (todoGuardReopens(row)) {
      const reopenPass = (context && context.reopenPass) ||
        await this.askBeforeReopen([row], { openingKeys: options.openingKeys });
      if (!reopenPass) return false;
      write = { ...options, reopenPass };
    }
    const recurring = await this.cyclerRunRecurringTranscludedWrite(
      resolvedTarget, context, forcedNextSymbol, write,
    );
    if (recurring.handled) return recurring.wrote;
    // Write through the editor only when the resolved task lives in the active
    // note; all other source notes are written through the vault.
    if (this.fileMatchesPath(resolvedTarget.file, context && context.activePath)) {
      const editor = context && context.editor;
      if (write.reopenPass && editor) this.followReopenedTarget(resolvedTarget, editor);
      const replacedInEditor = this.replaceResolvedTranscludedTaskLineInEditor(
        resolvedTarget,
        editor,
        forcedNextSymbol,
        write,
      );
      // The vault copy can be older than an editor that no longer matches the
      // answer, so a refused reopen ends here.
      if (replacedInEditor || (write.reopenPass && editor)) {
        return replacedInEditor;
      }
    }

    return this.replaceResolvedTranscludedTaskLineInVault(
      resolvedTarget,
      forcedNextSymbol,
      write,
    );
  }

  // The settle of an earlier tap can move the target while the card is open.
  followReopenedTarget(target, editor) {
    const sourceText = this.getEditorSnapshotText(editor);
    const line = this.resolveLiveTranscludedCloseLine(sourceText, target.blockId, target.line);
    if (!Number.isInteger(line) || line === target.line) return;
    Object.assign(target, { line, sourceText, taskStatus: { ...target.taskStatus, line } });
  }

  // The last check before a target's line is replaced in `text`.
  targetReopenHolds(target, options, text, line, lineText) {
    const pass = options && options.reopenPass;
    return !pass || this.reopenHolds(
      pass, todoGuardReopenRow(target.file.path, text, { line, lineText }, " "),
    );
  }

  // Where a repeating task's reopen may write: its line and, for a tagged one,
  // the exact note text the answer covers. Null when the task stays closed.
  async recurringReopenPlace(editor, file, taskStatus, { sourceText, reopenPass, openingKeys } = {}) {
    if (!todoGuardReopens({ lineText: taskStatus.lineText, nextSymbol: " " })) return { line: taskStatus.line };
    const read = async () => (editor
      ? this.getEditorSnapshotText(editor)
      : typeof sourceText === "string" ? sourceText : String(await this.app.vault.read(file)));
    const row = todoGuardReopenRow(file && file.path, await read(), taskStatus, " ");
    const pass = reopenPass ||
      await this.askBeforeReopen([row], { openingKeys: openingKeys || TODO_GUARD_CYCLE_KEYS });
    if (!pass) return null;
    const expected = editor ? this.getEditorSnapshotText(editor) : row.text;
    const line = this.reopenLineNow(pass, row, expected);
    return line === null ? null : { line, expected };
  }

  // --- Reopens that bob plans ----------------------------------------------------

  // Runs `run(digest)`, first without a digest. When bob has to ask, it refuses
  // with its report; the card shows that report, and only a yes runs bob again,
  // with the report's digest. bob asks again if the task changed meanwhile.
  // `kept` marks a result that needs no further notice.
  async reopenThroughBob(run, openingKeys) {
    let result = await run(null);
    while (result && result.ok !== true && result.agentTodo) {
      const guard = this.agentTodoGuardApi();
      if (!guard) {
        this.showTodoGuardMissing();
        return { ...result, kept: true };
      }
      const { confirmed, asked, digest } = await guard.confirmReport(
        result.agentTodo, { gesture: "reopen", openingKeys },
      );
      if (!asked) return result;
      if (!confirmed) return { ...result, kept: true };
      result = await run(digest);
    }
    return result;
  }
}
