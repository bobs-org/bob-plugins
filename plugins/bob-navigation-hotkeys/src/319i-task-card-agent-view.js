// What the Agent stage shows, as plain data. The DOM code only draws it, and
// tests read it without a modal. Every state is a shape and a word.

const TASK_CARD_AGENT_CAPACITY_TONES = new Set(["room", "none", "blocked"]);

// `api.machineCapacity` v1 from Bob Ledger Tools, or null. Reading never
// starts a request.
function taskCardAgentMachineCapacityApi(app) {
  const plugins = app && app.plugins && app.plugins.plugins;
  const api = plugins && plugins["bob-ledger-tools"] && plugins["bob-ledger-tools"].api;
  const capacity = api && api.machineCapacity;
  return capacity && Number(capacity.version) >= 1 && typeof capacity.rows === "function" ? capacity : null;
}

function taskCardAgentMachineCapacityRows(app) {
  const api = taskCardAgentMachineCapacityApi(app);
  if (!api) return [];
  try {
    const rows = api.rows();
    return Array.isArray(rows) ? rows : [];
  } catch (_error) {
    return [];
  }
}

// Capacity headline for the chosen machine pill, or null when the API is
// missing, the machine is unknown or not picked yet, or its reading is unknown.
function taskCardAgentMachineCapacity(rows, pill) {
  if (!pill || pill.kind === "unknown" || pill.kind === "auto" || !pill.name || !Array.isArray(rows)) return null;
  const name = String(pill.name).toLowerCase();
  const row = rows.find((entry) => entry && typeof entry.name === "string" && entry.name.toLowerCase() === name);
  if (!row || !TASK_CARD_AGENT_CAPACITY_TONES.has(row.tone)) return null;
  const headline = typeof row.headline === "string" ? row.headline.trim() : "";
  if (!headline) return null;
  const detail = typeof row.detail === "string" ? row.detail.trim() : "";
  const note = typeof row.note === "string" ? row.note.trim() : "";
  return { tone: row.tone, headline, title: [detail, note].filter(Boolean).join("\n") };
}

// The one line under the destination. The most pressing thing wins.
function taskCardAgentMessage(session, stage, verdict, todos) {
  if (stage.queued) {
    const verb = session.armed ? "Updates" : session.linked ? "Runs again" : "Launches";
    return { tone: "queued", text: `${verb} when the check passes · Esc cancels` };
  }
  if (stage.note) return { tone: "warning", text: stage.note };
  if (verdict.state === "blocked") return { tone: "warning", text: verdict.message };
  const parts = [];
  if (todos === null) parts.push("⚠ This task may have TODOs");
  else if (todos > 0) parts.push(`⚠ ${agentTodoCountLabel(todos)} in this task`);
  if (verdict.unchecked) parts.push("Macros not checked. Dispatch still checks them");
  if (verdict.eligibility && verdict.eligibility.swarm) parts.push("The swarm picks its own models");
  return { tone: parts.length && todos !== 0 ? "warning" : "muted", text: parts.join(" · ") };
}

function taskCardAgentCheckState(verdict) {
  if (verdict.state === "blocked") return verdict.retry && !verdict.eligibility
    ? { tone: "failed", text: "✕ Not checked" } : { tone: "blocked", text: "⚠ Blocked" };
  if (verdict.checking) return { tone: "pending", text: "◌ Checking…" };
  if (verdict.unchecked) return { tone: "unchecked", text: "◇ Macros unchecked" };
  return { tone: "ready", text: verdict.state === "idle" ? "✓ Checked" : "✓ Ready" };
}

function taskCardAgentDestination({ eligibility }) {
  if (!eligibility || !eligibility.project) return "";
  const { project, visibility, size, estimate } = eligibility;
  const mark = visibility === "public" ? "🌐" : visibility === "private" ? "🔒" : "?";
  return [
    `${mark} ${project}`, visibility || "visibility unknown", size, estimate ? "estimate" : "",
  ].filter(Boolean).join(" · ");
}

// The line on top. `linked` is how many agents the task has. Without a request
// on such a task, the stage is composing its next run.
function taskCardAgentStatus(session, linked = 0, waits = null) {
  if (!session.armed) return null;
  if (session.refusal) {
    return { tone: "refused", text: `⚠ Refused · ${session.refusal.reason}`, detail: session.refusal.fix };
  }
  const machine = taskCardAgentMachineName(session.saved.machine, session.machines);
  if (waits && waits.chip) {
    // Another task's agent comes first, so say which one and how far it is.
    return {
      tone: waits.amber ? "held" : "waiting", text: `${waits.chip}${machine ? ` · @${machine}` : ""}`, detail: waits.text,
    };
  }
  const waiting = taskSaseMachineIsAuto(machine) ? "◌ Waiting ·" : "◌ Waiting for";
  return {
    tone: "waiting",
    text: linked ? `◌ Armed again${machine ? ` · @${machine}` : ""}` : machine ? `${waiting} @${machine}` : "◌ Waiting",
    detail: !linked ? "The 🤖 link appears after pickup."
      : `After pickup, its 🤖 link replaces ${linked > 1 ? `these ${linked}` : "this one"}.`,
  };
}

