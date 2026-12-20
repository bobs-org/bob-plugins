// --- Task requirements: Live Preview and Reading view -------------------
// Display-only twin of bob-cli's task-requirement recognizer. The checkbox
// stays in the DOM; attributes and CSS draw the criterion diamond in its place.

const TASK_REQ_TOOLTIP_PREFIX = "Requirement";
const TASK_REQ_DOC_FORESTS = new WeakMap();

// A `#once` req stays on the closed row while the rest of the recipe
// travels: the mark is a muted `once` pill, display-only, with the
// source revealed on caret. Never throws.
function taskReqHasOnceTag(row) {
  try {
    const text = String((row && row.text) || "");
    return /(?:^|\s)#once(?![A-Za-z0-9_/-])/.test(text);
  } catch (error) {
    return false;
  }
}

function taskReqLineGrammarClass(line) {
  try {
    const text = String(line || "");
    const item = taskReqListItem(text);
    const checkbox = item && taskReqParseCheckbox(item.body);
    const marker = item
      ? (/^\d+[.)]|^[-*+]/.exec(text.slice(item.indent)) || [""])[0]
      : null;
    const prefix = taskFencePrefix(text);
    const fence = taskFenceMarker(text, prefix);
    return JSON.stringify({
      marker,
      // A physical indent or container exit can change the ownership of
      // every following row, even for a non-list line or a closing marker.
      indent: text.slice(0, prefix.indent.offset),
      blank: !/[^\p{White_Space}]/u.test(text),
      boundary: /^(?:>|#{1,6}(?:[ \t]|$))/.test(text.slice(prefix.body.offset)),
      checkbox: checkbox ? checkbox.mark : null,
      globalFilter: Boolean(checkbox && taskReqCarriesGlobalFilter(checkbox.rest)),
      taskTag: /(?:^|\s)#task(?=\s|$)/.test(text),
      requirementToken: Boolean(checkbox),
      structural: typeof taskReqIsStructuralContainer === "function" && taskReqIsStructuralContainer(text),
      fence: fence ? text : null,
      frontmatter: text.trimEnd() === "---",
    });
  } catch (error) {
    return "";
  }
}

function taskReqRefreshLineRow(row, line) {
  try {
    const item = taskReqListItem(line);
    const checkbox = item && taskReqParseCheckbox(item.body);
    if (!item || !checkbox) return row;
    const cleaned = taskReqCleanText(checkbox.rest);
    return {
      ...row,
      text: cleaned.text,
      anchor: cleaned.anchor,
      createdAt: reqBirthInText(checkbox.rest),
      markerFrom: item.bodyFrom + item.body.indexOf("["),
      markerTo: item.bodyFrom + checkbox.markerLength,
    };
  } catch (error) {
    return row;
  }
}

