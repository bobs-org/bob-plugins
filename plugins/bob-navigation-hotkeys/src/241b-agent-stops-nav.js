// Which agents a cancel stops, for the previews that ask first. Canceling a
// task cancels its bead, and SASE stops the agents behind it, whether the
// cancel is the Cancel step, a project, a merge, or a cancel label. Ledger
// Tools reads the agent notes (`api.agentStops` v1); here is only the wording.
// Without it, or for a note it cannot read, a preview says nothing.
const AGENT_STOPS_NAMED_MAX = 3;

function agentStopsForTasks(owner, tasks) {
  try {
    const app = owner && (owner.app || (owner.plugin && owner.plugin.app));
    const holder = app && app.plugins && app.plugins.plugins
      ? app.plugins.plugins["bob-ledger-tools"]
      : null;
    const api = holder && holder.api && holder.api.agentStops;
    if (!api || !(Number(api.version) >= 1) || typeof api.forTasks !== "function") {
      return [];
    }
    const stops = api.forTasks(tasks);
    return Array.isArray(stops) ? stops.filter((stop) => stop && stop.name) : [];
  } catch (_error) {
    return [];
  }
}

function agentStopsMore(stops) {
  const more = stops.length - AGENT_STOPS_NAMED_MAX;
  return more > 0 ? ` +${more} more` : "";
}

// `🤖 sase-249 · running 12m` for one agent, `2 agents · 🤖 a · 🤖 b` for
// several, and "" for none.
function formatAgentStops(stops) {
  const list = Array.isArray(stops) ? stops : [];
  if (list.length === 0) return "";
  if (list.length === 1) {
    return [`🤖 ${list[0].name}`, list[0].status].filter(Boolean).join(" · ");
  }
  const named = list.slice(0, AGENT_STOPS_NAMED_MAX).map((stop) => `🤖 ${stop.name}`);
  return `${list.length} agents · ${named.join(" · ")}${agentStopsMore(list)}`;
}

function formatCancelAgentStopsLine(stops) {
  const text = formatAgentStops(stops);
  return text ? `Also stops ${text}` : "";
}

// The project Cancel step's row, or null when no agent stops.
function formatProjectCancelAgentRow(stops) {
  const list = Array.isArray(stops) ? stops : [];
  if (list.length === 0) return null;
  const named = list
    .slice(0, AGENT_STOPS_NAMED_MAX)
    .map((stop) => [stop.name, stop.status].filter(Boolean).join(" "));
  return Object.freeze({
    kind: "project-cancel-preview",
    title: `🤖 Stops ${formatCountLabel(list.length, "agent")}`,
    detail: `${named.join(" · ")}${agentStopsMore(list)}`,
    iconName: "bot",
  });
}

// The open tasks the Cancel step would write, as `api.agentStops` takes them.
function cancelStageTasks(picker) {
  const pending = picker && picker.pendingCancel;
  if (!pending || pending.cancelKind === "project") return [];
  let tasks;
  if (picker.isLinkSession()) {
    const resolved = picker.linkSession.resolved;
    tasks = (Array.isArray(resolved) ? resolved : []).map((target) => ({
      path: target && target.path,
      text: target && target.rawLine,
    }));
  } else if (picker.isCountedSession() && picker.taskSession) {
    tasks = picker.taskSession.targets.map((target) => ({
      path: picker.filePath,
      text: target && target.rawLine,
    }));
  } else {
    tasks = [{
      path: picker.filePath,
      text: getEditorLine(picker.editor, picker.cursor.line),
    }];
  }
  return tasks.filter((task) => projectCancelOpenRawLine(task.text));
}

// The open sources a merge or cancel label would close: the tasks being
// linked from, or the picked ones on the Linked-from stage.
function relationLabelClosedTasks(picker) {
  try {
    const refs = picker.isLinkedFromSession()
      ? picker.relationLabelTargets
      : picker.relationStageSourceRefs();
    const tasks = (Array.isArray(refs) ? refs : []).filter(Boolean).map((ref) => ({
      path: normalizeVaultRelativePath(ref.path || ""),
      text: ref.rawLine ||
        String(picker.relationCancelContentForRef(ref) || "").split(/\r?\n/)[ref.line] || "",
    }));
    return tasks.filter((task) => projectCancelOpenRawLine(task.text));
  } catch (_error) {
    return [];
  }
}

// Elements of their own, so a long task title never pushes the agents off the
// strip. `replaced` means that the label names what takes the tasks' place, so
// the agents that wait for them wait for that instead.
function appendRelationAgentStops(stripEl, picker, { replaced = false } = {}) {
  const tasks = relationLabelClosedTasks(picker);
  const stops = formatAgentStops(agentStopsForTasks(picker, tasks));
  if (stops) {
    stripEl.createSpan({ cls: "bob-cnp-agent-stops-clause", text: ` · stops ${stops}` });
  }
  const left = replaced ? "" : formatCancelStranded(agentsStrandedByCancel(picker, tasks), tasks.length);
  if (left) {
    stripEl.createSpan({ cls: "bob-cnp-agent-stops-clause bob-cnp-agent-waits-warning", text: ` · ${left}` });
  }
}
