// `I`, `A`, and Mac Ctrl+A and Ctrl+E stop at the words on `#task` headlines,
// requirements and note bullets. 199h-task-text-span.js finds the words.
// Every other line keeps its stock keys. These keys only move the cursor.

const CYCLER_TEXT_THEMATIC_BREAK_RE = /^[ \t]*(?:>[ \t]*)*([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const CYCLER_TEXT_CHECKBOX_RE = /^[ \t]*(?:>[ \t]*)*(?:[-+*]|\d+[.)])[ \t]+\[[^\]\n]\](?:[ \t]|$)/;
// One quote mark with its own space. A tab after the mark is content, so the
// children of a quoted task keep their depth.
const CYCLER_TEXT_QUOTE_RE = /^[ \t]*> ?/;
// The direct children of a task that Bob writes. A plain note whose words
// mention `#task` classifies as a nested task, so it is not listed here.
const CYCLER_TEXT_MANAGED_KINDS = new Set(["managed-link", "managed-log", "wire", "answer", "warning", "drawer"]);
const CYCLER_TEXT_VIM_KEYS = Object.freeze([
  Object.freeze({ key: "I", action: "taskStatusCyclerInsertAtTextStart", edge: "start" }),
  Object.freeze({ key: "A", action: "taskStatusCyclerInsertAtTextEnd", edge: "end" }),
]);

// Document -> its lines and Markdown indexes. A CodeMirror document never
// changes in place, so an edit reads a new entry.
const cyclerTextDocuments = new WeakMap();

function cyclerTextDocument(doc) {
  let entry = cyclerTextDocuments.get(doc);
  if (!entry) {
    const lines = doc.toString().split("\n");
    const frontmatterEnd = taskFenceFrontmatterEnd(lines) ?? -1;
    entry = { lines, frontmatterEnd, index: taskMarkdownIndex(lines), quotes: new Map() };
    cyclerTextDocuments.set(doc, entry);
  }
  return entry;
}

// The quoted text around `row` one level in: the unbroken run of quoted lines
// with one mark removed, and its own index. Null when `row` is not quoted.
function cyclerTextQuote(entry, lines, row, key) {
  if (!CYCLER_TEXT_QUOTE_RE.test(lines[row])) return null;
  let from = row;
  while (from > 0 && CYCLER_TEXT_QUOTE_RE.test(lines[from - 1])) from -= 1;
  const cacheKey = `${key}/${from}`;
  let quote = entry.quotes.get(cacheKey);
  if (!quote) {
    let to = row + 1;
    while (to < lines.length && CYCLER_TEXT_QUOTE_RE.test(lines[to])) to += 1;
    const inner = lines.slice(from, to).map((line) => line.replace(CYCLER_TEXT_QUOTE_RE, ""));
    quote = { key: cacheKey, from, lines: inner, index: taskMarkdownIndex(inner, "#task", 0) };
    entry.quotes.set(cacheKey, quote);
  }
  return quote;
}

// A row Bob manages: a managed link, a Gmail wire, a log header and every row
// under it, an answer, a warning, or a drawer header. Notes under an answer or
// a drawer are ordinary notes.
function cyclerTextIsManagedRow(lines, index, row) {
  const childKind = (at) => (index.tasks.has(index.parents[at])
    ? taskBlockClassifyChild(lines[at], true).type
    : null);
  if (CYCLER_TEXT_MANAGED_KINDS.has(childKind(row))) return true;
  for (let at = index.parents[row]; at !== null && at !== undefined; at = index.parents[at]) {
    if (childKind(at) === "managed-log") return true;
  }
  return false;
}

// Whether the zero-based line is a `#task` headline, requirement or note bullet.
function cyclerTextLineQualifies(doc, lineIndex) {
  const entry = cyclerTextDocument(doc);
  const line = entry.lines[lineIndex];
  if (line === undefined || lineIndex <= entry.frontmatterEnd) return false;
  if (CYCLER_TEXT_THEMATIC_BREAK_RE.test(line)) return false;
  const isTask = cyclerTextIsTaskLine(line);
  if (!isTask && CYCLER_TEXT_CHECKBOX_RE.test(line)) {
    return cyclerReqInfoForText(doc.toString(), lineIndex) !== null;
  }

  let { lines, index } = entry;
  let row = lineIndex;
  let key = "";
  for (;;) {
    if (index.fenced.has(row)) return false;
    const quote = cyclerTextQuote(entry, lines, row, key);
    if (!quote) break;
    row -= quote.from;
    ({ lines, index, key } = quote);
  }
  return isTask || !cyclerTextIsManagedRow(lines, index, row);
}

// The words' span when the line qualifies and its `edge` is not already
// `stock`, else null. The document is indexed only when the answer matters.
function cyclerTextKeySpan(doc, lineIndex, line, edge, stock) {
  const span = cyclerTextSpan(line);
  if (!span || span[edge] === stock) return null;
  return cyclerTextLineQualifies(doc, lineIndex) ? span : null;
}

