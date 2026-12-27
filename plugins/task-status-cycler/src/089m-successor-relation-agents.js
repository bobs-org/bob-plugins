// Which relation sources an agent has (docs/task-dependencies.md §12.18 R5a,
// after bob-cli `relation_successors/`). Such a source starts by itself or is
// being worked on, so it is held as `has_agent` and never offered.
//
// `agents` is `{ waitLabels, working }`: the `relations.agent_wait_labels`
// list, and the identity keys of the sources that link an agent which is not
// over. Both may be missing; a tag alone still holds. The twin (`089n`) knows
// both signs of an agent.

// The task whose landing starts a tagged source's agent, as an edge's target,
// or null when no label holds it: an event target that is still open, then any
// other open one, then the target that this gesture closed.
function relationAgentStartsAfter(sourceKey, { waitLabels, eventKeys, incoming, outgoing, noteTexts }) {
  const holds = relationLabelListSet(waitLabels);
  const targets = (edges) => edges
    .filter((edge) => holds.has(edge.key) &&
      relationIdentityKey(edge.source.path, edge.source.blockId, edge.source.line) === sourceKey)
    .map((edge) => edge.target);
  const keyOf = (target) => relationIdentityKey(target.path, target.blockId, target.line);
  const byKey = new Map(targets(incoming).map((target) => [keyOf(target), target]));
  const reached = [...eventKeys].map((key) => byKey.get(key)).filter(Boolean);
  const isOpen = (target) => {
    const task = relationLookupTask(target.path, target.blockId, target.line, noteTexts);
    return Boolean(task) && RELATION_SUCCESSOR_OPEN_STATUSES.has(task.status);
  };
  return [...reached, ...targets(outgoing)].find(isOpen) || reached[0] || null;
}

// The `has_agent` fields of a held row, or null when no agent has the source.
function relationAgentHold(source, sourceKey, agents, context) {
  const { waitLabels = null, working = [] } = agents || {};
  const line = source.rawLine || source.text || "";
  const tagged = relationLineHasAgentTag(line);
  if (!tagged && !working.includes(sourceKey)) return null;
  const target = tagged && relationAgentStartsAfter(sourceKey, { ...context, waitLabels });
  const task = target && relationLookupTask(target.path, target.blockId, target.line, context.noteTexts);
  const startsAfterText = task ? successorDisplayText(task) : "";
  return {
    reason: "has_agent",
    ...(target ? {
      starts_after: relationIdentityKey(target.path, target.blockId, target.line),
      starts_after_text: startsAfterText,
    } : {}),
    message: agentWaitCopyHeld(successorDisplayText(source), startsAfterText),
  };
}

// Those fields on a full `relation_held` row, as bob's JSON has them.
function relationHeldAgentFields(held) {
  if (held.reason !== "has_agent") return {};
  const { path, blockId } = relationParseIdentityKey(held.starts_after || "");
  return {
    ...(held.starts_after
      ? { starts_after: { note_path: path, block_id: blockId, text: String(held.starts_after_text || "") } }
      : {}),
    message: held.message,
  };
}
