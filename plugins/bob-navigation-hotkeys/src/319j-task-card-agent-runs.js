// The agents a task already has, as the Agent row and the run face show them.
// Bob Ledger Tools reads the agent notes (`api.taskAgents` v1); here are only
// the words, the links it could not answer for, and when a new run may start.
// Plain data without a modal. Every state is a shape and a word.

const TASK_CARD_AGENT_RUN_STATES = Object.freeze({
  claimed: "◌ Queued",
  queued: "◌ Queued",
  held: "◌ Held",
  running: "● Running",
  needs_you: "? Needs you",
  review: "✓ Review",
  review_thin: "✓ Review",
  declined: "⊘ Declined",
  failed: "✕ Failed",
  unknown: "? Unknown",
  accepted: "✓ Accepted",
  dropped: "⊘ Dropped",
});
const TASK_CARD_AGENT_RUN_TONES = new Set([
  "asks", "failed", "review", "thin", "live", "pending", "checking", "settled", "neutral",
]);
const TASK_CARD_AGENT_BAR_CELLS = 12;

// The configured agents folder, as Ledger Tools reads it. A config it would
// refuse means the default there too.
function taskCardAgentFolder(options = {}) {
  try {
    const snapshot = sharedConfigSnapshot(options || {});
    const agents = snapshot && snapshot.status === "ok" && snapshot.parsed && snapshot.parsed.agents;
    const folder = agents && typeof agents.folder === "string" ? agents.folder.trim().replace(/\/+$/, "") : "";
    return folder || AGENT_LINK_STRIP_DEFAULT_FOLDER;
  } catch (_error) {
    return AGENT_LINK_STRIP_DEFAULT_FOLDER;
  }
}

// Every agent link on a line with its place, by the rule of `stripAgentLinks`:
// no embeds and nothing in code.
function taskCardAgentLinkTokens(line, folder = AGENT_LINK_STRIP_DEFAULT_FOLDER) {
  const text = String(line || "");
  const links = [];
  if (!text.includes("[[")) return [];
  const masked = agentLinkStripMaskCode(text);
  const prefix = `${folder}/`.toLowerCase();
  for (let open = masked.indexOf("[["); open >= 0;) {
    const close = masked.indexOf("]]", open + 2);
    if (close < 0) break;
    const inner = text.slice(open + 2, close);
    const pathPart = agentLinkStripTarget(inner).replace(/\.md$/i, "");
    if (text[open - 1] !== "!" && pathPart.toLowerCase().startsWith(prefix)) {
      const alias = inner.includes("|") ? inner.slice(inner.indexOf("|") + 1).replace(/^\s*🤖\s*/u, "").trim() : "";
      links.push({ pathPart, name: alias || pathPart.split("/").pop(), start: open, end: close + 2 });
    }
    open = masked.indexOf("[[", close + 2);
  }
  return links;
}

// The agents a task line links, with one entry for a note linked twice.
function taskCardAgentLinks(line, folder) {
  const links = new Map();
  for (const { pathPart, name } of taskCardAgentLinkTokens(line, folder)) links.set(pathPart.toLowerCase(), { pathPart, name });
  return [...links.values()];
}

function taskCardAgentsApi(app) {
  const plugins = app && app.plugins && app.plugins.plugins;
  const api = plugins && plugins["bob-ledger-tools"] && plugins["bob-ledger-tools"].api;
  const agents = api && api.taskAgents;
  return agents && Number(agents.version) >= 1 && typeof agents.forTask === "function" ? agents : null;
}

// `{ api, list }`: one row for each linked agent, the most urgent first. A
// link nobody could answer for comes last with a null `entry`, so an agent is
// never silently missing. `id` is the link, which survives a repaint.
function taskCardAgentRuns(api, { path, rawLine }, folder) {
  const links = taskCardAgentLinks(rawLine, folder);
  let entries = [];
  let answered = false;
  if (api && String(rawLine || "").includes("[[")) {
    try {
      const reply = api.forTask({ path, text: rawLine });
      answered = Array.isArray(reply);
      if (answered) entries = reply.filter((entry) => entry && typeof entry.pathPart === "string" && entry.pathPart);
    } catch (_error) {
      answered = false;
    }
  }
  const list = entries.map((entry) => ({
    id: entry.pathPart.toLowerCase(), pathPart: entry.pathPart, name: String(entry.name || entry.stem || ""), entry,
  }));
  const seen = new Set(list.map(({ id }) => id));
  for (const { pathPart, name } of links) {
    const id = pathPart.toLowerCase();
    if (!seen.has(id)) list.push({ id, pathPart, name, entry: null });
  }
  return { api: answered, list };
}

function taskCardAgentCan(entry, action) {
  return Boolean(entry && Array.isArray(entry.actions) && entry.actions.includes(action));
}

