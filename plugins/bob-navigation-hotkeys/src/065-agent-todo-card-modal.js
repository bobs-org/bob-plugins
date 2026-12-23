// The card that asks before a gesture arms a task with TODOs. Only `y` or a
// click on the affirmative button approves; Return never does. Everything
// else leaves the edit unapplied and hands the draft back.

const AGENT_TODO_MODIFIER_KEYS = new Set([
  "shift", "ctrl", "alt", "meta", "fn", "capslock", "numlock",
]);
// Keys an input method sends while it is still composing.
const AGENT_TODO_COMPOSING_KEYS = new Set(["dead", "process", "unidentified"]);
const AGENT_TODO_SCROLL_STEPS = Object.freeze({
  arrowdown: 0.2, arrowup: -0.2, pagedown: 0.9, pageup: -0.9,
});

class AgentTodoCardModal extends Modal {
  constructor(app, options = {}) {
    super(app);
    this.review = options.review;
    this.recipe = options.recipe || null;
    this.onSettle = typeof options.onSettle === "function" ? options.onSettle : null;
    // The keys that opened the card do nothing until they come back up.
    this.heldKeys = new Set(
      (Array.isArray(options.openingKeys) ? options.openingKeys : [])
        .map(normalizeMailCloseCardKey)
        .filter(Boolean),
    );
    this.releaseHeldKey = (event) => this.heldKeys.delete(normalizeMailCloseCardKey(event && event.key));
    this.settled = false;
    this.confirmed = false;
    this.view = null;
    this.keepButton = null;
    this.confirmButton = null;
    this.scrollEl = null;
  }

  onOpen() {
    const { contentEl, modalEl, review } = this;
    const { copy } = review;
    contentEl.empty();
    modalEl.addClass("bob-agent-todo-modal");
    contentEl.addClass("bob-agent-todo-card");
    contentEl.addClass("bob-key-card");
    // A click on the card's text keeps the keys here.
    contentEl.setAttribute("tabindex", "-1");
    modalEl.setAttribute("role", "alertdialog");
    modalEl.setAttribute("aria-modal", "true");
    modalEl.setAttribute("aria-labelledby", "bob-agent-todo-title");
    modalEl.setAttribute("aria-describedby", "bob-agent-todo-subtitle bob-agent-todo-consequence");

    const header = contentEl.createDiv({ cls: "bob-agent-todo-header" });
    const icon = header.createDiv({ cls: "bob-agent-todo-icon", attr: { "aria-hidden": "true" } });
    applyIcon(icon, "list-todo");
    const heading = header.createDiv({ cls: "bob-agent-todo-heading" });
    heading.createDiv({
      cls: "bob-agent-todo-title bob-key-card-title", text: copy.title,
      attr: { id: "bob-agent-todo-title" },
    });
    heading.createDiv({
      cls: "bob-agent-todo-subtitle", text: copy.subtitle,
      attr: { id: "bob-agent-todo-subtitle" },
    });

    const scroll = contentEl.createDiv({ cls: "bob-agent-todo-scroll" });
    this.scrollEl = scroll;
    for (const task of review.tasks) this.renderTask(scroll, task);
    if (review.possible) {
      scroll.createDiv({
        cls: "bob-agent-todo-note",
        text: "Bob Ledger Tools is unavailable, so Bob can't count these.",
      });
    }
    if (this.recipe) this.renderRecipe(scroll);

    contentEl.createDiv({
      cls: "bob-agent-todo-consequence", text: copy.consequence,
      attr: { id: "bob-agent-todo-consequence" },
    });
    const actions = contentEl.createDiv({ cls: "bob-agent-todo-actions" });
    this.keepButton = actions.createEl("button", {
      cls: "mod-cta bob-agent-todo-keep", text: copy.keep, attr: { type: "button" },
    });
    this.keepButton.addEventListener("click", () => this.settle(false));
    this.confirmButton = actions.createEl("button", {
      cls: "mod-warning bob-agent-todo-confirm", text: copy.confirm,
      attr: { type: "button", "aria-keyshortcuts": "y" },
    });
    this.confirmButton.createSpan({ cls: "bob-key-card-key", text: "y", attr: { "aria-hidden": "true" } });
    this.confirmButton.addEventListener("click", () => this.settle(true));
    contentEl.createDiv({
      cls: "bob-agent-todo-footer bob-key-card-footer",
      text: `y: ${copy.confirm.toLowerCase()} · any other key: ${copy.keep.toLowerCase()}`,
    });

    contentEl.addEventListener("keydown", (event) => this.handleKey(event));
    this.view = mailCloseCardWindow(this) || (typeof window === "undefined" ? null : window);
    if (this.view && typeof this.view.addEventListener === "function") {
      this.view.addEventListener("keyup", this.releaseHeldKey, true);
    }
    const focus = () => this.focusButton(this.keepButton);
    if (this.view && typeof this.view.setTimeout === "function") this.view.setTimeout(focus, 0);
    else focus();
  }

