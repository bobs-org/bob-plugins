// A question becomes Done only once it is settled: its answer is filed, or you
// chose to keep no record (bob-cli `docs/questions.md`, "Closing a question").
// Every gesture that asks the mail guard asks here next, about the same tasks,
// and settles after its last card:
//
//   mail guard -> askQuestionClose -> Took card -> fileQuestion... -> the close
//
// A gesture that closes one task opens the Answer Card. One that closes
// several is refused while any of them is an unsettled question. Ledger Tools
// says what a question is, talks to bob, and changes the question's note in
// the editor (`api.answers`). That adds lines, so the gesture then goes by
// where the task is now.
//
// The marker below tells `scripts/dev/bob-host-currency` (bob-cli) that a vault
// has the gestures that need no wait for the file: bob-question-close-v1

const QUESTION_CLOSE_ANSWERS_VERSION = 4;
// Nothing was asked, so there is nothing to file and nothing has moved.
const QUESTION_CLOSE_NOTHING = Object.freeze({ filing: null, close: null });
const QUESTION_CLOSE_MISSING_NOTICE =
  "❓ Not closed — filing a question's answer needs an up-to-date Bob Ledger Tools";
const QUESTION_CLOSE_MOVED_NOTICE =
  "❓ Still open — the question's note changed before the task could close; close it again";
const QUESTION_CLOSE_CANCELLED_NOTICE =
  "❓ Not closed — reopen the question first; bob can't file the answer of a cancelled one";
const QUESTION_CLOSE_MOBILE_NOTICE =
  "❓ Closing without a filed answer; `bob questions check` lists it on the desktop";

function questionCloseOnMobile() {
  return Boolean(Platform) && Platform.isDesktopApp === false;
}

function questionCloseLines(text) {
  return String(text).split(/\r?\n/);
}

// Without an up-to-date Ledger Tools every question stays open. This only has
// to recognize one, by the type on the task or its note's default.
function questionCloseGuess(app, { path, lineText }) {
  const snapshot = sharedConfigSnapshotSafe();
  const type = snapshot && snapshot.parsed && snapshot.parsed.questions && snapshot.parsed.questions.type;
  if (typeof type !== "string" || isRecurringTaskLine(lineText) || getTrailingBlockId(lineText) === "prj") return null;
  const own = /[[(]type::([^\])]*)[\])]/i.exec(lineText);
  const file = app.vault.getAbstractFileByPath(ideaNoteHome(path));
  const cache = file && app.metadataCache.getFileCache(file);
  const name = String(own ? own[1] : cache && cache.frontmatter && cache.frontmatter.task_type || "");
  if (name.replace(/^\s*\[\[|\]\]\s*$/g, "").trim().toLowerCase() !== type.trim().toLowerCase()) return null;
  return { title: mailCloseTaskText(lineText), filed: false, declined: false };
}

// Names the questions that keep a whole gesture from closing anything.
function questionCloseGroupNotice(unsettled) {
  const names = unsettled.map(({ title }) => `“${title}”`).join(", ");
  return `❓ Nothing closed — close ${unsettled.length > 1 ? "these questions one at a time" : "this question by itself"} first: ${names}`;
}

// Where a line of the note is once the question on line `from` is on line `to`
// and has its new lines beneath it. Null when the row there is another one.
function questionCloseMapLine(before, after, from, to, line) {
  if (line === from) return to;
  const moved = line < from ? line + to - from : line + after.length - before.length;
  return after[moved] === before[line] ? moved : null;
}

class TaskStatusCyclerQuestionCloseMixin {
  questionCloseAnswers() {
    const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
    const api = plugins && plugins["bob-ledger-tools"] && plugins["bob-ledger-tools"].api;
    const answers = api && api.answers;
    return answers && Number(answers.version) >= QUESTION_CLOSE_ANSWERS_VERSION ? answers : null;
  }

  // Which of the tasks that `closes` (mail guard targets) make Done are
  // questions, and how many tasks that is. Cancelling asks nothing, but a
  // cancelled task can become Done too: Alt+[ steps back to it.
  questionCloses(closes) {
    const done = new Map();
    for (const close of Array.isArray(closes) ? closes : []) {
      if (!/^x$/i.test(close.after) || /^x$/i.test(close.before)) continue;
      if (!this.lineMatchesTasksGlobalFilter(close.lineText)) continue;
      done.set(`${close.path}:${close.line}`, close);
    }
    const answers = this.questionCloseAnswers();
    const questions = [];
    for (const close of done.values()) {
      const question = answers ? answers.question(close) : questionCloseGuess(this.app, close);
      if (question) questions.push({ close, title: question.title, settled: question.filed || question.declined });
    }
    return { tasks: done.size, questions };
  }

