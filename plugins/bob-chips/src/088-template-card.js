// The Ctrl+T card. A letter or the arrows select a template, the lower half
// shows what it would add, and only Return adds. It reads the store and never
// starts `bob` to draw.

// A second Return this soon after the first belongs to the card, not to the
// note under it.
const TEMPLATE_RETURN_MS = 400;
const TEMPLATE_TITLE_ID = "bob-template-title";
const TEMPLATE_EXAMPLE = [
  "task_templates:",
  "  - id: walk",
  "    draft: Take a walk @health^walk-{today}",
].join("\n");

function templateEl(parent, tag, cls, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.setAttribute("class", cls);
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

// The words after a template's name: `{ mark, text }`.
function templateBadge(plan) {
  if (plan.problem) return { mark: "⊘", text: "can't add" };
  if (plan.missing === 0) return { mark: "✓", text: "already added" };
  const isAll = plan.missing === plan.tasks.length;
  return { mark: "＋", text: isAll ? String(plan.missing) : `${plan.missing} of ${plan.tasks.length}` };
}

// What Return does with `plan`, or null when it does nothing.
function templateReturnText(plan) {
  if (!plan || plan.problem) return null;
  if (plan.missing === 0) return plan.last ? "open" : null;
  const agents = plan.agents === 0 ? "" : plan.agents === 1 ? " · starts an agent" : ` · starts ${plan.agents} agents`;
  return `add ${plan.missing}${agents}`;
}

function templateTaskFacts(task) {
  if (task.state === "always") return ["new every time", ...task.waits];
  if (task.state === "closed" || task.state === "archived") return [task.state];
  return task.waits;
}

// Shared by Ctrl+T and the inert Add preview in Make or edit chip.
function templateRenderTasks(preview, plan) {
  if (plan.problem) templateEl(preview, "div", "bob-template-problem", `⊘ ${plan.problem}`);
  for (const task of plan.tasks) {
    const row = templateEl(preview, "div", `bob-template-task${task.isAdded ? " is-added" : ""}`);
    templateEl(row, "span", "bob-template-mark", task.isAdded ? "＋" : task.state === "blocked" ? "⊘" : "✓");
    templateEl(row, "span", "bob-template-task-title", task.title);
    if (task.isAgent) {
      const agent = templateEl(row, "span", "bob-template-agent", "🤖");
      agent.setAttribute("role", "img");
      agent.setAttribute("aria-label", "starts an agent");
    }
    templateEl(row, "span", "bob-template-note", task.note);
    for (const fact of templateTaskFacts(task)) templateEl(preview, "div", "bob-template-fact", fact);
  }
  for (const warning of plan.warnings) templateEl(preview, "div", "bob-template-warning", `! ${warning}`);
}

// Swallows Return in `view` until TEMPLATE_RETURN_MS after the last one, so
// that a fast double press or a held key never types into the note.
function templateShieldReturn(view) {
  let timer = null;
  const stop = () => view.removeEventListener("keydown", onKey, true);
  const arm = () => {
    if (timer !== null) view.clearTimeout(timer);
    timer = view.setTimeout(stop, TEMPLATE_RETURN_MS);
  };
  const onKey = (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) arm();
  };
  view.addEventListener("keydown", onKey, true);
  arm();
}

function templateOpenLast(app, last) {
  const path = last.path.replace(/\.md$/, "");
  return app.workspace.openLinkText(`${path}#^${last.blockId}`, "", false);
}

class TaskTemplateModal extends CopyChipsModal {
  // `note` is the path of the open note, or null.
  constructor(app, { store, note, onClosed, selectedId = null }) {
    super(app);
    this.store = store;
    this.note = note;
    this.onClosed = onClosed;
    this.selectedId = selectedId;
    this.fromChip = selectedId !== null;
    // Why the last Return did nothing.
    this.failure = null;
    this.isShown = false;
    this.stopStore = null;
  }

