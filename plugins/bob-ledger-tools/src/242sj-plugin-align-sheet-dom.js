// Align sheet chrome: header, one row per item with its chosen action, the
// match picker, the description box, the reorder confirm line, messages, and
// footer keys. Every label is text; no state is shown by color alone.
const ALIGN_SHEET_KEYS = Object.freeze([
  ["j / k", "Move between items"],
  ["↑ / ↓ · Ctrl+N / Ctrl+P", "Move between items"],
  ["Space / Tab", "Next action for this item (Shift+Tab: previous)"],
  ["m", "Match: point a heading at an album section, or a section at a heading"],
  ["x", "Skip or leave this item"],
  ["d", "Describe the section this item adds"],
  ["Enter", "Apply every chosen action to the album"],
  ["u", "Undo the last Align write"],
  ["?", "List the keys"],
  ["Esc · q · Ctrl+[", "Back out, then close"],
]);

const ALIGN_SHEET_KIND_WORDS = Object.freeze({
  heading: "not in album",
  deep_heading: "deep heading",
  key_collision: "key taken",
  rename_pair: "renamed",
  album_only: "no heading yet",
  exception: "exception",
  structure: "order",
});

function alignSheetEl(doc, tag, className, text) {
  return beatsSheetEl(doc, tag, className, text);
}

function alignSheetButton(doc, className, text, spec) {
  const button = beatsSheetButton(doc, className, text, spec);
  button.setAttribute("data-align-key", spec.key);
  return button;
}

function alignSheetPaintHeader(doc, plan, ui) {
  const header = alignSheetEl(doc, "header", "bob-beats-sheet-header bob-align-sheet-header");
  const title = alignSheetEl(doc, "h2", "bob-beats-sheet-title", "Align outline");
  title.setAttribute("id", "bob-align-sheet-title");
  header.appendChild(title);
  const album = alignSheetEl(doc, "p", "bob-beats-sheet-album bob-align-sheet-album");
  const link = typeof proseAlbumLinkEl === "function" && typeof ui.onOpenAlbum === "function" && plan.album?.path
    ? proseAlbumLinkEl(doc, {
      path: plan.album.path,
      text: plan.album.title,
      icon: "📇",
      className: "bob-align-sheet-album-link",
      onOpen: ui.onOpenAlbum,
      onHover: ui.onHoverAlbum,
    })
    : null;
  if (link) album.appendChild(link);
  else if (plan.album?.title) album.appendChild(doc.createTextNode(`📇 ${plan.album.title}`));
  if (plan.note?.title) album.appendChild(doc.createTextNode(` ⇄ 📝 ${plan.note.title}`));
  header.appendChild(album);
  const pending = ui.pending;
  const count = pending === 0 ? "Nothing to write" : pending === 1 ? "1 change to write" : `${pending} changes to write`;
  const status = alignSheetEl(doc, "p", "bob-beats-sheet-progress bob-align-sheet-status",
    ui.busy ? `${count} · ${ui.busy}` : `${count} · the post stays as it is`);
  status.setAttribute("data-align-status", ui.busy ? "busy" : "idle");
  status.setAttribute("aria-live", "polite");
  header.appendChild(status);
  return header;
}

function alignSheetPaintHelp(doc) {
  const help = alignSheetEl(doc, "div", "bob-beats-sheet-help");
  help.setAttribute("role", "dialog");
  help.setAttribute("aria-label", "Align sheet keys");
  help.appendChild(alignSheetEl(doc, "h3", "bob-beats-sheet-help-title", "Keys"));
  const table = alignSheetEl(doc, "table", "bob-beats-sheet-help-table");
  const body = alignSheetEl(doc, "tbody", "");
  for (const [key, does] of ALIGN_SHEET_KEYS) {
    const row = alignSheetEl(doc, "tr", "");
    row.appendChild(alignSheetEl(doc, "th", "bob-beats-sheet-help-key", key));
    row.appendChild(alignSheetEl(doc, "td", "bob-beats-sheet-help-does", does));
    body.appendChild(row);
  }
  table.appendChild(body);
  help.appendChild(table);
  return help;
}

function alignSheetActionLabel(action) {
  const match = /^(map|relabel):c:(.+)$/.exec(String(action || ""));
  return match ? `${match[1]} → ${match[2]}` : String(action || "");
}

