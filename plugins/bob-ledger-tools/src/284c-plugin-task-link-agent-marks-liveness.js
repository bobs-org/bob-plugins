// --- Task link agent marks: resolver, restore and view connection --------
// Sibling of `284b-plugin-task-link-agent-marks.js`. Both views' paints and
// activations and the command fallback share `taskLinkAgentMarkResolve`, so a
// link shows, opens and announces the same thing. Visibility, focus, and
// popout restoration refresh independently of the two-minute tick window.
// `view.dom` missing counts as connected (test fakes); `isConnected === false`
// is detached. Dispose is owned by `teardownTaskLinkAgentMarks`.

class BobLedgerToolsTaskLinkAgentMarksLivenessMixin {
  // The mark of the link `{ linkpath, blockId, sourcePath }`, as `{ hit, mark,
  // waited }`. An editor also passes `liveDoc` and its CodeMirror `doc`, whose
  // unsaved text answers for its own note. `waited` means that Obsidian's index
  // may know more later. `memo` holds the agent notes and the machine list of
  // one pass. Never throws.
  taskLinkAgentMarkResolve(link, { now, memo = new Map() } = {}) {
    let hit = null;
    let mark = null;
    let waited = false;
    try {
      const { linkpath, blockId, sourcePath, liveDoc } = link;
      hit = this.taskLinkAgentTargetResolve({ linkpath, blockId, sourcePath, liveDoc });
      if (!hit) return { hit: null, mark, waited: true };
      const agents = [];
      for (const token of hit.agents || []) {
        const facts = this.agentNoteFacts(token.pathPart, hit.targetPath, memo);
        if (!facts || facts.unindexed === true) waited = true;
        agents.push({ token, facts });
      }
      const machines = typeof this.agentMachines === "function" ? this.agentMachines(memo) : null;
      const request = machines ? this.taskLinkAgentMarkRequest(hit, link) : null;
      mark = taskLinkAgentMarkModel({
        agents, request, machines, now: now || this.taskLinkAgentMarksNow(), clickPolicy: "every_run",
        waits: request ? this.agentWaitsOf(hit.targetPath, { blockId }) : null,
      });
    } catch (error) {
      // A link without its mark is still a link.
    }
    return { hit, mark, waited };
  }

  // The links of one line that may carry a mark, in order.
  taskLinkAgentMarkLineSpans(liveDoc, lineIndex, sourcePath) {
    const { ctx, lines } = liveDoc;
    const text = lines[lineIndex];
    if (ctx.eligible(lineIndex) || ctx.ledger(lineIndex)) {
      return taskLinkMarkSpans(text, ctx.excluded(lineIndex))
        .filter((span) => !this.taskLinkMarkShouldSkipBankFlag(sourcePath, span, text));
    }
    return ctx.inert(lineIndex) ? [] : this.relationAgentMarkSpans(text, ctx.excluded(lineIndex));
  }

  // Do what `event` asks of the mark of `link`: open the agent's card, or its
  // note in a new tab. The link is looked up again, so a reused element never
  // opens a stale run, and a mark that is no longer armed does nothing.
  activateTaskLinkAgentMark(link, event) {
    if (this.agentChipsEnabled === false) return null;
    const action = taskLinkAgentMarkActivation(event, Boolean(Platform && Platform.isMacOS));
    if (!action) return null;
    const { hit, mark } = this.taskLinkAgentMarkResolve(link);
    if (!mark || !mark.armed) return null;
    const { pathPart, stem } = mark.agent;
    if (action === "note") {
      this.taskLinkAgentMarkOpenLink(pathPart, hit.targetPath);
      return mark;
    }
    return this.openAgentCard({ pathPart, stem, sourcePath: hit.targetPath, lineText: hit.lineText });
  }

  // The target's own request for dispatch, or null. An unknown note has none
  // yet: asking queues one read, and its answer repaints the marks.
  taskLinkAgentMarkRequest(hit, { blockId, sourcePath, liveDoc, doc }) {
    try {
      if (hit.state === "done" || hit.state === "cancelled") return null;
      if (doc && liveDoc && sameVaultPath(hit.targetPath, sourcePath)) {
        const lines = liveDoc.blocks.get(blockId) || [];
        return (lines.length === 1 && agentRequestsForDoc(doc).get(lines[0])) || null;
      }
      const found = this.taskTodoFind(hit.targetPath, { blockId });
      return found ? found.request : null;
    } catch (error) {
      return null;
    }
  }

