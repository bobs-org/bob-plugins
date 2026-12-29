// The Agent stage's DOM. The skeleton is built once, and a repaint replaces
// only the regions whose content changed, so focus, scroll and height stay put.

const TASK_CARD_AGENT_RECIPE_TAGS = Object.freeze({ keep: "span", dim: "span", add: "ins", remove: "del" });

function taskCardAgentControl(el, act) {
  // The list keeps the focus, so every letter stays a key after a click.
  el.addEventListener("mousedown", (event) => event.preventDefault());
  el.addEventListener("click", (event) => {
    event.preventDefault();
    act();
  });
  return el;
}

// `place` is the linked task's note, `{ path, name }`, or null on the task itself.
function renderTaskCardAgentHeader(contentEl, { title, place, act }) {
  const rootEl = contentEl.createDiv({ cls: "bob-task-card-agent" });
  const headerEl = rootEl.createDiv({ cls: "bob-cnp-header" });
  applyIcon(headerEl.createDiv({ cls: "bob-cnp-header-icon", attr: { "aria-hidden": "true" } }), "bot");
  const textEl = headerEl.createDiv({ cls: "bob-cnp-header-text" });
  textEl.createDiv({ cls: "bob-cnp-title", text: "Agent", attr: { id: "bob-task-card-agent-title" } });
  textEl.createDiv({ cls: "bob-cnp-subtitle", text: title, attr: { title } });
  if (place) {
    textEl.createDiv({ cls: "bob-cnp-subtitle bob-task-card-agent-place", text: `In ${place.name}`, attr: { title: place.path } });
  }
  const backEl = headerEl.createEl("button", {
    cls: "bob-task-card-back bob-key-card-key", text: "Back",
    attr: { type: "button", "aria-label": "Back to Task Card" },
  });
  taskCardAgentControl(backEl, () => act("back"));
  return { rootEl, backEl };
}

// `act(action, value)` runs `select`, `extra`, `model`, `machine`, `launch`,
// `take-back`, `edit`, `retry` and `back`.
function renderTaskCardAgentSkeleton(contentEl, { title, place, act }) {
  const { rootEl, backEl } = renderTaskCardAgentHeader(contentEl, { title, place, act });

  const statusEl = rootEl.createDiv({ cls: "bob-task-card-agent-status", attr: { role: "status" } });
  const listEl = rootEl.createDiv({
    cls: "bob-task-card-agent-list",
    attr: { role: "listbox", tabindex: "0", "aria-label": "Workflow" },
  });
  const optionsEl = rootEl.createDiv({
    cls: "bob-task-card-agent-options", attr: { role: "group", "aria-label": "Extras, model and machine" },
  });
  const boxEl = rootEl.createDiv({
    cls: "bob-task-card-agent-writes", attr: { role: "group", "aria-label": "Writes" },
  });
  boxEl.createDiv({ cls: "bob-task-card-agent-writes-label", text: "Writes", attr: { "aria-hidden": "true" } });
  const writesEl = boxEl.createDiv({ cls: "bob-task-card-agent-writes-body" });
  const alsoEl = boxEl.createDiv({ cls: "bob-task-card-agent-also" });
  const checkEl = rootEl.createDiv({ cls: "bob-task-card-agent-check", attr: { role: "status" } });
  const issuesEl = rootEl.createDiv({ cls: "bob-task-card-agent-issues" });
  const footerEl = rootEl.createDiv({ cls: "bob-cnp-footer bob-task-card-agent-footer" });
  return {
    rootEl, backEl, statusEl, listEl, optionsEl, capacityEl: null, writesEl, alsoEl, checkEl, issuesEl, footerEl,
    act, painted: {},
  };
}

