// The Prose row of the album card and its editor. `b`, or Enter on the row,
// opens one stage for the note, the section field, and the headings set by
// hand. Every edit is a `prose.set` dry run first, so the stage shows what bob
// would add before Enter saves it. While bound, what the beats stand on wears
// a lock; bob still decides every removal.

function schemaProseHeldText(prose) {
  return `Bob can't use this binding to “${prose.title}” yet, so the album works as an unbound one.`;
}

function schemaProsePaintText(doc, host, className, text) {
  if (!text) return null;
  const node = notebookCreateEl(doc, "span", className);
  notebookSetText(node, text);
  host.appendChild(node);
  return node;
}

function schemaProsePaintHeld(doc, host, prose) {
  if (prose.ready) return;
  schemaProsePaintText(doc, host, "bob-album-schema-prose-held", "⚠ held").setAttribute("title", schemaProseHeldText(prose));
}

// The editor's row, first in the body of a bound album.
function schemaProsePaintRow(doc, host, model, { editable = false, selectedKey = "" } = {}) {
  const prose = model?.prose;
  if (!prose) return null;
  const detail = schemaProseDetailText(model);
  const progress = schemaProseProgressText(model);
  const current = selectedKey === "prose";
  let row;
  if (editable) {
    row = albumSchemaCardButton(doc, host, "", {
      targetKey: "prose",
      className: "bob-album-schema-prose",
      ariaLabel: ["Prose", `feeds ${prose.title}`, prose.ready ? "" : "held", detail, progress].filter(Boolean).join(", "),
      current,
    });
  } else {
    row = notebookCreateEl(doc, "div", `bob-album-schema-prose${current ? " is-selected" : ""}`);
    host.appendChild(row);
  }
  const main = notebookCreateEl(doc, "span", "bob-album-schema-prose-main");
  row.appendChild(main);
  schemaProsePaintText(doc, main, "bob-album-schema-label", "Prose");
  schemaProsePaintText(doc, main, "bob-album-schema-prose-note", prose.title);
  schemaProsePaintHeld(doc, main, prose);
  schemaProsePaintText(doc, main, "bob-album-schema-prose-detail", detail);
  schemaProsePaintText(doc, row, "bob-album-schema-filled", progress);
  return row;
}

// The same row in the album card's Schema cabinet, where the note is a link.
function schemaProsePaintFoldRow(doc, model, options) {
  const prose = model?.prose;
  if (!prose) return null;
  const row = notebookCreateEl(doc, "div", "bob-album-schema-prose");
  schemaProsePaintText(doc, row, "bob-album-schema-label", "Prose");
  const open = options?.handlers?.openPath;
  if (prose.note && typeof open === "function") {
    const link = notebookCreateEl(doc, "a", "bob-album-schema-prose-note internal-link");
    link.setAttribute("href", prose.note);
    link.setAttribute("data-href", prose.note);
    link.setAttribute("data-album-header-focus", "prose");
    notebookSetText(link, prose.title);
    link.addEventListener("click", (event) => {
      event.preventDefault?.();
      open(prose.note, event);
    });
    row.appendChild(link);
  } else {
    schemaProsePaintText(doc, row, "bob-album-schema-prose-note", prose.title);
  }
  schemaProsePaintHeld(doc, row, prose);
  const detail = [schemaProseDetailText(model), schemaProseProgressText(model)].filter(Boolean).join(" · ");
  schemaProsePaintText(doc, row, "bob-album-schema-prose-detail", detail);
  return row;
}

function schemaProsePaintLock(doc, host, target, title, noun) {
  if (!title) return;
  const lock = schemaProsePaintText(doc, host, "bob-album-schema-lock", "🔒");
  lock.setAttribute("title", schemaProseLockText(title, noun));
  lock.setAttribute("aria-hidden", "true");
  target.setAttribute("aria-label", `${target.getAttribute("aria-label") || ""}, locked by ${title}`);
}

// --- The stage -------------------------------------------------------------

function schemaProseApp(modal) {
  return modal?.schemaPlugin?.app || modal?.app || null;
}

