// The naming question (`docs/task-relations.md` §16, RV11): the first Return
// on a new reusable label asks what it means, in the same card, before
// anything links. It borrows the picker's own field, so the label list and
// its query are put back when the question closes.
class BulletPropertyPickerRelationLabelQuestionMixin extends FilteredPickerModal {
  // What linking this label owes the vocabulary: ask for its sentence, hide
  // it afterwards (one-off), or say that it still has none.
  relationLabelNaming(label) {
    const naming = { label: label || "", ask: false, hide: false, undescribed: false, sentence: "" };
    if (!label) return naming;
    if (this.relationLabelOneOff === true) return { ...naming, hide: true };
    const answered = this.relationLabelAnswered && this.relationLabelAnswered.get(relationCancelLabelKey(label));
    if (answered) return { ...naming, ...answered };
    let standing = null;
    const api = this.relationLabelsApi();
    try {
      const close = this.relationCloseLabelsConfig();
      const effects = [close.cancel, close.complete, close.successor, close.merge, close.closeAfter]
        .flatMap((policy) => (policy && policy.keys) || []);
      standing = api && typeof api.standing === "function" ? api.standing(label, { effects }) : null;
    } catch (_error) {
      // Missing evidence never blocks a link.
    }
    if (standing !== "new") return naming;
    const canSave = typeof api.describe === "function" && !relationLabelOnPhone();
    return { ...naming, ask: canSave, undescribed: !canSave };
  }

  async finishRelationLabelNaming(naming) {
    if (naming.hide) await this.hideOneOffRelationLabel(naming.label);
    else if (naming.undescribed) new Notice(relationLabelStillUndescribedCopy(naming.label, naming.sentence));
  }

  async hideOneOffRelationLabel(label) {
    let hidden = null;
    try {
      const api = this.relationLabelsApi();
      if (api && typeof api.hide === "function") hidden = await api.hide(label, { allowUnused: true });
    } catch (_error) {
      // The link is already saved; the notice below gives the way to retry.
    }
    if (!hidden || hidden.ok !== true) {
      new Notice(`Relation saved, but it could not be hidden. Retry: bob relations hide ${relationLabelShellWord(label)}`);
    }
  }

  openRelationLabelQuestion(label) {
    let closest = null;
    try {
      const api = this.relationLabelsApi();
      closest = typeof api.closest === "function" ? api.closest(label) : null;
    } catch (_error) {
      // The question works without a suggestion.
    }
    const link = this.getRelationLabelSubtitle();
    this.relationLabelQuestion = {
      label,
      closest,
      query: this.inputEl ? String(this.inputEl.value || "") : label,
      error: "",
      errorFor: "",
      saving: false,
    };
    this.stage = "relation-label-question";
    this.applyOptions({
      items: [],
      title: relationLabelMeaningQuestion(label),
      headerIcon: "help-circle",
      inputLabel: relationLabelMeaningQuestion(label),
      placeholder: "One short sentence",
      resultsLabel: "About this description",
      footerHints: [],
      getSubtitle: () => link,
    });
    this.contentEl.addClass("is-relation-label-question");
    this.relationLabelCounterEl = this.searchEl.createSpan();
    this.inputEl.setAttribute("aria-describedby", "bob-cnp-relation-label-help");
    this.renderAll({ clearQuery: true });
    this.resultsEl.setAttribute("role", "group");
    return false;
  }

  // Give the picker its field back. The Back button to the Task Card needs only
  // this, and a save still running then links nothing.
  dropRelationLabelQuestion() {
    this.relationLabelQuestion = null;
    this.relationLabelCounterEl.remove();
    this.contentEl.removeClass("is-relation-label-question");
    this.inputEl.removeAttribute("aria-describedby");
    this.inputEl.readOnly = false;
  }

  // Put the label list back, with the query it had or the one given.
  closeRelationLabelQuestion(query) {
    const question = this.relationLabelQuestion;
    this.dropRelationLabelQuestion();
    this.inputEl.value = query === undefined ? question.query : query;
    this.stage = "relation-label";
    this.selectedIndex = 0;
    this.applyOptions(this.relationLabelStageOptions());
    this.renderAll();
  }

  renderRelationLabelQuestion() {
    const question = this.relationLabelQuestion;
    const check = checkRelationLabelSentence(this.inputEl.value);
    paintRelationLabelCounter(this.relationLabelCounterEl, check);
    this.inputEl.readOnly = question.saving;
    this.visibleItems = [];
    this.updateSubtitle();
    this.resultsEl.empty();
    const body = this.resultsEl.createDiv({ cls: "bob-cnp-relation-label-question" });
    renderRelationLabelSentenceError(
      body,
      check,
      this.inputEl.value === question.errorFor ? question.error : "",
    );
    this.renderRelationLabelClosest(body, question.closest);
    body.createDiv({
      cls: "bob-cnp-relation-label-help",
      text: RELATION_LABEL_SENTENCE_HELP,
      attr: { id: "bob-cnp-relation-label-help" },
    });
    this.footerHints = [
      {
        keys: ["↵"],
        label: question.saving
          ? "saving…"
          : check.over > 0
            ? "too long"
            : this.relationLabelMode === "relabel" ? "save and relabel" : "save and link",
      },
      { keys: ["⌃D"], label: "use once, no description" },
      { keys: ["esc"], label: "back" },
    ];
    this.renderFooter();
  }

