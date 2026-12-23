// --- Task TODO pills on links: Reading view and Tasks query rows ------------
// `BobLedgerToolsTaskTodoLinksReadingMixin`, installed in
// `310-install-methods.js`. Rendered views, popovers and embeds draw a section
// once, often before a target note has been read, so each link, chip and
// query row is stamped with what it shows and is repainted in place when a
// count changes. Obsidian keeps sections it scrolled away in memory; those
// are remembered weakly and repainted too.
//
// A Tasks query row stands for a task whose children are elsewhere, so it
// gets the task-line pill, ⚠ and all. The row names its task by the block ID
// Tasks prints in it. Without one, its text must still be the title of exactly
// one task in the note, or nothing is shown.

const TASK_TODO_LINK_SOURCE_ATTR = "data-bob-task-todo-src";
const TASK_TODO_CHIP_ATTR = "data-bob-task-todo-chip";
const TASK_TODO_ROW_ATTR = "data-bob-task-todo-row";
const TASK_TODO_READING_TRACK_MAX = 4000;
const TASK_TODO_ROW_JOIN_FRAMES = 3;
const TASK_TODO_ROW_READY_FRAMES = 60;

class BobLedgerToolsTaskTodoLinksReadingMixin {
  setupTaskTodoLinksReading() {
    this.taskTodoTracked = [];
    this.taskTodoTrackedSet = new WeakSet();
    this.taskTodoRowQueue = [];
    this.taskTodoRowFrame = false;
    if (typeof this.registerMarkdownPostProcessor === "function") {
      // After the agent robot (56), which stays next to the link.
      this.registerMarkdownPostProcessor((el, ctx) => this.renderTaskTodoLinksIn(el, ctx), 57);
    }
  }

  renderTaskTodoLinksIn(el, ctx) {
    try {
      if (!el || !ctx || !this.taskTodoViews) return;
      this.stampTaskTodoLinks(el, ctx, null);
      this.queueTaskTodoRow(el, ctx);
    } catch (error) {
      // A pill never breaks Reading view.
    }
  }

  // `row` is set when a finished query row is looked at again: only then is it
  // known whether a link sits in a managed or a ledger row.
  stampTaskTodoLinks(el, ctx, row) {
    const resolved = new Map();
    for (const anchor of this.taskLinkMarkReadingAnchors(el)) {
      if (!this.taskLinkMarkReadingIsCandidate(anchor)) continue;
      if (row && this.taskLinkAgentMarkReadingSkipNestedQueryRow(anchor, row)) continue;
      const sourcePath = this.taskLinkMarkReadingSourcePathFor(anchor, ctx, el);
      if (!sourcePath) continue;
      anchor.setAttribute(TASK_TODO_LINK_SOURCE_ATTR, sourcePath);
      this.trackTaskTodoNode(anchor);
      this.paintTaskTodoReadingLink(anchor, resolved, null);
    }
  }

  // Put the link's pill after the link and its robots, or take it away.
  paintTaskTodoReadingLink(anchor, resolved, seen) {
    const sourcePath = anchor.getAttribute(TASK_TODO_LINK_SOURCE_ATTR);
    const spec = this.taskLinkMarkReadingLinkSpec(anchor);
    let model = spec ? this.taskTodoLinkPill(spec, sourcePath, resolved) : null;
    if (model && this.taskTodoReadingLinkIsExcluded(anchor, sourcePath)) model = null;
    let after = this.taskLinkMarkReadingPlacement(anchor);
    while (taskLinkAgentMarkReadingIsHost(after.nextSibling)) after = after.nextSibling;
    let pill = taskTodoReadingLinkPill(after);
    if (!model) {
      if (pill) pill.remove();
      return;
    }
    if (pill) paintTaskTodoLinkPill(pill, model);
    else pill = buildTaskTodoLinkPill(anchor.ownerDocument, model);
    if (after.nextSibling !== pill) after.parentNode.insertBefore(pill, after.nextSibling);
    if (seen) seen.add(pill);
  }

  // The ring's rules, except that ledger rows qualify, as they do for agent
  // marks, and so does a legacy Sub-projects row.
  taskTodoReadingLinkIsExcluded(anchor, sourcePath) {
    const li = this.taskLinkMarkReadingClosestListItem(anchor);
    const lead = li && this.taskLinkMarkReadingLeadNode(li);
    return lead && lead.nodeType === 1 && /^Sub-projects\s*:?$/.test(lead.textContent.trim())
      ? this.taskLinkAgentMarkReadingContainerExcluded(anchor)
      : this.taskLinkAgentMarkReadingIsExcluded(anchor, sourcePath);
  }

  // --- Chips ------------------------------------------------------------------

