// Quiet outline painting for nested Schema Card Choices fields.
// Flat fields keep the wrapping chip cloud. Nested fields become a
// hairline-rail tree with child tallies, a tinted selected subtree,
// capped indent, and the full WAI-ARIA tree pattern.

const ALBUM_SCHEMA_OUTLINE_STEP = "1.1em";
const ALBUM_SCHEMA_OUTLINE_DESKTOP_CAP = 5;
const ALBUM_SCHEMA_OUTLINE_NARROW_CAP = 3;
const ALBUM_SCHEMA_OUTLINE_NARROW_PX = 480;

function albumSchemaOutlineCap(width) {
  if (!Number.isFinite(Number(width))) return ALBUM_SCHEMA_OUTLINE_DESKTOP_CAP;
  return Number(width) <= ALBUM_SCHEMA_OUTLINE_NARROW_PX
    ? ALBUM_SCHEMA_OUTLINE_NARROW_CAP
    : ALBUM_SCHEMA_OUTLINE_DESKTOP_CAP;
}

function albumSchemaOutlineWantsTree(field) {
  return Boolean(field) && field.kind === "choices" && field.list !== true && field.hasNesting === true;
}

function albumSchemaOutlineSafeId(text) {
  return String(text || "").replace(/[^A-Za-z0-9_-]+/g, "_");
}

function albumSchemaOutlineTreeId(fieldKey, value) {
  return `bob-schema-tree-${albumSchemaOutlineSafeId(fieldKey)}-${albumSchemaOutlineSafeId(value)}`;
}

function albumSchemaOutlineGroupId(fieldKey, parent) {
  return `bob-schema-group-${albumSchemaOutlineSafeId(fieldKey)}-${albumSchemaOutlineSafeId(parent || "root")}`;
}

function albumSchemaOutlineChoiceLabel(choice) {
  const raw = String(choice?.label || choice?.display || choice?.value || "");
  const parts = typeof albumSchemaChoiceParts === "function"
    ? albumSchemaChoiceParts(raw)
    : { emoji: "", label: raw };
  return String(parts.label || raw || choice?.value || "");
}

function albumSchemaOutlineAncestorPill(ancestorLabels, depth, cap) {
  if (!Number.isInteger(depth) || !Number.isInteger(cap) || depth <= cap) return "";
  const labels = Array.isArray(ancestorLabels) ? ancestorLabels.filter(Boolean) : [];
  const last = labels.length ? labels[labels.length - 1] : "";
  return last ? `… › ${last}` : "…";
}

function albumSchemaOutlineChildCount(field, key) {
  const id = String(key || "");
  if (!id) return 0;
  if (typeof choiceTree?.fromChoices === "function") {
    try {
      const tree = choiceTree.fromChoices(field?.choices || [], { list: field?.list === true });
      if (tree && !tree.held) return (tree.childrenOf?.[id] || []).length;
    } catch (_) {}
  }
  return (Array.isArray(field?.choices) ? field.choices : [])
    .filter((choice) => String(choice?.parent || "") === id).length;
}

function albumSchemaOutlineChildrenMap(choices, order) {
  const rows = Array.isArray(choices) ? choices : [];
  const byValue = new Map(rows.map((choice) => [String(choice?.value ?? ""), choice]));
  const keys = Array.isArray(order) && order.length
    ? order.map(String).filter(Boolean)
    : rows.map((choice) => String(choice?.value ?? "")).filter(Boolean);
  const map = { "": [] };
  const seen = new Set();
  for (const key of keys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const choice = byValue.get(key);
    if (!choice) continue;
    if (!Object.prototype.hasOwnProperty.call(map, key)) map[key] = [];
    const parent = choice.parent == null || choice.parent === "" ? "" : String(choice.parent);
    if (!Object.prototype.hasOwnProperty.call(map, parent)) map[parent] = [];
    map[parent].push(key);
  }
  return map;
}

function albumSchemaOutlineFindById(root, id) {
  if (!root || !id) return null;
  try {
    const found = root.querySelector?.(`[id="${String(id).replace(/"/g, "")}"]`);
    if (found) return found;
  } catch (_) {}
  try {
    const items = root.querySelectorAll?.('[role="treeitem"]') || [];
    for (const item of items) {
      if (item.getAttribute?.("id") === id) return item;
    }
  } catch (_) {}
  return null;
}

