// Drawing the card. All note text goes in as `textContent`.

function conflictsEl(parent, tag, cls, text) {
  const el = parent.ownerDocument.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function conflictsPaintRows(parent, { rows, more, empty }) {
  const box = conflictsEl(parent, "div", "bob-conflicts-rows bob-conflicts-scroll");
  for (const { mark, pieces, note } of rows) {
    const kind = mark === "+" ? "is-added" : mark === "-" ? "is-removed" : "is-context";
    const row = conflictsEl(box, "div", `bob-conflicts-row ${kind}`);
    conflictsEl(row, "span", "bob-conflicts-mark", mark === "-" ? "−" : mark);
    const text = conflictsEl(row, "span", "bob-conflicts-text");
    for (const piece of pieces) conflictsEl(text, piece.changed ? "mark" : "span", "", piece.text);
    if (note) conflictsEl(row, "span", "bob-conflicts-note", `← ${note}`);
  }
  if (more) conflictsEl(box, "div", "bob-conflicts-more", `${conflictsPlural(more, "more line")} not shown. e shows everything.`);
  if (empty) conflictsEl(box, "div", "bob-conflicts-more", empty);
}

function conflictsPaintPane(parent, { title, text, problem, focus }) {
  const pane = conflictsEl(parent, "section", "bob-conflicts-pane");
  conflictsEl(pane, "h3", "bob-conflicts-pane-title", title);
  const body = conflictsEl(pane, "pre", "bob-conflicts-pane-text bob-conflicts-scroll");
  if (problem || !focus) {
    body.textContent = problem || text;
    if (problem) body.classList.add("is-problem");
    return;
  }
  const lines = text.split("\n");
  const part = (from, to) => lines.slice(from, to).map((line) => `${line}\n`).join("");
  const [from, to] = [focus.line - 1, focus.line - 1 + focus.lines];
  conflictsEl(body, "span", "", part(0, from));
  const place = conflictsEl(body, "span", "bob-conflicts-pane-place", part(from, to));
  conflictsEl(body, "span", "", part(to));
  body.scrollTop = Math.max(0, place.offsetTop - body.offsetTop - body.clientHeight / 3);
}

function conflictsPaintCompare(root, { panes, inspect }) {
  const box = conflictsEl(root, "div", "bob-conflicts-compare");
  for (const pane of panes) conflictsPaintPane(box, pane);
  if (!panes.length) conflictsEl(root, "p", "bob-conflicts-remark", "Bob has no text of this change to show.");
  if (inspect) {
    conflictsEl(root, "p", "bob-conflicts-remark", "To print the version that was set aside, run this in a terminal:");
    conflictsEl(root, "code", "bob-conflicts-command", inspect);
  }
}

function conflictsPaintItem(root, card, now) {
  const item = card.item();
  const { preview } = card;
  const body = conflictsEl(root, "div", "bob-conflicts-body");
  conflictsEl(body, "div", "bob-conflicts-label", item.label);
  if (!item.rows.length) conflictsEl(body, "div", "bob-conflicts-title", item.title);
  if (preview?.state === "ready") {
    for (const file of preview.files) {
      conflictsEl(body, "div", "bob-conflicts-legend", file.title);
      conflictsPaintRows(body, file);
    }
  } else {
    const legend = conflictsLegend(item);
    if (legend) conflictsEl(body, "div", "bob-conflicts-legend", legend);
    if (item.rows.length) conflictsPaintRows(body, conflictsDrawnRows(item.rows, item.insert));
  }
  for (const text of conflictsRemarks(item, now)) conflictsEl(body, "p", "bob-conflicts-remark", text);
}

function conflictsPaintActions(root, card) {
  const actions = card.actions();
  if (!actions.length) return;
  const row = conflictsEl(root, "div", "bob-conflicts-actions");
  const highlighted = card.highlighted();
  const keep = card.halted() ? null : conflictsKeepChoice(card.item());
  for (const action of actions) {
    const isIt = action.key === highlighted?.key;
    const button = conflictsEl(row, "button", "bob-conflicts-action");
    button.type = "button";
    button.tabIndex = -1;
    button.classList.toggle("is-highlighted", isIt);
    button.classList.toggle("is-destructive", Boolean(action.destructive));
    if (isIt) button.setAttribute("aria-current", "true");
    conflictsEl(button, "span", "", action.label);
    const key = isIt ? "⏎" : action.key === keep?.key ? "x" : "Tab";
    conflictsEl(button, "kbd", "bob-conflicts-key", key).setAttribute("aria-hidden", "true");
    button.addEventListener("click", () => {
      if (!card.busy) action.run();
    });
  }
  const { preview } = card;
  const warning = preview?.state === "loading" ? "Asking Bob what this would change…"
    : preview?.state === "failed" ? preview.problem
      : preview?.state === "ready" ? "Press ⏎ to do this. u takes it back."
        : highlighted?.warning ? `${highlighted.warning}.` : "";
  const also = preview && highlighted?.warning ? ` ${highlighted.warning}.` : "";
  if (warning) conflictsEl(root, "p", "bob-conflicts-warning", warning + also);
}

function conflictsHints(card) {
  if (card.compare) return [["j/k", "scroll"], ["e", "back"], ["Esc", "back"]];
  const item = card.item();
  const safe = card.safe();
  const removed = card.source.report?.removedCount || 0;
  const isRemoved = card.mode === "removed";
  return [
    card.items().length > 1 && ["j/k", "move"],
    safe.some((other) => other !== item) && ["a", `restore ${safe.length} missing`],
    item && ["e", "compare"],
    card.undoable() && ["u", "undo"],
    isRemoved ? ["r", "conflicts"] : removed > 0 && ["r", `${removed} recently removed`],
    ["Esc", isRemoved && !card.direct ? "back" : "close"],
  ].filter(Boolean);
}

function conflictsPaintCard(root, card) {
  const now = card.plugin.now();
  const { source, mode, message } = card;
  const { report, failure } = source;
  const items = card.items();
  const item = card.item();
  const isRemoved = mode === "removed";
  root.replaceChildren();
  root.classList.toggle("is-busy", card.busy);
  root.classList.toggle("is-quiet", isRemoved || (!items.length && !card.halted() && !failure));
  root.setAttribute("aria-busy", String(card.busy));

  const head = conflictsEl(root, "header", "bob-conflicts-head");
  const title = isRemoved ? "Recently removed" : card.halted() ? "⚠\uFE0E Sync stopped" : items.length || failure ? "⚠\uFE0E Conflicts" : "Conflicts";
  conflictsEl(head, "h2", "bob-conflicts-heading", title);
  if (items.length > 1) conflictsEl(head, "span", "bob-conflicts-count", `${card.at + 1} of ${items.length}`);

  if (card.halted()) {
    conflictsEl(root, "p", "bob-conflicts-halt", report.haltReason || "Vault sync needs your help.");
    conflictsEl(root, "p", "bob-conflicts-remark",
      "Nothing syncs until this is fixed. Conflicts can be read until then, but not answered.");
  }
  if (failure) {
    const since = report && source.checkedAt ? ` This list is from ${conflictsWhen(source.checkedAt, now)}.` : "";
    conflictsEl(root, "p", "bob-conflicts-stale", `${failure.message}${since}`);
  }
  if (item) {
    conflictsEl(root, "div", "bob-conflicts-place", conflictsPlace(item, now, isRemoved));
    if (card.compare) conflictsPaintCompare(root, card.compare);
    else conflictsPaintItem(root, card, now);
  } else if (card.isWaiting()) {
    conflictsEl(root, "p", "bob-conflicts-empty", "Asking Bob…");
  } else if (isRemoved && !card.removedFailure) {
    conflictsEl(root, "p", "bob-conflicts-empty", "No task was taken out in the last 14 days.");
  } else if (!isRemoved && report && !card.halted()) {
    conflictsEl(root, "p", "bob-conflicts-empty", "No conflicts");
    if (report.undo) conflictsEl(root, "p", "bob-conflicts-remark", `Last answer: ${report.undo.label}`);
  }
  if (!card.compare && !card.isWaiting()) conflictsPaintActions(root, card);

  const say = conflictsEl(root, "p", `bob-conflicts-message${message ? ` is-${message.tone}` : ""}`);
  say.setAttribute("role", "status");
  say.textContent = message ? `${message.tone === "done" ? "✓ " : ""}${message.text}` : "";
  const hints = conflictsEl(root, "footer", "bob-conflicts-hints");
  for (const [key, does] of conflictsHints(card)) {
    const hint = conflictsEl(hints, "span", "bob-conflicts-hint");
    conflictsEl(hint, "kbd", "bob-conflicts-key", key);
    conflictsEl(hint, "span", "", ` ${does}`);
  }
}
