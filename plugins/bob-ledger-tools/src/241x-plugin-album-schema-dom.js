// Schema summary line (starts expanded; the toggle collapses it to one line),
// collapsible chip view, and lint marks. All report strings are text nodes.
// Collapse is a session view-state flag; this fragment never writes the vault.
function albumSchemaBindYaml(node, line, options) {
  if (!node || typeof node.addEventListener !== "function") return;
  node.addEventListener("keydown", (event) => {
    if (!event || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "y" && event.key !== "Y") return;
    event.preventDefault?.();
    options?.handlers?.jumpYaml?.(line);
  });
}

// A choice chip for a tracked field links to its track. The editable
// Schema Card modal paints through its own regions (241yc), so this
// cabinet fold is the only surface that links.
function albumSchemaTrackPath(fieldKey, valueKey, options) {
  try {
    const report = options && options.state && options.state.report ? options.state.report : null;
    if (!report || !fieldKey || valueKey == null || valueKey === "") return "";
    const sourcePath = options && typeof options.sourcePath === "string" ? options.sourcePath : "";
    const entry = typeof albumHeaderEntry === "function" ? albumHeaderEntry(report, sourcePath) : null;
    if (!entry) return "";
    const item = albumTrackItemForKey(entry, String(fieldKey), String(valueKey));
    return item && typeof item.path === "string" ? item.path : "";
  } catch (_) {
    return "";
  }
}

function albumSchemaPaintChoiceDepth(chip, choice) {
  if (!chip || !Number.isInteger(choice?.depth)) return chip;
  try { chip.setAttribute("data-depth", String(choice.depth)); } catch (_) {}
  try { chip.setAttribute("style", `--bob-choice-depth: ${choice.depth}`); } catch (_) {}
  return chip;
}

function albumSchemaChoiceHoverTitle(choice) {
  try {
    const label = String(choice?.display || choice?.label || "").trim();
    if (!label) return "";
    const raw = choice?.description;
    const description = typeof albumDescriptionText === "function"
      ? albumDescriptionText(raw)
      : (typeof raw === "string" && raw.trim() ? raw.trim() : null);
    if (description) return `Open ${label} track — ${description}`;
    return `Open ${label} track`;
  } catch (_) {
    return "";
  }
}

function albumSchemaPaintChoice(doc, fieldKey, choice, options) {
  const trackPath = albumSchemaTrackPath(fieldKey, choice && choice.value, options);
  const openPath = options && options.handlers && typeof options.handlers.openPath === "function"
    ? options.handlers.openPath
    : null;
  if (trackPath && openPath) {
    const chip = notebookCreateEl(doc, "a", "bob-album-schema-choice is-track internal-link");
    if (!chip) return null;
    chip.setAttribute("href", trackPath);
    chip.setAttribute("data-href", trackPath);
    chip.setAttribute("title", albumSchemaChoiceHoverTitle(choice));
    notebookSetText(chip, choice.display || choice.label || "");
    albumSchemaPaintChoiceDepth(chip, choice);
    chip.addEventListener("click", (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      try { openPath(trackPath, event); } catch (_) {}
    });
    const hoverLink = options && options.handlers && typeof options.handlers.hoverLink === "function"
      ? options.handlers.hoverLink
      : null;
    if (hoverLink) {
      chip.addEventListener("mouseover", (event) => {
        try { hoverLink(event, chip, trackPath); } catch (_) {}
      });
    }
    return chip;
  }
  const chip = notebookCreateEl(doc, "span", "bob-album-schema-choice");
  notebookSetText(chip, choice.display || choice.label || "");
  return albumSchemaPaintChoiceDepth(chip, choice);
}

function albumSchemaPaintField(doc, field, options) {
  const row = notebookCreateEl(doc, "div", "bob-album-schema-field");
  if (!row) return null;
  row.setAttribute("tabindex", "0");
  row.setAttribute("data-album-header-focus", `field:${field.key}`);
  row.setAttribute("data-field-key", field.key);
  if (Number.isInteger(field.line)) row.setAttribute("data-yaml-line", String(field.line));
  const label = notebookCreateEl(doc, "span", "bob-album-schema-label");
  notebookSetText(label, field.label);
  row.appendChild(label);
  if (field.required) {
    const required = notebookCreateEl(doc, "span", "bob-album-schema-required");
    notebookSetText(required, "*");
    required.setAttribute("aria-label", "required");
    row.appendChild(required);
  }
  const fieldDescription = (() => {
    try {
      if (typeof albumDescriptionText === "function") return albumDescriptionText(field?.description);
    } catch (_) {}
    return typeof field?.description === "string" && field.description.trim() ? field.description.trim() : null;
  })();
  if (fieldDescription) {
    const second = notebookCreateEl(doc, "span", "bob-album-schema-description");
    notebookSetText(second, fieldDescription);
    try { second.setAttribute("title", fieldDescription); } catch (_) {}
    row.appendChild(second);
  }
  const detail = notebookCreateEl(doc, "span", "bob-album-schema-detail");
  if (field.kindText) {
    const kind = notebookCreateEl(doc, "span", "bob-album-schema-kind");
    notebookSetText(kind, field.kindText);
    detail.appendChild(kind);
  }
  for (const choice of field.choices || []) {
    if (!choice.display && !choice.label) continue;
    detail.appendChild(albumSchemaPaintChoice(doc, field.key, choice, options));
  }
  if (field.filledText) {
    const filled = notebookCreateEl(doc, "span", "bob-album-schema-filled");
    notebookSetText(filled, field.filledText);
    detail.appendChild(filled);
  }
  if (field.groupsIndex) {
    const note = notebookCreateEl(doc, "span", "bob-album-schema-group");
    notebookSetText(note, "groups the index");
    detail.appendChild(note);
  }
  if (field.subgroupsIndex) {
    const note = notebookCreateEl(doc, "span", "bob-album-schema-group");
    notebookSetText(note, "sub-groups the index");
    detail.appendChild(note);
  }
  if (field.walksRecords) {
    const note = notebookCreateEl(doc, "span", "bob-album-schema-group");
    notebookSetText(note, "walks records");
    detail.appendChild(note);
  }
  // Display-only walk mark in the cabinet's grouping vocabulary; names the
  // same effective walk_by key as `walks records`.
  if (field.groupsWalk) {
    const note = notebookCreateEl(doc, "span", "bob-album-schema-group is-walk");
    notebookSetText(note, "groups the walk");
    detail.appendChild(note);
  }
  row.appendChild(detail);
  albumSchemaBindYaml(row, field.line, options);
  return row;
}