function albumSchemaOutlineAriaName(field, choice, options = {}) {
  const label = albumSchemaOutlineChoiceLabel(choice);
  const fieldLabel = field?.label || field?.key || "Choices";
  const ancestors = Array.isArray(choice?.ancestorLabels) ? choice.ancestorLabels.filter(Boolean) : [];
  const under = ancestors.length ? `, under ${ancestors.join(" › ")}` : "";
  const tally = Number.isInteger(options.childCount) && options.childCount > 0
    ? `, ${options.childCount} subtracks` : "";
  const pos = Number.isInteger(options.posinset) && Number.isInteger(options.setsize)
    ? `, ${options.posinset} of ${options.setsize}` : "";
  const count = Number.isInteger(choice?.count) ? `, used by ${choice.count} records` : "";
  return `Choice ${label} on ${fieldLabel}${under}${tally}${pos}${count}`;
}

function albumSchemaOutlineAnnounce(field, choice, options = {}) {
  const label = albumSchemaOutlineChoiceLabel(choice);
  const ancestors = Array.isArray(choice?.ancestorLabels) ? choice.ancestorLabels.filter(Boolean) : [];
  const parent = ancestors.length ? ancestors[ancestors.length - 1] : "";
  const pos = Number.isInteger(options.posinset) && Number.isInteger(options.setsize)
    ? `${options.posinset} of ${options.setsize}` : "";
  if (parent && pos) return `${label}, under ${parent}, ${pos}`;
  if (pos) return `${label}, ${pos}`;
  return label;
}

function albumSchemaOutlineMoveAnnounce(model, scope, id, index, length) {
  const label = typeof schemaArrangeAlbumLabelFor === "function"
    ? schemaArrangeAlbumLabelFor(model, scope, id)
    : String(id ?? "");
  const pos = Number.isInteger(index) && index >= 0 && Number.isInteger(length)
    ? `${index + 1} of ${length}` : "";
  const parsed = typeof schemaArrangeParseChoiceScope === "function"
    ? schemaArrangeParseChoiceScope(scope)
    : null;
  const parentKey = parsed?.parent;
  if (!parentKey) return pos ? `${label}, position ${pos}` : label;
  const field = (Array.isArray(model?.fields) ? model.fields : [])
    .find((item) => String(item?.key || "") === String(parsed.field || ""));
  const parent = (Array.isArray(field?.choices) ? field.choices : [])
    .find((choice) => String(choice?.value ?? "") === String(parentKey));
  const parentLabel = parent ? albumSchemaOutlineChoiceLabel(parent) : String(parentKey);
  return pos ? `${label}, under ${parentLabel}, ${pos}` : `${label}, under ${parentLabel}`;
}

function albumSchemaOutlineWidthOf(options, host) {
  if (Number.isFinite(Number(options?.outlineWidth))) return Number(options.outlineWidth);
  try {
    const width = Number(host?.clientWidth);
    if (Number.isFinite(width) && width > 0) return width;
  } catch (_) {}
  try {
    const width = Number(host?.closest?.(".bob-album-schema-dialog")?.clientWidth);
    if (Number.isFinite(width) && width > 0) return width;
  } catch (_) {}
  return 800;
}

function albumSchemaOutlineDecorateChip(chip, field, choice, meta) {
  if (!chip) return chip;
  const id = albumSchemaOutlineTreeId(field.key, choice.value);
  try { chip.setAttribute("id", id); } catch (_) {}
  try { chip.setAttribute("role", "treeitem"); } catch (_) {}
  try { chip.setAttribute("aria-level", String(meta.level)); } catch (_) {}
  try { chip.setAttribute("aria-setsize", String(meta.setsize)); } catch (_) {}
  try { chip.setAttribute("aria-posinset", String(meta.posinset)); } catch (_) {}
  try { chip.setAttribute("aria-selected", meta.selected ? "true" : "false"); } catch (_) {}
  if (Number.isInteger(meta.childCount) && meta.childCount > 0) {
    try { chip.setAttribute("aria-expanded", "true"); } catch (_) {}
    try { chip.setAttribute("aria-owns", meta.groupId); } catch (_) {}
  }
  const aria = albumSchemaOutlineAriaName(field, choice, meta);
  try { chip.setAttribute("aria-label", aria); } catch (_) {}
  const tooltipParts = [albumSchemaOutlineChoiceLabel(choice)];
  const ancestors = Array.isArray(choice?.ancestorLabels) ? choice.ancestorLabels.filter(Boolean) : [];
  if (ancestors.length) tooltipParts.push(ancestors.join(" › "));
  try { chip.setAttribute("title", tooltipParts.join(" · ")); } catch (_) {}
  try { chip.setAttribute("data-outline-parent", choice?.parent == null ? "" : String(choice.parent)); } catch (_) {}
  try { chip.setAttribute("data-outline-key", String(choice.value ?? "")); } catch (_) {}
  if (meta.pill) {
    const doc = chip.ownerDocument;
    if (doc && typeof notebookCreateEl === "function") {
      const pill = notebookCreateEl(doc, "span", "bob-album-schema-ancestor-pill");
      notebookSetText(pill, meta.pill);
      pill.setAttribute("aria-hidden", "true");
      chip.appendChild(pill);
    }
  }
  if (Number.isInteger(meta.childCount) && meta.childCount > 0) {
    const doc = chip.ownerDocument;
    if (doc && typeof notebookCreateEl === "function") {
      const tally = notebookCreateEl(doc, "span", "bob-album-schema-child-tally");
      notebookSetText(tally, `·${meta.childCount}`);
      tally.setAttribute("aria-hidden", "true");
      chip.appendChild(tally);
    }
  }
  const name = chip.querySelector?.(".bob-album-schema-choice-label");
  if (name && !name.getAttribute?.("title")) {
    try { name.setAttribute("title", albumSchemaOutlineChoiceLabel(choice)); } catch (_) {}
  }
  try { chip.setAttribute("tabindex", "-1"); } catch (_) {}
  return chip;
}

