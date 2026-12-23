// --- Task TODO pills on links: Live Preview, chips, and refresh -------------
// `BobLedgerToolsTaskTodoLinksMixin`, installed in `310-install-methods.js`.
// A link to a task shows that task's TODO count after the link, by the rules
// that decide a status ring (bob-cli `docs/task-link-marks.md`), but whether
// or not rings or agent marks are on. Pomodoro ledger rows get a pill and no
// ring. Rows drawn as chips carry it inside each chip, from
// `taskTodoPaintChip`. Counts come from `264a-plugin-task-todos-store.js`;
// Reading view and Tasks query rows are in
// `285b-plugin-task-todo-links-reading.js`.

// After the agent robot (-1), and before a ring that opens the next link (0).
const TASK_TODO_LINK_SIDE = -0.5;
const TASK_TODO_LINK_CLASS = "is-link";
const TASK_TODO_LINK_PREFILTER = /#(?:\^|%5e)/i;
const TASK_TODO_TIP_ATTR = "data-bob-todo-tip";
const TASK_TODO_CHIP_REMOVE_CLASS = "bob-dep-chip-remove";
const TASK_TODO_CHIP_TITLE_RE = / · \d+ TODOs?$/;
const TASK_TODO_CHIP_LABEL_RE = /; \d+ TODOs?$/;

let taskTodoLinksRefresh = null;
function ensureTaskTodoLinksRefresh() {
  if (!taskTodoLinksRefresh && StateEffect && typeof StateEffect.define === "function") {
    taskTodoLinksRefresh = StateEffect.define();
  }
  return taskTodoLinksRefresh;
}

function taskTodoCountLabel(count) {
  return `${count} ${count === 1 ? "TODO" : "TODOs"}`;
}

// What a pill after a link says, or null. It is about another task, so it
// carries no ⚠, and the excerpts are only in the pointer tooltip.
function taskTodoLinkModel(record) {
  const model = taskTodoPillModel(record);
  return model && { text: `TODO ${record.count}`, tooltip: model.tooltip };
}

// The pill has no `aria-label`: its text is its accessible name, so a screen
// reader hears the count and not the other note's words.
function buildTaskTodoLinkPill(doc, model) {
  const host = doc.createElement("span");
  host.setAttribute("class", `${TASK_TODO_PILL_CLASS} ${TASK_TODO_LINK_CLASS}`);
  host.setAttribute("contenteditable", "false");
  paintTaskTodoLinkPill(host, model);
  return host;
}

function paintTaskTodoLinkPill(host, model) {
  if (host.getAttribute(TASK_TODO_TIP_ATTR) !== model.tooltip) {
    host.setAttribute(TASK_TODO_TIP_ATTR, model.tooltip);
  }
  if (host.textContent !== model.text) host.textContent = model.text;
}

let TaskTodoLinkWidget = null;
if (typeof WidgetType === "function") {
  TaskTodoLinkWidget = class extends WidgetType {
    // `open()` follows the link the pill belongs to; `linkKey` names it.
    constructor(model, linkKey, open) {
      super();
      this.model = model;
      this.linkKey = linkKey;
      this.open = open;
    }

    eq(other) {
      return (
        other instanceof TaskTodoLinkWidget &&
        other.linkKey === this.linkKey &&
        other.model.text === this.model.text &&
        other.model.tooltip === this.model.tooltip
      );
    }

    // A click puts the caret beside the pill, and a Mod+click follows the
    // link, like the ring and the off-clock chip.
    toDOM(view) {
      const doc = (view && view.dom && view.dom.ownerDocument) || document;
      const host = buildTaskTodoLinkPill(doc, this.model);
      host.addEventListener("mousedown", (event) => {
        if (event.button) return;
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) {
          this.open();
          return;
        }
        view.dispatch({ selection: { anchor: view.posAtDOM(host) } });
        view.focus();
      });
      return host;
    }

    ignoreEvent() {
      return true;
    }
  };
}

// Show `count` on a chip, in its tooltip and in its accessible label, or take
// it off again. Safe to repeat: Reading view draws a chip once and only the
// count changes later.
function taskTodoPaintChip(chip, count) {
  const nodes = Array.from(chip.childNodes || []);
  const find = (name) =>
    nodes.find((node) => node.nodeType === 1 && taskTodoHasClass(node, name)) || null;
  let pill = find(TASK_TODO_PILL_CLASS);
  if (count) {
    if (!pill) {
      pill = chip.ownerDocument.createElement("span");
      pill.setAttribute("class", `${TASK_TODO_PILL_CLASS} ${TASK_TODO_LINK_CLASS}`);
      pill.setAttribute("aria-hidden", "true");
      chip.insertBefore(pill, find(TASK_TODO_CHIP_REMOVE_CLASS));
    }
    if (pill.textContent !== `TODO ${count}`) pill.textContent = `TODO ${count}`;
  } else if (pill) {
    chip.removeChild(pill);
  }
  const suffix = (name, pattern, separator) => {
    const value = chip.getAttribute(name);
    if (!value) return;
    const next = value.replace(pattern, "") + (count ? separator + taskTodoCountLabel(count) : "");
    if (next !== value) chip.setAttribute(name, next);
  };
  suffix("title", TASK_TODO_CHIP_TITLE_RE, " · ");
  suffix("aria-label", TASK_TODO_CHIP_LABEL_RE, "; ");
}

