// Merged Outline painter (bob-cli-y7 merged-outline). One line per section in
// document order, each with its state in words, its beat count, and on demand
// the Beats cabinet's own rows (241tm) with their guarded writes and Undo. The
// rows share the Beats cabinet's session state, so the Beats sheet, the pill,
// and this Outline show the same pending status. Note text enters as text.
const PROSE_OUTLINE_MERGED_BADGES = Object.freeze({
  "post-only": Object.freeze({
    text: "not in album",
    title: "The album has no section for this heading. Align can add one.",
  }),
  "album-only": Object.freeze({
    text: "no heading yet",
    title: "The album plans this section, but the post has no heading for it yet.",
  }),
  duplicate: Object.freeze({
    text: "⚠ needs matching",
    title: "Another heading reads the same, and bob gives the section to the first one. Reword one of them.",
  }),
  ambiguous: Object.freeze({
    text: "⚠ needs matching",
    title: "Another section already claims this heading, so its beats stay here. Reword one label.",
  }),
});

function proseOutlineMergedState(path) {
  const state = cabinetBeatsState(path);
  if (!(state.outlineExpanded instanceof Set)) state.outlineExpanded = new Set();
  return state;
}

// Opening or closing Outline starts the compact view again: every row is one
// line, and only the caret's row carries the accent.
function proseOutlineMergedOnOpenChange(path, open) {
  const state = proseOutlineMergedState(proseNoteCardPath(path));
  state.outlineExpanded = new Set();
  state.outlineFinished = null;
  state.allAttention = false;
  if (open !== true) {
    state.focusKey = "";
    state.refusal = null;
    if (!state.busy) state.notice = null;
  }
}

// The row the caret is in: the last row whose heading is at or above it.
function proseOutlineMergedHere(rows, caretLine) {
  if (!Number.isInteger(caretLine) || caretLine < 0) return null;
  let here = null;
  for (const row of rows) {
    if (row.kind === "album-only" || row.kind === "unsectioned" || !row.line) continue;
    if (row.kind === "preamble") {
      here = row.key;
      continue;
    }
    if (row.line - 1 <= caretLine) here = row.key;
  }
  return here;
}

function proseOutlineMergedCaret(plugin, path) {
  try {
    const cursor = proseNoteCardFindView(plugin, path)?.editor?.getCursor?.();
    return Number.isInteger(cursor?.line) ? cursor.line : null;
  } catch (_) {
    return null;
  }
}

// Where a row's heading is in the open buffer (0-based), found by words near
// the line Bob Prose saw it on; album-only rows use the heading they go before.
function proseOutlineMergedJumpLine(row, lines) {
  if (row.kind === "preamble") return row.line && row.line <= lines.length ? row.line - 1 : null;
  if (row.kind === "album-only" && !row.line) return lines.length ? lines.length - 1 : null;
  if (!row.line) return null;
  const want = row.line - 1;
  let best = null;
  for (const heading of beatsBufferHeadings(lines)) {
    if (heading.words !== row.words) continue;
    if (best === null || Math.abs(heading.line - want) < Math.abs(best - want)) best = heading.line;
  }
  if (best !== null) return best;
  return want < lines.length ? want : null;
}

function proseOutlineMergedJump(plugin, path, row) {
  try {
    const pane = proseNoteCardFindView(plugin, path);
    if (!pane) return false;
    const line = proseOutlineMergedJumpLine(row, pane.editor.getValue().split(/\r?\n/));
    return line === null ? false : proseNoteCardSetEditorLine(pane, line);
  } catch (_) {
    return false;
  }
}

async function proseOutlineMergedCopy(text) {
  try {
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
    if (!clipboard || typeof clipboard.writeText !== "function") return false;
    await clipboard.writeText(text);
    return true;
  } catch (_) {
    return false;
  }
}

function proseOutlineMergedCountText(row, open, finished) {
  const counts = row.counts;
  if (!counts || counts.active === 0) return "";
  const text = row.kind === "unsectioned" ? String(counts.active) : `${counts.placed}/${counts.active}`;
  return `${text} ${open ? "▾" : finished ? "✓" : "▸"}`;
}

