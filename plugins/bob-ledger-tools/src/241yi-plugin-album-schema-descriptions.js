// Choice- and field-description authoring for the Schema Card: capability
// gating, Description inputs, Nearby context, undescribed marks, the
// attention chip, and the Track Card ghost entry points that actually
// open the card. bob stays the schema validator and the only writer;
// every op carries `description` only when the report advertises the
// capability an older bob would refuse.
var ALBUM_CHOICE_DESCRIPTIONS_CAPABILITY = "album_choice_descriptions_v1";
var ALBUM_FIELD_DESCRIPTIONS_CAPABILITY = "album_field_descriptions_v1";

function albumSchemaDescriptionsCapable(model) {
  try {
    return Boolean(model && model.descriptionsCapable === true);
  } catch (_) {
    return false;
  }
}

function albumSchemaFieldDescriptionsCapable(model) {
  try {
    return Boolean(model && model.fieldDescriptionsCapable === true);
  } catch (_) {
    return false;
  }
}

function albumSchemaChoiceDescription(choice) {
  try {
    if (typeof albumDescriptionText === "function") {
      return albumDescriptionText(choice ? choice.description : null);
    }
    const text = choice && typeof choice.description === "string"
      ? choice.description.trim()
      : "";
    if (!text || text.includes("\n") || text.includes("\r")) return null;
    return text.split(/\s+/).join(" ") || null;
  } catch (_) {
    return null;
  }
}

function albumSchemaFieldDescription(field) {
  try {
    if (typeof albumDescriptionText === "function") {
      return albumDescriptionText(field ? field.description : null);
    }
    const text = field && typeof field.description === "string"
      ? field.description.trim()
      : "";
    if (!text || text.includes("\n") || text.includes("\r")) return null;
    return text.split(/\s+/).join(" ") || null;
  } catch (_) {
    return null;
  }
}

// Undescribed fields and choices in schema order: each field before its
// own choices, outline pre-order when the field nests, else declared order.
function albumSchemaUndescribedGaps(model) {
  const missing = [];
  try {
    const fields = Array.isArray(model?.fields) ? model.fields : [];
    for (const field of fields) {
      if (!field) continue;
      if (!albumSchemaFieldDescription(field)) {
        missing.push({
          kind: "field",
          fieldKey: String(field.key || ""),
          label: String(field.label || field.key || ""),
        });
      }
      if (field.kind !== "choices") continue;
      let order = null;
      try {
        if (typeof albumChoiceOutlinePreorder === "function") {
          const keys = albumChoiceOutlinePreorder(field.choices, {
            list: field.list === true,
          });
          if (Array.isArray(keys) && keys.length) order = keys;
        }
      } catch (_) {}
      const choices = Array.isArray(field.choices) ? field.choices : [];
      const byValue = new Map(
        choices.map((choice) => [String(choice?.value ?? ""), choice]),
      );
      const sequence = order || choices.map((choice) => String(choice?.value ?? ""));
      for (const value of sequence) {
        const choice = byValue.get(String(value));
        if (!choice) continue;
        if (albumSchemaChoiceDescription(choice)) continue;
        missing.push({
          kind: "choice",
          fieldKey: String(field.key || ""),
          value: String(choice.value || ""),
          label: String(choice.label || choice.value || ""),
        });
      }
    }
  } catch (_) {}
  return missing;
}

function albumSchemaUndescribedChoices(model) {
  return albumSchemaUndescribedGaps(model).filter((row) => row.kind === "choice");
}

function albumSchemaUndescribedFields(model) {
  return albumSchemaUndescribedGaps(model).filter((row) => row.kind === "field");
}

function albumSchemaUndescribedCount(model) {
  try {
    return albumSchemaUndescribedGaps(model).length;
  } catch (_) {
    return 0;
  }
}

function albumSchemaUndescribedSummary(model) {
  const fields = albumSchemaUndescribedFields(model).length;
  const choices = albumSchemaUndescribedChoices(model).length;
  const parts = [];
  if (fields) parts.push(`${fields} field${fields === 1 ? "" : "s"}`);
  if (choices) parts.push(`${choices} choice${choices === 1 ? "" : "s"}`);
  return {
    fields,
    choices,
    total: fields + choices,
    aria: parts.length ? `${parts.join(" and ")} without a description` : "",
  };
}

function albumSchemaFirstUndescribed(model) {
  try {
    const missing = albumSchemaUndescribedGaps(model);
    return missing.length ? missing[0] : null;
  } catch (_) {
    return null;
  }
}