function taskCardAgentRegion(els, name, value, draw) {
  const el = els[`${name}El`];
  const key = JSON.stringify(value);
  if (els.painted[name] === key) return;
  els.painted[name] = key;
  // A button reached with Tab keeps the focus when its region is redrawn.
  const active = typeof document === "undefined" ? null : document.activeElement;
  const held = active && active !== el && typeof el.contains === "function" && el.contains(active)
    ? active.getAttribute("data-bob-agent") : null;
  el.empty();
  draw(el);
  if (held !== null) (el.querySelector(`[data-bob-agent="${held}"]`) || els.listEl).focus();
}

function drawTaskCardAgentStatus(el, status) {
  el.className = `bob-task-card-agent-status${status ? ` is-${status.tone}` : " is-off"}`;
  if (!status) return;
  el.createDiv({ cls: "bob-task-card-agent-status-text", text: status.text });
  el.createDiv({ cls: "bob-task-card-agent-status-detail", text: status.detail });
}

function drawTaskCardAgentRows(el, rows, act) {
  for (const row of rows) {
    const rowEl = el.createDiv({
      cls: `bob-key-card-row bob-task-card-agent-row${row.selected ? " is-selected" : ""}${row.enabled && !row.reason ? "" : " is-dimmed"}`,
      attr: {
        id: `bob-task-card-agent-row-${row.id}`, role: "option",
        "aria-selected": String(row.selected), "aria-disabled": String(!row.enabled),
      },
    });
    rowEl.createSpan({ cls: "bob-task-card-agent-pointer", text: row.selected ? "❯" : "", attr: { "aria-hidden": "true" } });
    rowEl.createEl("kbd", { cls: "bob-cnp-kbd", text: row.key });
    rowEl.createSpan({ cls: "bob-task-card-agent-name", text: row.name });
    rowEl.createSpan({
      cls: `bob-task-card-agent-hint${row.reason ? " is-reason" : ""}`, text: row.reason ? `⚠ ${row.reason}` : row.hint,
    });
    taskCardAgentControl(rowEl, () => act("select", row.id));
  }
  const selected = rows.find((row) => row.selected);
  if (selected) el.setAttribute("aria-activedescendant", `bob-task-card-agent-row-${selected.id}`);
  else el.removeAttribute("aria-activedescendant");
}

function drawTaskCardAgentPill(el, pill, tag = "span") {
  const pillEl = el.createEl(tag, {
    cls: `bob-task-card-agent-machine${pill.kind === "named" ? "" : ` is-${pill.kind}`}`,
    text: `${pill.kind === "unknown" ? "⚠ " : ""}@${pill.name}`,
    attr: { title: taskSaseMachineTitle(pill) || "", ...(pill.color ? { "data-bob-machine-color": pill.color } : {}) },
  });
  const hue = TASK_SASE_MACHINE_HUE_COLORS[pill.color];
  if (hue) pillEl.setAttribute("style", `--bob-task-card-agent-machine-color: var(--color-${hue})`);
}

// The chosen machine's free room from Bob Ledger Tools (`api.machineCapacity`),
// updated in place so live changes never move focus or selection.
function drawTaskCardAgentCapacity(el, capacity) {
  el.className = `bob-task-card-agent-capacity${capacity ? ` is-${capacity.tone}` : " is-off"}`;
  if (!capacity) {
    el.removeAttribute("title");
    return;
  }
  if (capacity.title) el.setAttribute("title", capacity.title);
  else el.removeAttribute("title");
  el.createSpan({ cls: "bob-task-card-agent-capacity-sep", text: "·", attr: { "aria-hidden": "true" } });
  el.createSpan({ cls: "bob-task-card-agent-capacity-text", text: capacity.headline });
}

