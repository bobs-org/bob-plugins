// Read-only record sheet DOM. Report and frontmatter strings always enter
// as text nodes; never interpolate into HTML.
function recordSheetDomDoc(root) {
  try {
    if (typeof notebookDomDoc === "function") return notebookDomDoc(root);
  } catch (_) {}
  try {
    if (root && root.ownerDocument) return root.ownerDocument;
  } catch (_) {}
  try {
    if (typeof document !== "undefined") return document;
  } catch (_) {}
  return null;
}

function recordSheetEl(doc, tag, className) {
  return typeof notebookCreateEl === "function"
    ? notebookCreateEl(doc, tag, className)
    : (doc && typeof doc.createElement === "function"
      ? (() => {
        const node = doc.createElement(tag);
        if (className && typeof node.setAttribute === "function") node.setAttribute("class", className);
        return node;
      })()
      : null);
}

function recordSheetText(el, text) {
  if (typeof notebookSetText === "function") notebookSetText(el, text);
  else if (el) el.textContent = String(text === null || text === undefined ? "" : text);
}

function recordSheetAppendText(parent, doc, text) {
  if (!parent || text === null || text === undefined || text === "") return null;
  const node = doc && typeof doc.createTextNode === "function"
    ? doc.createTextNode(String(text))
    : recordSheetEl(doc, "span");
  if (!node) return null;
  if (node.nodeType !== 3) recordSheetText(node, text);
  parent.appendChild(node);
  return node;
}

function recordSheetBindHover(node, options, linktext) {
  if (!node || !linktext) return;
  node.addEventListener?.("mouseover", (event) => {
    try {
      options?.handlers?.hoverLink?.(event, node, linktext);
    } catch (_) {}
  });
}

function recordSheetPaintChipCrumbs(host, doc, chip) {
  if (!host) return;
  const ancestors = Array.isArray(chip?.ancestors) ? chip.ancestors : [];
  const label = chip?.label || chip?.text || "";
  if (!ancestors.length) {
    recordSheetText(host, chip?.text || label);
    return;
  }
  try { while (host.firstChild) host.removeChild(host.firstChild); } catch (_) {}
  for (const crumb of ancestors) {
    const bit = recordSheetEl(doc, "span", "bob-record-sheet-chip-crumb");
    recordSheetText(bit, crumb);
    if (bit) host.appendChild(bit);
    const sep = recordSheetEl(doc, "span", "bob-record-sheet-chip-sep");
    recordSheetText(sep, " › ");
    if (sep) host.appendChild(sep);
  }
  const name = recordSheetEl(doc, "span", "bob-record-sheet-chip-label");
  recordSheetText(name, label);
  if (name) host.appendChild(name);
}

function recordSheetRenderLink(parent, doc, span, options) {
  const href = span.link ? (span.link.href || span.link.target) : span.href;
  const node = doc && typeof doc.createElement === "function" ? doc.createElement("a") : recordSheetEl(doc, "a", "internal-link");
  if (!node || !parent) return null;
  node.setAttribute?.("class", "internal-link bob-record-sheet-link");
  node.setAttribute?.("href", href || "");
  node.setAttribute?.("data-href", href || "");
  if (Array.isArray(span.ancestors) && span.ancestors.length) {
    recordSheetPaintChipCrumbs(node, doc, span);
  } else {
    recordSheetText(node, span.text || href || "");
  }
  if (node && span && span.description) node.setAttribute?.("title", span.description);
  const open = (event) => options?.handlers?.openPath?.(href, event);
  node.addEventListener?.("click", (event) => {
    event.preventDefault?.();
    open(event);
  });
  recordSheetBindHover(node, options, href);
  parent.appendChild(node);
  return node;
}