  onOpen() {
    this.isShown = true;
    this.modalEl.addClass("bob-template-modal");
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    // Obsidian shows an aria-label as a tooltip.
    this.modalEl.setAttribute("aria-labelledby", TEMPLATE_TITLE_ID);
    this.contentEl.setAttribute("class", "modal-content bob-template-card");
    // The keys work wherever the focus is; this only takes it off the note.
    this.contentEl.setAttribute("tabindex", "-1");
    this.scope.register(null, null, (event) => this.onKey(event));
    this.stopStore = this.store.onChange(() => this.render());
    if (!this.store.isToday() || this.store.problem) this.store.refresh();
    else this.store.wake();
    this.render();
    this.contentEl.focus();
  }

  onClose() {
    this.isShown = false;
    if (this.stopStore) this.stopStore();
    this.stopStore = null;
    this.contentEl.textContent = "";
    if (this.onClosed) this.onClosed();
  }

  plans() {
    const { list } = this.store;
    return list ? list.templates.map((template) => templatePlan(this.app, template, this.note, this.fromChip)) : [];
  }

  selected(plans) {
    return plans.find((plan) => plan.id === this.selectedId) || plans[0] || null;
  }

  select(id) {
    this.selectedId = id;
    this.failure = null;
    this.render();
  }

  move(step) {
    const plans = this.plans();
    if (plans.length === 0) return;
    const at = plans.indexOf(this.selected(plans));
    this.select(plans[(at + step + plans.length) % plans.length].id);
  }

  // Obsidian stops a key when this returns false.
  onKey(event) {
    const { key } = event;
    const isCtrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    const isPlain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (key === "Escape" || (isPlain && key.toLowerCase() === "q") || (isCtrl && key === "[")) this.close();
    else if (key === "ArrowDown" || (isCtrl && key === "n")) this.move(1);
    else if (key === "ArrowUp" || (isCtrl && key === "p")) this.move(-1);
    else if (key === "Enter" && isPlain && !event.shiftKey) {
      if (!event.repeat) this.commit();
    } else if (isPlain && key.toLowerCase() === "e") this.editConfig();
    else if (isPlain && key.length === 1) {
      const plan = this.plans().find((candidate) => candidate.key === key.toLowerCase());
      if (plan) this.select(plan.id);
    } else if (!isPlain) return undefined;
    return false;
  }

  // Adds what is missing, or opens the last task when nothing is.
  async commit() {
    const plan = this.selected(this.plans());
    if (!templateReturnText(plan) || this.store.isAdding(plan.id)) return;
    this.failure = null;
    if (plan.missing === 0) {
      this.closeAfterReturn(this.contentEl.ownerDocument.defaultView);
      await templateOpenLast(this.app, plan.last);
      return;
    }
    const view = this.contentEl.ownerDocument.defaultView;
    const result = await this.store.add(plan.id, this.note, this.fromChip);
    if (!this.isShown) {
      if (!result.ok) commandChipNotice(`${plan.name}: ${result.reason}`);
      return;
    }
    if (result.ok && result.added > 0) this.closeAfterReturn(view);
    else {
      this.failure = result.reason;
      this.render();
    }
  }

  closeAfterReturn(view) {
    templateShieldReturn(view);
    this.close();
  }

  async editConfig() {
    this.failure = await templateOpenConfig(this.store.config);
    if (this.isShown) this.render();
  }

  render() {
    if (!this.isShown) return;
    const plans = this.plans();
    const plan = this.selected(plans);
    const card = this.contentEl;
    card.textContent = "";
    const header = templateEl(card, "div", "bob-template-header");
    templateEl(header, "span", "bob-template-header-mark", "＋").setAttribute("aria-hidden", "true");
    templateEl(header, "span", "bob-template-title", "Add tasks").setAttribute("id", TEMPLATE_TITLE_ID);
    if (plan) {
      this.renderRows(card, plans, plan);
      this.renderPreview(card, plans, plan);
    } else {
      this.renderEmpty(card);
    }
    this.renderNotes(card);
    this.renderFooter(card, plan);
  }

