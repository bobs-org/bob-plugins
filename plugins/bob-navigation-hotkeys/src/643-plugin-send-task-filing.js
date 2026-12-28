// What Send task to… (253) does around a merge or demotion: name the tasks for
// bob, give an ID to the ones that need it, ask about Today, and afterwards
// park the review, say what happened, and follow the task to its bullet.
const SEND_TASK_FOLLOW_MS = 3000;
const SEND_TASK_FOLLOW_STEP_MS = 50;
const SEND_TASK_STALE_MESSAGE =
  "This note changed since you opened the picker, so bob can't file from it. Close it and try again.";

function formatTaskFiledNotice(session, filed, stops) {
  const { report } = filed;
  const { discovery } = session;
  const summary = filed.ok && report.home
    ? `Made ^${report.home.block_id} a requirement of ${report.home.owner?.title || report.home.path}`
    : typeof report.summary === "string" ? report.summary : "";
  const clamped = summary && discovery.clamped === true
    ? ` (requested ${discovery.requestedCount}; reached end of note)`
    : "";
  const agents = formatAgentStops(stops);
  return [
    `${summary}${clamped}`,
    filed.message,
    agents && `Stopped ${agents}. Undo won't start ${stops.length > 1 ? "them" : "it"} again.`,
  ].filter(Boolean).join("\n");
}

// The line of `text` (0-based), or null. `line` is where bob put it. The note
// can have changed since, so a text that is there once counts too.
function findFiledLine(content, line, text) {
  const { lines } = splitMarkdownContent(String(content || ""));
  if (lines[line] === text) return line;
  const at = lines.indexOf(text);
  return at !== -1 && lines.indexOf(text, at + 1) === -1 ? at : null;
}

// Undo of a merge that this picker added block IDs for: the notes go back to
// how they were before those, too.
function undoSendTaskIds(undo, written) {
  return undo && undo.ok
    ? {
        ...undo,
        restores: undo.restores.map((row) =>
          ({ ...row, before: withoutSendTaskIds(row.before, row.path, written) })),
      }
    : undo;
}

// The tasks being sent that a merge into a task of `note` can't name. A
// notebook's notes get no link back, so bob takes any task there.
function sendTasksWithoutId(session, note) {
  return note.kind === "notebook"
    ? []
    : session.discovery.targets.filter(({ rawLine }) => !getTrailingBlockId(rawLine));
}

class BobNavigationHotkeysSendTaskMixin {
  // A merge can name a task by its text. Demotion needs both block IDs.
  sendTaskRequest(session, into, demote = false) {
    const contents = String(session.editor.getValue() || "");
    const { lines } = splitMarkdownContent(contents);
    const { targets } = session.discovery;
    if (!targets.every((target) => lines[target.line] === target.rawLine)) {
      return taskMergeRefusal("stale", SEND_TASK_STALE_MESSAGE);
    }
    const sources = targets.map((target) =>
      taskMergeSourceAt(session.sourcePath, contents, target.line));
    if (sources.includes(null)) {
      return taskMergeRefusal("unnamed", "Bob can't file this task from here.");
    }
    if (demote) {
      if (!findTaskFilingApi(this.app, "taskDemote")) {
        return taskMergeRefusal("no-api", "Update Bob Ledger Tools to make a task a requirement.");
      }
      if (sources.length !== 1 || !sources[0].blockId || !into.blockId || into.drawer) {
        return taskMergeRefusal("missing", "Making a requirement needs two tasks with block IDs.");
      }
      return { ok: true, source: sources[0], into };
    }
    return { ok: true, sources, into, picks: null };
  }

  // The tasks that need a block ID before bob can merge them into `row`: `{
  // path, line, rawLine, title, content }`, the row itself last, as `into`.
  // Nothing is written yet.
  async sendTaskIdRequests(session, note, row) {
    const { sourcePath, editor } = session;
    const wanted = sendTasksWithoutId(session, note)
      .map(({ line, rawLine }) => ({ path: sourcePath, line, rawLine }));
    if (!row.blockId) wanted.push({ path: note.path, line: row.line, title: row.title, into: true });
    const requests = [];
    for (const request of wanted) {
      const content = await this.readDependencyNoteContent(request.path, editor, sourcePath);
      const rawLine = String(content || "").split(/\r?\n/)[request.line];
      const title = request.title || sendTaskPlainText(request.rawLine);
      const same = request.into
        ? typeof rawLine === "string" && sha256HexExactBytes(rawLine).startsWith(row.digest)
        : rawLine === request.rawLine;
      if (!same || getTrailingBlockId(rawLine)) {
        return taskMergeRefusal("stale", request.into
          ? `“${title}” changed since the picker listed it. Pick it again.`
          : SEND_TASK_STALE_MESSAGE);
      }
      requests.push(Object.freeze({ ...request, rawLine, title, content }));
    }
    return { ok: true, requests };
  }

  // Add the IDs that the user chose, all of them or none. `session` in the
  // answer knows the new lines, and `written` can take them away again.
  async writeSendTaskIds(session, requests) {
    const written = [];
    for (const { path, line, rawLine, id } of requests) {
      const text = appendBlockIdToLine(rawLine, id);
      const result = await this.prepareDependencyTargetNote(path, { line, from: rawLine, text });
      if (!result.ok) {
        await this.removeSendTaskIds(written);
        return taskMergeRefusal("ids", `Could not add ^${id}, so nothing was changed.`);
      }
      written.push({ path, line, from: rawLine, text });
    }
    const targets = session.discovery.targets.map((target) => {
      const row = written.find(({ path, line }) =>
        path === session.sourcePath && line === target.line);
      return row ? Object.freeze({ ...target, rawLine: row.text }) : target;
    });
    return {
      ok: true,
      written,
      session: Object.freeze({
        ...session,
        discovery: Object.freeze({ ...session.discovery, targets: Object.freeze(targets) }),
      }),
    };
  }

