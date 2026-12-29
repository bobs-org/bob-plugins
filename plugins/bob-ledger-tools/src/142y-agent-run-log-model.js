// --- Log run: when a run may be filed, and what the card says about it --------
// `bob agents drop --log` files a run that is over in its task's Agent Log
// (bob-cli `docs/agents.md`, "Log a run"). Here are only the rules and the
// words, so that the Agent Card, the Task Card and the `#agent` capsule agree.
// Bob has the last word on every run. Pure and synchronous.

const AGENT_RUN_LOG_CONFIG_KEY = "agents.run_log";
const AGENT_RUN_LOG_LABELS = Object.freeze({ log: "Log run", stop: "Stop and log" });
// Bob's `logged_state` and `outcome` as the words of an entry (`264c`), with the
// tone of the pill that shows them.
const AGENT_RUN_LOG_RESULTS = Object.freeze({
  done: Object.freeze({ text: "✓ Done", tone: "review" }),
  partial: Object.freeze({ text: "◐ Partial", tone: "thin" }),
  declined: Object.freeze({ text: "⊘ Declined", tone: "settled" }),
  failed: Object.freeze({ text: "✕ Failed", tone: "failed" }),
  stopped: Object.freeze({ text: "⊘ Stopped", tone: "settled" }),
});

// One switch of the shared Bob config, such as `agents.run_log`. Anything but
// `true`, and a config that can't be read, means off.
function agentConfigSwitch(name, options = {}) {
  try {
    const fsModule = options.fsModule === undefined ? planRequireOptionalNodeModule("fs") : options.fsModule;
    if (!fsModule) return false;
    const parser = options.parseYaml === undefined ? parseYaml : options.parseYaml;
    if (typeof parser !== "function" || typeof sharedConfigBooleanViaSnapshot !== "function") return false;
    const args = {
      configPath: options.configPath || sharedConfigPath(options),
      env: options.env,
      osModule: options.osModule,
      fsModule,
      parseYaml: parser,
    };
    const [section, key] = name.split(".");
    const result = sharedConfigBooleanViaSnapshot(
      args,
      (parsed) => parsed && parsed[section] && parsed[section][key],
      false,
    );
    return Boolean(result && result.handled && result.value === true);
  } catch (_error) {
    return false;
  }
}

function agentRunIsLogged(facts) {
  return Boolean(facts) && !facts.damaged && !facts.unindexed && Boolean(facts.loggedAt);
}

// Whether the run got to work. `needs_you` alone does not say so: a launch
// approval has that state too.
function agentRunHasStarted(facts) {
  return Boolean(facts.launchedAt || facts.outcome || facts.hostOutcome) ||
    Number.isInteger(facts.hostCommits) || Number.isInteger(facts.hostArtifacts) ||
    ["review", "review_thin", "failed", "declined"].includes(facts.state);
}

// What `d` does to a run besides today's Drop: `log`, `stop` (it may still be
// working, so ask first), or "" for a run that can't be filed. `context` is
// `{ runLog, stem, lineText, canceled, folder }`.
//
// A logged run whose link is still on its open task was cut short between Bob's
// two writes, and the same command finishes it.
function agentRunLogKind(facts, context) {
  try {
    if (!context.runLog || !taskAgentReadable(facts) || facts.origin !== "dispatch") return "";
    if (context.canceled || agentChipLineClosed(context.lineText)) return "";
    if (facts.loggedAt) {
      const isLinked = agentChipLineStatus(context.lineText) !== null &&
        agentLinkTokens(context.lineText, context.folder).some((token) => token.stem === context.stem);
      return isLinked ? "log" : "";
    }
    // A change request starts the next run itself.
    if (facts.changeRequest || !agentRunHasStarted(facts)) return "";
    if (["review", "review_thin", "failed", "declined", "dropped"].includes(facts.state)) return "log";
    return ["needs_you", "unknown"].includes(facts.state) ? "stop" : "";
  } catch (_error) {
    return "";
  }
}

// The machine that would stop the run, or "".
function agentRunMachineName(facts) {
  return (facts.machine && facts.machine.name) || agentChipTrim(facts.dispatchHost, AGENT_MACHINE_NAME_MAX);
}

// `run_result` in bob-cli `agents/log_run.rs`: how a logged run ended. Its note
// says `dropped` once it is settled, so `logged_state` is what counts.
function agentRunLogResult(facts) {
  const state = facts.loggedState || facts.state;
  const outcome = String(facts.outcome || "").toLowerCase();
  const returned = ["done", "partial", "declined"].includes(outcome) ? outcome : "";
  if (state === "failed" || state === "declined") return AGENT_RUN_LOG_RESULTS[state];
  if (["review", "review_thin", "accepted"].includes(state)) return AGENT_RUN_LOG_RESULTS[returned || "done"];
  if (state === "unknown" || state === "dropped") {
    return AGENT_RUN_LOG_RESULTS[returned || (facts.hostOutcome === "failed" ? "failed" : "stopped")];
  }
  return AGENT_RUN_LOG_RESULTS.stopped;
}

// The pill and the status line of a logged run.
function agentRunLogCardFacts(facts) {
  const { text, tone } = agentRunLogResult(facts);
  const at = agentCardStamp(facts.loggedAt);
  const machine = agentRunMachineName(facts);
  const logged = `Logged${at ? ` ${at}` : ""}`;
  return Object.freeze({
    pill: Object.freeze({
      text, tone, state: "logged", label: [facts.agent, text.slice(2), logged.toLowerCase()].filter(Boolean).join(" · "),
    }),
    status: [
      logged,
      facts.logSettledAt ? "" : `◌ stopping${machine ? ` on ${machine}` : ""}`,
      facts.reason,
    ].filter(Boolean).join(" · "),
  });
}

