// A question becomes Done only after its answer is filed (bob-cli
// `docs/questions.md`, "Closing a question"). Every gesture that asks the mail
// guard asks here next, about the same tasks, and files after its last card:
//
//   mail guard -> askQuestionClose -> Took card -> fileQuestion... -> the close
//
// A gesture that closes one task opens the Answer Card. One that closes
// several is refused while any of them is an unfiled question. Ledger Tools
// says what a question is and talks to bob (`api.answers`). bob writes the
// note on disk, so after filing the gesture finds its task again.

const QUESTION_CLOSE_ANSWERS_VERSION = 2;
const QUESTION_CLOSE_SETTLE_MS = 5000;
const QUESTION_CLOSE_POLL_MS = 20;
// Nothing was asked, so there is nothing to file and nothing has moved.
const QUESTION_CLOSE_NOTHING = Object.freeze({ filing: null, close: null });
const QUESTION_CLOSE_MISSING_NOTICE =
  "❓ Not closed — filing a question's answer needs an up-to-date Bob Ledger Tools";
const QUESTION_CLOSE_MOVED_NOTICE =
  "❓ The answer is filed, but its note changed before the task could close; close it again";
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
  const file = app.vault.getAbstractFileByPath(path);
  const cache = file && app.metadataCache.getFileCache(file);
  const name = String(own ? own[1] : cache && cache.frontmatter && cache.frontmatter.task_type || "");
  if (name.replace(/^\s*\[\[|\]\]\s*$/g, "").trim().toLowerCase() !== type.trim().toLowerCase()) return null;
  return { title: mailCloseTaskText(lineText), filed: false };
}

// Names the questions that keep a whole gesture from closing anything.
function questionCloseGroupNotice(unfiled) {
  const names = unfiled.map(({ title }) => `“${title}”`).join(", ");
  return `❓ Nothing closed — file ${unfiled.length > 1 ? "these answers" : "this answer"} first: ${names}`;
}

// Where a line of the note was, after filing. That adds an ID to the question
// and lines beneath it, so nothing above the question ever moves.
function questionCloseMapLine(before, after, question, line) {
  if (line <= question) return line;
  const moved = line + after.length - before.length;
  if (after[moved] === before[line]) return moved;
  return after[line] === before[line] ? line : null;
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
      if (question) questions.push({ close, title: question.title, filed: question.filed });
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
    const unfiled = questions.filter(({ filed }) => !filed);
    if (questionCloseOnMobile()) {
      // There is no bob to file with, and a task must stay closable.
      if (unfiled.length > 0) new Notice(QUESTION_CLOSE_MOBILE_NOTICE);
      return QUESTION_CLOSE_NOTHING;
    }
    const answers = this.questionCloseAnswers();
    if (!answers) {
      new Notice(QUESTION_CLOSE_MISSING_NOTICE);
      return null;
    }
    if (tasks > 1) {
      if (unfiled.length === 0) return QUESTION_CLOSE_NOTHING;
      new Notice(questionCloseGroupNotice(unfiled));
      return null;
    }
    const [{ close, title, filed }] = questions;
    if (close.before === "-") {
      if (filed) return QUESTION_CLOSE_NOTHING;
      new Notice(QUESTION_CLOSE_CANCELLED_NOTICE);
      return null;
    }
    const { task_key: locator } = this.reqCloseIdentityForTaskLine(close.text, close.path, close.line - 1);
    const { filing, error } = await answers.open({ locator, title, note: close.path, openingKeys });
    if (filing) return { filing, close };
    if (error) new Notice(`❓ Not closed — ${error.message}`);
    return null;
  }

  // Files what the card settled with. Resolves to the note bob wrote, as
  // `path` and `text`, or to null when the tasks must stay open. `path` is
  // null when there was nothing to file.
  async fileQuestionAnswer({ filing }) {
    if (!filing) return { path: null, text: null };
    const { ok, error, question } = await this.questionCloseAnswers().finish(filing);
    const text = ok ? await this.questionNoteSettled(question.note) : null;
    if (text !== null) return { path: question.note, text };
    if (ok) {
      this.stopMovedQuestion();
      return null;
    }
    if (error) new Notice(`❓ Not closed — ${error.message}`);
    cyclerMailCloseReleaseWalk(this);
    return null;
  }

  // The note's text once the vault and every editor on screen show what is on
  // disk. Null when that does not happen in time.
  async questionNoteSettled(path) {
    const { vault, workspace } = this.app;
    const plain = (text) => String(text).replace(/\r\n/g, "\n");
    const until = Date.now() + QUESTION_CLOSE_SETTLE_MS;
    for (;;) {
      const file = vault.getAbstractFileByPath(path);
      const text = await vault.read(file);
      const leaves = typeof workspace.getLeavesOfType === "function" ? workspace.getLeavesOfType("markdown") : [];
      const views = [workspace.getActiveViewOfType(MarkdownView), ...leaves.map((leaf) => leaf.view)];
      const shown = views
        .filter((view) => view && view.file && view.file.path === path && view.editor && !cyclerEditorIsHidden(view))
        .map((view) => view.editor.getValue());
      if ([await vault.cachedRead(file), ...shown].every((copy) => plain(copy) === plain(text))) return text;
      if (Date.now() >= until) return null;
      await new Promise((resolve) => setTimeout(resolve, QUESTION_CLOSE_POLL_MS));
    }
  }

  // --- The task a gesture is about to close, after filing ----------------------

  // Lines of the editor for `path` that were read before the ask, as they are
  // now. Null when one of them cannot be found again.
  questionLinesNow({ close }, filed, editor, path, lines) {
    if (filed.path !== path) return lines;
    const before = questionCloseLines(close.text);
    const after = questionCloseLines(this.getEditorSnapshotText(editor));
    const now = lines.map((line) => questionCloseMapLine(before, after, close.line - 1, line));
    if (!now.includes(null)) return now;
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
  // gesture must stop.
  async fileQuestionForTarget(asked, target, context) {
    const filed = await this.fileQuestionAnswer(asked);
    if (!filed || filed.path !== target.file.path) return Boolean(filed);
    const sourceText = await this.readTranscludedTargetSourceText(target.file, context);
    const line = this.resolveLiveTranscludedCloseLine(sourceText, target.blockId, target.line);
    const taskStatus = getTaskStatusForLine(getLineTextFromSourceText(sourceText, line), line);
    Object.assign(target, { sourceText, line, taskStatus });
    return true;
  }

  // The rows of a counted cycle, which starts over because filing moved the
  // lines it had read: its count now, and what it need not ask again. False
  // when the gesture must stop.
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
      const line = questionCloseMapLine(before, after, question - 1, row.line);
      // The writer refuses a row that is no longer what the card showed.
      if (line === null) continue;
      const rawLine = after[line];
      const added = rawLine.startsWith(row.expected) ? rawLine.slice(row.expected.length) : "";
      const { offer } = row;
      offer.task = { cardLine: row.line, cardRawLine: row.expected, ...offer.task, line, rawLine };
      // The offer keeps its key, though the question may have a block ID now.
      if (added) offer.filedBlockId = getTrailingBlockId(rawLine);
      Object.assign(row, { line, expected: rawLine, beforeLine: rawLine, afterLine: row.afterLine + added });
    }
    liveNotes.set(path, filed.text);
    return true;
  }

  // True when a cycle into Done asks first; it then closes the task after the
  // answer is filed.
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
    const unfiled = this.questionCloses(closes).questions.filter(({ filed }) => !filed);
    if (unfiled.length === 0 || questionCloseOnMobile()) return null;
    return questionCloseGroupNotice(unfiled);
  }
}