  renderTask(parent, task) {
    const group = parent.createDiv({ cls: "bob-agent-todo-task" });
    // One task is already named in the subtitle.
    if (this.review.armedCount > 1) {
      const head = group.createDiv({ cls: "bob-agent-todo-task-head" });
      head.createSpan({ cls: "bob-agent-todo-task-title", text: task.title });
      head.createSpan({
        cls: "bob-agent-todo-task-path", text: task.line ? `${task.path}:${task.line}` : task.path,
      });
      head.createSpan({
        cls: "bob-agent-todo-count", text: task.count === null ? "TODO ?" : `TODO ${task.count}`,
      });
    }
    const list = group.createEl("ul", { cls: "bob-agent-todo-list" });
    for (const excerpt of task.excerpts) {
      const row = list.createEl("li", { cls: "bob-agent-todo-row" });
      if (excerpt.header) row.createSpan({ cls: "bob-agent-todo-marker", text: excerpt.header });
      if (excerpt.text) {
        row.createSpan({
          cls: excerpt.header ? "bob-agent-todo-body" : "bob-agent-todo-line",
          text: excerpt.header ? ` ${excerpt.text}` : excerpt.text,
        });
      }
    }
  }

  // A recipe change that needs its own look is part of the same question.
  renderRecipe(parent) {
    const section = parent.createDiv({ cls: "bob-agent-todo-recipe" });
    section.createDiv({ cls: "bob-agent-todo-recipe-title", text: "This also changes the recipe" });
    for (const [label, text] of [["Before", this.recipe.before], ["After", this.recipe.after]]) {
      section.createDiv({ cls: "bob-agent-todo-recipe-label", text: label });
      section.createEl("pre", { cls: "bob-agent-todo-recipe-text", text });
    }
  }

  focusButton(button) {
    try {
      if (!this.settled && button) button.focus();
    } catch (_error) {
      // Focus is a convenience; the buttons still work.
    }
  }

  handleKey(event) {
    if (!event || this.settled) return;
    const key = normalizeMailCloseCardKey(event.key);
    event.stopPropagation();
    // A modifier on its own is the start of a chord, not an answer.
    if (AGENT_TODO_MODIFIER_KEYS.has(key)) return;
    event.preventDefault();
    if (event.isComposing || event.keyCode === 229 || AGENT_TODO_COMPOSING_KEYS.has(key)) return;
    if (Object.hasOwn(AGENT_TODO_SCROLL_STEPS, key)) {
      const el = this.scrollEl;
      el.scrollTop += AGENT_TODO_SCROLL_STEPS[key] * (el.clientHeight || 0);
      return;
    }
    if (event.repeat || this.heldKeys.has(key)) return;
    const chord = event.ctrlKey || event.metaKey || event.altKey;
    if (key === "tab") {
      this.focusButton(event.target === this.keepButton ? this.confirmButton : this.keepButton);
      return;
    }
    this.settle(key === "y" && !chord);
  }

  settle(confirmed) {
    if (this.settled) return;
    this.settled = true;
    this.confirmed = confirmed === true;
    this.close();
  }

  // Also Esc through the modal scope, or a click outside: neither approves.
  onClose() {
    this.settled = true;
    try {
      if (this.view && typeof this.view.removeEventListener === "function") {
        this.view.removeEventListener("keyup", this.releaseHeldKey, true);
      }
    } catch (_error) {
      // A closed pop-out window has nothing left to release.
    }
    this.view = null;
    this.contentEl.empty();
    const callback = this.onSettle;
    this.onSettle = null;
    if (callback) callback(this.confirmed);
  }
}
