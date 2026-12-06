// Stable Schema Card regions, visual language, and hint-strip catalog.
// Painters refill one region at a time so session previews never rebuild
// the shell, body, or open stage inputs.

function albumSchemaRegionEmpty(node) {
  if (!node) return;
  try {
    if (typeof node.empty === "function") {
      node.empty();
      return;
    }
  } catch (_) {}
  try {
    while (node.firstChild) node.removeChild(node.firstChild);
  } catch (_) {}
}

function albumSchemaCardRegion(card, name) {
  if (!card || !name) return null;
  const nodes = card.querySelectorAll?.("[data-schema-region]") || [];
  for (const node of nodes) {
    if (node.getAttribute?.("data-schema-region") === name) return node;
  }
  return null;
}

function albumSchemaCardTrail(model) {
  const crumbs = (model?.crumbs || []).map((crumb) => crumb.title || crumb.stem).filter(Boolean);
  if (crumbs.length <= 1) return "";
  return crumbs.slice(0, -1).join(" › ");
}

function albumSchemaCardStageKey(stage) {
  return stage ? `${stage.kind}:${stage.targetKey || ""}` : "";
}

function albumSchemaCardAppendPill(doc, host, text, className) {
  if (!host || !text) return null;
  const pill = notebookCreateEl(doc, "span", `bob-album-schema-pill ${className || ""}`.trim());
  notebookSetText(pill, text);
  host.appendChild(pill);
  return pill;
}

function albumSchemaCardPaintGrip(doc, host, scope, id, label) {
  if (!doc || !host || !scope) return null;
  const grip = notebookCreateEl(doc, "span", "bob-album-schema-grip");
  if (!grip) return null;
  notebookSetText(grip, "⠿");
  grip.setAttribute("data-drag-scope", String(scope));
  grip.setAttribute("data-drag-id", String(id ?? ""));
  grip.setAttribute("aria-hidden", "true");
  grip.setAttribute("title", `Drag ${label || "item"} to reorder`);
  try {
    if (typeof host.insertBefore === "function") host.insertBefore(grip, host.firstChild || null);
    else host.appendChild(grip);
  } catch (_) {
    try { host.appendChild(grip); } catch (_) {}
  }
  return grip;
}

function albumSchemaCardPaintGhostNode(doc, ghost) {
  if (!doc || !ghost) return null;
  if (ghost.kind === "choice") {
    const chip = notebookCreateEl(doc, "span", "bob-album-schema-choice is-ghost");
    if (!chip) return null;
    chip.setAttribute("data-schema-ghost", "true");
    chip.setAttribute("aria-label", "New choice lands here");
    const text = `${ghost.emoji ? `${ghost.emoji} ` : ""}${String(ghost.label || "").trim() || "New choice"}`;
    notebookSetText(chip, text);
    return chip;
  }
  const row = notebookCreateEl(doc, "div", "bob-album-schema-field is-ghost");
  if (!row) return null;
  row.setAttribute("data-schema-ghost", "true");
  row.setAttribute("aria-label", "New field lands here");
  notebookSetText(row, `+ ${String(ghost.label || "").trim() || "New field"}`);
  return row;
}

function albumSchemaCardInsertGhost(doc, host, scope, ghost) {
  if (!doc || !host || !ghost || ghost.scope !== scope) return null;
  const node = albumSchemaCardPaintGhostNode(doc, ghost);
  if (!node) return null;
  const prefix = `${scope}:`;
  let items = [];
  try {
    items = Array.from(host.children || []).filter((child) =>
      String(child.getAttribute?.("data-arrange-id") || "").startsWith(prefix));
  } catch (_) {
    items = [];
  }
  const before = items[Math.min(Math.max(Number(ghost.gap) || 0, 0), items.length)] || null;
  try {
    if (typeof host.insertBefore === "function") host.insertBefore(node, before);
    else host.appendChild(node);
  } catch (_) {
    try { host.appendChild(node); } catch (_) {}
  }
  return node;
}

