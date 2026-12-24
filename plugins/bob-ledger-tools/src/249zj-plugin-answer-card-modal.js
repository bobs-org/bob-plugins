// --- Answer Card: the dialog ------------------------------------------------
// Confirms a question's answer and root before the question closes. It shows
// bob's form, collects what is missing, and settles with a filing that the
// caller hands back to bob. It never touches a vault file itself. The parts
// that paint are in `249zk-plugin-answer-card-view.js`.
//
// Enter goes to the next thing that is missing, or settles when nothing is.
// Repeated keys and the chord that opened the card never count as an answer.

function answerCardModalBase() {
  // The bundle also loads in test environments without Obsidian's Modal.
  return typeof Modal === "function" ? Modal : class {};
}

class AnswerCardModal extends answerCardModalBase() {
  // `ask(request)` runs one dry run and resolves a decoded reply. `drafts` is
  // a Map of what was typed, by question, that outlives the card.
  constructor(app, options) {
    super(app);
    this.locator = options.locator;
    this.shownTitle = options.title || "";
    this.shownNote = options.note || "";
    this.openingError = options.error || "";
    this.ask = options.ask;
    this.drafts = options.drafts;
    this.today = options.today;
    this.onSettle = options.onSettle;
    this.heldKeys = new Set((options.openingKeys || []).map(answerCardKeyName));
    this.releaseHeldKey = (event) => this.heldKeys.delete(answerCardKeyName(event.key));
    this.report = null;
    this.checked = null;
    this.failure = null;
    this.advancing = false;
    this.settled = false;
    this.result = null;
    this.proseHandles = new Map();
  }

  onOpen() {
    this.buildShell();
    this.view = this.containerEl.ownerDocument?.defaultView || globalThis;
    this.view.addEventListener?.("keyup", this.releaseHeldKey, true);
    if (this.scope && typeof this.scope.register === "function") {
      this.keyScopeRef = this.scope.register(null, null, (event) => (this.handleKey(event) ? false : undefined));
    } else {
      this.contentEl.addEventListener("keydown", (event) => this.handleKey(event), true);
    }
    this.contentEl.focus();
    this.loading = this.load();
  }

  // The first form, and every form after something on it changed in the vault.
  async load(changed = "") {
    this.setBusy(true);
    const reply = await this.ask({ locator: this.locator });
    if (this.settled) return;
    this.setBusy(false);
    if (!reply.ok) {
      this.failure = reply;
      this.say(reply.message);
      this.paintFooter();
      this.confirmButton.focus();
      return;
    }
    const message = this.report ? changed : this.openingError;
    this.failure = null;
    this.adopt(reply.report);
    this.say(message);
    const need = this.need();
    if (need) this.focusField(need);
    else this.confirmButton.focus();
    // Almost every close is read, then Enter: have bob's verdict ready.
    if (!need) this.check();
  }

  adopt(report) {
    const { form, question } = report;
    const draft = this.report ? this.draft() : this.drafts.get(question.locator);
    this.report = report;
    this.checked = null;
    this.loadedAnswer = (form.answer && form.answer.text) || "";
    this.loadedRoot = answerCardRootChoice(form.root);
    this.values = {
      answer: this.loadedAnswer,
      details: [],
      root: this.loadedRoot,
      title: "",
    };
    this.answerMoved = false;
    if (draft) this.restore(draft);
    this.titleTakenBy = form.record.taken_by;
    this.rootSettled = this.values.root;
    this.paintForm();
  }

  // Only what differs from bob's form is a draft.
  draft() {
    const { answer, details, root, title } = this.values;
    const typed = details.filter((detail) => detail.trim());
    const draft = {
      digest: answerCardDigest(this.report),
      answer: answer === this.loadedAnswer ? null : answer,
      details: typed,
      root: root.link === this.loadedRoot.link && root.query === this.loadedRoot.query ? null : root,
      title,
    };
    const empty = draft.answer === null && !typed.length && !draft.root && !title;
    return empty ? null : draft;
  }

