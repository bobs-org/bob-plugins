// Beat rows: one renderer for the Beats cabinet, built so the Beats sheet can
// paint the same rows. Pure DOM from a decoded plan plus view state; every
// gesture is a callback. Note text only ever enters as text nodes.
const BEATS_ROLE = Object.freeze({
  anchor: Object.freeze({ icon: "⚓", label: "Anchor" }),
  fold: Object.freeze({ icon: "📎", label: "Fold" }),
});
const BEATS_NO_ROLE = Object.freeze({ icon: "•", label: "No role yet" });
const BEATS_ATTENTION_SHOWN = 3;
const BEATS_PARKED_NAMED = 8;

function beatsEl(doc, tag, className, text) {
  const node = propertyCardCabinetCreateEl(doc, tag, className);
  if (text !== undefined && text !== null && text !== "") propertyCardCabinetSetText(node, text);
  return node;
}

// `key` names the control across repaints, so focus survives a rebuild. A
// `busy` control ignores clicks but stays focusable, so a write in flight
// never drops the keyboard's place.
function beatsButton(doc, className, text, spec) {
  const button = beatsEl(doc, "button", className, text);
  button.setAttribute("type", "button");
  button.setAttribute("data-beats-key", spec.key);
  // Obsidian shows aria-label as a tooltip. Above, it covers no refusal.
  if (spec.label) {
    button.setAttribute("aria-label", spec.label);
    button.setAttribute("data-tooltip-position", "top");
  }
  if (spec.title) button.setAttribute("title", spec.title);
  if (spec.disabled) button.disabled = true;
  if (spec.disabled || spec.busy) button.setAttribute("aria-disabled", "true");
  button.addEventListener("click", (event) => {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    if (!spec.disabled && !spec.busy) spec.onClick(event);
  });
  return button;
}

function beatsRecordLink(doc, className, text, path) {
  const link = beatsEl(doc, "a", `internal-link ${className}`, text);
  link.setAttribute("data-href", path);
  link.setAttribute("href", path);
  return link;
}

// What a row offers for its current status. The first one is the toggle:
// place it, or take it back to To write.
function beatsRowActions(status) {
  return [
    status === "placed"
      ? { status: "to_write", icon: "✍️", verb: "Back to To write" }
      : { status: "placed", icon: "📌", verb: "Place" },
    { status: "later", icon: "⏭️", verb: "Keep for later" },
    { status: "cut", icon: "✂️", verb: "Cut" },
  ];
}

// One beat. `options.status` is the status to show, which is ahead of bob's
// plan while a write is in flight. `options.message` is a refusal to show
// under the row. Callbacks: `onStatus(beat, status)` and `onOpen(beat, event)`.
function beatsBuildRow(doc, beat, options = {}) {
  const status = options.status || beat.status;
  const role = BEATS_ROLE[beat.role] || BEATS_NO_ROLE;
  const settled = status === "placed" || status === "later" || status === "cut";
  const row = beatsEl(doc, "li", "bob-beat");
  row.setAttribute("data-beat", beat.stem);
  row.setAttribute("data-role", beat.role || "none");
  row.setAttribute("data-status", status || "none");
  if (beat.nested) row.setAttribute("data-nested", "true");
  if (settled) row.setAttribute("data-settled", "true");
  if (options.pending) row.setAttribute("data-pending", "true");

  const glyph = beatsEl(doc, "span", "bob-beat-glyph", role.icon);
  glyph.setAttribute("role", "img");
  glyph.setAttribute("aria-label", role.label);
  glyph.setAttribute("title", role.label);
  row.appendChild(glyph);

  const main = beatsEl(doc, "div", "bob-beat-main");
  const line = beatsEl(doc, "div", "bob-beat-line");
  line.appendChild(beatsRecordLink(doc, "bob-beat-title", beat.title, beat.path));
  // A fold is written from its cue, an anchor from its claim.
  const anchor = beat.role === "anchor";
  if (!anchor && beat.cue) line.appendChild(beatsEl(doc, "span", "bob-beat-cue", ` — ${beat.cue}`));
  main.appendChild(line);
  const lead = anchor && !settled ? beat.lead || beat.cue : "";
  if (lead) {
    const node = beatsEl(doc, "div", "bob-beat-lead", lead);
    node.setAttribute("title", beat.lead && beat.cue ? `${beat.lead}\n\nCue: ${beat.cue}` : lead);
    main.appendChild(node);
  }
  if (options.message) main.appendChild(beatsBuildRefusal(doc, options.message));
  row.appendChild(main);

  if (settled) {
    const text = status === "placed" ? "✓ placed" : `${BEATS_STATUS[status].icon} ${BEATS_STATUS[status].noun}`;
    row.appendChild(beatsEl(doc, "span", "bob-beat-state", text));
  }

  const actions = beatsEl(doc, "span", "bob-beat-actions");
  for (const action of beatsRowActions(status)) {
    actions.appendChild(beatsButton(doc, "bob-beat-action", action.icon, {
      key: `beat:${beat.stem}:${action.status === "to_write" ? "placed" : action.status}`,
      label: `${action.verb}: ${beat.title}`,
      title: beat.fingerprint ? "" : "Bob can't read this record, so it can't be changed here",
      disabled: !beat.fingerprint,
      busy: options.busy === true,
      onClick: () => options.onStatus?.(beat, action.status),
    }));
  }
  actions.appendChild(beatsButton(doc, "bob-beat-action", "↗", {
    key: `beat:${beat.stem}:open`,
    label: `Open: ${beat.title}`,
    onClick: (event) => options.onOpen?.(beat, event),
  }));
  row.appendChild(actions);
  return row;
}

