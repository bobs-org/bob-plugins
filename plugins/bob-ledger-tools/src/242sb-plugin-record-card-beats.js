// Prose-aware Record Card cues. The album report is the authority for the
// beat tree; the card only adds navigation chips and a filtered host picker.
function recordCardBeatPlan(plugin, albumPath, latestReport = null) {
  try {
    const state = typeof plugin?.albumReportState === "function" ? plugin.albumReportState() : null;
    const report = state?.report || plugin?.albumReport || null;
    let album = report?.albumsByPath?.get?.(recordCardPath(albumPath)) || null;
    if (!album) return null;
    const prose = latestReport?.prose || latestReport?.record?.prose || null;
    if (prose) album = { ...album, prose };
    return beatsDecodePlan(album);
  } catch (_) {
    return null;
  }
}

function recordCardBeatFor(plan, stem) {
  return plan?.byStem?.get?.(String(stem || "")) || null;
}

function recordCardHostChoices(plan, fold, filter = "") {
  if (!plan || !fold) return [];
  const text = String(filter || "").trim().toLocaleLowerCase();
  const candidates = plan.sections.flatMap((section, sectionIndex) => section.beats
    .filter((beat) => !beat.nested && beat.role === "anchor" && beat.stem !== fold.stem
      && !["seed", "later", "cut"].includes(beat.status))
    .map((beat) => ({
      ...beat,
      sectionName: section.name,
      sectionIndex,
      sameSection: beat.section === fold.section,
      leadText: beat.lead || beat.cue || "",
    })));
  candidates.sort((left, right) => Number(right.sameSection) - Number(left.sameSection)
    || left.sectionIndex - right.sectionIndex
    || (Number(left.order ?? Number.MAX_SAFE_INTEGER) - Number(right.order ?? Number.MAX_SAFE_INTEGER))
    || left.title.localeCompare(right.title));
  return candidates.filter((beat) => !text
    || beat.title.toLocaleLowerCase().includes(text)
    || beat.sectionName.toLocaleLowerCase().includes(text)
    || beat.leadText.toLocaleLowerCase().includes(text));
}

// bob takes a fold without a host only where its section has no other anchor.
function recordCardHostless(plan, beat) {
  return Boolean(plan) && !recordCardHostChoices(plan, beat, "").some((choice) => choice.sameSection);
}

function recordCardBeatContextModel(plan, stem) {
  const beat = recordCardBeatFor(plan, stem);
  if (!beat) return null;
  if (beat.role === "anchor") {
    const carries = Array.isArray(beat.carries) ? beat.carries : [];
    return carries.length ? { kind: "carries", beat, rows: carries } : null;
  }
  if (beat.role === "fold" && beat.host) {
    const host = recordCardBeatFor(plan, beat.host);
    return host ? { kind: "host", beat, host } : null;
  }
  return null;
}

function recordCardPaintBeatChip(doc, host, text, title, action, stem) {
  const chip = recordCardEl(doc, "button", "bob-record-card-beat-chip");
  chip.setAttribute("type", "button");
  chip.setAttribute("data-record-action", action);
  chip.setAttribute("data-choice-value", stem);
  chip.setAttribute("aria-label", title || text);
  if (title) chip.setAttribute("title", title);
  recordCardText(chip, text);
  host.appendChild(chip);
  return chip;
}

function recordCardPaintBeatContext(card, options, doc) {
  const model = options?.beatContext;
  if (!model) return;
  const header = recordCardRegion(card, "header");
  if (!header) return;
  const row = recordCardEl(doc, "div", `bob-record-card-beat-context is-${model.kind}`);
  if (model.kind === "carries") {
    const label = recordCardEl(doc, "span", "bob-record-card-beat-label");
    recordCardText(label, `Carries ${model.rows.length}`);
    row.appendChild(label);
    for (const fold of model.rows) {
      recordCardPaintBeatChip(doc, row, `📎 ${fold.title}`, fold.lead || fold.cue || fold.title, "open-beat", fold.stem);
    }
  } else {
    const label = recordCardEl(doc, "span", "bob-record-card-beat-label");
    recordCardText(label, "Host");
    row.appendChild(label);
    recordCardPaintBeatChip(doc, row, `⚓ ${model.host.title}`, model.host.lead || model.host.cue || model.host.title, "open-beat", model.host.stem);
  }
  header.appendChild(row);
}

