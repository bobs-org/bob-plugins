// Root Card DOM (bob-cli-t6.2 card-core). Medallion tile, ring, kicker, title,
// dek or ghost, lint chip, and the AREAS and TIME rows. Chips are internal
// links: openLinkText with newLeaf on Mod, and hover-link for page preview.
const ROOT_CARD_SURFACE_CLASS = "bob-root-card";
const ROOT_CARD_MOUNT_ATTR = "data-root-source";
const ROOT_CARD_ICON_PREFERRED = "tree-deciduous";
const ROOT_CARD_ICON_FALLBACK = "compass";

function rootCardDomEl(doc, tag, className) {
  const node = doc.createElement(tag);
  if (className) node.setAttribute("class", className);
  return node;
}

function rootCardDomText(doc, node, value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (text) node.appendChild(doc.createTextNode(text));
  return node;
}

function rootCardResolvedIcon() {
  try {
    const obsidian = require("obsidian");
    const ids = obsidian && typeof obsidian.getIconIds === "function" ? obsidian.getIconIds() : null;
    if (Array.isArray(ids) && ids.includes(ROOT_CARD_ICON_PREFERRED)) return ROOT_CARD_ICON_PREFERRED;
  } catch (_) {}
  return ROOT_CARD_ICON_FALLBACK;
}

function rootCardRingBackground(hues) {
  const names = Array.isArray(hues) ? hues.map((hue) => String(hue || "").trim().toLowerCase()).filter(Boolean) : [];
  if (!names.length) return "";
  const n = names.length;
  const gap = Math.min(8, Math.max(3, 24 / n));
  const slice = (360 / n) - gap;
  const stops = [];
  for (let index = 0; index < n; index += 1) {
    const start = index * (360 / n) + (gap / 2);
    const end = start + slice;
    const token = `var(--bob-hue-${names[index]}, var(--text-muted))`;
    stops.push(`${token} ${start}deg ${end}deg`);
    const next = (index + 1) * (360 / n) + (gap / 2);
    stops.push(`transparent ${end}deg ${next}deg`);
  }
  return `conic-gradient(${stops.join(", ")})`;
}

function rootCardBindHover(node, target, sourcePath, options) {
  node.addEventListener?.("mouseover", (event) => {
    try {
      if (typeof options?.onHoverLink === "function") {
        options.onHoverLink(target, event, node);
        return;
      }
    } catch (_) {}
  });
}

function rootCardChip(doc, chip, options, extraClass) {
  const label = String(chip?.label || "").trim();
  if (!label) return null;
  const target = String(chip?.path || "").trim();
  const missing = chip?.exists === false;
  const node = missing
    ? rootCardDomEl(doc, "span", `bob-root-card-chip is-missing ${extraClass || ""}`.trim())
    : rootCardDomEl(doc, "a", `bob-root-card-chip ${extraClass || ""}`.trim());
  if (chip?.today === true) node.classList?.add?.("is-today");
  if (chip?.hue) node.setAttribute("data-root-hue", chip.hue);
  if (missing) {
    node.setAttribute("aria-disabled", "true");
    node.setAttribute("title", target ? `Missing ${target}` : "Missing note");
  } else if (target) {
    node.setAttribute("data-href", target);
    node.setAttribute("href", target);
    node.setAttribute("title", target);
    try {
      propertyCardKitBindLink?.(node, (event) => {
        try { options?.onLink?.(target, event); } catch (_) {}
      });
    } catch (_) {
      node.addEventListener?.("click", (event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        try { options?.onLink?.(target, event); } catch (_) {}
      });
    }
    rootCardBindHover(node, target, options?.sourcePath, options);
  }
  if (chip?.hue) {
    const pip = rootCardDomEl(doc, "span", "bob-root-card-chip-pip bob-property-card-kicker-pip");
    pip.setAttribute("aria-hidden", "true");
    pip.setAttribute("data-root-hue", chip.hue);
    node.appendChild(pip);
  }
  rootCardDomText(doc, node, label);
  return node;
}

function rootCardRow(doc, name, chips, options, join) {
  if (!Array.isArray(chips) || !chips.length) return null;
  const row = rootCardDomEl(doc, "div", `bob-root-card-row bob-root-card-row-${name.toLowerCase()}`);
  const label = rootCardDomEl(doc, "span", "bob-root-card-row-label");
  rootCardDomText(doc, label, name);
  row.appendChild(label);
  const track = rootCardDomEl(doc, "div", "bob-root-card-row-track");
  chips.forEach((chip, index) => {
    if (join && index > 0) {
      const sep = rootCardDomEl(doc, "span", "bob-root-card-row-sep");
      sep.setAttribute("aria-hidden", "true");
      rootCardDomText(doc, sep, "›");
      track.appendChild(sep);
    }
    const node = rootCardChip(doc, chip, options, join ? "bob-root-card-time-chip" : "bob-root-card-areas-chip");
    if (node) track.appendChild(node);
  });
  row.appendChild(track);
  return row;
}

