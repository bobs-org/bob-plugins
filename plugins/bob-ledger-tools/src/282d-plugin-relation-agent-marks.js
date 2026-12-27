// --- Agent marks on the rows of links that hold an agent ----------------------
// `BobLedgerToolsRelationAgentMarksMixin`, installed in
// `310-install-methods.js`. A LINKS or LINKED FROM entry whose label is in
// `relations.agent_wait_labels` shows the other task's robot and machine, like
// any other link to it: right after its chip, or after the link itself while
// the row shows as text. Other managed rows show none. The mark and its click
// are the task link's own (`149a`, `284c`). Contract: `docs/agent-chips.md`.

// The mark after a relation chip. The empty title keeps the row's own title
// from showing as a second tooltip.
function buildRelationAgentMark(doc, chip, open) {
  const host = buildTaskLinkAgentMarkElement(doc, chip.agentMark);
  if (!host) return null;
  host.setAttribute("title", "");
  if (chip.agentMark.armed && open) armAgentChipCard(host, (event) => open(chip, event));
  return host;
}

// A rendered relation row as its source line, and its links to blocks in order.
function relationReadingRowSource(li) {
  const anchors = [];
  const read = (parent) => Array.from(parent.childNodes).map((node) => {
    if (node.nodeType === 3) return node.nodeValue;
    const tag = node.nodeType === 1 ? node.tagName.toUpperCase() : "";
    if (!tag || tag === "UL" || tag === "OL" || tag === "INPUT" || taskLinkAgentMarkReadingIsHost(node)) return "";
    if (tag === "STRONG" || tag === "B") return `**${node.textContent}**`;
    const href = tag === "A" ? node.getAttribute("data-href") || node.getAttribute("href") || "" : "";
    if (!/#(?:\^|%5e)/i.test(href)) return read(node);
    anchors.push(node);
    return `[[${taskLinkMarkDecodeDest(href)}|${node.textContent}]]`;
  }).join("");
  return { line: `- ${read(li).replace(/\s+/g, " ").trim()}`, anchors };
}

class BobLedgerToolsRelationAgentMarksMixin {
  relationAgentMarksShown() {
    return Boolean(this.agentChipsEnabled) && this.agentWaitsRule().holds;
  }

  relationLabelHoldsAgent(label) {
    return Boolean(label) && this.agentWaitsRule().labels.has(relationLabelKey(label));
  }

  // --- Live Preview ------------------------------------------------------------

  // The links of a relation row's source line that may carry a mark.
  relationAgentMarkSpans(text, excluded) {
    const { verdict, entries } = parseTaskRelationLine(text);
    if (verdict !== "accepted") return [];
    let from = 0;
    return taskLinkMarkSpans(text, excluded).filter(({ linkpath, blockId }) => {
      const at = entries.findIndex((entry, index) =>
        index >= from && !entry.embedded && entry.target === linkpath && entry.blockId === blockId);
      if (at < 0) return false;
      from = at + 1;
      return this.relationLabelHoldsAgent(entries[at].label);
    });
  }

  // What the marks of one paint of an editor share, or null when it draws none.
  relationAgentMarkPass(view, sourcePath) {
    if (!this.relationAgentMarksShown()) return null;
    const { doc } = view.state;
    return {
      sourcePath, doc, liveDoc: this.taskLinkMarkDocModelFor(doc, sourcePath),
      now: this.taskLinkAgentMarksNow(), memo: new Map(), connected: this.taskLinkAgentMarksViewConnected(view),
    };
  }

  relationAgentMarkOf({ linkpath, blockId }, pass) {
    const { sourcePath, doc, liveDoc, now, memo, connected } = pass;
    const { mark, waited } = this.taskLinkAgentMarkResolve({ linkpath, blockId, sourcePath, liveDoc, doc }, { now, memo });
    if (waited) this.taskLinkAgentMarksAwaitingIndex = true;
    this.taskLinkAgentMarksNoteModel(mark, { connected });
    return mark;
  }

  // The mark is part of the chip's model, so its row is drawn again when it
  // changes.
  markRelationAgentChips(model, pass) {
    if (!pass) return;
    for (const chip of model.chips) {
      if (!this.relationLabelHoldsAgent(chip.label)) continue;
      const mark = this.relationAgentMarkOf(relationChipLink(chip), pass);
      if (mark) chip.agentMark = mark;
    }
  }

  // The marks of a row that shows as text: the caret is on it, or relation
  // chips are off. `[position, decoration]`, in order.
  relationAgentMarkRanges(line, pass) {
    if (!pass || pass.liveDoc.ctx.inert(line.number - 1)) return [];
    const ranges = [];
    for (const span of this.relationAgentMarkSpans(line.text, pass.liveDoc.ctx.excluded(line.number - 1))) {
      const mark = this.relationAgentMarkOf(span, pass);
      if (!mark) continue;
      const widget = new TaskLinkAgentMarkWidget(mark, this.taskLinkAgentMarkEditorOpener());
      ranges.push([line.from + span.end, Decoration.widget({ widget, side: TASK_LINK_AGENT_MARK_SIDE })]);
    }
    return ranges;
  }

  // A click on the mark of a Live Preview chip, over the text on screen.
  openRelationAgentMark(chip, sourcePath, view, event) {
    const doc = view && view.state ? view.state.doc : null;
    const liveDoc = doc ? this.taskLinkMarkDocModelFor(doc, sourcePath) : null;
    return this.activateTaskLinkAgentMark({ ...relationChipLink(chip), sourcePath, liveDoc, doc }, event);
  }

  // --- Reading view ------------------------------------------------------------

  // Called for each rendered chip. From here on the sweep keeps its mark right.
  trackRelationReadingAgentMark(anchor, chip, sourcePath) {
    this.relationReadingLabels = this.relationReadingLabels || new WeakMap();
    this.relationReadingLabels.set(anchor, chip.label);
    anchor.setAttribute(TASK_LINK_AGENT_MARK_READING_ATTR, sourcePath);
    this.taskLinkAgentMarkReadingTrack(anchor);
    this.taskLinkAgentMarkReadingReconcile(anchor, sourcePath);
  }

  // Whether a rendered link sits on a relation row, as a chip or as text, under
  // a label that holds an agent.
  relationReadingLinkHoldsAgent(anchor) {
    try {
      if (!this.relationAgentMarksShown()) return false;
      const li = this.taskLinkMarkReadingClosestListItem(anchor);
      if (!li || this.taskLinkAgentMarkReadingContainerExcluded(li.parentNode)) return false;
      if (this.relationReadingLabels && this.relationReadingLabels.has(anchor)) {
        return this.relationLabelHoldsAgent(this.relationReadingLabels.get(anchor));
      }
      const { line, anchors } = relationReadingRowSource(li);
      const { verdict, entries } = parseTaskRelationLine(line);
      const at = anchors.indexOf(anchor);
      return verdict === "accepted" && entries.length === anchors.length && at >= 0 &&
        this.relationLabelHoldsAgent(entries[at].label);
    } catch (error) {
      return false;
    }
  }
}

// The link a chip stands for, as its row stores it.
function relationChipLink({ linktext, blockId }) {
  return { linkpath: linktext.slice(0, linktext.lastIndexOf("#^")), blockId };
}
