// --- Task TODO marks: Live Preview, the task-line pill, and the API ---------
// `BobLedgerToolsTaskTodosMixin`, installed in `310-install-methods.js`.
// A marker is painted with `Decoration.mark`, never a replacement, so the
// caret, Vim motions, search and copy see the source. The pill sits where the
// task's title ends. Everything is display-only and gated by one body class,
// which also covers the marks Bob SASE paints inside a recipe. Reading view
// lives in `264a-plugin-task-todos-reading.js`.

const TASK_TODO_GATE_CLASS = "bob-task-todo-marks";
const TASK_TODO_MARK_CLASS = "bob-todo-mark";
const TASK_TODO_BODY_CLASS = "bob-todo-body";
const TASK_TODO_PILL_CLASS = "bob-todo-pill";
// Before the agent chip and the metadata chips that follow the title.
const TASK_TODO_PILL_SIDE = 1;
const TASK_TODO_TOOLTIP_ITEMS = 3;
// Bob SASE paints recipe markers from `api.taskTodos`; this tells it that the
// API appeared or went away.
const TASK_TODOS_API_EVENT = "bob-ledger-tools:task-todos-api";

// The painted ranges of one record's items on one line, in order, as
// `{ from, to, className }` with line-relative offsets.
function taskTodoLineRanges(items, faded) {
  const ranges = [];
  const suffix = faded ? " is-faded" : "";
  for (const item of items) {
    ranges.push({
      from: item.headerSpan[0],
      to: item.headerSpan[1],
      className: TASK_TODO_MARK_CLASS + suffix,
    });
    for (const [from, to] of item.paintSpans) {
      ranges.push({ from, to, className: TASK_TODO_BODY_CLASS + suffix });
    }
  }
  return ranges;
}

// Split ranges at the selection. CodeMirror draws the selection behind the
// text, so a marker's own background would cover it: the selected part is
// marked `is-selected` and gives its colors up.
function taskTodoSplitSelected(ranges, selected) {
  if (!selected.length) return ranges;
  const out = [];
  for (const range of ranges) {
    let at = range.from;
    for (const { from, to } of selected) {
      const start = Math.max(at, from);
      const end = Math.min(range.to, to);
      if (start >= end) continue;
      if (start > at) out.push({ ...range, from: at, to: start });
      out.push({ from: start, to: end, className: `${range.className} is-selected` });
      at = end;
    }
    if (at < range.to) out.push({ ...range, from: at });
  }
  return out;
}

// Offset where a task's title ends: before its trailing agent links, tags,
// fields, comments and block ID, and never left of the `#task` token.
function taskTodoTitleEnd(line) {
  const floor = freshnessScanFloor(line) ?? 0;
  const { work } = taskTodoMaskLine(line, null, true);
  const agentLinks = agentLinkTokens(line);
  let end = line.length;
  for (;;) {
    end = taskTodoTrim({ work }, 0, end)[1];
    const link = agentLinks.find((token) => token.end === end);
    const tag = link ? null : /(?:^|\p{White_Space})(#(?!\d+$)[^\p{White_Space}#]+)$/u.exec(work.slice(0, end));
    const start = link ? link.start : tag ? end - tag[1].length : -1;
    if (start < floor) break;
    end = start;
  }
  return Math.max(end, floor);
}

// What the pill says, or null when there is nothing to say. The label always
// carries the word; the tooltip lists up to three excerpts.
function taskTodoPillModel(record) {
  if (!record || record.closed || !record.count) return null;
  const { count, armed, items } = record;
  const noun = count === 1 ? "TODO" : "TODOs";
  const lines = [armed ? `#agent task with ${count} ${noun}` : `${count} ${noun}`];
  for (const item of items.slice(0, TASK_TODO_TOOLTIP_ITEMS)) {
    lines.push(`${item.header} ${item.excerpt}`.trim());
  }
  if (count > TASK_TODO_TOOLTIP_ITEMS) lines.push(`+${count - TASK_TODO_TOOLTIP_ITEMS} more`);
  return {
    text: `${armed ? "⚠ " : ""}TODO ${count}`,
    armed,
    tooltip: lines.join("\n").replace(/::/g, ":"),
  };
}

function paintTaskTodoPill(host, model) {
  host.setAttribute("class", TASK_TODO_PILL_CLASS + (model.armed ? " is-armed" : ""));
  host.setAttribute("aria-label", model.tooltip);
  if (host.textContent !== model.text) host.textContent = model.text;
}

// `jump(host, event)` moves to the task's first marker. The pill never takes the caret
// or the focus on its own.
function buildTaskTodoPill(doc, model, jump) {
  const host = doc.createElement("span");
  host.setAttribute("role", "button");
  host.setAttribute("tabindex", "0");
  host.setAttribute("contenteditable", "false");
  host.setAttribute("data-tooltip-position", "top");
  paintTaskTodoPill(host, model);
  const activate = (event) => {
    event.preventDefault();
    event.stopPropagation();
    jump(host, event);
  };
  host.addEventListener("mousedown", (event) => event.preventDefault());
  host.addEventListener("click", activate);
  host.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Enter" || event.key === " ") activate(event);
  });
  return host;
}

