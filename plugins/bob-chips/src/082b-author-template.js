// Inline choices, not a second modal. Arrows and clicks fill the ID and
// select it for replacement. Only an exact ID can be saved. The query and
// the ordinary multiline Copy/Run buffer stay separate when changing kinds.
class AddChipAuthorField {
  constructor(modal, fields) {
    this.modal = modal;
    this.store = modal.copyChipPlugin?.templateStore;
    this.query = "";
    const row = templateEl(fields, "div", "bob-copy-author-row bob-add-author-row");
    const label = templateEl(row, "label", "bob-copy-author-field-name", "Template");
    const column = templateEl(row, "div", "bob-add-author-column");
    // bob-text: literal template ID or name search
    this.input = templateEl(column, "input", "bob-add-author-input");
    const input = this.input;
    label.setAttribute("for", "bob-add-author-template");
    input.setAttribute("id", "bob-add-author-template");
    input.setAttribute("type", "text");
    input.setAttribute("spellcheck", "false");
    input.setAttribute("placeholder", "Find by name or ID");
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", "bob-add-author-options");
    input.value = modal.copyChipKind === "add" ? modal.copyChipSnapshot.text : "";
    this.list = templateEl(column, "div", "bob-add-author-list");
    this.list.setAttribute("id", "bob-add-author-options");
    this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", "Templates");
    this.tasks = templateEl(fields, "div", "bob-copy-author-row bob-add-author-row");
    templateEl(this.tasks, "span", "bob-copy-author-field-name", "Tasks");
    this.preview = templateEl(this.tasks, "div", "bob-add-author-preview");
    this.preview.setAttribute("aria-live", "polite");
    input.addEventListener("input", () => {
      this.query = input.value.toLowerCase().trim();
      modal.copyChipRefresh();
    });
    this.stop = this.store?.onChange(() => {
      if (modal.copyChipKind === "add") modal.copyChipRefresh();
    });
  }

  dispose() {
    this.stop?.();
  }

  prefill(text) {
    if (!this.input.value && this.store?.template(text)) this.input.value = text;
  }

  choices() {
    const templates = this.store?.list?.templates || [];
    return templates.filter(({ id, name }) => id.includes(this.query) || name.toLowerCase().includes(this.query));
  }

  choose(id) {
    this.input.value = id;
    this.query = "";
    this.modal.copyChipRefresh();
    this.input.focus();
    this.input.select();
  }

  onKey(event) {
    if (event.target !== this.input || event.isComposing || event.keyCode === 229 ||
        event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return false;
    event.preventDefault();
    event.stopPropagation();
    const choices = this.choices();
    const at = choices.findIndex(({ id }) => id === this.input.value);
    const next = at < 0 ? (step > 0 ? 0 : choices.length - 1) : (at + step + choices.length) % choices.length;
    if (choices.length) this.choose(choices[next].id);
    return true;
  }

  render(draft) {
    const choices = this.choices();
    // A name search is incomplete until a choice fills in the ID. Keep
    // showing the real error for a saved chip whose ID has disappeared.
    const choosing = !draft.add?.plan && choices.length > 0 && (!draft.text || this.query !== "");
    this.list.textContent = "";
    this.input.setAttribute("aria-expanded", String(choices.length > 0));
    this.input.setAttribute("aria-invalid", String(Boolean(draft.text && !draft.valid && !choosing)));
    commandChipRemoveAttr(this.input, "aria-activedescendant");
    for (const [index, { id, name }] of choices.entries()) {
      const selected = id === draft.text;
      const option = templateEl(this.list, "div", "bob-add-author-option");
      const key = "bob-add-author-option-" + index;
      option.setAttribute("id", key);
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(selected));
      templateEl(option, "span", "bob-add-author-name", name);
      templateEl(option, "span", "bob-add-author-id", id);
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => this.choose(id));
      if (selected) {
        this.input.setAttribute("aria-activedescendant", key);
        option.scrollIntoView?.({ block: "nearest" });
      }
    }
    this.preview.textContent = "";
    const plan = draft.add?.plan;
    this.tasks.hidden = !plan;
    if (plan) templateRenderTasks(this.preview, plan);
    return choosing;
  }
}