  // Resolves to what `fileQuestionAnswer` takes, or to null when every task
  // stays as it is. Nothing is written. One gesture asks once: `context`
  // remembers a yes for the writes that ask again.
  async askQuestionClose(closes, { context = null, openingKeys } = {}) {
    if (context && context.questionsAsked) return QUESTION_CLOSE_NOTHING;
    const { tasks, questions } = this.questionCloses(closes);
    if (questions.length === 0) return QUESTION_CLOSE_NOTHING;
    let asked = null;
    try {
      asked = await this.askAboutQuestions(tasks, questions, openingKeys);
    } catch (error) {
      console.error("Could not ask for the question's answer", error);
      new Notice("❓ Not closed — could not ask for the question's answer");
    }
    if (!asked) cyclerMailCloseReleaseWalk(this);
    else if (context) context.questionsAsked = true;
    return asked;
  }

  async askAboutQuestions(tasks, questions, openingKeys) {
    const unsettled = questions.filter(({ settled }) => !settled);
    if (questionCloseOnMobile()) {
      // There is no bob to file with, and a task must stay closable.
      if (unsettled.length > 0) new Notice(QUESTION_CLOSE_MOBILE_NOTICE);
      return QUESTION_CLOSE_NOTHING;
    }
    const answers = this.questionCloseAnswers();
    if (!answers) {
      new Notice(QUESTION_CLOSE_MISSING_NOTICE);
      return null;
    }
    if (tasks > 1) {
      if (unsettled.length === 0) return QUESTION_CLOSE_NOTHING;
      new Notice(questionCloseGroupNotice(unsettled));
      return null;
    }
    const [{ close, title, settled }] = questions;
    if (close.before === "-") {
      if (settled) return QUESTION_CLOSE_NOTHING;
      new Notice(QUESTION_CLOSE_CANCELLED_NOTICE);
      return null;
    }
    const { task_key: locator } = this.reqCloseIdentityForTaskLine(close.text, close.path, close.line - 1);
    const { path: note, text, line } = close;
    const { filing, error } = await answers.open({
      locator, title, note, text, line, decline: true, leaveNote: true, openingKeys,
    });
    if (filing) return { filing, close };
    if (error) new Notice(`❓ Not closed — ${error.message}`);
    return null;
  }

  // Does what the card settled with: the answer is filed, or marked as one that
  // needs no record. Resolves to the question's note as it is then, as `path`,
  // `text` and the task's `line` from 0, or to null when the tasks must stay
  // open. `path` is null when there was nothing to do.
  async fileQuestionAnswer({ filing, close }) {
    if (!filing) return { path: null, text: null, line: null };
    const { ok, error, note } = await this.questionCloseAnswers().settle(filing);
    if (ok && note.path === close.path) return { path: note.path, text: note.text, line: note.line - 1 };
    if (ok) {
      this.stopMovedQuestion();
      return null;
    }
    if (error) new Notice(`❓ Not closed — ${error.message}`);
    cyclerMailCloseReleaseWalk(this);
    return null;
  }

  // --- The task a gesture is about to close, once it is settled ----------------

  // Lines of the editor for `path` that were read before the ask, as they are
  // now. Null when one of them cannot be found again.
  questionLinesNow({ close }, filed, editor, path, lines) {
    if (filed.path !== path) return lines;
    const before = questionCloseLines(close.text);
    const after = questionCloseLines(this.getEditorSnapshotText(editor));
    const now = lines.map((line) => questionCloseMapLine(before, after, close.line - 1, filed.line, line));
    const shown = after[filed.line] === questionCloseLines(filed.text)[filed.line];
    if (shown && !now.includes(null)) return now;
    this.stopMovedQuestion();
    return null;
  }

  stopMovedQuestion() {
    new Notice(QUESTION_CLOSE_MOVED_NOTICE);
    cyclerMailCloseReleaseWalk(this);
  }