// The line on top while the next run of a linked task is composed.
function taskCardAgentAgainStatus({ list }) {
  // Only the launch itself takes the links away, and it did not finish.
  if (!list.length) return { tone: "again", text: "↻ Run again", detail: "The last run is in the Agent Log." };
  const [{ name }] = list;
  const logs = list.some(({ entry }) => entry && entry.logs === true);
  return {
    tone: "again",
    text: `↻ Run again after ${list.length > 1 ? `${list.length} agents` : name}`,
    detail: logs ? `${list.length > 1 ? "These runs move" : "This run moves"} to the Agent Log when you launch.`
      : list.length > 1 ? `The next 🤖 link replaces these ${list.length}.` : "The next 🤖 link replaces this one.",
  };
}

// `stage` holds what is on screen but not in the note: `{ check, queued, note,
// runs, waits, capacity, lost }`. `todos` counts the proposed task's TODOs; null is
// unknown.
function taskCardAgentView(session, stage, todos = 0) {
  const { catalog, choices, armed, linked, fresh, broken, machines } = session;
  const draft = taskCardAgentDraft(session);
  const { check } = stage;
  const verdict = taskCardAgentVerdict(session, draft, check);
  const problems = new Map();
  for (const [text, reply] of check.recipes) {
    const problem = taskCardAgentRecipeProblem(text, reply);
    if (problem) problems.set(text, problem);
  }
  const extras = broken ? [] : catalog.extras.map((extra) => {
    const choice = taskCardAgentToggleExtra(session, extra.key);
    return {
      key: extra.key, name: extra.name, on: choices.extras.includes(extra.key),
      enabled: choice.ok, reason: choice.ok ? problems.get(extra.text) || "" : choice.message,
    };
  });
  const models = taskCardAgentModels(session);
  const model = !broken && models.length > 1 ? (() => {
    const choice = taskCardAgentChoose(session, { model: taskCardAgentNext(models, choices.model) });
    return { value: choices.model || "default", enabled: choice.ok, reason: choice.ok ? "" : choice.message };
  })() : null;
  const machine = !broken && taskCardAgentCanCycleMachine(session) ? (() => {
    const pill = taskSaseMachinePillFor(choices.machine, true, machines) ||
      (choices.machine ? { kind: "unknown", name: choices.machine, color: null } : null);
    return { pill, capacity: taskCardAgentMachineCapacity(stage.capacity, pill) };
  })() : null;
  const usable = fresh ? catalog.recipes.length > 0 : !broken;
  const verb = armed ? "Update" : linked ? "Run again" : "Launch";
  return {
    draft,
    verdict,
    status: linked ? taskCardAgentAgainStatus(stage.runs) : taskCardAgentStatus(session, 0, stage.waits),
    rows: broken ? [] : taskCardAgentRows(session, problems),
    extras,
    model,
    machine,
    writes: usable ? taskCardAgentWrites(session, draft) : null,
    destination: taskCardAgentDestination(verdict),
    forLine: check.preview ? check.preview.forLine : "",
    state: taskCardAgentCheckState(verdict),
    // Which work a launch would wait for. An armed task says so on top.
    waits: stage.waits && !(armed && stage.waits.chip) ? stage.waits : null,
    message: taskCardAgentMessage(session, stage, verdict, todos),
    issues: catalog.issues,
    actions: [
      {
        id: "launch", key: "⏎", label: verb,
        enabled: !stage.queued && (verdict.state === "ready" || verdict.state === "pending"),
      },
      ...(armed ? [{ id: "take-back", key: "x", label: "Take back", enabled: true }] : []),
      { id: "edit", key: "e", label: armed ? "Take back and edit" : "Edit in note", enabled: true },
      ...(verdict.retry ? [{ id: "retry", key: "r", label: "Retry", enabled: true }] : []),
      { id: "back", key: "Esc", label: !stage.queued ? "Back" : linked ? "Cancel run" : `Cancel ${verb.toLowerCase()}`, enabled: true },
    ],
  };
}

// The task can't be found any more, so only going back is safe.
function taskCardAgentLostView(message) {
  return {
    draft: null, verdict: { state: "blocked", message }, status: null, runs: [], rows: [], extras: [], model: null,
    machine: null, writes: null, destination: "", forLine: "", waits: null, state: { tone: "blocked", text: "⚠ Changed" },
    message: { tone: "warning", text: message }, issues: [],
    actions: [{ id: "back", key: "Esc", label: "Back", enabled: true }],
  };
}
