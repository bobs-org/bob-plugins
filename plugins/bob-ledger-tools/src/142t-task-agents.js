// --- Task agents: every run one task line links (api.taskAgents v1) ---------
// What a task's own surface says about its agents: each linked run as plain
// text and facts, the one that needs Bryan first, and whether a new run may
// start after it. The words, the tone, and the actions are the chip's and the
// Agent Card's own, so all three always agree. Pure and synchronous.

// The states sase-bob's ledger calls terminal: the run is over, so a new
// request may start the next one.
const TASK_AGENT_OVER_STATES = Object.freeze([
  "review", "review_thin", "failed", "declined", "dropped", "accepted",
]);
// Attention order after the agent walk's three groups. The first two match
// `taskLinkAgentMarkRank`.
const TASK_AGENT_RANKS = Object.freeze({ held: 3, live: 4, settled: 5, superseded: 6 });
const TASK_AGENT_REDO_WORD = "Changes requested";

// Note text as one printable line. Nothing is cut: the reader decides.
function taskAgentText(value) {
  return agentChipTrim(
    String(value || "").replace(/[\s\u0085]+/g, " ").replace(AGENT_WALK_UNPRINTABLE_RE, ""),
    Infinity,
  );
}

function taskAgentReadable(facts) {
  return Boolean(facts && !facts.damaged && !facts.unindexed);
}

// A `next` pointer means a newer run took over.
function taskAgentSuperseded(facts) {
  return taskAgentReadable(facts) && Array.isArray(facts.next) && facts.next.length > 0;
}

// Redo leaves the old state on the note while it asks for another run. Dispatch
// answers it only in the states redo is allowed from, so the key that a dropped
// or accepted note keeps is spent.
function taskAgentRedoPending(facts) {
  return taskAgentReadable(facts) && Boolean(facts.changeRequest) && !taskAgentSuperseded(facts) &&
    AGENT_CARD_ACTION_STATES["request-changes"].includes(facts.state);
}

// `{ text, done, total }`, or null without progress. The counts are null unless
// the text ends in a usable `n/m`.
function taskAgentProgress(facts) {
  const text = taskAgentReadable(facts) ? taskAgentText(facts.progress) : "";
  if (!text) return null;
  const match = /(?:^|\s)(\d{1,6})\/(\d{1,6})$/.exec(text);
  const done = match ? Number(match[1]) : null;
  const total = match ? Number(match[2]) : null;
  const counted = total !== null && total > 0 && done <= total;
  return Object.freeze({ text, done: counted ? done : null, total: counted ? total : null });
}

function taskAgentRank(facts) {
  if (taskAgentSuperseded(facts)) return TASK_AGENT_RANKS.superseded;
  const waiting = agentWalkGroupIndex(facts);
  if (waiting >= 0) return waiting;
  if (!taskAgentReadable(facts)) return TASK_AGENT_RANKS.settled;
  // A requested redo is the next run waiting to start.
  if (taskAgentRedoPending(facts)) return TASK_AGENT_RANKS.live;
  const rank = taskLinkAgentMarkRank(facts.state);
  return rank === TASK_AGENT_RANKS.held || rank === TASK_AGENT_RANKS.live ? rank : TASK_AGENT_RANKS.settled;
}

// The chip of a returned run that Bryan sent back; its own chip still says
// Review or Failed.
function taskAgentRedoPill(facts) {
  const machine = facts.machine || null;
  return {
    text: [AGENT_CHIP_STATES.queued.shape + " " + TASK_AGENT_REDO_WORD, machine && machine.name]
      .filter(Boolean).join(" · "),
    tone: AGENT_CHIP_STATES.queued.tone,
    label: facts.agent + " · " + TASK_AGENT_REDO_WORD.toLowerCase() + ", waiting for the next run",
    machine,
    mark: null,
  };
}

// One frozen entry. `note` is `{ file, facts }` as the Agent Card reads it.
function taskAgentEntry(token, note, context) {
  const { file, facts } = note;
  const card = agentCardModel(facts, {
    stem: token.stem,
    lineText: context.lineText,
    now: context.now,
    hasNote: Boolean(file),
    cardActionsEnabled: context.cardActionsEnabled,
    runLog: context.runLog,
    folder: context.folder,
  });
  const readable = taskAgentReadable(facts);
  const known = readable && Object.prototype.hasOwnProperty.call(AGENT_CHIP_STATES, facts.state);
  const superseded = taskAgentSuperseded(facts);
  const redoPending = taskAgentRedoPending(facts);
  const pill = redoPending ? taskAgentRedoPill(facts) : card.pill;
  return Object.freeze({
    stem: token.stem,
    pathPart: token.pathPart,
    name: agentWalkName(card.name, token.stem),
    origin: readable ? taskAgentText(facts.origin) : "",
    readable,
    state: known ? facts.state : "",
    text: taskAgentText(pill.text),
    tone: pill.tone,
    mark: pill.mark || null,
    tooltip: taskAgentText(pill.label),
    machine: pill.machine || null,
    modeLabel: card.modeLabel,
    size: card.size,
    duration: agentCardDuration(facts, context.now),
    status: taskAgentText(card.status),
    progress: taskAgentProgress(facts),
    superseded,
    redoPending,
    canRunAgain: known && (TASK_AGENT_OVER_STATES.includes(facts.state) || agentRunIsLogged(facts)) &&
      !superseded && !redoPending,
    // Whether Run again files this run in the task's Agent Log first.
    logs: card.logKind === "log",
    actions: Object.freeze(card.actions
      .filter((action) => action.enabled && action.id !== "close")
      .map((action) => action.id)),
    gateReady: card.gateReady && context.gateAnswers(),
  });
}

// The runs one task line links, most urgent first; within a group the later
// link wins, as on the agent walk. A note linked twice counts once, at its
// later link. `context` is `{ folder, noteFor, now, cardActionsEnabled, runLog,
// gateAnswers }`, where `noteFor(token)` answers `{ file, facts }`.
function taskAgentsFromLine(lineText, context) {
  const text = String(lineText || "");
  const links = new Map();
  for (const token of agentLinkTokens(text, context.folder)) {
    const key = token.pathPart.toLowerCase();
    links.delete(key);
    links.set(key, token);
  }
  const options = { ...context, lineText: text };
  const rows = Array.from(links.values()).map((token, index) => {
    try {
      const note = context.noteFor(token);
      return { index, rank: taskAgentRank(note.facts), entry: taskAgentEntry(token, note, options) };
    } catch (_error) {
      // A run that cannot be read is still a run this task links.
      return {
        index,
        rank: TASK_AGENT_RANKS.settled,
        entry: taskAgentEntry(token, { file: null, facts: null }, options),
      };
    }
  });
  rows.sort((left, right) => left.rank - right.rank || right.index - left.index);
  return Object.freeze(rows.map((row) => row.entry));
}