function albumSchemaPaintIssue(doc, issue, options) {
  const item = notebookCreateEl(doc, "li", `bob-album-schema-issue is-${issue.severity}`);
  if (!item) return null;
  item.setAttribute("tabindex", "0");
  item.setAttribute("data-album-header-focus", albumHeaderIssueKey(issue));
  if (Number.isInteger(issue.line)) item.setAttribute("data-yaml-line", String(issue.line));
  notebookSetText(item, albumHeaderIssueText(issue));
  if (issue.suggestions && issue.suggestions.length) {
    const tips = notebookCreateEl(doc, "span", "bob-album-schema-suggestions");
    notebookSetText(tips, issue.suggestions.join(" "));
    item.appendChild(tips);
  }
  albumSchemaBindYaml(item, issue.line, options);
  return item;
}

function albumSchemaPaintChips(doc, model, options, bodyId) {
  const card = notebookCreateEl(doc, "div", "bob-album-schema-card");
  if (!card) return null;
  card.setAttribute("id", bodyId || propertyCardFoldNextId());
  card.setAttribute("aria-label", "Record schema");
  if (options?.expanded !== true) {
    card.setAttribute("hidden", "");
    return card;
  }
  const prose = schemaProsePaintFoldRow(doc, model, options);
  if (prose) card.appendChild(prose);
  if (model.emptySchema && !model.schemaInvalid) {
    const empty = notebookCreateEl(doc, "p", "bob-album-schema-empty");
    notebookSetText(empty, albumHeaderSummaryText(model));
    card.appendChild(empty);
  } else {
    for (const field of (model.fields || []).map((item) => albumHeaderPresentField(item, model))) {
      const row = albumSchemaPaintField(doc, field, options);
      if (row) card.appendChild(row);
    }
    for (const pattern of model.legacy || []) {
      const chip = notebookCreateEl(doc, "span", "bob-album-schema-legacy");
      notebookSetText(chip, pattern);
      card.appendChild(chip);
    }
  }
  if ((model.issues || []).length) {
    const issues = notebookCreateEl(doc, "ul", "bob-album-schema-issues");
    issues.setAttribute("aria-label", "Album schema issues");
    for (const issue of model.issues) {
      const item = albumSchemaPaintIssue(doc, issue, options);
      if (item) issues.appendChild(item);
    }
    card.appendChild(issues);
  }
  return card;
}

// Display-only `· walks by Section` on the folded line: the album's record
// walk follows that field's groups, then titles.
function albumSchemaPaintWalksBy(doc, model) {
  const label = String(model?.walkByLabel || model?.walkBy || "").trim();
  if (!label || !doc || typeof doc.createTextNode !== "function") return null;
  const pill = notebookCreateEl(doc, "span", "bob-album-schema-walks-by");
  if (!pill) return null;
  pill.setAttribute("title", `Record walk: grouped by ${label}, then title`);
  notebookSetText(pill, `walks by ${label}`);
  return pill;
}

function albumSchemaPaintSummary(doc, model, options) {
  const expanded = options?.expanded === true;
  const healthy = !model.schemaInvalid && !model.emptySchema;
  const foldText = albumHeaderFoldText(model);
  const summaryText = healthy
    ? foldText.replace(/^Schema\s*·\s*/, "")
    : albumHeaderSummaryText(model);
  const extras = healthy && model.walkBy ? albumSchemaPaintWalksBy(doc, model) : null;
  const className = `bob-album-schema-summary${model.schemaInvalid ? " is-error" : ""}`;
  const fold = propertyCardBuildFoldRow(doc, {
    kind: "album",
    path: options?.sourcePath,
    noun: "Schema",
    summary: summaryText,
    open: expanded,
    bodyId: propertyCardFoldNextId(),
    className,
    attention: albumHeaderFoldAttention(model),
    extras,
    keyLive: options?.keyLive === true,
    tooltip: "Pick card cabinet (-)",
    onToggle: (next) => options?.handlers?.toggleSchema?.(next),
  });
  const summary = fold?.element;
  if (!summary) return null;
  // The focus key rides on the disclosure button so a repaint restores focus.
  (fold.control || summary).setAttribute("data-album-header-focus", "summary");
  summary.setAttribute("data-schema-fold", expanded ? "open" : "folded");
  return { element: summary, bodyId: fold.bodyId };
}

function albumSchemaHeaderAppend(header, model, options, doc) {
  if (!header || !model || !doc) return;
  const fold = albumSchemaPaintSummary(doc, model, options);
  const chips = albumSchemaPaintChips(doc, model, options, fold?.bodyId);
  if (fold?.element) header.appendChild(fold.element);
  if (chips) header.appendChild(chips);
  if (options?.desktop === false) {
    const hint = notebookCreateEl(doc, "p", "bob-album-schema-mobile-hint");
    notebookSetText(hint, "Edit this schema in YAML (Source mode).");
    header.appendChild(hint);
  }
}