function recordSheetRenderUrl(parent, doc, span) {
  const node = doc && typeof doc.createElement === "function" ? doc.createElement("a") : recordSheetEl(doc, "a");
  if (!node || !parent) return null;
  node.setAttribute?.("class", "bob-record-sheet-url external-link");
  node.setAttribute?.("href", span.href);
  node.setAttribute?.("rel", "noopener noreferrer");
  node.setAttribute?.("target", "_blank");
  if (span.title) node.setAttribute?.("title", span.title);
  recordSheetText(node, span.text || span.href);
  parent.appendChild(node);
  return node;
}

function recordSheetRenderSpans(parent, doc, spans, options) {
  if (!parent) return;
  for (const span of Array.isArray(spans) ? spans : []) {
    if (!span) continue;
    if (span.kind === "link" && span.link) {
      recordSheetRenderLink(parent, doc, span, options);
      continue;
    }
    if (span.kind === "url" && span.href) {
      recordSheetRenderUrl(parent, doc, span);
      continue;
    }
    const cls = span.kind === "mono" ? "bob-record-sheet-raw"
      : span.kind === "number" ? "bob-record-sheet-number"
        : span.kind === "chip" ? "bob-record-sheet-chip"
          : span.kind === "date" ? "bob-record-sheet-date"
            : "";
    if (span.kind === "chip" || span.kind === "number" || span.kind === "mono" || span.kind === "date") {
      const node = recordSheetEl(doc, "span", cls);
      if (node && span.kind === "chip" && span.description) node.setAttribute?.("title", span.description);
      if (span.kind === "chip" && Array.isArray(span.ancestors) && span.ancestors.length) {
        recordSheetPaintChipCrumbs(node, doc, span);
      } else {
        recordSheetText(node, span.text || "");
      }
      if (node) parent.appendChild(node);
      continue;
    }
    recordSheetAppendText(parent, doc, span.text || "");
  }
}

// One mark in the card's own ink ties the walk field to the rail. The tag
// text is `walk`; CSS uppercases it to WALK.
function recordSheetWalkTagEl(doc, label) {
  const tag = recordSheetEl(doc, "span", "bob-record-walk-tag");
  if (!tag) return null;
  tag.setAttribute?.("aria-hidden", "true");
  const name = String(label == null ? "" : label).trim();
  if (name) tag.setAttribute?.("title", `Record walk: grouped by ${name}, then title`);
  recordSheetText(tag, "walk");
  return tag;
}

function recordSheetWalkChipTitle(label) {
  const name = String(label == null ? "" : label).trim();
  return name ? `Walk group \u00b7 [N / ]N jump between ${name} groups` : "Walk group";
}

function recordSheetRenderChips(parent, doc, chips, options, openKey, openLabel) {
  const walkLabel = String(openLabel || options?.walkByLabel || "").trim();
  for (const chip of Array.isArray(chips) ? chips : []) {
    const isWalk = Boolean(chip && chip.walkBy === true && chip.valid !== false);
    const node = recordSheetEl(doc, "span", chip.valid === false
      ? "bob-record-sheet-chip is-invalid"
      : (isWalk ? "bob-record-sheet-chip is-walk-group" : "bob-record-sheet-chip"));
    if (!node) continue;
    if (isWalk) node.setAttribute?.("title", recordSheetWalkChipTitle(walkLabel));
    else if (chip.description) node.setAttribute?.("title", chip.description);
    if (chip.link) {
      recordSheetRenderLink(node, doc, {
        text: chip.text,
        label: chip.label,
        ancestors: chip.ancestors,
        link: chip.link,
        description: chip.description,
      }, options);
    } else if (Array.isArray(chip.ancestors) && chip.ancestors.length) {
      recordSheetPaintChipCrumbs(node, doc, chip);
    } else {
      recordSheetText(node, chip.text || "");
    }
    if (openKey && typeof options?.handlers?.openStage === "function") {
      node.setAttribute?.("data-record-key", openKey);
      node.setAttribute?.("aria-label", recordSheetAccessName(openLabel || openKey, (chip && chip.text) || ""));
      recordSheetBindOpen(node, options.handlers.openStage, openKey);
    }
    parent.appendChild(node);
  }
}