function albumSchemaUndescribedTargetKey(row) {
  if (!row) return "";
  if (row.kind === "field") return `field:${row.fieldKey}`;
  if (row.kind === "choice") return `choice:${row.fieldKey}:${row.value}`;
  return "";
}

// Previous and next sibling around one choice in outline or declared
// order, so authors write boundaries instead of slogans.
function albumSchemaNearbyChoices(field, value) {
  const empty = { prev: null, next: null };
  try {
    const choices = Array.isArray(field?.choices) ? field.choices : [];
    if (!choices.length) return empty;
    let order = null;
    try {
      if (typeof albumChoiceOutlinePreorder === "function") {
        const keys = albumChoiceOutlinePreorder(choices, {
          list: field?.list === true,
        });
        if (Array.isArray(keys) && keys.length === choices.length) order = keys;
      }
    } catch (_) {}
    const sequence = order || choices.map((choice) => String(choice?.value ?? ""));
    const at = sequence.indexOf(String(value ?? ""));
    const pick = (key) => {
      if (key == null) return null;
      const choice = choices.find((item) => String(item?.value ?? "") === String(key));
      if (!choice) return null;
      return {
        value: String(choice.value || ""),
        label: String(choice.label || choice.value || ""),
        description: albumSchemaChoiceDescription(choice),
      };
    };
    if (at < 0) {
      return { prev: pick(sequence[sequence.length - 1]), next: null };
    }
    return {
      prev: at > 0 ? pick(sequence[at - 1]) : null,
      next: at + 1 < sequence.length ? pick(sequence[at + 1]) : null,
    };
  } catch (_) {
    return empty;
  }
}

function albumSchemaDescriptionCounter(text) {
  try {
    const length = String(text == null ? "" : text).length;
    if (length > 140) return { length, tone: "is-long" };
    if (length > 100) return { length, tone: "is-warn" };
    return { length, tone: "" };
  } catch (_) {
    return { length: 0, tone: "" };
  }
}

function albumSchemaDescriptionWarning(text) {
  try {
    return String(text == null ? "" : text).length > 140
      ? "Long — aim for one line."
      : "";
  } catch (_) {
    return "";
  }
}

// Blocking validation for a Description value. Blank is only an error on
// a required add after the field was touched or a save was attempted;
// clearing an existing description on edit is allowed (bob warns).
function albumSchemaDescriptionError(text, options = {}) {
  try {
    const raw = String(text == null ? "" : text);
    if (/[\r\n\u2028\u2029]/.test(raw)) return "Use one line — newlines are folded away.";
    if (!raw.trim()) {
      if (options.required === true && options.touched === true) {
        if (options.subject === "field") {
          const label = String(options.label || "").trim() || "this field";
          return `Add one sentence: what belongs in ${label}?`;
        }
        const noun = String(options.noun || "record").trim() || "record";
        return `Add one sentence: what makes a ${noun} this?`;
      }
      return "";
    }
    return "";
  } catch (_) {
    return "";
  }
}

function albumSchemaDescriptionPlaceholder(noun, label) {
  const who = String(noun || "").trim() || "record";
  const what = String(label || "").trim() || "choice";
  return `What makes a ${who} ${what}? One sentence.`;
}

function albumSchemaFieldDescriptionPlaceholder(kind, noun, fieldLabel) {
  const who = String(noun || "").trim() || "record";
  const what = String(fieldLabel || "").trim() || "this field";
  switch (String(kind || "text")) {
    case "choices":
      return `How do you pick a ${who}'s ${what}? One sentence.`;
    case "date":
      return `Which day does ${what} record? One sentence.`;
    case "number":
      return `What does ${what} count, and in what unit? One sentence.`;
    case "url":
      return `Which page should ${what} open? One sentence.`;
    case "link":
      return `Which note should ${what} link to? One sentence.`;
    default:
      return `What goes in a ${who}'s ${what}? One sentence.`;
  }
}

// Track Card ghost entry points: stash the request; the Schema Card
// consumes it on open and lands on the choice or field with Description
// focused. Plugin-instance methods also open the card.
var albumSchemaChoiceDescriptionPending = null;
var albumSchemaFieldDescriptionPending = null;

function albumSchemaRequestChoiceDescription(albumPath, fieldKey, value) {
  try {
    albumSchemaChoiceDescriptionPending = {
      albumPath: String(albumPath || ""),
      fieldKey: String(fieldKey || ""),
      value: String(value || ""),
    };
  } catch (_) {}
  return { ok: true, pending: true };
}