  renderRows(card, plans, selected) {
    const rows = templateEl(card, "div", "bob-template-rows");
    rows.setAttribute("role", "listbox");
    rows.setAttribute("aria-labelledby", TEMPLATE_TITLE_ID);
    for (const plan of plans) {
      const isSelected = plan === selected;
      const badge = templateBadge(plan);
      const kind = plan.problem ? "is-blocked" : plan.missing === 0 ? "is-done" : "is-ready";
      const row = templateEl(rows, "div", `bob-template-row ${kind}${isSelected ? " is-selected" : ""}`);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(isSelected));
      templateEl(row, "span", "bob-template-key", plan.key || "");
      templateEl(row, "span", "bob-template-name", plan.name);
      const state = templateEl(row, "span", "bob-template-state");
      templateEl(state, "span", "bob-template-mark", badge.mark);
      templateEl(state, "span", "bob-template-count", badge.text);
      row.addEventListener("click", () => this.select(plan.id));
      if (isSelected && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
    }
  }

  renderPreview(card, plans, plan) {
    const preview = templateEl(card, "div", "bob-template-preview");
    // The card keeps its size while you look through the templates.
    const heights = plans.map(({ tasks }) => tasks.reduce((lines, task) => lines + 1 + templateTaskFacts(task).length, 0));
    preview.setAttribute("style", `--bob-template-lines: ${Math.max(...heights)}`);
    templateRenderTasks(preview, plan);
  }

  renderEmpty(card) {
    const { list, problem } = this.store;
    const empty = templateEl(card, "div", "bob-template-empty");
    if (!list) {
      templateEl(empty, "div", "", problem || "Reading the templates…");
      return;
    }
    templateEl(empty, "div", "", "No templates yet. Add one to Bob's config, for example:");
    templateEl(empty, "pre", "bob-template-example", TEMPLATE_EXAMPLE);
  }

  // What is wrong with the list or the last Return.
  renderNotes(card) {
    const { list, problem, readAt } = this.store;
    const notes = templateEl(card, "div", "bob-template-notes");
    notes.setAttribute("role", "status");
    notes.setAttribute("aria-live", "polite");
    if (this.failure) templateEl(notes, "div", "bob-template-problem", `⊘ ${this.failure}`);
    if (!list) return;
    if (problem) {
      const time = [readAt.getHours(), readAt.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
      templateEl(notes, "div", "bob-template-warning", `! This list is from ${time}. ${problem}`);
    }
    for (const warning of list.warnings) templateEl(notes, "div", "bob-template-warning", `! ${warning}`);
  }

  renderFooter(card, plan) {
    const footer = templateEl(card, "div", "bob-template-footer");
    const action = (key, text, run, cls = "") => {
      const button = templateEl(footer, "button", `bob-template-action${cls}`);
      button.setAttribute("type", "button");
      // Every action has a key, and the keys never depend on the focus.
      button.setAttribute("tabindex", "-1");
      templateEl(button, "kbd", "", key);
      templateEl(button, "span", "", text);
      button.addEventListener("click", run);
    };
    if (plan && this.store.isAdding(plan.id)) {
      const spinner = templateEl(footer, "span", "bob-template-spinner");
      spinner.setAttribute("aria-hidden", "true");
      if (CopyChipsSetIcon) CopyChipsSetIcon(spinner, commandChipIconFor("running"));
      templateEl(footer, "span", "bob-template-adding", "Adding…");
    } else if (templateReturnText(plan)) {
      action("⏎", templateReturnText(plan), () => this.commit(), " is-main");
    }
    action("e", "edit config", () => this.editConfig());
    action("Esc", "close", () => this.close());
  }
}
