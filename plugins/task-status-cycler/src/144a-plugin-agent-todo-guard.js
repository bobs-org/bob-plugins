// Ask before a gesture turns authored text into an #agent task that still has
// TODOs. The rule, the card and its wording belong to Bob Navigation Hotkeys
// (`api.agentTodoGuard`); this fragment says what a conversion is about to
// write, and holds the write back until the answer. The conversion planners
// stay pure and synchronous.

const TODO_GUARD_STALE_NOTICE = "The note changed while the card was open; nothing was converted";
const TODO_GUARD_MISSING_NOTICE =
  "This #agent task may have TODOs, and Bob Navigation Hotkeys is not ready to ask about them. Nothing changed.";
// Used only without that plugin: a tag and the word, each on its own.
const TODO_GUARD_TAG_RE = /(?<![\p{L}\p{N}_/#@-])#agent(?![\p{L}\p{N}_/-])/iu;
const TODO_GUARD_WORD_RE = /(?<![\p{L}\p{N}_#@-])TODO(?![\p{L}\p{N}_-])/u;

// The task lines of `after` that `before` does not have, when they carry the
// tag: exactly the ones a conversion just wrote. A task that only moves keeps
// its line, so it never counts, and neither does a demotion.
function todoGuardNewTaskLines(before, after) {
  const unmatched = new Map();
  for (const line of before) unmatched.set(line, (unmatched.get(line) || 0) + 1);
  const made = [];
  after.forEach((line, index) => {
    const left = unmatched.get(line) || 0;
    if (left > 0) unmatched.set(line, left - 1);
    else if (/#agent/i.test(line) && isProperObsidianTaskLine(line)) made.push(index);
  });
  return made;
}

function todoGuardPromotionRequest(path, before, after) {
  const made = todoGuardNewTaskLines(before.split(/\r?\n/), after.split(/\r?\n/));
  return made.length === 0 ? null : {
    gesture: "promote",
    before: { [path]: before },
    after: { [path]: after },
    targets: made.map((index) => ({ before: null, after: { path, line: index + 1 } })),
  };
}

// A rough stand-in for the guard, for the one case where it cannot answer.
function todoGuardMayAsk(text, lineIndex) {
  const lines = String(text || "").split(/\r?\n/);
  if (!TODO_GUARD_TAG_RE.test(lines[lineIndex] || "")) return false;
  const block = getListItemBlockRange(lines, lineIndex);
  return lines.slice(lineIndex, (block ? block.endLine : lineIndex) + 1)
    .some((line) => TODO_GUARD_WORD_RE.test(line));
}

class TaskStatusCyclerAgentTodoGuardMixin {
  agentTodoGuardApi() {
    try {
      const guard = this.app.plugins.plugins["bob-navigation-hotkeys"].api.agentTodoGuard;
      return guard && Number(guard.version) >= 1 ? guard : null;
    } catch (_error) {
      return null;
    }
  }

  // Runs `write` now when the conversion to `contents` arms nothing with
  // TODOs, and returns what it returns. Otherwise returns true, for a gesture
  // that was handled, and writes only after a yes on a note that is still the
  // same. `options.onAsk()` and `options.onAnswer("kept" | "stale" |
  // "written")` let a picker stay open around the card.
  writeAfterTodoCheck(editor, view, contents, write, options = {}) {
    const snapshot = this.captureDemotionPickerSnapshot(editor, view, null);
    const request = todoGuardPromotionRequest(
      this.structureSettleEditorPath(editor, view) || "", snapshot.documentText, contents,
    );
    if (!request) return write();
    const guard = this.agentTodoGuardApi();
    if (!guard) {
      if (!request.targets.some(({ after }) => todoGuardMayAsk(contents, after.line - 1))) return write();
      this.showTodoGuardMissing(() => {
        if (this.isDemotionPickerSnapshotFresh(snapshot)) {
          this.writeAfterTodoCheck(editor, view, contents, write, options);
        } else {
          new Notice("The note changed; run the shortcut again");
        }
      });
      return true;
    }
    const review = guard.check(request);
    if (review && !review.ask) return write();
    if (options.onAsk) options.onAsk();
    void this.askTodoGuard(guard, request, snapshot, write)
      .catch((error) => {
        console.error("Could not ask about the task's TODOs", error);
        return "kept";
      })
      .then((answer) => {
        if (answer === "stale") new Notice(TODO_GUARD_STALE_NOTICE);
        if (options.onAnswer) options.onAnswer(answer);
      });
    return true;
  }

  async askTodoGuard(guard, request, snapshot, write) {
    const { confirmed, approval } = await guard.confirm(request);
    if (!confirmed) return "kept";
    if (!this.isDemotionPickerSnapshotFresh(snapshot) || !guard.verify(approval, request)) return "stale";
    return write() ? "written" : "stale";
  }

  // Stays up with a "Try again" button when the caller can repeat its write.
  showTodoGuardMissing(retry = null) {
    const notice = retry ? new Notice(TODO_GUARD_MISSING_NOTICE, 0) : new Notice(TODO_GUARD_MISSING_NOTICE);
    if (!retry || !notice.noticeEl || typeof notice.noticeEl.createEl !== "function") return;
    const button = notice.noticeEl.createEl("button", { text: "Try again", cls: "bob-copy-chip" });
    button.type = "button";
    button.addEventListener("click", () => {
      if (typeof notice.hide === "function") notice.hide();
      retry();
    });
  }
}
