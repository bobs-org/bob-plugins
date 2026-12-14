// Stable Schema Card targets and accessible typed stage controls. This
// fragment only collects user intent; bob remains the schema validator and
// the only writer.
function albumSchemaTargets(model) {
  return albumSchemaPaintedTargets(model, null);
}

// Painted field order: the pending projection while dirty (filtered to
// known keys), else saved model order. Shared with the body painter so
// target order and DOM order cannot drift apart.
function albumSchemaPaintedFieldOrder(model, projected) {
  const fields = Array.isArray(model?.fields) ? model.fields : [];
  if (projected && Array.isArray(projected.fields)) {
    const known = new Set(fields.map((field) => String(field?.key ?? "")));
    return projected.fields.map(String).filter((key) => known.has(key));
  }
  return fields.map((field) => String(field?.key ?? ""));
}

// Painted choice order for one field: the pending projection when it
// covers every declared choice, else declared order.
function albumSchemaPaintedChoiceOrder(field, projected) {
  const declared = (Array.isArray(field?.choices) ? field.choices : [])
    .map((choice) => String(choice?.value ?? ""));
  const fieldKey = String(field?.key ?? "");
  const scope = schemaArrangeChoiceScope(fieldKey);
  if (projected && Object.keys(projected).some((candidate) => {
    const parsed = schemaArrangeParseChoiceScope(candidate);
    return parsed?.field === fieldKey && parsed.parent !== null;
  })) {
    const tree = schemaArrangeChoiceTreeFromScopes(field, projected);
    const keys = tree && !tree.held ? choiceTree.preorder(tree) : null;
    if (Array.isArray(keys) && keys.length === declared.length) return keys;
  }
  if (projected && Array.isArray(projected[scope])) {
    const wanted = projected[scope].map(String).filter((value) => declared.includes(value));
    if (wanted.length === declared.length) return wanted;
  }
  if (typeof albumChoiceOutlinePreorder === "function") {
    const keys = albumChoiceOutlinePreorder(field?.choices, { list: field?.list === true });
    if (Array.isArray(keys) && keys.length === declared.length) return keys;
  }
  return declared;
}

// Painted target order: stats, then the Prose row of a bound album, then each
// field with its chips and `+ choice` in painted order, then body issues, then
// `+ field`.
function albumSchemaPaintedTargets(model, projected) {
  const targets = [{ key: "stats", kind: "stats" }];
  if (model?.prose) targets.push({ key: "prose", kind: "prose" });
  const fields = Array.isArray(model?.fields) ? model.fields : [];
  const byKey = new Map(fields.map((field) => [String(field?.key ?? ""), field]));
  for (const key of albumSchemaPaintedFieldOrder(model, projected)) {
    const field = byKey.get(key);
    if (!field) continue;
    targets.push({ key: `field:${field.key}`, kind: "field", field });
    const choicesByValue = new Map(
      (Array.isArray(field.choices) ? field.choices : [])
        .map((choice) => [String(choice?.value ?? ""), choice]),
    );
    for (const value of albumSchemaPaintedChoiceOrder(field, projected)) {
      const choice = choicesByValue.get(value);
      if (!choice) continue;
      targets.push({
        key: `choice:${field.key}:${choice.value}`,
        kind: "choice",
        field,
        choice,
      });
    }
    if (field.kind === "choices") {
      targets.push({ key: `add-choice:${field.key}`, kind: "add-choice", field });
    }
  }
  for (const issue of Array.isArray(model?.issues) ? model.issues : []) {
    targets.push({
      key: albumHeaderIssueKey(issue),
      kind: "issue",
      issue,
    });
  }
  targets.push({ key: "add-field", kind: "add-field" });
  return targets;
}

// Next/previous `field:` key strictly after/before the current index,
// or null at the ends. One scan covers every row of the field-step table:
// from a chip or `+ choice` Ctrl+K lands on the parent field first.
function albumSchemaFieldStepKey(targets, selectedKey, direction) {
  const order = Array.isArray(targets) ? targets : [];
  const index = order.findIndex((target) => target?.key === selectedKey);
  if (index < 0) return null;
  const step = Number(direction) < 0 ? -1 : 1;
  for (let at = index + step; at >= 0 && at < order.length; at += step) {
    if (order[at]?.kind === "field") return order[at].key;
  }
  return null;
}

