// --- Agent waits: both views and the click -------------------------------------
// `BobLedgerToolsAgentWaitMarksMixin`, installed in `310-install-methods.js`.
// **Toggle agent chips** shows and hides these marks with the chips. The
// models and the elements are `142v`, the answers `271q`.

let agentWaitsRefreshEffect = null;
function ensureAgentWaitsRefresh() {
  if (!agentWaitsRefreshEffect && StateEffect) agentWaitsRefreshEffect = StateEffect.define();
  return agentWaitsRefreshEffect;
}

// Chips that Reading view may already have put where a mark goes.
const AGENT_WAIT_READING_BEFORE_RE = /(?:^|\s)(?:bob-agent-chip|bob-todo-pill|bob-answered-pill)(?:\s|$)/;

class BobLedgerToolsAgentWaitMarksMixin {
  setupAgentWaitMarks() {
    try {
      this.agentWaitMarksActive = true;
      this.agentWaitReadingViews = new Map();
      this.agentWaitReadingRows = new WeakMap();
      this.setupAgentWaits();
      const extension = this.createAgentWaitMarksExtension();
      if (extension) this.registerEditorExtension(extension);
      // After the agent chips (63), so a mark lands behind its chip.
      this.registerMarkdownPostProcessor((el, ctx) => this.renderAgentWaitMarksIn(el, ctx), 64);
      this.register(() => this.teardownAgentWaitMarks());
    } catch (error) {
      // A mark never breaks plugin startup.
    }
  }

  // Reading view keeps its DOM when the plugin unloads.
  teardownAgentWaitMarks() {
    this.agentWaitMarksActive = false;
    for (const el of this.agentWaitReadingViews.keys()) {
      for (const mark of Array.from(el.querySelectorAll(`.${AGENT_WAIT_CHIP_CLASS}, .${AGENT_NEXT_MARK_CLASS}`))) {
        mark.remove();
      }
    }
    this.agentWaitReadingViews.clear();
  }