  taskLinkAgentMarksViewConnected(view) {
    try {
      if (!view || typeof view !== "object") return false;
      const dom = view.dom;
      if (!dom) return true;
      if (dom.isConnected === false) return false;
      return true;
    } catch (error) {
      return true;
    }
  }

  setupTaskLinkAgentMarkRestore() {
    try {
      const restore = () => {
        try {
          this.scheduleTaskLinkAgentMarksRestore();
        } catch (error) {
          // Restoration is best-effort.
        }
      };
      if (typeof this.registerDomEvent === "function") {
        try {
          if (typeof document !== "undefined" && document) {
            this.registerDomEvent(document, "visibilitychange", () => {
              try {
                if (typeof document.visibilityState === "string" && document.visibilityState === "hidden") {
                  return;
                }
                if (document.hidden === true) return;
                restore();
              } catch (error) {
                // Hidden documents skip restore.
              }
            });
          }
        } catch (error) {
          // Visibility wiring is best-effort.
        }
        try {
          if (typeof window !== "undefined" && window) {
            this.registerDomEvent(window, "focus", restore);
          }
        } catch (error) {
          // Focus wiring is best-effort.
        }
      }
      const workspace = this.app && this.app.workspace;
      if (workspace && typeof workspace.on === "function" && typeof this.registerEvent === "function") {
        try {
          this.registerEvent(workspace.on("window-open", restore));
        } catch (error) {
          // Popout restore is best-effort.
        }
      }
    } catch (error) {
      // Restore wiring never blocks plugin startup.
    }
  }

  scheduleTaskLinkAgentMarksRestore() {
    try {
      if (typeof this.scheduleTaskLinkAgentMarksRefresh === "function") {
        this.scheduleTaskLinkAgentMarksRefresh();
        return;
      }
      if (typeof this.refreshTaskLinkAgentMarks === "function") {
        this.refreshTaskLinkAgentMarks();
      }
    } catch (error) {
      // A missed restore leaves the next user gesture to refresh.
    }
  }

  // Fallback target for the Open agent card command: the armed mark under
  // the caret, else the first armed mark on the line. Reuses the live
  // document, eligible/ledger predicates, exclusions, and resolver used
  // for painting. Returns an `openAgentCard` request or null. Never throws.
  taskLinkAgentMarkFallbackTarget(sourcePath, lineText, ch, editor) {
    try {
      if (typeof this.agentChipsEnabled === "boolean" && !this.agentChipsEnabled) {
        return null;
      }
      const text = String(lineText || "");
      if (text === "" || (text.indexOf("#^") === -1 && text.toLowerCase().indexOf("#%5e") === -1)) {
        return null;
      }
      let liveDoc = null;
      const doc = (editor && editor.cm && editor.cm.state && editor.cm.state.doc) || null;
      try {
        if (doc && typeof this.taskLinkMarkDocModelFor === "function") {
          liveDoc = this.taskLinkMarkDocModelFor(doc, sourcePath);
        } else if (doc && typeof taskLinkMarkLiveDocModel === "function") {
          liveDoc = taskLinkMarkLiveDocModel(
            typeof doc.toString === "function" ? doc.toString() : String(doc),
            sourcePath,
          );
        }
      } catch (error) {
        liveDoc = null;
      }
      if (!liveDoc) {
        try {
          const value = editor && typeof editor.getValue === "function" ? String(editor.getValue() || "") : "";
          if (value && typeof taskLinkMarkLiveDocModel === "function") {
            liveDoc = taskLinkMarkLiveDocModel(value, sourcePath);
          }
        } catch (error) {
          liveDoc = null;
        }
      }
      if (!liveDoc && typeof taskLinkMarkLiveDocModel === "function") {
        liveDoc = taskLinkMarkLiveDocModel(text, sourcePath);
      }
      if (!liveDoc) {
        return null;
      }
      let lineIndex = -1;
      try {
        if (editor && typeof editor.getCursor === "function") {
          const cursor = editor.getCursor();
          if (cursor && Number.isInteger(cursor.line)) lineIndex = cursor.line;
        }
      } catch (error) {
        lineIndex = -1;
      }
      if (lineIndex < 0 || lineIndex >= liveDoc.lines.length) {
        try {
          lineIndex = liveDoc.lines.indexOf(text);
        } catch (error) {
          lineIndex = 0;
        }
      }
      if (lineIndex < 0) lineIndex = 0;
      const spans = this.taskLinkAgentMarkLineSpans(liveDoc, lineIndex, sourcePath);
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
          const { hit, mark } = this.taskLinkAgentMarkResolve({ ...span, sourcePath, liveDoc, doc }, { now, memo });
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
}
