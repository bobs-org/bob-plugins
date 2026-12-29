// --- Agent chips: Live Preview, toggle, liveness, and agent-note lookup ----
// `BobLedgerToolsAgentChipsMixin`, installed in `310-install-methods.js`.
// A chip after each `[[agents/<YYYY>/<stem>|🤖 …]]` link reads the agent
// note's frontmatter through the metadata cache, and a mark over the alias's
// `🤖` lets CSS show a monochrome stroke glyph at rest and the emoji again on
// the caret line. Display-only: no subprocess, no vault write. The pure core
// lives in `142m-agent-chips.js`; Reading view in `271k`; a dispatch chip
// opens the view-only Agent Card (`271l`).

// A running chip keeps the minute tick subscribed for this long after it was
// last painted; each tick repaints it, so a visible running chip renews it.
const AGENT_CHIPS_LIVE_WINDOW_MS = 2 * 60 * 1000;
const AGENT_CHIPS_TICK_NAME = "agent-chips";

let agentChipsRefreshEffect = null;
function ensureAgentChipsRefresh() {
  if (agentChipsRefreshEffect) return agentChipsRefreshEffect;
  try {
    if (StateEffect && typeof StateEffect.define === "function") {
      agentChipsRefreshEffect = StateEffect.define();
    }
  } catch (error) {
    agentChipsRefreshEffect = null;
  }
  return agentChipsRefreshEffect;
}

// True for a vault path (or file) inside the agents folder.
function agentChipsRelevantPath(file) {
  try {
    const path = typeof file === "string" ? file : String(file && file.path || "");
    return /^agents\//i.test(path);
  } catch (error) {
    return false;
  }
}

class BobLedgerToolsAgentChipsMixin {
  setupAgentChips() {
    try {
      if (typeof this.agentChipsEnabled !== "boolean") this.agentChipsEnabled = true;
      if (!(this.agentChipsReadingViews instanceof Map)) this.agentChipsReadingViews = new Map();
      this.agentChipsLiveAt = 0;
      this.agentChipsAwaitingIndex = false;
      this.applyMarkGateClass(AGENT_CHIP_GATE_CLASS, this.agentChipsEnabled);
      this.registerMarkGatePopoutSync(AGENT_CHIP_GATE_CLASS, () => this.agentChipsEnabled);
      try {
        if (typeof this.addCommand === "function") {
          this.addCommand({
            id: "toggle-agent-chips",
            name: "Toggle agent chips",
            callback: () => this.toggleAgentChips(),
          });
        }
      } catch (error) {
        // The toggle is best-effort.
      }
      try {
        if (typeof this.setupAgentCard === "function") this.setupAgentCard();
      } catch (error) {
        // The Agent Card is best-effort.
      }
      try {
        if (typeof this.setupAgentGateway === "function") this.setupAgentGateway();
      } catch (error) {
        // Gateway pairing commands are best-effort.
      }
      try {
        const extension = this.createAgentChipsExtension();
        if (extension && typeof this.registerEditorExtension === "function") {
          this.registerEditorExtension(extension);
        }
      } catch (error) {
        // Live Preview is best-effort.
      }
      try {
        if (typeof this.setupAgentChipsReading === "function") this.setupAgentChipsReading();
      } catch (error) {
        // Reading view is best-effort.
      }
      this.setupAgentChipListeners();
      if (typeof this.register === "function") this.register(() => this.teardownAgentChips());
    } catch (error) {
      // Display-only setup never blocks plugin startup.
    }
  }

