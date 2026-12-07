// Schema Card Parent picker: shared keyboard-first combobox plus the Move stage.
// Browse `p` opens Move with the picker open. A pick closes the picker, keeps
// the stage, and dry-runs at once; a second Enter saves (existing latch).
// Stage kinds are wired through an explicit handler registry
// (draft, build, keydown, enter, op); no prototype-wrapping chain.
function albumSchemaParentEligible(field) {
  return Boolean(field) && field.kind === "choices" && field.list !== true;
}

function albumSchemaChoiceDepthOf(field, choice) {
  if (!field || field.hasNesting !== true) return null;
  if (Number.isInteger(choice?.depth)) return choice.depth;
  return 0;
}

function albumSchemaApplyChoiceDepth(chip, field, choice) {
  if (!chip) return chip;
  const depth = albumSchemaChoiceDepthOf(field, choice);
  if (!Number.isInteger(depth)) return chip;
  try { chip.setAttribute("data-depth", String(depth)); } catch (_) {}
  try { chip.setAttribute("style", `--bob-choice-depth: ${depth}`); } catch (_) {}
  return chip;
}

// --- DOM-free picker model ---------------------------------------------

function albumSchemaParentCandidates(field, value) {
  const choices = Array.isArray(field?.choices) ? field.choices : [];
  const key = value == null ? "" : String(value);
  try {
    if (typeof choiceTree?.fromChoices === "function"
      && typeof choiceTree?.parentCandidates === "function") {
      const tree = choiceTree.fromChoices(choices, { list: field?.list === true });
      if (tree && !tree.held) {
        const rows = choiceTree.parentCandidates(tree, key) || [];
        const out = rows.map((row) => ({
          value: String(row.value ?? ""),
          label: String(row.label ?? row.value ?? ""),
          emoji: typeof row.emoji === "string" ? row.emoji : "",
          depth: Number.isInteger(row.depth) ? row.depth : 0,
          ancestorLabels: Array.isArray(row.crumbs) ? row.crumbs.slice()
            : (Array.isArray(row.ancestorLabels) ? row.ancestorLabels.slice() : []),
          code: String(row.code ?? ""),
          none: row.none === true,
        }));
        out.excludedSubtree = Number(rows.excludedSubtree) || 0;
        out.hiddenForDepth = Number(rows.hiddenForDepth) || 0;
        return out;
      }
    }
  } catch (_) {}
  try {
    if (typeof albumChoiceParentCandidates === "function") {
      const rows = albumChoiceParentCandidates(choices, key, { list: field?.list === true }) || [];
      const out = rows.map((row) => ({
        value: String(row.value ?? ""),
        label: String(row.label ?? row.value ?? ""),
        emoji: "",
        depth: Number.isInteger(row.depth) ? row.depth : 0,
        ancestorLabels: Array.isArray(row.ancestorLabels) ? row.ancestorLabels.slice() : [],
        code: String(row.code ?? ""),
        none: row.none === true,
      }));
      out.excludedSubtree = 0;
      out.hiddenForDepth = 0;
      return out;
    }
  } catch (_) {}
  const none = [{ value: "", label: "No parent · top level", emoji: "", depth: 0, ancestorLabels: [], code: "1", none: true }];
  none.excludedSubtree = 0;
  none.hiddenForDepth = 0;
  return none;
}

function albumSchemaParentFilterRank(row, needle) {
  const text = String(needle || "").trim().toLowerCase();
  if (!text) return 0;
  const label = String(row?.label || "").toLowerCase();
  const value = String(row?.value || "").toLowerCase();
  if (label.startsWith(text)) return 0;
  if (label.includes(text)) return 1;
  if (value.includes(text)) return 2;
  const crumbs = Array.isArray(row?.ancestorLabels) ? row.ancestorLabels : [];
  for (const crumb of crumbs) {
    if (String(crumb || "").toLowerCase().includes(text)) return 2;
  }
  return -1;
}

function albumSchemaParentFilterCandidates(candidates, filter, prefix = "") {
  const rows = Array.isArray(candidates) ? candidates : [];
  const codePrefix = String(prefix || "");
  const text = String(filter || "").trim().toLowerCase();
  // Digit codes only apply while the filter is empty; once text is present
  // digits type into the filter instead of navigating.
  const applyPrefix = !text && Boolean(codePrefix);
  const ranked = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (applyPrefix && !String(row.code || "").startsWith(codePrefix)) continue;
    if (!text) {
      ranked.push({ row, rank: 0, index });
      continue;
    }
    const rank = albumSchemaParentFilterRank(row, text);
    if (rank < 0) continue;
    ranked.push({ row, rank, index });
  }
  ranked.sort((left, right) => (left.rank - right.rank) || (left.index - right.index));
  return ranked.map((entry) => entry.row);
}

