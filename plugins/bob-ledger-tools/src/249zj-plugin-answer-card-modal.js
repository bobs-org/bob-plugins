// --- Answer Card: the dialog ------------------------------------------------
// Confirms a question's answer and root before the question closes. It shows
// the answer at once and bob's form when it arrives, collects what is missing,
// and settles with a filing that the caller hands back to bob. It never touches
// a vault file itself. The parts that paint are in
// `249zk-plugin-answer-card-view.js`.
//
// Enter goes to the next thing that is missing, or settles when nothing is.
// Ctrl+D settles without a record, when the caller offers that. Repeated keys
// and the chord that opened the card never count as an answer, and neither key
// accepts an answer the card has not shown.

function answerCardModalBase() {
  // The bundle also loads in test environments without Obsidian's Modal.
  return typeof Modal === "function" ? Modal : class {};
}

class AnswerCardModal extends answerCardModalBase() {
  // `ask(request)` runs one dry run and resolves a decoded reply, and
  // `askDecline(request)` does the same for closing without a record; without
  // it the card doesn't offer that. `answer` is what the note says, to show
  // until bob replies, and `filed` whether it has a record. `drafts` is a Map
  // of what was typed, by question, that outlives the card.
  constructor(app, options) {
    super(app);
    this.locator = options.locator;
    this.shownTitle = options.title || "";
    this.shownNote = options.note || "";
    this.openingAnswer = options.answer || null;
    this.openingError = options.error || "";
    this.ask = options.ask;
    this.askDecline = options.askDecline || null;
    this.drafts = options.drafts;
    this.today = options.today;
    this.onSettle = options.onSettle;
    this.heldKeys = new Set((options.openingKeys || []).map(answerCardKeyName));
    this.releaseHeldKey = (event) => this.heldKeys.delete(answerCardKeyName(event.key));
    this.recordHeld = Boolean(options.filed);
    this.report = null;
    this.values = null;
    this.shown = answerCardShown(null);
    this.checked = null;
    this.failure = null;
    // The load that is still out, and the key press that waits for bob.
    this.asked = null;
    this.turn = null;
    // Somebody typed, clicked or moved, so the focus is theirs.
    this.steered = false;
    this.settled = false;
    this.result = null;
    this.proseHandles = new Map();
  }

  // Obsidian focuses the first field once `onOpen` is done.
  open() {
    super.open();
    if (this.values && !this.settled) this.focusNext();
  }

  onOpen() {
    this.buildShell();
    this.contentEl.addEventListener("mousedown", () => { this.steered = true; });
    this.view = this.containerEl.ownerDocument?.defaultView || globalThis;
    this.view.addEventListener?.("keyup", this.releaseHeldKey, true);
    if (this.scope && typeof this.scope.register === "function") {
      this.keyScopeRef = this.scope.register(null, null, (event) => (this.handleKey(event) ? false : undefined));
    } else {
      this.contentEl.addEventListener("keydown", (event) => this.handleKey(event), true);
    }
    if (this.openingAnswer) {
      this.showAnswer(answerCardShown(this.openingAnswer), this.drafts.get(this.locator));
      this.say(this.openingError);
      this.asked = this.painted();
      this.paintProgress();
      this.loading = this.asked.then(() => this.load());
    } else {
      this.contentEl.focus();
      this.loading = this.load();
    }
  }

  // Resolves once the card is on screen. Starting bob holds Obsidian up for
  // about 20 ms, so the answer goes first. A hidden window paints no frames.
  painted() {
    const { view } = this;
    if (typeof view.requestAnimationFrame !== "function") return Promise.resolve();
    return new Promise((resolve) => {
      view.requestAnimationFrame(() => view.setTimeout(resolve, 0));
      view.setTimeout(resolve, 100);
    });
  }