function beatsBuildRefusal(doc, message) {
  const node = beatsEl(doc, "div", "bob-beats-refusal", message.text);
  node.setAttribute("role", "alert");
  if (message.hint) node.appendChild(beatsEl(doc, "span", "bob-beats-refusal-hint", ` — ${message.hint}`));
  return node;
}

function beatsRowFor(doc, beat, ui) {
  const overlay = ui.overlay?.get(beat.stem);
  const row = beatsBuildRow(doc, beat, {
    status: overlay,
    pending: overlay !== undefined,
    busy: ui.busy === true,
    message: ui.refusal?.stem === beat.stem ? ui.refusal : null,
    onStatus: ui.onStatus,
    onOpen: ui.onOpen,
  });
  if (ui.focused === beat.stem) row.setAttribute("data-focused", "true");
  return row;
}

// One section head plus, while open, its rows. Clicking the name jumps to the
// heading; the rest of the line opens and closes the section.
function beatsBuildSection(doc, section, ui) {
  const beats = typeof ui.filterMatch === "function"
    ? section.beats.filter((beat) => ui.filterMatch(beat))
    : section.beats;
  if (typeof ui.filterMatch === "function" && !beats.length) return null;
  const open = beats.length > 0 && (typeof ui.filterMatch === "function" || ui.expanded.has(section.value));
  const wrapper = beatsEl(doc, "section", "bob-beats-section");
  wrapper.setAttribute("data-beats-section", section.value);
  wrapper.setAttribute("data-depth", String(Math.min(section.depth, 5)));
  if (section.finished) wrapper.setAttribute("data-finished", "true");
  if (section.parked) wrapper.setAttribute("data-parked", "true");
  if (!beats.length) wrapper.setAttribute("data-empty", "true");

  const head = beatsEl(doc, "div", "bob-beats-section-head");
  let toggle = null;
  let bodyId = "";
  if (beats.length) {
    bodyId = propertyCardFoldNextId();
    toggle = beatsButton(doc, "bob-beats-section-toggle", section.finished && !open ? "✓" : "▸", {
      key: `section:${section.value}:toggle`,
      label: `${open ? "Hide" : "Show"} beats in ${section.name}`,
      onClick: () => ui.onToggle?.(section.value),
    });
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-controls", bodyId);
    head.appendChild(toggle);
  } else {
    head.appendChild(beatsEl(doc, "span", "bob-beats-section-toggle"));
  }

  const jumps = section.heading && (section.heading.state === "matched" || section.heading.state === "preamble");
  const name = beatsEl(doc, jumps ? "a" : "span", "bob-beats-section-name", section.name);
  if (jumps) {
    name.setAttribute("data-beats-key", `section:${section.value}:name`);
    name.setAttribute("title", "Jump to this section");
    proseNoteCardBindJump(name, () => ui.onJump?.(section));
  } else if (section.heading) {
    name.setAttribute("title", "The note has no heading for this section");
  }
  head.appendChild(name);
  const count = section.heading
    ? section.active > 0 ? `${section.placed}/${section.active}` : ""
    : String(section.beats.length);
  if (ui.here !== undefined && ui.here !== null && ui.here === section.value) {
    wrapper.setAttribute("data-here", "true");
    head.appendChild(beatsEl(doc, "span", "bob-beats-section-here", "you're here"));
  }
  if (count) {
    const node = beatsEl(doc, "span", "bob-beats-section-count", count);
    if (section.heading) node.setAttribute("title", `${section.placed} of ${section.active} placed`);
    head.appendChild(node);
  }
  if (toggle) propertyCardCabinetBindFrontClick(head, toggle);
  wrapper.appendChild(head);

  if (toggle) {
    const list = beatsEl(doc, "ul", "bob-beats-rows");
    list.setAttribute("id", bodyId);
    if (open) for (const beat of beats) list.appendChild(beatsRowFor(doc, beat, ui));
    else list.setAttribute("hidden", "");
    wrapper.appendChild(list);
  }
  return wrapper;
}