function alignSheetPaintRow(doc, item, ui) {
  const action = ui.choices.chosen.get(item.id) || item.default;
  const row = alignSheetEl(doc, "li", "bob-align-row");
  row.setAttribute("data-align-item", item.id);
  row.setAttribute("data-align-kind", item.kind);
  row.setAttribute("data-align-action", action);
  row.setAttribute("data-writes", alignSheetWrites(action) ? "true" : "false");
  if (action !== item.default) row.setAttribute("data-changed", "true");
  if (item.id === ui.focused) {
    row.setAttribute("data-focused", "true");
    row.setAttribute("aria-current", "true");
  }
  const line = alignSheetEl(doc, "div", "bob-align-row-line");
  const sign = alignSheetEl(doc, "span", "bob-align-row-sign", alignSheetSign(action));
  sign.setAttribute("aria-hidden", "true");
  line.appendChild(sign);
  line.appendChild(alignSheetEl(doc, "span", "bob-align-row-kind", ALIGN_SHEET_KIND_WORDS[item.kind] || item.kind));
  line.appendChild(alignSheetEl(doc, "span", "bob-align-row-summary", alignSheetSummary(item, action)));
  const cycle = alignSheetCycleActions(item);
  const chip = alignSheetButton(doc, "bob-align-row-action", alignSheetActionLabel(action), {
    key: `row:${item.id}`,
    label: `Action: ${alignSheetActionLabel(action)}. Space for the next of ${item.actions.join(", ")}`,
    disabled: ui.busyWrite === true || (cycle.length < 2 && !item.actions.some(alignSheetIsMatch)),
    onClick: () => ui.onCycle?.(item.id),
  });
  line.appendChild(chip);
  row.appendChild(line);
  const details = [];
  if (item.heading) details.push(`line ${item.heading.line}`);
  if (item.insertLine) details.push(`a heading would go before line ${item.insertLine}`);
  if (item.key && (action === "add" || action === "split")) {
    const described = ui.choices.described.has(item.id) ? ui.choices.described.get(item.id) : item.description;
    details.push(described ? `description: ${described}` : "no description · d adds one");
  }
  if (item.id === ALIGN_SHEET_STRUCTURE_ID && action === "reorder" && ui.moves.length) {
    details.push(ui.moves.length === 1 ? "1 track page moves" : `${ui.moves.length} track pages move`);
  }
  if (details.length) row.appendChild(alignSheetEl(doc, "div", "bob-align-row-detail", details.join(" · ")));
  return row;
}

function alignSheetPaintBody(doc, body, plan, ui) {
  const regular = plan.items.filter((item) => item.id !== ALIGN_SHEET_STRUCTURE_ID);
  const structure = plan.items.filter((item) => item.id === ALIGN_SHEET_STRUCTURE_ID);
  if (!plan.items.length) {
    body.appendChild(alignSheetEl(doc, "p", "bob-align-sheet-empty", ALIGN_SHEET_AGREE_NOTICE));
  }
  if (regular.length) {
    const list = alignSheetEl(doc, "ul", "bob-align-rows");
    list.setAttribute("aria-label", "Align items");
    for (const item of regular) list.appendChild(alignSheetPaintRow(doc, item, ui));
    body.appendChild(list);
  }
  if (structure.length) {
    body.appendChild(alignSheetEl(doc, "p", "bob-align-sheet-divider", "Structure"));
    const list = alignSheetEl(doc, "ul", "bob-align-rows bob-align-rows-structure");
    list.setAttribute("aria-label", "Section order and nesting");
    for (const item of structure) list.appendChild(alignSheetPaintRow(doc, item, ui));
    body.appendChild(list);
  }
  if (plan.disclosures.length) {
    const notes = alignSheetEl(doc, "ul", "bob-align-disclosures");
    notes.setAttribute("aria-label", "Things Align can't change");
    for (const disclosure of plan.disclosures) {
      const note = alignSheetEl(doc, "li", "bob-align-disclosure");
      note.setAttribute("data-align-disclosure", disclosure.code);
      note.appendChild(alignSheetEl(doc, "span", "bob-align-disclosure-message", `ⓘ ${disclosure.message}`));
      if (disclosure.fix) note.appendChild(alignSheetEl(doc, "span", "bob-align-disclosure-fix", ` ${disclosure.fix}`));
      notes.appendChild(note);
    }
    body.appendChild(notes);
  }
}