function albumSchemaParentInitialHighlight(candidates, currentParent) {
  const rows = Array.isArray(candidates) ? candidates : [];
  const current = currentParent == null ? "" : String(currentParent);
  if (rows.some((row) => String(row.value) === current)) return current;
  return rows.length ? String(rows[0].value) : "";
}

function albumSchemaParentMoveHighlight(candidates, visible, highlight, delta) {
  const rows = Array.isArray(visible) && visible.length ? visible : (Array.isArray(candidates) ? candidates : []);
  if (!rows.length) return { highlight: "", bumped: true };
  const current = String(highlight ?? "");
  let index = rows.findIndex((row) => String(row.value) === current);
  if (index < 0) index = delta >= 0 ? -1 : 0;
  const next = index + delta;
  if (next < 0) return { highlight: String(rows[0].value), bumped: true };
  if (next >= rows.length) return { highlight: String(rows[rows.length - 1].value), bumped: true };
  return { highlight: String(rows[next].value), bumped: false };
}

function albumSchemaParentDigitStep({ candidates, visible, prefix, digit, filtering = false } = {}) {
  if (filtering) return { kind: "type" };
  const rows = Array.isArray(candidates) ? candidates : [];
  const list = Array.isArray(visible) ? visible : rows;
  if (typeof recordCardDigitStep === "function") {
    return recordCardDigitStep({ choices: rows, visible: list, prefix, digit });
  }
  const key = String(digit ?? "");
  if (!/^\d$/.test(key)) return { kind: "none" };
  const typed = `${String(prefix || "")}${key}`;
  const width = Math.max(1, String(rows.length || 1).length);
  if (typed.length === width) {
    const choice = list.find((row) => String(row.code) === typed) || null;
    return choice ? { kind: "pick", choice } : { kind: "none", typed };
  }
  if (typed.length < width && list.some((row) => String(row.code || "").startsWith(typed))) {
    return { kind: "prefix", prefix: typed };
  }
  return { kind: "none", typed };
}

// Shared Move consequence copy. Leads with the move crumb, names subtracks,
// then page counts, then the link warning. An empty before renders Creates.
function albumSchemaParentFormatPreview(report, model, field, choiceKey) {
  const tracks = Array.isArray(report?.tracks) ? report.tracks : [];
  const fieldKey = String(field?.key || "");
  const entry = tracks.find((item) => String(item?.field || "") === fieldKey) || tracks[0] || null;
  if (!entry) return "";
  const key = String(choiceKey ?? "");
  const choices = Array.isArray(field?.choices) ? field.choices : [];
  const choice = choices.find((row) => String(row?.value ?? "") === key) || null;
  const label = String(choice?.label || choice?.value || key || "");
  const change = (Array.isArray(entry.choices) ? entry.choices : [])
    .find((row) => String(row?.key || "") === key)
    || (Array.isArray(entry.choices) ? entry.choices[0] : null)
    || null;
  const fieldLabel = (() => {
    const fields = Array.isArray(model?.fields) ? model.fields : [];
    const found = fields.find((row) => String(row?.key || "") === fieldKey);
    return String(found?.label || found?.key || field?.label || fieldKey || "");
  })();
  const crumb = (labels) => {
    const tail = Array.isArray(labels) ? labels.filter(Boolean) : [];
    if (!tail.length) return fieldLabel ? `${fieldLabel} ›` : "›";
    return [fieldLabel].concat(tail).filter(Boolean).join(" › ");
  };
  let head = "";
  if (change) {
    const before = Array.isArray(change.before) ? change.before : [];
    const after = Array.isArray(change.after) ? change.after : [];
    // An empty old parent is also a valid move from the root. Only a choice
    // absent from the current schema is a newly-created track/page.
    if (!before.length && after.length && !choice) head = `Creates ${crumb(after)}`;
    else head = `${label}: ${crumb(before)} → ${crumb(after)}`;
  } else if (label) {
    head = label;
  }
  let subtracks = "";
  try {
    if (typeof choiceTree?.fromChoices === "function" && key) {
      const tree = choiceTree.fromChoices(choices, { list: field?.list === true });
      if (tree && !tree.held) {
        const kids = typeof choiceTree.subtreeKeys === "function"
          ? choiceTree.subtreeKeys(tree, key)
          : [];
        const count = Math.max(0, (Array.isArray(kids) ? kids.length : 1) - 1);
        if (count > 0) subtracks = `includes ${count} subtrack${count === 1 ? "" : "s"}`;
      }
    } else if (typeof albumChoiceOutline === "function" && key) {
      const outline = albumChoiceOutline(choices, { list: field?.list === true });
      const kids = outline?.ok ? outline.subtree(key) : [];
      const count = Math.max(0, (Array.isArray(kids) ? kids.length : 1) - 1);
      if (count > 0) subtracks = `includes ${count} subtrack${count === 1 ? "" : "s"}`;
    }
  } catch (_) {}
  const moves = Array.isArray(entry.moves) ? entry.moves : [];
  const rewrites = Array.isArray(entry.rewrites) ? entry.rewrites : [];
  const moveBit = moves.length ? `${moves.length} page${moves.length === 1 ? "" : "s"} move${moves.length === 1 ? "s" : "s"}` : "";
  const rewriteBit = rewrites.length ? `${rewrites.length} page${rewrites.length === 1 ? "" : "s"} rewritten` : "";
  const bits = [head, subtracks, moveBit, rewriteBit].filter(Boolean);
  let text = bits.join(" · ");
  if (moves.length) text += (text ? " " : "") + "Links to moved pages may need updating.";
  return text;
}