// Ctrl+A or Ctrl+E in Vim Insert mode. Returns false to leave the key to the
// stock binding.
function cyclerTextMoveCursors(view, edge, EditorSelection) {
  const vimEditor = view.cm && view.cm.state;
  if (!vimEditor || !vimEditor.vim || vimEditor.vim.insertMode !== true) return false;
  if (vimEditor.overwrite || view.composing) return false;
  const { doc, selection } = view.state;
  const side = edge === "start" ? 1 : -1;
  let found = false;
  const ranges = selection.ranges.map((range) => {
    const line = doc.lineAt(range.head);
    const real = edge === "start" ? 0 : line.length;
    const span = cyclerTextKeySpan(doc, line.number - 1, line.text, edge, real);
    if (span) found = true;
    const ch = span ? cyclerTextEdge(span, edge, range.head - line.from, line.length) : real;
    return EditorSelection.cursor(line.from + ch, side);
  });
  if (!found) return false;
  view.dispatch({
    selection: EditorSelection.create(ranges, selection.mainIndex),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}

function cyclerTextLoadCodeMirror() {
  const { keymap, Prec } = cyclerReqTypingLoadCodeMirror();
  let EditorSelection = null;
  try {
    EditorSelection = require("@codemirror/state").EditorSelection || null;
  } catch (error) {}
  return { keymap, Prec, EditorSelection };
}

// The Mac Ctrl+A and Ctrl+E bindings, or null when a CodeMirror piece is
// missing. Linux and Windows keep Select All and the reading-view toggle:
// a `mac` binding with no `key` does not exist there.
function cyclerTextKeymapBuild(cm) {
  if (!cm || !cm.keymap || !cm.EditorSelection || !cm.Prec || typeof cm.Prec.high !== "function") return null;
  const bind = (mac, edge) => ({
    mac,
    run: (view) => {
      try {
        return cyclerTextMoveCursors(view, edge, cm.EditorSelection);
      } catch (error) {
        return false;
      }
    },
  });
  return cm.Prec.high(cm.keymap.of([bind("Ctrl-a", "start"), bind("Ctrl-e", "end")]));
}

class TaskStatusCyclerTaskTextKeysMixin {
  registerTaskTextKeymap() {
    try {
      if (typeof this.registerEditorExtension !== "function") return false;
      const extension = cyclerTextKeymapBuild(cyclerTextLoadCodeMirror());
      if (!extension) return false;
      this.registerEditorExtension(extension);
      return true;
    } catch (error) {
      return false;
    }
  }

  // Maps `I` and `A`, or neither. Vim matches a context loosely but unmaps it
  // by identity, so a String object names a Normal mode mapping only this
  // plugin can remove. A plain "normal" could take a later user mapping, or
  // stock `I` once the maps are reset.
  registerTaskTextVimMappings(vim) {
    if (this.taskTextVimMappings) return true;
    if (!vim || ["defineAction", "mapCommand", "handleKey", "unmap"].some((name) => typeof vim[name] !== "function")) {
      return false;
    }
    this.taskTextVimMappings = { vim, keys: [] };
    try {
      for (const { key, action, edge } of CYCLER_TEXT_VIM_KEYS) {
        vim.defineAction(action, (cm, actionArgs, vimState) =>
          this.handleVimInsertAtTextEdge(cm, actionArgs, vimState, edge));
        const context = new String("normal");
        vim.mapCommand(key, "action", action, {}, { context, isEdit: true });
        this.taskTextVimMappings.keys.push({ key, context });
      }
      return true;
    } catch (error) {
      this.releaseTaskTextVimMappings();
      return false;
    }
  }

  releaseTaskTextVimMappings() {
    const owned = this.taskTextVimMappings;
    this.taskTextVimMappings = null;
    if (!owned) return;
    for (const { key, context } of owned.keys) {
      try {
        owned.vim.unmap(key, context);
      } catch (error) {
        // An adapter that cannot unmap keeps a key whose plugin is gone.
      }
    }
  }

  // Where `I` or `A` starts Insert mode. The stock column on any other line,
  // or when the lookup fails.
  vimInsertTextColumn(cm, lineIndex, line, edge) {
    const firstWord = line.search(/\S/);
    const stock = edge === "start" && firstWord !== -1 ? firstWord : line.length;
    try {
      const view = getEditorViewFromEditor(cm);
      const span = view && cyclerTextKeySpan(view.state.doc, lineIndex, line, edge, stock);
      return span ? span[edge] : stock;
    } catch (error) {
      return stock;
    }
  }

  // The column is read from the current line on every run, so `.` finds the
  // words of the line it repeats on. Stock `I` and `A` do not settle a pending
  // task edit, and settling here would end the session `o` or `O` opened.
  handleVimInsertAtTextEdge(cm, actionArgs, vimState, edge) {
    if (typeof cm.getOption === "function" && cm.getOption("readOnly")) return;
    const { line: lineIndex } = cm.getCursor();
    const ch = this.vimInsertTextColumn(cm, lineIndex, cm.getLine(lineIndex) || "", edge);
    const { lastEditActionCommand, lastEditInputState } = vimState;
    cm.setCursor(lineIndex, ch);
    this.enterVimInsertMode(cm);
    if (!vimState.insertMode) return;
    // Insert mode was entered through `i`, which recorded itself as the last
    // edit with a count of one. Put this key and its count back for `.`.
    vimState.lastEditActionCommand = lastEditActionCommand;
    vimState.lastEditInputState = lastEditInputState;
    vimState.insertModeRepeat = (actionArgs && actionArgs.repeat) || 1;
  }
}
