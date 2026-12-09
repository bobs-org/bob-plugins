// Schema Card status rule, hint strip, and dialog shell. Split from
// 241yc so field-description painters can land without crossing the
// 1000-line fragment cap. Painters still refill one region at a time.

function albumSchemaCardStatusTone(state, options) {
  if (options?.enterLatched) return "is-previewing";
  if (state?.lockWait || state?.lockNotice) return "is-previewing";
  if (options?.arrange?.saving || state?.status === "applying") {
    return state?.refusal ? "is-refused" : "is-previewing";
  }
  if (state?.status === "preview-pending" || state?.busy) return "is-previewing";
  if (state?.refusal) return "is-refused";
  if (options?.arrange?.savedFlash) return "is-saved";
  if (options?.arrange?.dirty && options.arrange.loud && state?.canApply) return "is-confirm";
  if (state?.status === "saved-with-sync-warning" || state?.syncWarning) return "is-confirm";
  if (state?.canApply) return "is-ready";
  if (state?.status === "saved") return "is-saved";
  if (options?.editingUnavailable) return "is-idle";
  return "";
}

function albumSchemaCardPaintStatus(card, options, doc) {
  const host = albumSchemaCardRegion(card, "status");
  if (!host || !doc) return;
  const state = options?.state || {};
  const report = state.preview || null;
  albumSchemaRegionEmpty(host);
  host.setAttribute("class", "bob-album-schema-consequence bob-album-schema-status");
  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  const tone = albumSchemaCardStatusTone(state, options);
  if (tone) {
    const cls = `${host.getAttribute("class") || ""} ${tone}`.trim();
    host.setAttribute("class", cls);
  }
  let filled = false;
  const lockWaitText = typeof guardedUpdateLockWaitText === "function"
    ? guardedUpdateLockWaitText(state.lockWait)
    : "";
  if (lockWaitText) {
    notebookSetText(host, lockWaitText);
    filled = true;
  } else if (options?.enterLatched) {
    notebookSetText(host, "Saving as soon as bob confirms…");
    filled = true;
  } else if (state.lockNotice && (state.lockNotice.message || state.lockNotice.hint)) {
    const message = notebookCreateEl(doc, "p", "bob-album-schema-lock-notice");
    notebookSetText(message, state.lockNotice.message || "Stopped waiting for another Bob vault maintenance run.");
    host.appendChild(message);
    filled = true;
    if (state.lockNotice.hint) {
      const hint = notebookCreateEl(doc, "p", "bob-album-schema-lock-notice-hint");
      notebookSetText(hint, state.lockNotice.hint);
      host.appendChild(hint);
    }
  } else if (options?.arrange?.saving) {
    const pending = options.arrange.pendingText || "Saving…";
    notebookSetText(host, `Saving… · ${pending}`);
    filled = true;
  } else if (card?.schemaTrackSyncState?.kind) {
    const syncState = card.schemaTrackSyncState;
    notebookSetText(host, albumSchemaTrackSyncStatusText(syncState));
    filled = true;
    if (syncState.kind === "failed") {
      albumSchemaCardButton(doc, host, "Retry sync", {
        action: "retry-track-sync",
        className: "bob-album-schema-action",
        ariaLabel: "Retry tracks sync",
      });
    } else if (syncState.kind === "held") {
      albumSchemaCardButton(doc, host, "Open", {
        action: "open-held-track",
        className: "bob-album-schema-action",
        ariaLabel: "Open the track edited by hand",
      });
    }
  } else if (options?.arrange?.savedFlash && !report && !state.refusal) {
    notebookSetText(host, "Saved · u undo");
    filled = true;
  } else if (report) {
    const consequence = notebookCreateEl(doc, "p", "bob-album-schema-consequence-text");
    notebookSetText(consequence, state.consequence || report.consequence || "No schema changes.");
    host.appendChild(consequence);
    filled = true;
    for (const op of Array.isArray(report.per_op) ? report.per_op : []) {
      const details = [];
      if (Number.isInteger(op.filled)) details.push(`${op.filled} filled`);
      if (Number.isInteger(op.count)) details.push(`${op.count} affected`);
      if (Number.isInteger(op.newly_invalid) && op.newly_invalid > 0) details.push(`${op.newly_invalid} newly invalid`);
      if (!details.length) continue;
      const line = notebookCreateEl(doc, "p", "bob-album-schema-consequence-counts");
      notebookSetText(line, `${op.summary}: ${details.join(" · ")}`);
      host.appendChild(line);
    }
    const derivedKeys = Array.isArray(report.derived_keys) ? report.derived_keys.filter((key) => typeof key === "string" && key) : [];
    const perOpKeys = (Array.isArray(report.per_op) ? report.per_op : [])
      .map((op) => op?.derived_key).filter((key) => typeof key === "string" && key);
    const keys = [...new Set(derivedKeys.concat(perOpKeys))];
    if (keys.length) {
      const derived = notebookCreateEl(doc, "p", "bob-album-schema-derived-keys");
      notebookSetText(derived, `bob will use key${keys.length === 1 ? "" : "s"}: ${keys.join(", ")}`);
      host.appendChild(derived);
    }
    if (options?.arrange?.dirty && options.arrange.loud && state?.canApply) {
      albumSchemaCardButton(doc, host, options.arrange.confirm ? "Confirm save ⏎" : "Confirm save", {
        action: "apply",
        className: "bob-album-schema-action is-primary",
        ariaLabel: "Confirm save",
        disabled: Boolean(state.busy),
      });
      filled = true;
    }
    if (options?.arrange?.dirty && options.arrange.pendingText && !options.arrange.saving) {
      const pending = notebookCreateEl(doc, "p", "bob-album-schema-pending-bar");
      notebookSetText(pending, options.arrange.pendingText);
      host.appendChild(pending);
      filled = true;
    }
  } else if (state.busy) {
    notebookSetText(host, state.status === "applying" ? "Saving the schema edit…" : "Previewing this edit…");
    filled = true;
  } else if (state.refusal) {
    const message = notebookCreateEl(doc, "p", "bob-album-schema-refusal");
    notebookSetText(message, state.refusal.message || "The schema edit was refused.");
    host.appendChild(message);
    filled = true;
    const identity = [
      state.refusal.field ? `field ${state.refusal.field}` : "",
      state.refusal.choice ? `choice ${state.refusal.choice}` : "",
      state.refusal.keyPath ? `at ${state.refusal.keyPath}` : "",
      state.refusal.path ? `${state.refusal.path}${Number.isInteger(state.refusal.line) ? `:${state.refusal.line}` : ""}` : "",
    ].filter(Boolean);
    if (identity.length) {
      const detail = notebookCreateEl(doc, "p", "bob-album-schema-refusal-identity");
      notebookSetText(detail, identity.join(" · "));
      host.appendChild(detail);
    }
    if (state.refusal.hint) {
      const hint = notebookCreateEl(doc, "p", "bob-album-schema-refusal-hint");
      notebookSetText(hint, state.refusal.hint);
      host.appendChild(hint);
    }
    if (Number.isInteger(state.refusal.affected)) {
      const count = notebookCreateEl(doc, "p", "bob-album-schema-refusal-count");
      notebookSetText(count, `${state.refusal.affected} records are affected.`);
      host.appendChild(count);
    }
  } else if (options?.editingUnavailable) {
    notebookSetText(host, options.editingUnavailable);
    filled = true;
  }
  if (state.syncWarning) {
    const warning = notebookCreateEl(doc, "p", "bob-album-schema-sync-warning");
    notebookSetText(warning, state.syncWarning.message || "Saved locally; sync failed.");
    host.appendChild(warning);
    filled = true;
    if (state.syncWarning.hint) {
      const hint = notebookCreateEl(doc, "p", "bob-album-schema-refusal-hint");
      notebookSetText(hint, state.syncWarning.hint);
      host.appendChild(hint);
    }
    albumSchemaCardButton(doc, host, "Retry sync", {
      action: "retry-sync",
      className: "bob-album-schema-action",
      ariaLabel: "Retry sync",
      disabled: Boolean(state.busy),
    });
  }
  if (state.refusal?.kind === "stale") {
    const label = options?.hasFreshReplacement
      ? "Preview retained edit against updated schema"
      : "Refresh schema";
    albumSchemaCardButton(doc, host, label, {
      action: "rebase-preview",
      className: "bob-album-schema-action",
      ariaLabel: label,
      disabled: Boolean(state.busy),
    });
    filled = true;
  } else if (state.refusal?.kind === "timeout-unknown") {
    const hasFresh = Boolean(options?.hasFreshReplacement);
    const label = hasFresh ? "Preview retained edit after refresh" : "Refresh to reconcile outcome";
    albumSchemaCardButton(doc, host, label, {
      action: hasFresh ? "rebase-preview" : "refresh-schema",
      className: "bob-album-schema-action",
      ariaLabel: label,
      disabled: Boolean(state.busy),
    });
    filled = true;
  } else if (state.status === "refused" && state.draftOps?.length && options?.fresh) {
    albumSchemaCardButton(doc, host, "Preview again", {
      action: "preview",
      className: "bob-album-schema-action",
      ariaLabel: "Preview again",
      disabled: Boolean(state.busy),
    });
    filled = true;
  }
  if (filled) host.removeAttribute("hidden");
  else host.setAttribute("hidden", "");
}