function albumSchemaParentMoveTitle(choice) {
  const label = String(choice?.label || choice?.value || "choice");
  return `Move ${label}`;
}

function albumSchemaParentSlotHint(field, parent) {
  const choices = Array.isArray(field?.choices) ? field.choices : [];
  const dest = parent == null || parent === "" ? null : String(parent);
  let siblings = [];
  try {
    if (typeof choiceTree?.fromChoices === "function") {
      const tree = choiceTree.fromChoices(choices, { list: field?.list === true });
      if (tree && !tree.held && typeof choiceTree.siblingsOf === "function") {
        const probe = dest || "__root__";
        const rows = dest ? choiceTree.siblingsOf(tree, dest && tree.childrenOf[dest]?.[0] ? tree.childrenOf[dest][0] : dest) : null;
        siblings = Array.isArray(rows) ? rows : (tree.childrenOf[dest || ""] || []);
      } else {
        siblings = choices.filter((row) => {
          const rowParent = row?.parent == null || row.parent === "" ? null : String(row.parent);
          return rowParent === dest;
        }).map((row) => String(row?.value ?? ""));
      }
    } else {
      siblings = choices.filter((row) => {
        const rowParent = row?.parent == null || row.parent === "" ? null : String(row.parent);
        return rowParent === dest;
      }).map((row) => String(row?.value ?? ""));
    }
  } catch (_) {
    siblings = [];
  }
  const count = siblings.length;
  if (!dest) return count ? `top level · last of ${count + 1}` : "top level · first";
  return count ? `last of ${count + 1}` : "first";
}

// --- Explicit stage-kind handler registry --------------------------------
var albumSchemaStageHandlers = (typeof albumSchemaStageHandlers !== "undefined" && albumSchemaStageHandlers) || {};

function albumSchemaRegisterStageHandler(kind, handlers) {
  try {
    if (!kind || !handlers || typeof handlers !== "object") return false;
    albumSchemaStageHandlers[String(kind)] = { ...(albumSchemaStageHandlers[String(kind)] || {}), ...handlers };
    return true;
  } catch (_) {
    return false;
  }
}

function albumSchemaStageHandler(kind) {
  try {
    return albumSchemaStageHandlers[String(kind || "")] || null;
  } catch (_) {
    return null;
  }
}

function albumSchemaParentDraftFor(stage, modal) {
  const target = typeof albumSchemaTargetByKey === "function"
    ? albumSchemaTargetByKey(modal?.schemaModel, stage?.targetKey)
    : null;
  const parent = target?.choice?.parent == null ? "" : String(target.choice.parent);
  const candidates = target?.field ? albumSchemaParentCandidates(target.field, target?.choice?.value) : [];
  return {
    values: { parentFilter: "" },
    initialChoices: null,
    focusName: "parentFilter",
    selectedParent: parent,
    parentHighlight: albumSchemaParentInitialHighlight(candidates, parent),
    choiceDigitPrefix: "",
    parentPickerOpen: true,
    selectionStart: null,
    selectionEnd: null,
    selectionDirection: "none",
  };
}

function albumSchemaParentCurrentTarget(modal) {
  try {
    if (typeof albumSchemaTargetByKey !== "function") return null;
    return albumSchemaTargetByKey(modal?.schemaModel, modal?.stage?.targetKey || modal?.selectedKey);
  } catch (_) {
    return null;
  }
}

function albumSchemaParentVisibleRows(modal) {
  const target = albumSchemaParentCurrentTarget(modal);
  if (!target?.field) return { candidates: [], visible: [], target };
  const candidates = albumSchemaParentCandidates(target.field, target?.choice?.value);
  const filter = String(modal?.stageDraft?.values?.parentFilter || "");
  const prefix = String(modal?.stageDraft?.choiceDigitPrefix || "");
  const visible = albumSchemaParentFilterCandidates(candidates, filter, prefix);
  return { candidates, visible, target };
}

