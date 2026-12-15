// Beats sheet chrome: header, filter, the shared plan body, footer keys,
// help, and the Place-all confirm. Row markup comes from beatsBuildPlan.
const BEATS_SHEET_KEYS = Object.freeze([
  ["j / k", "Move between beats"],
  ["↑ / ↓ · Ctrl+N / Ctrl+P", "Move between beats"],
  ["J / K", "Move this beat down or up among its siblings"],
  ["h", "Pick a host: the beat becomes a fold there, and an anchor brings its folds"],
  ["a", "Make it an anchor"],
  ["m", "Move it, and any folds it carries, to another section"],
  ["c", "Edit its one-line cue"],
  ["Tab / Shift+Tab", "Next / previous section"],
  ["p", "Place it, or take it back to To write"],
  ["P", "Place an anchor and its to-write folds"],
  ["l", "Later; again brings it back"],
  ["x", "Cut; again brings it back"],
  ["u", "Undo the last gesture"],
  ["o", "Open the record"],
  ["Enter", "Go to its section in the post"],
  ["/", "Filter; Enter returns to the rows, Esc clears it"],
  ["?", "List the keys"],
  ["Esc · q · Ctrl+[", "Back out, then close"],
]);

function beatsSheetEl(doc, tag, className, text) {
  const node = typeof beatsEl === "function"
    ? beatsEl(doc, tag, className, text)
    : (() => {
      const created = doc.createElement(tag);
      if (className) created.className = className;
      if (text !== undefined && text !== null && text !== "") created.textContent = text;
      return created;
    })();
  return node;
}

function beatsSheetButton(doc, className, text, spec) {
  if (typeof beatsButton === "function") return beatsButton(doc, className, text, spec);
  const button = beatsSheetEl(doc, "button", className, text);
  button.setAttribute("type", "button");
  button.setAttribute("data-beats-key", spec.key);
  if (spec.label) button.setAttribute("aria-label", spec.label);
  if (spec.title) button.setAttribute("title", spec.title);
  if (spec.disabled) button.disabled = true;
  button.addEventListener("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (!spec.disabled && !spec.busy) spec.onClick(event);
  });
  return button;
}

function beatsSheetPaintHeader(doc, plan, ui) {
  const header = beatsSheetEl(doc, "header", "bob-beats-sheet-header");
  const title = beatsSheetEl(doc, "h2", "bob-beats-sheet-title", "Beats");
  title.setAttribute("id", "bob-beats-sheet-title");
  header.appendChild(title);
  const album = beatsSheetEl(doc, "p", "bob-beats-sheet-album");
  // The album's title is a link to it, the same kind as the Outline header's.
  const link = typeof proseAlbumLinkEl === "function" && typeof ui.onOpenAlbum === "function"
    ? proseAlbumLinkEl(doc, {
      path: plan.album.path,
      text: plan.album.title,
      icon: "📇",
      className: "bob-beats-sheet-album-link",
      onOpen: ui.onOpenAlbum,
      onHover: ui.onHoverAlbum,
    })
    : null;
  if (link) album.appendChild(link);
  else album.textContent = plan.album.title;
  header.appendChild(album);
  const progress = beatsSheetEl(doc, "p", "bob-beats-sheet-progress", beatsProgressText(plan));
  header.appendChild(progress);
  const filterRow = beatsSheetEl(doc, "div", "bob-beats-sheet-filter-row");
  if (ui.layer !== "filter" && !ui.filter) filterRow.setAttribute("hidden", "");
  // bob-text: literal Beats sheet filter
  const input = beatsSheetEl(doc, "input", "bob-beats-sheet-filter");
  input.setAttribute("type", "search");
  input.setAttribute("data-beats-input", "filter");
  input.setAttribute("data-beats-key", "filter");
  input.setAttribute("aria-label", "Filter beats");
  input.setAttribute("placeholder", "Filter beats");
  input.value = ui.filter || "";
  filterRow.appendChild(input);
  header.appendChild(filterRow);
  return header;
}