function taskTodoHasClass(node, name) {
  return ` ${(node && node.nodeType === 1 && node.getAttribute("class")) || ""} `.includes(` ${name} `);
}

class BobLedgerToolsTaskTodoLinksMixin {
  setupTaskTodoLinks() {
    this.taskTodoLinksTimer = null;
    this.taskTodoLinksUnresolved = false;
    const extension = this.createTaskTodoLinkExtension();
    if (extension && typeof this.registerEditorExtension === "function") {
      this.registerEditorExtension(extension);
    }
    this.setupTaskTodoLinksReading();
    this.setupTaskTodoTips();
    if (typeof this.registerEvent !== "function") return;
    const { metadataCache, vault } = this.app;
    const refresh = () => this.scheduleTaskTodoLinksRefresh();
    // Counts announce themselves. These events change where a link leads.
    if (metadataCache && typeof metadataCache.on === "function") {
      this.registerEvent(metadataCache.on("resolved", () => {
        if (this.taskTodoLinksUnresolved) refresh();
      }));
    }
    if (vault && typeof vault.on === "function") {
      this.registerEvent(vault.on("rename", refresh));
      this.registerEvent(vault.on("delete", refresh));
    }
  }

  // --- The count of a link ----------------------------------------------------

  // The pill of a link from `sourcePath`, or null. `resolved` holds the
  // answers of one pass, so a link that repeats is looked up once.
  taskTodoLinkPill({ linkpath, blockId }, sourcePath, resolved) {
    if (!this.taskTodoMarksEnabled) return null;
    const key = `${sourcePath}\u0000${linkpath}\u0000${blockId}`;
    if (resolved.has(key)) return resolved.get(key);
    const path = this.taskLinkMarkResolvePath(linkpath, sourcePath);
    if (!path) this.taskTodoLinksUnresolved = true;
    const found = path ? this.taskTodoFind(path, { blockId }) : null;
    const model = found ? taskTodoLinkModel(found.record) : null;
    resolved.set(key, model);
    return model;
  }

  // Which lines carry pills after their links: those whose links qualify for
  // a ring, a ledger's Task Link rows, and the legacy Sub-projects rows, which
  // no chip renderer owns.
  taskTodoLinkLineQualifies(context, index, text) {
    return (
      context.eligible(index) ||
      context.ledger(index) ||
      (!context.inert(index) && taskTodoIsSubprojectsRow(text))
    );
  }

  // Mark each chip of a row's model with its task's count, for
  // `taskTodoPaintChip`. A chip knows its note, or only its link text.
  taskTodoMarkChips(model, sourcePath) {
    if (!model || !this.taskTodoMarksEnabled) return model;
    try {
      for (const chip of model.chips) {
        const target = this.taskTodoChipTarget(chip, sourcePath);
        const found = target ? this.taskTodoFind(target.path, target) : null;
        if (found && found.record.count) chip.todo = found.record.count;
      }
    } catch (error) {
      // A chip without its count is still a chip.
    }
    return model;
  }

  taskTodoChipTarget(chip, sourcePath) {
    if (!chip || !chip.blockId || !chip.linktext) return null;
    const linkpath = String(chip.linktext).split("#")[0];
    const path = chip.path || chip.resolvedPath || this.taskLinkMarkResolvePath(linkpath, sourcePath);
    return path ? { path, blockId: chip.blockId } : null;
  }

  // --- Live Preview -----------------------------------------------------------