  // Called by the chip renderers for each rendered chip.
  taskTodoTrackChip(el, chip, sourcePath) {
    try {
      const target = this.taskTodoChipTarget(chip, sourcePath);
      if (!target) return;
      el.setAttribute(TASK_TODO_CHIP_ATTR, `${target.path}#^${target.blockId}`);
      this.trackTaskTodoNode(el);
      taskTodoPaintChip(el, chip.todo || 0);
    } catch (error) {
      // A chip without its count is still a chip.
    }
  }

  repaintTaskTodoChip(el) {
    const [path, blockId] = String(el.getAttribute(TASK_TODO_CHIP_ATTR)).split("#^");
    const found = this.taskTodoMarksEnabled ? this.taskTodoFind(path, { blockId }) : null;
    taskTodoPaintChip(el, found ? found.record.count : 0);
  }

  // --- Tasks query rows ---------------------------------------------------------

  // Tasks renders a description before it joins its row, and marks the row
  // when it is finished, so look again on later frames.
  queueTaskTodoRow(el, ctx) {
    const row = taskThemeClosestRow(el);
    if (row ? !this.taskLinkMarkReadingIsQueryRow(row, el) : el.isConnected !== false) return;
    this.taskTodoRowQueue.push({ el, ctx, frames: 0 });
    this.requestTaskTodoRowFrame();
  }

  requestTaskTodoRowFrame() {
    if (this.taskTodoRowFrame) return;
    this.taskTodoRowFrame = true;
    this.taskLinkMarkReadingRequestFrame(() => {
      this.taskTodoRowFrame = false;
      this.runTaskTodoRowQueue();
    });
  }

  runTaskTodoRowQueue() {
    const queue = this.taskTodoRowQueue;
    this.taskTodoRowQueue = [];
    if (!this.taskTodoViews) return;
    const done = new Set();
    for (const entry of queue) {
      try {
        const row = taskThemeClosestRow(entry.el);
        if (!row || row.getAttribute("data-task") === null) {
          entry.frames += 1;
          if (entry.frames <= (row ? TASK_TODO_ROW_READY_FRAMES : TASK_TODO_ROW_JOIN_FRAMES)) {
            this.taskTodoRowQueue.push(entry);
          }
          continue;
        }
        if (done.has(row) || !this.taskLinkMarkReadingIsQueryRow(row, entry.el)) continue;
        done.add(row);
        this.stampTaskTodoLinks(row, entry.ctx, row);
        // Tasks also draws the rows of ordinary notes, whose children show.
        if (!row.closest(".plugin-tasks-query-result")) continue;
        const path = this.taskLinkMarkReadingSourcePathFor(row, entry.ctx, entry.el);
        if (!path) continue;
        row.setAttribute(TASK_TODO_ROW_ATTR, path);
        this.trackTaskTodoNode(row);
        this.paintTaskTodoQueryRow(row);
      } catch (error) {
        continue;
      }
    }
    if (this.taskTodoRowQueue.length) this.requestTaskTodoRowFrame();
  }

  paintTaskTodoQueryRow(row) {
    const home = row.querySelector(".task-description") || row;
    let pill = Array.from(home.querySelectorAll(`.${TASK_TODO_PILL_CLASS}`)).find(
      (node) => !taskTodoHasClass(node, TASK_TODO_LINK_CLASS),
    );
    const found = this.taskTodoMarksEnabled ? this.taskTodoForQueryRow(row) : null;
    const model = found ? taskTodoPillModel(found.record) : null;
    if (!model) {
      if (pill) pill.remove();
      return;
    }
    if (pill) {
      paintTaskTodoPill(pill, model);
      return;
    }
    pill = buildTaskTodoPill(row.ownerDocument, model, (_host, event) =>
      this.openTaskTodoFromQueryRow(row, event),
    );
    const { source, titleEnd } = taskTodoQueryRowSource(found.text);
    const aligned = taskTodoReadingAlign(source, taskTodoReadingTextNodes(home));
    if (aligned.some((entry) => entry.map[0] < titleEnd)) {
      taskTodoReadingPlacePill(home, aligned, titleEnd, pill);
    } else {
      home.appendChild(pill);
    }
  }

  // The row's task in the current text of its note, as `{ record, text }`.
  taskTodoForQueryRow(row) {
    const path = row.getAttribute(TASK_TODO_ROW_ATTR);
    // A row can hold the rows of its children; this span is its own.
    const own = row.querySelector(".tasks-list-text") || row;
    const link = own.querySelector(".task-block-link");
    if (link) {
      const id = /^\s*\^([A-Za-z0-9-]+)\s*$/.exec(link.textContent || "");
      return id ? this.taskTodoFind(path, { blockId: id[1] }) : null;
    }
    const note = this.taskTodoNote(path);
    if (!note || !note.signature) return null;
    const home = row.querySelector(".task-description") || row;
    const nodes = taskTodoReadingTextNodes(home);
    let match = null;
    for (const entry of note.byLine.values()) {
      if (entry.record.blockId || !taskTodoQueryRowShows(home, nodes, entry.text)) continue;
      if (match) return null;
      match = entry;
    }
    return match;
  }