// The jump link: the outline row Ctrl+L hints, as before the merge.
function proseOutlineMergedLink(doc, row, ui) {
  const jumpable = Boolean(row.line || row.kind === "album-only");
  const link = doc.createElement(jumpable ? "a" : "span");
  link.setAttribute("class", "bob-prose-note-card-outline-row");
  if (row.number) proseNoteCardCreateText(doc, link, "span", "bob-prose-note-card-outline-number", row.number);
  proseNoteCardCreateText(doc, link, "span", "bob-prose-note-card-outline-title", row.title || "");
  if (row.summary) {
    const dek = proseNoteCardCreateText(doc, link, "span", "bob-prose-note-card-outline-summary", row.summary);
    dek.setAttribute("title", row.summary);
  }
  if (row.measure) proseNoteCardCreateText(doc, link, "span", "bob-prose-note-card-outline-measure", row.measure);
  if (jumpable) {
    const where = row.kind === "album-only" ? "Jump to where" : "Jump to";
    link.setAttribute("aria-label", `${where} ${row.number ? `${row.number} ` : ""}${row.title || "section"}`);
    link.setAttribute("data-beats-key", `outline:${row.key}:jump`);
    proseNoteCardBindJump(link, () => ui.onJump?.(row));
  }
  return link;
}

function proseOutlineMergedEntryEl(doc, row, ui) {
  const value = row.section ? row.section.value : null;
  const beats = row.section && Array.isArray(row.section.beats) ? row.section.beats : [];
  const open = beats.length > 0 && ui.expanded.has(value);
  const finished = row.section?.finished === true;
  const entry = beatsEl(doc, "div", "bob-outline-entry");
  entry.setAttribute("data-outline-row", row.kind);
  entry.setAttribute("data-outline-key", row.key);
  entry.setAttribute("data-depth", String(Math.min(Math.max(row.depth || 1, 1), 6)));
  if (row.rollup) entry.setAttribute("data-umbrella", "true");
  if (finished) entry.setAttribute("data-finished", "true");
  if (ui.here === row.key) entry.setAttribute("data-here", "true");

  const head = beatsEl(doc, "div", "bob-outline-entry-head");
  const gutter = beatsEl(doc, "span", "bob-outline-entry-gutter", row.kind === "album-only" ? "◌" : "");
  gutter.setAttribute("aria-hidden", "true");
  head.appendChild(gutter);
  head.appendChild(proseOutlineMergedLink(doc, row, ui));
  const badge = PROSE_OUTLINE_MERGED_BADGES[row.kind];
  if (badge) {
    const node = beatsEl(doc, "span", "bob-outline-entry-badge", badge.text);
    node.setAttribute("title", badge.title);
    head.appendChild(node);
  }
  if (ui.here === row.key) head.appendChild(beatsEl(doc, "span", "bob-outline-entry-here", "you're here"));
  if (row.skeleton) {
    head.appendChild(beatsButton(doc, "bob-beats-link bob-outline-entry-copy", "Copy heading", {
      key: `outline:${row.key}:copy`,
      label: `Copy “${row.skeleton}” to paste where the heading goes`,
      onClick: () => ui.onCopy?.(row),
    }));
  }
  let bodyId = "";
  if (beats.length) {
    bodyId = propertyCardFoldNextId();
    const toggle = beatsButton(doc, "bob-outline-entry-beats", proseOutlineMergedCountText(row, open, finished), {
      key: `outline:${row.key}:toggle`,
      label: `${open ? "Hide" : "Show"} beats in ${row.title || "this section"} · ${row.counts.placed} of ${row.counts.active} placed`,
      onClick: () => ui.onToggle?.(value),
    });
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-controls", bodyId);
    head.appendChild(toggle);
  } else if (row.rollup) {
    const rollup = beatsEl(doc, "span", "bob-outline-entry-beats is-rollup", `(${row.rollup.placed}/${row.rollup.active})`);
    rollup.setAttribute("title", `${row.rollup.placed} of ${row.rollup.active} placed in its subsections`);
    head.appendChild(rollup);
  } else if (row.kind === "post-only" || row.kind === "duplicate") {
    const none = beatsEl(doc, "span", "bob-outline-entry-beats is-none", "—");
    none.setAttribute("title", "No beats: the album has no section for this heading");
    head.appendChild(none);
  }
  entry.appendChild(head);
  if (beats.length) {
    const list = beatsEl(doc, "ul", "bob-beats-rows");
    list.setAttribute("id", bodyId);
    if (open) for (const beat of beats) list.appendChild(beatsRowFor(doc, beat, ui));
    else list.setAttribute("hidden", "");
    entry.appendChild(list);
  }
  return entry;
}

// Parked records live in the Beats sheet; the line says what waits there.
function proseOutlineMergedParked(doc, plan, ui) {
  const line = beatsBuildParked(doc, plan);
  if (!line || typeof ui.onOpenSheet !== "function") return line;
  const button = beatsButton(doc, "bob-beats-parked bob-outline-parked", "", {
    key: "outline:parked",
    label: "Open the parked beats in the Beats sheet",
    onClick: () => ui.onOpenSheet(),
  });
  while (line.firstChild) button.appendChild(line.firstChild);
  return button;
}

