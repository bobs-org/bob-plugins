// --- Task link agent marks: Live Preview extension ----------------------
// `BobLedgerToolsTaskLinkAgentMarksMixin`, installed in
// `310-install-methods.js` after the agent-chips mixin. Owned by the
// `docs/agent-chips.md` task-link agent marks contract (dev-1d.1 phase
// `live`). The pure core lives in `149a-task-link-agent-marks.js`, the
// resolver in `284a-plugin-task-link-marks-resolve.js`, and the widget in
// `149-task-link-mark-live-model.js` (ring) plus `149a` (mark). Mirrors
// `284-plugin-task-link-marks.js` (setup, extension, toggle) with one
// coalesced refresh that rebuilds every Live Preview editor. Every method
// is synchronous and never throws.

// Lazy refresh effect: defined on first use so requiring the module never
// adds an eager `StateEffect.define()` call.
let taskLinkAgentMarksRefresh = null;
function ensureTaskLinkAgentMarksRefresh() {
  if (taskLinkAgentMarksRefresh) {
    return taskLinkAgentMarksRefresh;
  }
  try {
    if (StateEffect && typeof StateEffect.define === "function") {
      taskLinkAgentMarksRefresh = StateEffect.define();
    }
  } catch (error) {
    taskLinkAgentMarksRefresh = null;
  }
  return taskLinkAgentMarksRefresh;
}

const TASK_LINK_AGENT_MARK_SIDE = -1;
const TASK_LINK_AGENT_MARKS_LIVE_WINDOW_MS = 2 * 60 * 1000;
const TASK_LINK_AGENT_MARKS_TICK_NAME = "task-link-agent-marks";
const TASK_LINK_AGENT_MARK_LINE_PREFILTER = /#(?:\^|%5e)/i;

class BobLedgerToolsTaskLinkAgentMarksMixin {
  setupTaskLinkAgentMarks() {
    try {
      if (!(this.taskLinkAgentMarkViews instanceof Set)) {
        this.taskLinkAgentMarkViews = new Set();
      }
      if (!(this.taskLinkAgentMarkTargets instanceof Set)) {
        this.taskLinkAgentMarkTargets = new Set();
      }
      this.taskLinkAgentMarkViewStates = new WeakMap();
      this.taskLinkAgentMarksTimer = null;
      this.taskLinkAgentMarksLiveAt = 0;
      this.taskLinkAgentMarksAwaitingIndex = false;
      try {
        const extension = this.createTaskLinkAgentMarkExtension();
        if (extension && typeof this.registerEditorExtension === "function") {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview marks are best-effort.
      }
      try {
        this.setupTaskLinkAgentMarkListeners();
      } catch (error) {
        // Liveness is best-effort.
      }
      try {
        if (typeof this.subscribeMinuteTick === "function") {
          this.subscribeMinuteTick(
            TASK_LINK_AGENT_MARKS_TICK_NAME,
            () => this.refreshTaskLinkAgentMarks(),
            { eligible: () => this.taskLinkAgentMarksTickEligible() },
          );
        }
      } catch (error) {
        // The minute tick is best-effort.
      }
      try {
        if (typeof this.setupTaskLinkAgentMarksReading === "function") {
          this.setupTaskLinkAgentMarksReading();
        }
      } catch (error) {
        // Reading-view marks are best-effort.
      }
      try {
        if (typeof this.register === "function") {
          this.register(() => this.teardownTaskLinkAgentMarks());
        }
      } catch (error) {
        // Unload cleanup is best-effort.
      }
    } catch (error) {
      // Marks setup never throws.
    }
  }

  setupTaskLinkAgentMarkListeners() {
    try {
      if (typeof this.registerEvent !== "function") {
        return;
      }
      const schedule = () => this.scheduleTaskLinkAgentMarksRefresh();
      const cache = this.app && this.app.metadataCache;
      if (cache && typeof cache.on === "function") {
        this.registerEvent(cache.on("changed", schedule));
        this.registerEvent(cache.on("resolved", () => {
          if (this.taskLinkAgentMarksAwaitingIndex) {
            this.scheduleTaskLinkAgentMarksRefresh();
          }
        }));
      }
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.on === "function") {
        this.registerEvent(vault.on("rename", schedule));
        this.registerEvent(vault.on("delete", schedule));
      }
      const workspace = this.app && this.app.workspace;
      if (
        workspace &&
        typeof workspace.on === "function" &&
        typeof TODAY_RELOAD_EVENT === "string"
      ) {
        try {
          this.registerEvent(workspace.on(TODAY_RELOAD_EVENT, schedule));
        } catch (error) {
          // Tasks query reload is best-effort.
        }
      }
    } catch (error) {
      // Liveness is best-effort.
    }
  }

