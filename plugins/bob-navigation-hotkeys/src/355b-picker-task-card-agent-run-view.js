// The run face's DOM: the agents of a linked task, and what to do about them.
// It shares the header, the status line, the message and the footer with the
// composer. Every string from an agent note is set as text.

function renderTaskCardAgentRunSkeleton(contentEl, { title, place, act }) {
  const { rootEl, backEl } = renderTaskCardAgentHeader(contentEl, { title, place, act });
  const statusEl = rootEl.createDiv({ cls: "bob-task-card-agent-status", attr: { role: "status" } });
  const listEl = rootEl.createDiv({
    cls: "bob-task-card-agent-runs", attr: { role: "listbox", tabindex: "0", "aria-label": "Agents" },
  });
  const actsEl = rootEl.createDiv({ cls: "bob-task-card-agent-acts", attr: { role: "group", "aria-label": "Actions" } });
  const messageEl = rootEl.createDiv({ cls: "bob-task-card-agent-message", attr: { role: "status" } });
  const footerEl = rootEl.createDiv({ cls: "bob-cnp-footer bob-task-card-agent-footer" });
  return { rootEl, backEl, statusEl, listEl, actsEl, messageEl, footerEl, act, painted: {} };
}

function drawTaskCardAgentRun(el, run, several, act) {
  const runEl = el.createDiv({
    cls: `bob-task-card-agent-run is-${run.tone}${several && run.selected ? " is-selected" : ""}`,
    attr: { id: `bob-task-card-agent-run-${run.index}`, role: "option", "aria-selected": String(run.selected), title: run.tooltip },
  });
  if (several) {
    const pickEl = runEl.createDiv({ cls: "bob-task-card-agent-run-pick" });
    pickEl.createSpan({ cls: "bob-task-card-agent-pointer", text: run.selected ? "❯" : "", attr: { "aria-hidden": "true" } });
    if (run.key) pickEl.createEl("kbd", { cls: "bob-cnp-kbd", text: run.key });
  }
  const bodyEl = runEl.createDiv({ cls: "bob-task-card-agent-run-body" });
  const lineEl = bodyEl.createDiv({ cls: "bob-task-card-agent-run-line" });
  const stateEl = lineEl.createSpan({ cls: "bob-task-card-agent-run-state" });
  stateEl.createSpan({ cls: "bob-task-card-agent-run-shape", text: run.shape, attr: { "aria-hidden": "true" } });
  stateEl.createSpan({ text: run.word });
  lineEl.createSpan({ cls: "bob-task-card-agent-run-name", text: run.name });
  if (run.mark) lineEl.createSpan({ cls: `bob-task-card-agent-run-mark${run.mark.kind === "blocked" ? " is-blocked" : ""}`, text: run.mark.text });
  const factsEl = lineEl.createSpan({ cls: "bob-task-card-agent-run-facts" });
  if (run.machine) drawTaskCardAgentPill(factsEl, run.machine);
  if (run.duration) factsEl.createSpan({ text: run.duration });
  // A size with nothing beside it doesn't need a line of its own.
  const alone = !run.label && !run.bar && !run.count;
  if (alone && run.extra) factsEl.createSpan({ text: run.extra });

  const detailEl = bodyEl.createDiv({ cls: "bob-task-card-agent-run-detail" });
  if (run.label) detailEl.createSpan({ cls: "bob-task-card-agent-run-label", text: run.label });
  if (run.bar) {
    // The count beside it says the same in words.
    const barEl = detailEl.createSpan({ cls: "bob-task-card-agent-bar", attr: { "aria-hidden": "true" } });
    for (let i = 0; i < run.bar.cells; i += 1) {
      barEl.createSpan({ cls: `bob-task-card-agent-bar-cell${i < run.bar.filled ? " is-done" : ""}` });
    }
  }
  if (run.count) detailEl.createSpan({ cls: "bob-task-card-agent-run-count", text: run.count });
  if (!alone && run.extra) detailEl.createSpan({ cls: "bob-task-card-agent-run-extra", text: run.extra });
  if (run.status) bodyEl.createDiv({ cls: "bob-task-card-agent-run-note", text: run.status });
  // A click on the picked agent opens it, like Enter.
  taskCardAgentControl(runEl, () => (run.selected ? act("launch") : act("select", run.id)));
}

function drawTaskCardAgentRuns(el, runs, act) {
  const several = runs.length > 1;
  el.className = `bob-task-card-agent-runs${several ? " is-several" : ""}`;
  runs.forEach((run, index) => drawTaskCardAgentRun(el, { ...run, index }, several, act));
  const selected = runs.findIndex((run) => run.selected);
  if (selected >= 0) el.setAttribute("aria-activedescendant", `bob-task-card-agent-run-${selected}`);
  else el.removeAttribute("aria-activedescendant");
}

function drawTaskCardAgentActs(el, rows, act) {
  for (const row of rows) {
    const rowEl = el.createEl("button", {
      cls: `bob-task-card-agent-row bob-task-card-agent-act${row.main ? " is-selected" : ""}${row.enabled ? "" : " is-dimmed"}`,
      attr: { type: "button", "data-bob-agent": `row-${row.id}`, "aria-disabled": String(!row.enabled) },
    });
    rowEl.createSpan({ cls: "bob-task-card-agent-pointer", text: row.main ? "❯" : "", attr: { "aria-hidden": "true" } });
    rowEl.createEl("kbd", { cls: "bob-cnp-kbd", text: row.key });
    rowEl.createSpan({ cls: "bob-task-card-agent-name", text: row.name });
    rowEl.createSpan({ cls: "bob-task-card-agent-hint", text: row.hint });
    taskCardAgentControl(rowEl, () => act(row.id));
  }
}

function paintTaskCardAgentRunView(els, view) {
  const { act } = els;
  taskCardAgentRegion(els, "status", view.status, (el) => drawTaskCardAgentStatus(el, view.status));
  taskCardAgentRegion(els, "list", view.runs, (el) => drawTaskCardAgentRuns(el, view.runs, act));
  taskCardAgentRegion(els, "acts", view.rows, (el) => drawTaskCardAgentActs(el, view.rows, act));
  taskCardAgentRegion(els, "message", view.message, (el) => {
    el.className = `bob-task-card-agent-message is-${view.message.tone}`;
    el.createSpan({ text: view.message.text });
  });
  taskCardAgentRegion(els, "footer", view.actions, (el) => drawTaskCardAgentFooter(el, view.actions, act));
}