function albumSchemaOutlinePaintReadOnlyChip(doc, host, field, choice) {
  const chip = notebookCreateEl(doc, "span", "bob-album-schema-choice");
  if (!chip) return null;
  const parts = typeof albumSchemaChoiceParts === "function"
    ? albumSchemaChoiceParts(choice.label || choice.display || "")
    : { emoji: "", label: String(choice.label || choice.value || "") };
  if (parts.emoji) {
    const glyph = notebookCreateEl(doc, "span", "bob-album-schema-choice-glyph");
    notebookSetText(glyph, parts.emoji);
    chip.appendChild(glyph);
    if (parts.label) chip.appendChild(doc.createTextNode(" "));
  }
  const name = notebookCreateEl(doc, "span", "bob-album-schema-choice-label");
  notebookSetText(name, parts.label || choice.label || "");
  chip.appendChild(name);
  if (Number.isInteger(choice.count)) {
    chip.appendChild(doc.createTextNode(" "));
    const pill = notebookCreateEl(doc, "span", `bob-album-schema-count-pill${choice.count === 0 ? " is-zero" : ""}`);
    notebookSetText(pill, String(choice.count));
    chip.appendChild(pill);
  }
  host.appendChild(chip);
  if (typeof albumSchemaApplyChoiceDepth === "function") albumSchemaApplyChoiceDepth(chip, field, choice);
  return chip;
}

function albumSchemaOutlineGapButtons(doc, host, hintMode, scope, length) {
  if (!hintMode || hintMode.scope !== scope || !Array.isArray(hintMode.gaps)) return;
  const labels = Array.isArray(hintMode.labels) ? hintMode.labels : [];
  const painted = [];
  try { painted.push(...Array.from(host.children || [])); } catch (_) {}
  const items = painted.filter((child) => {
    const arrangeId = String(child.getAttribute?.("data-arrange-id") || "");
    return arrangeId.startsWith(`${scope}:`);
  });
  for (let index = 0; index < hintMode.gaps.length; index += 1) {
    const gap = hintMode.gaps[index];
    if (!Number.isInteger(gap) || gap < 0 || gap > length) continue;
    const before = items[gap] || null;
    const button = typeof albumSchemaCardArrangeGapButton === "function"
      ? albumSchemaCardArrangeGapButton(doc, host, labels[index] || String(gap), gap, scope)
      : null;
    if (button && before && typeof host.insertBefore === "function") {
      try { host.insertBefore(button, before); } catch (_) {}
    }
  }
}