function albumSchemaCardPaintChoiceChip(doc, host, field, choice, options) {
  const selectedKey = options?.selectedKey || "";
  const key = `choice:${field.key}:${choice.value}`;
  const parts = albumSchemaChoiceParts(choice.label || choice.display || "");
  const label = parts.label || String(choice.label || choice.value || "");
  const count = Number.isInteger(choice.count) ? choice.count : null;
  const ariaCount = count == null ? "" : `, used by ${count} records`;
  const chip = albumSchemaCardButton(doc, host, "", {
    targetKey: key,
    className: "bob-album-schema-choice bob-album-schema-choice-button",
    ariaLabel: `Choice ${label} on ${field.label || field.key}${ariaCount}`,
    current: selectedKey === key,
  });
  chip.setAttribute("data-field-key", field.key);
  chip.setAttribute("data-choice-value", choice.value);
  const arrangeScope = String(options?.choiceScope || schemaArrangeChoiceScope(field.key, choice.parent));
  chip.setAttribute("data-drag-scope", arrangeScope);
  if (options?.grip) albumSchemaCardPaintGrip(doc, chip, arrangeScope, choice.value, label);
  if (parts.emoji) {
    const glyph = notebookCreateEl(doc, "span", "bob-album-schema-choice-glyph");
    notebookSetText(glyph, parts.emoji);
    chip.appendChild(glyph);
    if (label) chip.appendChild(doc.createTextNode(" "));
  }
  const name = notebookCreateEl(doc, "span", "bob-album-schema-choice-label");
  notebookSetText(name, label);
  chip.appendChild(name);
  if (count != null) {
    chip.appendChild(doc.createTextNode(" "));
    const pill = notebookCreateEl(doc, "span", `bob-album-schema-count-pill${count === 0 ? " is-zero" : ""}`);
    notebookSetText(pill, String(count));
    chip.appendChild(pill);
  }
  return chip;
}

function albumSchemaCardPaintFieldPills(doc, host, field) {
  const pills = notebookCreateEl(doc, "span", "bob-album-schema-pills");
  if (field.required) albumSchemaCardAppendPill(doc, pills, "required", "is-required");
  if (field.kindText) albumSchemaCardAppendPill(doc, pills, field.kindText, "is-kind");
  if (field.groupsIndex) albumSchemaCardAppendPill(doc, pills, "groups index", "is-index");
  if (field.subgroupsIndex) albumSchemaCardAppendPill(doc, pills, "sub-groups index", "is-index");
  if (field.walksRecords) albumSchemaCardAppendPill(doc, pills, "walks records", "is-walk");
  // Display-only walk pill beside `groups index`; names the same walk_by key
  // as `walks records`. Neither pill queues an op.
  if (field.groupsWalk) albumSchemaCardAppendPill(doc, pills, "groups walk", "is-walk");
  if (pills.children.length) host.appendChild(pills);
  return pills;
}

function albumSchemaCardPaintFieldRow(doc, host, field, options) {
  const selectedKey = options?.selectedKey || "";
  const editable = options?.editable === true;
  const key = `field:${field.key}`;
  const fieldNumber = Number.isInteger(options?.fieldNumber) ? options.fieldNumber : null;
  const fieldCount = Number.isInteger(options?.fieldCount) ? options.fieldCount : null;
  const aria = typeof albumSchemaCardFieldAriaLabel === "function"
    ? albumSchemaCardFieldAriaLabel(field, fieldNumber, fieldCount)
    : `Field ${field.label}${field.required ? ", required" : ""}${field.kindText ? `, ${field.kindText}` : ""}`;
  let row;
  if (editable) {
    row = albumSchemaCardButton(doc, host, "", {
      targetKey: key,
      className: "bob-album-schema-field",
      ariaLabel: aria,
      current: selectedKey === key,
    });
  } else {
    row = notebookCreateEl(doc, "div", `bob-album-schema-field${selectedKey === key ? " is-selected" : ""}`);
    if (selectedKey === key) row.setAttribute("aria-current", "true");
    host.appendChild(row);
  }
  row.setAttribute("data-field-key", field.key);
  if (field.line != null) row.setAttribute("data-yaml-line", String(field.line));
  row.setAttribute("data-drag-scope", "fields");
  if (editable && fieldNumber >= 1 && fieldNumber <= 9) {
    row.setAttribute("aria-keyshortcuts", String(fieldNumber));
  }
  if (options?.grip) albumSchemaCardPaintGrip(doc, row, "fields", field.key, field.label);
  const main = notebookCreateEl(doc, "span", "bob-album-schema-field-main");
  const label = notebookCreateEl(doc, "span", "bob-album-schema-label");
  notebookSetText(label, field.label);
  main.appendChild(label);
  albumSchemaCardPaintFieldPills(doc, main, field);
  row.appendChild(main);
  if (editable && fieldNumber >= 1 && typeof albumSchemaCardPaintFieldKeycap === "function") {
    albumSchemaCardPaintFieldKeycap(doc, row, fieldNumber);
  }
  if (field.filledText) {
    const filled = notebookCreateEl(doc, "span", "bob-album-schema-filled");
    notebookSetText(filled, field.filledText);
    row.appendChild(filled);
  }
  return row;
}

