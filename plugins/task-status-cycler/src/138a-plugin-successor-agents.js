// The agents of a close (docs/task-relations.md §24): which relation sources an
// agent works on already, and which agents a completion starts. Both answers
// come from Bob Ledger Tools; without it nothing is held or named here.

class TaskStatusCyclerSuccessorAgentsMixin {
  // Identity keys of the sources that link an agent which is not over.
  relationSourcesWithWorkingAgent(edges, noteTexts) {
    const ledger = getSuccessorTaskLedgerApi(this.app);
    const agents = ledger && ledger.taskAgents;
    if (!agents || !(Number(agents.version) >= 1)) return [];
    const working = new Set();
    for (const { source } of edges) {
      const task = relationLookupTask(source.path, source.blockId, source.line, noteTexts);
      if (task && agents.forTask({ path: source.path, text: task.lineText }).some(relationAgentIsWorking)) {
        working.add(relationIdentityKey(source.path, task.blockId, task.line));
      }
    }
    return [...working];
  }

  // The successor pass of a completion, plus `agent_starts`: the tagged tasks
  // that waited for a completed one and that nothing holds any more.
  async planSuccessorsAndAgentStarts(closed, context) {
    const model = await this.planAndApplySuccessorsNow(closed, context);
    const starts = model && context.closeKind !== "cancelled" ? this.agentStartsOf(closed, model) : [];
    if (starts.length === 0) return model;
    const { gated: _gated, relation_held: held = [], ...rest } = model;
    if (rest.predecessors.length === 0) {
      const { identities } = await this.resolveSuccessorClosedIdentities(closed, context, new Map());
      rest.predecessors = identities.map(({ path, blockId = "", text = "" }) => ({ note_path: path, block_id: blockId, text }));
    }
    // These start now, so no line may say that they still wait.
    const isStarting = (row) => row.reason === "has_agent" && starts.some((start) => row.note_path === start.path &&
      (start.blockId ? row.block_id === start.blockId : row.line === start.line));
    const waiting = held.filter((row) => !isStarting(row));
    return { ...rest, ...(waiting.length > 0 ? { relation_held: waiting } : {}), agent_starts: starts };
  }

  agentStartsOf(closed, model) {
    try {
      const waits = getSuccessorTaskLedgerApi(this.app).agentWaits;
      if (!(Number(waits.version) >= 2)) return [];
      const freed = successorPlanRows(model).filter((row) =>
        row && row.block_id && row.previous_status_symbol === "?" && row.status_symbol !== "?");
      return waits.startedBy(closed.filter((identity) => identity.blockId), {
        unblocked: freed.map((row) => ({ path: row.note_path, blockId: row.block_id })),
      });
    } catch (_error) {
      return [];
    }
  }
}