function albumSchemaCardWalkEligible(field) {
  return Boolean(field) && field.kind === "choices" && field.list !== true;
}

function albumSchemaCardNumberedEligibleFallback(field) {
  return Boolean(field) && field.kind === "choices";
}

function albumSchemaCardNumberedHintEligible(field) {
  try {
    if (typeof albumSchemaCardNumberedEligible === "function") {
      return albumSchemaCardNumberedEligible(field);
    }
  } catch (_) {}
  return albumSchemaCardNumberedEligibleFallback(field);
}

function albumSchemaCardHintItems(model, options) {
  const editable = options?.editable === true;
  const state = options?.state || {};
  const fresh = options?.fresh === true;
  const busy = Boolean(state.busy);
  const stage = options?.stage;
  const arrange = options?.arrange || null;
  const gated = !fresh || busy || Boolean(stage);
  const target = albumSchemaTargetByKey(model, options?.selectedKey);
  const items = [];
  if (!editable) {
    return [
      { keys: "↑/↓", label: "navigate" },
      { keys: "y", label: "YAML", action: "yaml" },
      { keys: "esc/q", label: "close", action: "close" },
    ];
  }
  if (state.lockWait) {
    return [{
      keys: "esc",
      label: state.lockWait.stopping ? "stopping" : "stop waiting",
      action: "stop-wait",
      enabled: true,
    }];
  }
  if (arrange?.saving) {
    return [{ keys: "Saving…", label: (arrange.pendingText || "Saving…").slice(0, 80) }];
  }
  if (arrange?.dirty && !stage) {
    items.push({ keys: "⏎", label: arrange.confirm ? "confirm save" : "save", action: "apply", enabled: !busy && fresh });
    items.push({ keys: "esc", label: "revert", action: "revert-arrange", enabled: !busy });
    items.push({ keys: "u", label: "step back", action: "undo", enabled: !busy });
    if (["field", "choice"].includes(target?.kind)) {
      items.push({ keys: "m", label: "move to…", action: "move-to", enabled: !busy && fresh });
    }
    return items.filter((item) => item.enabled !== false);
  }
  if (arrange?.hintMode && !stage) {
    items.push({ keys: "a–z", label: "pick gap", enabled: true });
    items.push({ keys: "esc", label: "leave hint mode", action: "revert-arrange", enabled: !busy });
    return items.filter((item) => item.enabled !== false);
  }
  if (stage) {
    items.push({
      keys: "⏎",
      label: options?.enterLatched ? "saving" : "save",
      action: "apply",
      enabled: state.canApply === true || options?.enterLatched === true,
    });
    items.push({ keys: "esc", label: "cancel", action: "cancel-stage", enabled: !busy });
    items.push({ keys: "y", label: "YAML", action: "yaml" });
    return items;
  }
  if (state.canApply && fresh) {
    items.push({ keys: "⏎", label: "apply", action: "apply", enabled: !busy && fresh });
  } else if (["stats", "field", "choice"].includes(target?.kind)) {
    items.push({ keys: "⏎", label: "edit", action: "edit", enabled: !gated });
  } else if (target?.kind === "add-field") {
    items.push({ keys: "⏎", label: "add field", action: "add-field", enabled: !gated });
  } else if (target?.kind === "add-choice") {
    items.push({ keys: "⏎", label: "add choice", action: "add-choice", enabled: !gated });
  } else if (target?.kind === "issue") {
    items.push({ keys: "⏎", label: "YAML", action: "yaml" });
  }
  const fieldCount = Array.isArray(model?.fields) ? model.fields.length : 0;
  if (fieldCount > 0) {
    const n = Math.min(fieldCount, 9);
    items.push({ keys: ["⌃J/K", n === 1 ? "1" : `1–${n}`], label: "field" });
  }
  items.push({ keys: "a", label: "add field", action: "add-field", enabled: !gated });
  if (["field", "choice", "add-choice"].includes(target?.kind)) {
    items.push({ keys: "c", label: "add choice", action: "add-choice", enabled: !gated });
  }
  if (target?.kind === "field") {
    items.push({ keys: "!", label: "required", action: "toggle-required", enabled: !gated });
    items.push({ keys: "s", label: "suggest", action: "toggle-suggest", enabled: !gated });
    if (model?.walkEditable === true && albumSchemaCardWalkEligible(target.field)) {
      items.push({
        keys: "w",
        label: target.field.key === model.walkBy ? "stop walk" : "walk by",
        action: "toggle-walk",
        enabled: !gated,
      });
    }
  }
  {
    const numberedOwner = target?.kind === "field" || target?.kind === "choice" ? target.field : null;
    if (model?.trackNumbersCapable === true && albumSchemaCardNumberedHintEligible(numberedOwner)) {
      items.push({
        keys: "n",
        label: numberedOwner.numbered === true ? "unnumber" : "number",
        action: "toggle-numbered",
        enabled: !gated,
      });
    }
  }
  if (["field", "choice"].includes(target?.kind)) {
    items.push({ keys: "⌥J/K", label: "move", action: "move-down", enabled: !gated });
    items.push({ keys: "⌃D", label: "remove", action: "remove", enabled: !gated });
  }
  items.push({ keys: "y", label: "YAML", action: "yaml" });
  if (state.undoAvailable) items.push({ keys: "u", label: "undo", action: "undo", enabled: !gated });
  items.push({ keys: "esc/q", label: "close", action: "close" });
  return items.filter((item) => item.enabled !== false);
}