// Nth field key in painted order (1-based), or null when field N is missing.
function albumSchemaFieldNumberKey(targets, n) {
  const fields = (Array.isArray(targets) ? targets : []).filter((target) => target?.kind === "field");
  const index = Number(n) - 1;
  return Number.isInteger(index) && index >= 0 && index < fields.length ? fields[index].key : null;
}

function albumSchemaTargetByKey(model, key) {
  return albumSchemaTargets(model).find((target) => target.key === key) || null;
}

function albumSchemaChoiceParts(value) {
  const text = String(value || "").trim();
  const parts = albumEmojiSlotGraphemes(text);
  const first = parts[0];
  if (!first || /^[A-Za-z0-9]$/.test(Array.from(first)[0] || "")) return { emoji: "", label: text };
  let end = first.length;
  for (const grapheme of parts.slice(1)) {
    if (/^\s+$/u.test(grapheme) || /^[A-Za-z0-9]$/.test(grapheme)) break;
    end += grapheme.length;
  }
  const emoji = text.slice(0, end).trim();
  const label = text.slice(end).trim();
  return emoji ? { emoji, label } : { emoji: "", label: text };
}

function albumSchemaControl(doc, host, labelText, type, name, value, options = {}) {
  const row = notebookCreateEl(doc, "label", "bob-album-schema-control");
  const label = notebookCreateEl(doc, "span", "bob-album-schema-control-label");
  notebookSetText(label, labelText);
  row.appendChild(label);
  // bob-text: literal album schema field values (text, number, checkbox, and list)
  let input;
  if (type === "textarea") {
    // bob-text: literal album schema list field
    input = notebookCreateEl(doc, "textarea", "bob-album-schema-input");
  } else if (type === "select") {
    input = notebookCreateEl(doc, "select", "bob-album-schema-input");
  } else {
    // bob-text: literal album schema text, numeric, and non-text controls
    input = notebookCreateEl(doc, "input", "bob-album-schema-input");
    input.setAttribute("type", type);
  }
  input.setAttribute("data-schema-input", name);
  input.setAttribute("aria-label", labelText);
  if (type === "checkbox") {
    input.checked = value === true;
  } else {
    input.value = value == null ? "" : String(value);
  }
  if (options.required) input.setAttribute("required", "");
  if (options.step) input.setAttribute("step", options.step);
  if (options.disabled) input.disabled = true;
  row.appendChild(input);
  host.appendChild(row);
  return input;
}

function albumSchemaStageAction(doc, host, text, action, className = "") {
  const button = notebookCreateEl(doc, "button", `bob-album-schema-action ${className}`.trim());
  button.setAttribute("type", "button");
  button.setAttribute("data-schema-action", action);
  button.setAttribute("aria-label", text);
  notebookSetText(button, text);
  host.appendChild(button);
  return button;
}

function albumSchemaChoiceEmojiField(doc, host, captionText, labelName, labelValue, emojiName, emojiValue, emojiOptions = {}, options = {}) {
  const field = notebookCreateEl(doc, "div", `bob-album-schema-choice-emoji-field${options.initial ? " is-initial" : ""}`);
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-emoji-label");
  notebookSetText(caption, captionText);
  const fused = notebookCreateEl(doc, "div", "bob-emoji-slot-fused");
  // bob-text: literal album choice label
  const labelInput = notebookCreateEl(doc, "input", "bob-album-schema-input bob-emoji-slot-label");
  labelInput.setAttribute("type", "text");
  labelInput.setAttribute("data-schema-input", labelName);
  labelInput.setAttribute("aria-label", `${captionText} label`);
  labelInput.setAttribute("placeholder", "Choice label");
  labelInput.value = labelValue == null ? "" : String(labelValue);
  if (options.required) labelInput.setAttribute("required", "");
  if (options.disabled) labelInput.disabled = true;
  fused.appendChild(labelInput);
  albumSchemaEmojiSlotControl(doc, fused, `${captionText} emoji`, emojiName, emojiValue, labelInput, {
    ...emojiOptions,
    inputName: emojiName,
  }, { disabled: options.disabled, fused: true });
  field.appendChild(caption);
  field.appendChild(fused);
  host.appendChild(field);
  return { field, labelInput };
}

