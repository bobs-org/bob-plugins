// Task TODO marks inside a recipe (docs/task-todo-marks.md). bob-ledger-tools
// owns the detector, the styles and the toggle: this asks its API which
// payload text is a marker and emits its classes. Without that API, or when a
// scan fails, a recipe paints exactly as before.
const SASE_TODOS_EVENT = "bob-ledger-tools:task-todos-api";

function saseTodosApi(plugin) {
  const api = plugin.app?.plugins?.plugins?.["bob-ledger-tools"]?.api?.taskTodos;
  return api?.version === 1 && typeof api.scan === "function" ? api : null;
}

// Every recipe marker of a note, by file line.
function saseTodoLines(api, text) {
  const lines = new Map();
  for (const record of api.scan(text) || []) {
    const suffix = record.closed ? " is-faded" : "";
    for (const item of [...record.items, ...record.faded]) {
      if (item.kind !== "sase-block") continue;
      if (!lines.has(item.line)) lines.set(item.line, []);
      lines.get(item.line).push(
        { span: item.headerSpan, cls: "bob-todo-mark" + suffix },
        ...item.paintSpans.map(span => ({ span, cls: "bob-todo-body" + suffix })),
      );
    }
  }
  return lines;
}

// The painted ranges of one fence, in order, as payload coordinates. `doc` is
// the note the fence came from: an editor document or a string. Fences in a
// Reading View section count file lines, so `base` takes them back.
const saseTodoScans = new WeakMap();
function saseTodos(plugin, doc, fence, base = 0) {
  if (!fence.text.includes("TODO")) return [];
  const api = saseTodosApi(plugin);
  if (!api) return [];
  try {
    let scan = typeof doc === "string" ? null : saseTodoScans.get(doc);
    if (scan?.api !== api) {
      scan = { api, lines: saseTodoLines(api, doc.toString()) };
      if (typeof doc !== "string") saseTodoScans.set(doc, scan);
    }
    return fence.payloadLines.flatMap((_text, line) =>
      (scan.lines.get(fence.openIndex - base + line + 2) || []).map(({ span: [from, to], cls }) => ({
        line, cls, from: from - fence.payloadOffsets[line], to: to - fence.payloadOffsets[line],
      })));
  } catch (_error) {
    return [];
  }
}

function saseSameTodos(a = [], b = []) {
  return a.length === b.length && a.every((mark, i) =>
    mark.line === b[i].line && mark.from === b[i].from && mark.to === b[i].to && mark.cls === b[i].cls);
}

// Append row text that starts at `column`, with its marks innermost so their
// ink wins over a token's.
function saseAppendTodos(parent, text, column, todos) {
  let at = 0;
  for (const { from, to, cls } of todos) {
    const start = Math.max(at, from - column);
    const end = Math.min(text.length, to - column);
    if (start >= end) continue;
    if (start > at) parent.append(text.slice(at, start));
    parent.createSpan({ cls, text: text.slice(start, end) });
    at = end;
  }
  if (at < text.length || !text) parent.append(text.slice(at));
}

// The same marks on the raw fence while it is edited. CodeMirror draws the
// selection behind the text, so the selected part of a marker gives up its
// colors.
function saseTodoField(plugin, refresh) {
  const { StateField, Prec } = require("@codemirror/state");
  const { EditorView, Decoration } = require("@codemirror/view");
  const selects = selection => selection.ranges.some(range => !range.empty);
  const build = state => {
    const marks = [];
    for (const fence of saseLive(state) ? plugin.fences(state.doc) : []) {
      for (const { line, from, to, cls } of saseTodos(plugin, state.doc, fence)) {
        const start = fence.payloadStarts[line];
        let at = start + from;
        const add = (end, name) => {
          if (end > at) marks.push(Decoration.mark({ class: name }).range(at, end));
          at = Math.max(at, end);
        };
        for (const range of state.selection.ranges) {
          if (range.empty || range.to <= at || range.from >= start + to) continue;
          add(range.from, cls);
          add(Math.min(range.to, start + to), cls + " is-selected");
        }
        add(start + to, cls);
      }
    }
    return marks.length ? Decoration.set(marks, true) : Decoration.none;
  };
  return StateField.define({
    create: build,
    update(value, tr) {
      const moved = tr.selection && value.size && (selects(tr.startState.selection) || selects(tr.newSelection));
      const changed = tr.docChanged || moved || saseLive(tr.startState) !== saseLive(tr.state) ||
        tr.effects.some(effect => effect.is(refresh));
      return changed ? build(tr.state) : value;
    },
    provide: field => Prec.highest(EditorView.decorations.from(field)),
  });
}