function recordCardPaintManagedOrder(card, options, doc) {
  const targets = Array.isArray(options?.managedTargets) ? options.managedTargets : [];
  if (!targets.length) return;
  const body = recordCardRegion(card, "body");
  if (!body) return;
  const group = recordCardEl(doc, "section", "bob-record-card-managed");
  const heading = recordCardEl(doc, "h3", "bob-record-card-managed-title");
  recordCardText(heading, "Managed");
  group.appendChild(heading);
  for (const target of targets) {
    const row = recordCardEl(doc, "div", "bob-record-card-managed-row");
    row.setAttribute("data-managed-key", target.key);
    const label = recordCardEl(doc, "span", "bob-record-card-label");
    recordCardText(label, target.label || target.key);
    const value = recordCardEl(doc, "span", "bob-record-card-value");
    recordCardPaintValue(value, doc, target, options);
    row.appendChild(label);
    row.appendChild(value);
    if (target.key === "order") {
      const link = recordCardEl(doc, "button", "bob-record-card-managed-beats");
      link.setAttribute("type", "button");
      link.setAttribute("data-record-action", "open-beats");
      link.setAttribute("aria-label", "Open the Beats sheet to rearrange this beat");
      recordCardText(link, "Beats sheet");
      row.appendChild(link);
    }
    group.appendChild(row);
  }
  body.appendChild(group);
}

function recordCardPaintHostStage(doc, host, options) {
  if (!host || !doc) return;
  recordCardRegionEmpty(host);
  const label = recordCardEl(doc, "p", "bob-record-card-host-label");
  recordCardText(label, options.hostless
    ? "This section has no other anchor, so this can be a fold without a host."
    : "Choose an anchor in this album. Same-section anchors come first.");
  host.appendChild(label);
  const filterRow = recordCardEl(doc, "div", "bob-record-card-choice-filter-row");
  // bob-text: literal Record Card host filter
  const input = recordCardEl(doc, "input", "bob-record-card-choice-filter");
  input.setAttribute("type", "text");
  input.setAttribute("data-record-input", "host-filter");
  input.setAttribute("aria-label", "Filter anchors");
  input.setAttribute("placeholder", "Filter anchors");
  input.value = options.hostFilter || "";
  filterRow.appendChild(input);
  host.appendChild(filterRow);
  const list = recordCardEl(doc, "div", "bob-record-card-host-list");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Anchors in this album");
  const choices = Array.isArray(options.hostChoices) ? options.hostChoices : [];
  if (!choices.length && !options.hostless) {
    const empty = recordCardEl(doc, "p", "bob-record-card-choice-empty");
    recordCardText(empty, options.hostFilter ? "No matching anchors." : "No other active anchors in this section.");
    list.appendChild(empty);
  }
  for (const [index, choice] of choices.entries()) {
    const button = recordCardEl(doc, "button", `bob-record-card-host-choice${choice.stem === options.hostSelectedStem ? " is-selected" : ""}`);
    button.setAttribute("type", "button");
    button.setAttribute("role", "option");
    button.setAttribute("aria-selected", choice.stem === options.hostSelectedStem ? "true" : "false");
    if (!choice.sameSection) {
      button.disabled = true;
      button.setAttribute("title", `Different section · ${choice.sectionName}`);
    }
    button.setAttribute("data-record-action", "pick-host");
    button.setAttribute("data-choice-value", choice.stem);
    if (choice.sameSection) button.setAttribute("data-same-section", "true");
    if (index === 0) button.setAttribute("data-first-host", "true");
    const title = recordCardEl(doc, "span", "bob-record-card-host-choice-title");
    recordCardText(title, choice.title);
    button.appendChild(title);
    const section = recordCardEl(doc, "span", "bob-record-card-host-choice-section");
    recordCardText(section, choice.sectionName);
    button.appendChild(section);
    if (choice.leadText) {
      const lead = recordCardEl(doc, "span", "bob-record-card-host-choice-lead");
      recordCardText(lead, choice.leadText);
      button.appendChild(lead);
    }
    list.appendChild(button);
  }
  const fold = options.pendingRoleFold || options.currentRole === "fold";
  if (options.hostless || !fold) {
    const current = String(options.currentHost || "");
    const clear = recordCardEl(doc, "button", "bob-record-card-action bob-record-card-host-clear");
    clear.setAttribute("type", "button");
    clear.setAttribute("data-record-action", "pick-host");
    clear.setAttribute("data-choice-value", "");
    if (options.hostless && !options.hostSelectedStem) clear.classList?.add?.("is-selected");
    recordCardText(clear, fold ? "No host" : current ? "Clear host" : "Leave unhosted");
    list.appendChild(clear);
  }
  host.appendChild(list);
}

