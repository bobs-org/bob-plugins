// --- REVIEW rows: the blue row and its eye checkbox --------------------------
// Tags each `[/]` row in the REVIEW lane with `data-bob-review`; the styles do
// the rest. Display only. Agent chips have their own switch, and neither one
// needs the other.
//
// Live Preview asks about the text on screen, so an unsaved edit counts. Rows
// in Reading view and Tasks lists have no source text, only links, so they are
// matched to Tasks' own rows by note and waiting agent.
const REVIEW_ROW_ATTR = "data-bob-review";
// Frames to wait for Tasks to finish a row. The next refresh catches the rest.
const REVIEW_ROW_FRAMES = 60;

let reviewRowsRefreshEffect = null;
function ensureReviewRowsRefresh() {
  if (!reviewRowsRefreshEffect && StateEffect && typeof StateEffect.define === "function") {
    reviewRowsRefreshEffect = StateEffect.define();
  }
  return reviewRowsRefreshEffect;
}

class BobLedgerToolsReviewRowsMixin {
  setupReviewRows() {
    try {
      this.reviewRowSections = [];
      this.reviewRowsPainter = this.createReviewRowsExtension();
      if (this.reviewRowsPainter && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(this.reviewRowsPainter);
      }
      // After Tasks, which rebuilds Reading view rows and copies their tags.
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.renderReviewRowsIn(el, ctx), 64);
      }
      if (typeof this.register === "function") this.register(() => this.teardownReviewRows());
    } catch (error) {
      // Rows keep their usual `[/]` look.
    }
  }

  // --- Live Preview ---

  createReviewRowsExtension() {
    if (!ViewPlugin || !Decoration || typeof Decoration.line !== "function" || !RangeSetBuilder ||
      !editorInfoField || !editorLivePreviewField || !ensureReviewRowsRefresh()) return null;
    const plugin = this;
    const row = Decoration.line({ attributes: { [REVIEW_ROW_ATTR]: "true" } });
    const build = (view, options) => plugin.buildReviewRowDecorations(view, row, options);
    return ViewPlugin.fromClass(class {
      constructor(view) {
        this.decorations = build(view);
        this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
        this.syntaxTree = editorSyntaxTree(view, view.state);
      }
      update(update) {
        // The caret changes nothing here.
        if (!update.docChanged && !update.viewportChanged &&
          !editorUpdateNeedsFullRender(update, ensureReviewRowsRefresh())) return;
        this.decorations = updateIncrementalEditorDecorations(plugin, this.decorations, update, this, {
          build,
          refreshEffect: ensureReviewRowsRefresh,
          selectionSensitive: false,
          // A code fence changes what every row below it is.
          fenceSensitive: true,
        });
      }
      // Whether an answer changed under the rows on screen.
      isStale(view) {
        const painted = [];
        this.decorations.between(0, view.state.doc.length, (from) => { painted.push(from); });
        return painted.join() !== plugin.reviewRowStarts(view).join();
      }
    }, { decorations: (value) => value.decorations });
  }

  // Where the REVIEW rows among these lines start.
  reviewRowStarts(view, options = {}) {
    try {
      if (!view.state.field(editorLivePreviewField)) return [];
      const info = view.state.field(editorInfoField);
      const path = info && info.file && info.file.path;
      if (!path) return [];
      return editorLinesForDecorations(view, options.updateToken, options.lineNumbers)
        .filter((line) => this.reviewLaneGroup({ originalMarkdown: line.text, path }) !== null &&
          !editorPositionExcludedBySyntax(view, options.updateToken, line.from + line.text.indexOf("[[") + 1))
        .map((line) => line.from);
    } catch (error) {
      return [];
    }
  }

  buildReviewRowDecorations(view, row, options = {}) {
    const builder = new RangeSetBuilder();
    for (const from of this.reviewRowStarts(view, options)) {
      builder.add(from, from, row);
      if (options.additions) options.additions.push(row.range(from));
    }
    return builder.finish();
  }

  // --- Reading view and Tasks lists ---

  // A rendered section, or the description of one Tasks list row. Both come
  // with the path of the note the task is in.
  renderReviewRowsIn(el, ctx) {
    try {
      const path = ctx && ctx.sourcePath;
      if (!path || !this.reviewRowSections || !this.reviewRowLinks(el).length) return;
      const section = { ref: new WeakRef(el), path };
      this.reviewRowSections.push(section);
      this.paintReviewRowSection(section, REVIEW_ROW_FRAMES);
    } catch (error) {
      // A row without its tag still reads as `[/]`.
    }
  }

  // The rendered links into the agents folder, as `{ anchor, linkPath }`.
  reviewRowLinks(el) {
    const folder = `${this.agentWalkFolder()}/`;
    return Array.from(el.querySelectorAll("a.internal-link"))
      .map((anchor) => ({ anchor, linkPath: this.agentChipReadingLinkPath(anchor) }))
      .filter(({ linkPath }) => linkPath.startsWith(folder));
  }

  paintReviewRowSection(section, frames = 0) {
    const el = section.ref.deref();
    if (!el || !this.reviewRowSections) return;
    const waiting = this.reviewLaneWaitingLinks().get(section.path);
    const rows = new Map();
    for (const { anchor, linkPath } of this.reviewRowLinks(el)) {
      // The nearest item owns the link, so a child never colors its parent.
      const row = anchor.closest("li");
      if (row) rows.set(row, rows.get(row) || Boolean(waiting && waiting.has(linkPath)));
    }
    let unfinished = false;
    for (const [row, inReview] of rows) {
      const status = row.getAttribute("data-task");
      // Tasks renders a row's text first and sets its status last.
      if (status === null && row.classList.contains("plugin-tasks-list-item")) unfinished = true;
      if (inReview && status === "/") row.setAttribute(REVIEW_ROW_ATTR, "true");
      else row.removeAttribute(REVIEW_ROW_ATTR);
    }
    if (unfinished && frames > 0) {
      this.taskThemeRequestFrame(() => this.paintReviewRowSection(section, frames - 1));
    }
  }

  // --- Refresh and unload ---

  // Runs with every REVIEW lane refresh, so rows follow the badge.
  refreshReviewRows() {
    try {
      if (!this.reviewRowSections) return;
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        const cm = leaf.view && leaf.view.editor && leaf.view.editor.cm;
        const painter = cm && this.reviewRowsPainter && cm.plugin(this.reviewRowsPainter);
        if (painter && painter.isStale(cm)) cm.dispatch({ effects: ensureReviewRowsRefresh().of(null) });
      }
      // Obsidian keeps sections that scrolled away, so repaint those too.
      this.reviewRowSections = this.reviewRowSections.filter((section) => section.ref.deref());
      for (const section of this.reviewRowSections) this.paintReviewRowSection(section);
    } catch (error) {
      // The next refresh repairs the rows.
    }
  }

  // The editor drops its own tags with the extension.
  teardownReviewRows() {
    const sections = this.reviewRowSections || [];
    this.reviewRowSections = null;
    for (const section of sections) {
      const el = section.ref.deref();
      if (!el) continue;
      for (const { anchor } of this.reviewRowLinks(el)) {
        const row = anchor.closest("li");
        if (row) row.removeAttribute(REVIEW_ROW_ATTR);
      }
    }
  }
}