function alignSheetPaintMessages(doc, ui) {
  const messages = alignSheetEl(doc, "div", "bob-beats-sheet-messages bob-align-sheet-messages");
  if (ui.refusal) {
    const refusal = alignSheetEl(doc, "p", "bob-align-sheet-refusal");
    refusal.setAttribute("role", "alert");
    refusal.setAttribute("data-align-refusal", ui.refusal.code || "refused");
    refusal.appendChild(doc.createTextNode(`⚠ ${ui.refusal.message || "bob refused the write."}`));
    if (ui.refusal.hint) refusal.appendChild(doc.createTextNode(` ${ui.refusal.hint}`));
    messages.appendChild(refusal);
  }
  if (ui.notice) {
    const notice = alignSheetEl(doc, "p", "bob-align-sheet-notice");
    notice.setAttribute("data-align-notice", "true");
    notice.appendChild(doc.createTextNode(ui.notice));
    if (ui.undo) {
      notice.appendChild(doc.createTextNode(" "));
      notice.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "u Undo", {
        key: "notice:undo", label: "Undo the last Align write", busy: Boolean(ui.busy), onClick: () => ui.onUndo?.(),
      }));
    }
    messages.appendChild(notice);
  }
  return messages.firstChild ? messages : null;
}

function alignSheetPaintPicker(doc, ui) {
  const footer = alignSheetEl(doc, "footer", "bob-beats-sheet-footer");
  const panel = alignSheetEl(doc, "section", "bob-beats-sheet-arrange-panel");
  const picker = ui.picker || { rows: [] };
  panel.setAttribute("aria-label", picker.title || "Match");
  panel.appendChild(alignSheetEl(doc, "p", "bob-beats-sheet-arrange-title", picker.title || "Match"));
  if (!picker.rows.length) {
    panel.appendChild(alignSheetEl(doc, "p", "bob-beats-sheet-arrange-empty", "Nothing here can match it."));
  }
  const list = alignSheetEl(doc, "div", "bob-beats-sheet-arrange-choices");
  for (const [index, choice] of picker.rows.entries()) {
    const text = choice.taken ? `${choice.text} · now ${choice.taken.id}` : choice.text;
    const button = alignSheetButton(doc, "bob-beats-sheet-arrange-choice", choice.current ? `✓ ${text}` : text, {
      key: `match:${choice.id}:${choice.action}`,
      label: choice.taken ? `${choice.text}; ${choice.taken.id} lets go of it` : choice.text,
      onClick: () => ui.onPick?.(index),
    });
    button.setAttribute("data-choice-index", String(index));
    if (index === picker.selected) {
      button.setAttribute("aria-selected", "true");
      button.classList?.add?.("is-selected");
    }
    list.appendChild(button);
  }
  panel.appendChild(list);
  footer.appendChild(panel);
  footer.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
    key: "match:cancel", label: "Cancel; nothing changes", onClick: () => ui.onBack?.(),
  }));
  return footer;
}

function alignSheetPaintDescribe(doc, ui) {
  const footer = alignSheetEl(doc, "footer", "bob-beats-sheet-footer");
  const panel = alignSheetEl(doc, "section", "bob-beats-sheet-arrange-panel");
  const editing = ui.describing || {};
  panel.setAttribute("aria-label", `Describe ${editing.label || "the new section"}`);
  panel.appendChild(alignSheetEl(doc, "p", "bob-beats-sheet-arrange-title", `Description · ${editing.label || "new section"}`));
  // bob-text: literal Align sheet section description
  const input = alignSheetEl(doc, "input", "bob-beats-sheet-cue-input bob-align-describe-input");
  input.setAttribute("type", "text");
  input.setAttribute("data-align-input", "describe");
  input.setAttribute("aria-label", `One sentence on what belongs in ${editing.label || "the new section"}`);
  input.setAttribute("placeholder", "One sentence on what belongs here. Empty means none.");
  input.value = editing.text || "";
  panel.appendChild(input);
  const actions = alignSheetEl(doc, "div", "bob-beats-sheet-confirm-actions");
  actions.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "Save", {
    key: "describe:save", label: "Save the description", onClick: () => ui.onDescribeSave?.(),
  }));
  actions.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
    key: "describe:cancel", label: "Cancel; nothing changes", onClick: () => ui.onBack?.(),
  }));
  panel.appendChild(actions);
  footer.appendChild(panel);
  return footer;
}