  // Also the store's eyes: every editor is tracked here, on every toggle
  // setting, because its unsaved text answers for its note.
  createTaskTodoLinkExtension() {
    if (
      !ViewPlugin || !Decoration || !TaskTodoLinkWidget || !ensureTaskTodoLinksRefresh() ||
      !editorInfoField || !editorLivePreviewField || typeof Prec.highest !== "function"
    ) {
      return null;
    }
    const plugin = this;
    const build = (view, options) => plugin.buildTaskTodoLinkDecorations(view, options);
    const TaskTodoLinks = class {
      constructor(view) {
        this.view = view;
        plugin.trackTaskTodoView(view);
        this.decorations = build(view);
        this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
        this.syntaxTree = editorSyntaxTree(view, view.state);
      }

      update(update) {
        if (update.docChanged) plugin.taskTodoViewEdited(update.view);
        const refreshEffect = ensureTaskTodoLinksRefresh();
        if (
          !update.docChanged && !update.viewportChanged &&
          !editorUpdateNeedsFullRender(update, refreshEffect)
        ) {
          return;
        }
        this.decorations = updateIncrementalEditorDecorations(plugin, this.decorations, update, this, {
          build,
          selectionSensitive: false,
          // A fence or a heading far above can change which lines qualify.
          rebuildVisibleOnDocChange: true,
          refreshEffect,
        });
      }

      destroy() {
        plugin.untrackTaskTodoView(this.view);
      }
    };
    return Prec.highest(
      ViewPlugin.fromClass(TaskTodoLinks, { decorations: (value) => value.decorations }),
    );
  }

  buildTaskTodoLinkDecorations(view, options = {}) {
    try {
      const { state } = view;
      const path = taskTodoViewPath(view);
      if (!this.taskTodoMarksEnabled || !path || !state.field(editorLivePreviewField)) {
        return Decoration.none;
      }
      const ranges = [];
      const resolved = new Map();
      let model = null;
      for (const line of editorLinesForDecorations(view, options.updateToken, options.lineNumbers)) {
        if (!TASK_TODO_LINK_PREFILTER.test(line.text)) continue;
        model = model || this.taskLinkMarkDocModelFor(state.doc, path);
        const index = line.number - 1;
        if (!this.taskTodoLinkLineQualifies(model.ctx, index, line.text)) continue;
        for (const span of taskLinkMarkSpans(line.text, model.ctx.excluded(index))) {
          if (this.taskLinkMarkShouldSkipBankFlag(path, span, line.text)) continue;
          const pill = this.taskTodoLinkPill(span, path, resolved);
          if (!pill) continue;
          const linktext = `${span.linkpath}#^${span.blockId}`;
          const widget = new TaskTodoLinkWidget(pill, `${path}\u0000${linktext}`, () =>
            this.taskLinkMarkOpenLink(linktext, path),
          );
          ranges.push(
            Decoration.widget({ widget, side: TASK_TODO_LINK_SIDE }).range(line.from + span.end),
          );
        }
      }
      if (Array.isArray(options.additions)) options.additions.push(...ranges);
      return Decoration.set(ranges, true);
    } catch (error) {
      return Decoration.none;
    }
  }

  // --- Refresh ----------------------------------------------------------------

  refreshTaskTodoLinks() {
    if (!this.taskTodoViews) return;
    this.taskTodoLinksUnresolved = false;
    const effect = ensureTaskTodoLinksRefresh();
    for (const view of Array.from(this.taskTodoViews.keys())) {
      try {
        view.dispatch({ effects: effect.of(null) });
      } catch (error) {
        // A closing editor repaints when it opens again.
      }
    }
    this.sweepTaskTodoLinksReading();
    this.scheduleDependencyChipsRefresh();
  }

  scheduleTaskTodoLinksRefresh() {
    const lane = "task-todo-links";
    const refresh = () => this.refreshTaskTodoLinks();
    if (this.burstRefreshScheduleLane(lane, "taskTodoLinksTimer", refresh)) return;
    if (this.taskTodoLinksTimer !== null) return;
    this.taskTodoLinksTimer = this.taskTodoTimerHost().set(() => {
      this.taskTodoLinksTimer = null;
      this.burstRefreshRunLane(lane, refresh);
    }, 16);
  }

  // --- Pointer tooltip ----------------------------------------------------------

  setupTaskTodoTips() {
    if (typeof this.registerDomEvent !== "function") return;
    const watch = (doc) => {
      if (doc) this.registerDomEvent(doc, "mouseover", (event) => this.showTaskTodoTip(event));
    };
    if (typeof document !== "undefined") watch(document);
    const { workspace } = this.app;
    if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
      this.registerEvent(
        workspace.on("window-open", (win, opened) => watch(this.markGatePopoutDocument(win, opened))),
      );
    }
  }

  showTaskTodoTip(event) {
    try {
      const pill = event.target.closest(`[${TASK_TODO_TIP_ATTR}]`);
      const { display } = dateMarkTooltipFunctions();
      if (pill && display) display(pill, pill.getAttribute(TASK_TODO_TIP_ATTR), { placement: "top" });
    } catch (error) {
      // The pill still says how many there are.
    }
  }
}

// A legacy `**Sub-projects:**` row: managed, but drawn as plain links.
function taskTodoIsSubprojectsRow(text) {
  return /\*\*[ \t]*Sub-projects/.test(text) && taskLinkMarkIsManagedRowText(text);
}