// A canceled task's run that has not ended, whatever its own state still says.
function taskCardAgentIsStopping(entry) {
  return /^◌ stopping\b/i.test(String(entry.text || ""));
}

// The state as `<shape> <word>`. The chip's own words are not enough: a hand
// bound agent's chip is only `● 12m`.
function taskCardAgentRunWord(entry) {
  if (!entry) return "⋯ No status";
  const text = String(entry.text || "");
  if (entry.redoPending) return "◌ Changes requested";
  if (taskCardAgentIsStopping(entry)) return "◌ Stopping";
  if (entry.tone === "checking") return "◌ Checking";
  const word = Object.hasOwn(TASK_CARD_AGENT_RUN_STATES, entry.state) ? TASK_CARD_AGENT_RUN_STATES[entry.state] : "";
  if (!word) return entry.readable ? "⋯ Unknown state" : "⋯ No status";
  // Amber on a review means something is missing, so say what.
  const missing = entry.tone === "thin" ? /(no evidence|(?:\d+ )?changes? missed)/.exec(text) : null;
  return missing ? `${word}, ${missing[1]}` : word;
}

// The Agent Card's status line without the progress, which has its own place.
function taskCardAgentRunStatus(entry) {
  const status = String((entry && entry.status) || "");
  const progress = entry && entry.progress ? entry.progress.text : "";
  if (!progress || !status.includes(progress)) return status;
  return status.replace(progress, "").split(" · ").map((part) => part.trim()).filter(Boolean).join(" · ");
}

// What the run is doing: `{ label, count, bar }`. Only real counts get a bar.
function taskCardAgentRunProgress(entry) {
  const progress = entry && entry.progress;
  const mode = String((entry && entry.modeLabel) || "");
  if (!progress) return { label: mode, count: "", bar: null };
  const { text, done, total } = progress;
  if (!(total > 0) || !(done >= 0 && done <= total)) return { label: String(text), count: "", bar: null };
  const cells = Math.min(total, TASK_CARD_AGENT_BAR_CELLS);
  const share = Math.round((done / total) * cells);
  // A long epic is scaled. It still never looks empty or full too early.
  const filled = done === 0 || done === total ? share : Math.min(cells - 1, Math.max(1, share));
  return {
    label: String(text).replace(/\d+\/\d+$/, "").replace(/[\s·:–—-]+$/u, "") || mode || "Progress",
    count: `${done} of ${total}`,
    bar: { cells, filled },
  };
}

function taskCardAgentClip(text, max = 48) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// The Agent row's detail on the card's first screen, for the first agent.
function taskCardAgentRunLine({ api, list }) {
  const [{ name, entry }] = list;
  const more = list.length > 1 ? ` +${list.length - 1}` : "";
  if (!api || !entry) return `🤖 ${name}${more}`;
  const says = !entry.readable || ["held", "failed", "declined", "dropped"].includes(entry.state);
  return [
    taskCardAgentRunWord(entry),
    says && !entry.redoPending ? taskCardAgentClip(taskCardAgentRunStatus(entry)) : "",
    entry.progress ? taskCardAgentClip(String(entry.progress.text)) : entry.modeLabel,
    entry.machine ? `@${entry.machine.name}` : "",
  ].filter(Boolean).join(" · ") + more;
}

// Whether a new run may start: every link is read, and every run is over for
// dispatch. `hint` is for the row, `reason` says it after a key press.
function taskCardAgentRunAgain({ api, list }, { armed = false } = {}) {
  const no = (hint, reason = hint) => ({ ok: false, hint, reason });
  if (!list.length) return no("No agent has run yet");
  if (armed) return no("Already armed", "The next run is already armed. Press x to take it back");
  if (!api) return no("Needs a current Bob Ledger Tools", "Can't tell if this run is over. Update Bob Ledger Tools");
  const blocked = list.find(({ entry }) => !entry || entry.canRunAgain !== true);
  if (!blocked) {
    const [{ entry }] = list;
    const reviewed = ["review", "review_thin"].includes(entry.state) && taskCardAgentCan(entry, "request-changes");
    return {
      ok: true, reason: "",
      hint: list.some((run) => run.entry.logs === true)
        ? list.length > 1 ? "Files these runs in the Agent Log first" : "Files this run in the Agent Log first"
        : reviewed ? "Request changes sends feedback with the next run"
        : list.length > 1 ? `Its link replaces these ${list.length}` : "With the saved recipe",
    };
  }
  const { name, entry } = blocked;
  if (!entry || !entry.readable || !entry.state) return no(`Can't tell if ${taskCardAgentClip(name, 32)} is over`);
  if (entry.superseded) return no(`A newer run replaced ${taskCardAgentClip(name, 32)}`);
  if (entry.redoPending) return no("Changes are already requested");
  return list.length > 1
    ? no("After these runs end", `${name} hasn't ended yet`)
    : no("After this run ends", "This run hasn't ended yet");
}

