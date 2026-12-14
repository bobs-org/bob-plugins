// One reusable resolution sheet for any write that would strand folds.
// It returns a guarded batch envelope and never writes on its own.
function recordStrandedFoldsEnvelope(primary, affected, resolutions, plan, albumStem) {
  if (!primary || !primary.stem || !primary.expect || !Array.isArray(primary.ops)
      || !Array.isArray(affected) || !affected.length || !plan || !albumStem) return null;
  const expectRecords = { [String(primary.stem)]: String(primary.expect) };
  const ops = primary.ops.map((op) => ({ ...op, stem: String(primary.stem) }));
  const seen = new Set([String(primary.stem)]);
  for (const row of affected) {
    const stem = String(row?.stem || "");
    const fingerprint = typeof row?.fingerprint === "string" ? row.fingerprint : "";
    if (!stem || !fingerprint || seen.has(stem)) return null;
    seen.add(stem);
    expectRecords[stem] = fingerprint;
    const resolution = resolutions instanceof Map ? resolutions.get(stem) : resolutions?.[stem];
    if (resolution?.kind === "anchor") {
      ops.push({ op: "field.set", stem, field: "role", value: "anchor" });
      ops.push({ op: "field.unset", stem, field: "host" });
      continue;
    }
    const hostStem = String(resolution?.host || "");
    const fold = recordCardBeatFor(plan, stem) || { stem, section: row.section };
    const candidate = recordCardHostChoices(plan, fold, "")
      .find((beat) => beat.stem === hostStem && beat.sameSection && beat.stem !== primary.stem);
    if (!candidate) return null;
    ops.push({ op: "field.set", stem, field: "host", value: `[[${albumStem}/${hostStem}]]` });
  }
  return {
    schema_version: RECORD_UPDATE_SCHEMA_VERSION,
    expect_records: expectRecords,
    ops,
  };
}

const RecordStrandedFoldsModalBase = typeof Modal === "function"
  ? Modal
  : class RecordStrandedFoldsFallback { constructor(app) { this.app = app; } open() { this.onOpen?.(); } close() { this.onClose?.(); } };

class RecordStrandedFoldsModal extends RecordStrandedFoldsModalBase {
  constructor(app, options = {}) {
    super(app);
    this.plugin = options.plugin || null;
    this.options = options;
    this.affected = Array.isArray(options.affected) ? options.affected : [];
    this.resolutions = new Map();
    this.resolve = typeof options.resolve === "function" ? options.resolve : () => {};
    this.resolved = false;
    this.closed = false;
  }

  recordResolve(value) {
    if (this.resolved) return;
    this.resolved = true;
    try { this.resolve(value); } catch (_) {}
  }

  recordElement(tag, cls, text = "") {
    const node = recordCardEl(recordCardDomDoc(this.contentEl), tag, cls);
    if (text) recordCardText(node, text);
    return node;
  }

  recordCandidates(row) {
    const plan = this.options.plan;
    const primaryStem = String(this.options.primary?.stem || "");
    const fold = recordCardBeatFor(plan, row.stem) || { stem: row.stem, section: row.section };
    return recordCardHostChoices(plan, fold, "").filter((candidate) => candidate.stem !== primaryStem);
  }

