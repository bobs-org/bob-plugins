// bob-agent-wait-copy-twin-v1
// What the plugins say about a relation link that holds an agent. The words
// belong to bob-cli (`relation_successors/copy.rs`, contract
// `docs/task-relations.md` §24.6) and are driven by the copied
// `relation_successor` copy vectors. One text in task-status-cycler and
// bob-navigation-hotkeys: keep both copies byte-identical. It also holds the two
// signs that an agent has a task already.

const AGENT_WAIT_COPY_HOLDS = "⧗ holds agents";
const AGENT_WAIT_COPY_STATES = Object.freeze({
  finished: ["task_done", "agent_done"],
  waiting: ["agent_active", "agent_requested", "redo_pending", "agent_unreadable"],
  not_started: ["no_agent", "agent_dropped", "agent_logged"],
  needs_you: [
    "agent_asks", "agent_failed", "agent_partial", "agent_declined", "agent_unknown", "request_refused",
  ],
  refused: ["target_canceled", "target_missing", "target_ambiguous", "not_a_task", "loop"],
});
const AGENT_WAIT_COPY_REFUSALS = Object.freeze({
  target_canceled: "was canceled",
  target_ambiguous: "is not the only task with its link",
  not_a_task: "is not a task",
});

function agentWaitCopyState(reason) {
  return Object.keys(AGENT_WAIT_COPY_STATES)
    .find((state) => AGENT_WAIT_COPY_STATES[state].includes(reason)) || "waiting";
}

// A task beside words about its agent. Its tags and agent links would say the
// same thing twice, so the title leaves them out.
function agentWaitCopyTitle(text) {
  return stripAgentLinks(relationCopyText(text))
    .split(/\s+/u)
    .filter((word) => word && !/^#(?=.*[^0-9])[\p{Alphabetic}\p{N}_/-]+$/u.test(word))
    .join(" ")
    .replace(/!?\[\[([^\]\n]*)\]\]/g, (_link, inner) => {
      const bar = inner.lastIndexOf("|");
      return bar >= 0 ? inner.slice(bar + 1) : inner.replace(/#\^.*$/, "").split("/").pop();
    });
}

// Why a task that an agent has is not offered.
function agentWaitCopyHeld(source, startsAfter) {
  const name = relationCopyQuote(agentWaitCopyTitle(source));
  return relationCopyText(startsAfter)
    ? `${name} has an agent · it starts when ${relationCopyQuote(agentWaitCopyTitle(startsAfter))} lands`
    : `${name} already has an agent`;
}

// The fold's part for the sources that agents have, or "".
function agentWaitCopyFold(sources) {
  const names = relationCopyList(sources);
  if (names.length > 1) return `${names.length} have agents`;
  return names.length ? `${relationCopyQuote(agentWaitCopyTitle(names[0]))} has an agent` : "";
}

function agentWaitCopyHint(source) {
  return `${relationCopyQuote(agentWaitCopyTitle(source))} already has an agent, so it is never offered`;
}

// What a completion line adds for the agents that nothing holds any more.
function agentWaitCopyStarts(count) {
  const agents = Math.max(0, Math.floor(Number(count) || 0));
  return agents ? ` · starts ${agents} agent${agents === 1 ? "" : "s"}` : "";
}

// The receipt of completed tasks (`{ text }` each) that start agents, or "".
function agentWaitCopyReceipt(completed, count) {
  const starts = agentWaitCopyStarts(count);
  if (!starts) return "";
  return completed.length === 1
    ? `✓ ${relationCopyTruncate(agentWaitCopyTitle(completed[0].text))}${starts}`
    : `✓ ${completed.length} tasks${starts}`;
}

function agentWaitCopyRename(label, newName) {
  const holds = `${relationCopyQuote(label)} holds agents in config.yml — `;
  return relationCopyText(newName)
    ? `${holds}add ${relationCopyQuote(newName)} to relations.agent_wait_labels, or its links stop holding agents`
    : `${holds}check relations.agent_wait_labels`;
}

// What a label that holds agents does to one link, before it is written.
// `wait` is `{ tagged, reason, working }`, with `working` such as
// `running 12m`. `offers` is false for a label that offers nothing. `others`
// names the other unfinished tasks that hold the source.
function agentWaitCopyMessage({ source, target, wait, blocked, offers, others }) {
  const from = relationCopyQuote(source);
  const to = relationCopyQuote(target);
  const state = agentWaitCopyState(wait.reason);
  // Worth saying before the tag is there: it would never start.
  if (wait.reason === "loop") return `⚠ ${to} already waits for ${from} · neither would start`;
  if (wait.tagged !== true) {
    const agent = state === "finished"
      ? "a tagged agent starts right away"
      : `a tagged agent waits for ${to}`;
    return offers === false
      ? `⧗ ${from} has no agent yet · ${agent}`
      : `🪢 Offers ${from} when ${to} is parked or done · ${agent}`;
  }
  if (state === "refused") {
    return `⚠ ${to} ${AGENT_WAIT_COPY_REFUSALS[wait.reason] || "can't be found"} · ${from} would not start`;
  }
  const more = relationCopyList(others);
  if (state === "finished") {
    const then = more.length
      ? `still waits for ${relationCopyQuote(more[0])}${more.length > 1 ? ` and ${more.length - 1} more` : ""}`
      : blocked === true ? "starts once unblocked" : "starts right away";
    return `⧗ ${to} has landed · ${then}`;
  }
  const lands = more.length ? `${to} and ${more.length} more land` : `${to} lands`;
  const progress = { needs_you: "needs you", not_started: "not started" }[state] || relationCopyText(wait.working);
  return `⧗ ${blocked === true ? "Starts once unblocked and" : "Starts after"} ${lands}${progress ? ` · ${progress}` : ""}`;
}

// One field of a copy vector about agents, or undefined for the vectors that
// the relation copy answers itself.
function agentWaitCopyValue(input, key) {
  if (key === "message" && input.agent_wait) {
    return agentWaitCopyMessage({ ...input, wait: input.agent_wait });
  }
  if (key === "suffixes") return input.counts.map(agentWaitCopyStarts);
  if (key === "old_name") return agentWaitCopyRename(input.label, input.new_name);
  if (key === "taken_name") return agentWaitCopyRename(input.label, "");
  if (key === "list_row" && input.new_name) return AGENT_WAIT_COPY_HOLDS;
  if (key === "hint" && !input.typed) return agentWaitCopyHint(input.source);
  return undefined;
}

const RELATION_AGENT_OVER_STATES = Object.freeze([
  "review", "review_thin", "declined", "failed", "unknown", "accepted", "dropped",
]);

// Whether a task line asks for an agent: a live `#agent`, `#agent_plan` or
// `#agent_research`, not one in code, in a link, or glued to other text.
function relationLineHasAgentTag(line) {
  const text = String(line || "");
  if (!/#agent/i.test(text)) return false;
  const shown = agentLinkStripMaskCode(text)
    .replace(/\[\[[^\]\n]*\]\]/g, (link) => "x".repeat(link.length))
    .replace(/\[[^\]]*\]\([^)]*\)/g, " ");
  return /(?:^|\s)#agent(?:_plan|_research)?(?=$|[\s\])}:.,;!?])/iu.test(shown);
}

// Whether one `api.taskAgents` entry is a run that is still going, or a redo
// that has not started. A note that can't be read holds nothing.
function relationAgentIsWorking(entry) {
  if (!entry || entry.readable !== true || !entry.state || entry.superseded === true) return false;
  return entry.redoPending === true || !RELATION_AGENT_OVER_STATES.includes(entry.state);
}