function albumSchemaParentEnsureHighlight(modal, visible, candidates) {
  try {
    const draft = modal?.stageDraft;
    if (!draft) return "";
    const rows = Array.isArray(visible) ? visible : [];
    const current = String(draft.parentHighlight ?? "");
    if (rows.some((row) => String(row.value) === current)) return current;
    // Keep the highlight on the selected parent when it stays visible,
    // otherwise fall back to the first visible row.
    const selected = Object.prototype.hasOwnProperty.call(draft, "selectedParent")
      ? String(draft.selectedParent ?? "")
      : "";
    if (selected && rows.some((row) => String(row.value) === selected)) {
      draft.parentHighlight = selected;
      return selected;
    }
    const next = rows.length ? String(rows[0].value) : "";
    draft.parentHighlight = next;
    return next;
  } catch (_) {
    return "";
  }
}

function albumSchemaParentMarkMatch(doc, host, text, needle) {
  try {
    const hay = String(text ?? "");
    const query = String(needle || "").trim();
    if (!query) {
      notebookSetText(host, hay);
      return;
    }
    const lower = hay.toLowerCase();
    const at = lower.indexOf(query.toLowerCase());
    if (at < 0) {
      notebookSetText(host, hay);
      return;
    }
    host.appendChild(doc.createTextNode(hay.slice(0, at)));
    const mark = notebookCreateEl(doc, "mark", "bob-album-schema-parent-match");
    notebookSetText(mark, hay.slice(at, at + query.length));
    host.appendChild(mark);
    host.appendChild(doc.createTextNode(hay.slice(at + query.length)));
  } catch (_) {
    try { notebookSetText(host, String(text ?? "")); } catch (_) {}
  }
}

function albumSchemaParentPaintList(modal, panel, target, candidates, visible, options) {
  const doc = notebookDomDoc(panel) || panel?.ownerDocument || null;
  if (!doc) return null;
  let list = panel.querySelector?.('[data-schema-parent-list="1"]') || null;
  if (!list) {
    list = notebookCreateEl(doc, "div", "bob-album-schema-parent-list");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Parent choices");
    list.setAttribute("data-schema-parent-list", "1");
    panel.appendChild(list);
  } else {
    albumSchemaRegionEmpty(list);
  }
  const draft = modal?.stageDraft || {};
  const highlight = String(draft.parentHighlight ?? "");
  const selected = Object.prototype.hasOwnProperty.call(draft, "selectedParent")
    ? String(draft.selectedParent ?? "")
    : "";
  const filtering = Boolean(String(draft.values?.parentFilter || "").trim());
  const filterText = String(draft.values?.parentFilter || "");
  if (!visible.length) {
    const empty = notebookCreateEl(doc, "p", "bob-album-schema-parent-empty");
    notebookSetText(empty, filterText ? "No matching parents." : "No parent choices.");
    empty.setAttribute("role", "status");
    list.appendChild(empty);
  }
  for (const row of visible) {
    const button = notebookCreateEl(doc, "button", "bob-album-schema-parent-choice");
    button.setAttribute("type", "button");
    button.setAttribute("role", "option");
    button.setAttribute("data-schema-action", `pick-parent:${String(row.value)}`);
    button.setAttribute("data-choice-value", String(row.value));
    const labelText = String(row.label || row.value || "");
    const crumbText = (Array.isArray(row.ancestorLabels) && row.ancestorLabels.length)
      ? `${row.ancestorLabels.join(" › ")} › ${labelText}`
      : labelText;
    button.setAttribute("aria-label", row.none ? "No parent · top level" : `Parent ${crumbText}`);
    button.setAttribute("aria-selected", String(row.value) === highlight ? "true" : "false");
    if (String(row.value) === highlight) {
      button.setAttribute("data-highlighted", "true");
      const cls = `${button.getAttribute("class") || ""} is-highlighted`.trim();
      button.setAttribute("class", cls);
    }
    if (String(row.value) === selected) {
      const cls = `${button.getAttribute("class") || ""} is-selected`.trim();
      button.setAttribute("class", cls);
    }
    if (options?.stageLocked === true) button.disabled = true;
    if (!filtering && Number.isInteger(row.depth) && row.depth > 0) {
      button.setAttribute("data-depth", String(row.depth));
      button.setAttribute("style", `--bob-choice-depth: ${row.depth}`);
    }
    if (String(row.code || "")) {
      const badge = notebookCreateEl(doc, "kbd", "bob-album-schema-parent-badge");
      notebookSetText(badge, String(row.code));
      button.appendChild(badge);
    }
    if (filtering && Array.isArray(row.ancestorLabels) && row.ancestorLabels.length) {
      const crumb = notebookCreateEl(doc, "span", "bob-album-schema-parent-crumb");
      notebookSetText(crumb, `${row.ancestorLabels.join(" › ")} › `);
      button.appendChild(crumb);
    }
    const name = notebookCreateEl(doc, "span", "bob-album-schema-parent-label");
    if (filtering) albumSchemaParentMarkMatch(doc, name, labelText, filterText);
    else notebookSetText(name, labelText);
    button.appendChild(name);
    if (String(row.value) === selected && !row.none) {
      const tag = notebookCreateEl(doc, "span", "bob-album-schema-parent-current");
      notebookSetText(tag, "current");
      button.appendChild(tag);
    }
    if (row.none) {
      const tag = notebookCreateEl(doc, "span", "bob-album-schema-parent-current");
      notebookSetText(tag, "top level");
      button.appendChild(tag);
    }
    list.appendChild(button);
  }
  // Muted footnotes: exclusion plus depth-cap hides.
  const foot = notebookCreateEl(doc, "div", "bob-album-schema-parent-foot");
  const excluded = Number(candidates.excludedSubtree) || 0;
  const hidden = Number(candidates.hiddenForDepth) || 0;
  const mover = String(target?.choice?.label || target?.choice?.value || "choice");
  if (excluded > 0) {
    const line = notebookCreateEl(doc, "p", "bob-album-schema-parent-note");
    notebookSetText(line, `Excludes ${mover} and its subtracks`);
    foot.appendChild(line);
  }
  if (hidden > 0) {
    const line = notebookCreateEl(doc, "p", "bob-album-schema-parent-note");
    notebookSetText(line, `${hidden} hidden · deeper than 16 levels`);
    foot.appendChild(line);
  }
  // Replace any prior footnotes so typing never duplicates them.
  const prior = panel.querySelector?.(".bob-album-schema-parent-foot") || null;
  if (prior && prior !== foot) {
    try { prior.parentNode?.removeChild?.(prior); } catch (_) {}
  }
  if (foot.children?.length) panel.appendChild(foot);
  return list;
}