  restore(draft) {
    const { values } = this;
    if (draft.answer !== null && draft.answer !== this.loadedAnswer) {
      values.answer = draft.answer;
      this.answerMoved = Boolean(this.loadedAnswer) && draft.digest !== answerCardDigest(this.report);
    }
    values.details = draft.details.slice();
    values.title = draft.title;
    if (draft.root) {
      // A root that is closed or gone by now stays as text, for another pick.
      const { link, query } = draft.root;
      const root = answerCardRoots(this.report.form).find((item) => item.link === link);
      values.root = root ? answerCardRootChoice(root) : { link: null, query };
    }
  }

  // ------------------------------------------------------------------ bob

  request() {
    const { answer, details, root, title } = this.values;
    const { form } = this.report;
    const text = answer.trim();
    // An answer that stays on the task keeps its time and its author. When
    // the task and the record differ, bob wants to be told which one stays.
    const stays = text === this.loadedAnswer.trim() && !form.difference;
    return {
      locator: this.report.question.locator,
      expect: answerCardDigest(this.report),
      answer: stays ? "" : text,
      details: details.map((detail) => detail.trim()).filter(Boolean),
      // bob keeps a stored root that it would refuse from a caller, so the
      // root it chose itself is never sent back.
      root: root.link === form.root?.link ? "" : root.link || "",
      title: this.asksTitle() ? title.trim() : "",
    };
  }

  asksTitle() {
    return this.report.form.record.action === "create" && Boolean(this.titleTakenBy || this.values.title.trim());
  }

  // The first field with nothing in it. bob is not asked: leaving out a
  // cleared answer would make it file the one on the task.
  need() {
    const { answer, root, title } = this.values;
    if (!answer.trim()) return "answer";
    if (!root.link) return "root";
    return this.asksTitle() && !title.trim() ? "title" : null;
  }

  // bob's verdict on what the card holds now. The same question is asked once.
  check() {
    const request = this.request();
    const key = JSON.stringify(request);
    if (this.checked && this.checked.key === key) return this.checked;
    const checked = { key, request, reply: this.ask(request) };
    this.checked = checked;
    // A failure is not a verdict: the next Enter asks again.
    void checked.reply.then((reply) => {
      if (!reply.ok && this.checked === checked) this.checked = null;
    });
    return checked;
  }

  async advance() {
    if (this.advancing || this.settled) return;
    if (this.failure && !this.report) {
      this.say("");
      this.loading = this.load();
      return;
    }
    if (!this.report) return;
    const need = this.need();
    if (need) {
      this.say(this.focusedField() === need ? ANSWER_CARD_NEEDS[need] : "", need);
      this.focusField(need);
      return;
    }
    this.advancing = true;
    this.setBusy(true);
    const { key, request, reply: pending } = this.check();
    const reply = await pending;
    this.advancing = false;
    if (this.settled) return;
    this.setBusy(false);
    // Typing while bob was thinking withdraws the Enter.
    if (JSON.stringify(this.request()) !== key) return;
    if (!reply.ok) {
      if (reply.code === "digest_mismatch") {
        this.loading = this.load("The answer on the task just changed. Read it again.");
        return;
      }
      const field = ANSWER_CARD_FIELD_OF[reply.code];
      // A root bob offered and now refuses was moved or closed since.
      if (field === "root") this.loading = this.load(reply.message);
      else this.refuse(field, reply.message);
      return;
    }
    const { form, question } = reply.report;
    if (!request.root && form.root?.link !== this.loadedRoot.link) {
      // The task or its project moved, and the card still names the old root.
      this.loading = this.load("The question's root just changed. Check it again.");
      return;
    }
    if (!form.ready) {
      const field = ANSWER_CARD_FIELD_OF[form.missing[0]];
      this.titleTakenBy = form.record.taken_by;
      this.paintTitle();
      this.refuse(field, field === "title" && request.title
        ? `${this.titleTakenBy} is another note too. Try a different title.`
        : ANSWER_CARD_NEEDS[field] || "bob needs more before it can file this answer.");
      return;
    }
    this.result = { filing: Object.freeze({ locator: question.locator, request: Object.freeze(request), question, form }) };
    this.close();
  }

