// --- Task anatomy marks: role attributes and slot glyphs -------------------
// The taskAnatomyForest is the one row-role authority. The answer, Bob's
// warnings, managed log headers and entries, managed links, SASE openers and
// Gmail wires wear a slot glyph.
// Note, checklist, subtask, req and drawer rows are never painted here.

const TASK_ANATOMY_MARK_ROLES = new Set(["answer", "warning", "link", "wire", "sase-block", "log-header", "log-entry", "log-code"]);
const TASK_ANATOMY_MARK_ATTRS = Object.freeze([
  "data-bob-anatomy-role",
  "data-bob-anatomy-kind",
  "data-bob-anatomy-origin",
  "data-bob-anatomy-owner-state",
  "data-bob-anatomy-depth",
  "data-bob-anatomy-count",
  "data-bob-sase-machine",
  "data-bob-sase-machine-kind",
  "data-bob-sase-machine-color",
]);
const TASK_ANATOMY_LOG_EMOJI = Object.freeze({
  cancel: "❌",
  schedule: "🗓️",
  work: "🛠️",
  rotten: "🥀",
  reopen: "📬",
  agent: "🤖",
});
// Whether this opener starts the one valid recipe its task owns. Any other
// opener keeps its brackets but names no machine: dispatch refuses the block, so
// nothing will run there.
function taskAnatomyIsRecipe(markdown, row) {
  const recipe = row && row.fence && markdown ? taskTodoRecipe(markdown, row.ownerLine) : null;
  return Boolean(recipe) && recipe.openIndex === row.fence.openIndex;
}

// Opener-row machine pill attributes, shared by the Live Preview marker row
// and the Reading row. Null when no pill applies: an unarmed draft shows a
// pill only when the fence names a machine.
function taskAnatomySasePillAttrs(ownerText, machine, machineOptions) {
  try {
    const pill = taskSaseMachinePill(machine || null, ownerText, machineOptions);
    if (!pill) return null;
    const attrs = {
      "data-bob-sase-machine": pill.name,
      "data-bob-sase-machine-kind": pill.kind,
    };
    if (pill.color && TASK_SASE_MACHINE_HUE_COLORS[pill.color]) {
      attrs["data-bob-sase-machine-color"] = TASK_SASE_MACHINE_HUE_COLORS[pill.color];
    }
    return attrs;
  } catch (_error) {
    return null;
  }
}

// One identity per row: the leading emoji each slot glyph translates. The
// match includes an optional VS16 and the whitespace after it.
const TASK_ANATOMY_IDENTITY_EMOJI = Object.freeze({
  "log-header": Object.freeze({
    cancel: /^❌\uFE0F?[ \t]+/u,
    schedule: /^🗓\uFE0F?[ \t]+/u,
    work: /^🛠\uFE0F?[ \t]+/u,
    rotten: /^🥀\uFE0F?[ \t]+/u,
    reopen: /^📬\uFE0F?[ \t]+/u,
    agent: /^🤖\uFE0F?[ \t]+/u,
  }),
  link: Object.freeze({
    "depends-on": /^(?:⛓|🔗)\uFE0F?[ \t]+/u,
    links: /^(?:🪢|🔗)\uFE0F?[ \t]+/u,
    "linked-from": /^(?:🪢|🔗)\uFE0F?[ \t]+/u,
    blocks: /^(?:🧱|🚧)\uFE0F?[ \t]+/u,
    moved: /^🧱\uFE0F?[ \t]+/u,
    subprojects: /^🧩\uFE0F?[ \t]+/u,
  }),
  wire: /^✉\uFE0F?[ \t]+/u,
  answer: /^\u{1f170}\uFE0F?[ \t]*/u,
  warning: /^⚠\uFE0F?[ \t]+/u,
});
// Rows no chip widget ever owns, so their emoji hides beside the line marks.
const TASK_ANATOMY_PLAIN_EMOJI_ROLES = new Set(["answer", "warning", "log-header"]);
const TASK_ANATOMY_READING_EMOJI_ATTR = "data-bob-anatomy-source-emoji";