function albumSchemaOutlinePaintGroup(doc, host, field, options, ctx, parentKey, depth) {
  const children = ctx.children[parentKey] || [];
  const scope = typeof schemaArrangeChoiceScope === "function"
    ? schemaArrangeChoiceScope(field.key, parentKey || null)
    : `choices:${field.key}`;
  const group = parentKey === ""
    ? host
    : notebookCreateEl(doc, "div", "bob-album-schema-outline-group");
  if (parentKey !== "") {
    const groupId = albumSchemaOutlineGroupId(field.key, parentKey);
    group.setAttribute("id", groupId);
    group.setAttribute("role", "group");
    group.setAttribute("data-drag-scope", scope);
    group.setAttribute("data-schema-outline-group", scope);
    group.setAttribute("data-outline-key", String(parentKey));
    group.setAttribute("data-outline-depth", String(depth));
    if (depth > ctx.cap) {
      const cls = `${group.getAttribute("class") || ""} is-over-cap`.trim();
      group.setAttribute("class", cls);
    }
    host.appendChild(group);
  } else {
    group.setAttribute("data-drag-scope", scope);
    group.setAttribute("data-schema-outline-group", scope);
  }
  const selectedKey = options?.selectedKey || "";
  const setsize = children.length;
  for (let index = 0; index < children.length; index += 1) {
    const value = children[index];
    const choice = ctx.byValue.get(value);
    if (!choice) continue;
    const childCount = (ctx.children[value] || []).length;
    const key = `choice:${field.key}:${value}`;
    const choiceOptions = Object.assign({}, options, {
      choiceScope: typeof schemaArrangeChoiceScopeFor === "function"
        ? schemaArrangeChoiceScopeFor(field, value, options?.arrange?.projected)
        : scope,
    });
    let chip;
    if (options?.editable === true && typeof albumSchemaCardPaintChoiceChip === "function") {
      chip = albumSchemaCardPaintChoiceChip(doc, group, field, choice, choiceOptions)
        || group.children?.[group.children.length - 1] || null;
    } else {
      chip = albumSchemaOutlinePaintReadOnlyChip(doc, group, field, choice);
    }
    if (!chip) continue;
    if (options?.editable === true) {
      const arrangeScope = choiceOptions.choiceScope || scope;
      if (typeof albumSchemaCardDecorateArrangeNode === "function") {
        albumSchemaCardDecorateArrangeNode(
          chip,
          `${arrangeScope}:${value}`,
          options?.arrange?.deltas || {},
          options?.arrange?.saving === true,
        );
      }
    }
    const pill = albumSchemaOutlineAncestorPill(choice.ancestorLabels, depth, ctx.cap);
    albumSchemaOutlineDecorateChip(chip, field, choice, {
      level: depth + 1,
      setsize,
      posinset: index + 1,
      selected: selectedKey === key,
      childCount,
      groupId: childCount > 0 ? albumSchemaOutlineGroupId(field.key, value) : "",
      pill,
    });
    if (childCount > 0) {
      albumSchemaOutlinePaintGroup(doc, group, field, options, ctx, value, depth + 1);
    }
  }
  if (options?.editable === true) albumSchemaOutlineGapButtons(doc, group, options?.arrange?.hintMode, scope, children.length);
  if (options?.ghost && options.ghost.scope === scope && typeof albumSchemaCardInsertGhost === "function") {
    albumSchemaCardInsertGhost(doc, group, scope, options.ghost);
  }
  return group;
}