  setupAgentChipListeners() {
    try {
      const register = typeof this.registerEvent === "function";
      const metadataCache = this.app && this.app.metadataCache;
      if (register && metadataCache && typeof metadataCache.on === "function") {
        // Only agent-note changes repaint; `resolved` fires after every save,
        // so it repaints only while a chip is waiting for its note's index.
        this.registerEvent(metadataCache.on("changed", (file) => {
          if (agentChipsRelevantPath(file)) this.scheduleAgentChipsRefresh();
        }));
        this.registerEvent(metadataCache.on("resolved", () => {
          if (this.agentChipsAwaitingIndex) this.scheduleAgentChipsRefresh();
        }));
      }
      const vault = this.app && this.app.vault;
      if (register && vault && typeof vault.on === "function") {
        for (const event of ["delete", "rename"]) {
          this.registerEvent(vault.on(event, (file, oldPath) => {
            if (agentChipsRelevantPath(file) || agentChipsRelevantPath(oldPath)) {
              this.scheduleAgentChipsRefresh();
            }
          }));
        }
      }
      if (typeof this.subscribeMinuteTick === "function") {
        this.subscribeMinuteTick(AGENT_CHIPS_TICK_NAME, () => this.refreshAgentChips(), {
          eligible: () => this.agentChipsTickEligible(),
        });
      }
    } catch (error) {
      // Liveness listeners are best-effort.
    }
  }

  // The minute tick only repaints while a running chip was painted recently.
  agentChipsTickEligible(now) {
    try {
      if (!this.agentChipsEnabled) return false;
      const last = Number(this.agentChipsLiveAt) || 0;
      if (!last) return false;
      const stamp = now instanceof Date ? now.getTime() : Date.now();
      return stamp - last <= AGENT_CHIPS_LIVE_WINDOW_MS;
    } catch (error) {
      return false;
    }
  }

  agentChipsNow() {
    try {
      if (typeof this.minuteTickerClockNow === "function") return this.minuteTickerClockNow();
    } catch (error) {
      // Fall through to the wall clock.
    }
    return new Date();
  }

  // Remember what a painted model implies for liveness: a running chip keeps
  // the minute tick eligible; a missing or unindexed note waits on `resolved`.
  agentChipsNoteModel(model) {
    try {
      if (!model) return;
      if (model.state === "running") this.agentChipsLiveAt = Date.now();
      if (model.neutral === "missing" || model.neutral === "unindexed") this.agentChipsAwaitingIndex = true;
    } catch (error) {
      // Liveness bookkeeping is best-effort.
    }
  }

  // The configured machines, read once per build when a `memo` is given.
  agentMachines(memo) {
    try {
      const key = "\u0000machines";
      if (memo instanceof Map && memo.has(key)) return memo.get(key);
      const machines = agentMachinesLive();
      if (memo instanceof Map) memo.set(key, machines);
      return machines;
    } catch (error) {
      return null;
    }
  }

  // Agent-note facts for one link, read from the metadata cache only. Null
  // means the link resolves to no file; `{ unindexed: true }` means the file
  // has no cache entry yet. `memo` (a Map) dedupes repeated links per build.
  agentNoteFacts(pathPart, sourcePath, memo) {
    try {
      const key = String(pathPart || "") + "\u0000" + String(sourcePath || "");
      if (memo instanceof Map && memo.has(key)) return memo.get(key);
      let facts = null;
      const metadataCache = this.app && this.app.metadataCache;
      if (
        metadataCache &&
        typeof metadataCache.getFirstLinkpathDest === "function" &&
        typeof metadataCache.getFileCache === "function"
      ) {
        const file = pathPart
          ? metadataCache.getFirstLinkpathDest(String(pathPart), String(sourcePath || ""))
          : null;
        if (file) {
          const cache = metadataCache.getFileCache(file);
          facts = cache
            ? agentFactsWithMachine(agentNoteFactsFromFrontmatter(cache.frontmatter), this.agentMachines(memo)) ||
              Object.freeze({ damaged: true })
            : Object.freeze({ unindexed: true });
        }
      }
      if (memo instanceof Map) memo.set(key, facts);
      return facts;
    } catch (error) {
      return null;
    }
  }