// Extras get one line, model and machine the next, so a longer value never
// pushes a chip onto a new line.
function drawTaskCardAgentOptions(el, { extras, model, machine }, act, els = null) {
  const group = () => el.createDiv({ cls: "bob-task-card-agent-group" });
  const extrasEl = extras.length ? group() : null;
  const choicesEl = model || machine ? group() : null;
  const option = (parentEl, id, key, label, { on, enabled = true, reason = "" } = {}) => {
    const buttonEl = parentEl.createEl("button", {
      cls: `bob-task-card-agent-option${on ? " is-on" : ""}${enabled && !reason ? "" : " is-dimmed"}`,
      attr: {
        type: "button", "data-bob-agent": id, "aria-disabled": String(!enabled),
        ...(on === undefined ? {} : { "aria-pressed": String(on) }), ...(reason ? { title: reason } : {}),
      },
    });
    buttonEl.createEl("kbd", { cls: "bob-cnp-kbd", text: key });
    buttonEl.createSpan({ cls: "bob-task-card-agent-option-name", text: label });
    return buttonEl;
  };
  for (const extra of extras) {
    const buttonEl = option(extrasEl, `extra-${extra.key}`, extra.key, extra.name, extra);
    // An unknown macro says so here too: a tooltip alone is easy to miss. A
    // chip that is off has its reason on every row above.
    buttonEl.createSpan({
      cls: "bob-task-card-agent-mark", text: extra.on ? "✓" : "", attr: { "aria-hidden": "true" },
    });
    if (extra.enabled && extra.reason) buttonEl.createSpan({ cls: "bob-task-card-agent-hint is-reason", text: `⚠ ${extra.reason}` });
    taskCardAgentControl(buttonEl, () => act("extra", extra.key));
  }
  if (model) {
    const buttonEl = option(choicesEl, "model", "m", "Model", model);
    buttonEl.createSpan({ cls: "bob-task-card-agent-value", text: model.value });
    taskCardAgentControl(buttonEl, () => act("model"));
  }
  if (machine) {
    const buttonEl = option(choicesEl, "machine", "@", "Machine");
    const { pill } = machine;
    if (!pill || pill.kind === "default") {
      buttonEl.createSpan({ cls: `bob-task-card-agent-value${pill ? " is-default" : ""}`, text: "default" });
    }
    if (pill) drawTaskCardAgentPill(buttonEl, pill);
    const capacityEl = buttonEl.createSpan({ cls: "bob-task-card-agent-capacity is-off" });
    if (els) {
      els.capacityEl = capacityEl;
      delete els.painted.capacity;
    }
    taskCardAgentControl(buttonEl, () => act("machine"));
  } else if (els) {
    els.capacityEl = null;
    delete els.painted.capacity;
  }
}

// Issues are ranges in the draft. `at` is where this piece starts in it.
function taskCardAgentSegmentIssues(issues, at, length) {
  return issues.filter(({ from, to }) => from < at + length && to > at).map((issue) => ({
    ...issue, from: Math.max(0, issue.from - at), to: Math.min(length, issue.to - at),
  }));
}

// `recipes` is the bob-sase painter. Without it the text is plain, never less.
function drawTaskCardAgentWrites(el, { writes, pills, issues }, recipes) {
  if (!writes) {
    el.createSpan({ cls: "bob-task-card-agent-empty", text: "Nothing" });
    return;
  }
  const lineEl = el.createDiv({ cls: "bob-task-card-agent-tags" });
  for (const { kind, text } of writes.tags) {
    lineEl.createEl(TASK_CARD_AGENT_RECIPE_TAGS[kind], {
      cls: `bob-task-card-agent-tag${kind === "dim" ? " is-dimmed" : ""}`, text,
    });
  }
  writes.machines.forEach(({ kind }, index) => {
    drawTaskCardAgentPill(lineEl.createEl(TASK_CARD_AGENT_RECIPE_TAGS[kind]), pills[index]);
  });
  const recipeEl = el.createDiv({ cls: "bob-task-card-agent-recipe" });
  let at = 0;
  for (const { kind, text } of writes.recipe) {
    const partEl = recipeEl.createEl(TASK_CARD_AGENT_RECIPE_TAGS[kind], { cls: "bob-task-card-agent-part" });
    try {
      if (!recipes) throw new Error("no painter");
      recipes.paint(partEl, text, kind === "remove" ? [] : taskCardAgentSegmentIssues(issues, at, text.length));
    } catch (_error) {
      partEl.empty();
      partEl.setText(text);
    }
    if (kind !== "remove") at += text.length;
  }
  if (!writes.recipe.length) recipeEl.createSpan({ cls: "bob-task-card-agent-empty", text: "No recipe" });
}