function albumSchemaAddInitialChoiceRow(doc, host, index, draft = {}, options = {}) {
  const row = notebookCreateEl(doc, "div", "bob-album-schema-initial-choice");
  row.setAttribute("data-choice-index", String(index));
  const emojiOptions = options.emojiSlot || {};
  albumSchemaChoiceEmojiField(doc, row, `Choice ${index + 1}`, `choiceLabel${index}`, draft.label || "", `choiceEmoji${index}`, draft.emoji || "", {
    ...emojiOptions,
    inputName: `choiceEmoji${index}`,
    getSiblings: () => emojiOptions.getInitialChoiceSiblings?.(index) || [],
  }, { disabled: options.disabled, initial: true });
  if (options.descriptions && options.descriptions.capable === true) {
    albumSchemaDescriptionInput(doc, row, {
      name: `choiceDescription${index}`,
      value: draft.description || "",
      placeholder: options.descriptions.placeholder
        || "What makes this choice? One sentence.",
      required: true,
      touched: Boolean(options.descriptions.touched?.[`choiceDescription${index}`]),
      noun: options.descriptions.noun || "",
      nearby: null,
      disabled: options.disabled,
    });
  }
  const remove = albumSchemaStageAction(doc, row, `Remove choice ${index + 1}`, `remove-initial-choice:${index}`, "is-quiet");
  if (options.disabled) remove.disabled = true;
  host.appendChild(row);
  return row;
}

// Description input for Schema Card stages: a two-row soft-line field
// (Enter saves, newlines fold away) with a quiet counter, Nearby sibling
// context, and the required-on-add inline error. Rendered only when the
// report advertises the matching descriptions capability.
function albumSchemaDescriptionInput(doc, host, config = {}) {
  const name = String(config.name || "choiceDescription");
  const wrap = notebookCreateEl(doc, "div", "bob-album-schema-description-field");
  wrap.setAttribute("data-description-field", name);
  const caption = notebookCreateEl(doc, "span", "bob-album-schema-description-label");
  notebookSetText(caption, config.caption || "Description");
  wrap.appendChild(caption);
  // bob-text: literal album choice description draft.
  const input = notebookCreateEl(doc, "textarea", "bob-album-schema-input bob-album-schema-description-input bob-soft-line");
  input.setAttribute("data-schema-input", name);
  input.setAttribute("aria-label", config.ariaLabel || "Choice description");
  if (config.placeholder) {
    try { input.setAttribute("placeholder", String(config.placeholder)); } catch (_) {}
  }
  try { input.setAttribute("rows", "2"); } catch (_) {}
  input.value = config.value == null ? "" : String(config.value);
  if (config.disabled) input.disabled = true;
  try {
    if (typeof bobSoftLineAttach === "function") bobSoftLineAttach(input);
  } catch (_) {}
  try {
    if (typeof bobSoftLineAutosize === "function") bobSoftLineAutosize(input);
  } catch (_) {}
  wrap.appendChild(input);
  const meta = notebookCreateEl(doc, "div", "bob-album-schema-description-meta");
  meta.setAttribute("data-description-meta", name);
  const counter = notebookCreateEl(doc, "span", "bob-album-schema-description-counter");
  counter.setAttribute("data-description-counter", name);
  meta.appendChild(counter);
  const warning = notebookCreateEl(doc, "span", "bob-album-schema-description-warning");
  warning.setAttribute("data-description-warning", name);
  meta.appendChild(warning);
  wrap.appendChild(meta);
  const nearby = config.nearby || null;
  if ((nearby && (nearby.prev || nearby.next)) && typeof albumSchemaDescriptionNearbyEl === "function") {
    const context = albumSchemaDescriptionNearbyEl(doc, nearby);
    if (context) wrap.appendChild(context);
  }
  const error = notebookCreateEl(doc, "p", "bob-album-schema-description-error");
  error.setAttribute("data-description-error", name);
  error.setAttribute("role", "alert");
  wrap.appendChild(error);
  host.appendChild(wrap);
  albumSchemaRefreshDescriptionField(wrap, {
    value: input.value,
    required: config.required === true,
    touched: config.touched === true,
    noun: config.noun || "",
    label: config.label || "",
    subject: config.subject || "",
  });
  return { wrap, input, meta, counter, warning, error };
}

