// The one sentence that says what a relation label means: its limits, its
// field, and saving it through bob (`docs/task-relations.md` §16, RV11).
// Shared by the naming question in the label stage and the Relation labels
// manager.
const RELATION_LABEL_SENTENCE_AIM = 100;
const RELATION_LABEL_SENTENCE_LIMIT = 140;
const RELATION_LABEL_SENTENCE_HELP =
  "“It” is the task that holds the link. Call the other one “the other task”.";
const RELATION_LABEL_VIA = "bob-navigation-hotkeys";
// Nothing here can save a sentence: a phone, no bob, or a bob too old.
const RELATION_LABEL_CANNOT_SAVE_CODES = new Set(["desktop_only", "unsupported", "bob-not-found"]);

function relationLabelMeaningQuestion(label) {
  return `What does it mean when one task “${label}” another?`;
}

// Counts the way bob does: whitespace collapsed, characters not UTF-16 units.
function checkRelationLabelSentence(raw) {
  const text = String(raw || "").trim().replace(/\s+/gu, " ");
  const length = Array.from(text).length;
  const over = Math.max(0, length - RELATION_LABEL_SENTENCE_LIMIT);
  return {
    text,
    length,
    over,
    level: over > 0 ? "is-over" : length > RELATION_LABEL_SENTENCE_AIM ? "is-long" : "",
  };
}

function paintRelationLabelCounter(el, check) {
  el.className = `bob-cnp-relation-label-counter ${check.level}`.trim();
  el.textContent = String(check.length);
  el.setAttribute("title", `Aim for ${RELATION_LABEL_SENTENCE_AIM} characters; ${RELATION_LABEL_SENTENCE_LIMIT} is the limit`);
}

function renderRelationLabelSentenceError(parent, check, error) {
  const text = check.over > 0
    ? `${check.over} over the ${RELATION_LABEL_SENTENCE_LIMIT}-character limit`
    : error;
  if (text) parent.createDiv({ cls: "bob-cnp-relation-label-error", text, attr: { role: "alert" } });
}

async function saveRelationLabelSentence(api, label, text) {
  let result = null;
  try {
    result = await api.describe(label, text, { via: RELATION_LABEL_VIA });
  } catch (_error) {
    // Reported below, with the text still in the field.
  }
  const code = String((result && result.code) || "");
  return {
    // A save that timed out may still have landed; saving again is `unchanged`.
    ok: Boolean(result && result.ok === true) || code === "unchanged",
    previous: String((result && result.report && result.report.previous_description) || ""),
    cannotSave: RELATION_LABEL_CANNOT_SAVE_CODES.has(code),
    message: String((result && result.message) || "Could not save the description."),
  };
}

function relationLabelOnPhone() {
  const platform = obsidian.Platform || (typeof Platform !== "undefined" ? Platform : null);
  return Boolean(platform && (platform.isDesktopApp === false || platform.isMobile === true));
}

function relationLabelShellWord(value) {
  return `'${String(value).replace(/'/gu, "'\\''")}'`;
}

function relationLabelStillUndescribedCopy(label, sentence) {
  const needs = `“${label}” still needs a description`;
  return relationLabelOnPhone()
    ? `${needs} · add one on your computer`
    : `${needs} · update bob, then run: bob relations describe ${relationLabelShellWord(label)} ${relationLabelShellWord(sentence || "…")}`;
}

class RelationLabelDescribeModal extends Modal {
  constructor(app, row, options = {}) {
    super(app);
    this.label = String((row && row.name) || "");
    this.sentence = String((row && row.description) || "");
    this.afterDescribe = typeof options.afterDescribe === "function" ? options.afterDescribe : null;
    this.error = "";
    this.saving = false;
  }

  onOpen() {
    this.contentEl.empty();
    this.modalEl.addClass("bob-cnp-modal");
    this.modalEl.addClass("bob-relation-label-describe-modal");
    this.contentEl.addClass("bob-cnp");
    const header = this.contentEl.createDiv({ cls: "bob-cnp-header" });
    applyIcon(header.createDiv({ cls: "bob-cnp-header-icon" }), "message-square");
    const headerText = header.createDiv({ cls: "bob-cnp-header-text" });
    headerText.createDiv({ cls: "bob-cnp-title", text: `Describe ${this.label}` });
    headerText.createDiv({ cls: "bob-cnp-subtitle", text: relationLabelMeaningQuestion(this.label) });

    const field = this.contentEl.createDiv({ cls: "bob-cnp-search" });
    // bob-text: literal relation label sentence
    this.sentenceInput = field.createEl("input", {
      cls: "bob-cnp-input",
      attr: {
        type: "text",
        placeholder: "One short sentence",
        "aria-label": relationLabelMeaningQuestion(this.label),
      },
    });
    this.sentenceInput.value = this.sentence;
    this.counterEl = field.createSpan();
    this.noteEl = this.contentEl.createDiv({ cls: "bob-cnp-relation-label-question" });
    const buttons = this.contentEl.createDiv({ cls: "bob-cnp-rename-buttons" });
    this.saveButton = buttons.createEl("button", { cls: "bob-cnp-rename-button", text: "Save" });
    this.saveButton.addEventListener("click", () => void this.save());
    this.sentenceInput.addEventListener("input", () => {
      this.error = "";
      this.renderSentence();
    });
    this.sentenceInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing === true || event.keyCode === 229) return;
      event.preventDefault();
      if (event.repeat !== true) void this.save();
    });
    this.renderSentence();
    window.setTimeout(() => {
      if (this.sentenceInput && typeof this.sentenceInput.focus === "function") this.sentenceInput.focus();
    }, 0);
  }

  renderSentence() {
    const check = checkRelationLabelSentence(this.sentenceInput.value);
    paintRelationLabelCounter(this.counterEl, check);
    this.noteEl.empty();
    renderRelationLabelSentenceError(this.noteEl, check, this.error);
    this.noteEl.createDiv({ cls: "bob-cnp-relation-label-help", text: RELATION_LABEL_SENTENCE_HELP });
    this.sentenceInput.readOnly = this.saving;
    this.saveButton.disabled = this.saving || check.over > 0;
    return check;
  }

  async save() {
    const check = checkRelationLabelSentence(this.sentenceInput.value);
    if (this.saving || check.over > 0) return false;
    if (!check.text) {
      this.error = "Write one sentence saying what the label means";
      this.renderSentence();
      return false;
    }
    const api = getNavigationRelationLabelsApi(this.app);
    if (!api || typeof api.describe !== "function") {
      this.error = "Update Bob Ledger Tools to describe relation labels.";
      this.renderSentence();
      return false;
    }
    this.saving = true;
    this.renderSentence();
    const saved = await saveRelationLabelSentence(api, this.label, check.text);
    this.saving = false;
    if (!saved.ok) {
      this.error = saved.message;
      this.renderSentence();
      return false;
    }
    // Show a replaced sentence, so it can be put back.
    new Notice(`🪢 Described “${this.label}” · ${check.text}${saved.previous ? `\nReplaced: ${saved.previous}` : ""}`);
    this.close();
    if (this.afterDescribe) this.afterDescribe();
    return true;
  }

  onClose() {
    this.modalEl.removeClass("bob-cnp-modal");
    this.contentEl.empty();
  }
}