  // The first form, and every form after something on it changed in the vault.
  async load(changed = "") {
    if (this.settled) return;
    const asked = this.ask({ locator: this.locator });
    this.asked = asked;
    this.failure = null;
    this.paintProgress();
    const reply = await asked;
    // A newer load replaces this one.
    if (this.settled || this.asked !== asked) return;
    this.asked = null;
    const first = !this.report;
    const seeded = Boolean(this.values);
    const resting = !first || !this.steered;
    const eager = this.turn?.kind === "form";
    if (eager) this.turn = null;
    if (!reply.ok) {
      this.failure = reply;
      this.say(reply.message);
      this.paintProgress();
      if (resting) this.confirmButton.focus();
      return;
    }
    const unread = this.adopt(reply.report);
    this.paintProgress();
    if (!first) this.say(changed);
    else if (unread) this.say(unread === "answer" ? ANSWER_CARD_ANSWER_MOVED : "");
    else if (!seeded) this.say(this.openingError);
    if (resting) this.focusNext();
    if (eager && !unread) void this.advance();
    // Almost every close is read, then Enter: have bob's verdict ready.
    else if (!this.need()) this.check();
  }

  // What the note says, before bob has said anything.
  showAnswer(answer, draft) {
    this.shown = answer;
    this.loadedAnswer = answer.text;
    this.loadedRoot = answerCardRootChoice(null);
    this.values = { answer: answer.text, details: [], root: this.loadedRoot, title: "" };
    this.answerMoved = false;
    this.base = { digest: null, base: answer.text };
    if (draft) this.restore(draft);
    this.rootSettled = this.values.root;
    this.paintForm();
  }

  // Takes bob's form. Untouched fields follow it; typed ones stay. Returns what
  // on it has not been read, when the card already showed an answer: a new
  // `answer`, a `difference` with the record, or an earlier `draft`.
  adopt(report) {
    const { form, question } = report;
    const before = this.values && !this.report ? this.shown : null;
    const typed = this.values ? this.draft() : null;
    // A caller's own name for the question didn't find a draft under bob's.
    const late = !typed && !this.report && (question.locator !== this.locator || !before)
      ? this.drafts.get(question.locator) : null;
    const kept = typed || late;
    this.report = report;
    this.checked = null;
    this.shown = answerCardShown(form.answer);
    this.loadedAnswer = this.shown.text;
    this.loadedRoot = answerCardRootChoice(form.root);
    this.recordHeld = form.record.action !== "create";
    this.values = {
      answer: this.loadedAnswer,
      details: [],
      root: this.loadedRoot,
      title: "",
    };
    this.answerMoved = false;
    if (kept) this.restore(kept);
    this.titleTakenBy = form.record.taken_by;
    this.rootSettled = this.values.root;
    this.paintForm();
    // A ready form of an unchanged card is bob's verdict on it.
    if (form.ready && !kept) this.checked = this.verdict(Promise.resolve({ ok: true, report }));
    if (!before) return null;
    if (form.difference) return "difference";
    if (!answerCardSame(before, this.shown)) return "answer";
    return late ? "draft" : null;
  }

  // Only what differs from bob's form is a draft. `digest` and `base` say
  // which answer it was typed over.
  draft() {
    const { answer, details, root, title } = this.values;
    const typed = details.filter((detail) => detail.trim());
    const draft = {
      ...(this.report ? { digest: answerCardDigest(this.report), base: this.loadedAnswer } : this.base),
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
      const { digest, base } = draft;
      values.answer = draft.answer;
      if (this.report) {
        const same = digest ? digest === answerCardDigest(this.report) : base === this.loadedAnswer;
        this.answerMoved = Boolean(this.loadedAnswer) && !same;
      } else {
        this.base = { digest, base };
      }
    }
    values.details = draft.details.slice();
    values.title = draft.title;
    if (draft.root) {
      // A root that is closed or gone by now stays as text, for another pick.
      const { link, query } = draft.root;
      const root = this.report && answerCardRoots(this.report.form).find((item) => item.link === link);
      if (root) values.root = answerCardRootChoice(root);
      else values.root = this.report ? { link: null, query } : draft.root;
    }
  }

  // ------------------------------------------------------------------ bob

