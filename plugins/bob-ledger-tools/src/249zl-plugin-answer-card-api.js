// --- Answer Card API --------------------------------------------------------
// `api.answers` v4. `question` says what a task is, `open` asks, and `settle`
// writes; the caller decides what runs between them. `file` and `finish` are
// for a caller that changes the question's note itself (bob-plugins
// `docs/develop/plugin-apis.md`, "Answer Card v4").

// The link that filing leaves on an answer.
const ANSWER_CARD_RECORD_LINK_RE = /\[\[([^\][|#]+)(?:#[^\][|]*)?\|❓ record\]\]/u;

// The note a locator names: `note:id`, `[[note#^id]]`, `path#^id`, `path@hash`.
function answerCardNote(locator) {
  return locator.replace(/^\[\[/, "").split(/[#@:]/)[0];
}

// The question's name once the caller has made the filing's `idEdit`.
function answerCardFilingLocator({ locator, idEdit }) {
  const id = idEdit && pomodoroThemeTrailingBlockId(idEdit.after[0]);
  return id ? `${idEdit.path}#^${id}` : locator;
}

class BobLedgerToolsAnswerCardMixin {
  answerCardApi() {
    return Object.freeze({
      version: 4,
      question: (request) => this.answerCardQuestion(request),
      open: (request) => this.answerCardOpen(request),
      settle: (filing) => this.answerCardSettle(filing),
      file: (filing) => this.answerCardFile(filing),
      finish: (filing, options) => this.answerCardFinish(filing, options),
      applied: (filing) => this.answerCardApplied(filing),
    });
  }

  // The question on one line (from 1) of a note's `text`: its `title`, and
  // whether its answer is `filed` or its record `declined`. Null for every
  // other task.
  answerCardQuestion(request) {
    try {
      const { path, text, line } = request;
      const source = text.split(/\r\n?|\n/)[line - 1];
      if (!this.answerCardIsQuestion(path, source)) return null;
      const answers = this.answerCardRows(text, line);
      const filed = this.answerCardIsFiled(path, answers);
      const declined = !filed && answers.length === 1 && taskAnswerReadRow(answers[0]).declined;
      return { title: keepMovingMarkRowTitle(source), filed, declined };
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

  answerCardRows(text, line) {
    const note = taskAnatomyNoteModel(text);
    return note.rows.filter((row) => row.role === "answer" && row.owner === line).map((row) => note.texts[row.lineIndex]);
  }

  // bob's state `filed`: one answer, whose record link reaches a note in the
  // question album.
  answerCardIsFiled(path, answers) {
    const link = answers.length === 1 && ANSWER_CARD_RECORD_LINK_RE.exec(answers[0]);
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

  // What the caller read of the task, to show before bob has answered. Empty
  // without it, or when the note is not as the caller says.
  answerCardSeen({ note, text, line }) {
    try {
      const answer = typeof text === "string" ? taskAnswerRead(text, line) : null;
      return answer ? { answer, filed: this.answerCardIsFiled(note || "", this.answerCardRows(text, line)) } : {};
    } catch (_error) {
      return {};
    }
  }

  answerCardOpen(request) {
    const { locator, title, note, error, openingKeys, decline = false, leaveNote = false } = request || {};
    if (typeof locator !== "string" || !locator.trim()) {
      return Promise.resolve({
        cancel: true, error: { ok: false, code: "invalid_locator", message: "No question was named." },
      });
    }
    // What a card that opens again after a failure offers too.
    const opened = decline || leaveNote ? { opened: Object.freeze({ decline, leaveNote }) } : null;
    const notes = (asked) => [answerCardNote(asked.locator)];
    return new Promise((resolve) => {
      new AnswerCardModal(this.app, {
        locator: locator.trim(),
        title,
        note,
        error,
        openingKeys,
        ...this.answerCardSeen(request),
        drafts: this.answerCardDrafts(),
        today: () => this.dayRibbonLocalToday(),
        ask: (asked) => this.answerCardRun({ ...asked, leaveNote }, true, notes(asked)),
        askDecline: decline ? (asked) => this.answerCardRun(asked, true, notes(asked), "decline") : null,
        onSettle: ({ filing, ...stopped }) => resolve(filing ? { filing: Object.freeze({ ...filing, ...opened }) } : stopped),
      }).open();
    });
  }

  // Files what a card settled with, or plans the note without a record. The
  // typed text is dropped only once it is on the task, so a card reopened after
  // a failure still holds it.
  async answerCardFile(filing, { fresh = false } = {}) {
    if (filing.declined) return this.answerCardDecline(filing, fresh);
    const leaveNote = Boolean(filing.opened?.leaveNote);
    const written = filing.form.files.map((file) => file.path);
    const request = { ...filing.request, locator: answerCardFilingLocator(filing), leaveNote };
    const reply = await this.answerCardRun(request, false, [filing.question.note, ...written]);
    if (!reply.ok) return reply;
    const { action, changed, question, form, note_edit: noteEdit = null } = reply.report;
    if (!noteEdit) this.answerCardApplied(filing);
    return { ok: true, action, changed, question, form, ...(leaveNote && { noteEdit }) };
  }

  // The change to the note that the card already planned, or a fresh plan for a
  // note that has moved on. bob writes nothing here.
  async answerCardDecline(filing, fresh) {
    let { question, noteEdit } = filing;
    if (fresh) {
      const reply = await this.answerCardRun(filing.request, true, [question.note], "decline");
      if (!reply.ok) return reply;
      ({ question, note_edit: noteEdit } = reply.report);
    }
    if (!noteEdit) this.answerCardApplied(filing);
    return { ok: true, action: noteEdit ? "declined" : "unchanged", changed: Boolean(noteEdit), question, noteEdit };
  }

  // The caller has made the filing's `noteEdit`, so nothing typed is at risk.
  answerCardApplied(filing) {
    const drafts = this.answerCardDrafts();
    drafts.delete(filing.locator);
    drafts.delete(answerCardFilingLocator(filing));
  }

  // Files, and after a failure opens the card again with the reason, until
  // the answer is filed or the card is cancelled. Resolves like `file` once it
  // is filed, else like a cancelled `open`.
  async answerCardFinish(filing, options) {
    const reply = await this.answerCardFile(filing, options);
    if (reply.ok) return reply;
    const asked = await this.answerCardAskAgain(filing, reply);
    return asked.filing ? this.answerCardFinish(asked.filing) : asked;
  }

  // Opens the card once more, with why the last try failed, what was typed and
  // the same choices.
  answerCardAskAgain(filing, reply) {
    const { question: { title, note }, opened } = filing;
    const locator = answerCardFilingLocator(filing);
    const drafts = this.answerCardDrafts();
    if (locator !== filing.locator && drafts.has(filing.locator)) {
      drafts.set(locator, drafts.get(filing.locator));
      drafts.delete(filing.locator);
    }
    return this.answerCardOpen({ locator, title, note, error: reply.message, ...opened });
  }

  // bob reads and writes files, so what an open editor still holds of `notes`
  // is saved first.
  async answerCardRun(request, dryRun, notes, verb = "file") {
    try {
      await this.answerCardSaveEditors(notes);
    } catch (_error) {
      return { ok: false, code: "save-failed", message: "Obsidian could not save the question's note, so bob would read old text." };
    }
    const declines = verb === "decline";
    return bobSpawnJson(answerCardArgs(request, dryRun, verb), declines ? answerCardDecodeDecline : answerCardDecode, {
      commandLabel: declines ? ANSWER_CARD_DECLINE_LABEL : ANSWER_CARD_LABEL,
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