function albumSchemaCardPaintChoiceCloud(doc, host, field, options) {
  if (!doc || !host || !field) return null;
  const cloud = notebookCreateEl(doc, "div", "bob-album-schema-choice-cloud");
  if (!cloud) return null;
  try { cloud.setAttribute("data-field-key", field.key); } catch (_) {}
  const presented = field;
  const scope = `choices:${field.key}`;
  const nested = albumSchemaOutlineWantsTree(presented);
  if (!nested) {
    const tree = options?.model?.subtracksCapable === true && field.list !== true
      && typeof choiceTree?.fromChoices === "function"
      ? choiceTree.fromChoices(field.choices || [], { list: false })
      : null;
    if (!tree || tree.held) cloud.setAttribute("data-drag-scope", scope);
    const projected = options?.arrange?.projected || null;
    const order = typeof albumSchemaPaintedChoiceOrder === "function"
      ? albumSchemaPaintedChoiceOrder(presented, projected)
      : (presented.choices || []).map((choice) => String(choice?.value ?? ""));
    const byValue = new Map((presented.choices || []).map((choice) => [String(choice?.value ?? ""), choice]));
    const hintMode = options?.arrange?.hintMode || null;
    if (options?.editable === true && hintMode && hintMode.scope === scope && Array.isArray(hintMode.gaps)) {
      const labels = Array.isArray(hintMode.labels) ? hintMode.labels : [];
      for (let gap = 0; gap <= order.length; gap += 1) {
        const hintIndex = (hintMode.gaps || []).indexOf(gap);
        if (hintIndex >= 0 && typeof albumSchemaCardArrangeGapButton === "function") {
          albumSchemaCardArrangeGapButton(doc, cloud, labels[hintIndex] || String(gap), gap, scope);
        }
        if (gap >= order.length) break;
        const value = order[gap];
        const choice = byValue.get(value);
        if (!choice) continue;
        const choiceOptions = Object.assign({}, options, {
          choiceScope: typeof schemaArrangeChoiceScopeFor === "function"
            ? schemaArrangeChoiceScopeFor(presented, value, projected)
            : scope,
        });
        let chip = null;
        if (typeof albumSchemaCardPaintChoiceChip === "function") {
          chip = albumSchemaCardPaintChoiceChip(doc, cloud, presented, choice, choiceOptions);
        }
        chip = chip || cloud.children?.[cloud.children.length - 1] || null;
        if (chip && typeof albumSchemaCardDecorateArrangeNode === "function") {
          albumSchemaCardDecorateArrangeNode(
            chip,
            `${choiceOptions.choiceScope || scope}:${value}`,
            options?.arrange?.deltas || {},
            options?.arrange?.saving === true,
          );
        }
      }
    } else {
      for (const value of order) {
        const choice = byValue.get(value);
        if (!choice) continue;
        if (options?.editable === true && typeof albumSchemaCardPaintChoiceChip === "function") {
          const choiceOptions = Object.assign({}, options, {
            choiceScope: typeof schemaArrangeChoiceScopeFor === "function"
              ? schemaArrangeChoiceScopeFor(presented, value, projected)
              : scope,
          });
          const chip = albumSchemaCardPaintChoiceChip(doc, cloud, presented, choice, choiceOptions)
            || cloud.children?.[cloud.children.length - 1] || null;
          if (chip && typeof albumSchemaCardDecorateArrangeNode === "function") {
            albumSchemaCardDecorateArrangeNode(
              chip,
              `${choiceOptions.choiceScope || scope}:${value}`,
              options?.arrange?.deltas || {},
              options?.arrange?.saving === true,
            );
          }
        } else {
          albumSchemaOutlinePaintReadOnlyChip(doc, cloud, presented, choice);
        }
      }
    }
    if (options?.editable === true && typeof albumSchemaCardInsertGhost === "function") {
      albumSchemaCardInsertGhost(doc, cloud, scope, options.ghost);
    }
  } else {
    const cls = `${cloud.getAttribute("class") || ""} is-outline`.trim();
    cloud.setAttribute("class", cls);
    const outline = notebookCreateEl(doc, "div", "bob-album-schema-outline");
    outline.setAttribute("role", "tree");
    outline.setAttribute("tabindex", "0");
    outline.setAttribute("aria-label", `${presented.label || presented.key || "Choices"} outline`);
    outline.setAttribute("data-field-key", field.key);
    try { outline.style?.setProperty?.("--bob-outline-step", ALBUM_SCHEMA_OUTLINE_STEP); } catch (_) {}
    const cap = Number.isInteger(options?.outlineCap)
      ? options.outlineCap
      : albumSchemaOutlineCap(albumSchemaOutlineWidthOf(options, host));
    outline.setAttribute("data-outline-cap", String(cap));
    const byValue = new Map((presented.choices || []).map((choice) => [String(choice?.value ?? ""), choice]));
    const projected = options?.arrange?.projected || null;
    const order = typeof albumSchemaPaintedChoiceOrder === "function"
      ? albumSchemaPaintedChoiceOrder(presented, projected)
      : (presented.choices || []).map((choice) => String(choice?.value ?? ""));
    const children = albumSchemaOutlineChildrenMap(presented.choices, order);
    const ctx = { byValue, children, cap };
    albumSchemaOutlinePaintGroup(doc, outline, presented, options, ctx, "", 0);
    const selected = (options?.selectedKey || "").startsWith(`choice:${field.key}:`)
      ? albumSchemaOutlineTreeId(field.key, String(options.selectedKey).slice(`choice:${field.key}:`.length))
      : "";
    if (selected && albumSchemaOutlineFindById(outline, selected)) {
      outline.setAttribute("aria-activedescendant", selected);
    }
    cloud.appendChild(outline);
  }
  if (options?.editable === true && field.kind === "choices") {
    const addKey = `add-choice:${field.key}`;
    const addChoice = typeof albumSchemaCardButton === "function"
      ? albumSchemaCardButton(doc, cloud, "+ choice", {
        targetKey: addKey,
        className: "bob-album-schema-add-choice is-dashed",
        ariaLabel: `Add choice to ${presented.label}`,
        current: (options?.selectedKey || "") === addKey,
      })
      : null;
    try { addChoice?.setAttribute?.("data-field-key", field.key); } catch (_) {}
  }
  host.appendChild(cloud);
  if (nested && options?.selectedKey) albumSchemaCardSyncOutlineSelection(cloud, options.selectedKey);
  return cloud;
}