// What the key does besides filing the run, or "" when nothing can be left.
function agentRunLogNote(facts, kind) {
  if (kind !== "log" || facts.loggedAt || !["failed", "dropped"].includes(facts.state)) return "";
  const machine = agentRunMachineName(facts);
  return `Log run also stops anything still running${machine ? ` on ${machine}` : ""}`;
}

// The one question before a run that may still be working is stopped.
function agentRunLogQuestion(facts, name) {
  const machine = agentRunMachineName(facts);
  return Object.freeze({
    title: `Stop ${name}${machine ? ` on ${machine}` : ""} and log it?`,
    detail: facts.state === "needs_you"
      ? "It waits for your answer. Its agents stop, and its open bead is canceled."
      : "It may still be working. Its agents stop, and a bead that is still open is canceled.",
  });
}

function agentRunLogArgs(stem, state, keepRecipe) {
  const safeStem = agentCardSafeStem(stem);
  if (!safeStem || !state) return null;
  return ["agents", "drop", "-a", safeStem, "--log", ...(keepRecipe ? ["--keep-recipe"] : []),
    "--expect-state", state, "-f", "json"];
}

// Bob's reply, for `bobSpawnJson`. A bob without `--log` prints a usage error
// instead of JSON.
function agentRunLogDecode(stdout, stderr, exitCode) {
  const reply = agentCardDecodeVerbResponse(stdout, stderr, exitCode);
  if (reply.ok) {
    const { log } = reply.report;
    return log && typeof log === "object" ? reply
      : { ok: false, code: "unsupported", message: "" };
  }
  return reply.code === "bad-json" && /unexpected argument/i.test(String(stderr || ""))
    ? { ok: false, code: "unsupported", message: "" } : reply;
}

const AGENT_RUN_LOG_PROBLEMS = Object.freeze({
  "save-failed": "Obsidian could not save the task's note",
  unavailable: "This run can't be logged from here",
  unsupported: "Update bob to log runs",
  run_log_off: "The Agent Log is off in Bob's config",
  agent_refused: "Only Bryan can log a run",
  state_conflict: "This run changed. Reopen the card and try again",
  redo_pending: "Your change request already starts the next run",
  run_logged: "This run is logged already",
  run_not_started: "This run never started, so there is nothing to log",
  agent_not_linked: "The task no longer links this run",
  task_closed: "This task is closed",
  task_not_found: "Its task can't be found",
  note_queue_pending: "A change to this task is still on its way. Try again in a moment",
  stale_note: "The task's note changed meanwhile. Try again to finish",
  // The write may have landed all the same, and a repeat never files it twice.
  timeout: "Bob took too long. Check the task, then try again",
  "bob-not-found": "Bob isn't available on this device",
});

// Why a run was not logged, as one sentence without its full stop.
function agentRunLogProblem(result) {
  const { code = "", message = "" } = result || {};
  if (Object.prototype.hasOwnProperty.call(AGENT_RUN_LOG_PROBLEMS, code)) return AGENT_RUN_LOG_PROBLEMS[code];
  return answerCardSentence(agentChipTrim(message, 200)).replace(/\.$/, "") || "Bob could not log this run";
}

// What Bob did, for the notice. `log` is the report's own object.
function agentRunLogReceipt(log, keptForTag) {
  const parts = [];
  if (log.entry === "deleted") parts.push("This run was logged before, and its entry stays deleted.");
  else if (log.task_recipe === "removed") parts.push("Logged. The recipe moved to the Agent Log.");
  else if (log.entry === "added" && log.recipe === "not_saved") {
    parts.push("Logged without its recipe, which Bob had not saved.");
  } else if (log.task_recipe === "kept" && keptForTag) parts.push("Logged. The next run keeps this recipe.");
  else if (log.task_recipe === "kept" && (log.recipe === "saved" || log.recipe === "none")) parts.push("Logged. Your new recipe is unchanged.");
  else if (log.task_recipe === "kept") parts.push("Logged. The recipe also stays on the task.");
  else parts.push("Logged.");
  if (log.may_be_running === true) {
    const owner = agentChipTrim(log.owner, AGENT_MACHINE_NAME_MAX);
    parts.push(owner ? `${owner} stops what is left of it.` : "What is left of it stops.");
  }
  return parts.join(" ");
}

function agentRunLogNotice(result) {
  return result && result.ok
    ? agentRunLogReceipt(result.report.log, result.keptForTag)
    : `Not logged. ${agentRunLogProblem(result)}.`;
}

// --- The Agent Log of one task ------------------------------------------------

// `agent_log::runs_of`: the runs filed in the Agent Log of the task on the
// zero-based `line` of a note model, as `{ pathPart, stem, lineIndex }`. A line
// that is no entry is left out.
function agentLogRunsOf(note, line, folder) {
  const headers = new Set();
  const runs = [];
  for (const row of note.rows) {
    if (row.ownerLine !== line) continue;
    if (row.role === "log-header" && row.kind === "agent") headers.add(row.lineIndex);
    if (!agentLogIsEntryRow(row) || !headers.has(note.markdown.parents[row.lineIndex])) continue;
    const text = note.texts[row.lineIndex];
    const head = agentLogEntryHead(text, folder);
    const link = head && agentLinkTokens(text, folder)[0];
    if (link) runs.push({ pathPart: link.pathPart, stem: link.stem, lineIndex: row.lineIndex });
  }
  return runs;
}

// `demo-2 to stop on apollo`, with the others counted, or "".
function agentStoppingRunsText(stopping) {
  if (!stopping.length) return "";
  const [{ name, machine }] = stopping;
  const more = stopping.length > 1 ? ` and ${stopping.length - 1} more` : "";
  return `${name}${more} to stop${machine ? ` on ${machine}` : ""}`;
}
