// --- ANSWERED pills: which questions are ready to close ----------------------
// `BobLedgerToolsAnsweredPillsMixin`, installed in `310-install-methods.js`.
// An open question task that holds its answer gets a small `ANSWERED` pill
// where its title ends, so a scan down a note shows what only needs a look
// and a close. It is a label, never a button, and it writes nothing. The
// task anatomy marks toggle hides it with the rest of the task's marks. Which
// tasks are questions is `279d-plugin-question-tasks.js`'s decision.

const ANSWERED_PILL_CLASS = "bob-answered-pill";
const ANSWERED_PILL_TEXT = "ANSWERED";
const ANSWERED_PILL_WORD = "**ANSWER:**";
// Right after the title, before the TODO pill.
const ANSWERED_PILL_SIDE = 0.5;
const ANSWERED_PILL_MAX_EXCERPT = 120;

// Open tasks of a note that hold exactly one answer with words in it, as
// `{ line, tooltip }` with one-based task lines. An empty answer answers
// nothing, and two answers need a repair before the task can close.
function answeredPillTasks(note) {
  const answers = new Map();
  for (const row of note.rows) {
    if (row.role !== "answer" || row.ownerState !== "open") continue;
    answers.set(row.owner, answers.has(row.owner) ? null : note.texts[row.lineIndex]);
  }
  const tasks = [];
  for (const [line, text] of answers) {
    const words = text === null ? "" : answeredPillExcerpt(text);
    if (words) tasks.push({ line, tooltip: `Answered. Ready to close.\n${words}` });
  }
  return tasks;
}

// The answer as it reads: no marker and no stamp, links by their names. Empty
// when there are no words of its own, only a stamp, a record or its mark. Never `::`, which Dataview would scan in an
// attribute.
function answeredPillExcerpt(line) {
  if (!taskAnswerReadRow(line)?.text) return "";
  const text = stripNoteStamp(line.slice(taskAnatomyAnswerRange(line).to))
    .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/gu, (_link, target, alias) => alias || target)
    .replace(/::/gu, ":")
    .trim();
  const units = Array.from(text);
  return units.length > ANSWERED_PILL_MAX_EXCERPT
    ? `${units.slice(0, ANSWERED_PILL_MAX_EXCERPT).join("").trimEnd()}…`
    : text;
}

function buildAnsweredPill(doc, tooltip) {
  const host = doc.createElement("span");
  host.setAttribute("class", ANSWERED_PILL_CLASS);
  host.setAttribute("contenteditable", "false");
  host.setAttribute("aria-label", tooltip);
  host.setAttribute("data-tooltip-position", "top");
  host.textContent = ANSWERED_PILL_TEXT;
  return host;
}

let AnsweredPillWidget = null;
if (typeof WidgetType === "function") {
  AnsweredPillWidget = class extends WidgetType {
    constructor(tooltip) {
      super();
      this.tooltip = tooltip;
    }

    eq(other) {
      return other instanceof AnsweredPillWidget && other.tooltip === this.tooltip;
    }

    toDOM(view) {
      return buildAnsweredPill((view && view.dom && view.dom.ownerDocument) || document, this.tooltip);
    }
  };
}

class BobLedgerToolsAnsweredPillsMixin {
  setupAnsweredPills() {
    try {
      this.answeredPillsActive = true;
      this.answeredPillRows = new WeakMap();
      const extension = this.createAnsweredPillExtension();
      if (extension && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(extension);
      }
      if (typeof this.registerMarkdownPostProcessor === "function") {
        // With the TODO pills, and after them, so this pill lands first.
        this.registerMarkdownPostProcessor((el, ctx) => this.renderAnsweredPillsIn(el, ctx), 44);
      }
      if (typeof this.register === "function") this.register(() => this.teardownAnsweredPills());
    } catch (error) {
      // A pill never breaks plugin startup.
    }
  }

  // Reading view keeps its DOM when the plugin unloads.
  teardownAnsweredPills() {
    this.answeredPillsActive = false;
    for (const doc of this.markGateDocuments()) {
      for (const pill of Array.from(doc.querySelectorAll?.(`.${ANSWERED_PILL_CLASS}`) || [])) {
        if (!pill.closest?.(".cm-editor")) pill.remove();
      }
    }
  }