function albumSchemaCardPaintHeader(card, model, options, doc) {
  const host = albumSchemaCardRegion(card, "header");
  if (!host || !doc) return;
  albumSchemaRegionEmpty(host);
  const badge = albumSchemaCardIdentityBadge(model, doc);
  if (badge) host.appendChild(badge);
  const title = notebookCreateEl(doc, "h2", "bob-album-schema-dialog-title bob-key-card-title");
  notebookSetText(title, badge ? albumSchemaCardHeadingText(model) : albumSchemaCardTitle(model));
  host.appendChild(title);
  const trail = albumSchemaCardTrail(model);
  if (trail) {
    const crumb = notebookCreateEl(doc, "p", "bob-album-schema-dialog-crumb");
    crumb.setAttribute("title", trail);
    notebookSetText(crumb, trail);
    host.appendChild(crumb);
  }
  const statsText = albumHeaderStatsText(model);
  if (options?.editable === true) {
    albumSchemaCardButton(doc, host, statsText, {
      targetKey: "stats",
      className: "bob-album-schema-stats-target bob-album-schema-dialog-subtitle",
      ariaLabel: "Album details",
      current: (options.selectedKey || "stats") === "stats",
    });
  } else if (statsText) {
    const stats = notebookCreateEl(doc, "p", "bob-album-schema-dialog-subtitle bob-album-schema-dialog-stats");
    notebookSetText(stats, statsText);
    host.appendChild(stats);
  }
}

function albumSchemaCardPaintLint(card, model, options, doc) {
  const host = albumSchemaCardRegion(card, "lint");
  if (!host || !doc) return;
  albumSchemaRegionEmpty(host);
  const issues = Array.isArray(model?.issues) ? model.issues : [];
  if (!issues.length) {
    host.setAttribute("hidden", "");
    return;
  }
  host.removeAttribute("hidden");
  host.setAttribute("class", "bob-album-schema-dialog-lint");
  host.setAttribute("role", "status");
  const list = notebookCreateEl(doc, "ul", "bob-album-schema-issues");
  list.setAttribute("aria-label", "Album schema issues");
  for (const issue of issues) {
    const item = albumSchemaPaintIssue(doc, issue, options);
    if (item) list.appendChild(item);
  }
  host.appendChild(list);
}

function albumSchemaCardArrangeGapButton(doc, host, label, gapIndex, scope) {
  if (!doc || !host) return null;
  const button = notebookCreateEl(doc, "button", "bob-album-schema-gap-hint");
  button.setAttribute("type", "button");
  button.setAttribute("data-gap-index", String(gapIndex));
  button.setAttribute("data-gap-scope", String(scope || ""));
  button.setAttribute("aria-label", `Place here (gap ${label})`);
  notebookSetText(button, label);
  host.appendChild(button);
  return button;
}

function albumSchemaCardDecorateArrangeNode(node, arrangeId, deltas, saving) {
  if (!node || !arrangeId) return;
  try { node.setAttribute("data-arrange-id", String(arrangeId)); } catch (_) {}
  try {
    const cls = String(node.getAttribute?.("class") || "");
    if (deltas && Object.prototype.hasOwnProperty.call(deltas, arrangeId)) {
      if (!cls.includes("is-arrange-moved")) node.setAttribute("class", `${cls} is-arrange-moved`.trim());
    }
    if (saving && deltas && Object.prototype.hasOwnProperty.call(deltas, arrangeId)) {
      const next = String(node.getAttribute?.("class") || "");
      if (!next.includes("is-arrange-saving")) node.setAttribute("class", `${next} is-arrange-saving`.trim());
    }
  } catch (_) {}
  try {
    if (deltas && Object.prototype.hasOwnProperty.call(deltas, arrangeId)) {
      const badge = node.ownerDocument?.createElement
        ? node.ownerDocument.createElement("span")
        : null;
      const text = typeof schemaArrangeDeltaBadge === "function"
        ? schemaArrangeDeltaBadge(deltas[arrangeId])
        : "";
      if (badge && text) {
        badge.setAttribute("class", "bob-album-schema-delta-badge");
        if (typeof notebookSetText === "function") notebookSetText(badge, text);
        else badge.textContent = text;
        node.appendChild(badge);
      } else if (text && typeof notebookCreateEl === "function" && node.ownerDocument) {
        const fallback = notebookCreateEl(node.ownerDocument, "span", "bob-album-schema-delta-badge");
        notebookSetText(fallback, text);
        node.appendChild(fallback);
      }
    }
  } catch (_) {}
}