  agentChipModelFor(token, sourcePath, now, memo) {
    try {
      const facts = this.agentNoteFacts(token && token.pathPart, sourcePath, memo);
      const model = agentChipModel(facts, now, token && token.stem);
      this.agentChipsNoteModel(model);
      return model;
    } catch (error) {
      return null;
    }
  }

  // The chip of a link on a canceled line, or null when nothing is left to
  // stop. A note that is not indexed yet may still say so.
  agentStoppingModelFor(token, sourcePath, now, memo) {
    try {
      const facts = this.agentNoteFacts(token && token.pathPart, sourcePath, memo);
      if (!facts || facts.unindexed) this.agentChipsAwaitingIndex = true;
      return agentStoppingChipModel(facts, now);
    } catch (error) {
      return null;
    }
  }

  // The chip of a link in an Agent Log, or null: the entry says how the run
  // ended, so a live chip would only contradict it.
  agentLoggedModelFor(token, sourcePath, now, memo) {
    try {
      const facts = this.agentNoteFacts(token && token.pathPart, sourcePath, memo);
      if (!facts || facts.unindexed) this.agentChipsAwaitingIndex = true;
      return agentLoggedChipModel(facts, now);
    } catch (error) {
      return null;
    }
  }

  // `api.agentStops` v1. The caller passes only tasks it is about to cancel,
  // as `{ path, text }`: `text` is the task line, with or without its list
  // marker. Each run is listed once, in line order.
  agentStopsApi() {
    return Object.freeze({ version: 1, forTasks: (tasks) => this.agentStopsForTasks(tasks) });
  }

  agentStopsForTasks(tasks) {
    const stops = new Map();
    try {
      const now = this.agentChipsNow();
      const memo = new Map();
      for (const task of Array.isArray(tasks) ? tasks : []) {
        const text = String(task && task.text || "");
        if (!text.includes("[[")) continue;
        for (const token of agentLinkTokens(text, this.agentWalkFolder())) {
          const facts = this.agentNoteFacts(token.pathPart, String(task.path || ""), memo);
          const stop = agentStopEntry(facts, now);
          if (stop && !stops.has(facts.run)) stops.set(facts.run, stop);
        }
      }
    } catch (error) {
      // A preview names the agents it could read.
    }
    return Object.freeze(Array.from(stops.values()));
  }

  agentChipsAvailable() {
    try {
      return Boolean(
        ViewPlugin && Decoration && typeof Decoration.mark === "function" && WidgetType &&
        StateEffect && typeof StateEffect.define === "function" && RangeSetBuilder &&
        editorInfoField && editorLivePreviewField && AgentChipWidget,
      );
    } catch (error) {
      return false;
    }
  }

  createAgentChipsExtension() {
    try {
      if (!this.agentChipsAvailable() || !ViewPlugin || typeof ViewPlugin.fromClass !== "function" ||
        !Prec || typeof Prec.highest !== "function") {
        return null;
      }
      const plugin = this;
      const AgentChipsPluginClass = class {
        constructor(view) {
          try { this.decorations = plugin.buildAgentChipDecorations(view); }
          catch (error) { this.decorations = Decoration.none; }
          this.visibleSpans = typeof editorVisibleLineSpans === "function"
            ? editorVisibleLineSpans(view.state.doc, view.visibleRanges)
            : [];
          this.syntaxTree = typeof editorSyntaxTree === "function"
            ? editorSyntaxTree(view, view.state)
            : null;
        }
        update(update) {
          try {
            if (plugin.agentChipsShouldRebuild(update)) {
              this.decorations = updateIncrementalEditorDecorations(plugin, this.decorations, update, this, {
                build: (view, options) => plugin.buildAgentChipDecorations(view, options),
                refreshEffect: () => ensureAgentChipsRefresh(),
                // The caret reveal is CSS (`.cm-active`), so selection moves
                // never rebuild.
                selectionSensitive: false,
              });
            }
          } catch (error) {
            // Keep the last good decoration set.
          }
        }
      };
      return Prec.highest(ViewPlugin.fromClass(AgentChipsPluginClass, { decorations: (value) => value.decorations }));
    } catch (error) {
      return null;
    }
  }