function recordSheetBindYamlJump(node, handler, key) {
  if (!node || typeof node.addEventListener !== "function") return;
  node.setAttribute?.("tabindex", "0");
  node.addEventListener("keydown", (event) => {
    if (!event) return;
    if (event.isComposing || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keyName = event.key || "";
    if (keyName !== "y" && keyName !== "Y") return;
    event.preventDefault?.();
    handler?.(key);
  });
}

function recordSheetAccessName(label, valueText) {
  const name = String(label || "").trim() || "Field";
  const value = String(valueText === null || valueText === undefined ? "" : valueText).trim();
  return value ? `${name}: ${value}. Change ${name}` : `Change ${name}`;
}

function recordSheetWalkAccessName(label, valueText) {
  const name = String(label || "").trim() || "Field";
  const value = String(valueText === null || valueText === undefined ? "" : valueText).trim();
  return value ? `${name} (walk): ${value}. Change ${name}` : `Change ${name}`;
}

function recordSheetRowValueText(row) {
  if (!row || typeof row !== "object") return "";
  if (row.state === "missing") return "missing";
  const chips = Array.isArray(row.chips) ? row.chips : [];
  if (chips.length && (row.list === true || recordSheetIsChoiceField(row))) {
    return chips.map((chip) => String((chip && chip.text) || "").trim()).filter(Boolean).join(", ");
  }
  const spans = Array.isArray(row.spans) ? row.spans : [];
  return spans.map((span) => String((span && span.text) || "")).join("").trim();
}

// Keyboard-first affordance binding: click, Enter, or Space opens the card.
// Rows also skip clicks claimed by chip descendants, which open the stage
// through their own binding; keydown only fires on the focused node itself
// so chip keys never double with their row. No binding when the handler is
// absent (pure reads).
function recordSheetBindOpen(node, handler, key, skipSelector) {
  if (!node || typeof node.addEventListener !== "function") return;
  if (typeof handler !== "function" || !key) return;
  node.setAttribute?.("tabindex", "0");
  node.setAttribute?.("role", "button");
  node.setAttribute?.("aria-haspopup", "dialog");
  node.addEventListener("click", (event) => {
    if (!event || event.defaultPrevented) return;
    try {
      const target = event.target;
      if (target && typeof target.closest === "function") {
        if (target.closest("a,button")) return;
        if (skipSelector && target !== node && target.closest(skipSelector)) return;
      }
    } catch (_) {}
    event.preventDefault?.();
    handler(key);
  });
  node.addEventListener("keydown", (event) => {
    if (!event || event.isComposing || event.repeat) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const name = event.key || "";
    if (name !== "Enter" && name !== " ") return;
    if (event.target && event.target !== node) return;
    event.preventDefault?.();
    handler(key);
  });
}

function recordSheetRenderToolbar(slot, model, options, doc) {
  if (!slot || !model) return null;
  const tools = recordSheetEl(doc, "div", "bob-record-sheet-tools");
  if (!tools) return null;
  if (model.editable === true) {
    const edit = recordSheetEl(doc, "button", "bob-record-sheet-edit");
    if (edit) {
      edit.setAttribute("type", "button");
      edit.setAttribute("data-record-sheet-focus", "edit");
      edit.setAttribute("aria-haspopup", "dialog");
      edit.setAttribute("title", "Edit fields (=, Ctrl+Shift+P)");
      edit.setAttribute("aria-label", "Edit record fields");
      recordSheetText(edit, "⊞ Edit");
      edit.addEventListener?.("click", (event) => {
        event.preventDefault?.();
        options?.handlers?.openEdit?.();
      });
      tools.appendChild(edit);
    }
  }
  const collapse = recordSheetEl(doc, "button", "bob-record-sheet-collapse");
  if (collapse) {
    collapse.setAttribute("type", "button");
    collapse.setAttribute("data-record-sheet-focus", "collapse");
    collapse.setAttribute("aria-expanded", model.collapsed ? "false" : "true");
    collapse.setAttribute("aria-label", model.collapsed ? "Expand record details" : "Collapse record details");
    recordSheetText(collapse, model.collapsed ? "▸" : "▾");
    if (typeof propertyCardDecorateFoldControl === "function") {
      const bodyId = typeof propertyCardFoldNextId === "function" ? propertyCardFoldNextId() : "";
      propertyCardDecorateFoldControl(collapse, {
        kind: "record",
        path: options?.sourcePath || "",
        open: model.collapsed !== true,
        bodyId,
        tooltip: "Toggle record details (--)",
        keyLive: options?.keyLive === true,
        compact: true,
      });
    }
    collapse.addEventListener?.("click", (event) => {
      event.preventDefault?.();
      options?.handlers?.toggleCollapsed?.(!model.collapsed);
    });
    tools.appendChild(collapse);
  }
  slot.appendChild(tools);
  return tools;
}

function recordSheetRenderRow(list, row, options, doc) {
  const isWalk = Boolean(row && row.walkBy === true);
  const baseClass = row.changed
    ? "bob-record-sheet-row is-changed"
    : "bob-record-sheet-row";
  const wrap = recordSheetEl(doc, "div", isWalk ? `${baseClass} is-walk-field` : baseClass);
  if (!wrap) return null;
  wrap.setAttribute("data-record-key", row.key);
  recordSheetBindYamlJump(wrap, options?.handlers?.jumpYaml, row.key);
  const accessName = isWalk
    ? recordSheetWalkAccessName(row.label || row.key, recordSheetRowValueText(row))
    : recordSheetAccessName(row.label || row.key, recordSheetRowValueText(row));
  wrap.setAttribute?.("aria-label", accessName);
  recordSheetBindOpen(wrap, options?.handlers?.openField, row.key,
    ".bob-record-sheet-chip,.bob-record-sheet-ghost,.bob-record-sheet-missing");
  const dt = recordSheetEl(doc, "dt", "bob-record-sheet-label");
  recordSheetText(dt, row.label || row.key);
  if (row.description && dt) {
    try {
      dt.setAttribute("title", row.description);
      dt.setAttribute("aria-description", row.description);
    } catch (_) {}
  }
  if (isWalk && dt) {
    const tag = typeof recordSheetWalkTagEl === "function" ? recordSheetWalkTagEl(doc, row.label || row.key) : null;
    if (tag) dt.appendChild(tag);
  }
  if (dt) wrap.appendChild(dt);
  const dd = recordSheetEl(doc, "dd", "bob-record-sheet-value");
  if (!dd) {
    list.appendChild(wrap);
    return wrap;
  }
  if (row.state === "missing") {
    const pill = recordSheetEl(doc, "span", "bob-record-sheet-missing");
    recordSheetText(pill, "missing");
    if (pill) {
      const missingTitle = row.description
        ? `${row.label || row.key} is required — ${row.description}`
        : `${row.label || row.key} is required`;
      pill.setAttribute("title", missingTitle);
      pill.setAttribute?.("data-record-key", row.key);
      const pillName = isWalk
        ? recordSheetWalkAccessName(row.label || row.key, "missing")
        : recordSheetAccessName(row.label || row.key, "missing");
      pill.setAttribute?.("aria-label", pillName);
      recordSheetBindOpen(pill, options?.handlers?.openStage, row.key);
      dd.appendChild(pill);
    }
  } else if (row.chips && row.chips.length && (row.list || recordSheetIsChoiceField(row))) {
    recordSheetRenderChips(dd, doc, row.chips, options, row.key, row.label || row.key);
  } else {
    recordSheetRenderSpans(dd, doc, row.spans, options);
  }
  if (row.lint && row.state !== "missing") {
    const lint = recordSheetEl(doc, "span", "bob-record-sheet-lint");
    recordSheetText(lint, row.lint);
    if (lint) dd.appendChild(lint);
  }
  wrap.appendChild(dd);
  list.appendChild(wrap);
  return wrap;
}

function recordSheetRenderGhosts(sheet, model, options, doc) {
  if (!model.ghosts || !model.ghosts.length) return null;
  const row = recordSheetEl(doc, "div", "bob-record-sheet-ghosts");
  if (!row) return null;
  row.setAttribute("aria-label", "Empty optional fields");
  for (const ghost of model.ghosts) {
    const chip = recordSheetEl(doc, "span", "bob-record-sheet-ghost");
    if (!chip) continue;
    const isWalk = Boolean(ghost && ghost.walkBy === true);
    const label = ghost.label || ghost.key;
    chip.setAttribute("data-record-key", ghost.key);
    recordSheetText(chip, `＋ ${label}`);
    if (ghost.description) {
      try { chip.setAttribute("title", ghost.description); } catch (_) {}
    }
    if (isWalk && typeof recordSheetWalkTagEl === "function") {
      const tag = recordSheetWalkTagEl(doc, label);
      if (tag) chip.appendChild(tag);
    }
    recordSheetBindYamlJump(chip, options?.handlers?.jumpYaml, ghost.key);
    if (ghost.description) {
      try { chip.setAttribute("aria-label", isWalk ? `Add ${label} (walk) — ${ghost.description}` : `Add ${label} — ${ghost.description}`); } catch (_) {}
    } else {
      chip.setAttribute?.("aria-label", isWalk ? `Add ${label} (walk)` : `Add ${label}`);
    }
    recordSheetBindOpen(chip, options?.handlers?.openStage, ghost.key);
    row.appendChild(chip);
  }
  sheet.appendChild(row);
  return row;
}

function recordSheetBuildEl(model, options = {}, doc) {
  if (!model) return null;
  const card = typeof recordSheetCardFrom === "function" ? recordSheetCardFrom(model) : null;
  const identity = card?.identity;
  if (!identity) return null;
  const body = card.body || null;
  const title = String(card.title || identity.title || identity.stem || "").trim();
  const host = doc || recordSheetDomDoc(options.root);
  const sheet = recordSheetEl(host, "section", `${RECORD_SHEET_CLASS} bob-property-card`);
  if (!sheet || !title) return null;
  sheet.setAttribute("role", "group");
  sheet.setAttribute("data-record-sheet", "true");
  sheet.setAttribute("data-record-source", identity.path || "");
  sheet.setAttribute("data-record-body", body ? "report" : "pending");
  const hue = (body && body.hue) || options.hue || "";
  if (hue) sheet.setAttribute("data-root-hue", hue);
  if (body && body.state) sheet.setAttribute("data-record-state", body.state);
  else sheet.setAttribute("data-record-state", "pending");
  if (typeof propertyCardApplyIdentity === "function") {
    propertyCardApplyIdentity(sheet, { kind: "record", title });
  } else {
    sheet.setAttribute("aria-label", `Record: ${title}`);
  }
  const albumTitle = String((body && body.albumTitle) || identity.albumTitle || "").trim();
  const albumPath = typeof recordSheetPath === "function"
    ? recordSheetPath((body && body.albumPath) || identity.albumPath)
    : String((body && body.albumPath) || identity.albumPath || "");
  const kicker = [];
  if (albumTitle && albumPath) kicker.push({ text: albumTitle, target: albumPath });
  else if (albumTitle) kicker.push({ text: albumTitle });
  if (body && body.noun) kicker.push({ text: body.noun });
  const block = typeof propertyCardBuildTitleBlock === "function"
    ? propertyCardBuildTitleBlock(host, {
      kind: "record",
      title,
      tile: { emoji: String((body && body.emoji) || identity.emoji || "").trim() },
      kicker,
      onLink: (target, event) => options?.handlers?.openPath?.(target, event),
    })
    : null;
  if (!block) return null;
  block.heading?.classList?.add?.("bob-record-sheet-title");
  for (const link of Array.from(block.element.querySelectorAll?.(".bob-property-card-kicker-link") || [])) {
    link.classList?.add?.("bob-record-sheet-crumb");
    recordSheetBindHover(link, options, link.getAttribute?.("data-href") || identity.albumPath);
  }
  sheet.appendChild(block.element);
  if (!body) return sheet;
  recordSheetRenderToolbar(block.actions, body, options, host);
  const appendFoldShell = () => {
    const foldId = sheet.querySelector?.(".bob-record-sheet-collapse")?.getAttribute?.("aria-controls");
    if (foldId && typeof propertyCardFoldHiddenBody === "function") {
      const shell = propertyCardFoldHiddenBody(host, foldId);
      if (shell) sheet.appendChild(shell);
    }
  };
  if (body.broken) {
    const warning = recordSheetEl(host, "p", "bob-record-sheet-warning");
    if (warning) {
      warning.setAttribute("role", "status");
      recordSheetText(warning, body.warning || "The album schema is invalid.");
      sheet.appendChild(warning);
    }
    const jump = recordSheetEl(host, "button", "bob-record-sheet-yaml");
    if (jump) {
      jump.setAttribute("type", "button");
      jump.setAttribute("aria-label", "Open album YAML");
      recordSheetText(jump, "Open album YAML");
      jump.addEventListener?.("click", (event) => {
        event.preventDefault?.();
        options?.handlers?.jumpAlbumYaml?.(body.warningLine);
      });
      recordSheetBindYamlJump(jump, () => options?.handlers?.jumpAlbumYaml?.(body.warningLine), "schema");
      sheet.appendChild(jump);
    }
    appendFoldShell();
    return sheet;
  }
  if (body.collapsed) {
    const summary = recordSheetEl(host, "div", "bob-record-sheet-summary");
    if (summary) {
      const summaryOptions = body.walkByLabel
        ? { ...(options || {}), walkByLabel: body.walkByLabel }
        : options;
      recordSheetRenderChips(summary, host, body.choiceChips, summaryOptions);
      if (Number.isInteger(body.fieldCount)) {
        const count = recordSheetEl(host, "span", "bob-record-sheet-field-count");
        recordSheetText(count, `· ${body.fieldCount} ${body.fieldCount === 1 ? "field" : "fields"}`);
        if (count) summary.appendChild(count);
      }
      sheet.appendChild(summary);
    }
    appendFoldShell();
    return sheet;
  }
  recordSheetRenderBeatContext(sheet, body, options, host);
  if (body.rows && body.rows.length) {
    const list = recordSheetEl(host, "dl", "bob-record-sheet-fields");
    if (list) {
      for (const row of body.rows) {
        if (recordSheetRowShown(body, row)) recordSheetRenderRow(list, row, options, host);
      }
      sheet.appendChild(list);
    }
  }
  recordSheetRenderGhosts(sheet, body, options, host);
  // The created stamp and every remaining property live in the shared foot
  // below the walk rail; it is appended by recordSheetBuildMounted so it
  // also covers identity-only, broken-schema, and collapsed returns.
  appendFoldShell();
  return sheet;
}

function recordSheetAppendSubscriptionBand(sheet, model, options = {}) {
  if (!sheet || !model || !model.subscription || model.subscription.kind !== "header") return null;
  if (typeof bankSubscriptionPaintHeader !== "function") return null;
  const band = bankSubscriptionPaintHeader(sheet, model.subscription, {
    hue: options.hue || model.hue,
    sourcePath: model.path,
  });
  if (!band) return null;
  try {
    band.setAttribute?.(RECORD_SHEET_BAND_ATTR, "true");
    band.setAttribute?.("data-bob-record-sheet-owned", "true");
  } catch (_) {}
  return band;
}