function albumSchemaParentPaintPicker(modal, panel, target, options) {
  const doc = notebookDomDoc(panel) || panel?.ownerDocument || null;
  if (!doc || !target?.field) return null;
  const { candidates, visible } = albumSchemaParentVisibleRows(modal);
  albumSchemaParentEnsureHighlight(modal, visible, candidates);
  const draft = modal?.stageDraft || {};
  const wrap = notebookCreateEl(doc, "div", "bob-album-schema-parent-picker");
  const filterId = "bob-album-schema-parent-filter";
  const listId = "bob-album-schema-parent-listbox";
  // Combobox input: typing repaints only the list region below.
  const row = notebookCreateEl(doc, "label", "bob-album-schema-control");
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-control-label");
  notebookSetText(caption, "Filter parents");
  row.appendChild(caption);
  // bob-text: literal album schema parent picker filter
  const input = notebookCreateEl(doc, "input", "bob-album-schema-input bob-album-schema-parent-filter");
  input.setAttribute("type", "text");
  input.setAttribute("data-schema-input", "parentFilter");
  input.setAttribute("id", filterId);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  input.setAttribute("aria-controls", listId);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("placeholder", "Filter parents");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("spellcheck", "false");
  input.value = String(draft.values?.parentFilter || "");
  if (options?.stageLocked === true) input.disabled = true;
  row.appendChild(input);
  wrap.appendChild(row);
  const prefix = String(draft.choiceDigitPrefix || "");
  if (prefix) {
    const pending = notebookCreateEl(doc, "span", "bob-album-schema-parent-pending");
    notebookSetText(pending, `${prefix}…`);
    wrap.appendChild(pending);
  }
  panel.appendChild(wrap);
  const list = albumSchemaParentPaintList(modal, panel, target, candidates, visible, options);
  try {
    if (list) list.setAttribute("id", listId);
    const highlight = String(modal?.stageDraft?.parentHighlight ?? "");
    if (highlight) input.setAttribute("aria-activedescendant", `parent-${highlight}`);
    else input.removeAttribute?.("aria-activedescendant");
  } catch (_) {}
  return { candidates, visible, input, list };
}

function albumSchemaParentRepaintList(modal) {
  try {
    const host = modal?.contentEl;
    if (!host || !modal?.stage || modal.stage.kind !== "choice-parent") return false;
    const panel = host.querySelector?.('[data-schema-stage="choice-parent"]') || null;
    if (!panel) return false;
    const target = albumSchemaParentCurrentTarget(modal);
    if (!target?.field) return false;
    const { candidates, visible } = albumSchemaParentVisibleRows(modal);
    albumSchemaParentEnsureHighlight(modal, visible, candidates);
    // Preserve caret, selection, and IME composition: only the list region
    // is rebuilt; the filter input node is left untouched.
    const input = panel.querySelector?.('[data-schema-input="parentFilter"]') || null;
    let start = null;
    let end = null;
    let direction = "none";
    try {
      if (input && typeof input.selectionStart === "number") {
        start = input.selectionStart;
        end = input.selectionEnd;
        direction = input.selectionDirection || "none";
      }
    } catch (_) {}
    albumSchemaParentPaintList(modal, panel, target, candidates, visible, modal?.schemaPaintOptions?.() || {});
    try {
      const nextInput = panel.querySelector?.('[data-schema-input="parentFilter"]') || input;
      if (nextInput && start != null && typeof nextInput.setSelectionRange === "function") {
        try { nextInput.setSelectionRange(start, end, direction); } catch (_) {}
      }
      const highlight = String(modal?.stageDraft?.parentHighlight ?? "");
      if (nextInput && highlight) nextInput.setAttribute("aria-activedescendant", `parent-${highlight}`);
    } catch (_) {}
    return true;
  } catch (_) {
    return false;
  }
}

