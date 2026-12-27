// Agents that wait for another task to land (`docs/task-relations.md` §24), for
// the previews that say so before anything is written. Bob Ledger Tools judges
// the waits (`api.agentWaits`), and the words come from the copy twin (`206h`).
// Without that API, or while a note is still being read, a preview says only
// what the task lines themselves show.

function agentWaitsLedgerApi(owner) {
  const app = owner && (owner.app || (owner.plugin && owner.plugin.app));
  const holder = app && app.plugins && app.plugins.plugins && app.plugins.plugins["bob-ledger-tools"];
  const waits = holder && holder.api && holder.api.agentWaits;
  return waits && Number(waits.version) >= 2 ? waits : null;
}

// Whether an agent has the task on a line: it is tagged, or it links an agent
// that is not over yet.
function agentWaitsTaskHasAgent(owner, { path, rawLine }) {
  if (relationLineHasAgentTag(rawLine)) return true;
  try {
    const agents = taskCardAgentsApi(owner.app || owner.plugin.app);
    return Boolean(agents) && agents.forTask({ path, text: rawLine }).some(relationAgentIsWorking);
  } catch (_error) {
    return false;
  }
}

// What a link from `source` to each of `targets` means for the source's agent:
// `{ tagged, blocked, wait, others }` of the first one. The tasks are
// `{ path, blockId, rawLine }`.
function agentWaitsLink(owner, label, source, targets) {
  const taskOf = ({ path, blockId, rawLine }) => ({ path, blockId: blockId || "", text: String(rawLine || "") });
  let answers = [];
  try {
    const api = agentWaitsLedgerApi(owner);
    if (api) answers = targets.map((target) => api.forLink({ label, source: taskOf(source), target: taskOf(target) }));
  } catch (_error) {
    answers = [];
  }
  const [first, ...more] = answers;
  if (!first) {
    const status = relationCancelSourceStatus(String(targets[0].rawLine || ""));
    return {
      tagged: relationLineHasAgentTag(source.rawLine),
      blocked: relationCancelSourceStatus(source.rawLine) === "?",
      wait: { state: "", reason: { x: "task_done", X: "task_done", "-": "target_canceled" }[status] || "agent_unreadable", working: "" },
      others: [],
    };
  }
  // The other picked tasks hold it too, as soon as the links are written.
  const picked = first.tagged
    ? more.filter((link) => link && link.wait.state !== "finished").map((link) => link.wait.title) : [];
  return { ...first, others: [...new Set([...first.others, ...picked])] };
}

// The most urgent unfinished wait, or the first one when all have landed.
function agentWaitsMostUrgent(waits) {
  const states = Object.keys(AGENT_WAIT_COPY_STATES);
  const urgency = ({ state }) => states.indexOf(state);
  return waits.reduce((most, wait) => (urgency(wait) > urgency(most) ? wait : most));
}

// `{ chip, amber, text }` for a task that some label holds, armed or not: the
// short form, and the whole sentence. Null when it waits for nothing. `chip` is
// "" once everything has landed.
function agentWaitsOfTask(owner, { path, rawLine }, title) {
  try {
    const api = agentWaitsLedgerApi(owner);
    const reply = api && api.forTask({ path, text: rawLine });
    if (!reply || !reply.waits.length) return null;
    const most = agentWaitsMostUrgent(reply.waits);
    const text = agentWaitCopyMessage({
      source: agentWaitCopyTitle(title), target: most.title, wait: { ...most, tagged: true },
      blocked: relationCancelSourceStatus(rawLine) === "?",
      others: reply.waits.filter((wait) => wait !== most && wait.state !== "finished").map((wait) => wait.title),
    });
    return {
      chip: reply.chip ? reply.chip.text : "", amber: Boolean(reply.chip && reply.chip.amber), text: text.replace(/^⧗ /u, ""),
    };
  } catch (_error) {
    return null;
  }
}

// --- What a cancel leaves behind ---------------------------------------------

// The tagged tasks that wait for `tasks` (`{ path, text }`) and can never start
// once those are canceled. A replacement that they link keeps nobody here.
function agentsStrandedByCancel(owner, tasks) {
  try {
    const api = tasks.length > 0 ? agentWaitsLedgerApi(owner) : null;
    return api ? api.strandedBy(tasks) : [];
  } catch (_error) {
    return [];
  }
}

function formatCancelStranded(stranded, taskCount) {
  const count = stranded.length;
  if (count === 0) return "";
  const [agents, verb] = count === 1 ? ["1 agent", "waits"] : [`${count} agents`, "wait"];
  return `${agents} ${verb} for ${taskCount > 1 ? "these tasks" : "this task"} and won't start`;
}

// The project Cancel step's row, or null when no agent waits.
function formatProjectCancelStrandedRow(stranded, taskCount) {
  const title = formatCancelStranded(stranded, taskCount);
  if (!title) return null;
  const named = stranded.slice(0, AGENT_STOPS_NAMED_MAX).map((task) => `“${agentWaitCopyTitle(task.title)}”`);
  return Object.freeze({
    kind: "project-cancel-preview",
    title: `⧗ ${title}`,
    detail: `${named.join(" · ")}${agentStopsMore(stranded)}`,
    iconName: "hourglass",
    tone: "warn",
  });
}