  // The typed answer, or nothing when it is still the one on the task: that
  // one keeps its time and its author.
  typedAnswer() {
    const text = this.values.answer.trim();
    return text === this.loadedAnswer.trim() ? "" : text;
  }

  typedDetails() {
    return this.values.details.map((detail) => detail.trim()).filter(Boolean);
  }

  request() {
    const { answer, root, title } = this.values;
    const { form } = this.report;
    return {
      locator: this.report.question.locator,
      expect: answerCardDigest(this.report),
      // When the task and the record differ, bob wants to be told which stays.
      answer: form.difference ? answer.trim() : this.typedAnswer(),
      details: this.typedDetails(),
      // bob keeps a stored root that it would refuse from a caller, so the
      // root it chose itself is never sent back.
      root: root.link === form.root?.link ? "" : root.link || "",
      title: this.asksTitle() ? title.trim() : "",
    };
  }

  asksTitle() {
    return Boolean(this.report) && this.report.form.record.action === "create" && Boolean(this.titleTakenBy || this.values.title.trim());
  }

  // The first field with nothing in it. bob is not asked: leaving out a
  // cleared answer would make it file the one on the task. Until its form is
  // there, only the answer can be known to be missing.
  need() {
    const { answer, root, title } = this.values;
    if (!answer.trim()) return "answer";
    if (!this.report) return null;
    if (!root.link) return "root";
    return this.asksTitle() && !title.trim() ? "title" : null;
  }

  // bob's reply to what the card holds now, by the question it answers.
  verdict(reply) {
    const request = this.request();
    return { key: JSON.stringify(request), request, reply };
  }

  // bob's verdict on what the card holds now. The same question is asked once.
  check() {
    const request = this.request();
    if (this.checked && this.checked.key === JSON.stringify(request)) return this.checked;
    const checked = this.verdict(this.ask(request));
    this.checked = checked;
    // A failure is not a verdict: the next Enter asks again.
    void checked.reply.then((reply) => {
      if (!reply.ok && this.checked === checked) this.checked = null;
    });
    return checked;
  }

  // Something on the card was edited: a key press that waits for bob is
  // withdrawn, and bob is asked again once typing rests.
  touch() {
    this.steered = true;
    if (this.turn) {
      this.turn = null;
      this.paintProgress();
    }
    clearTimeout(this.pause);
    this.pause = setTimeout(() => {
      if (!this.settled && this.report && !this.asked && !this.need()) this.check();
    }, ANSWER_CARD_PAUSE_MS);
  }

  // The last key pressed is the one that counts. `then` gets bob's reply,
  // unless another key, an edit or the end of the card came first.
  async waitFor(kind, reply, then) {
    const turn = { kind };
    this.turn = turn;
    this.paintProgress();
    const said = await reply;
    if (this.settled || this.turn !== turn) return;
    this.turn = null;
    this.paintProgress();
    then(said);
  }

  async advance() {
    if (this.settled || this.turn?.kind === "file") return;
    if (this.failure && !this.report) {
      this.say("");
      this.loading = this.load();
      return;
    }
    // Nothing is on the card yet, so there is nothing to say yes to.
    if (!this.values) return;
    const need = this.need();
    if (need) {
      this.say(this.focusedField() === need ? ANSWER_CARD_NEEDS[need] : "", need);
      this.focusField(need);
      return;
    }
    // What just changed is on its way to the card, to be read first.
    if (this.report && this.asked) return;
    if (!this.report) {
      // `load` goes on from here, if its form says what the card shows.
      this.turn = { kind: "form" };
      this.paintProgress();
      return;
    }
    const { key, request, reply } = this.check();
    await this.waitFor("file", reply, (said) => {
      // Text can change without an input event, as when a link completes.
      if (JSON.stringify(this.request()) === key) this.judge(request, said);
    });
  }