function albumSchemaConsumeChoiceDescription(albumPath) {
  try {
    const pending = albumSchemaChoiceDescriptionPending;
    if (!pending) return null;
    if (String(pending.albumPath || "") !== String(albumPath || "")) return null;
    albumSchemaChoiceDescriptionPending = null;
    if (!pending.fieldKey || !pending.value) return null;
    return pending;
  } catch (_) {
    return null;
  }
}

function albumSchemaOpenChoiceDescription(albumPath, fieldKey, value) {
  return albumSchemaRequestChoiceDescription(albumPath, fieldKey, value);
}

function albumSchemaRequestFieldDescription(albumPath, fieldKey) {
  try {
    albumSchemaFieldDescriptionPending = {
      albumPath: String(albumPath || ""),
      fieldKey: String(fieldKey || ""),
    };
  } catch (_) {}
  return { ok: true, pending: true };
}

function albumSchemaConsumeFieldDescription(albumPath) {
  try {
    const pending = albumSchemaFieldDescriptionPending;
    if (!pending) return null;
    if (String(pending.albumPath || "") !== String(albumPath || "")) return null;
    albumSchemaFieldDescriptionPending = null;
    if (!pending.fieldKey) return null;
    return pending;
  } catch (_) {
    return null;
  }
}

function albumSchemaOpenFieldDescription(albumPath, fieldKey) {
  return albumSchemaRequestFieldDescription(albumPath, fieldKey);
}