function albumSchemaCardSyncOutlineSelection(card, selectedKey) {
  if (!card) return;
  const trees = card.querySelectorAll?.(".bob-album-schema-outline") || [];
  for (const tree of trees) {
    if (tree.getAttribute?.("role") !== "tree") continue;
    const fieldKey = String(tree.getAttribute?.("data-field-key") || "");
    const items = tree.querySelectorAll?.('[role="treeitem"]') || [];
    let activeId = "";
    const selectedValue = selectedKey && selectedKey.startsWith(`choice:${fieldKey}:`)
      ? selectedKey.slice(`choice:${fieldKey}:`.length)
      : "";
    const subtree = new Set();
    if (selectedValue) {
      subtree.add(selectedValue);
      let grew = true;
      while (grew) {
        grew = false;
        for (const item of items) {
          const key = String(item.getAttribute?.("data-outline-key") || "");
          const parent = String(item.getAttribute?.("data-outline-parent") || "");
          if (!key || subtree.has(key) || !subtree.has(parent)) continue;
          subtree.add(key);
          grew = true;
        }
      }
    }
    for (const item of items) {
      const key = String(item.getAttribute?.("data-outline-key") || "");
      const selected = Boolean(selectedValue) && key === selectedValue;
      try { item.setAttribute("aria-selected", selected ? "true" : "false"); } catch (_) {}
      if (selected) activeId = item.getAttribute?.("id") || "";
      const inSubtree = subtree.has(key);
      try {
        if (inSubtree) item.classList?.add?.("is-selected-subtree");
        else item.classList?.remove?.("is-selected-subtree");
      } catch (_) {}
    }
    const groups = tree.querySelectorAll?.(".bob-album-schema-outline-group") || [];
    for (const group of groups) {
      const parentKey = String(group.getAttribute?.("data-outline-key") || "");
      const tint = Boolean(parentKey) && subtree.has(parentKey);
      try {
        if (tint) group.classList?.add?.("is-selected-subtree");
        else group.classList?.remove?.("is-selected-subtree");
      } catch (_) {}
    }
    if (activeId) {
      try { tree.setAttribute("aria-activedescendant", activeId); } catch (_) {}
    } else {
      try { tree.removeAttribute("aria-activedescendant"); } catch (_) {}
    }
  }
}

function albumSchemaCardFlipFirstNest(card, paintBody) {
  if (!card || typeof paintBody !== "function") {
    if (typeof paintBody === "function") paintBody();
    return false;
  }
  const wasFlat = new Set();
  try {
    const clouds = card.querySelectorAll?.(".bob-album-schema-choice-cloud") || [];
    for (const cloud of clouds) {
      const cls = String(cloud.getAttribute?.("class") || "");
      if (!cls.includes("is-outline")) {
        const key = String(cloud.getAttribute?.("data-field-key") || "");
        if (key) wasFlat.add(key);
      }
    }
  } catch (_) {}
  const before = wasFlat.size && typeof schemaArrangeCollectRects === "function"
    ? schemaArrangeCollectRects(card)
    : null;
  paintBody();
  if (!before || typeof schemaArrangePlayFlip !== "function") return false;
  let gained = false;
  try {
    const clouds = card.querySelectorAll?.(".bob-album-schema-choice-cloud") || [];
    for (const cloud of clouds) {
      const cls = String(cloud.getAttribute?.("class") || "");
      if (!cls.includes("is-outline")) continue;
      const key = String(cloud.getAttribute?.("data-field-key") || "");
      if (key && wasFlat.has(key)) gained = true;
    }
  } catch (_) {}
  if (!gained) return false;
  schemaArrangePlayFlip(card, before);
  return true;
}

function albumSchemaCardGhostHost(root, scope) {
  if (!root || !scope) return null;
  const escaped = String(scope).replace(/"/g, "");
  try {
    const named = root.querySelector?.(`[data-schema-outline-group="${escaped}"]`);
    if (named) return named;
  } catch (_) {}
  try {
    if (root.getAttribute?.("data-schema-outline-group") === scope) return root;
    if (root.getAttribute?.("data-drag-scope") === scope) return root;
  } catch (_) {}
  return null;
}