// Bare openers have no native list marker. Replace the opener (including
// any tolerated bullet) with one slot, leaving indentation and code intact.
const taskAnatomySaseMarker = typeof WidgetType === "function" && new class extends WidgetType {
  toDOM(view) {
    const marker = view.dom.ownerDocument.createElement("span");
    marker.className = "bob-anatomy-sase-marker";
    marker.setAttribute("aria-hidden", "true");
    return marker;
  }
  ignoreEvent() { return false; }
}();

function taskAnatomyIdentityEmojiPattern(role, kind) {
  try {
    const entry = TASK_ANATOMY_IDENTITY_EMOJI[role];
    if (!entry) return null;
    if (entry instanceof RegExp) return entry;
    return entry[kind] || null;
  } catch (error) {
    return null;
  }
}

// Source range (line-relative) of a row's leading identity emoji: after
// the list marker for every row but one, and at the start of the
// wikilink alias for a Gmail wire (`[[mail/…|✉️ …]]`).
function taskAnatomyEmojiRange(line, role, kind) {
  try {
    const pattern = taskAnatomyIdentityEmojiPattern(role, kind);
    if (!pattern) return null;
    const text = String(line == null ? "" : line);
    const marker = text.match(/^([ \t]*(?:[-*+]|\d+[.)])[ \t]+)(.*)$/);
    if (!marker) return null;
    let offset = marker[1].length;
    let body = marker[2];
    if (role === "wire") {
      const link = /^\[\[[^\[\]|\r\n]*\|/.exec(body);
      if (!link) return null;
      offset += link[0].length;
      body = body.slice(link[0].length);
    }
    const match = pattern.exec(body);
    if (!match) return null;
    return { from: offset, to: offset + match[0].length };
  } catch (error) {
    return null;
  }
}

function taskAnatomyLogEmojiRange(line, kind) {
  return taskAnatomyEmojiRange(line, "log-header", kind);
}

// Direct entries per log header. An Agent Log counts its runs, so a line typed
// by hand there is left out.
function taskAnatomyDirectLogCounts(rows) {
  const counts = new Map();
  try {
    for (let index = 0; index < rows.length; index += 1) {
      const header = rows[index];
      if (!header || header.role !== "log-header") continue;
      let count = 0;
      for (let next = index + 1; next < rows.length; next += 1) {
        const row = rows[next];
        if (!row || row.ownerLine !== header.ownerLine || row.depth <= header.depth) break;
        if (row.role !== "log-entry" || row.depth !== header.depth + 1) continue;
        if (row.kind !== "agent" || row.run) count += 1;
      }
      counts.set(header.lineIndex, count);
    }
  } catch (error) {
    return counts;
  }
  return counts;
}

// One mark model per CodeMirror document version. Documents are immutable,
// so a selection-only update reuses it without re-serialising the note:
// marked rows sorted by line (binary-searched per visible range) and the
// direct log-entry counts.
const TASK_ANATOMY_MARK_DOC_MODELS = new WeakMap();

function taskAnatomyMarkModelForDoc(doc) {
  try {
    if (!doc || typeof doc !== "object") return null;
    const cached = TASK_ANATOMY_MARK_DOC_MODELS.get(doc);
    if (cached && cached.byLine) return cached;
    const build = () => {
      const forest = taskAnatomyForestForDoc(doc);
      const rows = forest.length ? agentLogMarkRows(forest, taskAnatomyNoteModelForDoc(doc)) : forest;
      const marked = rows
        .filter((row) => row && TASK_ANATOMY_MARK_ROLES.has(row.role))
        .sort((a, b) => a.lineIndex - b.lineIndex);
      return {
        rows,
        marked,
        counts: taskAnatomyDirectLogCounts(rows),
        byLine: new Map(rows.map((row) => [row.lineIndex, row])),
      };
    };
    const model = typeof editorDocumentIndex === "function"
      ? editorDocumentIndex(doc, "taskAnatomyMarks", build)
      : build();
    if (model) TASK_ANATOMY_MARK_DOC_MODELS.set(doc, model);
    return model;
  } catch (error) {
    return null;
  }
}

function taskAnatomyFirstMarkedAtOrAfter(marked, lineIndex) {
  let low = 0;
  let high = marked.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (marked[mid].lineIndex < lineIndex) low = mid + 1;
    else high = mid;
  }
  return low;
}