function albumSchemaCardPaintBody(card, model, options, doc) {
  const host = albumSchemaCardRegion(card, "body");
  if (!host || !doc) return;
  albumSchemaRegionEmpty(host);
  const editable = options?.editable === true;
  const selectedKey = options?.selectedKey || "stats";
  const arrange = options?.arrange || null;
  const projected = arrange?.dirty && arrange?.projected ? arrange.projected : null;
  const deltas = arrange?.deltas || {};
  const saving = arrange?.saving === true;
  const hintMode = arrange?.hintMode || null;
  const ghost = options?.ghost || null;
  const itemOptions = editable && !options?.stage ? Object.assign({}, options, { grip: true }) : options;
  if (model.emptySchema && !model.schemaInvalid) {
    const empty = notebookCreateEl(doc, "p", "bob-album-schema-empty");
    notebookSetText(empty, albumHeaderSummaryText(model));
    host.appendChild(empty);
  }
  if (editable) {
    const fieldsByKey = new Map((model.fields || []).map((field) => [String(field?.key || ""), field]));
    const fieldOrder = albumSchemaPaintedFieldOrder(model, projected);
    if (hintMode && hintMode.scope === "fields" && Array.isArray(hintMode.gaps)) {
      const labels = Array.isArray(hintMode.labels) ? hintMode.labels : [];
      for (let gap = 0; gap <= fieldOrder.length; gap += 1) {
        const hintIndex = (hintMode.gaps || []).indexOf(gap);
        if (hintIndex >= 0) {
          albumSchemaCardArrangeGapButton(doc, host, labels[hintIndex] || String(gap), gap, "fields");
        }
        if (gap >= fieldOrder.length) break;
        const key = fieldOrder[gap];
        const field = fieldsByKey.get(key);
        if (!field) continue;
        const presented = albumHeaderPresentField(field, model);
        albumSchemaCardPaintFieldRow(doc, host, presented, albumSchemaCardFieldRowOptions(itemOptions, gap, fieldOrder.length));
        const row = host.children?.[host.children.length - 1] || null;
        if (row) albumSchemaCardDecorateArrangeNode(row, `fields:${key}`, deltas, saving);
        const scope = `choices:${key}`;
        const wantsChoices = presented.choices?.length || field.kind === "choices";
        if (!wantsChoices) continue;
        const cloud = notebookCreateEl(doc, "div", "bob-album-schema-choice-cloud");
        const tree = model.subtracksCapable === true && field.list !== true
          ? choiceTree.fromChoices(field.choices || [], { list: false }) : null;
        if (!tree || tree.held) cloud.setAttribute("data-drag-scope", scope);
        const hintChoicesByValue = new Map((presented.choices || []).map((choice) => [String(choice?.value ?? ""), choice]));
        for (const value of albumSchemaPaintedChoiceOrder(presented, projected)) {
          const choice = hintChoicesByValue.get(value);
          if (!choice) continue;
          const choiceOptions = Object.assign({}, itemOptions, {
            choiceScope: schemaArrangeChoiceScopeFor(presented, value, projected),
          });
          albumSchemaCardPaintChoiceChip(doc, cloud, presented, choice, choiceOptions);
          const chip = cloud.children?.[cloud.children.length - 1] || null;
          if (chip) {
            const arrangeScope = choiceOptions.choiceScope || scope;
            albumSchemaCardDecorateArrangeNode(chip, `${arrangeScope}:${value}`, deltas, saving);
          }
        }
        albumSchemaCardInsertGhost(doc, cloud, scope, ghost);
        if (field.kind === "choices") {
          const addKey = `add-choice:${field.key}`;
          const addChoice = albumSchemaCardButton(doc, cloud, "+ choice", {
            targetKey: addKey,
            className: "bob-album-schema-add-choice is-dashed",
            ariaLabel: `Add choice to ${presented.label}`,
            current: selectedKey === addKey,
          });
          try { addChoice?.setAttribute?.("data-field-key", field.key); } catch (_) {}
        }
        host.appendChild(cloud);
      }
      albumSchemaCardInsertGhost(doc, host, "fields", ghost);
    } else {
      for (let index = 0; index < fieldOrder.length; index += 1) {
        const key = fieldOrder[index];
        const field = fieldsByKey.get(key);
        if (!field) continue;
        const presented = albumHeaderPresentField(field, model);
        albumSchemaCardPaintFieldRow(doc, host, presented, albumSchemaCardFieldRowOptions(itemOptions, index, fieldOrder.length));
        const row = host.children?.[host.children.length - 1] || null;
        if (row) albumSchemaCardDecorateArrangeNode(row, `fields:${key}`, deltas, saving);
        const scope = `choices:${key}`;
        const wantsChoices = presented.choices?.length || field.kind === "choices";
        if (!wantsChoices) continue;
        const cloud = notebookCreateEl(doc, "div", "bob-album-schema-choice-cloud");
        const tree = model.subtracksCapable === true && field.list !== true
          ? choiceTree.fromChoices(field.choices || [], { list: false }) : null;
        if (!tree || tree.held) cloud.setAttribute("data-drag-scope", scope);
        const choicesByValue = new Map((presented.choices || []).map((choice) => [String(choice?.value ?? ""), choice]));
        const choiceOrder = albumSchemaPaintedChoiceOrder(presented, projected);
        if (hintMode && hintMode.scope === scope && Array.isArray(hintMode.gaps)) {
          const labels = Array.isArray(hintMode.labels) ? hintMode.labels : [];
          for (let gap = 0; gap <= choiceOrder.length; gap += 1) {
            const hintIndex = (hintMode.gaps || []).indexOf(gap);
            if (hintIndex >= 0) {
              albumSchemaCardArrangeGapButton(doc, cloud, labels[hintIndex] || String(gap), gap, scope);
            }
            if (gap >= choiceOrder.length) break;
            const value = choiceOrder[gap];
            const choice = choicesByValue.get(value);
            if (!choice) continue;
            const beforeCount = cloud.children?.length || 0;
            const choiceOptions = Object.assign({}, itemOptions, {
              choiceScope: schemaArrangeChoiceScopeFor(presented, value, projected),
            });
            albumSchemaCardPaintChoiceChip(doc, cloud, presented, choice, choiceOptions);
            const chip = cloud.children?.[cloud.children.length - 1] || null;
            if (chip) albumSchemaCardDecorateArrangeNode(chip,
              `${choiceOptions.choiceScope || scope}:${value}`, deltas, saving);
            void beforeCount;
          }
        } else {
          for (const value of choiceOrder) {
            const choice = choicesByValue.get(value);
            if (!choice) continue;
            const choiceOptions = Object.assign({}, itemOptions, {
              choiceScope: schemaArrangeChoiceScopeFor(presented, value, projected),
            });
            albumSchemaCardPaintChoiceChip(doc, cloud, presented, choice, choiceOptions);
            const chip = cloud.children?.[cloud.children.length - 1] || null;
            if (chip) albumSchemaCardDecorateArrangeNode(chip,
              `${choiceOptions.choiceScope || scope}:${value}`, deltas, saving);
          }
        }
        albumSchemaCardInsertGhost(doc, cloud, scope, ghost);
        if (field.kind === "choices") {
          const addKey = `add-choice:${field.key}`;
          const addChoice = albumSchemaCardButton(doc, cloud, "+ choice", {
            targetKey: addKey,
            className: "bob-album-schema-add-choice is-dashed",
            ariaLabel: `Add choice to ${presented.label}`,
            current: selectedKey === addKey,
          });
          try { addChoice?.setAttribute?.("data-field-key", field.key); } catch (_) {}
        }
        host.appendChild(cloud);
      }
      albumSchemaCardInsertGhost(doc, host, "fields", ghost);
    }
    for (const pattern of model.legacy || []) {
      const chip = notebookCreateEl(doc, "span", "bob-album-schema-legacy");
      notebookSetText(chip, pattern);
      host.appendChild(chip);
    }
    for (const issue of model.issues || []) {
      albumSchemaCardButton(doc, host, albumHeaderIssueText(issue), {
        targetKey: albumHeaderIssueKey(issue),
        className: `bob-album-schema-issue is-${issue.severity}`,
        ariaLabel: `Schema issue: ${albumHeaderIssueText(issue)}`,
        current: selectedKey === albumHeaderIssueKey(issue),
      });
    }
    albumSchemaCardButton(doc, host, "+ field", {
      targetKey: "add-field",
      className: "bob-album-schema-add-field is-dashed",
      ariaLabel: "Add field",
      current: selectedKey === "add-field",
    });
    albumSchemaCardPaintSelection(card, selectedKey);
    return;
  }
  if (!model.emptySchema || model.schemaInvalid) {
    const presented = (model.fields || []).map((field) => albumHeaderPresentField(field, model));
    presented.forEach((field, index) => {
      const selected = index === (options?.selectedIndex || 0);
      albumSchemaCardPaintFieldRow(doc, host, field, {
        selectedKey: selected ? `field:${field.key}` : "",
      });
      if (field.choices?.length) {
        const cloud = notebookCreateEl(doc, "div", "bob-album-schema-choice-cloud");
        for (const choice of field.choices) {
          const chip = notebookCreateEl(doc, "span", "bob-album-schema-choice");
          const parts = albumSchemaChoiceParts(choice.label || choice.display || "");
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
          cloud.appendChild(chip);
        }
        host.appendChild(cloud);
      }
    });
    for (const pattern of model.legacy || []) {
      const chip = notebookCreateEl(doc, "span", "bob-album-schema-legacy");
      notebookSetText(chip, pattern);
      host.appendChild(chip);
    }
  }
}

