// --- Answer Card: the question's note ---------------------------------------
// `api.answers.settle` ends what the card confirmed. bob writes the record and
// the notes around it, or only plans a close without a record. The change to
// the question's own note is made here, in the editor that shows it, so the
// gesture never waits for Obsidian to notice a file (bob-cli
// `docs/questions.md`, "A change Obsidian makes").
//
// The marker below tells `scripts/dev/bob-host-currency` (bob-cli) that a vault
// has the bundle that makes this change: bob-question-note-edit-v1

const ANSWER_CARD_AGREE_MS = 1000;
const ANSWER_CARD_AGREE_POLL_MS = 20;
// Asking on the card again would not help with these. The task stays open, and
// closing it once more finds a record that was already written.
const ANSWER_CARD_NOTE_STOPS = Object.freeze({
  note_changed: "The question's note changed at the same time. Close the question again.",
  panes_differ: "The question's note is open in two panes with different text. Close one of them, then close the question again.",
});
const answerCardNoteStop = (code) => ({ ok: false, code, message: ANSWER_CARD_NOTE_STOPS[code] });

function answerCardIndent(row) {
  return /^[\t ]*/.exec(row)[0].replace(/\t/g, "    ").length;
}

// Where bob's edit goes in a note's `text`: `{ from, to, insert }`, or null when
// the task and everything beneath it are not exactly the lines bob read. Only
// what differs is replaced, so a caret in the row stays where it is.
function answerCardPlaceEdit(text, { line, before, after }) {
  const rows = text.split("\n");
  const bare = (row) => row.replace(/\r$/, "");
  const start = line - 1;
  const end = start + before.length;
  if (!before.length || end > rows.length) return null;
  if (before.some((row, index) => bare(rows[start + index]) !== row)) return null;
  // A row added at the end belongs to the task too, and bob has not read it.
  const below = bare(rows[end] || "");
  if (below.trim() && answerCardIndent(below) > answerCardIndent(before[0])) return null;
  let from = rows.slice(0, start).reduce((sum, row) => sum + row.length + 1, 0);
  let old = bare(rows.slice(start, end).join("\n"));
  let insert = after.join(text.includes("\r\n") ? "\r\n" : "\n");
  const shorter = Math.min(old.length, insert.length);
  let head = 0;
  while (head < shorter && old[head] === insert[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && old.at(-1 - tail) === insert.at(-1 - tail)) tail += 1;
  from += head;
  old = old.slice(head, old.length - tail);
  insert = insert.slice(head, insert.length - tail);
  return { from, to: from + old.length, insert };
}

function answerCardPosition(text, offset) {
  const rows = text.slice(0, offset).split("\n");
  return { line: rows.length - 1, ch: rows.at(-1).length };
}

class BobLedgerToolsAnswerCardSettleMixin {
  // Resolves to `{ ok: true, action, question, note }` once the note has the
  // change, else like a cancelled `open`. `note` is `{ path, text, line }`: the
  // note as it is now, and the question's line in it, from 1.
  async answerCardSettle(filing) {
    const named = await this.answerCardSaveId(filing);
    const reply = named.ok ? await this.answerCardSettleNote(named.filing) : named;
    if (reply.ok) {
      this.answerCardApplied(filing);
      return reply;
    }
    if (ANSWER_CARD_NOTE_STOPS[reply.code]) return { cancel: true, error: reply };
    const asked = await this.answerCardAskAgain(named.ok ? named.filing : { ...filing, idEdit: null }, reply);
    return asked.filing ? this.answerCardSettle(asked.filing) : asked;
  }

  // The record will link to the question's block ID, so that is on disk before
  // bob writes. A note that has moved on is asked about once more.
  async answerCardSaveId(filing) {
    if (!filing.idEdit) return { ok: true, filing };
    const made = await this.answerCardMakeEdit(filing.idEdit, pomodoroThemeTrailingBlockId(filing.idEdit.after[0]));
    if (made.ok) return { ok: true, filing };
    if (made.code !== "note_changed") return made;
    const reply = await this.answerCardPlanAgain({ ...filing, idEdit: null });
    if (!reply.ok) return reply;
    const { question, id_edit: idEdit } = reply.report;
    const next = { ...filing, locator: question.locator, question, idEdit };
    const again = idEdit && await this.answerCardMakeEdit(idEdit, pomodoroThemeTrailingBlockId(idEdit.after[0]));
    return again && !again.ok ? again : { ok: true, filing: next };
  }

  async answerCardSettleNote(filing) {
    // Two texts of one note would leave bob's record without its link.
    if (!(await this.answerCardPanes(filing.question.note))) return answerCardNoteStop("panes_differ");
    const reply = await this.answerCardFile(filing);
    if (!reply.ok) return reply;
    const { action, question } = reply;
    let made = await this.answerCardMakeEdit(reply.noteEdit || question);
    if (made.code === "note_changed") {
      const edit = await this.answerCardEditAgain(filing);
      if (!edit.ok) return edit;
      made = await this.answerCardMakeEdit(edit.noteEdit || edit.question);
    }
    return made.ok ? { ok: true, action, question, note: made.note } : made;
  }

  // The same change to a note that has moved on. The record is there by now, so
  // nothing is left to write, unless the root or the record changed as well.
  async answerCardEditAgain(filing) {
    if (filing.declined) return this.answerCardFile(filing, { fresh: true });
    const reply = await this.answerCardPlanAgain(filing);
    if (!reply.ok) return reply;
    const { form, question, note_edit: noteEdit } = reply.report;
    const same = form.ready && !form.files.length && form.root?.link === filing.form.root?.link;
    return same ? { ok: true, question, noteEdit }
      : { ok: false, code: "form_changed", message: ANSWER_CARD_REFUSALS.form_changed };
  }

  // One more dry run of the filing. Its guard goes: it stands for a question
  // whose record was not written yet.
  answerCardPlanAgain(filing) {
    const request = { ...filing.request, locator: answerCardFilingLocator(filing), guard: "", leaveNote: true };
    return this.answerCardRun(request, true, [filing.question.note]);
  }

  // Every editor on screen that shows the note, the active one first, once they
  // agree on its text. Null when they don't. A pane in Reading view hides an
  // editor that lags behind and is never saved, so it doesn't count.
  async answerCardPanes(path) {
    const { workspace } = this.app;
    const until = Date.now() + ANSWER_CARD_AGREE_MS;
    for (;;) {
      const active = workspace.getActiveViewOfType?.(MarkdownView);
      const views = [active, ...workspace.getLeavesOfType("markdown").map((leaf) => leaf.view)].filter((view, index, all) =>
        view?.file?.path === path && view.editor && view.getMode?.() !== "preview" && all.indexOf(view) === index);
      if (new Set(views.map((view) => view.editor.getValue())).size < 2) return views;
      if (Date.now() >= until) return null;
      await new Promise((resolve) => setTimeout(resolve, ANSWER_CARD_AGREE_POLL_MS));
    }
  }

  // Makes one of bob's note edits and saves the note. An edit without lines,
  // such as bob's `question`, only reads it. `newId` must be free in the note.
  async answerCardMakeEdit({ path, note = path, line, before = [], after = [] }, newId = "") {
    const { vault } = this.app;
    const views = await this.answerCardPanes(note);
    if (!views) return answerCardNoteStop("panes_differ");
    const file = vault.getAbstractFileByPath(note);
    if (!file) return answerCardNoteStop("note_changed");
    const made = (text) => ({ ok: true, note: { path: note, text, line } });
    const place = (text) => {
      const taken = newId && text.split(/\r?\n/).some((row) => pomodoroThemeTrailingBlockId(row) === newId);
      return taken ? null : answerCardPlaceEdit(text, { line, before, after });
    };
    const [view] = views;
    try {
      if (!before.length) return made(view ? view.editor.getValue() : await vault.read(file));
      if (!view) {
        let next = null;
        await vault.process(file, (text) => {
          const edit = place(text);
          next = edit && text.slice(0, edit.from) + edit.insert + text.slice(edit.to);
          return next ?? text;
        });
        return next === null ? answerCardNoteStop("note_changed") : made(next);
      }
      const text = view.editor.getValue();
      const edit = place(text);
      if (!edit) return answerCardNoteStop("note_changed");
      view.editor.replaceRange(edit.insert, answerCardPosition(text, edit.from), answerCardPosition(text, edit.to));
      const now = view.editor.getValue();
      await this.answerCardSaveView(view, file);
      return made(now);
    } catch (_error) {
      return { ok: false, code: "save-failed", message: "Obsidian could not save the question's note." };
    }
  }

  // `save` does nothing while an earlier save still runs, so the file is read
  // back: bob and the other panes go by it.
  async answerCardSaveView(view, file) {
    const plain = (text) => text.replace(/\r\n/g, "\n");
    for (let turn = 0; turn < 2; turn += 1) {
      await view.save();
      if (plain(await this.app.vault.read(file)) === plain(view.editor.getValue())) return;
    }
    throw new Error("the note was not saved");
  }
}