  recordSelectionRow(row) {
    const doc = recordCardDomDoc(this.contentEl);
    const section = this.recordElement("section", "bob-stranded-fold-row");
    section.setAttribute("data-stranded-stem", row.stem);
    const title = this.recordElement("div", "bob-stranded-fold-title", `📎 ${row.title || row.stem}`);
    section.appendChild(title);
    if (row.lead) section.appendChild(this.recordElement("p", "bob-stranded-fold-lead", row.lead));
    const select = recordCardEl(doc, "select", "bob-stranded-fold-resolution");
    select.setAttribute("aria-label", `Resolve ${row.title || row.stem}`);
    select.setAttribute("data-stranded-select", row.stem);
    const empty = recordCardEl(doc, "option", "");
    empty.setAttribute("value", "");
    recordCardText(empty, "Choose what happens to this fold…");
    select.appendChild(empty);
    const anchor = recordCardEl(doc, "option", "");
    anchor.setAttribute("value", "anchor");
    recordCardText(anchor, "Make it an anchor");
    select.appendChild(anchor);
    for (const candidate of this.recordCandidates(row)) {
      const option = recordCardEl(doc, "option", "");
      option.setAttribute("value", `host:${candidate.stem}`);
      if (!candidate.sameSection) {
        option.disabled = true;
        option.setAttribute("title", `Different section · ${candidate.sectionName}`);
      }
      if (candidate.leadText) option.setAttribute("title", candidate.leadText);
      recordCardText(option, `Keep as a fold · ${candidate.title} · ${candidate.sectionName}`);
      select.appendChild(option);
    }
    select.addEventListener?.("change", () => {
      const value = String(select.value || "");
      if (value === "anchor") this.resolutions.set(row.stem, { kind: "anchor" });
      else if (value.startsWith("host:")) this.resolutions.set(row.stem, { kind: "host", host: value.slice(5) });
      else this.resolutions.delete(row.stem);
      this.recordPaintApplyButton();
    });
    section.appendChild(select);
    return section;
  }

  recordPaintApplyButton() {
    const button = this.contentEl?.querySelector?.("[data-stranded-apply]");
    if (button) button.disabled = this.resolutions.size !== this.affected.length;
  }

  recordSubmit() {
    const envelope = recordStrandedFoldsEnvelope(
      this.options.primary,
      this.affected,
      this.resolutions,
      this.options.plan,
      this.options.albumStem,
    );
    if (!envelope) return;
    this.recordResolve(envelope);
    this.close();
  }

  recordCancel() {
    this.recordResolve(null);
    this.close();
  }

  onOpen() {
    try {
      this.modalEl?.addClass?.("bob-stranded-folds-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", "Resolve stranded folds");
    } catch (_) {}
    try { this.contentEl?.empty?.(); } catch (_) {}
    const doc = recordCardDomDoc(this.contentEl);
    const title = recordCardEl(doc, "h2", "bob-stranded-folds-title");
    recordCardText(title, "Keep these folds in the draft");
    this.contentEl?.appendChild?.(title);
    const intro = recordCardEl(doc, "p", "bob-stranded-folds-intro");
    recordCardText(intro, "Choose a new same-section anchor for each fold, or make the fold an anchor. Bob applies the whole resolution with the original change in one write.");
    this.contentEl?.appendChild?.(intro);
    for (const row of this.affected) this.contentEl?.appendChild?.(this.recordSelectionRow(row));
    const actions = recordCardEl(doc, "div", "bob-stranded-folds-actions");
    const cancel = recordCardEl(doc, "button", "bob-record-card-action");
    cancel.setAttribute("type", "button");
    cancel.setAttribute("data-stranded-cancel", "true");
    recordCardText(cancel, "Cancel");
    cancel.addEventListener?.("click", () => this.recordCancel());
    actions.appendChild(cancel);
    const apply = recordCardEl(doc, "button", "bob-record-card-action is-primary");
    apply.setAttribute("type", "button");
    apply.setAttribute("data-stranded-apply", "true");
    apply.disabled = this.affected.length === 0;
    recordCardText(apply, "Apply together");
    apply.addEventListener?.("click", () => this.recordSubmit());
    actions.appendChild(apply);
    this.contentEl?.appendChild?.(actions);
    this.recordClickListener = (event) => {
      const button = event?.target?.closest?.("[data-stranded-cancel]");
      if (button) { event.preventDefault?.(); this.recordCancel(); }
    };
    this.contentEl?.addEventListener?.("click", this.recordClickListener);
    apply.focus?.();
  }

  onClose() {
    this.closed = true;
    try { this.contentEl?.removeEventListener?.("click", this.recordClickListener); } catch (_) {}
    if (!this.resolved) this.recordResolve(null);
    try { this.contentEl?.empty?.(); } catch (_) {}
    if (this.plugin?.strandedFoldsModal === this) this.plugin.strandedFoldsModal = null;
  }
}