function beatsBuildAttention(doc, plan, ui) {
  const strip = beatsEl(doc, "div", "bob-beats-attention");
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", "Needs a fix");
  strip.appendChild(beatsEl(doc, "div", "bob-beats-attention-label", "⚠ Needs a fix"));
  const list = beatsEl(doc, "ul", "bob-beats-attention-list");
  const all = plan.attention;
  const shown = ui.allAttention === true ? all : all.slice(0, BEATS_ATTENTION_SHOWN);
  for (const notice of shown) {
    const item = beatsEl(doc, "li", "bob-beats-attention-row");
    const path = plan.byStem.get(notice.stem)?.path || `${plan.album.stem}/${notice.stem}.md`;
    item.appendChild(beatsRecordLink(doc, "bob-beats-attention-message", notice.message, path));
    if (notice.fix) {
      const fix = notice.fix.charAt(0).toLocaleUpperCase() + notice.fix.slice(1);
      item.appendChild(beatsEl(doc, "span", "bob-beats-attention-fix", ` — ${fix}`));
    }
    list.appendChild(item);
  }
  strip.appendChild(list);
  if (shown.length < all.length) {
    strip.appendChild(beatsButton(doc, "bob-beats-link", `Show ${all.length - shown.length} more`, {
      key: "attention:more",
      onClick: () => ui.onMoreAttention?.(),
    }));
  }
  return strip;
}

function beatsBuildParked(doc, plan) {
  const groups = beatsParkedGroups(plan);
  if (!groups.length) return null;
  const row = beatsEl(doc, "div", "bob-beats-parked", "Parked");
  for (const group of groups) {
    const node = beatsEl(doc, "span", "bob-beats-parked-group", ` · ${group.icon} ${group.count} ${group.noun}`);
    const more = group.titles.length - BEATS_PARKED_NAMED;
    node.setAttribute("title", group.titles.slice(0, BEATS_PARKED_NAMED).join("\n") + (more > 0 ? `\n…and ${more} more` : ""));
    row.appendChild(node);
  }
  return row;
}

// The last gesture's outcome, with its Undo. It sits under the plan, so no
// row moves under the pointer. `notice` is `{ text, action, actionKey }`.
function beatsBuildNotice(doc, ui) {
  const row = beatsEl(doc, "div", "bob-beats-notice");
  row.setAttribute("role", "status");
  row.appendChild(beatsEl(doc, "span", "bob-beats-notice-text", ui.notice.text));
  if (ui.notice.action) {
    row.appendChild(beatsButton(doc, "bob-beats-link", ui.notice.action, {
      key: `notice:${ui.notice.actionKey}`,
      busy: ui.busy === true && ui.notice.actionKey !== "stop",
      onClick: () => ui.onNotice?.(ui.notice.actionKey),
    }));
  }
  return row;
}

// The whole cabinet body. Replaces what `container` holds. The last message goes
// under the list, or into `ui.messages` when the list scrolls on its own.
function beatsBuildPlan(doc, container, plan, ui) {
  while (container.firstChild) container.removeChild(container.firstChild);
  const root = beatsEl(doc, "div", "bob-beats");
  if (plan.attention.length) root.appendChild(beatsBuildAttention(doc, plan, ui));
  const sections = beatsEl(doc, "div", "bob-beats-sections");
  const listed = typeof beatsPlanSections === "function"
    ? beatsPlanSections(plan, { parked: ui.sheet === true })
    : [...plan.sections, ...(plan.unsectioned.length ? [{
      value: BEATS_UNSECTIONED, name: "No section", depth: 0, heading: null, finished: false, beats: plan.unsectioned,
    }] : [])];
  let painted = 0;
  for (const section of listed) {
    const node = beatsBuildSection(doc, section, ui);
    if (!node) continue;
    sections.appendChild(node);
    painted += 1;
  }
  if (!painted && ui.filterMatch) {
    sections.appendChild(beatsEl(doc, "p", "bob-beats-empty", "No matching beats."));
  }
  root.appendChild(sections);
  if (ui.sheet !== true) {
    const parked = beatsBuildParked(doc, plan);
    if (parked) root.appendChild(parked);
  }
  // A refused row may have left the plan or sit in a closed section.
  const refusalShown = ui.refusal && listed
    .some((section) => (typeof ui.filterMatch === "function" || ui.expanded.has(section.value))
      && section.beats.some((beat) => beat.stem === ui.refusal.stem));
  const messages = ui.messages || root;
  if (ui.refusal && !refusalShown) messages.appendChild(beatsBuildRefusal(doc, ui.refusal));
  if (ui.notice) messages.appendChild(beatsBuildNotice(doc, ui));
  container.appendChild(root);
  return root;
}
