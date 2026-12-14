// One sheet for any write that would strand folds: the anchor's change, plus
// an answer for each fold it carries. It returns a guarded batch envelope and
// never writes on its own. The Record Card editor, the Beats cabinet, and the
// Beats sheet all open this one.
function recordStrandedAffected(result) {
  if (result?.ok !== false || result.code !== "prose_anchor_has_folds") return [];
  const rows = Array.isArray(result.affected) ? result.affected : result.report?.error?.affected;
  return Array.isArray(rows) ? rows : [];
}

function recordStrandedFolds(count) {
  return `${count} fold${count === 1 ? "" : "s"}`;
}

// The anchor's own change, read as one its folds could share. `all(count)` and
// `one` are the labels, `opsFor(stem)` the ops. Null when there is no such
// reading, for example after a role is cleared.
function recordStrandedSame(primary, plan) {
  const own = (primary?.ops || []).filter((op) => !op.stem || op.stem === primary.stem);
  const op = (field) => own.find((item) => item.field === field);
  const value = (item) => (item?.op === "field.set" ? String(item.value || "") : "");
  const apply = (field, next) => (stem) => [next
    ? { op: "field.set", stem, field, value: next }
    : { op: "field.unset", stem, field }];
  const these = (count) => (count === 1 ? "this fold" : `these ${count}`);
  if (value(op("role")) === "fold") {
    const link = value(op("host"));
    const host = link.replace(/^\[\[|\]\]$/g, "").split("|")[0].split("/").pop();
    const title = recordCardBeatFor(plan, host)?.title || host;
    return {
      host, opsFor: apply("host", link),
      all: (count) => (link ? `📎 Put ${these(count)} under “${title}” too` : `📎 Leave ${these(count)} without a host too`),
      one: link ? `Put it under “${title}” too` : "Leave it without a host too",
    };
  }
  const sectionField = plan?.sectionField || "section";
  if (op(sectionField)) {
    const next = value(op(sectionField));
    const name = plan?.sections.find((row) => row.value === next)?.name || next;
    const where = name ? `to ${name}` : "out of the section";
    return {
      opsFor: apply(sectionField, next),
      all: (count) => `→ Move ${these(count)} ${where} too`, one: `Move it ${where} too`,
    };
  }
  const status = value(op("status"));
  if (!status) return null;
  const words = { cut: ["Cut", ""], later: ["Keep", " for later"] }[status]
    || ["Set", ` to ${BEATS_STATUS[status]?.label || status}`];
  return {
    opsFor: apply("status", status),
    all: (count) => `${BEATS_STATUS[status]?.icon || "•"} ${words[0]} ${these(count)}${words[1]} too`,
    one: `${words[0]} it${words[1]} too`,
  };
}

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
    if (resolution?.kind === "same") {
      const same = recordStrandedSame(primary, plan);
      if (!same) return null;
      ops.push(...same.opsFor(stem));
      continue;
    }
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