function rootCardSummary(doc, model, options) {
  if (model.dekMissing) {
    const ghost = rootCardDomEl(doc, "button", "bob-root-card-dek bob-root-card-add-summary");
    ghost.setAttribute("type", "button");
    ghost.setAttribute("aria-label", "Add summary");
    ghost.setAttribute("title", "Add a vault-root summary");
    rootCardDomText(doc, ghost, "＋ Add summary");
    ghost.addEventListener?.("click", (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      try { options?.onAddSummary?.(); } catch (_) {}
    });
    return ghost;
  }
  const dek = rootCardDomEl(doc, "div", "bob-property-card-subtitle bob-root-card-dek");
  dek.setAttribute("title", model.dek);
  rootCardDomText(doc, dek, model.dek);
  return dek;
}

function rootCardLintChip(doc, item, options) {
  const chip = rootCardDomEl(doc, "button", "bob-root-card-lint");
  chip.setAttribute("type", "button");
  chip.setAttribute("data-lint-key", item.key);
  chip.setAttribute("title", `Open ${item.key} in the Property Editor`);
  chip.setAttribute("aria-label", item.label);
  rootCardDomText(doc, chip, item.label);
  chip.addEventListener?.("click", (event) => {
    try { event?.preventDefault?.(); } catch (_) {}
    try { options?.onOpenLint?.(item.key); } catch (_) {}
  });
  return chip;
}

function rootCardWrapMedallion(doc, tile, ringHues) {
  if (!tile) return null;
  const wrap = rootCardDomEl(doc, "span", "bob-root-card-medallion");
  wrap.setAttribute("aria-hidden", "true");
  const ring = rootCardDomEl(doc, "span", "bob-root-card-ring");
  const background = rootCardRingBackground(ringHues);
  if (background) {
    ring.setAttribute("data-ring", "hues");
    try { ring.style.background = background; } catch (_) {}
    try { ring.setAttribute("style", `background: ${background}`); } catch (_) {}
  } else {
    ring.setAttribute("data-ring", "neutral");
  }
  wrap.appendChild(ring);
  // Replace the tile with the wrap first. Appending the tile beforehand
  // detaches it from the title block, so replaceChild then misses it.
  const parent = tile.parentNode;
  if (parent && typeof parent.replaceChild === "function") {
    try { parent.replaceChild(wrap, tile); } catch (_) {}
  }
  wrap.appendChild(tile);
  return wrap;
}

function rootCardBuildEl(doc, model, options = {}) {
  try {
    if (!doc || typeof doc.createElement !== "function" || typeof doc.createTextNode !== "function") return null;
    if (!model || model.kind !== "root" || !String(model.title?.text || "").trim()) return null;
    if (typeof propertyCardBuildTitleBlock !== "function") return null;
    const card = rootCardDomEl(doc, "section", `${ROOT_CARD_SURFACE_CLASS} bob-home-card bob-property-card`);
    card.setAttribute(ROOT_CARD_MOUNT_ATTR, model.path);
    card.setAttribute("data-home-hue", "neutral");
    if (options.reducedMotion === true) card.classList?.add?.("is-reduced-motion");
    propertyCardApplyIdentity?.(card, { kind: "root", title: model.title.text });

    const block = propertyCardBuildTitleBlock(doc, {
      kind: "root",
      title: model.title.text,
      kicker: [],
      icon: rootCardResolvedIcon(),
      onLink: (target, event) => { try { options.onLink?.(target, event); } catch (_) {} },
    });
    if (!block) return null;
    if (block.tile && block.tile.parentNode === block.element) {
      rootCardWrapMedallion(doc, block.tile, model.ring);
    }
    for (const item of Array.isArray(model.lint) ? model.lint : []) {
      try { block.actions?.appendChild?.(rootCardLintChip(doc, item, options)); } catch (_) {}
    }
    card.appendChild(block.element);
    card.appendChild(rootCardSummary(doc, model, options));

    const rows = rootCardDomEl(doc, "div", "bob-root-card-rows");
    const areas = rootCardRow(doc, "AREAS", model.areas, options, false);
    if (areas) rows.appendChild(areas);
    const time = rootCardRow(doc, "TIME", model.time, options, true);
    if (time) rows.appendChild(time);
    if (rows.childNodes.length) card.appendChild(rows);

    try { options.appendFoot?.(card, model, doc); } catch (_) {}
    return card;
  } catch (_) {
    return null;
  }
}