function albumSchemaCardAllActions(model, options) {
  const target = albumSchemaTargetByKey(model, options?.selectedKey);
  const state = options?.state || {};
  const fresh = options?.fresh === true;
  const busy = Boolean(state.busy);
  const stage = Boolean(options?.stage);
  const gated = !fresh || busy || stage;
  const field = target?.kind === "field";
  const choice = target?.kind === "choice";
  const editableRow = ["stats", "field", "choice"].includes(target?.kind);
  const addChoiceOk = ["field", "choice", "add-choice"].includes(target?.kind);
  const stale = state.refusal?.kind === "stale";
  const timeout = state.refusal?.kind === "timeout-unknown";
  const hasFresh = Boolean(options?.hasFreshReplacement);
  const arrange = options?.arrange || null;
  const arrangeGated = Boolean(arrange?.dirty) || Boolean(arrange?.hintMode);
  const actions = [
    { action: "edit", text: "Edit", enabled: !gated && !arrangeGated && editableRow },
    { action: "add-field", text: "Add field", enabled: !gated && !arrangeGated },
    { action: "add-choice", text: "Add choice", enabled: !gated && !arrangeGated && addChoiceOk },
    { action: "toggle-required", text: "Toggle required", enabled: !gated && !arrangeGated && field },
    { action: "toggle-suggest", text: "Toggle suggest", enabled: !gated && !arrangeGated && field },
    { action: "move-up", text: "Move up", enabled: !gated && (field || choice) },
    { action: "move-down", text: "Move down", enabled: !gated && (field || choice) },
    { action: "move-first", text: "Move to first", enabled: !gated && (field || choice) },
    { action: "move-last", text: "Move to last", enabled: !gated && (field || choice) },
    { action: "move-to", text: "Move to…", enabled: !gated && (field || choice) },
    { action: "revert-arrange", text: "Revert moves", enabled: !gated && Boolean(arrange?.dirty) },
    { action: "remove", text: "Remove", enabled: !gated && !arrangeGated && (field || choice) },
    { action: "yaml", text: "YAML", enabled: true },
    { action: "undo", text: "Undo", enabled: !gated && Boolean(state.undoAvailable) },
    { action: "apply", text: arrange?.confirm ? "Confirm save" : "Save", enabled: Boolean(state.canApply) && fresh && !busy },
    { action: "close", text: "Close", enabled: true },
  ];
  if (model?.walkEditable === true && albumSchemaCardWalkEligible(target?.field)) {
    const at = actions.findIndex((item) => item.action === "toggle-suggest");
    actions.splice(at + 1, 0, {
      action: "toggle-walk",
      text: target.field.key === model.walkBy
        ? "Stop walking records by this field"
        : "Walk records by this field",
      enabled: !gated && !arrangeGated,
    });
  }
  {
    const numberedOwner = target?.kind === "field" || target?.kind === "choice" ? target?.field : null;
    if (model?.trackNumbersCapable === true && albumSchemaCardNumberedHintEligible(numberedOwner)) {
      const row = {
        action: "toggle-numbered",
        text: numberedOwner.numbered === true
          ? "Stop numbering track sections"
          : "Number track sections",
        enabled: !gated && !arrangeGated,
      };
      const walkAt = actions.findIndex((item) => item.action === "toggle-walk");
      if (walkAt >= 0) actions.splice(walkAt + 1, 0, row);
      else {
        const at = actions.findIndex((item) => item.action === "toggle-suggest");
        if (at >= 0) actions.splice(at + 1, 0, row);
        else actions.push(row);
      }
    }
  }
  if (state.syncWarning) {
    actions.push({ action: "retry-sync", text: "Retry sync", enabled: !busy });
  }
  if (stale) {
    actions.push({
      action: "rebase-preview",
      text: hasFresh ? "Preview retained edit against updated schema" : "Refresh schema",
      enabled: !busy,
    });
  } else if (timeout) {
    actions.push({
      action: hasFresh ? "rebase-preview" : "refresh-schema",
      text: hasFresh ? "Preview retained edit after refresh" : "Refresh to reconcile outcome",
      enabled: !busy,
    });
  } else if (state.status === "refused" && state.draftOps?.length && fresh) {
    actions.push({ action: "preview", text: "Preview again", enabled: !busy });
  }
  if (stage) actions.push({ action: "cancel-stage", text: "Cancel", enabled: !busy });
  return actions;
}

