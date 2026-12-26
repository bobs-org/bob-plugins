// Put a composed recipe and its machine into the task's `sase` block. Both
// functions refuse a duplicate, malformed or ambiguous block and leave the
// note alone. `target` is `{ line, rawLine }` for the task the stage opened.

function taskCardAgentBlockPlan(contents, target, { text = "", machine = null } = {}) {
  const saved = taskCardDelegateRecipe(contents, target);
  if (!saved.ok) return saved;
  const named = taskSaseResolveMachine(machine);
  if (!named.ok) return { ok: false, message: "That machine name can't go on a sase block" };
  return {
    ok: true, saved, machine: named.machine, same: saved.payload === text && saved.machine === named.machine,
  };
}

// An unchanged recipe keeps its exact bytes, even in a hand-typed fence. No
// recipe and no machine means no fence.
function taskCardAgentBlockWrite(contents, target, { text = "", machine = null } = {}) {
  const plan = taskCardAgentBlockPlan(contents, target, { text, machine });
  if (!plan.ok) return plan;
  if (plan.same) return { ok: true, updated: contents };
  return taskSaseBlockSet(contents, target.line, text, { machine: plan.machine });
}

// The same write for Edit in note, plus the caret at the start of the recipe.
// An empty recipe still gets a fence with one line to type on.
function taskCardAgentBlockEdit(contents, target, { text = "", machine = null } = {}) {
  const plan = taskCardAgentBlockPlan(contents, target, { text, machine });
  if (!plan.ok) return plan;
  if (plan.same) return taskCardDelegateEditRecipe(contents, plan.saved);
  if (text) {
    const write = taskSaseBlockSet(contents, target.line, text, { machine: plan.machine });
    return write.ok ? taskCardDelegateEditRecipe(write.updated, taskCardDelegateRecipe(write.updated, target)) : write;
  }
  const cleared = taskSaseBlockSet(contents, target.line, "");
  if (!cleared.ok) return cleared;
  const slot = taskSaseBlockSlot(cleared.updated, target.line, { machine: plan.machine });
  return slot.ok ? taskCardDelegateEditRecipe(cleared.updated, { ok: true, slot }) : slot;
}