  judge(request, reply) {
    if (!reply.ok) {
      if (reply.code === "digest_mismatch") {
        this.loading = this.load(ANSWER_CARD_ANSWER_MOVED);
        return;
      }
      const field = ANSWER_CARD_FIELD_OF[reply.code];
      // A root bob offered and now refuses was moved or closed since.
      if (field === "root") this.loading = this.load(reply.message);
      else this.refuse(field, reply.message);
      return;
    }
    const { form, question, guard, id_edit: idEdit } = reply.report;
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
    // The guard makes bob refuse another root or record than the ones here.
    this.settle({
      request: Object.freeze(guard ? { ...request, guard } : request), question, form, ...(idEdit && { idEdit }),
    });
  }

  settle(filing) {
    this.result = { filing: Object.freeze({ locator: filing.question.locator, ...filing }) };
    this.close();
  }

  refuse(field, message) {
    this.say(message, field);
    if (field) this.focusField(field);
    else this.confirmButton.focus();
  }

  // ----------------------------------------------------- without a record

  // Closes without a record. bob plans the change to the note, and nothing is
  // written here. It works before the form arrives and after it failed.
  async decline() {
    if (this.settled || this.turn?.kind === "decline") return;
    if (this.recordHeld) {
      const path = this.report?.form.record.path;
      this.say(`This question already has a record${path ? `, ${path}` : ""}. Press Enter to close it.`);
      return;
    }
    const typed = this.values ? this.values.answer.trim() : "";
    if (!typed && this.shown.text) {
      this.say("Bob can't clear an answer. Write another one, or keep the question open.", "answer");
      this.focusField("answer");
      return;
    }
    const { report, shown } = this;
    const holds = () => JSON.stringify(this.values && [this.values.answer, this.values.details]);
    const held = holds();
    const request = {
      locator: report?.question.locator || this.locator,
      expect: report ? answerCardDigest(report) : "",
      answer: this.values ? this.typedAnswer() : "",
      details: this.values ? this.typedDetails() : [],
    };
    await this.waitFor("decline", this.askDecline(request), (reply) => {
      if (held !== holds()) return;
      if (!reply.ok) {
        if (reply.code === "digest_mismatch") {
          this.loading = this.load(ANSWER_CARD_ANSWER_MOVED);
          return;
        }
        if (reply.code === "answer_filed") {
          this.recordHeld = true;
          this.paintProgress();
        }
        this.refuse(ANSWER_CARD_FIELD_OF[reply.code], reply.message);
        return;
      }
      const { question, note_edit: noteEdit } = reply.report;
      const found = answerCardShown(question.answer);
      if (!answerCardSame(found, shown)) {
        this.showChanged(question, found);
        return;
      }
      // With the digest, a later plan refuses an answer that changed since.
      this.settle({ request: Object.freeze({ ...request, expect: answerCardDigest(reply.report) }), question, declined: true, noteEdit });
    });
  }

  // The task holds another answer than the card showed when Ctrl+D was
  // pressed. It goes on the card, to be read first.
  showChanged(question, answer) {
    if (this.report) {
      this.loading = this.load(ANSWER_CARD_ANSWER_MOVED);
      return;
    }
    this.shownTitle = question.title;
    this.shownNote = question.note;
    this.showAnswer(answer, this.values ? this.draft() : this.drafts.get(this.locator));
    this.answerMoved = Boolean(answer.text) && this.values.answer !== answer.text;
    this.buildChoices();
    this.say(ANSWER_CARD_ANSWER_MOVED);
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
    if (this.askDecline && name === "d" && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      if (!event.repeat) void this.decline();
      return true;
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
    if (!chord && key !== "Shift") this.steered = true;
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
      this.steered = true;
      if (this.values) this.addDetail();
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
    clearTimeout(this.pause);
    this.view?.removeEventListener?.("keyup", this.releaseHeldKey, true);
    if (this.keyScopeRef) this.scope.unregister(this.keyScopeRef);
    for (const handle of this.proseHandles.values()) handle.detach?.();
    this.proseHandles.clear();
    if (this.values) {
      // Kept after a confirm too: a later card may still be cancelled. bob's
      // own name for the question wins over the one the caller used.
      const locator = this.report?.question.locator || this.result?.filing.locator || this.locator;
      const draft = this.draft();
      this.drafts.delete(this.locator);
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