  // An inverse is only a hint: this stage cannot turn the link around, so it
  // names the gesture that does.
  renderRelationLabelClosest(body, closest) {
    if (!closest) return;
    if (closest.flips_direction) {
      body.createDiv({
        cls: "bob-cnp-relation-label-closest",
        text: `“${closest.label}” says this from the other task · link it with ${this.isLinkedFromSession() ? "l" : "⇧L"} instead`,
      });
      return;
    }
    const el = body.createDiv({
      cls: "bob-cnp-relation-label-closest is-clickable",
      attr: { role: "button" },
    });
    const line = el.createDiv({ cls: "bob-cnp-relation-label-closest-line" });
    line.createSpan({ text: `Did you mean “${closest.label}”?` });
    renderRelationLabelBadges(line, relationLabelEffects(closest.label, this.relationCloseLabelsConfig()));
    line.createEl("kbd", { cls: "bob-cnp-kbd", text: "⇥" });
    line.createSpan({ text: "use it" });
    const meaning = this.relationLabelMeaning(closest.label);
    if (meaning) el.createDiv({ cls: "bob-cnp-relation-label-closest-meaning", text: meaning });
    el.addEventListener("mousedown", (event) => event.preventDefault());
    el.addEventListener("click", () => this.runRelationLabelAnswer(() => this.useClosestRelationLabel()));
  }

  refuseRelationLabelSentence(message) {
    this.relationLabelQuestion.error = message;
    this.relationLabelQuestion.errorFor = this.inputEl.value;
    this.renderResults();
    return false;
  }

  async saveRelationLabelAnswer() {
    const question = this.relationLabelQuestion;
    const check = checkRelationLabelSentence(this.inputEl.value);
    if (check.over > 0) return false;
    if (!check.text) {
      return this.refuseRelationLabelSentence("Write one sentence, or press ⌃D to use it once");
    }
    question.saving = true;
    this.renderResults();
    const saved = await saveRelationLabelSentence(this.relationLabelsApi(), question.label, check.text);
    question.saving = false;
    // Escape or a closed card dropped the draft while bob was saving. The
    // label stays described and unused, which is harmless.
    if (this.relationLabelQuestion !== question || this.pickerOpen === false) return false;
    if (!saved.ok && !saved.cannotSave) return this.refuseRelationLabelSentence(saved.message);
    this.relationLabelAnswered.set(
      relationCancelLabelKey(question.label),
      saved.ok ? {} : { undescribed: true, sentence: check.text },
    );
    return this.linkFromRelationLabelQuestion();
  }

  useClosestRelationLabel() {
    const { closest } = this.relationLabelQuestion;
    if (!closest || closest.flips_direction) return false;
    return this.linkFromRelationLabelQuestion({ query: closest.label });
  }

  // Back to the label list, then the ordinary commit on row zero, so every
  // close, move, and merge confirmation still runs there.
  linkFromRelationLabelQuestion(options = {}) {
    this.closeRelationLabelQuestion(options.query);
    if (options.oneOff === true) {
      this.relationLabelOneOff = true;
      this.renderResults();
    }
    return this.commitRelationLabel(this.visibleItems[0]);
  }

  runRelationLabelAnswer(answer) {
    if (this.opening) return;
    void runPickerLatchedGesture(this, answer, {
      onError: () => new Notice("Could not link — see the console"),
    });
  }

  // Owns every key here. Keys it does not claim, such as ~, =, and |, type.
  handleRelationLabelQuestionKeydown(event) {
    if (!event || event.isComposing === true || event.keyCode === 229) return;
    const ctrlOnly = event.ctrlKey === true && event.metaKey !== true && event.altKey !== true && event.shiftKey !== true;
    const once = ctrlOnly && String(event.key).toLowerCase() === "d";
    if (!once && !["Escape", "Enter", "Tab"].includes(event.key) && !isCtrlLeftBracketKeydown(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat === true) return;
    if (event.key === "Escape") this.closeRelationLabelQuestion();
    else if (event.key === "Enter") this.runRelationLabelAnswer(() => this.saveRelationLabelAnswer());
    else if (once) this.runRelationLabelAnswer(() => this.linkFromRelationLabelQuestion({ oneOff: true }));
    else if (event.key !== "Tab") this.close();
    else if (event.shiftKey !== true) this.runRelationLabelAnswer(() => this.useClosestRelationLabel());
  }
}