function albumSchemaParentForceStage(modal) {
  try {
    const host = modal?.contentEl?.querySelector?.('[data-schema-region="stage"]') || null;
    if (host) {
      try { host.removeAttribute?.("data-stage-key"); } catch (_) {}
    }
  } catch (_) {}
  try { modal.paintSchemaCard?.("stage"); } catch (_) {}
}

function albumSchemaParentPick(modal, value) {
  const target = albumSchemaParentCurrentTarget(modal);
  if (!target?.choice || !target.field) {
    try { modal?.schemaCancelStage?.(); } catch (_) {}
    return false;
  }
  const next = value == null ? "" : String(value);
  if (!modal.stageDraft) modal.stageDraft = { values: {} };
  modal.stageDraft.selectedParent = next;
  modal.stageDraft.parentHighlight = next;
  modal.stageDraft.choiceDigitPrefix = "";
  modal.stageDraft.parentPickerOpen = false;
  modal.stageDraft.focusName = null;
  // A pick keeps the stage and dry-runs at once. The stage key is unchanged,
  // so force a rebuild: otherwise the picker would stay painted open.
  try { modal.schemaClearEnterLatch?.(); } catch (_) {}
  try { modal.schemaQueueStagePreview?.(true); } catch (_) {}
  albumSchemaParentForceStage(modal);
  return true;
}

