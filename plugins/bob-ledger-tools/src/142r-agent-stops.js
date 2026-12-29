// --- Agent stops: the agents a canceled task takes down ---------------------
// Canceling a task (`[-]`) cancels its bead, and SASE then stops every agent
// that works for it. That takes a minute or more, so until the agent note says
// Dropped the canceled line shows `◌ stopping`. Before the cancel,
// `api.agentStops` tells a preview whom it would stop. Both read the line and
// the note only, and both cover dispatch runs alone: nothing stops the worker
// behind a manual bind. Pure and synchronous; never throws.

// Note states of a run that a cancel still has to end.
const AGENT_UNFINISHED_STATES = Object.freeze(["claimed", "queued", "held", "running", "needs_you"]);
const AGENT_STOPPING = Object.freeze({ shape: "◌", word: "stopping", tone: "pending", state: "stopping" });

// Whether a cancel of the task would stop this run. A note with a `next` run
// has already handed over.
function agentNoteUnfinished(facts) {
  try {
    return Boolean(facts) && !facts.damaged && !facts.unindexed && facts.origin === "dispatch" &&
      AGENT_UNFINISHED_STATES.includes(facts.state) &&
      !(Array.isArray(facts.next) && facts.next.length > 0);
  } catch (error) {
    return false;
  }
}

// The chip of a canceled line, or null when nothing is left to stop: a
// finished run, a manual bind, or a note that cannot be read.
function agentStoppingChipModel(facts, now) {
  return agentNoteUnfinished(facts) ? agentStoppingModel(facts, now, "task canceled") : null;
}

// The chip of a run in an Agent Log: `◌ stopping` until its owner has settled
// it, whatever state it had, then null. The entry itself says how it ended.
function agentLoggedChipModel(facts, now) {
  if (!facts || facts.damaged || facts.unindexed || !facts.loggedAt || facts.logSettledAt) return null;
  return agentStoppingModel(facts, now, "run logged");
}

function agentStoppingModel(facts, now, why) {
  try {
    const { shape, word, tone, state } = AGENT_STOPPING;
    const machine = facts.machine || null;
    const parts = machine
      ? Object.freeze([shape + " " + agentChipTitleWord(word) + " on ", machine.name, ""])
      : null;
    const text = parts ? parts.join("") : shape + " " + word;
    const tooltip = [
      facts.agent,
      text.slice(shape.length + 1),
      why,
      machine && machine.kind === "unknown" ? machine.name + " is not a configured machine" : "",
    ].filter(Boolean).join(" · ");
    return Object.freeze({
      text,
      tooltip,
      state,
      tone,
      neutral: "",
      checking: Boolean(facts.state === "running" && facts.observedAt && agentChipRunningDispatch(facts, now).checking),
      card: true,
      key: [state, text, tooltip].concat(machine ? [machine.color || machine.kind] : []).join("\u0000"),
      ...(machine ? { machine, textParts: parts } : {}),
    });
  } catch (error) {
    return null;
  }
}

// What the run is doing now, for a preview line: `running 12m`,
// `running on apollo · 12m`, `queued for apollo`, or `needs you`.
function agentStopStatus(facts, now) {
  const checking = Boolean(facts.state === "running" && facts.observedAt && agentChipRunningDispatch(facts, now).checking);
  const name = facts.machine ? facts.machine.name : "";
  const word = String(checking ? AGENT_CHIP_CHECKING.word : AGENT_CHIP_STATES[facts.state].word).toLowerCase();
  const join = AGENT_CHIP_MACHINE_JOINS[checking ? "checking" : facts.state] || " · ";
  const phrase = name ? word + join + name : word;
  if (checking) {
    const seen = agentChipElapsed(facts.observedAt, now);
    return seen ? phrase + " · seen " + seen + " ago" : phrase;
  }
  const elapsed = facts.state === "running" ? agentChipElapsed(facts.stateSince, now) : "";
  return elapsed ? phrase + (name ? " · " : " ") + elapsed : phrase;
}

// One `api.agentStops` entry, or null when a cancel would not stop this run.
// `name` is the bead when there is one, as on the Agent Card.
function agentStopEntry(facts, now) {
  try {
    if (!agentNoteUnfinished(facts)) return null;
    return Object.freeze({
      name: facts.bead || facts.agent,
      status: agentStopStatus(facts, now),
      state: facts.state,
      machine: facts.machine ? facts.machine.name : "",
    });
  } catch (error) {
    return null;
  }
}