function alignSheetPaintConfirm(doc, ui) {
  const footer = alignSheetEl(doc, "footer", "bob-beats-sheet-footer");
  const confirm = ui.confirm || {};
  const prompt = alignSheetEl(doc, "div", "bob-beats-sheet-confirm bob-align-sheet-confirm");
  prompt.appendChild(alignSheetEl(doc, "p", "bob-beats-sheet-confirm-text", confirm.prompt || "Apply?"));
  if (Array.isArray(confirm.rows) && confirm.rows.length) {
    const rows = alignSheetEl(doc, "ul", "bob-beats-sheet-arrange-rows");
    for (const text of confirm.rows) rows.appendChild(alignSheetEl(doc, "li", "", text));
    if (confirm.more) rows.appendChild(alignSheetEl(doc, "li", "", `and ${confirm.more} more`));
    prompt.appendChild(rows);
  }
  const actions = alignSheetEl(doc, "div", "bob-beats-sheet-confirm-actions");
  actions.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "↵ Apply", {
    key: "confirm:apply", label: "Apply, reorder included", onClick: () => ui.onConfirm?.(true),
  }));
  actions.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", "Cancel", {
    key: "confirm:cancel", label: "Cancel; nothing changes", onClick: () => ui.onConfirm?.(false),
  }));
  prompt.appendChild(actions);
  footer.appendChild(prompt);
  return footer;
}

function alignSheetPaintFooter(doc, plan, ui) {
  if (ui.layer === "match") return alignSheetPaintPicker(doc, ui);
  if (ui.layer === "describe") return alignSheetPaintDescribe(doc, ui);
  if (ui.layer === "confirm") return alignSheetPaintConfirm(doc, ui);
  const footer = alignSheetEl(doc, "footer", "bob-beats-sheet-footer");
  const keys = alignSheetEl(doc, "div", "bob-beats-sheet-keys");
  const focused = alignSheetItem(plan, ui.focused);
  const items = [
    { key: "footer:cycle", chord: "␣", label: "Action", disabled: !focused },
    { key: "footer:match", chord: "m", label: "Match", disabled: !focused },
    { key: "footer:skip", chord: "x", label: "Skip", disabled: !focused || !alignSheetSkipAction(focused) },
    { key: "footer:describe", chord: "d", label: "Describe", disabled: !focused?.key },
    { key: "footer:apply", chord: "↵", label: "Apply", disabled: ui.pending === 0 || Boolean(ui.busy) },
    { key: "footer:undo", chord: "u", label: "Undo", disabled: !ui.undo || Boolean(ui.busy) },
    { key: "footer:help", chord: "?", label: "Keys" },
  ];
  for (const item of items) {
    keys.appendChild(alignSheetButton(doc, "bob-beats-sheet-key", `${item.chord} ${item.label}`, {
      key: item.key, label: item.label, disabled: item.disabled, onClick: () => ui.onFooter?.(item.key),
    }));
  }
  footer.appendChild(keys);
  return footer;
}

// Every repaint builds the sheet again and keeps the list's scroll.
function alignSheetPaint(doc, host, plan, ui) {
  const scroll = host.querySelector?.(".bob-align-sheet-body")?.scrollTop || 0;
  while (host.firstChild) host.removeChild(host.firstChild);
  const root = alignSheetEl(doc, "div", "bob-beats-sheet bob-align-sheet");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "bob-align-sheet-title");
  root.appendChild(alignSheetPaintHeader(doc, plan, ui));
  if (ui.layer === "help") root.appendChild(alignSheetPaintHelp(doc));
  const body = alignSheetEl(doc, "div", "bob-beats-sheet-body bob-align-sheet-body");
  if (ui.layer === "help") body.setAttribute("hidden", "");
  alignSheetPaintBody(doc, body, plan, ui);
  root.appendChild(body);
  const messages = alignSheetPaintMessages(doc, ui);
  if (messages) root.appendChild(messages);
  root.appendChild(alignSheetPaintFooter(doc, plan, ui));
  host.appendChild(root);
  if (scroll) body.scrollTop = scroll;
  return root;
}