// Hand-set headings belong to one section field, so a new field starts clean.
function schemaProseSeedHeadings(model, values) {
  for (const name of Object.keys(values)) if (name.startsWith("proseHeading:")) delete values[name];
  if (model?.prose?.sectionField !== values.proseSectionField) return;
  for (const item of model.prose.exceptions) values[`proseHeading:${item.value}`] = item.heading;
}

function schemaProseStageDraft(stage, modal) {
  const model = modal.schemaModel;
  const fields = schemaProseSectionFields(model);
  const wanted = model.prose?.sectionField || SCHEMA_PROSE_SECTION_FIELD;
  const values = {
    proseNote: model.prose?.note || "",
    proseSectionField: (fields.find((field) => field.key === wanted) || fields[0])?.key || "",
  };
  schemaProseSeedHeadings(model, values);
  return {
    values,
    unbind: stage.unbind === true,
    notes: schemaProseNotes(schemaProseApp(modal), modal.schemaPlugin?.albumReportState?.()?.report, model),
    initialChoices: null,
    focusName: "proseNote",
    selectionStart: null,
    selectionEnd: null,
    selectionDirection: "none",
  };
}

// A heading set by hand names one note's words. On another note only the
// opening and the headings it also has carry over.
function schemaProseKeepHeadings(app, model, values) {
  schemaProseSeedHeadings(model, values);
  if (values.proseNote === model?.prose?.note) return;
  const headings = schemaProseHeadings(app, values.proseNote);
  if (!headings) return;
  const words = new Set(headings.map((heading) => heading.words));
  for (const [name, heading] of Object.entries(values)) {
    if (name.startsWith("proseHeading:") && heading !== SCHEMA_PROSE_OPENING
      && !words.has(beatsHeadingWords(heading))) delete values[name];
  }
}

function schemaProseReadDraft(modal) {
  const draft = modal.stageDraft;
  const values = draft.values;
  const field = schemaProseSectionFields(modal.schemaModel).find((item) => item.key === values.proseSectionField);
  return {
    unbind: draft.unbind === true,
    note: values.proseNote || "",
    sectionField: field?.key || "",
    headings: new Map((field?.choices || [])
      .map((choice) => [choice.value, String(values[`proseHeading:${choice.value}`] || "")])),
  };
}

function schemaProseSelect(doc, host, label, name, value, choices, disabled) {
  const select = albumSchemaControl(doc, host, label, "select", name, value, { disabled });
  for (const choice of choices) {
    const option = notebookCreateEl(doc, "option", "");
    option.setAttribute("value", choice.value);
    notebookSetText(option, choice.text);
    if (choice.disabled) option.disabled = true;
    select.appendChild(option);
  }
  select.value = value;
  return select;
}

function schemaProseNoteOptions(notes, selected) {
  const options = selected ? [] : [{ value: "", text: "Pick a prose note…" }];
  const titles = notes.map((note) => note.title);
  for (const note of notes) {
    const twin = titles.filter((title) => title === note.title).length > 1 ? ` (${note.path})` : "";
    options.push({
      value: note.path,
      text: `${note.title}${twin}${note.owner ? ` — already fed by ${note.owner}` : ""}`,
      disabled: Boolean(note.owner),
    });
  }
  return options;
}

// "Leave unmatched", the opening, then every heading, indented as in the note.
// A stored heading keeps its own spelling, so reopening changes nothing.
function schemaProseHeadingOptions(section, picked, headings) {
  const words = beatsHeadingWords(picked);
  const top = Math.min(...headings.map((heading) => heading.level));
  const options = [
    { value: "", text: section.heading ? `Its own heading: ${section.heading}` : "Leave unmatched" },
    { value: SCHEMA_PROSE_OPENING, text: "The opening, before the first heading" },
    ...headings.map((heading) => ({
      value: picked && picked !== SCHEMA_PROSE_OPENING && heading.words === words
        ? picked : schemaProseHeadingValue(heading.text),
      text: `${" ".repeat(heading.level - top)}${beatsText(heading.text) || heading.text}`,
    })),
  ];
  if (picked && !options.some((option) => option.value === picked)) {
    options.push({ value: picked, text: `“${picked}” — not in this note` });
  }
  return options;
}