Object.assign(AlbumSchemaCardModal.prototype, {
  schemaJumpToFirstUndescribed() {
    if (!this.session || !this.schemaFresh()) {
      this.paintSchemaCard?.("session");
      return false;
    }
    const gaps = typeof albumSchemaUndescribedGaps === "function"
      ? albumSchemaUndescribedGaps(this.schemaModel)
      : [];
    if (!gaps.length) return false;
    const current = String(this.selectedKey || "");
    const currentIndex = gaps.findIndex((row) => albumSchemaUndescribedTargetKey(row) === current);
    const next = gaps[(currentIndex >= 0 ? currentIndex + 1 : 0) % gaps.length];
    const key = albumSchemaUndescribedTargetKey(next);
    if (!key) return false;
    this.schemaSelect(key);
    if (next.kind === "field") this.schemaStage("field", key, "fieldDescription");
    else this.schemaStage("choice", key, "choiceDescription");
    return true;
  },

  schemaMissingRequiredDescription() {
    const stage = this.stage;
    if (!stage || !this.stageDraft) return null;
    this.schemaCaptureStageValuesFromDom();
    const values = this.stageDraft.values || {};
    const missing = [];
    const fieldCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
      && albumSchemaFieldDescriptionsCapable(this.schemaModel);
    if (stage.kind === "choice-add") {
      if (!String(values.choiceDescription || "").trim()) missing.push("choiceDescription");
    } else if (stage.kind === "field-add") {
      if (fieldCapable && !String(values.fieldDescription || "").trim()) {
        missing.push("fieldDescription");
      }
      const rows = Array.isArray(this.stageDraft.initialChoices) ? this.stageDraft.initialChoices : [];
      const kind = String(this.schemaStageRead("newFieldKind") || "text");
      if (kind === "choices") {
        rows.forEach((row, index) => {
          if (!String(row?.description || values[`choiceDescription${index}`] || "").trim()) {
            missing.push(`choiceDescription${index}`);
          }
        });
      }
    }
    return missing.length ? missing : null;
  },

  schemaStageBlur(event) {
    try {
      if (!this.stage || !this.stageDraft) return;
      const name = event?.target?.getAttribute?.("data-schema-input");
      if (!name) return;
      if (name !== "choiceDescription" && name !== "fieldDescription"
        && !/^choiceDescription\d+$/.test(name)) return;
      if (!this.stageDraft.descriptionTouched) this.stageDraft.descriptionTouched = {};
      this.stageDraft.descriptionTouched[name] = true;
      if (typeof albumSchemaRefreshDescriptionStage === "function") {
        const panel = this.contentEl?.querySelector?.(".bob-album-schema-stage");
        albumSchemaRefreshDescriptionStage(
          panel,
          this.stage,
          this.schemaModel,
          this.stageDraft.values,
          this.stageDraft.descriptionTouched,
        );
      }
    } catch (_) {}
  },

  // field-add initial rows live here so the base card stays under its
  // line budget. Each row carries its own Description input; bob refuses
  // the envelope while any of them is blank.
  schemaStageAddInitialChoice() {
    if (!this.stageDraft || this.sessionState?.status === "applying") return;
    this.schemaCaptureStageValuesFromDom();
    if (!Array.isArray(this.stageDraft.initialChoices)) this.stageDraft.initialChoices = [];
    this.stageDraft.initialChoices.push({ label: "", emoji: "", description: "" });
    const index = this.stageDraft.initialChoices.length - 1;
    this.stageDraft.focusName = `choiceLabel${index}`;
    this.stageDraft.selectionStart = null;
    this.stageDraft.selectionEnd = null;
    const host = this.contentEl?.querySelector?.("[data-schema-initial-choices]");
    const doc = typeof notebookDomDoc === "function"
      ? notebookDomDoc(this.contentEl)
      : this.contentEl?.ownerDocument;
    const locked = this.schemaPaintOptions().stageLocked === true;
    const emojiSlot = this.schemaPaintOptions().emojiSlot;
    if (host && doc) {
      const capable = typeof albumSchemaDescriptionsCapable === "function"
        && albumSchemaDescriptionsCapable(this.schemaModel);
      albumSchemaAddInitialChoiceRow(doc, host, index, { label: "", emoji: "", description: "" }, {
        disabled: locked,
        emojiSlot,
        descriptions: capable ? {
          capable: true,
          noun: String(this.schemaModel?.noun || ""),
          touched: this.stageDraft?.descriptionTouched || {},
          placeholder: typeof albumSchemaDescriptionPlaceholder === "function"
            ? albumSchemaDescriptionPlaceholder(this.schemaModel?.noun, "")
            : "",
        } : null,
      });
    } else {
      this.paintSchemaCard("stage");
    }
    this.schemaClearEnterLatch();
    this.schemaQueueStagePreview(false);
    const input = this.schemaInput(`choiceLabel${index}`);
    try { input?.focus?.({ preventScroll: true }); } catch (_) {}
    const row = this.contentEl?.querySelector?.(`[data-choice-index="${index}"]`);
    this.schemaRevealStageNode?.(row || input);
  },

  schemaStageRemoveInitialChoice(index) {
    if (!this.stageDraft || this.sessionState?.status === "applying" || !Array.isArray(this.stageDraft.initialChoices)) return;
    if (!Number.isInteger(index) || index < 0 || index >= this.stageDraft.initialChoices.length) return;
    this.schemaCaptureStageValuesFromDom();
    this.stageDraft.initialChoices.splice(index, 1);
    this.stageDraft.values = Object.fromEntries(Object.entries(this.stageDraft.values || {}).filter(([name]) => !/^choice(?:Label|Emoji|Description)\d+$/.test(name)));
    this.stageDraft.initialChoices.forEach((choice, next) => {
      this.stageDraft.values[`choiceLabel${next}`] = choice.label || "";
      this.stageDraft.values[`choiceEmoji${next}`] = choice.emoji || "";
      this.stageDraft.values[`choiceDescription${next}`] = choice.description || "";
    });
    const nextIndex = Math.min(index, this.stageDraft.initialChoices.length - 1);
    this.stageDraft.focusName = nextIndex >= 0 ? `choiceLabel${nextIndex}` : "newFieldLabel";
    this.stageDraft.selectionStart = null;
    this.stageDraft.selectionEnd = null;
    const host = this.contentEl?.querySelector?.("[data-schema-initial-choices]");
    const doc = typeof notebookDomDoc === "function"
      ? notebookDomDoc(this.contentEl)
      : this.contentEl?.ownerDocument;
    const locked = this.schemaPaintOptions().stageLocked === true;
    const emojiSlot = this.schemaPaintOptions().emojiSlot;
    if (host && doc) {
      const capable = typeof albumSchemaDescriptionsCapable === "function"
        && albumSchemaDescriptionsCapable(this.schemaModel);
      albumSchemaRegionEmpty(host);
      this.stageDraft.initialChoices.forEach((choice, next) => {
        albumSchemaAddInitialChoiceRow(doc, host, next, choice, {
          disabled: locked,
          emojiSlot,
          descriptions: capable ? {
            capable: true,
            noun: String(this.schemaModel?.noun || ""),
            touched: this.stageDraft?.descriptionTouched || {},
            placeholder: typeof albumSchemaDescriptionPlaceholder === "function"
              ? albumSchemaDescriptionPlaceholder(
                this.schemaModel?.noun,
                this.stageDraft.values[`choiceLabel${next}`] || choice.label || "",
              )
              : "",
          } : null,
        });
      });
    } else {
      this.paintSchemaCard("stage");
    }
    this.schemaClearEnterLatch();
    this.schemaQueueStagePreview(false);
    const input = this.schemaInput(this.stageDraft.focusName);
    try { input?.focus?.({ preventScroll: true }); } catch (_) {}
    this.schemaRevealStageNode?.(input);
  },
});