let TaskTodoPillWidget = null;
if (typeof WidgetType === "function") {
  TaskTodoPillWidget = class extends WidgetType {
    constructor(model) {
      super();
      this.model = model;
    }

    eq(other) {
      return (
        other instanceof TaskTodoPillWidget &&
        other.model.text === this.model.text &&
        other.model.tooltip === this.model.tooltip
      );
    }

    // The widget keeps no position: an edit above moves the task, and the
    // unchanged pill is reused.
    toDOM(view) {
      const doc = (view && view.dom && view.dom.ownerDocument) || document;
      return buildTaskTodoPill(doc, this.model, (host) => taskTodoJumpInEditor(view, host));
    }

    ignoreEvent() {
      return true;
    }
  };
}

// Unfold whatever hides the first marker of the pill's task, then put the
// cursor on it. Sibling folds stay closed.
function taskTodoJumpInEditor(view, host) {
  try {
    const { state } = view;
    const taskLine = state.doc.lineAt(view.posAtDOM(host));
    const record = taskTodosForDoc(state.doc).find((entry) => entry.line === taskLine.number);
    const item = record && record.items[0];
    if (!item) return false;
    const target = state.doc.line(item.line).from + item.headerSpan[0];
    const effects = [];
    if (foldedRanges && unfoldEffect) {
      foldedRanges(state).between(taskLine.from, Math.max(target, taskLine.to), (from, to) => {
        const onTask = from >= taskLine.from && from <= taskLine.to;
        if (onTask || (from <= target && to >= target)) effects.push(unfoldEffect.of({ from, to }));
      });
    }
    view.dispatch({ effects, selection: { anchor: target }, scrollIntoView: true, userEvent: "select" });
    view.focus();
    return true;
  } catch (error) {
    return false;
  }
}

class BobLedgerToolsTaskTodosMixin {
  setupTaskTodoMarks() {
    try {
      this.taskTodoMarksActive = true;
      this.taskTodoMarksEnabled = true;
      this.taskTodoMarksEpoch = (this.taskTodoMarksEpoch || 0) + 1;
      this.applyMarkGateClass(TASK_TODO_GATE_CLASS, true);
      this.registerMarkGatePopoutSync(TASK_TODO_GATE_CLASS, () => this.taskTodoMarksEnabled);
      if (typeof this.addCommand === "function") {
        this.addCommand({
          id: "toggle-task-todo-marks",
          name: "Toggle task TODO marks",
          callback: () => this.toggleTaskTodoMarks(),
        });
      }
      const extension = this.createTaskTodoMarkExtension();
      if (extension && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(extension);
      }
      this.setupTaskTodoReading();
      this.setupTaskTodoStore();
      this.setupTaskTodoLinks();
      if (typeof this.register === "function") this.register(() => this.teardownTaskTodoMarks());
      void this.loadTaskTodoMarksSetting();
      this.announceTaskTodosApi();
    } catch (error) {
      // TODO marks never break plugin startup.
    }
  }