function beatsSheetPaintHelp(doc) {
  const help = beatsSheetEl(doc, "div", "bob-beats-sheet-help");
  help.setAttribute("role", "dialog");
  help.setAttribute("aria-label", "Beats sheet keys");
  help.appendChild(beatsSheetEl(doc, "h3", "bob-beats-sheet-help-title", "Keys"));
  const table = beatsSheetEl(doc, "table", "bob-beats-sheet-help-table");
  const body = beatsSheetEl(doc, "tbody", "");
  for (const [key, does] of BEATS_SHEET_KEYS) {
    const row = beatsSheetEl(doc, "tr", "");
    row.appendChild(beatsSheetEl(doc, "th", "bob-beats-sheet-help-key", key));
    row.appendChild(beatsSheetEl(doc, "td", "bob-beats-sheet-help-does", does));
    body.appendChild(row);
  }
  table.appendChild(body);
  help.appendChild(table);
  return help;
}

function beatsSheetPaintArrangementChoices(doc, ui, title, rows, kind) {
  const panel = beatsSheetEl(doc, "section", "bob-beats-sheet-arrange-panel");
  panel.setAttribute("aria-label", title);
  panel.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-arrange-title", title));
  if (!rows.length) {
    panel.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-arrange-empty", "No valid destinations are available."));
  }
  const choices = beatsSheetEl(doc, "div", "bob-beats-sheet-arrange-choices");
  for (const [index, row] of rows.entries()) {
    const value = kind === "host" ? row.stem : row.value;
    const label = kind === "section" ? row.name : row.none ? row.title : `⚓ ${row.title}`;
    const button = beatsSheetButton(doc, "bob-beats-sheet-arrange-choice", label, {
      key: `arrange:${kind}:${value || "none"}`,
      label: kind === "section" ? `Move to ${row.name}` : row.none ? "Leave it without a host" : `Put it under ${row.title}`,
      title: kind === "host" ? row.leadText || "" : row.heading?.text || "",
      onClick: () => ui.onArrangeChoice?.(kind, value),
    });
    if (index === ui.arrangement?.selected) {
      button.setAttribute("aria-selected", "true");
      button.classList?.add?.("is-selected");
    }
    button.setAttribute("data-choice-index", String(index));
    if (index === 0) button.setAttribute("data-first-choice", "true");
    if (kind === "host" && row.sameSection) button.setAttribute("data-same-section", "true");
    choices.appendChild(button);
  }
  panel.appendChild(choices);
  return panel;
}

function beatsSheetPaintArrangeFooter(doc, ui) {
  const menu = ui.arrangement || {};
  const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
  const panel = beatsSheetEl(doc, "section", "bob-beats-sheet-arrange-panel");
  panel.setAttribute("aria-label", `Arrange ${menu.title || "beat"}`);
  panel.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-arrange-title", `Arrange “${menu.title || "beat"}”`));
  const actions = beatsSheetEl(doc, "div", "bob-beats-sheet-keys");
  const items = [
    { key: "down", chord: "J", label: "Down", enabled: menu.canDown },
    { key: "up", chord: "K", label: "Up", enabled: menu.canUp },
    { key: "anchor", chord: "a", label: "Anchor", enabled: menu.canAnchor },
    { key: "host", chord: "h", label: "Host", enabled: menu.canHost },
    { key: "move", chord: "m", label: "Move section", enabled: menu.canMove },
    { key: "cue", chord: "c", label: "Edit cue", enabled: menu.canCue },
  ];
  for (const item of items) {
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", `${item.chord} ${item.label}`, {
      key: `arrange:${item.key}`,
      label: `${item.label}: ${menu.title || "focused beat"}`,
      disabled: !item.enabled,
      onClick: () => ui.onArrangeAction?.(item.key),
    }));
  }
  actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Done", {
    key: "arrange:done", label: "Close arrange actions", onClick: () => ui.onArrangeAction?.("done"),
  }));
  panel.appendChild(actions);
  footer.appendChild(panel);
  return footer;
}