  refuse(field, message) {
    this.say(message, field);
    if (field) this.focusField(field);
    else this.confirmButton.focus();
  }

  // ----------------------------------------------------------------- keys

  // Obsidian binds Escape to this method.
  onEscapeKey(event) {
    this.handleKey(event);
    return false;
  }

  // True when the card used the key. Everything else is typing.
  handleKey(event) {
    if (this.settled || event.defaultPrevented) return false;
    if (event.isComposing || event.keyCode === 229) return false;
    const used = this.dispatchKey(event);
    if (used) bobCardConsume(event);
    return used;
  }

  dispatchKey(event) {
    const { key } = event;
    const name = answerCardKeyName(key);
    // A held key repeats. A fresh press means it was let go meanwhile.
    if (this.heldKeys.has(name)) {
      if (event.repeat) return true;
      this.heldKeys.delete(name);
    }
    const field = this.fieldOf(event.target);
    if (field && this.proseKey(event)) return true;
    const close = bobCardCloseKey(event);
    if (close && !(close === "q" && field)) {
      if (!event.repeat) this.backOut(event);
      return true;
    }
    const chord = event.ctrlKey || event.metaKey || event.altKey;
    if (key === "Enter") {
      if (!event.repeat && !chord) this.enter(event, field);
      return true;
    }
    if (key === "Tab" && !chord) {
      this.tab(event.shiftKey ? -1 : 1, field, event.target);
      return true;
    }
    if (field === "root") return this.rootKey(event);
    if (field === "detail" && key === "Backspace" && !event.repeat) return this.dropDetail(event.target);
    return false;
  }

  enter(event, field) {
    if (event.shiftKey) {
      if (this.report) this.addDetail();
      return;
    }
    if (field === "root" && this.takeRootRow()) return;
    const action = this.actions.get(event.target);
    if (action) action();
    else void this.advance();
  }

  // One layer at a time: the link list, the root list, then the card.
  backOut(event) {
    for (const handle of this.proseHandles.values()) {
      if (handle.backOut?.(event) === true) return;
    }
    if (this.rootList && this.rootList.asked) {
      this.setRoot(this.rootSettled);
      return;
    }
    this.close();
  }

  tab(step, field, target) {
    if (field === "root") {
      // Tab takes the highlighted row for text that names no root yet.
      if (this.rootList && this.values.root.query.trim()) this.takeRootRow();
      this.closeRootList();
    }
    const stops = this.stops();
    if (!stops.length) return;
    const at = stops.indexOf(target);
    const next = at < 0 ? (step > 0 ? 0 : stops.length - 1) : (at + step + stops.length) % stops.length;
    this.focusStop(stops[next]);
  }

  // ---------------------------------------------------------------- close

  onClose() {
    this.settled = true;
    this.view?.removeEventListener?.("keyup", this.releaseHeldKey, true);
    if (this.keyScopeRef) this.scope.unregister(this.keyScopeRef);
    for (const handle of this.proseHandles.values()) handle.detach?.();
    this.proseHandles.clear();
    if (this.report) {
      // Kept after a confirm too: a later card may still be cancelled.
      const { locator } = this.report.question;
      const draft = this.draft();
      if (draft) this.drafts.set(locator, draft);
      else this.drafts.delete(locator);
    }
    this.contentEl.empty();
    this.onSettle(this.result || { cancel: true, error: this.failure });
  }
}

// What the root field holds. `link` is null while its text names no root.
function answerCardRootChoice(root) {
  return root ? { link: root.link, query: root.title } : { link: null, query: "" };
}

function answerCardKeyName(key) {
  const name = String(key || "").toLowerCase();
  return name === "ctrl" ? "control" : name;
}