// The end of "Cut “Webs”": what the answers did with its folds.
function recordStrandedDone(envelope, primaryStem, plan) {
  const opsOf = (stem) => envelope.ops.filter((op) => op.stem === stem);
  const same = recordStrandedSame({ stem: primaryStem, ops: opsOf(primaryStem) }, plan);
  const folds = Object.keys(envelope.expect_records).filter((stem) => stem !== primaryStem);
  const shared = same
    ? folds.filter((stem) => JSON.stringify(opsOf(stem)) === JSON.stringify(same.opsFor(stem))).length
    : 0;
  if (!shared) return ` · its ${recordStrandedFolds(folds.length)} stay${folds.length === 1 ? "s" : ""}`;
  return shared === folds.length
    ? ` · its ${recordStrandedFolds(folds.length)} too`
    : ` · ${shared} of its ${recordStrandedFolds(folds.length)} too`;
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

  recordSame() {
    return recordStrandedSame(this.options.primary, this.options.plan);
  }

  // The other anchors a fold can go to. The one the anchor itself goes under
  // is already the "too" answer.
  recordCandidates(row) {
    const plan = this.options.plan;
    const taken = [String(this.options.primary?.stem || ""), this.recordSame()?.host].filter(Boolean);
    const fold = recordCardBeatFor(plan, row.stem) || { stem: row.stem, section: row.section };
    return recordCardHostChoices(plan, fold, "")
      .filter((candidate) => candidate.sameSection && !taken.includes(candidate.stem));
  }

  recordSelectionRow(row) {
    const doc = recordCardDomDoc(this.contentEl);
    const section = this.recordElement("section", "bob-stranded-fold-row");
    section.setAttribute("data-stranded-stem", row.stem);
    section.appendChild(this.recordElement("div", "bob-stranded-fold-title", `📎 ${row.title || row.stem}`));
    if (row.lead) section.appendChild(this.recordElement("p", "bob-stranded-fold-lead", row.lead));
    const select = recordCardEl(doc, "select", "bob-stranded-fold-resolution");
    select.setAttribute("aria-label", `What happens to ${row.title || row.stem}`);
    select.setAttribute("data-stranded-select", row.stem);
    const option = (value, text, title = "") => {
      const node = recordCardEl(doc, "option", "");
      node.setAttribute("value", value);
      if (title) node.setAttribute("title", title);
      recordCardText(node, text);
      select.appendChild(node);
    };
    option("", "Choose what happens to this fold…");
    const same = this.recordSame();
    if (same) option("same", same.one);
    for (const candidate of this.recordCandidates(row)) {
      option(`host:${candidate.stem}`, `Put it under ⚓ ${candidate.title}`, candidate.leadText);
    }
    option("anchor", "Make it an anchor");
    select.addEventListener?.("change", () => {
      const value = String(select.value || "");
      if (!value) this.resolutions.delete(row.stem);
      else this.resolutions.set(row.stem, value.startsWith("host:") ? { kind: "host", host: value.slice(5) } : { kind: value });
      this.recordPaintApplyButton();
    });
    section.appendChild(select);
    return section;
  }

  recordPaintApplyButton() {
    const button = this.contentEl?.querySelector?.("[data-stranded-apply]");
    if (button) button.disabled = !this.affected.length || this.resolutions.size !== this.affected.length;
  }

  recordSubmit(resolutions = this.resolutions) {
    const envelope = recordStrandedFoldsEnvelope(
      this.options.primary,
      this.affected,
      resolutions,
      this.options.plan,
      this.options.albumStem,
    );
    if (!envelope) {
      const problem = this.contentEl?.querySelector?.("[data-stranded-problem]");
      if (problem) recordCardText(problem, "These beats have changed. Cancel, then try again.");
      return;
    }
    this.recordResolve(envelope);
    this.close();
  }

  recordCancel() {
    this.recordResolve(null);
    this.close();
  }

  recordButton(className, text, attribute, onClick) {
    const button = recordCardEl(recordCardDomDoc(this.contentEl), "button", className);
    button.setAttribute("type", "button");
    button.setAttribute(attribute, "true");
    recordCardText(button, text);
    button.addEventListener?.("click", (event) => { event?.preventDefault?.(); onClick(); });
    return button;
  }

  onOpen() {
    const primary = this.options.primary || {};
    const name = primary.title || recordCardBeatFor(this.options.plan, primary.stem)?.title || primary.stem || "This anchor";
    const title = `“${name}” carries ${recordStrandedFolds(this.affected.length)}`;
    try {
      this.modalEl?.addClass?.("bob-stranded-folds-modal");
      this.modalEl?.setAttribute?.("role", "dialog");
      this.modalEl?.setAttribute?.("aria-modal", "true");
      this.modalEl?.setAttribute?.("aria-label", title);
    } catch (_) {}
    try { this.contentEl?.empty?.(); } catch (_) {}
    const content = this.contentEl;
    content?.appendChild?.(this.recordElement("h2", "bob-stranded-folds-title", title));
    content?.appendChild?.(this.recordElement("p", "bob-stranded-folds-intro",
      "Say what happens to them. Bob writes every answer together with the anchor's own change."));
    const same = this.recordSame();
    let first = null;
    if (same && this.affected.length) {
      first = this.recordButton("bob-record-card-action is-primary bob-stranded-folds-same", same.all(this.affected.length),
        "data-stranded-same", () => this.recordSubmit(new Map(this.affected.map((row) => [row.stem, { kind: "same" }]))));
      content?.appendChild?.(first);
      content?.appendChild?.(this.recordElement("p", "bob-stranded-folds-or",
        this.affected.length === 1 ? "Or choose for it:" : "Or choose one by one:"));
    }
    for (const row of this.affected) content?.appendChild?.(this.recordSelectionRow(row));
    const problem = this.recordElement("p", "bob-stranded-folds-problem");
    problem.setAttribute("data-stranded-problem", "true");
    problem.setAttribute("role", "alert");
    content?.appendChild?.(problem);
    const actions = this.recordElement("div", "bob-stranded-folds-actions");
    actions.appendChild(this.recordButton("bob-record-card-action", "Cancel", "data-stranded-cancel", () => this.recordCancel()));
    actions.appendChild(this.recordButton("bob-record-card-action is-primary", "Apply together", "data-stranded-apply", () => this.recordSubmit()));
    content?.appendChild?.(actions);
    this.recordPaintApplyButton();
    bobCardWireCloseKeys(this, { backOut: () => this.recordCancel() });
    (first || content?.querySelector?.("[data-stranded-select]"))?.focus?.();
  }

  onClose() {
    this.closed = true;
    bobCardUnwireCloseKeys(this);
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
    const affected = recordStrandedAffected(result);
    if (affected.length && this.recordPlugin?.apiRecordBatchUpdateCapable?.() === true) {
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