function albumSchemaCardPaintSelection(card, selectedKey) {
  if (!card) return;
  const targets = card.querySelectorAll?.("[data-target-key]") || [];
  let ownerFieldKey = "";
  for (const target of targets) {
    const current = target.getAttribute?.("data-target-key") === selectedKey;
    if (current) {
      target.classList?.add?.("is-selected");
      target.setAttribute("aria-current", "true");
      const key = String(target.getAttribute?.("data-target-key") || "");
      if (/^(choice:|add-choice:)/.test(key)) {
        ownerFieldKey = String(target.getAttribute?.("data-field-key") || "");
      }
    } else {
      target.classList?.remove?.("is-selected");
      target.removeAttribute("aria-current");
    }
  }
  const rows = card.querySelectorAll?.(".bob-album-schema-field") || [];
  for (const row of rows) {
    const fieldKey = String(row.getAttribute?.("data-field-key") || "");
    if (ownerFieldKey && fieldKey === ownerFieldKey) row.classList?.add?.("is-current-group");
    else row.classList?.remove?.("is-current-group");
  }
}

function albumSchemaCardPaintStage(card, model, options, doc) {
  const host = albumSchemaCardRegion(card, "stage");
  if (!host || !doc) return;
  const key = albumSchemaCardStageKey(options?.stage);
  const current = host.getAttribute("data-stage-key") || "";
  if (!options?.stageForce && key === current && (key === "" || host.firstChild)) {
    albumSchemaCardPaintStageStatus(card, options);
    return;
  }
  albumSchemaRegionEmpty(host);
  if (key) host.setAttribute("data-stage-key", key);
  else host.removeAttribute("data-stage-key");
  if (!options?.stage) return;
  const panel = albumSchemaStageBuildEl(options.stage, model, options, doc);
  if (panel) host.appendChild(panel);
  albumSchemaCardPaintStageStatus(card, options);
}