function albumSchemaCardPaintHints(card, model, options, doc) {
  const host = albumSchemaCardRegion(card, "hints");
  if (!host || !doc) return;
  albumSchemaRegionEmpty(host);
  host.setAttribute("class", "bob-album-schema-hints bob-album-schema-dialog-footer bob-key-card-footer");
  const strip = notebookCreateEl(doc, "div", "bob-album-schema-hint-strip");
  if (options?.editable === true) {
    const more = albumSchemaCardButton(doc, strip, "⋯", {
      action: "more",
      className: "bob-album-schema-more-toggle is-quiet",
      ariaLabel: "All actions",
    });
    more.setAttribute("aria-expanded", options.moreOpen === true ? "true" : "false");
  }
  const hintItems = albumSchemaCardHintItems(model, options);
  const closeIndex = hintItems.findIndex((item) => item?.action === "close");
  if (closeIndex > 0) hintItems.unshift(hintItems.splice(closeIndex, 1)[0]);
  for (const item of hintItems) {
    const row = notebookCreateEl(doc, "span", "bob-album-schema-hint");
    const keyTexts = Array.isArray(item.keys) ? item.keys : [item.keys];
    for (const text of keyTexts) {
      if (text == null || text === "") continue;
      const key = notebookCreateEl(doc, "kbd", "");
      notebookSetText(key, String(text));
      row.appendChild(key);
    }
    if (typeof doc.createTextNode === "function") row.appendChild(doc.createTextNode(" "));
    const label = notebookCreateEl(doc, "span", "bob-album-schema-hint-label");
    notebookSetText(label, item.label);
    row.appendChild(label);
    strip.appendChild(row);
  }
  host.appendChild(strip);
  if (options?.editable === true) {
    const list = notebookCreateEl(doc, "div", "bob-album-schema-more");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "All actions");
    if (options.moreOpen !== true) list.setAttribute("hidden", "");
    const heading = notebookCreateEl(doc, "p", "bob-album-schema-more-title");
    notebookSetText(heading, "All actions");
    list.appendChild(heading);
    for (const item of albumSchemaCardAllActions(model, options)) {
      albumSchemaCardButton(doc, list, item.text, {
        action: item.action,
        className: "bob-album-schema-action",
        ariaLabel: item.text,
        disabled: item.enabled === false,
      });
    }
    host.appendChild(list);
  }
}