// Wiring that keeps the base card under its line budget: draft values,
// DOM capture, touched tracking with the live counter/error refresh, op
// post-processing (capability-gated, required-on-add), Enter surfacing,
// the attention action, and the ghost entry-point consumption. Each
// wrapper composes on the previously wired method.
(function schemaDescriptionsWireCard() {
  try {
    const proto = AlbumSchemaCardModal.prototype;
    if (!proto || proto.__schemaDescriptionsWired) return;
    proto.__schemaDescriptionsWired = true;
    const origDraft = proto.schemaCreateStageDraft;
    const origCapture = proto.schemaCaptureStageValuesFromDom;
    const origInput = proto.schemaStageInput;
    const origBuildOp = proto.schemaBuildStageOp;
    const origEnter = proto.schemaStageEnter;
    const origAction = proto.schemaAction;
    const origPaintChip = typeof albumSchemaCardPaintChoiceChip === "function"
      ? albumSchemaCardPaintChoiceChip
      : null;
    const origPaintField = typeof albumSchemaCardPaintFieldRow === "function"
      ? albumSchemaCardPaintFieldRow
      : null;
    const origPaintHeader = typeof albumSchemaCardPaintHeader === "function"
      ? albumSchemaCardPaintHeader
      : null;

    const descriptionsCapableFor = (modal) => {
      try {
        return typeof albumSchemaDescriptionsCapable === "function"
          && albumSchemaDescriptionsCapable(modal?.schemaModel);
      } catch (_) {
        return false;
      }
    };

    const stageTargetFor = (modal) => {
      try {
        if (typeof albumSchemaTargetByKey !== "function") return null;
        return albumSchemaTargetByKey(modal?.schemaModel, modal?.stage?.targetKey);
      } catch (_) {
        return null;
      }
    };

    proto.schemaCreateStageDraft = function schemaCreateStageDraftDescriptions(stage) {
      const draft = origDraft.call(this, stage);
      try {
        if (!draft || !stage) return draft;
        const target = typeof albumSchemaTargetByKey === "function"
          ? albumSchemaTargetByKey(this.schemaModel, stage.targetKey)
          : null;
        if (!draft.values) draft.values = {};
        if (!draft.descriptionTouched) draft.descriptionTouched = {};
        if (stage.kind === "field" && target?.field) {
          if (!Object.prototype.hasOwnProperty.call(draft.values, "fieldDescription")) {
            draft.values.fieldDescription = typeof albumSchemaFieldDescription === "function"
              ? albumSchemaFieldDescription(target.field) || ""
              : (typeof target.field.description === "string" ? target.field.description : "");
          }
        } else if (stage.kind === "choice" && target?.choice) {
          if (!Object.prototype.hasOwnProperty.call(draft.values, "choiceDescription")) {
            draft.values.choiceDescription = typeof albumSchemaChoiceDescription === "function"
              ? albumSchemaChoiceDescription(target.choice) || ""
              : (typeof target.choice.description === "string" ? target.choice.description : "");
          }
        } else if (stage.kind === "choice-add") {
          if (!Object.prototype.hasOwnProperty.call(draft.values, "choiceDescription")) {
            draft.values.choiceDescription = "";
          }
        } else if (stage.kind === "field-add") {
          if (!Object.prototype.hasOwnProperty.call(draft.values, "fieldDescription")) {
            draft.values.fieldDescription = "";
          }
          if (Array.isArray(draft.initialChoices)) {
            draft.initialChoices = draft.initialChoices.map((row) => ({
              label: row?.label || "",
              emoji: row?.emoji || "",
              description: row?.description || "",
            }));
          }
        }
      } catch (_) {}
      return draft;
    };

    proto.schemaCaptureStageValuesFromDom = function schemaCaptureStageValuesFromDomDescriptions() {
      origCapture.call(this);
      try {
        if (!this.stageDraft) return;
        const panel = this.contentEl?.querySelector?.(".bob-album-schema-stage");
        const inputs = panel?.querySelectorAll?.("[data-schema-input]") || [];
        for (const input of Array.from(inputs)) {
          const name = input.getAttribute?.("data-schema-input");
          if (!name) continue;
          const match = /^choiceDescription(\d+)$/.exec(name);
          if (!match) continue;
          const index = Number(match[1]);
          if (!Array.isArray(this.stageDraft.initialChoices)) this.stageDraft.initialChoices = [];
          while (this.stageDraft.initialChoices.length <= index) {
            this.stageDraft.initialChoices.push({ label: "", emoji: "", description: "" });
          }
          this.stageDraft.initialChoices[index].description = String(input.value ?? "");
        }
      } catch (_) {}
    };

    proto.schemaStageInput = function schemaStageInputDescriptions(event) {
      origInput.call(this, event);
      try {
        if (!this.stage || !this.stageDraft) return;
        const name = event?.target?.getAttribute?.("data-schema-input");
        if (!name) return;
        if (name === "newFieldKind") {
          try {
            const host = this.contentEl?.querySelector?.('[data-schema-region="stage"]') || null;
            if (host) host.removeAttribute?.("data-stage-key");
          } catch (_) {}
          this.paintSchemaCard("stage");
        }
        const descriptionName = name === "choiceDescription" || name === "fieldDescription"
          || /^choiceDescription\d+$/.test(name);
        const fieldMeta = name === "newFieldKind" || name === "newFieldLabel" || name === "fieldLabel";
        if (!descriptionName && !fieldMeta) return;
        if (typeof albumSchemaRefreshDescriptionStage === "function") {
          const panel = this.contentEl?.querySelector?.(".bob-album-schema-stage");
          albumSchemaRefreshDescriptionStage(
            panel,
            this.stage,
            this.schemaModel,
            this.stageDraft.values,
            this.stageDraft.descriptionTouched || {},
          );
        }
      } catch (_) {}
    };

    // Capability-gated post-processing on top of the base op (which the
    // arrange wiring may already have repositioned): carry `description`
    // only when the report advertises the capability, and block
    // required-on-add saves with the inline error.
    proto.schemaBuildStageOp = function schemaBuildStageOpDescriptions() {
      const stage = this.stage;
      const startOp = origBuildOp.call(this);
      try {
        if (!stage || !this.stageDraft) return startOp;
        const choiceCapable = descriptionsCapableFor(this);
        const fieldCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
          && albumSchemaFieldDescriptionsCapable(this.schemaModel);
        if (!choiceCapable && !fieldCapable) return startOp;
        const target = stageTargetFor(this);
        const values = this.stageDraft.values || {};
        if (!this.stageDraft.descriptionTouched) this.stageDraft.descriptionTouched = {};
        const read = (name) => Object.prototype.hasOwnProperty.call(values, name)
          ? String(values[name] ?? "")
          : "";
        if (choiceCapable && stage.kind === "choice" && target?.choice && target.field) {
          const prior = typeof albumSchemaChoiceDescription === "function"
            ? albumSchemaChoiceDescription(target.choice) || ""
            : (typeof target.choice.description === "string" ? target.choice.description : "");
          const next = read("choiceDescription").trim();
          if (next === prior) return startOp;
          const op = startOp || {
            op: "choice.set",
            field: target.field.key,
            value: target.choice.value,
            set: {},
          };
          op.set = { ...(op.set || {}) };
          if (next) op.set.description = next;
          else op.set.description = null;
          return op;
        }
        if ((choiceCapable || fieldCapable) && stage.kind === "field" && target?.field) {
          const prior = typeof albumSchemaFieldDescription === "function"
            ? albumSchemaFieldDescription(target.field) || ""
            : (typeof target.field.description === "string" ? target.field.description : "");
          const next = read("fieldDescription").trim();
          if (next === prior) return startOp;
          const op = startOp || {
            op: "field.set",
            field: target.field.key,
            set: {},
            unset: [],
          };
          op.set = { ...(op.set || {}) };
          op.unset = Array.isArray(op.unset) ? op.unset : [];
          if (next) op.set.description = next;
          else if (!op.unset.includes("description")) op.unset.push("description");
          return op;
        }
        const refreshBlocked = () => {
          try {
            if (typeof albumSchemaRefreshDescriptionStage === "function") {
              const panel = this.contentEl?.querySelector?.(".bob-album-schema-stage");
              albumSchemaRefreshDescriptionStage(
                panel,
                stage,
                this.schemaModel,
                this.stageDraft.values,
                this.stageDraft.descriptionTouched,
              );
            }
          } catch (_) {}
        };
        if (choiceCapable && stage.kind === "choice-add") {
          const description = read("choiceDescription").trim();
          if (!description) {
            refreshBlocked();
            return null;
          }
          if (!startOp) return null;
          if (Array.isArray(startOp)) {
            const ops = startOp.map((op) => op && typeof op === "object" ? { ...op } : op);
            let addAt = -1;
            for (let index = ops.length - 1; index >= 0; index -= 1) {
              if (ops[index]?.op === "choice.add") { addAt = index; break; }
            }
            if (addAt < 0) return null;
            ops[addAt] = { ...ops[addAt], description };
            return ops;
          }
          return { ...startOp, description };
        }
        if (stage.kind === "field-add" && startOp && startOp.op === "field.add") {
          let next = startOp;
          if (fieldCapable) {
            const description = read("fieldDescription").trim();
            if (!description) {
              refreshBlocked();
              return null;
            }
            next = { ...next, description };
          }
          const rows = Array.isArray(this.stageDraft.initialChoices) ? this.stageDraft.initialChoices : [];
          const kinds = String(this.schemaStageRead("newFieldKind") || "text");
          if (kinds !== "choices" || !choiceCapable) return next;
          for (let index = 0; index < rows.length; index += 1) {
            const text = String(rows[index]?.description || read(`choiceDescription${index}`) || "").trim();
            if (!text) {
              refreshBlocked();
              return null;
            }
          }
          return {
            ...next,
            choices: (Array.isArray(next.choices) ? next.choices : []).map((choice, index) => ({
              ...choice,
              description: String(rows[index]?.description || read(`choiceDescription${index}`) || "").trim(),
            })),
          };
        }
        return startOp;
      } catch (_) {
        return startOp;
      }
    };

    proto.schemaStageEnter = function schemaStageEnterDescriptions() {
      try {
        const fieldCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
          && albumSchemaFieldDescriptionsCapable(this.schemaModel);
        if (this.stage && (descriptionsCapableFor(this) || fieldCapable)) {
          const missing = this.schemaMissingRequiredDescription();
          if (missing) {
            if (!this.stageDraft.descriptionTouched) this.stageDraft.descriptionTouched = {};
            for (const name of missing) this.stageDraft.descriptionTouched[name] = true;
            if (typeof albumSchemaRefreshDescriptionStage === "function") {
              const panel = this.contentEl?.querySelector?.(".bob-album-schema-stage");
              albumSchemaRefreshDescriptionStage(
                panel,
                this.stage,
                this.schemaModel,
                this.stageDraft.values,
                this.stageDraft.descriptionTouched,
              );
            }
            return;
          }
        }
      } catch (_) {}
      return origEnter.call(this);
    };

    proto.schemaAction = function schemaActionDescriptions(action, ...rest) {
      if (action === "attention-undescribed") {
        this.schemaJumpToFirstUndescribed();
        return;
      }
      return origAction.call(this, action, ...rest);
    };

    if (origPaintChip) {
      albumSchemaCardPaintChoiceChip = function albumSchemaCardPaintChoiceChipDescriptions(doc, host, field, choice, options) {
        const chip = origPaintChip(doc, host, field, choice, options);
        try {
          if (typeof albumSchemaDescriptionsCapable === "function"
            && albumSchemaDescriptionsCapable(options?.model)) {
            const description = typeof albumSchemaChoiceDescription === "function"
              ? albumSchemaChoiceDescription(choice)
              : null;
            if (description) {
              chip.setAttribute("title", description);
            } else {
              const mark = notebookCreateEl(doc, "span", "bob-album-schema-choice-undescribed");
              notebookSetText(mark, "○");
              mark.setAttribute("aria-hidden", "true");
              mark.setAttribute("title", "No description yet");
              chip.appendChild(mark);
              chip.setAttribute("title", "No description yet");
            }
          }
        } catch (_) {}
        return chip;
      };
    }

    if (origPaintField) {
      albumSchemaCardPaintFieldRow = function albumSchemaCardPaintFieldRowDescriptions(doc, host, field, options) {
        const row = origPaintField(doc, host, field, options);
        try {
          const capable = (typeof albumSchemaDescriptionsCapable === "function"
            && albumSchemaDescriptionsCapable(options?.model))
            || (typeof albumSchemaFieldDescriptionsCapable === "function"
              && albumSchemaFieldDescriptionsCapable(options?.model));
          if (!capable || !row) return row;
          const description = typeof albumSchemaFieldDescription === "function"
            ? albumSchemaFieldDescription(field)
            : null;
          const tip = description || "No description yet";
          try { row.setAttribute("title", tip); } catch (_) {}
          try { row.setAttribute("aria-description", tip); } catch (_) {}
          const label = row.querySelector?.(".bob-album-schema-label");
          if (label) {
            try { label.setAttribute("title", tip); } catch (_) {}
            try { label.setAttribute("aria-description", tip); } catch (_) {}
          }
          if (!description) {
            const mark = notebookCreateEl(doc, "span", "bob-album-schema-field-undescribed");
            notebookSetText(mark, "○");
            mark.setAttribute("aria-hidden", "true");
            mark.setAttribute("title", "No description yet");
            const main = row.querySelector?.(".bob-album-schema-field-main");
            (main || row).appendChild(mark);
          }
        } catch (_) {}
        return row;
      };
    }

    if (origPaintHeader) {
      albumSchemaCardPaintHeader = function albumSchemaCardPaintHeaderDescriptions(card, model, options, doc) {
        origPaintHeader(card, model, options, doc);
        try {
          if (options?.editable !== true || !doc) return;
          const choiceCapable = typeof albumSchemaDescriptionsCapable === "function"
            && albumSchemaDescriptionsCapable(model);
          const fieldCapable = typeof albumSchemaFieldDescriptionsCapable === "function"
            && albumSchemaFieldDescriptionsCapable(model);
          if (!choiceCapable && !fieldCapable) return;
          const summary = typeof albumSchemaUndescribedSummary === "function"
            ? albumSchemaUndescribedSummary(model)
            : { total: typeof albumSchemaUndescribedCount === "function" ? albumSchemaUndescribedCount(model) : 0, aria: "" };
          if (!(summary.total > 0)) return;
          const host = typeof albumSchemaCardRegion === "function"
            ? albumSchemaCardRegion(card, "header")
            : null;
          if (!host) return;
          albumSchemaCardButton(doc, host, `${summary.total} undescribed`, {
            action: "attention-undescribed",
            className: "bob-album-schema-attention-chip",
            ariaLabel: summary.aria || `${summary.total} without a description. Open the first one.`,
          });
        } catch (_) {}
      };
    }
  } catch (_) {}
})();