// Register the Move stage through the explicit registry.
albumSchemaRegisterStageHandler("choice-parent", {
  draft(stage, modal) {
    return albumSchemaParentDraftFor(stage, modal);
  },
  build(stage, model, options, doc) {
    const target = typeof albumSchemaTargetByKey === "function"
      ? albumSchemaTargetByKey(model, stage?.targetKey)
      : null;
    if (!target?.field || !target?.choice) return null;
    const draft = options?.stageDraft || {};
    const panel = notebookCreateEl(doc, "section", "bob-album-schema-stage");
    panel.setAttribute("data-schema-stage", stage.kind);
    panel.setAttribute("aria-labelledby", "bob-album-schema-stage-title");
    const title = notebookCreateEl(doc, "h3", "bob-album-schema-stage-title");
    title.setAttribute("id", "bob-album-schema-stage-title");
    notebookSetText(title, albumSchemaParentMoveTitle(target.choice));
    panel.appendChild(title);
    // Parent row: old → new · last of N, or Already here.
    const current = target.choice.parent == null ? "" : String(target.choice.parent);
    const selected = Object.prototype.hasOwnProperty.call(draft, "selectedParent")
      ? String(draft.selectedParent ?? "")
      : current;
    const pickerOpen = draft.parentPickerOpen !== false;
    const parentName = (value) => {
      if (value == null || value === "") return "None · top level";
      const found = (Array.isArray(target.field.choices) ? target.field.choices : [])
        .find((row) => String(row?.value ?? "") === String(value));
      return String(found?.label || value);
    };
    const rowEl = notebookCreateEl(doc, "div", "bob-album-schema-parent-row");
    const label = notebookCreateEl(doc, "span", "bob-album-schema-parent-row-label");
    notebookSetText(label, "Parent");
    rowEl.appendChild(label);
    const dest = notebookCreateEl(doc, "span", "bob-album-schema-parent-dest");
    if (selected === current) {
      notebookSetText(dest, `${parentName(current)} · Already here`);
    } else {
      const hint = albumSchemaParentSlotHint(target.field, selected || null);
      notebookSetText(dest, `${parentName(current)} → ${parentName(selected)} · ${hint}`);
    }
    rowEl.appendChild(dest);
    const change = notebookCreateEl(doc, "button", "bob-album-schema-action is-quiet");
    change.setAttribute("type", "button");
    change.setAttribute("data-schema-action", "parent-change");
    notebookSetText(change, "Change… ⌥P");
    if (options?.stageLocked === true) change.disabled = true;
    rowEl.appendChild(change);
    panel.appendChild(rowEl);
    if (pickerOpen) {
      // Provide a modal handle for the list-only repaint helper.
      try {
        const modalRef = options?.modal || null;
        if (modalRef) albumSchemaParentPaintPicker(modalRef, panel, target, options);
        else {
          // Fallback when the card does not pass its modal through options:
          // build the picker without highlight sync (tests inject modal).
          const { candidates, visible } = (() => {
            const c = albumSchemaParentCandidates(target.field, target.choice.value);
            const f = String(draft.values?.parentFilter || "");
            const p = String(draft.choiceDigitPrefix || "");
            return { candidates: c, visible: albumSchemaParentFilterCandidates(c, f, p) };
          })();
          albumSchemaParentPaintList({ stageDraft: draft }, panel, target, candidates, visible, options);
        }
      } catch (_) {}
    }
    const buttons = notebookCreateEl(doc, "div", "bob-album-schema-stage-actions");
    buttons.setAttribute("data-schema-region", "stage-status");
    const save = notebookCreateEl(doc, "button", "bob-album-schema-action is-primary");
    save.setAttribute("type", "button");
    save.setAttribute("data-schema-action", "apply");
    notebookSetText(save, "Move ⏎");
    save.setAttribute("aria-label", "Move ⏎");
    const cancel = notebookCreateEl(doc, "button", "bob-album-schema-action");
    cancel.setAttribute("type", "button");
    cancel.setAttribute("data-schema-action", "cancel-stage");
    notebookSetText(cancel, "Cancel esc");
    const locked = options?.stageLocked === true;
    const sameParent = selected === current;
    if (locked || sameParent) save.disabled = true;
    if (locked) cancel.disabled = true;
    buttons.appendChild(save);
    buttons.appendChild(cancel);
    panel.appendChild(buttons);
    return panel;
  },
  op(stage, modal) {
    const target = typeof albumSchemaTargetByKey === "function"
      ? albumSchemaTargetByKey(modal?.schemaModel, stage?.targetKey)
      : null;
    if (!target?.field || !target?.choice) return null;
    const selected = modal?.stageDraft && Object.prototype.hasOwnProperty.call(modal.stageDraft, "selectedParent")
      ? String(modal.stageDraft.selectedParent ?? "")
      : (target.choice.parent == null ? "" : String(target.choice.parent));
    const current = target.choice.parent == null ? "" : String(target.choice.parent);
    if (selected === current) return null;
    const parent = selected === "" ? null : selected;
    const compiled = typeof schemaArrangeCompileParent === "function"
      ? schemaArrangeCompileParent(target.field, target.choice.value, parent)
      : null;
    if (!compiled?.ok || !Array.isArray(compiled.ops)) return null;
    return compiled.ops.map((op) => ({ ...op }));
  },
  keydown(event, modal) {
    if (!modal?.stage || modal.stage.kind !== "choice-parent") return false;
    if (!event || event.isComposing || event.keyCode === 229) return true;
    if (event.defaultPrevented || event.__schemaEscapeHandled) return true;
    const draft = modal.stageDraft || (modal.stageDraft = { values: {} });
    const pickerOpen = draft.parentPickerOpen !== false;
    const closeKind = typeof modal.schemaCloseKind === "function" ? modal.schemaCloseKind(event) : null;
    if (closeKind && typeof modal.schemaShouldBackOutForKind === "function"
      && modal.schemaShouldBackOutForKind(closeKind, event)) {
      if (pickerOpen && (closeKind === "escape" || closeKind === "q" || closeKind === "ctrl-bracket")) {
        // First Esc closes the picker; the next Esc cancels the stage.
        draft.parentPickerOpen = false;
        draft.focusName = null;
        albumSchemaParentForceStage(modal);
        try { modal.schemaMarkEscapeHandled?.(event); } catch (_) { try { event.preventDefault?.(); } catch (_) {} }
        return true;
      }
      return false;
    }
    if (pickerOpen) {
      if (event.key === "Enter") {
        event.preventDefault?.();
        const { visible } = albumSchemaParentVisibleRows(modal);
        const highlight = String(draft.parentHighlight ?? (visible[0] ? String(visible[0].value) : ""));
        albumSchemaParentPick(modal, highlight);
        return true;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault?.();
        const { candidates, visible } = albumSchemaParentVisibleRows(modal);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = albumSchemaParentMoveHighlight(candidates, visible, draft.parentHighlight, step);
        draft.parentHighlight = next.highlight;
        if (next.bumped && typeof modal.schemaFieldJumpMiss === "function") {
          try { modal.schemaFieldJumpMiss?.(1, next.highlight ? "End of parents" : "No parents", event); } catch (_) {}
        }
        albumSchemaParentRepaintList(modal);
        return true;
      }
      if ((event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "n" || event.key === "N"))
        || (event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "p" || event.key === "P"))) {
        event.preventDefault?.();
        const { candidates, visible } = albumSchemaParentVisibleRows(modal);
        const step = String(event.key).toLowerCase() === "n" ? 1 : -1;
        const next = albumSchemaParentMoveHighlight(candidates, visible, draft.parentHighlight, step);
        draft.parentHighlight = next.highlight;
        albumSchemaParentRepaintList(modal);
        return true;
      }
      if (event.key === "Home" || event.key === "End") {
        event.preventDefault?.();
        const { visible } = albumSchemaParentVisibleRows(modal);
        if (visible.length) {
          draft.parentHighlight = String(event.key === "Home" ? visible[0].value : visible[visible.length - 1].value);
          albumSchemaParentRepaintList(modal);
        }
        return true;
      }
      const digit = String(event.key || "");
      if (/^\d$/.test(digit) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const filter = String(draft.values?.parentFilter || "");
        // Digits type into the filter once text is present.
        if (filter.trim() !== "") return false;
        event.preventDefault?.();
        const { candidates, visible } = albumSchemaParentVisibleRows(modal);
        const step = albumSchemaParentDigitStep({
          candidates,
          visible,
          prefix: String(draft.choiceDigitPrefix || ""),
          digit,
          filtering: false,
        });
        if (step.kind === "pick" && step.choice) {
          albumSchemaParentPick(modal, step.choice.value);
          return true;
        }
        if (step.kind === "prefix") {
          draft.choiceDigitPrefix = step.prefix;
          albumSchemaParentForceStage(modal);
          return true;
        }
        return true;
      }
      // Printable text falls through to the filter input.
      return false;
    }
    // Picker closed: p reopens it (outside text inputs; a detached filter node
    // must not block it, so only the live event target counts).
    if (!event.altKey && !event.ctrlKey && !event.metaKey && event.key === "p") {
      const inText = Boolean(event.target?.closest?.("input,select,textarea"));
      if (!inText) {
        event.preventDefault?.();
        draft.parentPickerOpen = true;
        draft.focusName = "parentFilter";
        albumSchemaParentForceStage(modal);
        return true;
      }
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && (event.code === "KeyP" || event.key === "π" || String(event.key || "").toLowerCase() === "p")) {
      event.preventDefault?.();
      draft.parentPickerOpen = true;
      draft.focusName = "parentFilter";
      albumSchemaParentForceStage(modal);
      return true;
    }
    return false;
  },
  enter(stage, modal, baseEnter) {
    if (!modal?.stage || modal.stage.kind !== "choice-parent") return false;
    const draft = modal.stageDraft || {};
    if (draft.parentPickerOpen !== false) {
      const { visible } = albumSchemaParentVisibleRows(modal);
      const highlight = String(draft.parentHighlight ?? (visible[0] ? String(visible[0].value) : ""));
      albumSchemaParentPick(modal, highlight);
      return true;
    }
    return false;
  },
  input(event, modal) {
    if (!modal?.stage || modal.stage.kind !== "choice-parent") return false;
    const name = event?.target?.getAttribute?.("data-schema-input");
    if (name !== "parentFilter") return false;
    // Typing filters and repaints only the list region: caret, selection,
    // and IME composition stay in the untouched input node.
    const value = String(event?.target?.value ?? "");
    if (!modal.stageDraft) modal.stageDraft = { values: {} };
    if (!modal.stageDraft.values) modal.stageDraft.values = {};
    modal.stageDraft.values.parentFilter = value;
    modal.stageDraft.choiceDigitPrefix = "";
    try { modal.schemaClearEnterLatch?.(); } catch (_) {}
    albumSchemaParentRepaintList(modal);
    return true;
  },
});