// Replaces what `container` holds with the merged rows, then the Findings.
function proseOutlineMergedRender(plugin, path, container, model, extras = {}) {
  const doc = container?.ownerDocument;
  const plan = beatsPlanForNote(plugin, path) || model?.plan;
  if (!doc || !plan || !model) return false;
  const state = proseOutlineMergedState(path);
  cabinetBeatsSettleOverlay(state, plan);
  // Placing a section's last beat folds it to its tick.
  const finished = new Set(plan.sections.filter((section) => section.finished).map((section) => section.value));
  if (state.outlineFinished) {
    for (const value of finished) if (!state.outlineFinished.has(value)) state.outlineExpanded.delete(value);
  }
  state.outlineFinished = finished;
  const focused = cabinetBeatsFocusedKey(container);
  if (focused) {
    state.focusKey = focused;
    state.focusAt = Date.now();
  }
  while (container.firstChild) container.removeChild(container.firstChild);
  const repaint = () => cabinetBeatsRepaint(plugin, path);
  const ui = {
    expanded: state.outlineExpanded,
    overlay: new Map(Array.from(state.overlay, ([stem, entry]) => [stem, entry.status])),
    busy: state.busy,
    refusal: state.refusal,
    notice: state.notice,
    allAttention: state.allAttention,
    here: proseOutlineMergedHere(model.rows, proseOutlineMergedCaret(plugin, path)),
    onToggle: (value) => {
      if (!state.outlineExpanded.delete(value)) state.outlineExpanded.add(value);
      repaint();
    },
    onJump: (row) => proseOutlineMergedJump(plugin, path, row),
    onCopy: (row) => {
      void proseOutlineMergedCopy(row.skeleton).then((ok) => {
        state.notice = { text: ok ? `Copied “${row.skeleton}”` : "Couldn't copy the heading" };
        repaint();
      });
    },
    onStatus: (beat, status) => { void cabinetBeatsSetStatus(plugin, path, beat, status); },
    onOpen: (beat, event) => { void plugin.homeCardOpenPath?.(beat.path, path, event); },
    onOpenSheet: cabinetBeatsSheetReady(plugin) ? () => plugin.openBeatsSheet({ path }) : null,
    onMoreAttention: () => {
      state.allAttention = true;
      repaint();
    },
    onNotice: (key) => {
      if (key === "stop") state.session?.stopWaiting?.();
      else void cabinetBeatsUndo(plugin, path);
    },
  };
  const root = beatsEl(doc, "div", "bob-beats bob-outline-merged");
  root.setAttribute("data-outline-merged", "true");
  if (model.updating) root.setAttribute("data-updating", "true");
  if (plan.attention.length) root.appendChild(beatsBuildAttention(doc, plan, ui));
  const list = beatsEl(doc, "div", "bob-prose-note-card-outline-rows bob-outline-entries");
  list.setAttribute("data-prose-outline-rows", "true");
  for (const row of model.rows) list.appendChild(proseOutlineMergedEntryEl(doc, row, ui));
  if (!model.rows.length) proseNoteCardAppendOutlineEmpty(doc, list, "No sections yet.");
  root.appendChild(list);
  const parked = proseOutlineMergedParked(doc, plan, ui);
  if (parked) root.appendChild(parked);
  // A refused row may sit in a closed section.
  const refusalShown = ui.refusal && model.rows.some((row) => row.section
    && ui.expanded.has(row.section.value) && row.section.beats.some((beat) => beat.stem === ui.refusal.stem));
  if (ui.refusal && !refusalShown) root.appendChild(beatsBuildRefusal(doc, ui.refusal));
  if (ui.notice) root.appendChild(beatsBuildNotice(doc, ui));
  container.appendChild(root);
  proseNoteCardAppendFindings(doc, container, extras.findings, extras);
  propertyCardCabinetBindBodyLinks?.(container, path, plugin);
  if (focused) cabinetBeatsRestoreFocus(container, state);
  return true;
}

// Paints the open Outline body and keeps it live: a beat gesture repaints it
// in place through the Beats cabinet's repaint, without rebuilding the card.
function proseOutlineMergedPaint(plugin, path, container, model, extras = {}) {
  const key = proseNoteCardPath(path);
  if (!container || !model) return false;
  container.__bobBeatsRender = () => proseOutlineMergedRender(plugin, key, container, model, extras);
  cabinetBeatsTrackBody(key, container);
  return proseOutlineMergedRender(plugin, key, container, model, extras);
}
