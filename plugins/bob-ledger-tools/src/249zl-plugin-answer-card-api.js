// --- Answer Card API --------------------------------------------------------
// `api.answers` v1. `open` asks, `file` writes; the caller decides what runs
// between them (bob-plugins `docs/develop/plugin-apis.md`, "Answer Card v1").

// The note a locator names: `note:id`, `[[note#^id]]`, `path#^id`, `path@hash`.
function answerCardNote(locator) {
  return locator.replace(/^\[\[/, "").split(/[#@:]/)[0];
}

class BobLedgerToolsAnswerCardMixin {
  answerCardApi() {
    return Object.freeze({
      version: 1,
      open: (request) => this.answerCardOpen(request),
      file: (filing) => this.answerCardFile(filing),
    });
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