  // Nothing was merged, so the IDs go. A line that changed since keeps its own.
  async removeSendTaskIds(written) {
    for (const { path, line, from, text } of written) {
      await this.prepareDependencyTargetNote(path, { line, from: text, text: from });
    }
  }

  // A link that leaves Today can go to the task instead. Resolves the picked
  // offers, or [] for none.
  async pickSendTaskOffers(report) {
    const summary = taskMergePreviewSummary(report);
    if (summary.offers.length === 0) return [];
    const result = await this.pickSuccessorOffers(
      taskMergeOfferPickerModel(summary), { retarget: false });
    return result && Array.isArray(result.picks) ? result.picks : [];
  }

  // The agents that stop with the tasks a report cancels. A linked reading
  // stays open, and so does its agent.
  sendTaskAgentStops(session, request, report) {
    const cancelled = (Array.isArray(report.merges) ? report.merges : [])
      .filter((merge) => merge && merge.outcome === "merged" && merge.source)
      .map((merge) => merge.source);
    const tasks = session.discovery.targets
      .filter((target, index) => {
        const { blockId, key } = request.sources[index];
        return projectCancelOpenRawLine(target.rawLine) && cancelled.some((source) =>
          blockId ? source.block_id === blockId : source.key === key);
      })
      .map((target) => ({ path: session.sourcePath, text: target.rawLine }));
    return agentStopsForTasks(this, tasks);
  }

  // Bob wrote. `filed.ok` is false when it stopped partway: say so, offer the
  // Undo, and leave the cursor and the review where they are.
  async finishSendTask(session, filed, stops) {
    const { reviewOrigin } = session;
    if (reviewOrigin) {
      if (filed.ok) {
        // Before following, because opening a note clears the landing. A linked
        // reading is still due, and the walk comes back to it.
        this.parkReviewWalkAfterMove(reviewOrigin, session.discovery.targets.map((target) =>
          Object.freeze({ path: session.sourcePath, line: target.line, raw: target.rawLine })));
      } else {
        void this.continueReviewWalkAfter(reviewOrigin, null);
      }
    }
    showTaskMergeNotice(this, formatTaskFiledNotice(session, filed, stops), filed.undo, {
      successMessage: "Undid filing",
      failureLabel: "Could not undo filing",
    });
    if (filed.ok) {
      try {
        await this.followFiledTask(session, filed.report);
      } catch (_error) {
        // The task is filed. Going there is best effort.
      }
    }
  }

  async waitForFiledLine(path, line, text) {
    // Bob wrote the file, and an editor that has it open takes a moment to
    // read it again. A closed note is read when it opens.
    for (let waited = 0; waited < SEND_TASK_FOLLOW_MS; waited += SEND_TASK_FOLLOW_STEP_MS) {
      const editor = this.getOpenMarkdownEditorForPath(path);
      if (!editor || findFiledLine(editor.getValue(), line, text) !== null) break;
      await new Promise((resolve) => setTimeout(resolve, SEND_TASK_FOLLOW_STEP_MS));
    }
  }

  // Put the cursor on the first new bullet, with a `Ctrl+O` back to the task.
  async followFiledTask(session, report) {
    const merges = Array.isArray(report.merges) ? report.merges : [];
    const merge = merges.find((row) => row && row.landing &&
      (row.outcome === "merged" || row.outcome === "linked"));
    // Demotion removes the task. Its home text is trimmed, but rows[0]
    // includes the indentation we need to find the exact line.
    const landing = report.home ? { ...report.home, text: report.rows[0] } : merge?.landing;
    const file = landing && this.app.vault.getAbstractFileByPath(landing.path);
    if (!file) return false;
    const token = this.vimJumpOperationToken;
    const stayed = () => {
      const view = this.getActiveMarkdownView();
      return Boolean(view) && view.editor === session.editor &&
        view.file.path === session.sourcePath && this.vimJumpOperationToken === token;
    };
    const line = landing.line - 1;
    await this.waitForFiledLine(landing.path, line, landing.text);
    // Someone who went elsewhere meanwhile stays there.
    if (!stayed()) return false;
    const origin = this.createVimJumpContextWithOrigin({
      path: session.sourcePath,
      line: merge ? this.filedTaskSourceLine(session, merge) : session.cursor.line,
      ch: 0,
    });
    return this.focusTaskAnchor(file, {
      resolve: (content) => {
        const at = findFiledLine(content, line, landing.text);
        return at === null ? null : { ok: true, line: at, ch: 0 };
      },
    }, {
      vimJumpContext: origin,
      failureNotice: `Filed the task, but could not open ${file.basename}`,
    });
  }

  // Where the original is now: retired where bob says, or, for a reading that
  // stays open, wherever its line went.
  filedTaskSourceLine(session, merge) {
    if (merge.retired) return merge.retired.line - 1;
    const first = session.discovery.targets[0];
    const at = findFiledLine(session.editor.getValue(), first.line, first.rawLine);
    return at === null ? session.cursor.line : at;
  }
}
