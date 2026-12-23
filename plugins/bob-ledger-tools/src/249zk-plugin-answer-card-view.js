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
    this.lines = new Map();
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
    this.buildTopic(this.formEl);
    this.buildLine(this.formEl, "description", "Covers", "One sentence: what belongs in this topic");
    this.buildLine(this.formEl, "title", "Title", "");
    this.updateEl = this.formEl.createDiv({ cls: "bob-answer-hint bob-answer-update" });

    this.messageEl = contentEl.createDiv({
      cls: "bob-answer-message", attr: { id: `${id}-message`, role: "alert" },
    });
    const footer = contentEl.createDiv({ cls: "bob-answer-footer" });
    this.keepButton = this.buildButton(footer, "bob-answer-keep", "esc", "keep open", () => this.close());
    this.confirmButton = this.buildButton(footer, "bob-answer-confirm", "↵", "answer and close", () => void this.advance());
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

  paintFooter() {
    this.confirmButton.labelEl.setText(this.failure && !this.report ? "try again" : "answer and close");
  },

  setBusy(busy) {
    this.contentEl.setAttribute("aria-busy", String(busy));
    this.contentEl.classList.toggle("is-busy", busy);
  },

  // One message at a time, tied to the field it is about.
  say(message, field = null) {
    this.messageEl.setText(message || "");
    this.messageEl.hidden = !message;
    for (const [name, el] of this.fields) {
      const about = Boolean(message) && name === field;
      if (about) {
        el.setAttribute("aria-invalid", "true");
        el.setAttribute("aria-describedby", `${this.id}-message`);
      } else {
        el.removeAttribute("aria-invalid");
        el.removeAttribute("aria-describedby");
      }
    }
  },

  paintForm() {
    const { question, form } = this.report;
    this.paintHeader(question.title, question.note);
    this.formEl.hidden = false;
    this.setFieldText("answer", this.values.answer);
    this.detailsEl.empty();
    this.detailInputs = [];
    this.values.details.forEach((detail) => this.buildDetail(detail));
    this.buildChoices();
    this.paintAnswerFacts();
    this.paintHeldDetails();
    this.setTopic(this.values.topic);
    this.setFieldText("description", this.values.description);
    this.setFieldText("title", this.values.title);
    this.fields.get("title").setAttribute("placeholder", form.record.title);
    this.paintTitle();
    this.updateEl.hidden = form.record.action !== "update";
    this.updateEl.setText(this.updateEl.hidden ? "" : `Updates its record, ${form.record.path}`);
    this.paintFooter();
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

  focusField(name) {
    this.focusStop(this.fields.get(name));
  },

  // Text that is already there is selected in a one-line field, so typing
  // replaces it. An answer is edited, not replaced: the caret goes to its end.
  focusStop(el) {
    el.focus();
    if (el.tagName === "INPUT") el.select?.();
    else if (el.tagName === "TEXTAREA") el.setSelectionRange?.(el.value.length, el.value.length);
    // A topic still to pick shows what there is to pick from.
    if (el === this.fields.get("topic") && !this.values.topic.key && !this.values.topic.create) this.openTopicList(false);
  },

  // Where Tab goes, in reading order.
  stops() {
    const named = (name) => this.fields.get(name);
    const line = (name) => (this.lines.get(name).hidden ? [] : [named(name)]);
    const form = this.report
      ? [named("answer"), ...this.choiceButtons, ...this.detailInputs, named("topic"), ...line("description"), ...line("title")]
      : [];
    return [...form, this.keepButton, this.confirmButton];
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
    const { form } = this.report;
    const kept = this.values.answer.trim() === this.loadedAnswer.trim();
    const author = kept ? answerCardAuthor(form.answer, this.today()) : { text: this.loadedAnswer ? "edited by you" : "", label: "" };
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
    const { difference } = this.report.form;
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
      };
      button.addEventListener("click", use);
      this.actions.set(button, use);
      return button;
    });
  },

  // ------------------------------------------------------------- details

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
    const held = this.report.form.answer?.details || [];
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

  // --------------------------------------------------------------- topic

  buildTopic(form) {
    const row = form.createDiv({ cls: "bob-answer-row" });
    this.buildLabel(row, "topic", "Topic");
    const cell = row.createDiv({ cls: "bob-answer-cell" });
    // bob-text: literal topic picker filter
    const input = cell.createEl("input", {
      cls: "bob-answer-input",
      attr: {
        type: "text", role: "combobox", placeholder: "Pick a topic, or type a new one", autocomplete: "off",
        spellcheck: "false", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": `${this.id}-topics`,
      },
    });
    this.field("topic", input, (query) => {
      this.values.topic = { key: null, query, create: false };
      this.paintTopicFacts();
      this.openTopicList(true);
    });
    input.addEventListener("blur", () => this.leaveTopic());
    input.addEventListener("click", () => this.openTopicList(true));
    this.areaEl = row.createDiv({ cls: "bob-answer-hint bob-answer-area" });
    this.topicListEl = row.createDiv({
      cls: "bob-answer-topics", attr: { id: `${this.id}-topics`, role: "listbox", "aria-label": "Topics" },
    });
    this.topicListEl.hidden = true;
    // A click on a row must not take the focus, and so the list, away.
    this.topicListEl.addEventListener("mousedown", (event) => event.preventDefault());
  },

  // A choice that is final until the field is edited again.
  setTopic(topic) {
    this.values.topic = topic;
    this.topicSettled = topic;
    this.setFieldText("topic", topic.query);
    this.closeTopicList();
    this.paintTopicFacts();
  },

  paintTopicFacts() {
    const { topic } = this.values;
    const { topics, new_topic: fresh } = this.report.form;
    const chosen = topics.find((item) => item.key === topic.key);
    const area = answerCardAreaName(chosen ? chosen.area : topic.create ? fresh.area : null);
    this.areaEl.setText(area ? `${topic.create ? "new, " : ""}files under ${area}` : "");
    this.lines.get("description").hidden = !topic.create;
  },

  // `asked` is true once the list was opened by typing, a click or an arrow:
  // then Esc closes the list first.
  openTopicList(asked) {
    const { topic } = this.values;
    const whole = topic.key || topic.create;
    const rows = answerCardTopicRows(this.report.form, whole ? "" : topic.query);
    const chosen = rows.findIndex((row) => row.kind === "topic" && row.topic.key === topic.key);
    this.topicList = { rows, asked, at: chosen >= 0 ? chosen : answerCardTopicPreferred(rows, topic.query) };
    this.topicListEl.hidden = !rows.length;
    this.fields.get("topic").setAttribute("aria-expanded", String(rows.length > 0));
    this.paintTopicList();
  },

  closeTopicList() {
    this.topicList = null;
    this.topicListEl.hidden = true;
    this.fields.get("topic").setAttribute("aria-expanded", "false");
    this.fields.get("topic").removeAttribute("aria-activedescendant");
  },

  paintTopicList() {
    const { rows, at } = this.topicList;
    this.topicListEl.empty();
    rows.forEach((row, index) => {
      const on = index === at && row.kind !== "refused";
      const el = this.topicListEl.createDiv({
        cls: `bob-answer-topic is-${row.kind}${on ? " is-selected" : ""}`,
        attr: { id: `${this.id}-topic-${index}`, role: "option", "aria-selected": String(on) },
      });
      if (row.kind === "refused") {
        el.setAttribute("aria-disabled", "true");
        el.setText(row.reason);
        return;
      }
      const { topic } = row;
      const area = topic ? answerCardAreaName(topic.area) : row.area;
      el.createSpan({ cls: "bob-answer-topic-name", text: topic ? topic.label : `Create "${row.label}"` });
      if (area) el.createSpan({ cls: "bob-answer-topic-area", text: area });
      if (topic && topic.description) el.createSpan({ cls: "bob-answer-topic-about", text: topic.description });
      el.addEventListener("click", () => {
        this.topicList.at = index;
        this.takeTopicRow();
      });
      if (on) {
        this.fields.get("topic").setAttribute("aria-activedescendant", `${this.id}-topic-${index}`);
        el.scrollIntoView?.({ block: "nearest" });
      }
    });
  },

  topicKey(event) {
    const { key } = event;
    const control = event.ctrlKey && !event.metaKey && !event.altKey;
    const step = key === "ArrowDown" || (control && key === "n") ? 1 : key === "ArrowUp" || (control && key === "p") ? -1 : 0;
    if (!step) return false;
    if (!this.topicList) {
      this.openTopicList(true);
      return true;
    }
    const { rows, at } = this.topicList;
    const usable = rows.filter((row) => row.kind !== "refused").length;
    if (usable) this.topicList.at = at < 0 ? (step > 0 ? 0 : usable - 1) : (at + step + usable) % usable;
    this.topicList.asked = true;
    this.paintTopicList();
    return true;
  },

  // Takes the highlighted row. False when there is nothing to take or it is
  // the choice already made, so Enter goes on to the next field.
  takeTopicRow() {
    const row = this.topicList && this.topicList.rows[this.topicList.at];
    if (!row || row.kind === "refused") return false;
    const { topic } = this.values;
    if (row.kind === "topic" && row.topic.key === topic.key) {
      this.setTopic(topic);
      return false;
    }
    this.say("");
    if (row.kind === "topic") {
      this.setTopic({ key: row.topic.key, query: row.topic.label, create: false });
    } else {
      this.setTopic({ key: null, query: row.label, create: true });
      if (this.focusedField() === "topic") this.focusField("description");
    }
    return true;
  },

  // Leaving with the exact name of a topic typed is choosing it.
  leaveTopic() {
    if (this.settled || !this.report || !this.topicList) return;
    const { topic } = this.values;
    const typed = !topic.key && !topic.create && answerCardFindTopic(this.report.form.topics, topic.query);
    if (typed) this.setTopic({ key: typed.key, query: typed.label, create: false });
    else this.closeTopicList();
  },

  // ----------------------------------------------- description and title

  buildLine(form, name, label, placeholder) {
    const row = form.createDiv({ cls: "bob-answer-row" });
    this.buildLabel(row, name, label);
    const cell = row.createDiv({ cls: "bob-answer-cell is-wide" });
    // bob-text: literal topic sentence or record title; both are plain text
    const input = cell.createEl("input", { cls: "bob-answer-input", attr: { type: "text", placeholder, autocomplete: "off" } });
    this.field(name, input, (value) => { this.values[name] = value; });
    if (name === "title") this.takenEl = cell.createDiv({ cls: "bob-answer-hint" });
    row.hidden = true;
    this.lines.set(name, row);
  },

  paintTitle() {
    this.lines.get("title").hidden = !this.asksTitle();
    this.takenEl.setText(this.titleTakenBy ? `${this.titleTakenBy} is another note, so this record needs its own title.` : "");
  },
});