(function schemaDescriptionsWireOpener() {
  try {
    const mixin = typeof BobLedgerToolsAlbumSchemaCardMixin !== "undefined"
      ? BobLedgerToolsAlbumSchemaCardMixin
      : null;
    const proto = mixin?.prototype;
    if (!proto || proto.__schemaDescriptionsOpenerWired) return;
    proto.__schemaDescriptionsOpenerWired = true;
    const origOpen = proto.openAlbumSchemaCard;
    proto.openAlbumSchemaCard = function openAlbumSchemaCardDescriptions(model, sourcePath, options = {}) {
      const result = origOpen.call(this, model, sourcePath, options);
      try {
        const modal = result?.modal || this.albumSchemaCardModal;
        if (!modal) return result;
        const pendingChoice = typeof albumSchemaConsumeChoiceDescription === "function"
          ? albumSchemaConsumeChoiceDescription(sourcePath || model?.path)
          : null;
        const pendingField = typeof albumSchemaConsumeFieldDescription === "function"
          ? albumSchemaConsumeFieldDescription(sourcePath || model?.path)
          : null;
        const explicit = options && typeof options.choice === "string" && options.choice
          ? { fieldKey: options.field, value: options.choice }
          : null;
        const choice = explicit && explicit.fieldKey ? explicit : pendingChoice;
        if (choice && choice.fieldKey && choice.value) {
          const targets = typeof modal.schemaTargets === "function" ? modal.schemaTargets() : [];
          const want = `choice:${choice.fieldKey}:${choice.value}`;
          if (targets.some((target) => target && target.key === want)) {
            modal.schemaSelect(want);
            modal.schemaStage("choice", want, options.focus || "choiceDescription");
          }
        } else {
          const openFieldDescription = Boolean(pendingField && pendingField.fieldKey)
            || (options && options.focus === "fieldDescription"
              && typeof options.field === "string" && options.field);
          const fieldKey = (pendingField && pendingField.fieldKey)
            || (openFieldDescription ? String(options.field || "") : "");
          if (fieldKey) {
            const want = `field:${fieldKey}`;
            const targets = typeof modal.schemaTargets === "function" ? modal.schemaTargets() : [];
            if (targets.some((target) => target && target.key === want)) {
              modal.schemaSelect(want);
              modal.schemaStage("field", want, options.focus || "fieldDescription");
            }
          }
        }
      } catch (_) {}
      return result;
    };
  } catch (_) {}
})();