function albumSchemaDescriptionNearbyEl(doc, nearby) {
  try {
    const context = notebookCreateEl(doc, "div", "bob-album-schema-description-nearby");
    const paint = (word, sibling) => {
      if (!sibling) return;
      const line = notebookCreateEl(doc, "p", "bob-album-schema-description-neighbor");
      const head = `${word} · ${sibling.label || ""}`;
      const tail = sibling.description ? ` — ${sibling.description}` : "";
      notebookSetText(line, `${head}${tail}`);
      context.appendChild(line);
    };
    paint("Nearby", nearby.prev);
    paint("Nearby", nearby.next);
    if (!context.children || context.children.length === 0) return null;
    return context;
  } catch (_) {
    return null;
  }
}

// Recompute one Description field's counter, warning, and inline error
// from the current value without rebuilding the stage (focus stays put).
function albumSchemaRefreshDescriptionField(wrap, state = {}) {
  try {
    if (!wrap || !wrap.querySelector) return;
    const name = wrap.getAttribute?.("data-description-field") || "";
    const counter = wrap.querySelector(`[data-description-counter="${name}"]`);
    const warning = wrap.querySelector(`[data-description-warning="${name}"]`);
    const error = wrap.querySelector(`[data-description-error="${name}"]`);
    const input = wrap.querySelector?.("[data-schema-input]");
    if (state.placeholder != null && input) {
      try { input.setAttribute("placeholder", String(state.placeholder)); } catch (_) {}
    }
    const info = typeof albumSchemaDescriptionCounter === "function"
      ? albumSchemaDescriptionCounter(state.value)
      : { length: String(state.value || "").length, tone: "" };
    if (counter) {
      notebookSetText(counter, `${info.length}/100`);
      const cls = `bob-album-schema-description-counter${info.tone ? ` ${info.tone}` : ""}`;
      try { counter.setAttribute("class", cls); } catch (_) {}
    }
    const warningText = typeof albumSchemaDescriptionWarning === "function"
      ? albumSchemaDescriptionWarning(state.value)
      : "";
    if (warning) {
      notebookSetText(warning, warningText);
      if (warningText) warning.removeAttribute?.("hidden");
      else warning.setAttribute?.("hidden", "");
    }
    const message = typeof albumSchemaDescriptionError === "function"
      ? albumSchemaDescriptionError(state.value, {
        required: state.required === true,
        touched: state.touched === true,
        noun: state.noun || "",
        label: state.label || "",
        subject: state.subject || "",
      })
      : "";
    if (error) {
      notebookSetText(error, message);
      if (message) error.removeAttribute?.("hidden");
      else error.setAttribute?.("hidden", "");
    }
  } catch (_) {}
}

// Refresh every Description field under a painted stage from the latest
// draft values (called on each keystroke and after session paints).
function albumSchemaRefreshDescriptionStage(host, stage, model, values = {}, touched = {}) {
  try {
    if (!host || !host.querySelectorAll || !stage) return;
    const choiceCapable = typeof albumSchemaDescriptionsCapable === "function"
      ? albumSchemaDescriptionsCapable(model)
      : false;
    const fieldCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
      ? albumSchemaFieldDescriptionsCapable(model)
      : false;
    if (!choiceCapable && !fieldCapable) return;
    const noun = String(model?.noun || "");
    const fields = host.querySelectorAll("[data-description-field]") || [];
    const kindName = String(values.newFieldKind || "text");
    const fieldLabel = String(values.newFieldLabel || values.fieldLabel || "");
    for (const wrap of Array.from(fields)) {
      const name = wrap.getAttribute?.("data-description-field") || "";
      const initial = /^choiceDescription(\d+)$/.exec(name);
      const isFieldDescription = name === "fieldDescription";
      const required = stage.kind === "choice-add"
        || (stage.kind === "field-add" && (initial != null || (isFieldDescription && fieldCapable)));
      const placeholder = isFieldDescription && typeof albumSchemaFieldDescriptionPlaceholder === "function"
        ? albumSchemaFieldDescriptionPlaceholder(
          stage.kind === "field-add" ? kindName : (stage.kind === "field"
            ? String(albumSchemaTargetByKey(model, stage.targetKey)?.field?.kind || "text")
            : kindName),
          noun,
          fieldLabel,
        )
        : undefined;
      albumSchemaRefreshDescriptionField(wrap, {
        value: Object.prototype.hasOwnProperty.call(values, name) ? values[name] : "",
        required,
        touched: touched[name] === true,
        noun,
        label: isFieldDescription ? fieldLabel : "",
        subject: isFieldDescription ? "field" : "",
        placeholder,
      });
    }
  } catch (_) {}
}