function beatsSheetPaintFooter(doc, ui) {
  if (ui.layer === "arrange") return beatsSheetPaintArrangeFooter(doc, ui);
  if (ui.layer === "host") {
    const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
    footer.appendChild(beatsSheetPaintArrangementChoices(doc, ui,
      ui.arrangement?.prompt || "Choose an active anchor in this section.", ui.arrangement?.choices || [], "host"));
    footer.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
      key: "arrange:cancel", label: "Cancel host change", onClick: () => ui.onArrangeAction?.("cancel"),
    }));
    return footer;
  }
  if (ui.layer === "move") {
    const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
    footer.appendChild(beatsSheetPaintArrangementChoices(doc, ui,
      ui.arrangement?.prompt || "Choose a destination section.", ui.arrangement?.choices || [], "section"));
    footer.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
      key: "arrange:cancel", label: "Cancel section move", onClick: () => ui.onArrangeAction?.("cancel"),
    }));
    return footer;
  }
  if (ui.layer === "cue") {
    const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
    const panel = beatsSheetEl(doc, "section", "bob-beats-sheet-arrange-panel");
    panel.setAttribute("aria-label", `Edit cue for ${ui.arrangement?.title || "beat"}`);
    panel.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-arrange-title", `Cue · ${ui.arrangement?.title || "beat"}`));
    // bob-text: literal Beats sheet placement cue
    const input = beatsSheetEl(doc, "input", "bob-beats-sheet-cue-input");
    input.setAttribute("type", "text");
    input.setAttribute("maxlength", "240");
    input.setAttribute("data-beats-input", "cue");
    input.setAttribute("aria-label", `Placement cue for ${ui.arrangement?.title || "beat"}`);
    if (ui.arrangement?.triage) input.setAttribute("placeholder", "One line on what it says. Empty skips it.");
    input.value = ui.arrangement?.cue || "";
    panel.appendChild(input);
    const actions = beatsSheetEl(doc, "div", "bob-beats-sheet-confirm-actions");
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Save cue", {
      key: "arrange:cue:save", label: "Save placement cue", onClick: () => ui.onArrangeAction?.("save-cue"),
    }));
    const cancel = ui.arrangement?.triage ? "Skip" : "Cancel";
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", cancel, {
      key: "arrange:cancel", label: `${cancel} the cue`, onClick: () => ui.onArrangeAction?.("cancel"),
    }));
    panel.appendChild(actions);
    footer.appendChild(panel);
    return footer;
  }
  const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
  if (ui.layer === "confirm" && ui.confirm) {
    const prompt = beatsSheetEl(doc, "div", "bob-beats-sheet-confirm");
    prompt.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-confirm-text", ui.confirm.prompt));
    if (ui.confirm.details) prompt.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-arrange-detail", ui.confirm.details));
    if (Array.isArray(ui.confirm.rows) && ui.confirm.rows.length) {
      const rows = beatsSheetEl(doc, "ul", "bob-beats-sheet-arrange-rows");
      for (const name of ui.confirm.rows) rows.appendChild(beatsSheetEl(doc, "li", "", name));
      prompt.appendChild(rows);
    }
    const actions = beatsSheetEl(doc, "div", "bob-beats-sheet-confirm-actions");
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", ui.confirm.actionLabel || "Place", {
      key: "confirm:place",
      label: ui.confirm.actionLabel || "Place this beat and its to-write folds",
      onClick: () => ui.onConfirm?.(true),
    }));
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
      key: "confirm:cancel",
      label: "Cancel; nothing changes",
      onClick: () => ui.onConfirm?.(false),
    }));
    prompt.appendChild(actions);
    footer.appendChild(prompt);
    return footer;
  }
  const keys = beatsSheetEl(doc, "div", "bob-beats-sheet-keys");
  const items = [
    { key: "footer:arrange", chord: "⋯", label: "Arrange" },
    { key: "footer:place", chord: "p", label: "Place" },
    { key: "footer:place-all", chord: "P", label: "Place beat" },
    { key: "footer:later", chord: "l", label: "Later" },
    { key: "footer:cut", chord: "x", label: "Cut" },
    { key: "footer:undo", chord: "u", label: "Undo" },
    { key: "footer:open", chord: "o", label: "Open" },
    { key: "footer:jump", chord: "↵", label: "Jump" },
    { key: "footer:filter", chord: "/", label: "Filter" },
    { key: "footer:help", chord: "?", label: "Keys" },
  ];
  for (const item of items) {
    const button = beatsSheetButton(doc, "bob-beats-sheet-key", `${item.chord} ${item.label}`, {
      key: item.key,
      label: item.label,
      disabled: (item.key === "footer:undo" && !ui.undo) || (item.key === "footer:arrange" && !ui.focused),
      onClick: () => ui.onFooter?.(item.key),
    });
    keys.appendChild(button);
  }
  footer.appendChild(keys);
  return footer;
}