class BobLedgerToolsStrandedFoldsMixin {
  openStrandedFoldsSheet(options = {}) {
    if (this.apiRecordBatchUpdateCapable?.() !== true) {
      return Promise.resolve(null);
    }
    try { this.strandedFoldsModal?.close?.(); } catch (_) {}
    return new Promise((resolve) => {
      const modal = new RecordStrandedFoldsModal(this.app, { ...options, plugin: this, resolve });
      this.strandedFoldsModal = modal;
      try { modal.open(); } catch (_) { modal.recordResolve(null); }
    });
  }

  async recordRunBatchEnvelope(envelope, options = {}) {
    if (this.apiRecordBatchUpdateCapable?.() !== true) {
      return { ok: false, code: "needs-bob", message: "Update Bob to support record_batch_v1 before resolving these folds." };
    }
    return recordUpdateApplyBatch(this, { ...options, envelope });
  }
}

const recordSettleApplyResultBeforeStranded = RecordCardModal.prototype.recordSettleApplyResult;
const recordUndoBeforeStranded = RecordCardModal.prototype.recordUndo;

Object.assign(RecordCardModal.prototype, {
  async recordSettleApplyResult(result, ops, pending) {
    const affected = Array.isArray(result?.affected)
      ? result.affected
      : (Array.isArray(result?.report?.error?.affected) ? result.report.error.affected : []);
    if (result?.ok === false && result.code === "prose_anchor_has_folds" && affected.length
        && this.recordPlugin?.apiRecordBatchUpdateCapable?.() === true) {
      const plan = this.recordBeatPlan();
      const current = recordCardShowRecord(this.latestReport);
      const envelope = await this.recordPlugin.openStrandedFoldsSheet({
        type: this.recordType,
        albumStem: this.recordType,
        albumPath: this.albumPath,
        plan,
        affected,
        primary: {
          stem: this.recordStem,
          expect: current?.fingerprint || "",
          ops: this.recordOps(ops),
        },
      });
      this.pendingRoleFold = false;
      if (envelope) {
        this.statusKind = "saving";
        this.refusalMessage = "";
        this.paintRecordCard();
        const paths = [this.recordPath, ...affected.map((row) => row.path)].filter(Boolean);
        result = await this.recordPlugin.recordRunBatchEnvelope(envelope, {
          type: this.recordType,
          recordPath: this.recordPath,
          albumPath: this.albumPath,
          savePaths: paths,
        });
      }
    }
    return recordSettleApplyResultBeforeStranded.call(this, result, ops, pending);
  },
  async recordUndo() {
    const saved = this.recordPlugin?.recordUpdateLastUndo?.(this.recordPath);
    const envelope = saved?.batchEnvelope || this.recordBatchUndoEnvelope;
    if (!envelope) return recordUndoBeforeStranded.call(this);
    if (this.pendingApply || this.closed) return null;
    this.pendingApply = true;
    this.statusKind = "saving";
    this.paintRecordCard();
    const plan = this.recordBeatPlan();
    const paths = Object.keys(envelope.expect_records || {}).map((stem) => recordCardBeatFor(plan, stem)?.path).filter(Boolean);
    const result = await this.recordPlugin.recordRunBatchEnvelope(envelope, {
      type: this.recordType,
      recordPath: this.recordPath,
      albumPath: this.albumPath,
      savePaths: paths,
    });
    if (this.closed) return result;
    this.pendingApply = false;
    if (result?.ok === true && result.changed === true) {
      this.recordBatchUndoEnvelope = result.report?.inverse || null;
      this.recordConsumeApplied(result);
      this.statusKind = "saved";
      this.announce = recordCardLiveAnnouncement("saved");
    } else {
      this.statusKind = "refusal";
      this.refusalMessage = result?.message || result?.report?.error?.message || "The beat change could not be undone.";
      this.refusalHint = result?.hint || result?.report?.error?.hint || "Refresh the record and try again.";
    }
    this.paintRecordCard();
    return result;
  },
});