Object.assign(AlbumSchemaCardModal.prototype, {
  schemaParentEligible(field) {
    return albumSchemaParentEligible(field) && this.schemaModel?.subtracksCapable === true;
  },

  schemaOpenParentPicker(event) {
    if (!this.session || !this.schemaFresh() || this.sessionState?.status === "applying") {
      this.paintSchemaCard?.("session");
      return;
    }
    try {
      if (typeof this.schemaArrangeDirty === "function" && this.schemaArrangeDirty()) {
        this.schemaArrangeFlashPending?.();
        return;
      }
    } catch (_) {}
    const target = this.schemaSelectedTarget();
    if (target?.kind !== "choice" || !this.schemaParentEligible(target.field)) {
      try {
        this.schemaFieldJumpMiss?.(1, "Parent applies to a single-value choice.", event);
      } catch (_) {}
      return;
    }
    this.schemaStage("choice-parent", target.key);
  },

  schemaPickParent(value) {
    albumSchemaParentPick(this, value == null ? "" : String(value));
  },

  schemaParentDigit(digit) {
    const { candidates, visible } = albumSchemaParentVisibleRows(this);
    const filter = String(this.stageDraft?.values?.parentFilter || "");
    const prefix = String(this.stageDraft?.choiceDigitPrefix || "");
    const step = albumSchemaParentDigitStep({ candidates, visible, prefix, digit, filtering: Boolean(filter.trim()) });
    if (step.kind === "pick" && step.choice) {
      this.schemaPickParent(step.choice.value);
      return;
    }
    if (step.kind === "prefix") {
      if (!this.stageDraft) this.stageDraft = { values: {} };
      this.stageDraft.choiceDigitPrefix = step.prefix;
      albumSchemaParentForceStage(this);
    }
  },
});