class BobLedgerToolsTaskReqMarksMixin {
  setupTaskReqMarks() {
    try {
      this.taskReqCheckboxesByView = new Map();
      this.taskReqCheckboxOriginals = new WeakMap();
      this.taskReqRenderedOriginals = new WeakMap();
      this.taskReqRenderedInputOriginals = new WeakMap();
      this.taskReqRenderedModels = new WeakMap();
      this.taskReqClickDocs = new WeakSet();
      for (const doc of this.markGateDocuments()) this.taskReqBindClickGuard(doc);
      const extension = this.createTaskReqMarkExtension();
      if (extension && typeof this.registerEditorExtension === "function") {
        this.registerEditorExtension(extension);
      }
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor(
          (el, ctx) => this.renderTaskReqsIn(el, ctx),
          51,
        );
      }
      if (typeof this.register === "function") {
        this.register(() => {
          this.taskReqRestoreCheckboxInputs();
          this.taskReqRefreshRenderedRows(false);
        });
      }
    } catch (error) {
      // Requirement marks never break plugin startup.
    }
  }

  taskReqMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin &&
          Decoration &&
          RangeSetBuilder &&
          editorInfoField &&
          editorLivePreviewField &&
          typeof taskReqForest === "function",
      );
    } catch (error) {
      return false;
    }
  }

  createTaskReqMarkExtension() {
    try {
      if (
        !this.taskReqMarksAvailable() ||
        !ViewPlugin ||
        typeof ViewPlugin.fromClass !== "function" ||
        !Prec ||
        typeof Prec.highest !== "function"
      ) {
        return null;
      }
      const plugin = this;
      const RequirementMarkPlugin = class {
        constructor(view) {
          this.view = view;
          this.destroyed = false;
          this.decorations = plugin.buildTaskReqDecorations(view);
          this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
          this.syntaxTree = editorSyntaxTree(view, view.state);
          plugin.taskReqScheduleCheckboxInputSync(view, this);
        }

        update(update) {
          try {
            if (plugin.taskReqMarkShouldRebuild(update)) {
              if (update && update.docChanged) plugin.taskReqCarryModel(update);
              this.decorations = updateIncrementalEditorDecorations(
                plugin,
                this.decorations,
                update,
                this,
                {
                  build: plugin.buildTaskReqDecorations,
                  selectionSensitive: true,
                  rebuildVisibleOnDocChange: true,
                  refreshEffect: ensureTaskTagMarksRefresh,
                },
              );
              plugin.taskReqScheduleCheckboxInputSync(update.view, this);
            }
          } catch (error) {
            // Keep the last valid decoration set if a refresh fails.
          }
        }

        // CodeMirror destroys and recreates plugin instances on setState (a
        // file switch in the same pane) while the EditorView lives on, so
        // liveness belongs to this instance, never to the view.
        destroy() {
          this.destroyed = true;
          plugin.taskReqRestoreCheckboxInputs(this.view);
        }
      };
      return Prec.highest(
        ViewPlugin.fromClass(RequirementMarkPlugin, {
          decorations: (value) => value.decorations,
        }),
      );
    } catch (error) {
      return null;
    }
  }

  taskReqMarkShouldRebuild(update) {
    try {
      if (!update || typeof update !== "object") return false;
      if (update.docChanged || update.viewportChanged || update.selectionSet) return true;
      try {
        const refresh = ensureTaskTagMarksRefresh();
        for (const transaction of update.transactions || []) {
          const effects = transaction && transaction.effects;
          for (const effect of !effects ? [] : Array.isArray(effects) ? effects : [effects]) {
            if (effect && (effect === refresh || (refresh && typeof effect.is === "function" && effect.is(refresh)))) {
              return true;
            }
          }
        }
      } catch (error) {
        // Effect inspection is best-effort.
      }
      try {
        if (editorLivePreviewField && update.startState && update.state) {
          if (update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField)) return true;
        }
        if (editorInfoField && update.startState && update.state) {
          const before = update.startState.field(editorInfoField);
          const after = update.state.field(editorInfoField);
          const beforePath = before && before.file ? before.file.path : null;
          const afterPath = after && after.file ? after.file.path : null;
          if (beforePath !== afterPath) return true;
        }
      } catch (error) {
        // State fields are best-effort.
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  taskReqModelForDoc(doc) {
    try {
      if (!doc || (typeof doc !== "object" && typeof doc !== "function")) {
        return { rows: [], byLine: new Map() };
      }
      const cached = TASK_REQ_DOC_FORESTS.get(doc);
      if (cached && cached.byLine) return cached;
      const build = (facts) => {
        const source = facts && typeof facts.text === "function"
          ? facts.text()
          : typeof doc.toString === "function" ? doc.toString() : "";
        const rows = taskReqForest(source);
        return { rows, byLine: new Map(rows.map((row) => [row.lineIndex, row])) };
      };
      const model = typeof editorDocumentIndex === "function"
        ? editorDocumentIndex(doc, "taskReqForest", build)
        : build(null);
      if (model && model.byLine) TASK_REQ_DOC_FORESTS.set(doc, model);
      return model && model.byLine ? model : { rows: [], byLine: new Map() };
    } catch (error) {
      return { rows: [], byLine: new Map() };
    }
  }

  taskReqCarryModel(update) {
    try {
      const oldDoc = update && update.startState && update.startState.doc;
      const doc = update && update.state && update.state.doc;
      const changes = update && update.changes;
      if (!oldDoc || !doc || oldDoc === doc || !changes || typeof changes.iterChangedRanges !== "function") return false;
      const previous = TASK_REQ_DOC_FORESTS.get(oldDoc);
      if (!previous || !Array.isArray(previous.rows) || !previous.byLine) return false;
      const edits = new Map();
      let safe = true;
      let changed = false;
      const lineAt = (source, position) => {
        try {
          return typeof source.lineAt === "function" ? source.lineAt(position) : null;
        } catch (error) {
          return null;
        }
      };
      changes.iterChangedRanges((fromA, toA, fromB, toB) => {
        changed = true;
        if (!safe) return;
        if (typeof oldDoc.sliceString !== "function" || typeof doc.sliceString !== "function") {
          safe = false;
          return;
        }
        const removed = oldDoc.sliceString(fromA, toA);
        const inserted = doc.sliceString(fromB, toB);
        if (/[\r\n]/.test(removed) || /[\r\n]/.test(inserted)) {
          safe = false;
          return;
        }
        const before = lineAt(oldDoc, fromA);
        const after = lineAt(doc, fromB);
        if (!before || !after || before.number !== after.number ||
            taskReqLineGrammarClass(before.text) !== taskReqLineGrammarClass(after.text)) {
          safe = false;
          return;
        }
        edits.set(before.number - 1, { line: after.text });
      });
      if (!safe || !changed) return false;
      const rows = previous.rows.map((row) => {
        const edit = edits.get(row.lineIndex);
        if (edit) return taskReqRefreshLineRow(row, edit.line);
        const ownerEdit = edits.get(row.ownerLine - 1);
        if (ownerEdit && taskReqCarriesGlobalFilter((taskReqParseCheckbox((taskReqListItem(ownerEdit.line) || {}).body) || {}).rest)) {
          return { ...row, ownerText: ownerEdit.line, ownerName: taskReqOwnerName(ownerEdit.line) };
        }
        return row;
      });
      const model = { rows, byLine: new Map(rows.map((row) => [row.lineIndex, row])) };
      TASK_REQ_DOC_FORESTS.set(doc, model);
      return true;
    } catch (error) {
      return false;
    }
  }

  taskReqRowsForDoc(doc) {
    try {
      return this.taskReqModelForDoc(doc).rows;
    } catch (error) {
      return [];
    }
  }

  taskReqTooltip(row, rows) {
    try {
      if (!row) return "";
      const state = String(row.state || "pending");
      const flagged = state === "pending" && row.mark === "unknown";
      const stateLabel = flagged ? `Flagged [${row.markChar}]` : state.charAt(0).toUpperCase() + state.slice(1);
      let text = `${TASK_REQ_TOOLTIP_PREFIX} of “${row.ownerName || "Task"}” · ${stateLabel}`;
      if (row.depth >= 2) text += ` · level ${row.depth}`;
      if (state === "excluded" && Number.isInteger(row.excludedBy)) {
        const ancestor = (rows || []).find((candidate) => candidate.line === row.excludedBy);
        if (ancestor) text += ` · goes with “${reqBirthPeel(ancestor.text) || "requirement"}”`;
      }
      text += "\n" + TASK_REQ_TEACHING_COPY;
      if (state === "pending") text += "\nAlt+[ drop · Ctrl+Shift+T own task";
      if (state === "dropped") text += "\nAlt+] restore";
      return text.replace(/::/g, ":");
    } catch (error) {
      return TASK_REQ_TOOLTIP_PREFIX + "\n" + TASK_REQ_TEACHING_COPY;
    }
  }

  taskReqTypeAttrs(identity) {
    try {
      const attributes = {};
      const sink = {
        setAttribute: (name, value) => { attributes[name] = String(value); },
        removeAttribute: (name) => { delete attributes[name]; },
      };
      if (typeof applyTaskTagTypeAttrs === "function") {
        applyTaskTagTypeAttrs(sink, identity, this.inheritedTaskTypesEnabled === true);
      }
      return attributes;
    } catch (error) {
      return {};
    }
  }

  taskReqOwnerIdentity(row, path) {
    try {
      if (!row || typeof this.taskTagIdentityForLine !== "function") return null;
      return this.taskTagIdentityForLine(row.ownerText, path);
    } catch (error) {
      return null;
    }
  }

  taskReqSelectionTouchesMarker(selectionRanges, lineFrom, row) {
    try {
      const from = lineFrom + row.markerFrom;
      const to = lineFrom + row.markerTo;
      for (const selection of selectionRanges || []) {
        if (selection && selection.from <= to && selection.to >= from) return true;
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  buildTaskReqDecorations(view, options = {}) {
    try {
      if (
        !this.taskTagMarksEnabled ||
        !view ||
        !view.state ||
        !view.state.doc ||
        !Decoration ||
        typeof Decoration.line !== "function" ||
        !RangeSetBuilder ||
        !editorInfoField ||
        !editorLivePreviewField
      ) {
        return Decoration && Decoration.none ? Decoration.none : null;
      }
      let live = false;
      let info = null;
      try {
        live = view.state.field(editorLivePreviewField) === true;
        info = view.state.field(editorInfoField);
      } catch (error) {
        return Decoration.none;
      }
      const path = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      if (!live || !path) return Decoration.none;
      const doc = view.state.doc;
      if (!doc || typeof doc.lineAt !== "function") return Decoration.none;
      const model = this.taskReqModelForDoc(doc);
      const rows = model.rows;
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      if (!rows.length && !additions) return Decoration.none;
      const byLine = model.byLine;
      const selections = view.state.selection && view.state.selection.ranges || [];
      const builder = new RangeSetBuilder();
      const seen = new Set();
      const lines = editorLinesForDecorations(
        view,
        options && options.updateToken,
        options && Array.isArray(options.lineNumbers) ? options.lineNumbers : undefined,
      );
      for (const line of lines) {
        try {
          const row = byLine.get(line.number - 1);
          if (!row || seen.has(row.lineIndex)) continue;
          seen.add(row.lineIndex);
          if (this.taskReqSelectionTouchesMarker(selections, line.from, row)) continue;
          const tooltip = this.taskReqTooltip(row, rows);
          const identity = this.taskReqOwnerIdentity(row, path);
          const once = taskReqHasOnceTag(row);
          const attributes = {
            "data-bob-req": "true",
            "data-bob-req-depth": String(row.depth),
            "data-bob-req-state": row.state,
            "data-bob-req-once": once ? "true" : "false",
            "data-bob-req-label": once ? tooltip + " · once — stays on the closed row" : tooltip,
            "data-bob-req-notice": this.taskReqClickNotice(row, rows),
            ...this.taskReqTypeAttrs(identity),
          };
          const decoration = Decoration.line({ attributes });
          builder.add(line.from, line.from, decoration);
          const range = editorDecorationRange(decoration, line.from, line.from);
          if (range && additions) additions.push(range);
        } catch (error) {
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try {
        return Decoration.none;
      } catch (inner) {
        return null;
      }
    }
  }

  taskReqReadAttr(node, name) {
    try {
      return node && typeof node.getAttribute === "function" ? node.getAttribute(name) : null;
    } catch (error) {
      return null;
    }
  }

  taskReqSetAttr(node, name, value) {
    try {
      if (node && typeof node.setAttribute === "function") node.setAttribute(name, value);
    } catch (error) {
      // Attribute writes are best-effort.
    }
  }

  taskReqRestoreCheckboxInputs() {
    try {
      const views = arguments.length ? [arguments[0]] : Array.from(this.taskReqCheckboxesByView?.keys?.() || []);
      for (const view of views) {
        const inputs = this.taskReqCheckboxesByView && this.taskReqCheckboxesByView.get(view);
        for (const input of inputs || []) {
          const original = this.taskReqCheckboxOriginals && this.taskReqCheckboxOriginals.get(input);
          if (!original) continue;
          for (const [name, value] of Object.entries(original)) {
            if (value === null || value === undefined) {
              if (typeof input.removeAttribute === "function") input.removeAttribute(name);
            } else {
              this.taskReqSetAttr(input, name, value);
            }
          }
        }
        if (this.taskReqCheckboxesByView) this.taskReqCheckboxesByView.delete(view);
      }
    } catch (error) {
      // Teardown and state restoration are best-effort.
    }
  }

  taskReqScheduleCheckboxInputSync(view, owner = null) {
    try {
      const sync = () => {
        if (owner && owner.destroyed) return;
        this.taskReqAnnotateCheckboxInputs(view);
      };
      if (typeof queueMicrotask === "function") queueMicrotask(sync);
      else Promise.resolve().then(sync);
    } catch (error) {
      this.taskReqAnnotateCheckboxInputs(view);
    }
  }

  taskReqAnnotateCheckboxInputs(view) {
    try {
      this.taskReqRestoreCheckboxInputs(view);
      const root = view && view.dom;
      this.taskReqBindClickGuard(root && root.ownerDocument);
      if (!root || typeof root.querySelectorAll !== "function") return;
      const inputs = root.querySelectorAll(".HyperMD-task-line[data-bob-req] input.task-list-item-checkbox");
      const owned = new Set();
      for (const input of inputs || []) {
        const line = input.closest(".HyperMD-task-line[data-bob-req]");
        const label = this.taskReqReadAttr(line, "data-bob-req-label");
        if (!label) continue;
        this.taskReqCheckboxOriginals.set(input, {
          title: this.taskReqReadAttr(input, "title"),
          "aria-label": this.taskReqReadAttr(input, "aria-label"),
          "data-tooltip-position": this.taskReqReadAttr(input, "data-tooltip-position"),
          "aria-readonly": this.taskReqReadAttr(input, "aria-readonly"),
        });
        input.removeAttribute("title");
        line.removeAttribute("title");
        this.taskReqSetAttr(input, "aria-readonly", "true");
        this.taskReqSetAttr(input, "aria-label", label);
        this.taskReqSetAttr(input, "data-tooltip-position", "top");
        owned.add(input);
      }
      if (this.taskReqCheckboxesByView) this.taskReqCheckboxesByView.set(view, owned);
    } catch (error) {
      // Checkbox labels are best-effort; line attributes remain available.
    }
  }

  taskReqRenderedRows(root) {
    try {
      const rows = [];
      const stack = [root];
      while (stack.length) {
        const node = stack.pop();
        if (!node || node.nodeType !== 1) continue;
        const isTaskRow = String(node.tagName || node.nodeName || "").toUpperCase() === "LI" &&
          (node.classList && typeof node.classList.contains === "function"
            ? node.classList.contains("task-list-item")
            : String(node.className || "").split(/\s+/).includes("task-list-item"));
        if (isTaskRow) rows.push(node);
        const children = node.childNodes || [];
        for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
      }
      return rows;
    } catch (error) {
      return [];
    }
  }

  taskReqReadingSectionLine(li, info, lines) {
    try {
      if (!info || !Array.isArray(lines)) return null;
      const status = this.taskReqReadAttr(li, "data-task");
      if (status === null) return null;
      const raw = this.taskReqReadAttr(li, "data-line");
      const dataLine = Number(raw);
      if (!Number.isInteger(dataLine) || dataLine < 0) return null;
      const lineStart = Number.isInteger(info.lineStart) ? info.lineStart : 0;
      const lineEnd = Number.isInteger(info.lineEnd) ? info.lineEnd : lineStart + lines.length - 1;
      const fileLine = lineStart + dataLine;
      const index = lines.length === lineEnd - lineStart + 1 ? fileLine - lineStart : fileLine;
      const sourceLine = lines[index];
      const item = taskReqListItem(sourceLine);
      const checkbox = item && taskReqParseCheckbox(item.body);
      if (!checkbox || checkbox.mark !== (status === "" ? " " : String(status))) return null;
      return { sourceLine, lineIndex: index };
    } catch (error) {
      return null;
    }
  }

  taskReqClearRenderedRow(li) {
    try {
      for (const name of [
        "data-bob-req",
        "data-bob-req-depth",
        "data-bob-req-state",
        "data-bob-req-once",
        "data-bob-req-label",
        "data-bob-req-notice",
      ]) {
        if (li && typeof li.removeAttribute === "function") li.removeAttribute(name);
      }
      const original = this.taskReqRenderedOriginals && this.taskReqRenderedOriginals.get(li);
      if (original) {
        for (const [name, value] of Object.entries(original)) {
          if (value === null || value === undefined) li.removeAttribute(name);
          else li.setAttribute(name, value);
        }
        this.taskReqRenderedOriginals.delete(li);
      }
      const input = li && typeof li.querySelector === "function" ? li.querySelector("input.task-list-item-checkbox") : null;
      const inputOriginal = input && this.taskReqRenderedInputOriginals && this.taskReqRenderedInputOriginals.get(input);
      if (input && inputOriginal) {
        for (const [name, value] of Object.entries(inputOriginal)) {
          if (value === null || value === undefined) input.removeAttribute(name);
          else input.setAttribute(name, value);
        }
        this.taskReqRenderedInputOriginals.delete(input);
      }
    } catch (error) {
      // Clearing stale attributes is best-effort.
    }
  }

  renderTaskReqsIn(root, ctx) {
    try {
      if (!root) return;
      this.taskReqBindClickGuard(root.ownerDocument);
      if (!ctx || typeof ctx.getSectionInfo !== "function") {
        for (const li of this.taskReqRenderedRows(root)) this.taskReqClearRenderedRow(li);
        return;
      }
      const path = typeof ctx.sourcePath === "string" ? ctx.sourcePath : "";
      const sectionCache = new Map();
      for (const li of this.taskReqRenderedRows(root)) {
        this.taskReqClearRenderedRow(li);
        this.taskReqRenderedModels.delete(li);
        let info = null;
        try { info = ctx.getSectionInfo(li) || null; } catch (error) { info = null; }
        if (!info || typeof info.text !== "string") continue;
        const cacheKey = `${info.lineStart || 0}\0${info.lineEnd || ""}\0${info.text}`;
        let model = sectionCache.get(cacheKey);
        if (!model) {
          const lines = info.text.split(/\r?\n/);
          const rows = taskReqForest(info.text);
          model = { lines, rows, byLine: new Map(rows.map((row) => [row.lineIndex, row])) };
          sectionCache.set(cacheKey, model);
        }
        const mapped = this.taskReqReadingSectionLine(li, info, model.lines);
        if (!mapped) continue;
        const row = model.byLine.get(mapped.lineIndex);
        if (!row) continue;
        // Keep the source model even when marks are off, so notes opened in
        // native mode can be annotated immediately when the toggle turns on.
        this.taskReqRenderedModels.set(li, { row, rows: model.rows, path });
        if (this.taskTagMarksEnabled) this.taskReqApplyRenderedRow(li, row, model.rows, path);
      }
    } catch (error) {
      // A bad rendered row never breaks the post-processor.
    }
  }

  taskReqApplyRenderedRow(li, row, rows, path) {
    const tooltip = this.taskReqTooltip(row, rows);
    const identity = this.taskReqOwnerIdentity(row, path);
    const once = taskReqHasOnceTag(row);
    const label = once ? tooltip + " · once — stays on the closed row" : tooltip;
    this.taskReqRenderedOriginals.set(li, {
      title: this.taskReqReadAttr(li, "title"),
      "data-bob-req-once": this.taskReqReadAttr(li, "data-bob-req-once"),
      "data-bob-type": this.taskReqReadAttr(li, "data-bob-type"),
      "data-bob-type-hue": this.taskReqReadAttr(li, "data-bob-type-hue"),
      "data-bob-type-state": this.taskReqReadAttr(li, "data-bob-type-state"),
    });
    this.taskReqSetAttr(li, "data-bob-req", "true");
    this.taskReqSetAttr(li, "data-bob-req-depth", String(row.depth));
    this.taskReqSetAttr(li, "data-bob-req-state", row.state);
    this.taskReqSetAttr(li, "data-bob-req-once", once ? "true" : "false");
    this.taskReqSetAttr(li, "data-bob-req-label", label);
    li.removeAttribute("title");
    this.taskReqSetAttr(li, "data-bob-req-notice", this.taskReqClickNotice(row, rows));
    if (typeof applyTaskTagTypeAttrs === "function") {
      applyTaskTagTypeAttrs(li, identity, this.inheritedTaskTypesEnabled === true);
    }
    const input = li && typeof li.querySelector === "function" ? li.querySelector("input.task-list-item-checkbox") : null;
    if (input) {
      this.taskReqRenderedInputOriginals.set(input, {
        title: this.taskReqReadAttr(input, "title"),
        "aria-label": this.taskReqReadAttr(input, "aria-label"),
        "data-tooltip-position": this.taskReqReadAttr(input, "data-tooltip-position"),
        "aria-readonly": this.taskReqReadAttr(input, "aria-readonly"),
      });
      input.removeAttribute("title");
      this.taskReqSetAttr(input, "aria-readonly", "true");
      this.taskReqSetAttr(input, "aria-label", tooltip);
      this.taskReqSetAttr(input, "data-tooltip-position", "top");
    }
  }

  taskReqRefreshRenderedRows(enabled = this.taskTagMarksEnabled) {
    for (const doc of this.markGateDocuments()) {
      if (typeof doc.querySelectorAll !== "function") continue;
      for (const li of doc.querySelectorAll("li.task-list-item")) {
        this.taskReqClearRenderedRow(li);
        const model = this.taskReqRenderedModels && this.taskReqRenderedModels.get(li);
        if (enabled && model) this.taskReqApplyRenderedRow(li, model.row, model.rows, model.path);
      }
    }
  }

  taskReqClickNotice(row, rows) {
    const owner = row.ownerName || "Task";
    const ancestor = (rows || []).find((candidate) => candidate.line === row.excludedBy);
    const copy = {
      met: `Met with “${owner}”`,
      moot: `Moot — “${owner}” was cancelled`,
      dropped: "Dropped — Alt+] restores it",
      carried: "Carried — open the linked task",
      excluded: `Goes with “${ancestor && reqBirthPeel(ancestor.text) || "requirement"}”`,
    };
    return (copy[row.state] || `Requirements are met when “${owner}” closes — Ctrl+Enter on the task`).replace(/::/g, ":");
  }

  taskReqBindClickGuard(doc) {
    if (!doc || !this.taskReqClickDocs || this.taskReqClickDocs.has(doc) ||
        typeof this.registerDomEvent !== "function") return;
    this.taskReqClickDocs.add(doc);
    const handler = (event) => this.taskReqGuardClick(event);
    for (const type of ["pointerdown", "mousedown", "touchstart", "click"]) {
      this.registerDomEvent(doc, type, handler, { capture: true, passive: false });
    }
  }

  taskReqGuardClick(event) {
    if (!this.taskTagMarksEnabled || !event) return false;
    const input = event.target && typeof event.target.closest === "function" &&
      event.target.closest("input.task-list-item-checkbox");
    const row = input && input.closest('.HyperMD-task-line, li.task-list-item');
    if (!row || this.taskReqReadAttr(row, "data-bob-req") !== "true") return false;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    // Pointer/touch -> compatibility mouse -> click is one gesture, one Notice.
    // Click alone covers keyboard activation and accessibility-generated clicks.
    const previous = this.taskReqLastDown;
    const now = Date.now();
    const sameGesture = previous && previous.input === input && now - previous.time < 1000;
    if (!sameGesture) new Notice(this.taskReqReadAttr(row, "data-bob-req-notice"));
    this.taskReqLastDown = event.type === "click" ? null : { input, time: now };
    return true;
  }
}