  // The answered questions of one note, whichever view shows it. A task's type
  // needs only its own line and its note's metadata, so the lookup gets just
  // the line. Nothing is looked up while questions are off.
  answeredQuestions(path, note) {
    if (!this.questionTaskConfiguredKey()) return [];
    return answeredPillTasks(note).filter(({ line }) =>
      Boolean(this.taskTypeEffectiveTypeFor({ path, line: 1, text: note.texts[line - 1] })?.question),
    );
  }

  createAnsweredPillExtension() {
    if (!ViewPlugin || !Decoration || !AnsweredPillWidget || !editorInfoField || !editorLivePreviewField) {
      return null;
    }
    const plugin = this;
    const AnsweredPills = class {
      constructor(view) {
        this.decorations = plugin.buildAnsweredPillDecorations(view.state);
      }

      // Cursor moves and scrolls change nothing here.
      update(update) {
        if (!update.docChanged && !editorUpdateNeedsFullRender(update, ensureTaskTagMarksRefresh())) return;
        this.decorations = plugin.buildAnsweredPillDecorations(update.state);
      }
    };
    return ViewPlugin.fromClass(AnsweredPills, { decorations: (value) => value.decorations });
  }

  // Most notes hold no answer: they cost one text check per version.
  buildAnsweredPillDecorations(state) {
    try {
      const text = state.field(editorLivePreviewField) ? taskTodoDocText(state.doc) : "";
      if (!text.includes(ANSWERED_PILL_WORD)) return Decoration.none;
      const file = state.field(editorInfoField)?.file;
      const note = file && taskAnatomyNoteModelForDoc(state.doc);
      if (!note) return Decoration.none;
      const ranges = this.answeredQuestions(file.path, note).map(({ line, tooltip }) => {
        const { from, text: source } = state.doc.line(line);
        const widget = new AnsweredPillWidget(tooltip);
        return Decoration.widget({ widget, side: ANSWERED_PILL_SIDE }).range(from + taskTodoTitleEnd(source));
      });
      return Decoration.set(ranges, true);
    } catch (error) {
      return Decoration.none;
    }
  }

  renderAnsweredPillsIn(el, ctx) {
    try {
      if (!el || !ctx || typeof ctx.getSectionInfo !== "function") return;
      if (!String(el.textContent || "").includes("ANSWER:")) return;
      taskTodoWatchReadingRows(el, ctx, () => this.sweepAnsweredPills(el, ctx));
    } catch (error) {
      // A pill never breaks Reading view.
    }
  }

  // Rows that already show their pill are left alone, so sweeps settle.
  sweepAnsweredPills(el, ctx) {
    if (!this.answeredPillsActive) return;
    try {
      const info = ctx.getSectionInfo(el);
      if (!info || !info.text.includes(ANSWERED_PILL_WORD)) return;
      const lines = info.text.split(/\r?\n/);
      const questions = new Map(
        this.answeredQuestions(ctx.sourcePath, taskAnatomyNoteModel(info.text))
          .map(({ line, tooltip }) => [line - 1, tooltip]),
      );
      if (!questions.size) return;
      for (const li of this.taskAnatomyRenderedRows(el)) {
        const mapped = li.tagName === "LI" ? this.taskAnatomyReadingSectionLine(li, info, lines) : null;
        const tooltip = mapped && questions.get(mapped.lineIndex);
        if (tooltip) this.paintAnsweredPill(li, lines, mapped.lineIndex, tooltip);
      }
    } catch (error) {
      // The next sweep tries again.
    }
  }

  paintAnsweredPill(li, lines, lineIndex, tooltip) {
    if (this.answeredPillRows.get(li) === lines[lineIndex]) return;
    const source = taskTodoReadingSource(lines, lineIndex);
    if (!source) return;
    const { at, offset } = source.starts.get(lineIndex + 1);
    const titleEnd = at + taskTodoTitleEnd(lines[lineIndex]) - offset;
    const nodes = taskTodoReadingAlign(source, taskTodoReadingTextNodes(li));
    taskTodoReadingPlacePill(li, nodes, titleEnd, buildAnsweredPill(li.ownerDocument, tooltip));
    this.answeredPillRows.set(li, lines[lineIndex]);
  }
}
