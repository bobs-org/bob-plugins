function saseCardFold(fence, expanded) {
  const count = fence.payloadLines.length;
  const foldable = count > 6;
  return { count, foldable, visible: foldable && !expanded ? 1 : count };
}

function saseCardBadges(fence, preview, diagnostics, machine = null) {
  const block = preview?.ok !== false && preview?.sase_block;
  const available = block?.present && block.digest;
  const project = available ? saseProject(preview)
    : saseProjectLabel(/^\s*\+([\w.-]+)(?=\s|$)/u.exec(fence.text)?.[1]);
  const override = !available || preview.route?.via === "sase_block";
  const error = diagnostics?.some(d => d?.severity === 1);
  const warning = diagnostics?.some(d => d?.severity === 2);
  return {
    project: project ? (override ? "+" + project + " ↗" : "↳ " + project) : null,
    override: !!project && override,
    machine: machine || null,
    public: !!available && preview.visibility === "public",
    gate: !!available && block.requires_cmdsub_gate === true,
    issue: error ? "error" : warning ? "warning" : null,
  };
}

function saseCardData(plugin, path, fence, todos = []) {
  const document = saseDocument(plugin, path, fence);
  // `plugin.saseMachines` is the test injection point. Production refreshes
  // it in `scan`; until then (and in unit tests) the render path stays
  // require-free and shows no pill.
  return {
    fence, todos, tokens: document?.tokens, diagnostics: document?.diagnostics,
    preview: plugin.documents?.previewFor(path, fence),
    machine: taskSaseMachinePillFor(
      fence.machine || null, taskSaseOwnerArmed(fence.owner), plugin?.saseMachines ?? null),
  };
}

function saseSameCardMachine(a, b) {
  const prev = a || null;
  const next = b || null;
  if (!prev || !next) return prev === next;
  return prev.kind === next.kind && prev.name === next.name && prev.color === next.color;
}

function saseSameCard(a, b) {
  if (!a || a.tokens !== b.tokens || a.diagnostics !== b.diagnostics || a.preview !== b.preview) return false;
  if (!saseSameCardMachine(a.machine, b.machine) || !saseSameTodos(a.todos, b.todos)) return false;
  const prev = a.fence;
  const next = b.fence;
  // A new Text creates new fence objects, even for edits after this card.
  // Reuse its DOM only if the click targets are still identical.
  return prev === next || (prev.from === next.from && prev.contentColumn === next.contentColumn &&
    prev.text === next.text && prev.payloadStarts.length === next.payloadStarts.length &&
    prev.payloadStarts.every((offset, i) => offset === next.payloadStarts[i]));
}

// The browser hit-tests the actual drawn glyphs, including wrapped text,
// tabs, astral characters and the boundaries between colored spans.
function saseCardOffset(fence, row, x, y) {
  if (!row) return fence.payloadStarts[0] ?? fence.from;
  const line = Number(row.dataset.saseRow);
  const doc = row.ownerDocument;
  const caret = doc.caretPositionFromPoint?.(x, y);
  const range = caret ? null : doc.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode ?? range?.startContainer;
  const offset = caret?.offset ?? range?.startOffset;
  if (!node || !row.contains(node)) return fence.payloadStarts[line];
  const prefix = doc.createRange();
  prefix.selectNodeContents(row);
  prefix.setEnd(node, offset);
  let character = prefix.toString().length;
  // Caret APIs round the right half of a glyph to the *next* insertion
  // point. Test the preceding glyph before accepting that boundary.
  if (node.nodeType === 3 && offset > 0) {
    const width = /[\uDC00-\uDFFF]/.test(node.data[offset - 1]) ? 2 : 1;
    prefix.setStart(node, offset - width);
    const box = prefix.getBoundingClientRect();
    if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) character -= width;
  }
  return saseOffset(fence, { line, character });
}