  // A row of the editor for `path`, which the cursor follows. Null when the
  // gesture must stop.
  async fileQuestionForRow(asked, editor, path, taskStatus) {
    const filed = await this.fileQuestionAnswer(asked);
    const now = filed && this.questionLinesNow(asked, filed, editor, path, [taskStatus.line]);
    if (!now || filed.path !== path) return now && taskStatus;
    const [line] = now;
    const live = getTaskStatusForLine(editor.getLine(line), line);
    if (!live || live.symbol !== taskStatus.symbol) {
      this.stopMovedQuestion();
      return null;
    }
    if (editor.getCursor().line !== line) editor.setCursor({ line, ch: 0 });
    return live;
  }

  // A resolved link or embed, which is updated in place. False when the
  // gesture must stop, as for a task that was closed or reopened meanwhile.
  async fileQuestionForTarget(asked, target, context) {
    const filed = await this.fileQuestionAnswer(asked);
    if (!filed || filed.path !== target.file.path) return Boolean(filed);
    const sourceText = await this.readTranscludedTargetSourceText(target.file, context);
    const line = this.resolveLiveTranscludedCloseLine(sourceText, target.blockId, target.line);
    const taskStatus = Number.isInteger(line)
      ? getTaskStatusForLine(getLineTextFromSourceText(sourceText, line), line) : null;
    if (!taskStatus || taskStatus.symbol !== target.taskStatus.symbol) {
      this.stopMovedQuestion();
      return false;
    }
    Object.assign(target, { sourceText, line, taskStatus });
    return true;
  }

  // The rows of a counted cycle, which starts over because settling moved the
  // lines it had read: its count now, and what it need not ask again. False when
  // the gesture must stop.
  async fileQuestionForRange(asked, editor, path, range, context) {
    const filed = await this.fileQuestionAnswer(asked);
    const now = filed && this.questionLinesNow(asked, filed, editor, path, range);
    if (!now) return false;
    editor.setCursor({ line: now[0], ch: editor.getCursor().ch });
    const { mailCloseConfirmed, reopenPass } = context;
    return [now[1] - now[0], { questionsAsked: true, mailCloseConfirmed, reopenPass }];
  }

  // The rows of an offer pass that are about to be written, and the live note
  // texts they are planned against. False when no offered task may close.
  async fileQuestionForOffers(closes, rows, liveNotes) {
    const asked = await this.askQuestionClose(closes, { openingKeys: ["Enter"] });
    const filed = asked && await this.fileQuestionAnswer(asked);
    if (!filed || !filed.path) return Boolean(filed);
    const { path, line: question } = asked.close;
    const before = questionCloseLines(asked.close.text);
    const after = questionCloseLines(filed.text);
    for (const row of rows.filter((entry) => entry.path === path)) {
      const line = questionCloseMapLine(before, after, question - 1, filed.line, row.line);
      const rawLine = after[line];
      // The writer refuses a row that is no longer what the card showed.
      if (line === null || !rawLine.startsWith(row.expected)) continue;
      const added = rawLine.slice(row.expected.length);
      const { offer } = row;
      offer.task = { cardLine: row.line, cardRawLine: row.expected, ...offer.task, line, rawLine };
      // The offer keeps its key, though the question may have a block ID now.
      if (added) offer.filedBlockId = getTrailingBlockId(rawLine);
      Object.assign(row, { line, expected: rawLine, beforeLine: rawLine, afterLine: row.afterLine + added });
    }
    liveNotes.set(path, filed.text);
    return true;
  }

  // True when a cycle into Done asks first; it then closes the task once the
  // question is settled.
  deferQuestionCycle(editor, path, taskStatus, nextSymbol) {
    const target = this.cyclerMailCloseTargetFromEditor(editor, path, taskStatus, nextSymbol);
    if (!target || this.questionCloses([target]).questions.length === 0) return false;
    void this.askQuestionClose([target], { openingKeys: TODO_GUARD_CYCLE_KEYS })
      .then((asked) => asked && this.fileQuestionForRow(asked, editor, path, taskStatus))
      .then((live) => live && this.applyCycledLocalTask(editor, path, live, nextSymbol))
      .catch((error) => console.error("Could not close the question", error));
    return true;
  }

  // For writers that finish a task as a side effect, such as a relation: why
  // they may not write, or null.
  questionCloseRefusal(closes) {
    const unsettled = this.questionCloses(closes).questions.filter(({ settled }) => !settled);
    if (unsettled.length === 0 || questionCloseOnMobile()) return null;
    return questionCloseGroupNotice(unsettled);
  }
}