// The logged runs that a request has to wait for, in the shape of
// `agentWaitsOfTask`, or null. An older Ledger Tools can't say.
function taskCardAgentStopWait(api, { path, contents, line }) {
  try {
    const stopping = api && typeof api.stopping === "function" ? api.stopping({ path, contents, line }) : [];
    if (!stopping.length) return null;
    const [{ name, machine }] = stopping;
    const runs = `${name}${stopping.length > 1 ? ` and ${stopping.length - 1} more` : ""}`;
    const where = machine ? ` on ${machine}` : "";
    return {
      chip: `◌ Waiting for ${runs} to stop${where}`, amber: false,
      text: `Starts once ${runs} ${stopping.length > 1 ? "have" : "has"} stopped${where}`,
    };
  } catch (_error) {
    return null;
  }
}

// The first row, named for the reason to go there. It promises only what the
// Agent Card offers for this run, on this device, with the current settings.
function taskCardAgentOpenRow({ entry }) {
  const card = (hint) => ({ name: "Open agent card", hint });
  if (!entry) return { name: "Open agent note", hint: "Its record and history" };
  if (entry.superseded) return card("A newer run replaced this one");
  if (entry.redoPending) return card("Your changes go with the next run");
  if (entry.state === "needs_you") {
    return entry.gateReady ? { name: "Answer", hint: "It waits for your answer" }
      : card("It needs you, but can't be answered here");
  }
  if (entry.state === "review" || entry.state === "review_thin") {
    const verbs = [
      taskCardAgentCan(entry, "accept") ? "accept" : "", taskCardAgentCan(entry, "request-changes") ? "request changes" : "",
    ].filter(Boolean).join(" or ");
    return verbs ? { name: "Review", hint: `Read what it did, then ${verbs}` } : card("What it did, history and notes");
  }
  if (entry.state === "failed" || entry.state === "declined") {
    return {
      name: "See what happened",
      hint: taskCardAgentCan(entry, "request-changes") ? "Read why, or request changes" : "The reason, history and notes",
    };
  }
  return card("Progress, history and notes");
}

// `stage` is `{ note, pick, runs, lost }`. The picked agent is kept by its
// link, and the most urgent one stands in when that link is gone.
function taskCardAgentPicked({ runs, pick }) {
  return runs.list.find(({ id }) => id === pick) || runs.list[0] || null;
}

// The run face: a linked task that is not being composed.
function taskCardAgentRunView(session, stage) {
  const { runs } = stage;
  const { armed, closed } = session;
  const several = runs.list.length > 1;
  const picked = taskCardAgentPicked(stage);
  const again = taskCardAgentRunAgain(runs, session);
  const open = taskCardAgentOpenRow(picked);
  const rows = [{ id: "launch", key: "⏎", ...open, enabled: true, main: !several }];
  if (!closed) {
    if (armed) rows.push({ id: "take-back", key: "x", name: "Take back", hint: "Removes #agent and keeps the recipe", enabled: true });
    rows.push({
      id: "edit", key: "e", name: armed ? "Take back and edit" : "Edit recipe",
      hint: armed ? "Nothing starts while you type" : "For the next run", enabled: true,
    });
    rows.push({ id: "again", key: "n", name: "Run again", hint: again.hint, enabled: again.ok });
  }
  return {
    status: taskCardAgentStatus(session, runs.list.length, stage.waits),
    runs: runs.list.map((run, index) => {
      const { entry } = run;
      const [, shape, word] = /^(\S+) (.*)$/.exec(taskCardAgentRunWord(entry));
      const progress = taskCardAgentRunProgress(entry);
      return {
        id: run.id, key: several && index < 9 ? String(index + 1) : "", selected: run === picked,
        name: run.name, shape, word,
        tone: entry && TASK_CARD_AGENT_RUN_TONES.has(entry.tone) ? entry.tone : "neutral",
        mark: entry && entry.mark ? { kind: String(entry.mark.kind || ""), text: String(entry.mark.text || "") } : null,
        machine: entry && entry.machine ? { ...entry.machine } : null,
        duration: String((entry && entry.duration) || ""),
        ...progress,
        extra: [progress.label !== (entry && entry.modeLabel) && entry && entry.modeLabel, entry && entry.size]
          .filter(Boolean).join(" · "),
        status: taskCardAgentRunStatus(entry), tooltip: String((entry && entry.tooltip) || run.pathPart),
      };
    }),
    rows,
    message: stage.note ? { tone: "warning", text: stage.note }
      : { tone: "muted", text: runs.api ? "" : "Update Bob Ledger Tools to see how it's going" },
    actions: [
      { id: "launch", key: "⏎", label: open.name, enabled: true },
      { id: "back", key: "Esc", label: "Back", enabled: true },
    ],
  };
}