// Today's link, the new lane and the new block ID, on one line.
function drawTaskCardAgentAlso(el, parts) {
  el.className = `bob-task-card-agent-also${parts.length ? "" : " is-off"}`;
  for (const { kind, text } of parts) el.createSpan({ cls: `bob-task-card-agent-also-part is-${kind}`, text });
}

function drawTaskCardAgentCheck(el, { destination, state, forLine, waits, message }) {
  el.className = `bob-task-card-agent-check is-${state.tone}`;
  const lineEl = el.createDiv({ cls: "bob-task-card-agent-check-line" });
  lineEl.createSpan({ cls: "bob-task-card-agent-destination", text: destination });
  lineEl.createSpan({ cls: "bob-task-card-agent-state", text: state.text });
  if (forLine) el.createDiv({ cls: "bob-task-card-agent-for", text: forLine });
  if (waits) {
    el.createDiv({ cls: `bob-task-card-agent-waits${waits.amber ? " is-amber" : ""}`, text: waits.text });
  }
  el.createDiv({ cls: `bob-task-card-agent-message is-${message.tone}`, text: message.text });
}

function drawTaskCardAgentFooter(el, actions, act) {
  for (const { id, key, label, enabled } of actions) {
    const buttonEl = el.createEl("button", {
      cls: `bob-cnp-hint bob-task-card-agent-action${enabled ? "" : " is-dimmed"}`,
      attr: { type: "button", "data-bob-agent": id, "aria-disabled": String(!enabled) },
    });
    buttonEl.createEl("kbd", { cls: "bob-cnp-kbd", text: key });
    buttonEl.createSpan({ cls: "bob-cnp-hint-label", text: label });
    taskCardAgentControl(buttonEl, () => act(id));
  }
}

// `extra` is `{ recipes, machines, issues }`: the painter, the machine list for
// pill colors, and the recipe checker's issues on this draft.
function paintTaskCardAgentView(els, view, { recipes = null, machines = null, issues = [] } = {}) {
  const { act } = els;
  taskCardAgentRegion(els, "status", view.status, (el) => drawTaskCardAgentStatus(el, view.status));
  taskCardAgentRegion(els, "list", view.rows, (el) => drawTaskCardAgentRows(el, view.rows, act));
  const options = {
    extras: view.extras,
    model: view.model,
    machine: view.machine ? { pill: view.machine.pill } : null,
  };
  taskCardAgentRegion(els, "options", options, (el) => drawTaskCardAgentOptions(el, options, act, els));
  if (els.capacityEl) {
    const capacity = view.machine ? view.machine.capacity : null;
    taskCardAgentRegion(els, "capacity", capacity, (el) => drawTaskCardAgentCapacity(el, capacity));
  }
  const { writes } = view;
  const pills = writes ? writes.machines.map(({ name }) =>
    taskSaseMachinePillFor(name, true, machines) || { kind: "unknown", name, color: null }) : [];
  const box = { writes, pills, issues };
  taskCardAgentRegion(els, "writes", { ...box, painted: Boolean(recipes) },
    (el) => drawTaskCardAgentWrites(el, box, recipes));
  const also = writes ? writes.also : [];
  taskCardAgentRegion(els, "also", also, (el) => drawTaskCardAgentAlso(el, also));
  const check = {
    destination: view.destination, state: view.state, forLine: view.forLine, waits: view.waits, message: view.message,
  };
  taskCardAgentRegion(els, "check", check, (el) => drawTaskCardAgentCheck(el, check));
  taskCardAgentRegion(els, "issues", view.issues, (el) => {
    for (const issue of view.issues) el.createDiv({ text: `⚠ ${issue}` });
  });
  taskCardAgentRegion(els, "footer", view.actions, (el) => drawTaskCardAgentFooter(el, view.actions, act));
}
