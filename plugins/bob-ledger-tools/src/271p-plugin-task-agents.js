// --- Task agents: the runtime behind `api.taskAgents` v1 ---------------------
// `BobLedgerToolsTaskAgentsMixin`, installed in `310-install-methods.js`. It
// reads the metadata cache and shared config, writes nothing, and runs no
// subprocess. Only `log` does: it is `d` on the Agent Card (`271t`). The agent
// walk's listeners (`180b`) report note changes, since both watch the same
// configured folder. The pure core is `142t`.

class BobLedgerToolsTaskAgentsMixin {
  resetTaskAgents() {
    this.taskAgentsListeners = new Set();
    this.taskAgentsUnindexed = false;
  }

  taskAgentsApi() {
    return Object.freeze({
      version: 1,
      forTask: (task) => this.taskAgentsForTask(task),
      open: (entry, options) => this.taskAgentsOpen(entry, options),
      log: (entry, options) => this.taskAgentsLog(entry, options),
      stopping: (task) => this.taskAgentsStopping(task),
      subscribe: (listener) => this.taskAgentsSubscribe(listener),
    });
  }

  // Closed task lines are read too: the caller decides what to offer.
  taskAgentsForTask(task) {
    try {
      const text = String(task && task.text || "");
      if (!text.includes("[[")) return Object.freeze([]);
      const sourcePath = String(task.path || "");
      const machines = this.agentMachines();
      return taskAgentsFromLine(text, {
        folder: this.agentWalkFolder(),
        now: this.agentChipsNow(),
        cardActionsEnabled: this.agentCardActionsEnabled(),
        runLog: this.agentRunLogEnabled(),
        gateAnswers: () => this.taskAgentsGateAnswers(),
        noteFor: (token) => {
          const note = this.agentCardNote(token.pathPart, sourcePath, machines);
          if (note.facts && note.facts.unindexed) this.taskAgentsUnindexed = true;
          return note;
        },
      });
    } catch (_error) {
      return Object.freeze([]);
    }
  }

  // Whether the Agent Card offers a gate's answers on this device, by the same
  // rule as its gateway section (`271m`).
  taskAgentsGateAnswers() {
    return !agentGatewayIsMobile() && this.agentGatewayConfig().answers === true;
  }

  // Opens the Agent Card over whatever is on screen. Returns the modal, or null
  // when nothing opened.
  taskAgentsOpen(entry, options) {
    try {
      if (!entry || typeof entry.pathPart !== "string" || !entry.pathPart) return null;
      const { path, text, onClose } = options || {};
      return this.openAgentCard({
        pathPart: entry.pathPart,
        stem: entry.stem,
        sourcePath: path,
        lineText: text,
        onClose,
      });
    } catch (_error) {
      return null;
    }
  }

  taskAgentsSubscribe(listener) {
    if (typeof listener !== "function") return () => {};
    const subscription = { listener };
    this.taskAgentsListeners.add(subscription);
    return () => { this.taskAgentsListeners.delete(subscription); };
  }

  taskAgentsNotify() {
    this.taskAgentsUnindexed = false;
    for (const subscription of Array.from(this.taskAgentsListeners)) {
      // An earlier listener may have unsubscribed this one.
      if (!this.taskAgentsListeners.has(subscription)) continue;
      try {
        subscription.listener();
      } catch (_error) {
        // One bad listener never silences the others.
      }
    }
  }
}
