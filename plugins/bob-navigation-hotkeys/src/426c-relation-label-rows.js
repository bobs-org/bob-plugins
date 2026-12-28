// Two-line relation-label rows: the label's facts on line one, its sentence
// on line two (`docs/task-relations.md` §16, RV11). Also what a relation
// badge says on hover in the Links stages.
const RELATION_LABEL_NO_DESCRIPTION = "No description yet";
const RELATION_CLOSE_AFTER_BADGE = "✓ completes later";

function relationLabelRowMeaning(row) {
  const description = typeof row.description === "string" ? row.description : "";
  // Ledger Tools has no row for a configured label nothing uses yet, so its
  // missing sentence is noticed here.
  const unusedEffect = !row.count && Boolean(
    row.configuredCancel || row.configuredComplete || row.configuredSuccessor || row.configuredMerge ||
      row.configuredAgentWait || row.configuredCloseAfter,
  );
  return {
    inverse: row.inverse || relationInverseForLabel(row.label || row.name) || null,
    description,
    undescribed: !description && row.hidden !== true && (row.undescribed === true || unusedEffect),
  };
}

function relationLabelLinkCount(count) {
  return `${count} ${count === 1 ? "link" : "links"}`;
}

function relationLabelEffects(label, closeConfig) {
  const effect = relationLabelEffectForKey(label, closeConfig);
  return {
    configuredCancel: effect === "cancel",
    configuredComplete: effect === "complete",
    configuredCloseAfter: effect === "closeAfter",
    configuredSuccessor: effect === "successor",
    configuredMerge: effect === "merge",
    configuredAgentWait: relationLabelHoldsAgents(label, closeConfig),
    configuredMovesDependents: relationCloseMovesDependents(label, closeConfig),
  };
}

function renderRelationLabelBadges(el, item) {
  const badge = (kind, text) =>
    el.createSpan({ cls: `bob-cnp-relation-label-badge bob-cnp-relation-${kind}-meta`, text });
  const moves = item.configuredMovesDependents === true;
  if (item.configuredCancel) badge("cancel", moves ? relationMoveLabelRowMeta("cancel") : "⊘ cancels");
  if (item.configuredComplete) badge("complete", moves ? relationMoveLabelRowMeta("complete") : "✓ completes");
  if (item.configuredCloseAfter) badge("close-after", RELATION_CLOSE_AFTER_BADGE);
  if (item.configuredSuccessor) badge("successor", relationSuccessorSuggestionMeta());
  if (item.configuredMerge) badge("merge", relationMergeSuggestionMeta());
  if (item.configuredAgentWait) badge("agent-wait", AGENT_WAIT_COPY_HOLDS);
}

// Line one: label, inverse, then the facts pushed to the right edge. Returns
// the facts element so a caller can add to it.
function renderRelationLabelTitle(textEl, item, query) {
  const titleEl = textEl.createDiv({ cls: "bob-cnp-row-title bob-cnp-relation-label-title" });
  appendHighlighted(
    titleEl.createSpan({ cls: "bob-cnp-relation-label-name" }),
    item.plain ? "Plain link (no relation)" : item.label,
    query,
  );
  if (item.inverse) {
    titleEl.createSpan({ cls: "bob-cnp-relation-label-inverse", text: `⇄ ${item.inverse}` });
  }
  const factsEl = titleEl.createSpan({ cls: "bob-cnp-relation-label-facts" });
  if (item.hidden) factsEl.createSpan({ cls: "bob-cnp-relation-label-badge", text: "◌ hidden" });
  if (Number.isInteger(item.count) && item.count > 0) {
    factsEl.createSpan({ cls: "bob-cnp-relation-label-badge", text: relationLabelLinkCount(item.count) });
  }
  renderRelationLabelBadges(factsEl, item);
  return factsEl;
}

// Line two is always there, so a row never changes height. It is cut with an
// ellipsis and shown in full on hover.
function renderRelationLabelLineTwo(textEl, line) {
  const el = textEl.createDiv({
    cls: `bob-cnp-row-meta bob-cnp-relation-label-meaning ${line.cls || ""}`.trim(),
    text: line.text || "\u00a0",
  });
  if (line.text) el.setAttribute("title", line.text);
}