// Every repaint builds the list again, so the new one takes over its scroll.
function beatsSheetPaint(doc, host, plan, ui) {
  const scroll = host.querySelector?.(".bob-beats-sheet-body")?.scrollTop || 0;
  while (host.firstChild) host.removeChild(host.firstChild);
  const root = beatsSheetEl(doc, "div", "bob-beats-sheet");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "bob-beats-sheet-title");
  root.appendChild(beatsSheetPaintHeader(doc, plan, ui));
  if (ui.layer === "help") root.appendChild(beatsSheetPaintHelp(doc));
  const body = beatsSheetEl(doc, "div", "bob-beats-sheet-body");
  if (ui.layer === "help") body.setAttribute("hidden", "");
  const messages = beatsSheetEl(doc, "div", "bob-beats bob-beats-sheet-messages");
  beatsBuildPlan(doc, body, plan, {
    sheet: true,
    expanded: ui.expanded,
    overlay: ui.overlay,
    here: ui.here,
    refusal: ui.refusal,
    notice: ui.layer === "confirm" ? null : ui.notice,
    messages,
    focused: ui.focused,
    filterMatch: ui.filter ? (beat) => beatsMatchQuery(beat, ui.filter) : null,
    allAttention: true,
    onToggle: ui.onToggle,
    onJump: ui.onJump,
    onStatus: ui.onStatus,
    onOpen: ui.onOpen,
    onMoreAttention: ui.onMoreAttention,
    onNotice: ui.onNotice,
  });
  root.appendChild(body);
  if (messages.firstChild) root.appendChild(messages);
  root.appendChild(beatsSheetPaintFooter(doc, ui));
  host.appendChild(root);
  if (scroll) body.scrollTop = scroll;
  return root;
}

// The caret in the sheet's own text box, so a repaint can put it back.
function beatsSheetTypingState(host) {
  try {
    const input = host.ownerDocument?.activeElement;
    const name = input?.getAttribute?.("data-beats-input");
    if (!name || !host.contains(input)) return null;
    return { name, start: input.selectionStart, end: input.selectionEnd };
  } catch (_) {
    return null;
  }
}

function beatsSheetFocusInput(host, name, typing) {
  const input = host.querySelector?.(`[data-beats-input='${name}']`);
  try {
    input?.focus?.();
    if (typing?.name === name && Number.isInteger(typing.start)) input.setSelectionRange?.(typing.start, typing.end);
  } catch (_) {}
  return input || null;
}

function beatsSheetFocusArrangement(host, index) {
  const selected = Math.max(0, Number.isInteger(index) ? index : 0);
  const button = host.querySelector?.(`[data-choice-index="${selected}"]`);
  try { button?.focus?.(); } catch (_) {}
  return button || null;
}

function beatsSheetFocusedRow(host, stem) {
  return host.querySelector?.(`[data-beat="${stem}"]`) || null;
}