  teardownTaskTodoMarks() {
    this.taskTodoMarksActive = false;
    this.applyTaskTodoMarks(false);
    this.teardownTaskTodoReading();
    this.teardownTaskTodoStore();
    this.announceTaskTodosApi();
  }

  applyTaskTodoMarks(enabled) {
    this.taskTodoMarksEnabled = enabled;
    this.taskTodoMarksEpoch = (this.taskTodoMarksEpoch || 0) + 1;
    this.applyMarkGateClass(TASK_TODO_GATE_CLASS, enabled);
    this.refreshTaskTagMarkEditors();
    this.refreshTaskTodoLinks();
  }

  async loadTaskTodoMarksSetting() {
    const epoch = this.taskTodoMarksEpoch;
    try {
      const stored = await this.loadLedgerToolsPluginData();
      // A toggle or an unload while the data loaded is newer than the data.
      if (!this.taskTodoMarksActive || this.taskTodoMarksEpoch !== epoch) return;
      if (stored && stored.taskTodoMarks === false) this.applyTaskTodoMarks(false);
    } catch (error) {
      // The default is on.
    }
  }

  async toggleTaskTodoMarks() {
    const enabled = !this.taskTodoMarksEnabled;
    this.applyTaskTodoMarks(enabled);
    try {
      new Notice(enabled ? "Task TODO marks on" : "Task TODO marks off");
    } catch (error) {
      // The notice is best-effort.
    }
    try {
      await this.saveLedgerToolsPluginDataPatch({ taskTodoMarks: enabled });
    } catch (error) {
      // The visible setting still applies if Obsidian cannot persist data.
    }
    return enabled;
  }

  // `api.taskTodos` v1 (docs/develop/plugin-apis.md). A scan reads only the
  // text it is given; a count comes from the store. Neither depends on the
  // marks toggle.
  taskTodosApi() {
    return Object.freeze({
      version: 1,
      scan: (text) => taskTodosForText(text),
      countFor: (path, target) => this.taskTodoCountFor(path, target),
      onChange: (listener) => this.onTaskTodoChange(listener),
    });
  }

  // At startup every plugin loads before the first pane, so only a plugin
  // switched on or off later leaves painted recipes behind.
  announceTaskTodosApi() {
    try {
      if (!this.app.workspace.layoutReady) return;
      this.app.workspace.trigger(TASK_TODOS_API_EVENT);
    } catch (error) {
      // Bob SASE also repaints with its next edit.
    }
  }

  // --- Live Preview ----------------------------------------------------------

  createTaskTodoMarkExtension() {
    if (
      !ViewPlugin || !Decoration || !TaskTodoPillWidget ||
      !editorInfoField || !editorLivePreviewField || typeof Prec.highest !== "function"
    ) {
      return null;
    }
    const plugin = this;
    const build = (view, options) => plugin.buildTaskTodoDecorations(view, options);
    const TaskTodoMarks = class {
      constructor(view) {
        this.rebuild(view);
      }

      // The common case is a note with nothing to paint: it holds no
      // decorations, and every update ends at the check below.
      rebuild(view) {
        this.records = plugin.taskTodoVisibleRecords(view.state);
        this.selectionKey = taskTodoSelectionKey(view.state, this.records);
        this.decorations = this.records.length ? build(view) : Decoration.none;
        this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
        this.syntaxTree = editorSyntaxTree(view, view.state);
      }

      update(update) {
        try {
          const records = plugin.taskTodoVisibleRecords(update.state);
          if (!records.length || !this.records.length) {
            if (records.length || this.records.length) this.rebuild(update.view);
            return;
          }
          const selectionKey = taskTodoSelectionKey(update.state, records);
          const selectionMoved = selectionKey !== this.selectionKey;
          this.records = records;
          this.selectionKey = selectionKey;
          const refresh = ensureTaskTagMarksRefresh();
          if (
            !selectionMoved && !update.docChanged && !update.viewportChanged &&
            !editorUpdateNeedsFullRender(update, refresh)
          ) {
            return;
          }
          this.decorations = updateIncrementalEditorDecorations(plugin, this.decorations, update, this, {
            build,
            selectionSensitive: true,
            // A comment or a parent row can change what a distant line counts.
            rebuildVisibleOnDocChange: true,
            refreshEffect: refresh,
          });
        } catch (error) {
          // Keep the last valid decoration set if a refresh fails.
        }
      }
    };
    return Prec.highest(
      ViewPlugin.fromClass(TaskTodoMarks, { decorations: (value) => value.decorations }),
    );
  }

