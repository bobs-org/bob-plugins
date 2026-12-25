// What Send task to… (253) does around `bob task merge` when it files a task
// as a note: name the tasks for bob, and afterwards park the review, say what
// happened, and follow the task to its bullet.
const SEND_TASK_FOLLOW_MS = 3000;
const SEND_TASK_FOLLOW_STEP_MS = 50;

function formatTaskFiledNotice(session, filed, stops) {
  const { report } = filed;
  const { discovery } = session;
  const summary = typeof report.summary === "string" ? report.summary : "";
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

class BobNavigationHotkeysSendTaskMixin {
  // The `bob task merge` request for the picker's tasks. A task with no block
  // ID is named by its text, so read the lines as they are now.
  sendTaskRequest(session, into) {
    const contents = String(session.editor.getValue() || "");
    const { lines } = splitMarkdownContent(contents);
    const { targets } = session.discovery;
    if (!targets.every((target) => lines[target.line] === target.rawLine)) {
      return taskMergeRefusal("stale",
        "This note changed since you opened the picker, so nothing was filed. Close it and try again.");
    }
    const sources = targets.map((target) =>
      taskMergeSourceAt(session.sourcePath, contents, target.line));
    if (sources.includes(null)) {
      return taskMergeRefusal("unnamed", "Bob can't file this task from here. Nothing was filed.");
    }
    return { ok: true, sources, into, picks: null };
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

  // Put the cursor on the first new bullet, with a `Ctrl+O` back to the task.
  async followFiledTask(session, report) {
    const merges = Array.isArray(report.merges) ? report.merges : [];
    const merge = merges.find((row) => row && row.landing &&
      (row.outcome === "merged" || row.outcome === "linked"));
    const { landing } = merge || {};
    const file = landing && this.app.vault.getAbstractFileByPath(landing.path);
    if (!file) return false;
    const token = this.vimJumpOperationToken;
    const stayed = () => {
      const view = this.getActiveMarkdownView();
      return Boolean(view) && view.editor === session.editor &&
        view.file.path === session.sourcePath && this.vimJumpOperationToken === token;
    };
    const line = landing.line - 1;
    // Bob wrote the file, and an editor that has it open takes a moment to
    // read it again. A closed note is read when it opens.
    for (let waited = 0; waited < SEND_TASK_FOLLOW_MS; waited += SEND_TASK_FOLLOW_STEP_MS) {
      const editor = this.getOpenMarkdownEditorForPath(landing.path);
      if (!editor || findFiledLine(editor.getValue(), line, landing.text) !== null) break;
      await new Promise((resolve) => setTimeout(resolve, SEND_TASK_FOLLOW_STEP_MS));
    }
    // Someone who went elsewhere meanwhile stays there.
    if (!stayed()) return false;
    const origin = this.createVimJumpContextWithOrigin({
      path: session.sourcePath,
      line: this.filedTaskSourceLine(session, merge),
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