function schemaProsePaintNote(doc, panel, text) {
  const note = notebookCreateEl(doc, "p", "bob-album-schema-identity-note");
  notebookSetText(note, text);
  panel.appendChild(note);
}

// `3 of 5 sections match a heading by name, and 1 is set by hand. …`
function schemaProseMatchText(sections, draft) {
  const byHand = sections.filter((section) => draft.headings.get(section.value)).length;
  const byName = sections.filter((section) => section.heading && !draft.headings.get(section.value)).length;
  const total = `${sections.length} ${sections.length === 1 ? "section" : "sections"}`;
  if (byName === sections.length) return `All ${total} match a heading by name.`;
  const hand = byHand ? `, and ${byHand} ${byHand === 1 ? "is" : "are"} set by hand` : "";
  return `${byName} of ${total} match a heading by name${hand}.${
    byName + byHand < sections.length ? " An unmatched section still holds its beats." : ""}`;
}

function schemaProsePaintHeadings(doc, panel, model, draft, modal, locked) {
  if (!draft.note) return;
  const known = schemaProseHeadings(schemaProseApp(modal), draft.note);
  const headings = known || [];
  const sections = schemaProseSections(model, draft.sectionField, draft.note, headings);
  const stored = new Set(model.prose?.sectionField === draft.sectionField
    ? model.prose.exceptions.map((item) => item.value) : []);
  const rows = sections.filter((section) => stored.has(section.value) || draft.headings.get(section.value)
    || (!section.heading && headings.length > 0));
  if (rows.length) {
    const group = notebookCreateEl(doc, "div", "bob-album-schema-prose-headings");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Headings set by hand");
    for (const section of rows) {
      const picked = draft.headings.get(section.value);
      schemaProseSelect(doc, group, section.label, `proseHeading:${section.value}`, picked,
        schemaProseHeadingOptions(section, picked, headings), locked);
    }
    panel.appendChild(group);
  }
  schemaProsePaintNote(doc, panel, known === null
    ? "Obsidian hasn't read this note's headings yet. Save now and set any odd ones later."
    : headings.length === 0
      ? "This note has no headings yet. A section matches once its heading has the same words."
      : schemaProseMatchText(sections, draft));
}

function schemaProseBuildStage(stage, model, options, doc) {
  const modal = options?.modal;
  if (!modal?.stageDraft || !doc) return null;
  const prose = model.prose;
  const locked = options.stageLocked === true;
  const draft = schemaProseReadDraft(modal);
  const panel = notebookCreateEl(doc, "section", "bob-album-schema-stage");
  panel.setAttribute("data-schema-stage", stage.kind);
  panel.setAttribute("aria-labelledby", "bob-album-schema-stage-title");
  panel.setAttribute("tabindex", "-1");
  const title = notebookCreateEl(doc, "h3", "bob-album-schema-stage-title");
  title.setAttribute("id", "bob-album-schema-stage-title");
  notebookSetText(title, draft.unbind ? `Unbind from ${prose?.title || "the note"}`
    : prose ? "Edit prose binding" : "Bind to a prose note");
  panel.appendChild(title);

  let savable = true;
  if (draft.unbind) {
    schemaProsePaintNote(doc, panel, "This removes the binding and its locks. Every field, choice, and record value stays.");
  } else if (!draft.sectionField) {
    savable = false;
    schemaProsePaintNote(doc, panel, "This album needs a Choices field, with one value per record, for the note's sections. Press Esc, then a to add one.");
  } else if (!modal.stageDraft.notes.length) {
    savable = false;
    schemaProsePaintNote(doc, panel, "There is no prose note to bind yet.");
  } else {
    if (prose && !prose.ready) schemaProsePaintNote(doc, panel, schemaProseHeldText(prose));
    else if (!prose) {
      schemaProsePaintNote(doc, panel, "Each record becomes a beat of the note. Bob adds the fields it needs and never writes to the note.");
    }
    schemaProseSelect(doc, panel, "Prose note", "proseNote", draft.note,
      schemaProseNoteOptions(modal.stageDraft.notes, draft.note), locked);
    schemaProseSelect(doc, panel, "Sections from", "proseSectionField", draft.sectionField,
      schemaProseSectionFields(model).map((field) => ({ value: field.key, text: field.label })), locked);
    schemaProsePaintHeadings(doc, panel, model, draft, modal, locked);
  }

  const buttons = notebookCreateEl(doc, "div", "bob-album-schema-stage-actions");
  buttons.setAttribute("data-schema-region", "stage-status");
  // What bob would add, filled by each dry run. It shares the pinned footer,
  // so it stays in view beside the button that adds it.
  const added = notebookCreateEl(doc, "div", "bob-album-schema-prose-added");
  added.setAttribute("aria-live", "polite");
  buttons.appendChild(added);
  if (savable) albumSchemaStageAction(doc, buttons, "Save ⏎", "apply", "is-primary");
  albumSchemaStageAction(doc, buttons, "Cancel esc", "cancel-stage");
  if (prose && !draft.unbind) albumSchemaStageAction(doc, buttons, "Unbind…", "prose-unbind", "is-quiet").disabled = locked;
  panel.appendChild(buttons);
  return panel;
}