// Build the selected rows from the same cached report used by the Prose Card.
const recordCardTargetsBeforeBeats = RecordCardModal.prototype.recordTargets;
const recordCardPaintOptionsBeforeBeats = RecordCardModal.prototype.recordPaintOptions;
const recordCardOpenStageBeforeBeats = RecordCardModal.prototype.recordOpenStage;
const recordCardCancelStageBeforeBeats = RecordCardModal.prototype.recordCancelStage;
const recordCardRestoreFocusBeforeBeats = RecordCardModal.prototype.recordRestoreFocus;
const recordCardApplyChoiceBeforeBeats = RecordCardModal.prototype.recordApplyChoice;
const recordCardActionBeforeBeats = RecordCardModal.prototype.recordAction;
const recordCardKeyDownBeforeBeats = RecordCardModal.prototype.recordOnKeyDown;
const recordCardOnOpenBeforeBeats = RecordCardModal.prototype.onOpen;
const recordCardConsumeAppliedBeforeBeats = RecordCardModal.prototype.recordConsumeApplied;
const recordCardPaintStageBeforeBeats = recordCardPaintStage;
const recordCardPaintAllBeforeBeats = recordCardPaintAll;

Object.assign(RecordCardModal.prototype, {
  recordBeatPlan() {
    return recordCardBeatPlan(this.recordPlugin, this.albumPath, this.latestReport);
  },
  recordTargets() {
    const rows = recordCardTargetsBeforeBeats.call(this);
    const plan = this.recordBeatPlan();
    if (!plan) return rows;
    const beat = recordCardBeatFor(plan, this.recordStem);
    return rows.filter((target) => target.key !== "order").map((target) =>
      target.key === "host" && (beat?.role === "fold" || this.pendingRoleFold)
        ? { ...target, stageKind: "host" }
        : target);
  },
  recordPaintOptions() {
    const options = recordCardPaintOptionsBeforeBeats.call(this);
    const plan = this.recordBeatPlan();
    const all = recordCardTargets(this.sheetModel, this.latestReport);
    const current = recordCardBeatFor(plan, this.recordStem);
    const stageTarget = this.stage?.kind === "host" ? recordCardBeatFor(plan, this.recordStem) : null;
    const choices = stageTarget ? recordCardHostChoices(plan, stageTarget, this.hostFilter) : [];
    // Keep keyboard selection stable while the filter remains unchanged.
    if (!choices.some((choice) => choice.sameSection && choice.stem === this.hostSelectedStem)) {
      this.hostSelectedStem = choices.find((choice) => choice.sameSection)?.stem || "";
    }
    const currentHost = current?.host || "";
    return {
      ...options,
      managedTargets: plan ? all.filter((target) => target.key === "order") : [],
      beatContext: recordCardBeatContextModel(plan, this.recordStem),
      hostChoices: choices,
      hostFilter: this.hostFilter || "",
      hostSelectedStem: this.hostSelectedStem,
      hostless: Boolean(stageTarget) && this.recordHostless(),
      currentHost,
      currentRole: current?.role || "",
      pendingRoleFold: this.pendingRoleFold === true,
      hostCaret: this.hostCaret || null,
    };
  },
  // Only a fold, or a beat about to become one, can be left without a host here.
  recordHostless() {
    const plan = this.recordBeatPlan();
    const beat = recordCardBeatFor(plan, this.recordStem);
    return (this.pendingRoleFold === true || beat?.role === "fold") && recordCardHostless(plan, beat);
  },
  recordOpenStage(kind, fieldKey = this.selectedKey, options = {}) {
    const result = recordCardOpenStageBeforeBeats.call(this, kind, fieldKey, options);
    if (result && this.stage?.kind === "host") {
      this.hostFilter = "";
      const plan = this.recordBeatPlan();
      const beat = recordCardBeatFor(plan, this.recordStem);
      const choices = recordCardHostChoices(plan, beat, "").filter((choice) => choice.sameSection);
      this.hostSelectedStem = choices.some((choice) => choice.stem === beat?.host)
        ? beat.host
        : (choices[0]?.stem || "");
      this.paintRecordCard();
    }
    return result;
  },
  recordCancelStage() {
    this.pendingRoleFold = false;
    this.hostFilter = "";
    this.hostSelectedStem = "";
    return recordCardCancelStageBeforeBeats.call(this);
  },
  recordRestoreFocus() {
    if (this.stage?.kind === "host") {
      const input = this.contentEl?.querySelector?.("[data-record-input='host-filter']");
      if (input?.focus) { input.focus(); return; }
    }
    return recordCardRestoreFocusBeforeBeats.call(this);
  },
  async recordApplyChoice(value) {
    const target = this.recordSelected();
    const plan = this.recordBeatPlan();
    const beat = recordCardBeatFor(plan, this.recordStem);
    if (target?.key === "role" && String(value) === "fold") {
      this.pendingRoleFold = true;
      const host = recordCardTargetByKey(this.recordTargets(), "host");
      this.recordOpenStage("host", host?.key || "host");
      return { ok: true, choosingHost: true };
    }
    if (target?.key === "role" && String(value) === "anchor") {
      return this.recordApplyOps([
        { op: "field.set", field: "role", value: "anchor" },
        { op: "field.unset", field: "host" },
      ]);
    }
    return recordCardApplyChoiceBeforeBeats.call(this, value);
  },
  async recordApplyHost(stem) {
    const value = String(stem || "");
    const ops = this.pendingRoleFold
      ? [
        { op: "field.set", field: "role", value: "fold" },
        value
          ? { op: "field.set", field: "host", value: `[[${this.recordType}/${value}]]` }
          : { op: "field.unset", field: "host" },
      ]
      : value
        ? [{ op: "field.set", field: "host", value: `[[${this.recordType}/${value}]]` }]
        : [{ op: "field.unset", field: "host" }];
    const result = await this.recordApplyOps(ops);
    if (result?.ok === true) this.pendingRoleFold = false;
    return result;
  },
  recordAction(action, payload) {
    if (action === "pick-host") { void this.recordApplyHost(payload?.value); return; }
    if (action === "open-beat") {
      const stem = String(payload?.value || "");
      if (stem) void this.recordPlugin?.openRecordCard?.({ filePath: `${this.recordType}/${stem}.md` });
      return;
    }
    if (action === "open-beats") {
      void this.recordPlugin?.openBeatsSheet?.({ path: this.recordPath, stem: this.recordStem });
      return;
    }
    return recordCardActionBeforeBeats.call(this, action, payload);
  },
  recordOnKeyDown(event) {
    if (this.stage?.kind === "host" && event && !event.isComposing && !event.defaultPrevented) {
      const input = event.target?.closest?.("[data-record-input='host-filter']");
      const step = event.key === "ArrowDown" || (!input && event.key === "j") ? 1
        : event.key === "ArrowUp" || (!input && event.key === "k") ? -1 : 0;
      if (step) {
        event.preventDefault?.();
        const plan = this.recordBeatPlan();
        const choices = recordCardHostChoices(plan, recordCardBeatFor(plan, this.recordStem), this.hostFilter)
          .filter((choice) => choice.sameSection);
        if (choices.length) {
          const index = choices.findIndex((choice) => choice.stem === this.hostSelectedStem);
          this.hostSelectedStem = choices[(Math.max(0, index) + step + choices.length) % choices.length].stem;
          this.paintRecordCard();
        }
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault?.();
        if (this.hostSelectedStem || this.recordHostless()) void this.recordApplyHost(this.hostSelectedStem);
        return;
      }
    }
    return recordCardKeyDownBeforeBeats.call(this, event);
  },
  recordConsumeApplied(result) {
    recordCardConsumeAppliedBeforeBeats.call(this, result);
    const report = result?.report;
    if (report?.prose && this.latestReport) this.latestReport = { ...this.latestReport, prose: report.prose };
    const primary = Array.isArray(report?.records)
      ? report.records.find((row) => row?.stem === this.recordStem)
      : null;
    if (primary && this.latestReport?.record) {
      this.latestReport = {
        ...this.latestReport,
        record: {
          ...this.latestReport.record,
          fingerprint: primary.fingerprint_after || this.latestReport.record.fingerprint,
          properties: Array.isArray(primary.properties) ? primary.properties : this.latestReport.record.properties,
        },
      };
    }
  },
  onOpen() {
    recordCardOnOpenBeforeBeats.call(this);
    const previous = this.recordInputListener;
    try { this.contentEl?.removeEventListener?.("input", previous); } catch (_) {}
    this.recordInputListener = (event) => {
      const input = event?.target?.closest?.("[data-record-input='host-filter']");
      if (input) {
        this.hostFilter = String(input.value || "");
        this.hostCaret = typeof input.selectionStart === "number"
          ? { start: input.selectionStart, end: input.selectionEnd }
          : null;
        this.hostSelectedStem = "";
        this.paintRecordCard();
        return;
      }
      previous?.(event);
    };
    this.contentEl?.addEventListener?.("input", this.recordInputListener);
  },
});

recordCardPaintStage = function recordCardPaintStageWithBeats(card, options, doc) {
  if (options?.stage?.kind === "host") {
    const host = recordCardRegion(card, "stage");
    if (!host) return;
    host.removeAttribute("hidden");
    recordCardPaintHostStage(doc, host, options);
    const input = host.querySelector?.("[data-record-input='host-filter']");
    if (input?.focus) {
      input.focus();
      if (options.hostCaret && typeof input.setSelectionRange === "function") {
        input.setSelectionRange(options.hostCaret.start, options.hostCaret.end);
      }
    }
    return;
  }
  return recordCardPaintStageBeforeBeats(card, options, doc);
};

recordCardPaintAll = function recordCardPaintAllWithBeats(card, sheetModel, options, doc) {
  recordCardPaintAllBeforeBeats(card, sheetModel, options, doc);
  recordCardPaintBeatContext(card, options, doc);
  recordCardPaintManagedOrder(card, options, doc);
};
