// --- Answer Card API --------------------------------------------------------
// `api.answers` v2. `question` says what a task is, `open` asks, `file` and
// `finish` write; the caller decides what runs between them (bob-plugins
// `docs/develop/plugin-apis.md`, "Answer Card v2").

// The link that filing leaves on an answer.
const ANSWER_CARD_RECORD_LINK_RE = /\[\[([^\][|#]+)(?:#[^\][|]*)?\|❓ record\]\]/u;

// The note a locator names: `note:id`, `[[note#^id]]`, `path#^id`, `path@hash`.
function answerCardNote(locator) {
  return locator.replace(/^\[\[/, "").split(/[#@:]/)[0];
}

class BobLedgerToolsAnswerCardMixin {
  answerCardApi() {
    return Object.freeze({
      version: 2,
      question: (request) => this.answerCardQuestion(request),
      open: (request) => this.answerCardOpen(request),
      file: (filing) => this.answerCardFile(filing),
      finish: (filing) => this.answerCardFinish(filing),
    });
  }

  // The question on one line (from 1) of a note's `text`: its `title`, and
  // whether its answer is `filed`. Null for every other task.
  answerCardQuestion(request) {
    try {
      const { path, text, line } = request;
      const source = text.split(/\r\n?|\n/)[line - 1];
      if (!this.answerCardIsQuestion(path, source)) return null;
      return { title: keepMovingMarkRowTitle(source), filed: this.answerCardIsFiled(path, text, line) };
    } catch (_error) {
      return null;
    }
  }

  // A phone can't read Bob's config, so there the type's usual name decides.
  answerCardIsQuestion(path, source) {
    const mobile = questionTaskOnMobile();
    if (!mobile && !this.questionTaskConfiguredKey()) return false;
    const type = this.taskTypeEffectiveTypeFor({ path, line: 1, text: source, asIfOpen: true });
    if (!mobile) return Boolean(type?.question);
    return pomodoroThemeNormalizeKey(type?.theme?.key) === "question" && questionTaskCanBe(path, source);
  }

  // bob's state `filed`: one answer, whose record link reaches a note in the
  // question album.
  answerCardIsFiled(path, text, line) {
    const note = taskAnatomyNoteModel(text);
    const answers = note.rows.filter((row) => row.role === "answer" && row.owner === line);
    const link = answers.length === 1 && ANSWER_CARD_RECORD_LINK_RE.exec(note.texts[answers[0].lineIndex]);
    const record = link && this.app.metadataCache.getFirstLinkpathDest(link[1], path);
    if (!record) return false;
    if (questionTaskOnMobile()) return true;
    const album = sharedConfigSnapshotSafe({ configPath: planConfigPath() })?.parsed?.questions?.album;
    return record.path === `${album}/${record.path.split("/").pop()}`;
  }

  // What was typed into a card that closed without filing, by question. It
  // lives as long as Obsidian does.
  answerCardDrafts() {
    return (this.answerCardDraftsByQuestion ||= new Map());
  }

  answerCardOpen(request) {
    const { locator, title, note, error, openingKeys } = request || {};
    if (typeof locator !== "string" || !locator.trim()) {
      return Promise.resolve({
        cancel: true, error: { ok: false, code: "invalid_locator", message: "No question was named." },
      });
    }
    return new Promise((resolve) => {
      new AnswerCardModal(this.app, {
        locator: locator.trim(),
        title,
        note,
        error,
        openingKeys,
        drafts: this.answerCardDrafts(),
        today: () => this.dayRibbonLocalToday(),
        ask: (asked) => this.answerCardRun(asked, true, [answerCardNote(asked.locator)]),
        onSettle: resolve,
      }).open();
    });
  }

  // Files what a card settled with. The typed text is dropped only once bob
  // has it, so a card reopened after a failure still holds it.
  async answerCardFile(filing) {
    const written = filing.form.files.map((file) => file.path);
    const reply = await this.answerCardRun(filing.request, false, [filing.question.note, ...written]);
    if (!reply.ok) return reply;
    this.answerCardDrafts().delete(filing.locator);
    const { action, changed, question, form } = reply.report;
    return { ok: true, action, changed, question, form };
  }

  // Files, and after a failure opens the card again with the reason, until
  // the answer is filed or the card is cancelled. Resolves like `file` once it
  // is filed, else like a cancelled `open`.
  async answerCardFinish(filing) {
    const reply = await this.answerCardFile(filing);
    if (reply.ok) return reply;
    const { locator, question: { title, note } } = filing;
    const asked = await this.answerCardOpen({ locator, title, note, error: reply.message });
    return asked.filing ? this.answerCardFinish(asked.filing) : asked;
  }

  // bob reads and writes files, so what an open editor still holds of `notes`
  // is saved first.
  async answerCardRun(request, dryRun, notes) {
    try {
      await this.answerCardSaveEditors(notes);
    } catch (_error) {
      return { ok: false, code: "save-failed", message: "Obsidian could not save the question's note, so bob would read old text." };
    }
    return bobSpawnJson(answerCardArgs(request, dryRun), answerCardDecode, {
      commandLabel: ANSWER_CARD_LABEL,
      execFile: this.answerCardExecFile,
      resolveBobPath: () => this.apiStatsBobPath(),
      getVaultPath: () => this.statsVaultBasePath(),
    });
  }

  async answerCardSaveEditors(notes) {
    const stems = notes.map((note) => note.replace(/\.md$/, ""));
    for (const { view } of this.app.workspace.getLeavesOfType("markdown")) {
      const path = String(view?.file?.path || "").replace(/\.md$/, "");
      const named = path && stems.some((stem) => path === stem || path.endsWith(`/${stem}`));
      if (named && typeof view.save === "function") await view.save();
    }
  }
}