albumSchemaRegisterStageHandler("prose", {
  draft: schemaProseStageDraft,
  build: schemaProseBuildStage,
  op(_stage, modal) {
    const draft = schemaProseReadDraft(modal);
    return schemaProseOp(modal.schemaModel, draft, draft.note ? schemaProseLink(schemaProseApp(modal), draft.note) : "");
  },
  // Every pick changes what the rest of the stage says, so repaint it.
  input(event, modal) {
    const input = event?.target;
    const name = input?.getAttribute?.("data-schema-input") || "";
    if (!name.startsWith("prose")) return false;
    const values = modal.stageDraft.values;
    const value = String(input.value ?? "");
    if (modal.sessionState?.status === "applying" || values[name] === value) return true;
    values[name] = value;
    if (!name.startsWith("proseHeading:")) schemaProseKeepHeadings(schemaProseApp(modal), modal.schemaModel, values);
    modal.schemaStageRememberFocus(input);
    modal.schemaClearEnterLatch();
    albumSchemaParentForceStage(modal);
    modal.schemaQueueStagePreview(false);
    return true;
  },
});

// --- Refusals --------------------------------------------------------------

// Plain words for the two refusals only a binding causes; anything else keeps
// bob's own sentence.
function schemaProseRefusal(state, model) {
  const refusal = state?.refusal;
  if (refusal?.code === "prose_contract_locked" && refusal.field && model?.prose) {
    const field = (model.fields || []).find((item) => item.key === refusal.field);
    const choice = field?.choices.find((item) => item.value === refusal.choice);
    const name = choice ? `${choice.label} on ${field.label}` : field?.label || refusal.field;
    return {
      ...refusal,
      message: `🔒 ${name} is locked by “${model.prose.title}”.`,
      hint: "Unbind the album first. Every field, choice, and record value stays.",
    };
  }
  if (refusal?.code === "envelope_unknown_op" && (state.draftOps || []).some((op) => op?.op === "prose.set")) {
    return { ...refusal, hint: "This bob can't bind an album yet. Update bob-cli, then try again." };
  }
  return null;
}

// --- Card wiring -----------------------------------------------------------

Object.assign(AlbumSchemaCardModal.prototype, {
  // Opens the binding's stage. A held or incomplete binding previews its fix
  // at once; a healthy one waits for a change.
  schemaOpenProse({ unbind = false } = {}) {
    if (!schemaProseCapable(this.schemaModel)) return false;
    if (this.stage?.kind === "prose") {
      if (!unbind || this.sessionState?.status === "applying") return false;
      this.stageDraft.unbind = true;
      albumSchemaParentForceStage(this);
      this.contentEl?.querySelector?.('[data-schema-stage="prose"]')?.focus?.({ preventScroll: true });
    } else if (!this.schemaStage("prose", "prose", null, { unbind: unbind && Boolean(this.schemaModel.prose) })) {
      return false;
    }
    this.schemaQueueStagePreview(true);
    return true;
  },

  async schemaProseJump() {
    const file = this.schemaPlugin?.app?.vault?.getAbstractFileByPath?.(this.schemaSourcePath);
    const text = file ? await this.schemaPlugin.app.vault.cachedRead(file) : "";
    const line = text.split(/\r?\n/).findIndex((row) => /^prose\s*:/.test(row)) + 1;
    return this.schemaPlugin?.albumHeaderJumpYaml?.(this.schemaSourcePath, line || 1);
  },
});