function albumSchemaCardPaintStageStatus(card, options) {
  const host = albumSchemaCardRegion(card, "stage");
  if (!host) return;
  const state = options?.state || {};
  const locked = options?.stageLocked === true;
  const latched = options?.enterLatched === true;
  const save = host.querySelector?.('[data-schema-action="apply"]')
    || host.querySelector?.('[data-schema-action="submit-stage"]');
  if (save) {
    save.disabled = locked || (!(state.canApply === true) && !latched);
    const label = latched ? "Saving as soon as bob confirms…" : "Save ⏎";
    notebookSetText(save, label);
    save.setAttribute("aria-label", label);
  }
  const cancel = host.querySelector?.('[data-schema-action="cancel-stage"]');
  if (cancel) cancel.disabled = locked;
  const inputs = host.querySelectorAll?.("[data-schema-input]") || [];
  for (const input of inputs) input.disabled = locked;
  const actions = host.querySelectorAll?.("[data-schema-action]") || [];
  for (const action of actions) {
    const name = action.getAttribute?.("data-schema-action") || "";
    if (name === "apply" || name === "submit-stage" || name === "cancel-stage") continue;
    if (name.startsWith("remove-initial-choice") || name === "add-initial-choice" || name.startsWith("unset-")) {
      action.disabled = locked;
    }
  }
}