function saseCardBody(body, fence, tokens, visible, todos = []) {
  const { Decoration } = require("@codemirror/view");
  const lines = fence.payloadLines.slice(0, visible);
  const ranges = saseTokenRanges(Decoration, { ...fence, payloadLines: lines }, tokens);
  let index = 0;
  for (const [line, text] of lines.entries()) {
    const row = body.createDiv({ cls: "bob-sase-row" });
    row.dataset.saseRow = String(line);
    const start = fence.payloadStarts[line];
    const marks = todos.filter(mark => mark.line === line);
    let column = 0;
    while (index < ranges.length && ranges[index].from < start + text.length) {
      const { from, to, value } = ranges[index++];
      if (from < start + column) continue;
      if (from > start + column) saseAppendTodos(row, text.slice(column, from - start), column, marks);
      const span = row.createSpan({ cls: value.spec.class });
      saseAppendTodos(span, text.slice(from - start, to - start), from - start, marks);
      if (value.spec.attributes) span.setAttribute("style", value.spec.attributes.style);
      column = to - start;
    }
    saseAppendTodos(row, text.slice(column), column, marks);
  }
}

// One renderer for Reading View and Live Preview. Only the latter has an
// EditorView. Keep disclosure state local to this pane through async paints.
function saseRenderCard(root, data, view) {
  const { fence, tokens, diagnostics, preview, machine, todos } = data;
  const badges = saseCardBadges(fence, preview, diagnostics, machine);
  const expanded = root.querySelector(".bob-sase-toggle")?.getAttribute("aria-expanded") === "true";
  const fold = saseCardFold(fence, expanded);
  root.replaceChildren();
  const card = root.createDiv({ cls: "bob-sase-card" });
  const header = card.createDiv({ cls: "bob-sase-header" });
  const mark = header.createSvg("svg", { attr: {
    viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": "1.75",
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
  } });
  mark.createSvg("path", { attr: { d: "M6 3.5 1.5 8l4.5 4.5 M10 3.5l4.5 4.5L10 12.5" } });
  if (badges.project) {
    header.createSpan({
      cls: badges.override ? "bob-sase-route is-override" : "bob-sase-route",
      text: badges.project,
    });
  }
  if (badges.machine) {
    const pill = header.createSpan({
      cls: "bob-sase-machine" + (badges.machine.kind === "named" ? "" : " is-" + badges.machine.kind),
      text: "@" + badges.machine.name,
    });
    if (badges.machine.color && TASK_SASE_MACHINE_HUE_COLORS[badges.machine.color]) {
      pill.setAttribute("style", "--bob-sase-machine-color: var(--color-"
        + TASK_SASE_MACHINE_HUE_COLORS[badges.machine.color] + ")");
    }
    const title = taskSaseMachineTitle(badges.machine);
    if (title) {
      pill.title = title;
      pill.setAttribute("aria-label", title);
    }
  }
  if (badges.public) header.createSpan({ cls: "bob-sase-public", text: "Public" });
  if (badges.gate) {
    const gate = header.createSpan({ cls: "bob-sase-gate", text: "Launch gate" });
    gate.title = "Launch needs explicit confirmation for command substitution.";
    gate.setAttribute("aria-label", gate.title);
  }
  if (badges.issue) {
    const dot = header.createSpan({ cls: "bob-sase-dot bob-sase-" + badges.issue });
    dot.title = badges.issue === "error" ? "Recipe contains errors" : "Recipe contains warnings";
    dot.setAttribute("aria-label", dot.title);
  }
  const body = card.createDiv({ cls: "bob-sase-body" });
  const display = open => {
    const { visible } = saseCardFold(fence, open);
    card.classList.toggle("is-folded", visible < fold.count);
    card.classList.toggle("is-multiline", visible > 1);
    body.replaceChildren();
    saseCardBody(body, fence, tokens, visible, todos);
    view?.requestMeasure();
  };
  if (fold.foldable) {
    const toggle = header.createEl("button", { cls: "bob-sase-toggle", text: fold.count + " lines" });
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      display(open);
    });
  }
  display(expanded);
  if (view) {
    card.addEventListener("mousedown", event => event.preventDefault());
    card.addEventListener("click", event => {
      event.stopPropagation();
      const row = event.target.closest(".bob-sase-row");
      const anchor = saseCardOffset(fence, row, event.clientX, event.clientY);
      if (anchor == null) return;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    });
  }
}