// A temporary state takes over line two while it lasts; otherwise it holds
// the label's sentence.
function relationLabelLineTwo(item) {
  if (item.disabledReason) {
    return {
      cls: item.configuredComplete
        ? "bob-cnp-relation-complete-disabled-meta"
        : "bob-cnp-relation-cancel-disabled-meta",
      text: item.disabledReason,
    };
  }
  if (item.warning) return { cls: "bob-cnp-relation-label-warning", text: item.warningText };
  if (item.oneOff) return { cls: "bob-cnp-relation-label-one-off", text: "◌ one-off · will stay hidden" };
  if (item.ghost) {
    return {
      cls: "bob-cnp-relation-label-ghost-meta",
      text: item.hidden ? "hidden everywhere · ⌃D undo" : "visible everywhere · ⌃D hide",
    };
  }
  if (item.plain) return { text: "Connects the two tasks without saying how" };
  if (item.description) return { text: item.description };
  if (item.hidden) return { cls: "bob-cnp-relation-label-hidden-meta", text: "hidden everywhere · ⌃D unhide" };
  if (item.undescribed) return { cls: "is-missing", text: RELATION_LABEL_NO_DESCRIPTION };
  if (item.naming && item.naming.ask) return { text: "New label · ↵ asks what it means" };
  if (item.naming && item.naming.undescribed) return { cls: "is-missing", text: RELATION_LABEL_NO_DESCRIPTION };
  return {};
}

class BulletPropertyPickerRelationLabelRowsMixin extends FilteredPickerModal {
  renderRelationLabelItem(item, rowEl, query) {
    if (item && item.kind === "relation-label-heading") {
      addElementClasses(rowEl, "bob-cnp-task-value-row", "is-disabled", "is-relation-label-heading");
      rowEl.setAttribute("aria-disabled", "true");
      rowEl.createDiv({ cls: "bob-cnp-section-header", text: "── Hidden ──" });
      return;
    }
    if (!item || item.kind === "relation-label-invalid") {
      addElementClasses(rowEl, "bob-cnp-task-value-row", "is-disabled");
      rowEl.setAttribute("aria-disabled", "true");
      const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
      textEl.createDiv({
        cls: "bob-cnp-row-title",
        text: (item && item.reason) || "That relation cannot be used",
      });
      return;
    }
    addElementClasses(
      rowEl,
      "bob-cnp-task-value-row",
      item.typed ? "is-create" : "is-existing",
      item.hidden ? "is-relation-label-hidden" : "",
      item.ghost ? "is-relation-label-ghost" : "",
      item.warning ? "is-relation-label-warning" : "",
      item.disabled ? "is-disabled" : "",
      item.disabled
        ? item.configuredComplete
          ? "is-relation-complete-disabled"
          : "is-relation-cancel-disabled"
        : "",
    );
    if (item.disabled) rowEl.setAttribute("aria-disabled", "true");
    const rowIcon = rowEl.createDiv({ cls: "bob-cnp-row-icon" });
    applyIcon(rowIcon, item.plain ? "link" : "link-2");
    const textEl = rowEl.createDiv({ cls: "bob-cnp-row-text" });
    const factsEl = renderRelationLabelTitle(textEl, item, query);
    if (item === (this.visibleItems || [])[this.relationLabelTabIndex()]) {
      factsEl.createEl("kbd", { cls: "bob-cnp-kbd", text: "⇥" });
    }
    renderRelationLabelLineTwo(textEl, relationLabelLineTwo(item));
  }

  // The row Tab accepts: the highlighted suggestion, or from row zero the top
  // visible match. -1 when nothing matches.
  relationLabelTabIndex() {
    const items = this.visibleItems || [];
    const selected = items[this.selectedIndex];
    if (selected && selected.typed !== true && selected.plain !== true && this.selectedIndex !== 0) {
      return this.selectedIndex;
    }
    if (selected && selected.key && selected.key === this.relationLabelTopMatchKey && selected.hidden !== true) {
      return 0;
    }
    return items.findIndex((row, index) =>
      index > 0 && row && row.kind === "relation-label" && row.hidden !== true && row.ghost !== true,
    );
  }

  relationLabelMeaning(label) {
    try {
      const api = this.relationLabelsApi();
      return String((api && typeof api.meaning === "function" && api.meaning(label)) || "");
    } catch (_error) {
      return "";
    }
  }

  // The same two lines a label pill shows in a note: the stored direction,
  // then the sentence. "It" is always the task on the left.
  relationBadgeHover(item) {
    const label = String(item.storedLabel || item.label || "");
    const sources = this.vaultStage && Array.isArray(this.vaultStage.sources) ? this.vaultStage.sources : [];
    const here = sources.length > 1 ? "these tasks" : "this task";
    const other = `“${cleanTaskDisplayText(item.displayText || item.text || "") || "that task"}”`;
    const link = item.incoming === true || this.isLinkedFromStage()
      ? `${other} — ${label} → ${here}`
      : `${here} — ${label} → ${other}`;
    return [link, this.relationLabelMeaning(label)].filter(Boolean).join("\n");
  }
}