  taskLinkAgentMarksAvailable() {
    try {
      return Boolean(
        ViewPlugin &&
          Decoration &&
          WidgetType &&
          StateEffect &&
          typeof StateEffect.define === "function" &&
          RangeSetBuilder &&
          editorInfoField &&
          editorLivePreviewField &&
          TaskLinkAgentMarkWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createTaskLinkAgentMarkExtension() {
    try {
      if (!this.taskLinkAgentMarksAvailable()) {
        return null;
      }
      if (!ViewPlugin || typeof ViewPlugin.fromClass !== "function" || typeof Prec.highest !== "function") {
        return null;
      }
      const plugin = this;
      const MarkPluginClass = class {
        constructor(view) {
          this.view = view;
          this.visibleSpans = editorVisibleLineSpans(view.state.doc, view.visibleRanges);
          try {
            plugin.taskLinkAgentMarkViews.add(view);
          } catch (error) {
            // View tracking is best-effort.
          }
          try {
            this.decorations = plugin.buildTaskLinkAgentMarkDecorations(view, "init");
          } catch (error) {
            try {
              this.decorations = Decoration.none;
            } catch (inner) {
              this.decorations = null;
            }
          }
        }

        update(u) {
          try {
            const reason = plugin.taskLinkAgentMarkRebuildReason(u);
            if (reason) {
              if (!u.view || !u.view.state || !u.view.state.doc || typeof u.view.state.doc.lineAt !== "function") {
                this.decorations = plugin.buildTaskLinkAgentMarkDecorations(u.view, reason);
                return;
              }
              const force = reason !== "viewport" && !u.docChanged;
              const plan = editorDecorationUpdatePlan(u, this.visibleSpans, {
                selectionSensitive: false,
                fullOnDocChange: true,
                full: force,
              });
              if (!plan) {
                this.decorations = plugin.buildTaskLinkAgentMarkDecorations(u.view, reason);
                this.visibleSpans = editorVisibleLineSpans(u.view.state.doc, u.view.visibleRanges);
                return;
              }
              const additions = plugin.buildTaskLinkAgentMarkDecorations(u.view, reason, plan.lineNumbers);
              this.decorations = editorMapAndReplaceDecorationSet(
                this.decorations, plan.changes, plan.replacementSpans, additions, plan.doc.length, Boolean(u.docChanged),
              );
              this.visibleSpans = plan.currentSpans;
            }
          } catch (error) {
            // Keep previous decorations on failure.
          }
        }

        destroy() {
          try {
            plugin.taskLinkAgentMarkViews.delete(this.view);
          } catch (error) {
            // View tracking is best-effort.
          }
        }
      };
      return Prec.highest(
        ViewPlugin.fromClass(MarkPluginClass, {
          decorations: (value) => value.decorations,
        }),
      );
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarkRebuildReason(u) {
    try {
      if (!u || typeof u !== "object") {
        return null;
      }
      try {
        const refresh = ensureTaskLinkAgentMarksRefresh();
        for (const transaction of u.transactions || []) {
          const effects = transaction && transaction.effects !== undefined ? transaction.effects : null;
          if (!effects) {
            continue;
          }
          for (const effect of Array.isArray(effects) ? effects : [effects]) {
            try {
              if (effect && (effect === refresh || (refresh && typeof effect.is === "function" && effect.is(refresh)))) {
                return "refresh";
              }
            } catch (error) {
              continue;
            }
          }
        }
      } catch (error) {
        // Effect scan is best-effort.
      }
      if (u.docChanged) {
        return "doc";
      }
      try {
        if (editorLivePreviewField && u.startState && u.state) {
          let before = null;
          let after = null;
          try {
            before = u.startState.field(editorLivePreviewField);
          } catch (error) {
            before = null;
          }
          try {
            after = u.state.field(editorLivePreviewField);
          } catch (error) {
            after = null;
          }
          if (before !== after) {
            return "mode";
          }
        }
        if (editorInfoField && u.startState && u.state) {
          const pathOf = (state) => {
            try {
              const info = state.field(editorInfoField);
              return info && info.file ? info.file.path : null;
            } catch (error) {
              return null;
            }
          };
          if (pathOf(u.startState) !== pathOf(u.state)) {
            return "mode";
          }
        }
      } catch (error) {
        // Field comparison is best-effort.
      }
      return u.viewportChanged ? "viewport" : null;
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarksNow() {
    try {
      if (typeof this.agentChipsNow === "function") {
        const now = this.agentChipsNow();
        if (now instanceof Date) {
          return now;
        }
      }
    } catch (error) {
      // Fall through to the wall clock.
    }
    return new Date();
  }

  // The minute tick only repaints while a live or checking mark was painted
  // recently.
  taskLinkAgentMarksTickEligible() {
    try {
      if (!this.agentChipsEnabled) {
        return false;
      }
      const last = Number(this.taskLinkAgentMarksLiveAt) || 0;
      if (!last) {
        return false;
      }
      const now = this.taskLinkAgentMarksNow();
      const stamp = now instanceof Date ? now.getTime() : Date.now();
      return stamp - last <= TASK_LINK_AGENT_MARKS_LIVE_WINDOW_MS;
    } catch (error) {
      return false;
    }
  }

  taskLinkAgentMarksNoteModel(model) {
    try {
      if (!model) {
        return;
      }
      if (model.tone === "live" || model.tone === "checking") {
        this.taskLinkAgentMarksLiveAt = Date.now();
      }
    } catch (error) {
      // Liveness bookkeeping is best-effort.
    }
  }

  taskLinkAgentMarkOpenLink(linktext, sourcePath) {
    try {
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        const opened = workspace.openLinkText(String(linktext || ""), String(sourcePath || ""), "tab");
        if (opened && typeof opened.catch === "function") {
          opened.catch(() => {});
        }
      }
    } catch (error) {
      // Opening is best-effort.
    }
  }

  taskLinkAgentMarkEditorOpener() {
    if (typeof this.taskLinkAgentMarkEditorOpenFn !== "function") {
      this.taskLinkAgentMarkEditorOpenFn = (view, dom, event) =>
        this.openTaskLinkAgentMarkFromEditor(view, dom, event);
    }
    return this.taskLinkAgentMarkEditorOpenFn;
  }

  // Re-resolve the mark under `dom` at activation time, so a reused widget
  // never opens a stale run. A mark that is no longer armed does nothing.
  openTaskLinkAgentMarkFromEditor(view, dom, event) {
    try {
      if (event && event.type === "click") {
        const button = event.button;
        if (button !== undefined && button !== null && button !== 0) {
          return null;
        }
      }
      if (!view || !view.state || typeof view.posAtDOM !== "function") {
        return null;
      }
      let pos = null;
      try {
        pos = view.posAtDOM(dom);
      } catch (error) {
        pos = null;
      }
      if (typeof pos !== "number") {
        return null;
      }
      const doc = view.state.doc;
      if (!doc || typeof doc.lineAt !== "function") {
        return null;
      }
      const line = doc.lineAt(pos);
      const offset = pos - line.from;
      let sourcePath = "";
      let liveDoc = null;
      try {
        const info = editorInfoField ? view.state.field(editorInfoField) : null;
        sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      } catch (error) {
        sourcePath = "";
      }
      if (!sourcePath) {
        return null;
      }
      try {
        liveDoc = typeof this.taskLinkMarkDocModelFor === "function"
          ? this.taskLinkMarkDocModelFor(doc, sourcePath)
          : taskLinkMarkLiveDocModel(doc.toString(), sourcePath);
      } catch (error) {
        liveDoc = null;
      }
      let lineIndex = -1;
      try {
        lineIndex = liveDoc ? taskLinkMarkLineIndexAt(liveDoc, pos) : -1;
      } catch (error) {
        lineIndex = -1;
      }
      let excluded = null;
      try {
        excluded = liveDoc && liveDoc.ctx && typeof liveDoc.ctx.excluded === "function"
          ? liveDoc.ctx.excluded(lineIndex)
          : null;
      } catch (error) {
        excluded = null;
      }
      let spans = [];
      try {
        spans = taskLinkMarkSpans(line.text, excluded);
      } catch (error) {
        spans = [];
      }
      if (!spans.length) {
        return null;
      }
      const span = spans.find((entry) => entry.end === offset)
        || spans.filter((entry) => entry.end <= offset).pop()
        || null;
      if (!span) {
        return null;
      }
      let hit = null;
      try {
        hit = typeof this.taskLinkAgentTargetResolve === "function"
          ? this.taskLinkAgentTargetResolve({
            linkpath: span.linkpath,
            blockId: span.blockId,
            sourcePath,
            liveDoc,
          })
          : null;
      } catch (error) {
        hit = null;
      }
      if (!hit) {
        return null;
      }
      const memo = new Map();
      const agents = [];
      for (const token of Array.isArray(hit.agents) ? hit.agents : []) {
        try {
          const facts = typeof this.agentNoteFacts === "function"
            ? this.agentNoteFacts(token.pathPart, hit.targetPath, memo)
            : null;
          agents.push({ token, facts });
        } catch (error) {
          continue;
        }
      }
      let mark = null;
      try {
        mark = taskLinkAgentMarkModel({ agents, now: this.taskLinkAgentMarksNow(), clickPolicy: "every_run" });
      } catch (error) {
        mark = null;
      }
      if (!mark || !mark.armed) {
        return null;
      }
      let isMac = false;
      try {
        isMac = Boolean(Platform && Platform.isMacOS);
      } catch (error) {
        isMac = false;
      }
      if (event && event.type === "click" && typeof todayMarkModifierPressed === "function") {
        try {
          if (todayMarkModifierPressed(event, isMac)) {
            this.taskLinkAgentMarkOpenLink(mark.agent.pathPart, hit.targetPath);
            return mark;
          }
        } catch (error) {
          // Fall through to the card.
        }
        try {
          if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
            return null;
          }
        } catch (error) {
          // A click without modifier state still opens.
        }
      }
      try {
        if (typeof this.openAgentCard === "function") {
          return this.openAgentCard({
            pathPart: mark.agent.pathPart,
            stem: mark.agent.stem,
            sourcePath: hit.targetPath,
            lineText: hit.lineText,
          });
        }
      } catch (error) {
        return null;
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  // Fallback target for the Open agent card command: the armed mark under
  // the caret, else the first armed mark on the line. Returns an
  // `openAgentCard` request or null. Never throws.
  taskLinkAgentMarkFallbackTarget(sourcePath, lineText, ch) {
    try {
      const text = String(lineText || "");
      if (text === "" || text.indexOf("#^") === -1 && text.toLowerCase().indexOf("#%5e") === -1) {
        return null;
      }
      if (typeof this.agentChipsEnabled === "boolean" && !this.agentChipsEnabled) {
        return null;
      }
      let spans = [];
      try {
        spans = taskLinkMarkSpans(text);
      } catch (error) {
        spans = [];
      }
      if (!spans.length) {
        return null;
      }
      const at = Number(ch);
      const ordered = spans.slice();
      let preferred = null;
      if (Number.isFinite(at)) {
        preferred = ordered.find((span) => at >= span.at && at <= span.end) || null;
      }
      const candidates = preferred ? [preferred, ...ordered.filter((span) => span !== preferred)] : ordered;
      const memo = new Map();
      const now = this.taskLinkAgentMarksNow();
      for (const span of candidates) {
        try {
          if (typeof this.taskLinkMarkShouldSkipBankFlag === "function" &&
            this.taskLinkMarkShouldSkipBankFlag(sourcePath, span, text)) {
            continue;
          }
          const hit = typeof this.taskLinkAgentTargetResolve === "function"
            ? this.taskLinkAgentTargetResolve({ linkpath: span.linkpath, blockId: span.blockId, sourcePath })
            : null;
          if (!hit) {
            continue;
          }
          const agents = [];
          for (const token of Array.isArray(hit.agents) ? hit.agents : []) {
            try {
              const facts = typeof this.agentNoteFacts === "function"
                ? this.agentNoteFacts(token.pathPart, hit.targetPath, memo)
                : null;
              agents.push({ token, facts });
            } catch (error) {
              continue;
            }
          }
          const mark = taskLinkAgentMarkModel({ agents, now, clickPolicy: "every_run" });
          if (mark && mark.armed) {
            return {
              pathPart: mark.agent.pathPart,
              stem: mark.agent.stem,
              sourcePath: hit.targetPath,
              lineText: hit.lineText,
            };
          }
        } catch (error) {
          continue;
        }
      }
      return null;
    } catch (error) {
      return null;
    }
  }

  buildTaskLinkAgentMarkDecorations(view, reason, requestedLineNumbers) {
    try {
      if (this.agentChipsEnabled === false) {
        return Decoration.none;
      }
      if (!Decoration || !RangeSetBuilder || !TaskLinkAgentMarkWidget || !editorInfoField || !editorLivePreviewField) {
        return Decoration.none;
      }
      let live = null;
      try {
        live = view.state.field(editorLivePreviewField);
      } catch (error) {
        return Decoration.none;
      }
      if (!live) {
        return Decoration.none;
      }
      let filePath = null;
      try {
        const info = view.state.field(editorInfoField);
        filePath = info && info.file && typeof info.file.path === "string" ? info.file.path : null;
      } catch (error) {
        return Decoration.none;
      }
      if (!filePath) {
        return Decoration.none;
      }
      const doc = view.state.doc;
      if (!doc || typeof doc.toString !== "function") {
        return Decoration.none;
      }
      const lineFacts = editorVisibleLineFacts(view, view.state, requestedLineNumbers);
      let model = null;
      try {
        model = typeof this.taskLinkMarkDocModelFor === "function"
          ? this.taskLinkMarkDocModelFor(doc, filePath)
          : taskLinkMarkLiveDocModel(doc.toString(), filePath);
      } catch (error) {
        return Decoration.none;
      }
      if (!model) {
        return Decoration.none;
      }
      if (!(this.taskLinkAgentMarkTargets instanceof Set)) {
        this.taskLinkAgentMarkTargets = new Set();
      }
      const now = this.taskLinkAgentMarksNow();
      const agentMemo = new Map();
      const resolved = new Map();
      const open = typeof this.taskLinkAgentMarkEditorOpener === "function"
        ? this.taskLinkAgentMarkEditorOpener()
        : null;
      const entryFor = (span) => {
        const memoKey = filePath + " " + span.linkpath + " " + span.blockId;
        if (resolved.has(memoKey)) {
          return resolved.get(memoKey);
        }
        let hit = null;
        try {
          hit = typeof this.taskLinkAgentTargetResolve === "function"
            ? this.taskLinkAgentTargetResolve({
              linkpath: span.linkpath,
              blockId: span.blockId,
              sourcePath: filePath,
              liveDoc: model,
            })
            : null;
        } catch (error) {
          hit = null;
        }
        if (!hit) {
          try {
            this.taskLinkAgentMarksAwaitingIndex = true;
          } catch (error) {
            // Awaiting bookkeeping is best-effort.
          }
          resolved.set(memoKey, null);
          return null;
        }
        const agents = [];
        let waited = false;
        for (const token of Array.isArray(hit.agents) ? hit.agents : []) {
          try {
            const facts = typeof this.agentNoteFacts === "function"
              ? this.agentNoteFacts(token.pathPart, hit.targetPath, agentMemo)
              : null;
            if (!facts || facts.unindexed === true) {
              waited = true;
            }
            agents.push({ token, facts });
          } catch (error) {
            continue;
          }
        }
        let mark = null;
        try {
          mark = taskLinkAgentMarkModel({ agents, now, clickPolicy: "every_run" });
        } catch (error) {
          mark = null;
        }
        if (waited) {
          try {
            this.taskLinkAgentMarksAwaitingIndex = true;
          } catch (error) {
            // Best-effort.
          }
        }
        if (!mark) {
          resolved.set(memoKey, null);
          return null;
        }
        try {
          this.taskLinkAgentMarksNoteModel(mark);
        } catch (error) {
          // Liveness bookkeeping is best-effort.
        }
        try {
          this.taskLinkAgentMarkTargets.add(hit.targetPath);
        } catch (error) {
          // Target tracking is best-effort.
        }
        const entry = { hit, mark };
        resolved.set(memoKey, entry);
        return entry;
      };
      const builder = new RangeSetBuilder();
      const visibleLines = [];
      if (lineFacts && typeof doc.lineAt === "function") {
        for (const line of lineFacts.lines) visibleLines.push({ index: line.number - 1, text: line.text, from: line.from });
      } else {
        const wanted = Array.isArray(requestedLineNumbers) ? new Set(requestedLineNumbers) : null;
        const ranges = Array.isArray(view.visibleRanges)
          ? view.visibleRanges.slice().sort((a, b) => a.from - b.from)
          : [];
        const seen = new Set();
        let lastLine = -1;
        for (const range of ranges) {
          if (!range || typeof range.from !== "number" || typeof range.to !== "number") continue;
          const first = Math.max(taskLinkMarkLineIndexAt(model, range.from), lastLine + 1);
          const last = taskLinkMarkLineIndexAt(model, range.to);
          for (let index = first; index <= last && index < model.lines.length; index += 1) {
            lastLine = index;
            if (wanted && !wanted.has(index + 1)) continue;
            if (seen.has(index)) continue;
            seen.add(index);
            visibleLines.push({ index, text: model.lines[index], from: model.starts[index] });
          }
        }
      }
      for (const line of visibleLines) {
        const index = line.index;
        try {
          const text = line.text;
          if (!TASK_LINK_AGENT_MARK_LINE_PREFILTER.test(text)) {
            continue;
          }
          const eligible = model.ctx.eligible(index);
          const ledger = model.ctx.ledger(index);
          if (!eligible && !ledger) {
            continue;
          }
          let spans = [];
          try {
            spans = taskLinkMarkSpans(text, model.ctx.excluded(index));
          } catch (error) {
            spans = [];
          }
          if (!spans.length) {
            continue;
          }
          for (const span of spans) {
            try {
              if (typeof this.taskLinkMarkShouldSkipBankFlag === "function" &&
                this.taskLinkMarkShouldSkipBankFlag(filePath, span, text)) {
                continue;
              }
              const entry = entryFor(span);
              if (!entry) {
                continue;
              }
              const pos = line.from + span.end;
              builder.add(
                pos,
                pos,
                Decoration.widget({
                  widget: new TaskLinkAgentMarkWidget(entry.mark, open),
                  side: TASK_LINK_AGENT_MARK_SIDE,
                }),
              );
            } catch (error) {
              continue;
            }
          }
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

  taskLinkAgentMarkEditorViews() {
    const views = new Set();
    try {
      if (this.taskLinkAgentMarkViews instanceof Set) {
        this.taskLinkAgentMarkViews.forEach((view) => views.add(view));
      }
    } catch (error) {
      // Tracked views are best-effort.
    }
    try {
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
          if (cm) {
            views.add(cm);
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Leaf enumeration is best-effort.
    }
    return views;
  }

  refreshTaskLinkAgentMarkEditors() {
    try {
      const refresh = ensureTaskLinkAgentMarksRefresh();
      if (!refresh) {
        return;
      }
      for (const view of this.taskLinkAgentMarkEditorViews()) {
        try {
          if (view && typeof view.dispatch === "function") {
            view.dispatch({ effects: refresh.of(null) });
          }
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh never throws.
    }
  }

  refreshTaskLinkAgentMarks() {
    try {
      this.taskLinkAgentMarksAwaitingIndex = false;
      this.refreshTaskLinkAgentMarkEditors();
      try {
        if (typeof this.sweepTaskLinkAgentMarksReading === "function") {
          this.sweepTaskLinkAgentMarksReading();
        }
      } catch (error) {
        // Reading sweep is best-effort.
      }
    } catch (error) {
      // Refresh is best-effort.
    }
  }

  taskLinkAgentMarksTimerHost() {
    const injected = this.taskLinkAgentMarksTimers;
    if (injected && typeof injected.set === "function" && typeof injected.clear === "function") {
      return injected;
    }
    const host = typeof window !== "undefined" && typeof window.setTimeout === "function" ? window : null;
    return {
      set: (fn, ms) => (host ? host.setTimeout(fn, ms) : setTimeout(fn, ms)),
      clear: (handle) => (host ? host.clearTimeout(handle) : clearTimeout(handle)),
    };
  }

  scheduleTaskLinkAgentMarksRefresh(options = {}) {
    try {
      const refresh = () => this.refreshTaskLinkAgentMarks();
      const deferred = typeof this.burstRefreshScheduleLane === "function"
        ? this.burstRefreshScheduleLane("task-link-agent-marks", "taskLinkAgentMarksTimer", refresh, options)
        : null;
      if (deferred) return;
      if (this.taskLinkAgentMarksTimer !== null && this.taskLinkAgentMarksTimer !== undefined) {
        return;
      }
      this.taskLinkAgentMarksTimer = this.taskLinkAgentMarksTimerHost().set(() => {
        this.taskLinkAgentMarksTimer = null;
        if (typeof this.burstRefreshRunLane === "function") {
          this.burstRefreshRunLane("task-link-agent-marks", refresh);
        } else {
          refresh();
        }
      }, 120);
    } catch (error) {
      this.taskLinkAgentMarksTimer = null;
    }
  }

  cancelTaskLinkAgentMarksRefresh() {
    try {
      if (this.taskLinkAgentMarksTimer !== null && this.taskLinkAgentMarksTimer !== undefined) {
        this.taskLinkAgentMarksTimerHost().clear(this.taskLinkAgentMarksTimer);
      }
    } catch (error) {
      // Cancelling is best-effort.
    }
    this.taskLinkAgentMarksTimer = null;
  }

  teardownTaskLinkAgentMarks() {
    try {
      this.cancelTaskLinkAgentMarksRefresh();
    } catch (error) {
      // Best-effort.
    }
    try {
      if (typeof this.unsubscribeMinuteTick === "function") {
        this.unsubscribeMinuteTick(TASK_LINK_AGENT_MARKS_TICK_NAME);
      }
    } catch (error) {
      // Best-effort.
    }
    if (this.taskLinkAgentMarkViews instanceof Set) {
      this.taskLinkAgentMarkViews.clear();
    }
    this.taskLinkAgentMarksLiveAt = 0;
    this.taskLinkAgentMarksAwaitingIndex = false;
  }
}
