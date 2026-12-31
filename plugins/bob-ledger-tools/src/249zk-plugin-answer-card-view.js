// --- Answer Card: what is on it ---------------------------------------------
// The painting half of `AnswerCardModal`. The fields are built once and stay,
// so the caret, undo and an open `[[` list survive every update.

let answerCardSerial = 0;

function answerCardProseApi(app) {
  const prose = app?.plugins?.plugins?.["bob-navigation-hotkeys"]?.api?.proseField;
  return prose && Number(prose.version) >= 1 && typeof prose.attach === "function" ? prose : null;
}

Object.assign(AnswerCardModal.prototype, {
  buildShell() {
    const { contentEl, modalEl } = this;
    const id = `bob-answer-card-${(answerCardSerial += 1)}`;
    this.id = id;
    this.actions = new Map();
    this.fields = new Map();
    contentEl.empty();
    modalEl.addClass("bob-answer-modal");
    contentEl.addClass("bob-answer-card");
    contentEl.setAttribute("tabindex", "-1");
    modalEl.setAttribute("role", "dialog");
    modalEl.setAttribute("aria-modal", "true");
    modalEl.setAttribute("aria-labelledby", `${id}-kicker ${id}-question`);

    const header = contentEl.createDiv({ cls: "bob-answer-header" });
    this.kickerEl = header.createDiv({ cls: "bob-answer-kicker", attr: { id: `${id}-kicker` } });
    this.questionEl = header.createDiv({ cls: "bob-answer-title", attr: { id: `${id}-question` } });
    this.paintHeader(this.shownTitle, this.shownNote);

    this.formEl = contentEl.createDiv({ cls: "bob-answer-form" });
    this.formEl.hidden = true;
    this.buildAnswer(this.formEl);
    this.buildRoot(this.formEl);
    this.buildTitle(this.formEl);
    this.updateEl = this.formEl.createDiv({ cls: "bob-answer-hint bob-answer-update" });

    this.messageEl = contentEl.createDiv({
      cls: "bob-answer-message", attr: { id: `${id}-message`, role: "alert" },
    });
    const footer = contentEl.createDiv({ cls: "bob-answer-footer" });
    this.keepButton = this.buildButton(footer, "bob-answer-keep", "esc", "keep open", () => this.close());
    this.declineButton = this.buildButton(footer, "bob-answer-decline", "⌃D", "close, no record", () => void this.decline());
    this.declineButton.setAttribute("aria-keyshortcuts", "Control+D");
    this.confirmButton = this.buildButton(footer, "bob-answer-confirm", "↵", "answer and close", () => void this.advance());
    this.paintProgress();
  },

  buildButton(parent, cls, key, text, action) {
    const button = parent.createEl("button", { cls: `bob-answer-button ${cls}`, attr: { type: "button" } });
    button.createSpan({ cls: "bob-answer-key", text: key, attr: { "aria-hidden": "true" } });
    button.labelEl = button.createSpan({ cls: "bob-answer-button-text", text });
    button.addEventListener("click", action);
    this.actions.set(button, action);
    return button;
  },

  paintHeader(title, note) {
    this.kickerEl.setText(note ? `QUESTION · ${note}` : "QUESTION");
    this.questionEl.setText(title);
  },

  // What depends on bob: whether a reply is due, and what the keys do now.
  paintProgress() {
    const busy = Boolean(this.asked || this.turn);
    this.contentEl.setAttribute("aria-busy", String(busy));
    this.contentEl.classList.toggle("is-busy", busy);
    this.confirmButton.labelEl.setText(this.failure && !this.report ? "try again" : "answer and close");
    this.declineButton.hidden = !this.askDecline || this.recordHeld;
    // There is nothing to pick a root from until the form is there.
    const root = this.fields.get("root");
    root.readOnly = !this.report;
    root.setAttribute("placeholder", this.report ? "Pick an area or a project" : this.failure ? "Not known yet" : "Looking it up…");
  },

  // One message at a time, tied to the field it is about.
  say(message, field = null) {
    this.messageEl.setText(message || "");
    this.messageEl.hidden = !message;
    this.messageField = message ? field : null;
    this.describeFields();
  },

  // Without a message of its own, the root field is described by the line
  // that says why bob found no root.
  describeFields() {
    for (const [name, el] of this.fields) {
      const about = name === this.messageField;
      const line = about ? "message" : name === "root" && !this.problemEl.hidden ? "problem" : null;
      if (about) el.setAttribute("aria-invalid", "true");
      else el.removeAttribute("aria-invalid");
      if (line) el.setAttribute("aria-describedby", `${this.id}-${line}`);
      else el.removeAttribute("aria-describedby");
    }
  },

  // The form, or the answer alone while there is no form yet. Text that is on
  // the card already is left alone, with its caret and its open link list.
  paintForm() {
    const { question, form } = this.report || {};
    this.paintHeader(question ? question.title : this.shownTitle, question ? question.note : this.shownNote);
    this.formEl.hidden = false;
    this.setFieldText("answer", this.values.answer);
    this.paintDetails();
    this.buildChoices();
    this.paintAnswerFacts();
    this.paintHeldDetails();
    this.setRoot(this.values.root);
    this.setFieldText("title", this.values.title);
    this.fields.get("title").setAttribute("placeholder", form ? form.record.title : "");
    this.paintTitle();
    this.updateEl.hidden = form?.record.action !== "update";
    this.updateEl.setText(this.updateEl.hidden ? "" : `Updates its record, ${form.record.path}`);
    this.paintProgress();
  },

  // -------------------------------------------------------------- fields

  buildLabel(parent, name, text) {
    return parent.createEl("label", {
      cls: "bob-answer-label", text, attr: { for: `${this.id}-${name}`, id: `${this.id}-${name}-label` },
    });
  },

  // Registers a text control and keeps `values` in step with it.
  field(name, el, onInput) {
    el.setAttribute("id", `${this.id}-${name}`);
    el.addEventListener("input", () => {
      this.say("");
      onInput(el.value);
      this.touch();
    });
    this.fields.set(name, el);
    return el;
  },

  setFieldText(name, text) {
    const el = this.fields.get(name);
    if (el.value !== text) el.value = text;
    if (el.tagName === "TEXTAREA") bobSoftLineAutosize(el);
  },

  fieldOf(target) {
    if (!target) return null;
    if ((this.detailInputs || []).includes(target)) return "detail";
    for (const [name, el] of this.fields) if (el === target) return name;
    return null;
  },

  focusedField() {
    return this.fieldOf(this.contentEl.ownerDocument?.activeElement || globalThis.document?.activeElement);
  },

  // What is missing, else the button.
  focusNext() {
    const need = this.need();
    if (need) this.focusField(need);
    else this.confirmButton.focus();
  },

  focusField(name) {
    this.focusStop(this.fields.get(name));
  },

  // Text that is already there is selected in a one-line field, so typing
  // replaces it. An answer is edited, not replaced: the caret goes to its end.
  focusStop(el) {
    el.focus();
    if (el.tagName === "INPUT") el.select?.();
    else if (el.tagName === "TEXTAREA") el.setSelectionRange?.(el.value.length, el.value.length);
    // A root still to pick shows what there is to pick from.
    if (el === this.fields.get("root") && !this.values.root.link) this.openRootList(false);
  },

  // Where Tab goes, in reading order.
  stops() {
    const named = (name) => this.fields.get(name);
    const answer = this.values ? [named("answer"), ...this.choiceButtons, ...this.detailInputs] : [];
    const form = this.report ? [named("root"), ...(this.titleRow.hidden ? [] : [named("title")])] : [];
    const decline = this.declineButton.hidden ? [] : [this.declineButton];
    return [...answer, ...form, this.keepButton, ...decline, this.confirmButton];
  },

  // A one-line Markdown field that wraps, with `[[` completion. `((` stays
  // off: naming a task writes to its note, and this card writes nothing.
  wireProse(el, bandHost, what) {
    bobSoftLineAttach(el, {
      onFold: () => this.say(`Line breaks became spaces. ${what} is one line.`),
    });
    const handle = answerCardProseApi(this.app)?.attach({
      inputEl: el,
      bandHost,
      sourcePath: () => this.report?.question.note || this.shownNote,
      links: true,
      tasks: false,
      mode: "inline",
      density: "roomy",
      ownKeys: false,
      arrowKeys: true,
    });
    if (handle) this.proseHandles.set(el, handle);
  },

  proseKey(event) {
    const handle = this.proseHandles.get(event.target);
    if (!handle) return false;
    const open = handle.isLinkOpen?.() === true;
    // Enter in an open list is about the list, even when nothing matches.
    return handle.handleKeydown?.(event) === true || (open && event.key === "Enter");
  },

  // -------------------------------------------------------------- answer

  buildAnswer(form) {
    const group = form.createDiv({ cls: "bob-answer-group" });
    const head = group.createDiv({ cls: "bob-answer-head" });
    this.buildLabel(head, "answer", "Answer");
    this.authorEl = head.createDiv({ cls: "bob-answer-author" });
    // bob-text: prose S20 the answer and its details use nav proseField
    const input = group.createEl("textarea", {
      cls: "bob-answer-input", attr: { placeholder: "The answer, in one line", autocomplete: "off" },
    });
    this.field("answer", input, (value) => {
      this.values.answer = value;
      this.paintAnswerFacts();
    });
    this.wireProse(input, group.createDiv({ cls: "bob-answer-band" }), "The answer");
    this.choicesEl = group.createDiv({ cls: "bob-answer-choices", attr: { role: "group" } });
    this.choiceButtons = [];
    this.detailsEl = group.createDiv({ cls: "bob-answer-details" });
    this.detailInputs = [];
    this.heldEl = group.createDiv({ cls: "bob-answer-held" });
  },

  // Who wrote it, and the other text when there are two to choose from.
  paintAnswerFacts() {
    const kept = this.values.answer.trim() === this.loadedAnswer.trim();
    const author = kept ? answerCardAuthor(this.shown, this.today()) : { text: this.loadedAnswer ? "edited by you" : "", label: "" };
    this.authorEl.setText(author.text);
    if (author.label) this.authorEl.setAttribute("aria-label", author.label);
    else this.authorEl.removeAttribute("aria-label");

    this.choiceButtons.forEach((button) => {
      const chosen = this.values.answer.trim() === button.answerText.trim();
      button.setAttribute("aria-pressed", String(chosen));
      button.classList.toggle("is-chosen", chosen);
    });
  },

  buildChoices() {
    const difference = this.report?.form.difference;
    const choices = difference
      ? [["Record", difference.record], ["Task", difference.task]]
      : this.answerMoved ? [["Task", this.loadedAnswer]] : [];
    for (const button of this.choiceButtons) this.actions.delete(button);
    this.choicesEl.empty();
    this.choicesEl.hidden = !choices.length;
    const lead = difference ? "The task and its record give different answers. The box holds the one that stays."
      : "The task has a newer answer than the one you edited.";
    if (choices.length) this.choicesEl.createDiv({ cls: "bob-answer-hint", text: lead });
    this.choicesEl.setAttribute("aria-label", choices.length ? lead : "");
    this.choiceButtons = choices.map(([from, text]) => {
      const button = this.choicesEl.createEl("button", { cls: "bob-answer-choice", attr: { type: "button" } });
      button.createSpan({ cls: "bob-answer-choice-from", text: from });
      button.createSpan({ cls: "bob-answer-choice-text", text });
      button.answerText = text;
      const use = () => {
        this.say("");
        this.values.answer = text;
        this.setFieldText("answer", text);
        this.paintAnswerFacts();
        this.touch();
      };
      button.addEventListener("click", use);
      this.actions.set(button, use);
      return button;
    });
  },

  // ------------------------------------------------------------- details

  paintDetails() {
    const { details } = this.values;
    if (JSON.stringify(details) === JSON.stringify(this.detailInputs.map((input) => input.value))) return;
    for (const input of this.detailInputs) {
      this.proseHandles.get(input)?.detach?.();
      this.proseHandles.delete(input);
    }
    this.detailsEl.empty();
    this.detailInputs = [];
    details.forEach((detail) => this.buildDetail(detail));
  },

  buildDetail(text) {
    const row = this.detailsEl.createDiv({ cls: "bob-answer-detail" });
    row.createSpan({ cls: "bob-answer-detail-mark", text: "•", attr: { "aria-hidden": "true" } });
    const cell = row.createDiv({ cls: "bob-answer-detail-cell" });
    // bob-text: prose S20 the answer and its details use nav proseField
    const input = cell.createEl("textarea", {
      cls: "bob-answer-input",
      attr: { placeholder: "A detail for the record's notes", "aria-label": "Detail", autocomplete: "off" },
    });
    input.value = text;
    input.rowEl = row;
    input.addEventListener("input", () => {
      this.say("");
      this.values.details[this.detailInputs.indexOf(input)] = input.value;
      this.paintHeldDetails();
      this.touch();
    });
    this.detailInputs.push(input);
    this.wireProse(input, cell.createDiv({ cls: "bob-answer-band" }), "A detail");
    bobSoftLineAutosize(input);
    return input;
  },

  addDetail() {
    const blank = this.detailInputs.find((input) => !input.value.trim());
    if (!blank) this.values.details.push("");
    this.focusStop(blank || this.buildDetail(""));
  },

  // Backspace in an empty detail takes the line away again.
  dropDetail(input) {
    if (input.value) return false;
    const at = this.detailInputs.indexOf(input);
    this.proseHandles.get(input)?.detach?.();
    this.proseHandles.delete(input);
    this.detailInputs.splice(at, 1);
    this.values.details.splice(at, 1);
    this.focusStop(this.detailInputs[at - 1] || this.fields.get("answer"));
    input.rowEl.remove();
    return true;
  },

  // The details that are on the task already, under a count of all of them.
  paintHeldDetails() {
    const held = this.shown.details;
    const typed = this.values.details.filter((detail) => detail.trim()).length;
    this.heldEl.empty();
    this.heldEl.hidden = !(held.length + typed);
    if (this.heldEl.hidden) return;
    this.heldEl.createDiv({ cls: "bob-answer-hint", text: answerCardDetailsLine(held.length + typed) });
    if (!held.length) return;
    const list = this.heldEl.createEl("ul", { cls: "bob-answer-held-list" });
    for (const detail of held) {
      list.createEl("li", { cls: `bob-answer-held-row is-depth-${Math.min(detail.depth, 4)}`, text: detail.text });
    }
  },

  // ---------------------------------------------------------------- root

  buildRoot(form) {
    const row = form.createDiv({ cls: "bob-answer-row" });
    this.buildLabel(row, "root", "Root");
    const cell = this.rootCell = row.createDiv({ cls: "bob-answer-cell" });
    // bob-text: literal root picker filter
    const input = cell.createEl("input", {
      cls: "bob-answer-input",
      attr: {
        type: "text", role: "combobox", autocomplete: "off",
        spellcheck: "false", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": `${this.id}-roots`,
      },
    });
    this.field("root", input, (query) => {
      this.values.root = { link: null, query };
      this.paintRootFacts();
      this.openRootList(true);
    });
    input.addEventListener("blur", () => this.leaveRoot());
    input.addEventListener("click", () => this.openRootList(true));
    this.sourceEl = row.createDiv({ cls: "bob-answer-hint bob-answer-source" });
    this.problemEl = row.createDiv({ cls: "bob-answer-hint bob-answer-problem", attr: { id: `${this.id}-problem` } });
    this.problemEl.hidden = true;
    this.rootListEl = row.createDiv({
      cls: "bob-answer-roots", attr: { id: `${this.id}-roots`, role: "listbox", "aria-label": "Roots" },
    });
    this.rootListEl.hidden = true;
    // A click on a row must not take the focus, and so the list, away.
    this.rootListEl.addEventListener("mousedown", (event) => event.preventDefault());
  },

  // A choice that is final until the field is edited again.
  setRoot(root) {
    this.values.root = root;
    this.rootSettled = root;
    this.setFieldText("root", root.query);
    this.closeRootList();
    this.paintRootFacts();
  },

  // Where bob found the root on show, or why it found none.
  paintRootFacts() {
    const { root } = this.values;
    const { root: own, root_problem: problem } = this.report?.form || {};
    const source = (own && own.link === root.link && ANSWER_CARD_ROOT_SOURCES[own.source]) || "";
    this.sourceEl.setText(source);
    this.rootCell.classList.toggle("is-wide", !source);
    this.problemEl.setText(answerCardSentence(problem));
    this.problemEl.hidden = !problem || Boolean(root.link);
    this.describeFields();
  },

  // `asked` is true once the list was opened by typing, a click or an arrow:
  // then Esc closes the list first.
  openRootList(asked) {
    if (!this.report) return;
    const { link, query } = this.values.root;
    const rows = answerCardRootRows(this.report.form, link ? "" : query);
    const at = link ? rows.findIndex((root) => root.link === link) : answerCardRootPreferred(rows, query);
    this.rootList = { rows, asked, at };
    this.rootListEl.hidden = false;
    this.fields.get("root").setAttribute("aria-expanded", "true");
    this.paintRootList();
  },

  closeRootList() {
    this.rootList = null;
    this.rootListEl.hidden = true;
    this.fields.get("root").setAttribute("aria-expanded", "false");
    this.fields.get("root").removeAttribute("aria-activedescendant");
  },

  paintRootList() {
    const { rows, at } = this.rootList;
    const input = this.fields.get("root");
    input.removeAttribute("aria-activedescendant");
    this.rootListEl.empty();
    if (!rows.length) {
      this.rootListEl.createDiv({
        cls: "bob-answer-root is-none", text: "No open area or root project has this name.",
        attr: { role: "option", "aria-disabled": "true", "aria-selected": "false" },
      });
    }
    rows.forEach((root, index) => {
      const on = index === at;
      const el = this.rootListEl.createDiv({
        cls: `bob-answer-root${on ? " is-selected" : ""}`,
        attr: { id: `${this.id}-root-${index}`, role: "option", "aria-selected": String(on) },
      });
      el.createSpan({ cls: "bob-answer-root-name", text: root.title });
      const aside = answerCardRootAside(root);
      if (aside) el.createSpan({ cls: "bob-answer-root-aside", text: aside });
      el.addEventListener("click", () => {
        this.rootList.at = index;
        this.takeRootRow();
      });
      if (on) {
        input.setAttribute("aria-activedescendant", `${this.id}-root-${index}`);
        el.scrollIntoView?.({ block: "nearest" });
      }
    });
  },

  rootKey(event) {
    const { key } = event;
    const control = event.ctrlKey && !event.metaKey && !event.altKey;
    const step = key === "ArrowDown" || (control && key === "n") ? 1 : key === "ArrowUp" || (control && key === "p") ? -1 : 0;
    if (!step) return false;
    if (!this.rootList) {
      this.openRootList(true);
      return true;
    }
    const { rows, at } = this.rootList;
    if (rows.length) this.rootList.at = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length;
    this.rootList.asked = true;
    this.paintRootList();
    return true;
  },

  // Takes the highlighted row. False when there is nothing to take or it is
  // the choice already made, so Enter goes on to the next field.
  takeRootRow() {
    const root = this.rootList && this.rootList.rows[this.rootList.at];
    if (!root) return false;
    const kept = root.link === this.values.root.link;
    if (!kept) this.say("");
    this.setRoot(answerCardRootChoice(root));
    if (!kept) this.touch();
    return !kept;
  },

  // Leaving with the exact name of a root typed is choosing it.
  leaveRoot() {
    if (this.settled || !this.report || !this.rootList) return;
    const { link, query } = this.values.root;
    const typed = link ? null : answerCardFindRoot(answerCardRoots(this.report.form), query);
    if (typed) {
      this.setRoot(answerCardRootChoice(typed));
      this.touch();
    } else {
      this.closeRootList();
    }
  },

  // --------------------------------------------------------------- title

  buildTitle(form) {
    const row = form.createDiv({ cls: "bob-answer-row" });
    this.buildLabel(row, "title", "Title");
    const cell = row.createDiv({ cls: "bob-answer-cell is-wide" });
    // bob-text: literal record title; it is plain text
    const input = cell.createEl("input", { cls: "bob-answer-input", attr: { type: "text", autocomplete: "off" } });
    this.field("title", input, (value) => { this.values.title = value; });
    this.takenEl = cell.createDiv({ cls: "bob-answer-hint" });
    row.hidden = true;
    this.titleRow = row;
  },

  paintTitle() {
    this.titleRow.hidden = !this.asksTitle();
    this.takenEl.setText(this.titleTakenBy ? `${this.titleTakenBy} is another note, so this record needs its own title.` : "");
  },
});