(function schemaProseWireCard() {
  const proto = AlbumSchemaCardModal.prototype;
  const baseAction = proto.schemaAction;
  proto.schemaAction = function schemaActionProse(action, ...rest) {
    if (action === "prose" || action === "prose-unbind") {
      if (action === "prose-unbind" && this.stage?.kind !== "prose") this.schemaCancelStage();
      this.schemaOpenProse({ unbind: action === "prose-unbind" });
      return undefined;
    }
    return baseAction.call(this, action, ...rest);
  };

  const baseJump = proto.schemaJump;
  proto.schemaJump = function schemaJumpProse(...args) {
    const onRow = this.stage ? this.stage.kind === "prose" : this.schemaSelectedTarget()?.kind === "prose";
    return onRow && !this.sessionState?.refusal?.line ? this.schemaProseJump() : baseJump.apply(this, args);
  };

  const baseKeyDown = proto.schemaOnKeyDown;
  proto.schemaOnKeyDown = function schemaOnKeyDownProse(event) {
    baseKeyDown.call(this, event);
    if (!event || event.defaultPrevented || event.__schemaEscapeHandled) return;
    if (event.key !== "b" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (this.stage || this.schemaHintMode || this.sessionState?.status === "applying") return;
    if (!schemaProseCapable(this.schemaModel)) return;
    if (bobCardTypesText(event, this.contentEl || this.schemaCardEl())) return;
    event.preventDefault?.();
    this.schemaOpenProse();
  };

  // A first bind leaves the new row selected, so its result is in view.
  const baseApply = proto.schemaApplyCurrentPreview;
  proto.schemaApplyCurrentPreview = async function schemaApplyCurrentPreviewProse(...args) {
    const binding = this.stage?.kind === "prose";
    const result = await baseApply.apply(this, args);
    if (binding && result?.ok && this.schemaModel?.prose) this.schemaSelect("prose");
    return result;
  };

  const baseField = albumSchemaCardPaintFieldRow;
  albumSchemaCardPaintFieldRow = function albumSchemaCardPaintFieldRowProse(doc, host, field, options) {
    const row = baseField(doc, host, field, options);
    const main = row?.querySelector?.(".bob-album-schema-field-main");
    if (main) schemaProsePaintLock(doc, main, row, schemaProseLock(options?.model, field.key), "field");
    return row;
  };

  const baseChip = albumSchemaCardPaintChoiceChip;
  albumSchemaCardPaintChoiceChip = function albumSchemaCardPaintChoiceChipProse(doc, host, field, choice, options) {
    const chip = baseChip(doc, host, field, choice, options);
    if (chip) schemaProsePaintLock(doc, chip, chip, schemaProseLock(options?.model, field.key, choice.value), "choice");
    return chip;
  };

  const baseStatus = albumSchemaCardPaintStatus;
  albumSchemaCardPaintStatus = function albumSchemaCardPaintStatusProse(card, options, doc) {
    const state = options?.state || {};
    const refusal = schemaProseRefusal(state, options?.model);
    // The stage lists what bob would add in plain words, so drop the raw keys.
    const plain = options?.stage?.kind === "prose" && state.consequence ? schemaProseConsequence(state.preview) : "";
    if (!refusal && !plain) {
      baseStatus(card, options, doc);
      return;
    }
    const next = { ...state, refusal: refusal || state.refusal, consequence: plain || state.consequence };
    baseStatus(card, { ...options, state: next }, doc);
    const host = albumSchemaCardRegion(card, "status");
    if (!host || !doc || refusal?.code !== "prose_contract_locked") return;
    albumSchemaCardButton(doc, host, "Unbind…", {
      action: "prose-unbind", className: "bob-album-schema-action", ariaLabel: `Unbind from ${options.model.prose.title}`,
    });
    // A bound card is tall, so bring a new refusal into view, once.
    if (options.modal && options.modal.schemaProseRefusalShown !== state.revision) {
      options.modal.schemaProseRefusalShown = state.revision;
      host.scrollIntoView?.({ block: "nearest" });
    }
  };

  const baseStageStatus = albumSchemaCardPaintStageStatus;
  albumSchemaCardPaintStageStatus = function albumSchemaCardPaintStageStatusProse(card, options) {
    baseStageStatus(card, options);
    if (options?.stage?.kind !== "prose") return;
    const host = albumSchemaCardRegion(card, "stage");
    const added = host?.querySelector?.(".bob-album-schema-prose-added");
    const lines = schemaProseScaffoldLines(options.state?.preview, options.model);
    if (added && added.textContent !== lines.join("")) {
      while (added.firstChild) added.removeChild(added.firstChild);
      for (const text of lines) {
        const line = notebookCreateEl(added.ownerDocument, "p", "");
        notebookSetText(line, text);
        added.appendChild(line);
      }
      // The stage just grew, so keep its buttons in view.
      if (lines.length) options.modal?.schemaRevealStage?.();
    }
    const save = host?.querySelector?.('[data-schema-action="apply"]');
    if (!save || options.enterLatched) return;
    const label = options.stageDraft?.unbind ? "Unbind ⏎" : options.model?.prose ? "Save ⏎" : "Bind ⏎";
    notebookSetText(save, label);
    save.setAttribute("aria-label", label);
  };

  const baseActions = albumSchemaCardAllActions;
  albumSchemaCardAllActions = function albumSchemaCardAllActionsProse(model, options) {
    const actions = baseActions(model, options);
    if (!schemaProseCapable(model)) return actions;
    const target = albumSchemaTargetByKey(model, options?.selectedKey);
    const gated = options?.fresh !== true || Boolean(options?.state?.busy) || Boolean(options?.stage)
      || Boolean(options?.arrange?.dirty) || Boolean(options?.arrange?.hintMode);
    const lock = schemaProseTargetLock(model, target);
    const rows = [{ action: "prose", text: model.prose ? "Edit prose binding" : "Bind to a prose note", enabled: !gated }];
    if (model.prose) rows.push({ action: "prose-unbind", text: `Unbind from ${model.prose.title}`, enabled: !gated });
    const next = actions.map((item) => {
      if (item.action === "edit" && target?.kind === "prose") return { ...item, enabled: !gated };
      if (item.action === "remove" && lock) return { ...item, text: `Remove (locked by ${lock})`, enabled: false };
      return item;
    });
    const at = next.findIndex((item) => item.action === "yaml");
    next.splice(at < 0 ? next.length : at, 0, ...rows);
    return next;
  };

  const baseHints = albumSchemaCardHintItems;
  albumSchemaCardHintItems = function albumSchemaCardHintItemsProse(model, options) {
    const items = baseHints(model, options);
    if (!schemaProseCapable(model) || options?.editable !== true || options.stage || options.state?.lockWait
      || options.arrange?.saving || options.arrange?.dirty || options.arrange?.hintMode) return items;
    const target = albumSchemaTargetByKey(model, options.selectedKey);
    const enabled = options.fresh === true && !options.state?.busy;
    if (schemaProseTargetLock(model, target)) return items.filter((item) => item.action !== "remove");
    const first = items.findIndex((item) => item.action === "apply" || item.action === "edit");
    if (target?.kind === "prose" && enabled) {
      if (first < 0) items.unshift({ keys: "⏎", label: "edit", action: "edit" });
      items.splice(items.findIndex((item) => item.action === "yaml"), 0, { keys: "⌃D", label: "unbind", action: "remove" });
    } else if (target?.kind === "stats" && enabled) {
      items.splice(first + 1, 0, { keys: "b", label: model.prose ? "prose" : "bind prose note", action: "prose" });
    }
    return items;
  };
})();
