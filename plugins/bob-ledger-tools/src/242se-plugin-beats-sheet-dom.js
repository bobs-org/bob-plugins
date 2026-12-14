// Beats sheet chrome: header, filter, the shared plan body, footer keys,
// help, and the Place-all confirm. Row markup comes from beatsBuildPlan.
const BEATS_SHEET_KEYS = Object.freeze([
  ["j / k", "Move between beats"],
  ["↑ / ↓ · Ctrl+N / Ctrl+P", "Move between beats"],
  ["Tab / Shift+Tab", "Next / previous section"],
  ["p", "Place it, or take it back to To write"],
  ["P", "Place an anchor and its to-write folds"],
  ["l", "Later; again brings it back"],
  ["x", "Cut; again brings it back"],
  ["u", "Undo the last gesture"],
  ["o", "Open the record"],
  ["Enter", "Close and jump to this section"],
  ["/", "Filter"],
  ["?", "List the keys"],
  ["Esc · q · Ctrl+[", "Close"],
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
  const album = beatsSheetEl(doc, "p", "bob-beats-sheet-album", plan.album.title);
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

function beatsSheetPaintFooter(doc, ui) {
  const footer = beatsSheetEl(doc, "footer", "bob-beats-sheet-footer");
  if (ui.layer === "confirm" && ui.confirm) {
    const prompt = beatsSheetEl(doc, "div", "bob-beats-sheet-confirm");
    prompt.appendChild(beatsSheetEl(doc, "p", "bob-beats-sheet-confirm-text", ui.confirm.prompt));
    const actions = beatsSheetEl(doc, "div", "bob-beats-sheet-confirm-actions");
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Place", {
      key: "confirm:place",
      label: "Place this beat and its to-write folds",
      onClick: () => ui.onConfirm?.(true),
    }));
    actions.appendChild(beatsSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
      key: "confirm:cancel",
      label: "Cancel placing this beat",
      onClick: () => ui.onConfirm?.(false),
    }));
    prompt.appendChild(actions);
    footer.appendChild(prompt);
    return footer;
  }
  const keys = beatsSheetEl(doc, "div", "bob-beats-sheet-keys");
  const items = [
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
      disabled: item.key === "footer:undo" && !ui.undo,
      busy: ui.busy === true && item.key !== "footer:help" && item.key !== "footer:filter",
      onClick: () => ui.onFooter?.(item.key),
    });
    keys.appendChild(button);
  }
  footer.appendChild(keys);
  return footer;
}

function beatsSheetPaint(doc, host, plan, ui) {
  while (host.firstChild) host.removeChild(host.firstChild);
  const root = beatsSheetEl(doc, "div", "bob-beats-sheet");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "bob-beats-sheet-title");
  root.appendChild(beatsSheetPaintHeader(doc, plan, ui));
  if (ui.layer === "help") root.appendChild(beatsSheetPaintHelp(doc));
  const body = beatsSheetEl(doc, "div", "bob-beats-sheet-body");
  if (ui.layer === "help") body.setAttribute("hidden", "");
  beatsBuildPlan(doc, body, plan, {
    sheet: true,
    expanded: ui.expanded,
    overlay: ui.overlay,
    busy: ui.busy,
    refusal: ui.refusal,
    notice: ui.layer === "confirm" ? null : ui.notice,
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
  root.appendChild(beatsSheetPaintFooter(doc, ui));
  host.appendChild(root);
  return root;
}

function beatsSheetFocusFilter(host) {
  const input = host.querySelector?.("[data-beats-input='filter']");
  try { input?.focus?.(); } catch (_) {}
  return input;
}

function beatsSheetFocusedRow(host, stem) {
  return host.querySelector?.(`[data-beat="${stem}"]`) || null;
}