  // Open the note at the first marker. A modifier opens a new tab.
  openTaskTodoFromQueryRow(row, event) {
    try {
      const found = this.taskTodoForQueryRow(row);
      const item = found && found.record.items[0];
      if (!item) return;
      const path = row.getAttribute(TASK_TODO_ROW_ATTR);
      const newTab = Boolean(event && (event.ctrlKey || event.metaKey));
      void this.app.workspace.openLinkText(path, "", newTab, { eState: { line: item.line - 1 } });
    } catch (error) {
      // The row's own link still opens the note.
    }
  }

  // --- Repainting -----------------------------------------------------------------

  trackTaskTodoNode(node) {
    if (this.taskTodoTrackedSet.has(node)) return;
    this.taskTodoTrackedSet.add(node);
    this.taskTodoTracked.push(new WeakRef(node));
    if (this.taskTodoTracked.length <= TASK_TODO_READING_TRACK_MAX * 1.25) return;
    this.taskTodoTracked = this.taskTodoTracked
      .filter((ref) => ref.deref())
      .slice(-TASK_TODO_READING_TRACK_MAX);
  }

  // Repaint everything that shows a count: what is on a page, then what
  // Obsidian took off it.
  sweepTaskTodoLinksReading() {
    if (!this.taskTodoTracked) return;
    const resolved = new Map();
    const seen = new Set();
    const repaint = (node) => {
      try {
        if (node.getAttribute(TASK_TODO_LINK_SOURCE_ATTR)) {
          this.paintTaskTodoReadingLink(node, resolved, seen);
        }
        if (node.getAttribute(TASK_TODO_CHIP_ATTR)) this.repaintTaskTodoChip(node);
        if (node.getAttribute(TASK_TODO_ROW_ATTR)) this.paintTaskTodoQueryRow(node);
      } catch (error) {
        // One node never stops the sweep.
      }
    };
    const stamps = [TASK_TODO_LINK_SOURCE_ATTR, TASK_TODO_CHIP_ATTR, TASK_TODO_ROW_ATTR];
    for (const doc of this.markGateDocuments()) {
      for (const node of Array.from(doc.querySelectorAll(stamps.map((name) => `[${name}]`).join()))) {
        repaint(node);
      }
      // A pill whose link was rendered again without it.
      for (const pill of Array.from(doc.querySelectorAll(`.${TASK_TODO_PILL_CLASS}.${TASK_TODO_LINK_CLASS}`))) {
        if (!seen.has(pill) && !pill.closest(".cm-editor, .bob-dep-chip")) pill.remove();
      }
    }
    for (const ref of this.taskTodoTracked) {
      const node = ref.deref();
      if (node && node.isConnected === false) repaint(node);
    }
  }
}

// The pill already standing among the marks after a link, or null.
function taskTodoReadingLinkPill(after) {
  let node = after.nextSibling;
  while (node && node.nodeType === 1 && /(?:^|\s)bob-/.test(node.getAttribute("class") || "")) {
    if (taskTodoHasClass(node, TASK_TODO_PILL_CLASS) && taskTodoHasClass(node, TASK_TODO_LINK_CLASS)) {
      return node;
    }
    node = node.nextSibling;
  }
  return null;
}

// A task line as its row renders it, and where the title ends in that text.
function taskTodoQueryRowSource(line) {
  const source = taskTodoReadingSource([line], 0);
  const { at, offset } = source.starts.get(1);
  return { source, titleEnd: at + taskTodoTitleEnd(line) - offset };
}

// Whether a row's text is this line's title: every word of the title is in
// the row, and every word of the row is in the line, except inside the chips
// that Bob and Dataview draw.
function taskTodoQueryRowShows(home, nodes, line) {
  const { source, titleEnd } = taskTodoQueryRowSource(line);
  const covered = new Uint8Array(source.text.length);
  const aligned = new Set();
  for (const { node, map } of taskTodoReadingAlign(source, nodes)) {
    aligned.add(node);
    for (const at of map) covered[at] = 1;
  }
  if (!aligned.size) return false;
  for (let at = 0; at < titleEnd; at += 1) {
    if (!covered[at] && !source.skip[at]) return false;
  }
  return nodes.every((node) => {
    if (aligned.has(node) || !node.nodeValue.trim()) return true;
    for (let up = node.parentNode; up && up !== home; up = up.parentNode) {
      if (/(?:^|\s)(?:bob-|dataview)/.test(up.getAttribute("class") || "")) return true;
    }
    return false;
  });
}