  taskTodoVisibleRecords(state) {
    return this.taskTodoMarksEnabled ? taskTodosForDoc(state.doc) : TASK_TODOS_NONE;
  }

  buildTaskTodoDecorations(view, options = {}) {
    if (!this.taskTodoMarksEnabled || !view.state.field(editorLivePreviewField)) return Decoration.none;
    const { doc } = view.state;
    const byLine = taskTodosByLine(doc);
    if (!byLine.size) return Decoration.none;
    const ranges = [];
    for (const line of editorLinesForDecorations(view, options.updateToken, options.lineNumbers)) {
      const entry = byLine.get(line.number);
      if (!entry) continue;
      const selected = taskTodoSelectedRanges(view.state, line.from, line.to).map((range) => ({
        from: range.from - line.from,
        to: range.to - line.from,
      }));
      for (const { from, to, className } of taskTodoSplitSelected(entry.ranges, selected)) {
        ranges.push(Decoration.mark({ class: className }).range(line.from + from, line.from + to));
      }
      const model = taskTodoPillModel(entry.task);
      if (model) {
        const widget = new TaskTodoPillWidget(model);
        ranges.push(
          Decoration.widget({ widget, side: TASK_TODO_PILL_SIDE }).range(
            line.from + taskTodoTitleEnd(line.text),
          ),
        );
      }
    }
    if (Array.isArray(options.additions)) options.additions.push(...ranges);
    return Decoration.set(ranges, true);
  }
}

// Non-empty selection ranges inside `[from, to]`, clipped to it.
function taskTodoSelectedRanges(state, from, to) {
  return state.selection.ranges
    .map((range) => ({ from: Math.max(range.from, from), to: Math.min(range.to, to) }))
    .filter((range) => range.from < range.to);
}

// Changes only when a selection starts, moves or ends over the note, so a
// plain cursor move repaints nothing.
function taskTodoSelectionKey(state, records) {
  if (!records.length) return "";
  return taskTodoSelectedRanges(state, 0, state.doc.length)
    .map((range) => `${range.from}-${range.to}`)
    .join();
}

// Per document version: line number → its painted ranges, and its task's
// record when the line is a task with a count. Recipe markers belong to Bob
// SASE, which also paints them while the card is closed.
const TASK_TODOS_LINE_MODELS = new WeakMap();

function taskTodosByLine(doc) {
  const cached = TASK_TODOS_LINE_MODELS.get(doc);
  if (cached) return cached;
  const byLine = new Map();
  const entryAt = (line) => {
    if (!byLine.has(line)) byLine.set(line, { task: null, ranges: [] });
    return byLine.get(line);
  };
  for (const record of taskTodosForDoc(doc)) {
    if (record.count) entryAt(record.line).task = record;
    for (const item of [...record.items, ...record.faded]) {
      if (item.kind === "sase-block") continue;
      entryAt(item.line).ranges.push(...taskTodoLineRanges([item], record.closed));
    }
  }
  TASK_TODOS_LINE_MODELS.set(doc, byLine);
  return byLine;
}