  refreshAgentWaitMarks() {
    const effect = ensureAgentWaitsRefresh();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown") || []) {
      try {
        const cm = leaf.view.editor && leaf.view.editor.cm;
        if (cm && effect) cm.dispatch({ effects: effect.of(null) });
      } catch (error) {
        // One closing editor never stops the others.
      }
    }
    for (const record of this.agentWaitReadingViews.values()) this.sweepAgentWaitMarks(record);
  }

  // --- Live Preview ------------------------------------------------------------

  createAgentWaitMarksExtension() {
    if (!ViewPlugin || !Decoration || !AgentWaitWidget || !editorInfoField || !editorLivePreviewField) return null;
    const plugin = this;
    const AgentWaitMarks = class {
      constructor(view) {
        this.decorations = plugin.buildAgentWaitDecorations(view.state);
      }

      // Every mark of the note at once, from indexes keyed by task. So cursor
      // moves and scrolls cost nothing.
      update(update) {
        if (!update.docChanged && !editorUpdateNeedsFullRender(update, ensureAgentWaitsRefresh())) return;
        this.decorations = plugin.buildAgentWaitDecorations(update.state);
      }
    };
    return ViewPlugin.fromClass(AgentWaitMarks, { decorations: (value) => value.decorations });
  }

  buildAgentWaitDecorations(state) {
    try {
      if (!this.agentWaitMarksActive || !this.agentChipsEnabled || !this.agentWaitsRule().holds) return Decoration.none;
      const file = state.field(editorLivePreviewField) && state.field(editorInfoField)?.file;
      if (!file) return Decoration.none;
      const ranges = [];
      const add = (lineNumber, offset, model, side) => {
        const line = model && state.doc.line(lineNumber);
        const at = line ? offset(line.text) : -1;
        if (at < 0) return;
        const widget = new AgentWaitWidget(model, (shown, newTab) => this.openAgentWaitMark(shown, file.path, newTab));
        ranges.push(Decoration.widget({ widget, side }).range(line.from + at));
      };
      for (const [line, waits] of this.agentWaitsForDoc(file.path, state.doc)) {
        add(line + 1, agentWaitChipOffset, agentWaitChipModel(waits), AGENT_WAIT_CHIP_SIDE);
      }
      const folder = this.agentWalkFolder();
      for (const [lineNumber, model] of this.agentNextMarksIn(file.path, () => taskAnatomyNoteModelForDoc(state.doc))) {
        add(lineNumber, (text) => agentNextMarkOffset(text, folder), model, AGENT_NEXT_MARK_SIDE);
      }
      return Decoration.set(ranges, true);
    } catch (error) {
      return Decoration.none;
    }
  }

  // `[one-based line, model]` for each task of a note that a tagged one waits
  // for. `noteFor` runs only when there is one.
  agentNextMarksIn(path, noteFor) {
    const { targets, paths } = this.agentWaitsSnapshot();
    const marks = [];
    if (!paths.has(path)) return marks;
    let note = null;
    for (const [locator, entries] of targets) {
      const target = agentWaitLocated(locator);
      if (target.path !== path) continue;
      note = note || noteFor();
      const lines = (note && agentWaitNoteFacts(note).blocks.get(target.blockId)) || [];
      if (lines.length === 1) marks.push([lines[0] + 1, agentNextMarkModel(locator, entries)]);
    }
    return marks;
  }

  // --- Reading view ------------------------------------------------------------

  // Every section with a list is remembered: a task elsewhere may start to
  // wait for one of its tasks long after it was rendered.
  renderAgentWaitMarksIn(el, ctx) {
    try {
      if (!el || !ctx || typeof ctx.getSectionInfo !== "function" || !ctx.sourcePath || !el.querySelector("li")) return;
      const record = { el, ctx, path: ctx.sourcePath, watched: false, painted: false };
      this.agentWaitReadingViews.set(el, record);
      const child = new MarkdownRenderChild(el);
      child.register(() => this.agentWaitReadingViews.delete(el));
      ctx.addChild(child);
      this.sweepAgentWaitMarks(record);
    } catch (error) {
      // A mark never breaks Reading view.
    }
  }

  sweepAgentWaitMarks(record) {
    try {
      if (!this.agentWaitMarksActive) return;
      const isRelevant = this.agentChipsEnabled && this.agentWaitsSnapshot().paths.has(record.path);
      if (!isRelevant && !record.painted) return;
      if (isRelevant && !record.watched) {
        // Tasks swaps its rows in later, and again on every checkbox click.
        record.watched = true;
        taskTodoWatchReadingRows(record.el, record.ctx, () => this.sweepAgentWaitMarks(record));
        return;
      }
      const info = record.ctx.getSectionInfo(record.el);
      const lines = info ? info.text.split(/\r?\n/) : null;
      record.painted = false;
      for (const li of this.taskAnatomyRenderedRows(record.el)) {
        if (String(li.tagName).toUpperCase() !== "LI") continue;
        const row = this.agentWaitReadingRow(li, info, lines);
        if (!row) continue;
        this.paintAgentWaitRow(li, row, record.path);
        record.painted = record.painted || row.marks.length > 0;
      }
    } catch (error) {
      // The next change sweeps it again.
    }
  }

  // A section off screen has no section info, so each row keeps its source.
  agentWaitReadingRow(li, info, lines) {
    const mapped = info && this.taskAnatomyReadingSectionLine(li, info, lines);
    const known = this.agentWaitReadingRows.get(li);
    if (!mapped) return known || null;
    if (known && known.lines[known.lineIndex] === mapped.sourceLine) return known;
    const row = { lines, lineIndex: mapped.lineIndex, key: "[]", marks: known ? known.marks : [] };
    if (known) row.key = "";
    this.agentWaitReadingRows.set(li, row);
    return row;
  }

  paintAgentWaitRow(li, row, path) {
    const line = row.lines[row.lineIndex];
    const { id: blockId } = taskTodoTrailingBlockId(line) || {};
    const locator = blockId && agentWaitLocator(path, blockId);
    const wait = this.agentChipsEnabled && agentWaitChipModel(this.agentWaitsOf(path, { blockId, text: line }));
    const next = this.agentChipsEnabled && agentNextMarkModel(locator, this.agentWaitsSnapshot().targets.get(locator));
    const wanted = [];
    if (wait) wanted.push([wait, agentWaitChipOffset(line)]);
    if (next) wanted.push([next, agentNextMarkOffset(line, this.agentWalkFolder())]);
    const key = JSON.stringify(wanted);
    if (row.key === key && row.marks.every((mark) => li.contains(mark))) return;
    for (const mark of row.marks) mark.remove();
    row.marks = [];
    row.key = key;
    const source = wanted.length ? taskTodoReadingSource(row.lines, row.lineIndex) : null;
    if (!source) return;
    const { at: start, offset } = source.starts.get(row.lineIndex + 1);
    for (const [model, at] of wanted) {
      const mark = buildAgentWaitMark(li.ownerDocument, model, (newTab) => this.openAgentWaitMark(model, path, newTab));
      // The other mark may have split a text node, so align each time.
      taskTodoReadingPlacePill(li, taskTodoReadingAlign(source, taskTodoReadingTextNodes(li)), start + at - offset, mark);
      let next = mark.nextSibling;
      while (next && next.nodeType === 1 && AGENT_WAIT_READING_BEFORE_RE.test(next.getAttribute("class") || "")) {
        next.parentNode.insertBefore(mark, next.nextSibling);
        next = mark.nextSibling;
      }
      row.marks.push(mark);
    }
  }

  // The sentence on each rendered `#agent` capsule.
  refreshAgentWaitCapsulesInReading() {
    for (const { el } of this.agentWaitReadingViews.values()) {
      this.annotateAgentSection(el, this.taskTagMarkCandidateAnchors(el), null);
    }
  }

  // --- The click -----------------------------------------------------------------

  // Opens the other task. With several of them, opens the row that lists them:
  // LINKED FROM under the task they wait for.
  openAgentWaitMark(model, sourcePath, newTab) {
    try {
      const { path, blockId, isList } = model.opens;
      const line = isList ? this.agentWaitLinkedFromLine(path, blockId) : model.opens.line;
      const isLine = Number.isInteger(line);
      const target = path.replace(/\.md$/i, "") + (isLine ? "" : `#^${blockId}`);
      const state = isLine ? { eState: { line } } : undefined;
      const opened = this.app.workspace.openLinkText(target, sourcePath, newTab ? "tab" : false, state);
      if (opened && typeof opened.catch === "function") opened.catch(() => {});
      return true;
    } catch (error) {
      return false;
    }
  }

  // The zero-based line of a task's LINKED FROM row, or null without one.
  agentWaitLinkedFromLine(path, blockId) {
    const note = this.agentWaitsNote(path, null);
    const [owner] = (note && agentWaitNoteFacts(note).blocks.get(blockId)) || [];
    const row = note && note.rows.find((entry) =>
      entry.ownerLine === owner && entry.depth === 1 && entry.role === "link" && entry.kind === "linked-from");
    return row ? row.lineIndex : null;
  }
}