function albumSchemaCardPaintAll(card, model, options, doc) {
  if (!card || !doc) return;
  albumSchemaCardPaintHeader(card, model, options, doc);
  albumSchemaCardPaintLint(card, model, options, doc);
  albumSchemaCardPaintBody(card, model, options, doc);
  albumSchemaCardPaintStage(card, model, { ...options, stageForce: true }, doc);
  albumSchemaCardPaintStatus(card, options, doc);
  albumSchemaCardPaintHints(card, model, options, doc);
}

function albumSchemaCardBuildEl(model, options, doc) {
  const card = notebookCreateEl(doc, "div", "bob-album-schema-dialog bob-key-card");
  if (!card) return null;
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-label", "Album schema editor");
  const regions = [
    ["header", "bob-album-schema-dialog-header"],
    ["lint", "bob-album-schema-dialog-lint"],
    ["body", "bob-album-schema-dialog-body"],
    ["stage", "bob-album-schema-stage-host"],
    ["status", "bob-album-schema-consequence bob-album-schema-status"],
    ["hints", "bob-album-schema-hints bob-album-schema-dialog-footer bob-key-card-footer"],
  ];
  for (const [name, className] of regions) {
    const region = notebookCreateEl(doc, "div", className);
    region.setAttribute("data-schema-region", name);
    if (name === "status") {
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      region.setAttribute("hidden", "");
    }
    if (name === "lint") region.setAttribute("hidden", "");
    card.appendChild(region);
  }
  albumSchemaCardPaintAll(card, model, options || {}, doc);
  return card;
}