class BobLedgerToolsTaskAnatomyMarksMixin {
  setupTaskAnatomyMarks() {
    try {
      this.taskAnatomyMarksActive = true;
      this.taskAnatomyMarksEnabled = true;
      this.taskAnatomyMarksEpoch = (this.taskAnatomyMarksEpoch || 0) + 1;
      this.taskAnatomyRenderedModels = new WeakMap();
      this.applyMarkGateClass("bob-task-anatomy-marks", true);
      this.registerMarkGatePopoutSync("bob-task-anatomy-marks", () => this.taskAnatomyMarksEnabled);
      if (typeof this.addCommand === "function") {
        this.addCommand({
          id: "toggle-task-anatomy-marks",
          name: "Toggle task anatomy marks",
          callback: () => this.toggleTaskAnatomyMarks(),
        });
      }
      const extension = this.createTaskAnatomyMarkExtension();
      if (extension && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(extension);
      }
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.renderTaskAnatomyIn(el, ctx), 53);
      }
      if (typeof this.register === "function") {
        this.register(() => {
          this.taskAnatomyMarksActive = false;
          this.taskAnatomyMarksEnabled = false;
          this.taskAnatomyMarksEpoch = (this.taskAnatomyMarksEpoch || 0) + 1;
          this.applyMarkGateClass("bob-task-anatomy-marks", false);
          this.taskAnatomyRefreshRenderedRows(false);
          this.refreshTaskTagMarkEditors();
        });
      }
      void this.loadTaskAnatomyMarksSetting();
    } catch (error) {
      // Anatomy marks never break plugin startup.
    }
  }

  async loadTaskAnatomyMarksSetting() {
    const epoch = this.taskAnatomyMarksEpoch || 0;
    try {
      const stored = await this.loadLedgerToolsPluginData();
      if (this.taskAnatomyMarksActive === false || (this.taskAnatomyMarksEpoch || 0) !== epoch) {
        return this.taskAnatomyMarksEnabled;
      }
      this.taskAnatomyMarksEnabled = !(stored && stored.taskAnatomyMarks === false);
      this.applyMarkGateClass("bob-task-anatomy-marks", this.taskAnatomyMarksEnabled);
      this.taskAnatomyRefreshRenderedRows(this.taskAnatomyMarksEnabled);
      this.refreshTaskTagMarkEditors();
      return this.taskAnatomyMarksEnabled;
    } catch (error) {
      return this.taskAnatomyMarksEnabled !== false;
    }
  }

  async saveTaskAnatomyMarksSetting(enabled) {
    const nextEnabled = enabled !== false;
    this.taskAnatomyMarksEnabled = nextEnabled;
    this.taskAnatomyMarksEpoch = (this.taskAnatomyMarksEpoch || 0) + 1;
    this.applyMarkGateClass("bob-task-anatomy-marks", nextEnabled);
    this.taskAnatomyRefreshRenderedRows(nextEnabled);
    try {
      this.refreshTaskTagMarkEditors();
    } catch (error) {
      // Editor refresh is best-effort.
    }
    try {
      await this.saveLedgerToolsPluginDataPatch({ taskAnatomyMarks: nextEnabled });
    } catch (error) {
      // The visible setting still applies if Obsidian cannot persist data.
    }
    return nextEnabled;
  }

  toggleTaskAnatomyMarks() {
    return this.saveTaskAnatomyMarksSetting(!this.taskAnatomyMarksEnabled);
  }

  taskAnatomyMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin && Decoration && typeof Decoration.line === "function" &&
        typeof Decoration.replace === "function" && RangeSetBuilder &&
        editorInfoField && editorLivePreviewField
      );
    } catch (error) {
      return false;
    }
  }

  createTaskAnatomyMarkExtension() {
    try {
      if (!this.taskAnatomyMarksAvailable() || !ViewPlugin || typeof ViewPlugin.fromClass !== "function"
        || !Prec || typeof Prec.highest !== "function" || typeof Prec.lowest !== "function") return null;
      const plugin = this;
      const makeClass = (build) => class {
        constructor(view) {
          this.view = view;
          this.revealKey = plugin.taskAnatomyRevealKey(view && view.state);
          this.decorations = build(view);
          this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
          this.syntaxTree = editorSyntaxTree(view, view.state);
        }
        update(update) {
          try {
            const key = plugin.taskAnatomyRevealKey(update && update.state);
            if (plugin.taskAnatomyMarkShouldRebuild(update, key !== this.revealKey)) {
              this.decorations = updateIncrementalEditorDecorations(
                plugin,
                this.decorations,
                update,
                this,
                {
                  build,
                  selectionSensitive: true,
                  rebuildVisibleOnDocChange: true,
                  refreshEffect: typeof ensureTaskTagMarksRefresh === "function" ? ensureTaskTagMarksRefresh : null,
                },
              );
            }
            this.revealKey = key;
          } catch (error) {
            // Keep the last valid decoration set if a refresh fails.
          }
        }
      };
      // Line attributes, SASE openers, and answer, warning and log-header emoji.
      const marks = Prec.highest(ViewPlugin.fromClass(
        makeClass((view, options) => plugin.buildTaskAnatomyDecorations(view, options)),
        { decorations: (value) => value.decorations },
      ));
      // Link and wire emoji hiding sits at the lowest precedence: a chip
      // widget replacing the same line range wins, and the raw-row emoji
      // hides only where no widget owns the row.
      const emoji = Prec.lowest(ViewPlugin.fromClass(
        makeClass((view, options) => plugin.buildTaskAnatomyEmojiDecorations(view, options)),
        { decorations: (value) => value.decorations },
      ));
      return [marks, emoji];
    } catch (error) {
      return null;
    }
  }

  // Lines any selection range touches. Replace ranges depend on it, so a
  // cursor move inside one line never rebuilds them.
  taskAnatomyRevealKey(state) {
    try {
      const doc = state && state.doc;
      const ranges = state && state.selection && state.selection.ranges;
      if (!doc || !ranges || typeof doc.lineAt !== "function") return "";
      const parts = [];
      for (const range of ranges) {
        parts.push(doc.lineAt(range.from).number + ":" + doc.lineAt(range.to).number);
      }
      return parts.join(",");
    } catch (error) {
      return "";
    }
  }

  taskAnatomyMarkShouldRebuild(update, revealChanged) {
    try {
      if (!update || typeof update !== "object") return false;
      if (update.docChanged || update.viewportChanged) return true;
      if (update.selectionSet && revealChanged !== false) return true;
      const refresh = typeof ensureTaskTagMarksRefresh === "function" ? ensureTaskTagMarksRefresh() : null;
      for (const transaction of update.transactions || []) {
        const rawEffects = transaction && transaction.effects;
        const effects = !rawEffects ? [] : Array.isArray(rawEffects) ? rawEffects : [rawEffects];
        for (const effect of effects) {
          if (refresh && (effect === refresh || (typeof effect.is === "function" && effect.is(refresh)))) return true;
        }
      }
      if (editorLivePreviewField && update.startState && update.state
        && update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField)) return true;
      if (editorInfoField && update.startState && update.state) {
        const before = update.startState.field(editorInfoField);
        const after = update.state.field(editorInfoField);
        if ((before && before.file && before.file.path) !== (after && after.file && after.file.path)) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  taskAnatomyMarkAttributes(row, count) {
    const attributes = {
      "data-bob-anatomy-role": row.role,
      "data-bob-anatomy-kind": row.kind || "",
      "data-bob-anatomy-origin": row.origin || "",
      "data-bob-anatomy-owner-state": row.ownerState || "open",
      "data-bob-anatomy-depth": String(row.depth || 1),
    };
    if (row.role === "log-header") attributes["data-bob-anatomy-count"] = String(count || 0);
    return attributes;
  }

  taskAnatomyBuildCounts(rows) {
    return taskAnatomyDirectLogCounts(rows);
  }

  // Line attributes for one opener-row machine pill, or null when no pill
  // applies. The owner line comes from the editor document; the pure rule
  // underneath (`taskAnatomySasePillAttrs`) is what unit tests pin.
  taskAnatomySasePillForRow(view, row) {
    try {
      const machine = row && row.fence && typeof row.fence.machine === "string" ? row.fence.machine : null;
      let owner = "";
      const doc = view && view.state && view.state.doc;
      if (doc && typeof doc.line === "function" && row && Number.isInteger(row.ownerLine)) {
        try {
          owner = doc.line(row.ownerLine + 1).text || "";
        } catch (_error) {}
      }
      return taskAnatomySasePillAttrs(owner, machine, this.saseMachineOptions);
    } catch (_error) {
      return null;
    }
  }

  taskAnatomyCaretOnLine(view, line) {
    try {
      const ranges = view && view.state && view.state.selection && view.state.selection.ranges;
      if (!ranges) return false;
      for (const range of ranges) {
        if (range && range.from <= line.to && range.to >= line.from) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  // Visible anatomy rows of the active Live Preview file, or null when
  // marks are off, the view is not Live Preview, or the note is archived.
  taskAnatomyVisibleRows(view, options = {}) {
    if (!this.taskAnatomyMarksActive || !this.taskAnatomyMarksEnabled || !view || !view.state || !view.state.doc
      || !editorInfoField || !editorLivePreviewField) return null;
    let live = false;
    let info = null;
    try {
      live = view.state.field(editorLivePreviewField) === true;
      info = view.state.field(editorInfoField);
    } catch (error) {
      return null;
    }
    const path = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
    const archived = path === "done" || path.startsWith("done/");
    const doc = view.state.doc;
    if (!live || !path || archived || !doc || typeof doc.lineAt !== "function") return null;
    const model = taskAnatomyMarkModelForDoc(doc);
    if (!model || !model.marked.length) return null;
    const visible = [];
    const seen = new Set();
    const lines = editorLinesForDecorations(
      view,
      options && options.updateToken,
      options && Array.isArray(options.lineNumbers) ? options.lineNumbers : undefined,
    );
    const byLine = model.byLine || new Map(model.rows.map((row) => [row.lineIndex, row]));
    for (const line of lines) {
      try {
        const row = byLine.get(line.number - 1);
        if (!row || !TASK_ANATOMY_MARK_ROLES.has(row.role) || seen.has(row.lineIndex)) continue;
        seen.add(row.lineIndex);
        visible.push({ row, line });
      } catch (error) {
        continue;
      }
    }
    return { model, visible };
  }

  buildTaskAnatomyDecorations(view, options = {}) {
    try {
      if (!Decoration || !RangeSetBuilder) return null;
      const model = this.taskAnatomyVisibleRows(view, options);
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      if (!model) return Decoration.none;
      const counts = model.model.counts;
      const builder = new RangeSetBuilder();
      for (const { row, line } of model.visible) {
        try {
          const widget = row.role === "sase-block" && taskAnatomySaseMarker;
          // Bob SASE owns both the card and the raw source during edits.
          // Keep the anatomy marker for invalid or unfinished blocks.
          const claimed = widget && this.app?.plugins?.plugins?.["bob-sase"]?.api?.isRecipeOpener?.(view, row.lineIndex);
          const onCaret = this.taskAnatomyCaretOnLine(view, line);
          // The machine pill lives on the opener row only where the marker
          // paints: a claimed fence shows the recipe card's badge instead,
          // and a caret reveals the raw opener text.
          let pill = null;
          if (widget && !claimed && !onCaret &&
              taskAnatomyIsRecipe(taskAnatomyNoteModelForDoc(view.state.doc)?.markdown, row)) {
            pill = this.taskAnatomySasePillForRow(view, row);
          }
          const attributes = this.taskAnatomyMarkAttributes(row, counts.get(row.lineIndex));
          if (pill) Object.assign(attributes, pill);
          const lineDecoration = Decoration.line({ attributes });
          builder.add(line.from, line.from, lineDecoration);
          const lineRange = editorDecorationRange(lineDecoration, line.from, line.from);
          if (lineRange && additions) additions.push(lineRange);
          if (row.run) {
            const mark = Decoration.mark({
              class: AGENT_LOG_RESULT_CLASS,
              attributes: { [AGENT_LOG_RESULT_ATTR]: row.run.result },
            });
            const from = line.from + row.run.from;
            const to = line.from + row.run.to;
            builder.add(from, to, mark);
            const markRange = editorDecorationRange(mark, from, to);
            if (markRange && additions) additions.push(markRange);
          }
          const paint = (range, decoration) => {
            if (!range) return;
            builder.add(line.from + range.from, line.from + range.to, decoration);
            const painted = editorDecorationRange(decoration, line.from + range.from, line.from + range.to);
            if (painted && additions) additions.push(painted);
          };
          if ((widget || TASK_ANATOMY_PLAIN_EMOJI_ROLES.has(row.role)) && !claimed && !onCaret) {
            paint(widget
              ? { from: taskFenceIndent(line.text).offset, to: line.text.length }
              : taskAnatomyEmojiRange(line.text, row.role, row.kind), Decoration.replace(widget ? { widget } : {}));
          }
          if (row.role === "answer") {
            paint(taskAnswerNoRecordRange(line.text), Decoration.mark({ class: TASK_ANSWER_NO_RECORD_CLASS }));
          }
        } catch (error) {
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try { return Decoration.none; } catch (inner) { return null; }
    }
  }

  // Link-line and wire emoji, hidden at rest. Lowest precedence: a chip
  // widget that replaces the row from the same position wins.
  buildTaskAnatomyEmojiDecorations(view, options = {}) {
    try {
      if (!Decoration || !RangeSetBuilder) return null;
      const model = this.taskAnatomyVisibleRows(view, options);
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      if (!model) return Decoration.none;
      const builder = new RangeSetBuilder();
      for (const { row, line } of model.visible) {
        try {
          if ((row.role !== "link" && row.role !== "wire") || this.taskAnatomyCaretOnLine(view, line)) continue;
          const emoji = taskAnatomyEmojiRange(line.text, row.role, row.kind);
          if (!emoji) continue;
          const replace = Decoration.replace({});
          builder.add(line.from + emoji.from, line.from + emoji.to, replace);
          const replaceRange = editorDecorationRange(replace, line.from + emoji.from, line.from + emoji.to);
          if (replaceRange && additions) additions.push(replaceRange);
        } catch (error) {
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try { return Decoration.none; } catch (inner) { return null; }
    }
  }

  taskAnatomyReadAttr(node, name) {
    try {
      return node && typeof node.getAttribute === "function" ? node.getAttribute(name) : null;
    } catch (error) {
      return null;
    }
  }

  taskAnatomySetAttr(node, name, value) {
    try {
      if (!node) return;
      if (value === null || value === undefined || value === "") node.removeAttribute(name);
      else node.setAttribute(name, String(value));
    } catch (error) {
      // Rendered attributes are best-effort.
    }
  }

  taskAnatomyRenderedRows(root) {
    try {
      const rows = [];
      const stack = [root];
      while (stack.length) {
        const node = stack.pop();
        if (!node || node.nodeType !== 1) continue;
        const tag = String(node.tagName || node.nodeName || "").toUpperCase();
        if (tag === "LI") rows.push(node);
        // Obsidian puts the source line on the code child of a bare
        // fence. Bulleted fences already have an LI at that line.
        if (tag === "PRE" && node.parentElement?.matches("li > .block-language-sase")) {
          // Bob SASE renders a block that is no recipe itself, without a line.
          const code = node.querySelector(":scope > code.language-sase:not([data-line])");
          if (code) rows.push(code);
        }
        if (tag === "PRE" && node.parentElement?.tagName === "LI") {
          const code = node.querySelector(':scope > code[data-line][class~="language-sase" i]');
          if (code && code.dataset.line !== node.parentElement.dataset.line) rows.push(code);
        }
        const children = node.childNodes || [];
        for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
      }
      return rows;
    } catch (error) {
      return [];
    }
  }

  taskAnatomyReadingSectionLine(li, info, lines) {
    try {
      if (!info || !Array.isArray(lines)) return null;
      // A row Tasks is still building has no line yet, which is not line 0.
      const attribute = this.taskAnatomyReadAttr(li, "data-line");
      const dataLine = attribute === null || attribute === "" ? -1 : Number(attribute);
      if (!Number.isInteger(dataLine) || dataLine < 0) return null;
      const lineStart = Number.isInteger(info.lineStart) ? info.lineStart : 0;
      const lineEnd = Number.isInteger(info.lineEnd) ? info.lineEnd : lineStart + lines.length - 1;
      const fileLine = lineStart + dataLine;
      const index = lines.length === lineEnd - lineStart + 1 ? fileLine - lineStart : fileLine;
      const sourceLine = lines[index];
      return typeof sourceLine === "string" ? { sourceLine, lineIndex: index } : null;
    } catch (error) {
      return null;
    }
  }

  // Tasks replaces the owner LI and keeps its nested lists but drops
  // direct PRE children. Give a bare opener the same slot as a bulleted
  // one, moving the original PRE with its copy button and event handlers.
  taskAnatomyBareFenceRow(code) {
    const pre = code.parentElement;
    const list = code.ownerDocument.createElement("ul");
    const li = code.ownerDocument.createElement("li");
    list.className = "bob-anatomy-sase-list";
    list.setAttribute("role", "presentation");
    li.setAttribute("role", "presentation");
    if (code.dataset.line) li.dataset.line = code.dataset.line;
    list.appendChild(li);
    pre.replaceWith(list);
    li.appendChild(pre);
    return li;
  }

  taskAnatomyUnwrapRenderedEmoji(li) {
    try {
      if (!li || typeof li.querySelectorAll !== "function") return;
      const spans = [...li.querySelectorAll(`span[${TASK_ANATOMY_READING_EMOJI_ATTR}="true"], span.${AGENT_LOG_RESULT_CLASS}, span.${TASK_ANSWER_NO_RECORD_CLASS}`)];
      for (const span of spans) {
        const parent = span.parentNode;
        if (!parent) continue;
        while (span.firstChild) parent.insertBefore(span.firstChild, span);
        parent.removeChild(span);
      }
    } catch (error) {
      // Reading-view emoji restoration is best-effort.
    }
  }

  taskAnatomyClearRenderedRow(li) {
    try {
      if (!li) return;
      for (const name of TASK_ANATOMY_MARK_ATTRS) li.removeAttribute(name);
      this.taskAnatomyUnwrapRenderedEmoji(li);
    } catch (error) {
      // Only anatomy-owned attributes and wrappers are cleared.
    }
  }

  // Reading view: the first own text of the row (direct text children of
  // the li; for a wire, the text of its first direct link) starts with the
  // identity emoji. Wrap it in a span the gate hides. Chip-decorated rows
  // keep their chrome blank, so there is nothing to wrap there.
  taskAnatomyWrapRenderedEmoji(li, row) {
    try {
      const pattern = row && taskAnatomyIdentityEmojiPattern(row.role, row.kind);
      if (!pattern || !li || typeof li.querySelector !== "function") return;
      if (li.querySelector(":scope > span[" + TASK_ANATOMY_READING_EMOJI_ATTR + "=\"true\"], :scope > a > span["
        + TASK_ANATOMY_READING_EMOJI_ATTR + "=\"true\"], :scope > p > span[" + TASK_ANATOMY_READING_EMOJI_ATTR + "=\"true\"]")) return;
      const doc = li.ownerDocument;
      if (!doc) return;
      const paragraph = li.querySelector(":scope > p");
      let host = paragraph || li;
      if (row.role === "wire") {
        host = [...host.childNodes].find((node) => node.nodeType === 1
          && String(node.tagName || "").toUpperCase() === "A") || null;
        if (!host) return;
      }
      for (const node of [...host.childNodes]) {
        if (node.nodeType === 1) {
          const tag = String(node.tagName || "").toUpperCase();
          const classes = String(node.getAttribute && node.getAttribute("class") || "");
          if (tag === "INPUT" || /(?:^|\s)(?:list-bullet|list-collapse-indicator|collapse-indicator)(?:\s|$)/.test(classes)) continue;
          return;
        }
        if (node.nodeType !== 3) continue;
        const text = String(node.nodeValue || "");
        if (!text.trim()) continue;
        const match = pattern.exec(text);
        if (!match) return;
        node.splitText(match[0].length);
        const span = doc.createElement("span");
        span.setAttribute(TASK_ANATOMY_READING_EMOJI_ATTR, "true");
        node.parentNode.insertBefore(span, node);
        span.appendChild(node);
        return;
      }
    } catch (error) {
      // One unwrappable row never breaks Reading view.
    }
  }

  taskAnatomyApplyRenderedRow(li, row, count, pill = null) {
    const attrs = this.taskAnatomyMarkAttributes(row, count);
    if (pill) Object.assign(attrs, pill);
    for (const [name, value] of Object.entries(attrs)) this.taskAnatomySetAttr(li, name, value);
    this.taskAnatomyWrapRenderedEmoji(li, row);
    if (row.run) agentLogWrapResult(li, row.run);
    if (row.role === "answer") taskAnswerWrapNoRecord(li);
  }

  renderTaskAnatomyIn(root, ctx) {
    try {
      if (!root) return;
      if (!ctx || typeof ctx.getSectionInfo !== "function") {
        for (const li of this.taskAnatomyRenderedRows(root)) {
          this.taskAnatomyClearRenderedRow(li);
          this.taskAnatomyRenderedModels.delete(li);
        }
        return;
      }
      const path = typeof ctx.sourcePath === "string" ? ctx.sourcePath : "";
      const archived = path === "done" || path.startsWith("done/");
      const sectionCache = new Map();
      for (let li of this.taskAnatomyRenderedRows(root)) {
        this.taskAnatomyClearRenderedRow(li);
        this.taskAnatomyRenderedModels.delete(li);
        if (archived) continue;
        let info = null;
        try { info = ctx.getSectionInfo(li) || null; } catch (error) { info = null; }
        if (!info || typeof info.text !== "string") continue;
        const cacheKey = String(info.lineStart || 0) + "\0" + String(info.lineEnd || "") + "\0" + info.text;
        let model = sectionCache.get(cacheKey);
        if (!model) {
          const lines = info.text.split(/\r?\n/);
          let note = { rows: [], markdown: null };
          try { note = taskAnatomyNoteModel(info.text); } catch (error) { /* no rows to mark */ }
          const { markdown } = note;
          const rows = agentLogMarkRows(note.rows, note);
          model = {
            lines,
            markdown,
            byLine: new Map(rows.map((row) => [row.lineIndex, row])),
            counts: this.taskAnatomyBuildCounts(rows),
          };
          sectionCache.set(cacheKey, model);
        }
        const mapped = li.tagName === "CODE" && !li.dataset.line
          ? agentLogRenderedFence(li, model.byLine, (item) => this.taskAnatomyReadingSectionLine(item, info, model.lines))
          : this.taskAnatomyReadingSectionLine(li, info, model.lines);
        if (!mapped) continue;
        const row = model.byLine.get(mapped.lineIndex);
        if (!row || !TASK_ANATOMY_MARK_ROLES.has(row.role)) continue;
        if (li.tagName === "CODE") {
          if (row.role !== "sase-block" || row.fence.list) continue;
          li = this.taskAnatomyBareFenceRow(li);
        }
        // With Bob SASE a card replaces the recipe and names its machine. The
        // opener row carries the pill only without one.
        let pill = null;
        if (taskAnatomyIsRecipe(model.markdown, row) && !this.app?.plugins?.plugins?.["bob-sase"]) {
          pill = taskAnatomySasePillAttrs(model.lines[row.ownerLine], row.fence.machine, this.saseMachineOptions);
        }
        this.taskAnatomyRenderedModels.set(li, { row, count: model.counts.get(row.lineIndex), pill });
        if (this.taskAnatomyMarksActive && this.taskAnatomyMarksEnabled) {
          this.taskAnatomyApplyRenderedRow(li, row, model.counts.get(row.lineIndex), pill);
        }
      }
    } catch (error) {
      // One bad rendered row never breaks the post-processor.
    }
  }

  taskAnatomyRefreshRenderedRows(enabled = this.taskAnatomyMarksEnabled) {
    try {
      for (const doc of this.markGateDocuments()) {
        if (!doc || typeof doc.querySelectorAll !== "function") continue;
        for (const li of doc.querySelectorAll("li")) {
          this.taskAnatomyClearRenderedRow(li);
          if (this.taskAnatomyMarksActive === false && li.parentElement?.classList.contains("bob-anatomy-sase-list")) {
            li.parentElement.replaceWith(...li.childNodes);
            continue;
          }
          const model = this.taskAnatomyRenderedModels && this.taskAnatomyRenderedModels.get(li);
          if (enabled && model && this.taskAnatomyMarksActive !== false) {
            this.taskAnatomyApplyRenderedRow(li, model.row, model.count, model.pill || null);
          }
        }
      }
    } catch (error) {
      // Detached or partially rendered panes are best-effort.
    }
  }
}