  agentChipsShouldRebuild(update) {
    try {
      if (!update || typeof update !== "object") return false;
      if (update.docChanged || update.viewportChanged) return true;
      const refresh = ensureAgentChipsRefresh();
      for (const transaction of update.transactions || []) {
        const raw = transaction && transaction.effects;
        for (const effect of !raw ? [] : Array.isArray(raw) ? raw : [raw]) {
          if (effect === refresh || (refresh && effect && typeof effect.is === "function" && effect.is(refresh))) return true;
        }
      }
      if (editorLivePreviewField && update.startState && update.state &&
        update.startState.field(editorLivePreviewField) !== update.state.field(editorLivePreviewField)) return true;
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

  agentChipPosInCode(view, updateToken, position) {
    try {
      if (typeof editorPositionExcludedBySyntax === "function" && updateToken) {
        return Boolean(editorPositionExcludedBySyntax(view, updateToken, position));
      }
      const tree = typeof editorSyntaxTree === "function" ? editorSyntaxTree(view, view && view.state) : null;
      return Boolean(tree && typeof freshnessMarkPosInCode === "function" && freshnessMarkPosInCode(tree, position));
    } catch (error) {
      return false;
    }
  }

  buildAgentChipDecorations(view, options = {}) {
    try {
      if (!this.agentChipsEnabled || !Decoration || !RangeSetBuilder || !AgentChipWidget) return Decoration.none;
      if (!editorInfoField || !editorLivePreviewField) return Decoration.none;
      if (!view || !view.state || !view.state.field(editorLivePreviewField)) return Decoration.none;
      const info = view.state.field(editorInfoField);
      const sourcePath = info && info.file && typeof info.file.path === "string" ? info.file.path : "";
      if (!sourcePath) return Decoration.none;
      const updateToken = options && options.updateToken;
      const additions = options && Array.isArray(options.additions) ? options.additions : null;
      const lines = editorLinesForDecorations(
        view,
        updateToken,
        options && Array.isArray(options.lineNumbers) ? options.lineNumbers : undefined,
      );
      const builder = new RangeSetBuilder();
      const emit = (from, to, decoration) => {
        builder.add(from, to, decoration);
        if (!additions) return;
        const range = typeof editorDecorationRange === "function" ? editorDecorationRange(decoration, from, to) : null;
        if (range) additions.push(range);
      };
      const now = this.agentChipsNow();
      const memo = new Map();
      const openCard = typeof this.agentCardEditorOpener === "function" ? this.agentCardEditorOpener() : null;
      for (const line of lines) {
        try {
          const text = String(line && line.text || "");
          if (!AGENT_CHIP_LINE_PREFILTER.test(text)) continue;
          const tokens = agentLinkTokens(text);
          if (!tokens.length) continue;
          const canceled = agentChipLineCanceled(text);
          const closed = agentChipLineClosed(text);
          const logged = agentLogOwnsLine(view.state.doc, line.number - 1);
          for (const token of tokens) {
            try {
              if (this.agentChipPosInCode(view, updateToken, line.from + token.start + 1)) continue;
              if (token.glyph) {
                emit(line.from + token.glyph.from, line.from + token.glyph.to, Decoration.mark({
                  class: AGENT_GLYPH_CLASS,
                  attributes: { [AGENT_GLYPH_ATTR]: "true" },
                }));
              }
              if (closed && !canceled) continue;
              const model = logged
                ? this.agentLoggedModelFor(token, sourcePath, now, memo)
                : canceled
                ? this.agentStoppingModelFor(token, sourcePath, now, memo)
                : this.agentChipModelFor(token, sourcePath, now, memo);
              if (!model) continue;
              const at = line.from + token.end;
              emit(at, at, Decoration.widget({ widget: new AgentChipWidget(model, openCard), side: AGENT_CHIP_SIDE }));
            } catch (error) {
              continue;
            }
          }
        } catch (error) {
          // One bad line never breaks the build.
          continue;
        }
      }
      return builder.finish();
    } catch (error) {
      try { return Decoration.none; } catch (inner) { return null; }
    }
  }

  toggleAgentChips() {
    try {
      this.agentChipsEnabled = !this.agentChipsEnabled;
      this.applyMarkGateClass(AGENT_CHIP_GATE_CLASS, this.agentChipsEnabled);
      this.refreshAgentChips();
      try {
        if (typeof this.scheduleTaskLinkAgentMarksRefresh === "function") {
          this.scheduleTaskLinkAgentMarksRefresh();
        } else if (typeof this.refreshTaskLinkAgentMarks === "function") {
          this.refreshTaskLinkAgentMarks();
        }
      } catch (error) {
        // Task-link agent marks refresh is best-effort.
      }
      try {
        this.refreshAgentWaitMarks();
      } catch (error) {
        // The waiting marks also hide behind the gate class.
      }
      try {
        new Notice(this.agentChipsEnabled ? "Agent chips and agent marks on" : "Agent chips and agent marks off");
      } catch (error) {}
      return this.agentChipsEnabled;
    } catch (error) {
      return Boolean(this.agentChipsEnabled);
    }
  }

  refreshAgentChipsEditors() {
    try {
      const refresh = ensureAgentChipsRefresh();
      if (!refresh) return;
      const workspace = this.app && this.app.workspace;
      const leaves = workspace && typeof workspace.getLeavesOfType === "function"
        ? workspace.getLeavesOfType("markdown") || []
        : [];
      for (const leaf of leaves) {
        try {
          const cm = leaf && leaf.view && leaf.view.editor && leaf.view.editor.cm;
          if (cm && typeof cm.dispatch === "function") cm.dispatch({ effects: refresh.of(null) });
        } catch (error) {
          continue;
        }
      }
    } catch (error) {
      // Editor refresh is best-effort.
    }
  }

  // Repaint every Live Preview editor and Reading view now. The liveness
  // flags are re-derived by the repaint itself.
  refreshAgentChips() {
    try {
      this.agentChipsAwaitingIndex = false;
      this.refreshAgentChipsEditors();
      if (typeof this.refreshAgentChipsReadingViews === "function") this.refreshAgentChipsReadingViews();
    } catch (error) {
      // Refresh is best-effort.
    }
  }

  scheduleAgentChipsRefresh() {
    try {
      if (this.agentChipsTimer !== null && this.agentChipsTimer !== undefined) return;
      const schedule = typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout.bind(window)
        : setTimeout;
      this.agentChipsTimer = schedule(() => {
        this.agentChipsTimer = null;
        this.refreshAgentChips();
      }, 120);
    } catch (error) {
      // No timer host; nothing to schedule.
    }
  }

  teardownAgentChips() {
    try {
      if (this.agentChipsTimer !== null && this.agentChipsTimer !== undefined) clearTimeout(this.agentChipsTimer);
      this.agentChipsTimer = null;
      try {
        if (typeof this.unsubscribeMinuteTick === "function") this.unsubscribeMinuteTick(AGENT_CHIPS_TICK_NAME);
      } catch (error) {}
      if (this.agentChipsReadingViews instanceof Map) this.agentChipsReadingViews.clear();
      try {
        if (typeof this.teardownAgentCard === "function") this.teardownAgentCard();
      } catch (error) {}
      this.agentChipsLiveAt = 0;
      this.agentChipsAwaitingIndex = false;
      this.applyMarkGateClass(AGENT_CHIP_GATE_CLASS, false);
    } catch (error) {
      // Cleanup is best-effort.
    }
  }
}
