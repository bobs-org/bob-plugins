// "Task card: Agent" (Ctrl+Shift+A): which task or run the cursor's line stands
// for, and whether its agent opens the Agent Card or the Agent stage. Plain
// data, read from the note alone. `609a` opens the views.
//
// Ownership follows the physical Markdown index, not `findOwningTaskLine`: that
// one scans backward for a smaller indent, so prose under a later heading would
// still belong to the task above it.

const TASK_AGENT_KEY_CARD_STATES = new Set(["needs_you", "failed", "review", "review_thin", "declined", "accepted"]);
// `agentLogEntryHead` in Bob Ledger Tools (`264c`): bob-cli's
// `agent_log::parse_entry_head`, up to the run's link.
const TASK_AGENT_KEY_LOG_HEAD_RE = new RegExp(
  "^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+\\*\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01]) (?:[01]\\d|2[0-3]):[0-5]\\d\\* — " +
    "(?:✓ Done|◐ Partial|⊘ Declined|✕ Failed|⊘ Stopped) · (?=\\[\\[)",
  "u",
);

// The run a stamped Agent Log entry names, as `{ pathPart, name }`, or null.
function taskAgentKeyLogEntry(line, folder) {
  const text = String(line || "").trimEnd();
  const head = TASK_AGENT_KEY_LOG_HEAD_RE.exec(text);
  const rest = head ? text.slice(head[0].length) : "";
  const [link] = taskCardAgentLinkTokens(rest, folder);
  if (!link || link.start !== 0) return null;
  const after = rest.slice(link.end);
  return after === "" || after.startsWith(" · ") ? link : null;
}

// The agent link under the caret, else the line's first one, or null. The
// configured folder comes first, as in "Open agent card".
function taskAgentKeyLineLink(line, ch, folder) {
  const own = taskCardAgentLinkTokens(line, folder);
  const links = own.length ? own : taskCardAgentLinkTokens(line);
  return links.find(({ start, end }) => ch >= start && ch <= end) || links[0] || null;
}

// What the key is about, for a zero-based `line` and column `ch`:
// - `{ kind: "task", line }`: that task.
// - `{ kind: "link", line }`: the task behind the Task Link on that line.
// - `{ kind: "run", pathPart, name, text }`: one run, and the line that names it.
// - `{ kind: "none" }`.
function taskAgentKeyTarget(content, line, ch = 0, folder = AGENT_LINK_STRIP_DEFAULT_FOLDER) {
  const none = Object.freeze({ kind: "none" });
  const text = String(content || "");
  const { lines } = splitMarkdownContent(text);
  const contexts = getMarkdownLineContextsForLines(lines);
  if (!Number.isInteger(line) || !contexts[line] || !contexts[line].valid || contexts[line].inFrontmatter) return none;
  const { parents, fenced, fences } = taskMarkdownIndex(lines);
  // A line of a fence stands for its opener, whatever its own indent is.
  const place = (at) => (fenced.has(at) ? fences.find(({ openIndex, endIndex }) => at >= openIndex && at < endIndex).openIndex : at);
  const chainOf = (at) => {
    const chain = [];
    for (let next = place(at); Number.isInteger(next); next = parents[next]) chain.push(next);
    return chain;
  };
  const isTask = (at) => !fenced.has(at) && isObsidianTaskAtLine(text, at, contexts, lines);
  const ownerOf = (chain) => chain.find(isTask);
  const task = (at) => Object.freeze({ kind: "task", line: at });
  const run = ({ pathPart, name }, owner) => Object.freeze({ kind: "run", pathPart, name, text: lines[owner] });
  const isTaskLink = (at) => !fenced.has(at) && discoverLinkPickerTargets(text, at, 0).valid;

  if (!lines[line].trim() && !fenced.has(line)) {
    // Between two lines of one task, a blank line is that task's too.
    const [above, below] = [-1, 1].map((step) => {
      let at = line + step;
      while (at >= 0 && at < lines.length && !lines[at].trim()) at += step;
      return contexts[at] && !contexts[at].inFrontmatter ? ownerOf(chainOf(at)) : undefined;
    });
    return above !== undefined && above === below ? task(above) : none;
  }

  const chain = chainOf(line);
  const [at] = chain;
  const owner = ownerOf(chain);
  if (owner !== undefined) {
    if (at === owner) return task(owner);
    // A run in the Agent Log, or anything under it, such as its saved recipe.
    const header = chain.indexOf(owner) - 1;
    const entry = header > 0 && taskReqManagedHeader(lines[chain[header]], [TASK_REQ_AGENT_LOG_EMOJI], ["AGENT LOG", "Agent log"])
      ? taskAgentKeyLogEntry(lines[chain[header - 1]], folder)
      : null;
    if (entry) return run(entry, owner);
    // A requirement or a managed line is its owner's, even one that is only a link.
    if (navReqInfoAtLine(text, at) || taskReqIsManagedLinkLine(lines[at])) return task(owner);
    return isTaskLink(at) ? Object.freeze({ kind: "link", line: at }) : task(owner);
  }
  // Outside any task: a Task Link and the notes under it, as in the daily note.
  const link = chain.find(isTaskLink);
  if (link !== undefined) return Object.freeze({ kind: "link", line: link });
  const agent = fenced.has(line) ? null : taskAgentKeyLineLink(lines[line], ch, folder);
  return agent ? run(agent, line) : none;
}

// Whether this run has something for Bryan to read or answer now. A canceled
// task can still say `needs_you`, so what the run is doing counts first.
function taskAgentKeyOpensCard(entry) {
  return Boolean(entry) && entry.readable === true && !entry.superseded && !entry.redoPending &&
    !taskCardAgentIsStopping(entry) && TASK_AGENT_KEY_CARD_STATES.has(entry.state);
}

// Where the key lands for one task: `{ view: "card", entry }`, `{ view: "stage" }`,
// or `{ view: "", reason }`. `linked` says that the task is behind a Task Link,
// whose picker refuses a closed task. After a card that did not open, `stage`
// is what there is instead.
function taskAgentKeyLanding({ target, linked = false, stageOn = true }, runs) {
  const closed = !OPEN_OBSIDIAN_TASK_STATUSES.has(getObsidianTaskCheckboxStatus(target.rawLine));
  const session = { valid: true, type: linked ? "linked" : "single", targets: [target] };
  const availability = taskCardAgentAvailability(session, () => runs);
  const stage = stageOn && availability.available && !(linked && closed);
  const [first] = runs.list;
  const entry = first ? first.entry : null;
  if (entry && entry.readable && (taskAgentKeyOpensCard(entry) || !stage)) return { view: "card", entry, stage };
  if (stage) return { view: "stage", stage };
  const reason = !availability.available ? availability.unavailableReason
    : first && !runs.api ? "Update Bob Ledger Tools to open the Agent Card"
    : first ? `Could not read ${first.name}'s agent note`
    : "Set agent_card.delegate: true in bob/config.yml to launch an agent";
  return { view: "", reason, stage };
}