function albumSchemaStageBuildEl(stage, model, options, doc) {
  if (!stage || !doc) return null;
  const panel = notebookCreateEl(doc, "section", "bob-album-schema-stage");
  panel.setAttribute("data-schema-stage", stage.kind);
  panel.setAttribute("aria-labelledby", "bob-album-schema-stage-title");
  const title = notebookCreateEl(doc, "h3", "bob-album-schema-stage-title");
  title.setAttribute("id", "bob-album-schema-stage-title");
  const target = albumSchemaTargetByKey(model, stage.targetKey);
  const values = options?.stageDraft?.values || {};
  const read = (name, fallback) => Object.prototype.hasOwnProperty.call(values, name) ? values[name] : fallback;
  const locked = options?.stageLocked === true;
  const heading = stage.kind === "album" ? "Edit album details"
    : stage.kind === "field" ? `Edit ${target?.field?.label || "field"}`
      : stage.kind === "field-add" ? "Add field"
        : stage.kind === "choice" ? `Edit ${target?.choice?.label || "choice"}`
          : "Add choice";
  notebookSetText(title, heading);
  panel.appendChild(title);

  if (stage.kind === "album") {
    const identity = notebookCreateEl(doc, "p", "bob-album-schema-identity-note");
    notebookSetText(identity, `Record type ${model.noun || ""} needs a migration (not yet supported). y opens YAML; renaming keys or values there orphans existing record values.`);
    panel.appendChild(identity);
    albumSchemaControl(doc, panel, "Use explicit album label", "checkbox", "useLabel", read("useLabel", model.storedLabel != null), { disabled: locked });
    albumSchemaControl(doc, panel, "Album label", "text", "albumLabel", read("albumLabel", model.storedLabel || ""), { disabled: locked });
    albumSchemaControl(doc, panel, "Use explicit plural", "checkbox", "usePlural", read("usePlural", model.storedPlural != null), { disabled: locked });
    albumSchemaControl(doc, panel, "Plural", "text", "albumPlural", read("albumPlural", model.storedPlural || ""), { disabled: locked });
    albumSchemaControl(doc, panel, "Dated notes", "checkbox", "datedNotes", read("datedNotes", model.datedNotes === true), { disabled: locked });
  } else if (stage.kind === "field") {
    const field = target?.field || {};
    const identity = notebookCreateEl(doc, "p", "bob-album-schema-identity-note");
    notebookSetText(identity, `Stored key ${field.key} and kind ${field.kind || "text"} need a migration (not yet supported). y opens YAML; renaming keys or values there orphans existing record values.`);
    panel.appendChild(identity);
    albumSchemaControl(doc, panel, "Field label", "text", "fieldLabel", read("fieldLabel", field.label || ""), { disabled: locked });
    if (field.key !== "status") {
      albumSchemaControl(doc, panel, "Use a default", "checkbox", "defaultPresent", read("defaultPresent", field.defaultPresent === true), { disabled: locked });
      const defaultValue = Array.isArray(field.default) ? JSON.stringify(field.default) : field.default;
      albumSchemaControl(doc, panel, "Default value (JSON list for list fields)",
        field.list ? "textarea" : typeof field.default === "boolean" ? "checkbox" : field.kind === "number" ? "number" : "text",
        "fieldDefault", read("fieldDefault", field.defaultPresent ? defaultValue : ""), { step: field.kind === "number" ? "any" : "", disabled: locked });
      const unsetDefault = albumSchemaStageAction(doc, panel, "Unset default", "unset-default", "is-quiet");
      if (locked) unsetDefault.disabled = true;
    }
    if (field.kind === "number") {
      albumSchemaControl(doc, panel, "Minimum", "number", "fieldMin", read("fieldMin", field.min == null ? "" : field.min), { step: "any", disabled: locked });
      albumSchemaControl(doc, panel, "Maximum", "number", "fieldMax", read("fieldMax", field.max == null ? "" : field.max), { step: "any", disabled: locked });
    }
    if (field.kind === "choices" && model?.trackNumbersCapable === true) {
      albumSchemaControl(doc, panel, "Number track sections", "checkbox", "fieldNumbered", read("fieldNumbered", field.numbered === true), { disabled: locked });
      const numberedNote = notebookCreateEl(doc, "p", "bob-album-schema-numbered-note");
      notebookSetText(numberedNote, "Section numbers follow title order unless this field also groups the walk.");
      panel.appendChild(numberedNote);
    }
    const fieldRuleCapable = (typeof albumSchemaDescriptionsCapable === "function"
        && albumSchemaDescriptionsCapable(model))
      || (typeof albumSchemaFieldDescriptionsCapable === "function"
        && albumSchemaFieldDescriptionsCapable(model));
    if (fieldRuleCapable) {
      const rule = typeof albumSchemaFieldDescription === "function"
        ? albumSchemaFieldDescription(field) || ""
        : (typeof field.description === "string" ? field.description : "");
      const kindName = String(field.kind || "text");
      albumSchemaDescriptionInput(doc, panel, {
        name: "fieldDescription",
        value: read("fieldDescription", rule),
        caption: "Description",
        ariaLabel: "Field description",
        placeholder: typeof albumSchemaFieldDescriptionPlaceholder === "function"
          ? albumSchemaFieldDescriptionPlaceholder(kindName, model?.noun, field.label)
          : "",
        required: false,
        touched: Boolean(options?.stageDraft?.descriptionTouched?.fieldDescription),
        noun: String(model?.noun || ""),
        label: String(field.label || ""),
        subject: "field",
        nearby: null,
        disabled: locked,
      });
    }
  } else if (stage.kind === "field-add") {
    albumSchemaControl(doc, panel, "Field label", "text", "newFieldLabel", read("newFieldLabel", ""), { required: true, disabled: locked });
    const kind = albumSchemaControl(doc, panel, "Field kind", "select", "newFieldKind", read("newFieldKind", "text"), { disabled: locked });
    // `select` uses the same element path as a normal input so the card
    // works with the small DOM harness and Obsidian's native controls.
    for (const value of ["text", "choices", "date", "link", "url", "number"]) {
      const option = notebookCreateEl(doc, "option", "");
      option.setAttribute("value", value);
      notebookSetText(option, value);
      kind.appendChild(option);
    }
    kind.value = read("newFieldKind", "text");
    const fieldDescriptionsCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
      && albumSchemaFieldDescriptionsCapable(model);
    if (fieldDescriptionsCapable) {
      const kindName = String(read("newFieldKind", "text") || "text");
      const fieldLabel = String(read("newFieldLabel", "") || "");
      albumSchemaDescriptionInput(doc, panel, {
        name: "fieldDescription",
        value: read("fieldDescription", ""),
        caption: "Description",
        ariaLabel: "Field description",
        placeholder: typeof albumSchemaFieldDescriptionPlaceholder === "function"
          ? albumSchemaFieldDescriptionPlaceholder(kindName, model?.noun, fieldLabel)
          : "",
        required: true,
        touched: Boolean(options?.stageDraft?.descriptionTouched?.fieldDescription),
        noun: String(model?.noun || ""),
        label: fieldLabel,
        subject: "field",
        nearby: null,
        disabled: locked,
      });
    }
    albumSchemaControl(doc, panel, "List field", "checkbox", "newFieldList", read("newFieldList", false), { disabled: locked });
    albumSchemaControl(doc, panel, "Suggest existing values", "checkbox", "newFieldSuggest", read("newFieldSuggest", false), { disabled: locked });
    if (String(read("newFieldKind", "text") || "text") === "choices") {
      const choices = notebookCreateEl(doc, "div", "bob-album-schema-initial-choices");
      choices.setAttribute("data-schema-initial-choices", "");
      const initialChoices = Array.isArray(options?.stageDraft?.initialChoices) ? options.stageDraft.initialChoices : [{ label: "", emoji: "" }];
      const descriptionsCapable = typeof albumSchemaDescriptionsCapable === "function" && albumSchemaDescriptionsCapable(model);
      initialChoices.forEach((choice, index) => albumSchemaAddInitialChoiceRow(doc, choices, index, choice, {
        disabled: locked,
        emojiSlot: options?.emojiSlot,
        descriptions: descriptionsCapable ? {
          capable: true,
          noun: String(model?.noun || ""),
          touched: options?.stageDraft?.descriptionTouched || {},
          placeholder: typeof albumSchemaDescriptionPlaceholder === "function"
            ? albumSchemaDescriptionPlaceholder(model?.noun, read(`choiceLabel${index}`, choice.label || ""))
            : "",
        } : null,
      }));
      panel.appendChild(choices);
      const addChoice = albumSchemaStageAction(doc, panel, "Add initial choice", "add-initial-choice", "is-quiet");
      if (locked) addChoice.disabled = true;
    }
  } else if (stage.kind === "choice" || stage.kind === "choice-add") {
    const value = target?.choice || {};
    if (stage.kind === "choice") {
      const identity = notebookCreateEl(doc, "p", "bob-album-schema-identity-note");
      notebookSetText(identity, `Stored choice value ${value.value} needs a migration (not yet supported). y opens YAML; renaming keys or values there orphans existing record values.`);
      panel.appendChild(identity);
    }
    const parts = albumSchemaChoiceParts(value.label);
    const siblings = stage.kind === "choice" && target?.field
      ? (target.field.choices || []).filter((choice) => choice.value !== target.choice?.value).map((choice) => {
        const sibling = albumSchemaChoiceParts(choice.label);
        return { emoji: sibling.emoji, label: sibling.label };
      })
      : target?.field ? (target.field.choices || []).map((choice) => {
        const sibling = albumSchemaChoiceParts(choice.label);
        return { emoji: sibling.emoji, label: sibling.label };
      }) : [];
    albumSchemaChoiceEmojiField(doc, panel, "Choice", "choiceLabel", read("choiceLabel", stage.kind === "choice" ? parts.label : ""), "choiceEmoji", read("choiceEmoji", stage.kind === "choice" ? parts.emoji : ""), {
      ...(options?.emojiSlot || {}),
      inputName: "choiceEmoji",
      getSiblings: () => siblings,
    }, { disabled: locked, required: true });
    if (typeof albumSchemaDescriptionsCapable === "function" && albumSchemaDescriptionsCapable(model)) {
      const current = typeof albumSchemaChoiceDescription === "function"
        ? albumSchemaChoiceDescription(target?.choice) || ""
        : (typeof value.description === "string" ? value.description : "");
      const nearby = stage.kind === "choice" && target?.field
        && typeof albumSchemaNearbyChoices === "function"
        ? albumSchemaNearbyChoices(target.field, target.choice?.value)
        : null;
      const labelForPlaceholder = stage.kind === "choice"
        ? parts.label
        : read("choiceLabel", "");
      albumSchemaDescriptionInput(doc, panel, {
        name: "choiceDescription",
        value: read("choiceDescription", current),
        caption: "Description",
        ariaLabel: "Choice description",
        placeholder: typeof albumSchemaDescriptionPlaceholder === "function"
          ? albumSchemaDescriptionPlaceholder(model?.noun, labelForPlaceholder)
          : "",
        required: stage.kind === "choice-add",
        touched: Boolean(options?.stageDraft?.descriptionTouched?.choiceDescription),
        noun: String(model?.noun || ""),
        nearby,
        disabled: locked,
      });
    }
  }

  const buttons = notebookCreateEl(doc, "div", "bob-album-schema-stage-actions");
  buttons.setAttribute("data-schema-region", "stage-status");
  const save = albumSchemaStageAction(doc, buttons, "Save ⏎", "apply", "is-primary");
  save.setAttribute("data-schema-action", "apply");
  const cancel = albumSchemaStageAction(doc, buttons, "Cancel esc", "cancel-stage");
  if (locked) { save.disabled = true; cancel.disabled = true; }
  else save.disabled = options?.state?.canApply !== true && options?.enterLatched !== true;
  panel.appendChild(buttons);
  return panel;
}

function albumSchemaTypedDefault(text, field, checked = false) {
  if (typeof field?.default === "boolean") return checked === true;
  if (field?.list) {
    try { return JSON.parse(String(text)); } catch (_) { return String(text); }
  }
  if (field?.kind === "number") {
    return String(text) === "" ? Number.NaN : Number(text);
  }
  return String(text);
}

function albumSchemaSameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
