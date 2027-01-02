// --- Agent waits: what a tagged task waits for -------------------------------
// Pure twin of bob-cli `src/native/agents/waits.rs` (contract
// `docs/task-relations.md` §24). A label in `relations.agent_wait_labels`,
// such as "starts after", holds the agent of the task it is written on until
// the linked task's work has landed. Both sides run the same vectors
// (`scripts/fixtures/agent_waits/vectors.json`); change the rule in bob first.
//
// Everything outside the task comes through one `env`:
//   rule               `agentWaitRule`
//   folder             the agents folder
//   note(path)         a note model, null without the note, or undefined while
//                      it is still being read
//   resolve(from, name)  `{ path }` or `{ reason }`, as `agentWaitResolve`
//   facts(linkPath)    agent-note facts, null for a missing or damaged note
//   statusType(symbol) the Tasks status type of an unusual checkbox

// Most urgent first. A task starts only when everything it waits for is
// `finished`.
const AGENT_WAIT_STATES = Object.freeze(["refused", "needs_you", "not_started", "waiting", "finished"]);

const AGENT_WAIT_STARTS_ACTIVE = "Starts when its agent is done, or when you check it off";
const AGENT_WAIT_STARTS_OPEN = "Starts when you check it off, or when an agent finishes it";
const AGENT_WAIT_STARTS_FAILED = "Check it off to start this agent anyway";
const AGENT_WAIT_STARTS_MANY = "Starts once each is done or checked off";

// Reason → its state, the reason in plain words about the linked task, and
// what will start the waiting agent (null where there is none).
const AGENT_WAIT_REASONS = Object.freeze({
  task_done: ["finished", "It is checked off", null],
  agent_done: ["finished", "Its work has landed", null],
  agent_active: ["waiting", "Its agent is still working", AGENT_WAIT_STARTS_ACTIVE],
  agent_requested: ["waiting", "Its agent has not started yet", AGENT_WAIT_STARTS_ACTIVE],
  redo_pending: ["waiting", "Its redo has not started yet", AGENT_WAIT_STARTS_ACTIVE],
  agent_unreadable: ["waiting", "Its agent note can't be read yet", AGENT_WAIT_STARTS_ACTIVE],
  no_agent: ["not_started", "No agent works on it", AGENT_WAIT_STARTS_OPEN],
  agent_dropped: ["not_started", "Its agent was dropped", AGENT_WAIT_STARTS_OPEN],
  agent_logged: ["not_started", "Its last run was logged", AGENT_WAIT_STARTS_OPEN],
  agent_asks: ["needs_you", "Its agent has a question", AGENT_WAIT_STARTS_ACTIVE],
  agent_failed: ["needs_you", "Its agent failed", AGENT_WAIT_STARTS_FAILED],
  agent_partial: ["needs_you", "Its agent did only part of it", AGENT_WAIT_STARTS_FAILED],
  agent_declined: ["needs_you", "Its agent declined it", AGENT_WAIT_STARTS_FAILED],
  agent_unknown: ["needs_you", "Its agent ended without a result", AGENT_WAIT_STARTS_FAILED],
  request_refused: ["needs_you", "Its own agent can't start", AGENT_WAIT_STARTS_ACTIVE],
  target_canceled: ["refused", "It was canceled", null],
  target_missing: ["refused", "It can't be found", null],
  target_ambiguous: ["refused", "Its link matches more than one task", null],
  not_a_task: ["refused", "It isn't a task", null],
  loop: ["refused", "It waits for this task too", null],
});

const AGENT_WAIT_NONE = Object.freeze([]);

function agentWaitReasonState(reason) {
  return AGENT_WAIT_REASONS[reason][0];
}

// Which of several agents speaks for their task. A run that needs Bryan comes
// first, and a finished one only when all of them are.
function agentWaitReasonRank(reason) {
  return { waiting: 1, not_started: 2, finished: 3 }[agentWaitReasonState(reason)] || 0;
}

// --- The setting ---------------------------------------------------------------

const AGENT_WAIT_LIST = "agent_wait_labels";
const AGENT_WAIT_EFFECT_LISTS = Object.freeze([
  "cancel_labels", "complete_labels", "successor_labels", "merge_labels", AGENT_WAIT_LIST,
]);
const AGENT_WAIT_LABEL_MAX = 40;
const AGENT_WAIT_CHAIN_LABELS = Object.freeze(["recurred from", "recurred to"]);

// One list entry as `{ key, name, moves }`, or a string that says what is
// wrong with it.
function agentWaitLabelEntry(entry, mayMove) {
  let raw = entry;
  let moves = false;
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const extra = Object.keys(entry).find((key) => key !== "label" && !(mayMove && key === "dependents"));
    if (extra !== undefined) return `unknown key ${JSON.stringify(extra)}`;
    raw = entry.label;
    if (Object.prototype.hasOwnProperty.call(entry, "dependents")) {
      if (entry.dependents !== "free" && entry.dependents !== "move") return "`dependents` must be `free` or `move`";
      moves = entry.dependents === "move";
    }
  }
  if (typeof raw !== "string") return "expected a label";
  const { ok, label: name } = relationParseLabel(raw);
  if (!ok || !name || mentionIsReservedLabelStart(name)) return "not a usable label";
  if (Array.from(name).length > AGENT_WAIT_LABEL_MAX) return "the label is too long";
  const key = relationLabelKey(name);
  return AGENT_WAIT_CHAIN_LABELS.includes(key) ? "reserved for recurring tasks" : { key, name, moves };
}

// `{ entries, problem }`. A bad entry is skipped, and the first one is named.
function agentWaitLabelList(relations, list) {
  const value = relations[list];
  if (value === null || value === undefined) return { entries: [], problem: "" };
  if (!Array.isArray(value)) return { entries: [], problem: `${list} must be a list of labels` };
  const entries = [];
  let problem = "";
  value.forEach((raw, index) => {
    const entry = agentWaitLabelEntry(raw, list === "cancel_labels" || list === "complete_labels");
    if (typeof entry === "string") problem = problem || `${list} entry ${index + 1}: ${entry}`;
    else if (!entries.some((known) => known.key === entry.key)) entries.push(entry);
  });
  return { entries, problem };
}

function agentWaitRuleOf(labels, done, canceled, error) {
  return Object.freeze({
    labels: Object.freeze(new Map(labels)),
    replacesDone: new Set(done),
    replacesCanceled: new Set(canceled),
    error,
    holds: !error && labels.length > 0,
    key: JSON.stringify([labels, Array.from(done).sort(), Array.from(canceled).sort(), error]),
  });
}

function agentWaitBrokenRule(error) {
  return agentWaitRuleOf([], [], [], error);
}

// The rule in a parsed config. `error` names the first thing wrong with the
// setting; then `holds` is false and nothing may be drawn, because a list that
// lost an entry would call a held agent free.
function agentWaitRule(parsed) {
  const mapping = (value) => typeof value === "object" && !Array.isArray(value);
  if (parsed === null || parsed === undefined) return agentWaitRuleOf([], [], [], "");
  if (!mapping(parsed)) return agentWaitBrokenRule("the config is not a mapping");
  const relations = parsed.relations;
  if (relations === null || relations === undefined) return agentWaitRuleOf([], [], [], "");
  if (!mapping(relations)) return agentWaitBrokenRule("relations must be a mapping");

  const lists = new Map(AGENT_WAIT_EFFECT_LISTS.map((list) => [list, agentWaitLabelList(relations, list)]));
  const waits = lists.get(AGENT_WAIT_LIST);
  if (waits.problem) return agentWaitBrokenRule(waits.problem);
  // One effect per label. Only a successor label may hold an agent too.
  const lost = new Set();
  for (const { entries } of lists.values()) {
    for (const { key, name } of entries) {
      const holders = AGENT_WAIT_EFFECT_LISTS.filter((list) =>
        lists.get(list).entries.some((entry) => entry.key === key));
      if (holders.length < 2 || holders.join() === `successor_labels,${AGENT_WAIT_LIST}`) continue;
      if (holders.includes(AGENT_WAIT_LIST)) return agentWaitBrokenRule(`“${name}” is in ${holders.join(" and ")}`);
      lost.add(key);
    }
  }
  const moving = (list) => lists.get(list).entries
    .filter((entry) => (entry.moves || list === "merge_labels") && !lost.has(entry.key))
    .map((entry) => entry.key);
  return agentWaitRuleOf(
    waits.entries.map((entry) => [entry.key, entry.name]),
    moving("complete_labels"),
    [...moving("cancel_labels"), ...moving("merge_labels"), "merged into"],
    "",
  );
}

// --- Which note a link means ---------------------------------------------------

// The live notes and the `done/` archive, each by exact path and by name. Bob
// reads no hidden or excluded folder and no track of an album
// (`<album>/tracks/…`), so no link leads there.
function agentWaitNoteIndex(paths) {
  const every = new Set(paths);
  const all = new Set();
  const live = new Map();
  const archived = new Map();
  for (const path of every) {
    const segments = path.split("/");
    if (segments.some((part) => part.startsWith(".")) ||
      segments.slice(0, -1).some((part) => AGENT_WALK_EXCLUDED_DIRS.includes(part)) ||
      (segments.length > 2 && segments[1] === "tracks" && every.has(`${segments[0]}.md`))) continue;
    all.add(path);
    const names = isDoneArchivePath(path) ? archived : live;
    const name = agentWaitNoteName(path);
    names.set(name, names.has(name) ? null : path);
  }
  return { all, live, archived };
}

function agentWaitNoteName(target) {
  return target.slice(Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\")) + 1)
    .replace(/\.(?:md|MD)$/, "")
    .toLowerCase();
}

// `{ path }`, or `{ reason }` when the name finds no one note. A live note
// comes before an archived one.
function agentWaitResolve(index, from, name) {
  if (name === "") return { path: from };
  const parts = name.split("/").filter((part, at) => part && (part !== "." || at === 0));
  if (name.startsWith("/") || !parts.length || parts[0] === "." || parts.includes("..")) return { reason: "target_missing" };
  const exact = parts.join("/") + (/\.md$/i.test(name) ? "" : ".md");
  const known = index.all.has(exact);
  if (known && !isDoneArchivePath(exact)) return { path: exact };
  const basename = agentWaitNoteName(name);
  if (index.live.has(basename)) {
    const path = index.live.get(basename);
    return path ? { path } : { reason: "target_ambiguous" };
  }
  if (known) return { path: exact };
  if (!index.archived.has(basename)) return { reason: "target_missing" };
  const path = index.archived.get(basename);
  return path ? { path } : { reason: "target_ambiguous" };
}

// --- One task in a note --------------------------------------------------------

const AGENT_WAIT_NOTE_FACTS = new WeakMap();

// What every lookup in one note shares, built once per note model.
function agentWaitNoteFacts(note) {
  let facts = AGENT_WAIT_NOTE_FACTS.get(note);
  if (facts) return facts;
  const blocks = new Map();
  note.texts.forEach((text, line) => {
    const block = note.markdown.live[line] && text.includes("^") ? taskTodoTrailingBlockId(text) : null;
    if (!block) return;
    if (blocks.has(block.id)) blocks.get(block.id).push(line);
    else blocks.set(block.id, [line]);
  });
  const rows = new Map();
  // The tasks with an Agent Log.
  const logs = new Set();
  for (const row of note.rows) {
    if (row.role === "log-header" && row.kind === "agent") logs.add(row.ownerLine);
    if (row.depth !== 1 || (row.role !== "link" && row.role !== "warning")) continue;
    if (rows.has(row.ownerLine)) rows.get(row.ownerLine).push(row);
    else rows.set(row.ownerLine, [row]);
  }
  facts = { blocks, rows, logs, tasks: new Map() };
  AGENT_WAIT_NOTE_FACTS.set(note, facts);
  return facts;
}

const AGENT_WAIT_TAG_RE = /(?:^|\p{White_Space})#agent(_plan|_research)?(?=$|[\p{White_Space}\])}:.,;!?])/giu;

// The live agent tags on a line: "" for `#agent`, or the ending of the retired
// `#agent_plan` or `#agent_research`.
function agentWaitTags(line) {
  if (!/#agent/i.test(line)) return [];
  return Array.from(taskTodoVisibleTagText(line).matchAll(AGENT_WAIT_TAG_RE), (match) => match[1] || "");
}

function agentWaitIsTagged(line) {
  return agentWaitTags(line).length > 0;
}

function agentWaitWords(text) {
  return text.split(/\p{White_Space}+/u).filter(Boolean);
}

// A task's title as plain text: bob's `clean_description`, `snapshot_title`
// and `display_text`, in that order.
function agentWaitTitle(body, folder) {
  const block = taskTodoTrailingBlockId(body);
  const words = [];
  let afterTask = false;
  for (const word of agentWaitWords((block ? body.slice(0, block.from) : body)
    .replace(/\[[A-Za-z][A-Za-z0-9_-]*::\s*[^\]]*\]/g, " "))) {
    const isTask = word === "#task";
    if (!isTask && !(afterTask && word.toLowerCase() === "#ref")) words.push(word);
    afterTask = isTask;
  }
  const title = agentWaitWords(words.join(" ")
    .replace(/(!?)\[\[([\s\S]*?)\]\]/g, (link, embed, inner) =>
      !embed && agentLinkStripTarget(inner).startsWith(`${folder}/`) ? "" : link)
    .replace(/\([A-Za-z][A-Za-z0-9_-]*::\s*[^)]*\)/g, " "))
    .filter((word) => !/^#(?=.*[^0-9])[\p{Alphabetic}\p{N}_/-]+$/u.test(word))
    .join(" ") || "(untitled)";
  return agentWaitWords(taskTodoWithoutMarkdownLinks(
    title.replace(/\[\[([\s\S]*?)\]\]/g, (_link, inner) => taskTodoWikilinkDisplay(inner)),
  ).replace(/\*\*|__|~~|==|`/g, "")).join(" ");
}

function agentWaitLane(symbol, statusType) {
  if (/^[ *\/?]$/.test(symbol)) return "open";
  if (symbol === "x" || symbol === "X") return "done";
  if (symbol === "-") return "canceled";
  const type = String((statusType && statusType(symbol)) || "").toUpperCase();
  if (type === "DONE") return "done";
  if (type === "CANCELLED") return "canceled";
  return type === "NON_TASK" || type === "EMPTY" ? "closed" : "open";
}

function agentWaitLinksOf(line) {
  const { verdict, entries } = parseTaskRelationLine(line);
  return verdict !== "accepted" ? [] : entries.map((entry) => ({
    label: entry.label ? relationLabelKey(entry.label) : null,
    note: entry.target,
    block: entry.blockId,
  }));
}

function agentWaitPrerequisitesOf(line) {
  const { verdict, targets } = parseDependencyLine(line, {});
  return verdict !== "accept" ? [] : targets.map((target) => ({
    label: null,
    note: target.linkpath,
    block: target.blockId,
  }));
}

// What the rule needs from the task on one line, or null for no task.
function agentWaitTask(note, line, env) {
  const parsed = note.markdown.tasks.get(line);
  if (!parsed) return null;
  const facts = agentWaitNoteFacts(note);
  const known = facts.tasks.get(line);
  if (known && known.folder === env.folder) return known.task;
  const text = note.texts[line];
  const block = taskTodoTrailingBlockId(text);
  const task = {
    text,
    symbol: parsed.statusSymbol,
    blockId: block ? block.id : "",
    title: agentWaitTitle(parsed.body, env.folder),
    links: [],
    dependsOn: [],
    refused: false,
    // An earlier run is filed in the task's Agent Log.
    logged: facts.logs.has(line) && agentLogRunsOf(note, line, env.folder).length > 0,
  };
  for (const row of facts.rows.get(line) || []) {
    if (row.role === "warning") task.refused = task.refused || row.kind === "agent";
    else if (row.kind === "links") task.links.push(...agentWaitLinksOf(note.texts[row.lineIndex]));
    else if (row.kind === "depends-on") task.dependsOn.push(...agentWaitPrerequisitesOf(note.texts[row.lineIndex]));
  }
  facts.tasks.set(line, { folder: env.folder, task });
  return task;
}

// --- The rule --------------------------------------------------------------------

// What one agent run says about its task, or null for a run that a newer one
// replaced. A state this version does not know is a note it cannot read.
function agentWaitRunReason(facts) {
  if (!taskAgentReadable(facts) || !Object.prototype.hasOwnProperty.call(AGENT_CHIP_STATES, facts.state)) {
    return "agent_unreadable";
  }
  if (taskAgentSuperseded(facts)) return null;
  if (facts.loggedAt) return "agent_logged";
  if (taskAgentRedoPending(facts)) return "redo_pending";
  switch (facts.state) {
    case "needs_you": return "agent_asks";
    case "declined": return "agent_declined";
    case "failed": return "agent_failed";
    case "dropped": return "agent_dropped";
    case "unknown": return "agent_unknown";
    case "review":
    case "review_thin":
    case "accepted": {
      const outcome = String(facts.outcome || "").toLowerCase();
      return ["done", "partial", "declined"].includes(outcome) ? `agent_${outcome}` : "agent_unknown";
    }
    default: return "agent_active";
  }
}

// Whether a run took up its task's work. One that is still queued has not, and
// a dropped or declined one has nothing to show for it.
function agentWaitRunStarted(facts) {
  return taskAgentReadable(facts) && !taskAgentSuperseded(facts) &&
    ["running", "needs_you", "review", "review_thin", "accepted", "failed", "unknown"].includes(facts.state);
}

// `running 2h 5m`, or `queued` for an agent that has not started yet.
function agentWaitWorking(facts, now) {
  if (facts.state !== "running") return "queued";
  const minutes = Math.floor((now - Date.parse(facts.stateSince || "")) / 60000);
  if (!(minutes >= 0)) return "running";
  const parts = [minutes >= 60 && `${Math.floor(minutes / 60)}h`, (minutes < 60 || minutes % 60) && `${minutes % 60}m`];
  return ["running", ...parts.filter(Boolean)].join(" ");
}

// The rule at work on one vault. `pending` turns true when an answer needed a
// note that is still being read: such an answer must not be shown.
class AgentWaits {
  constructor(env) {
    this.env = env;
    this.pending = false;
    this.readings = new Map();
    // Tasks to judge as if a gesture had closed them already, each with its
    // lane: "done" or "canceled".
    this.closing = new Map();
  }

  task(place) {
    const note = this.env.note(place.path);
    return note ? agentWaitTask(note, place.line, this.env) : null;
  }

  lane(task) {
    return this.closing.get(task) || agentWaitLane(task.symbol, this.env.statusType);
  }

  // Everything the open task on the zero-based `line` waits for, in the order
  // of its links. A closed task waits for nothing. Null when no label holds.
  waitsFor(path, line) {
    if (!this.env.rule.holds) return null;
    const source = { path, line };
    const task = this.task(source);
    if (!task || this.lane(task) !== "open") return AGENT_WAIT_NONE;
    const labels = this.env.rule.labels;
    return Object.freeze(task.links.filter((link) => labels.has(link.label)).map((link) => {
      const { reason, locator, title, through } = this.judge(path, link, source, []);
      return Object.freeze({
        label: labels.get(link.label),
        state: agentWaitReasonState(reason),
        reason,
        locator,
        title,
        through: Object.freeze(through),
      });
    }));
  }

  // Whether a wait label puts the task at `place`, open or closed, after the
  // one that `locator` names.
  startsAfter(place, locator) {
    const task = this.task(place);
    return Boolean(task) && task.links.some((link) => this.env.rule.labels.has(link.label) &&
      this.judge(place.path, link, place, []).locator === locator);
  }

  // The task a link leads to: `{ place }` or `{ reason }`.
  find(from, link) {
    const { path, reason } = this.env.resolve(from, link.note);
    if (!path) return { reason };
    const note = this.env.note(path);
    if (note === undefined) this.pending = true;
    if (!note) return { reason: "target_missing" };
    const lines = agentWaitNoteFacts(note).blocks.get(link.block) || [];
    if (lines.length !== 1) return { reason: lines.length ? "target_ambiguous" : "target_missing" };
    return note.markdown.tasks.has(lines[0]) ? { place: { path, line: lines[0] } } : { reason: "not_a_task" };
  }

  // Null for a task without a block ID, which no link can name yet.
  locator(place) {
    const { blockId } = this.task(place);
    return blockId ? agentWaitLocator(place.path, blockId) : null;
  }

  // `trail` holds the replaced tasks that led to this link.
  judge(from, link, source, trail) {
    const { place, reason } = this.find(from, link);
    if (place) return this.judgePlace(place, source, trail);
    const through = trail.map((replaced) => this.locator(replaced));
    return { reason, locator: null, title: `${link.note}#^${link.block}`, through };
  }

  // The same for the task at `place`, which no link has to name yet. `judged`
  // is the place of the task that decides.
  judgePlace(place, source, trail) {
    const through = trail.map((replaced) => this.locator(replaced));
    const task = this.task(place);
    const isLoop = [source, ...trail].some((other) => agentWaitSamePlace(other, place));
    const replacements = isLoop ? [] : this.replacements(task);
    if (replacements.length) {
      const verdicts = replacements.map((next) => this.judge(place.path, next, source, [...trail, place]));
      const urgency = (verdict) => AGENT_WAIT_STATES.indexOf(agentWaitReasonState(verdict.reason));
      // The first of the most urgent ones.
      return verdicts.reduce((best, verdict) => (urgency(verdict) < urgency(best) ? verdict : best));
    }
    const reason = isLoop || (this.unfinished(task) && this.leadsBack(place, source)) ? "loop" : this.standing(task);
    return { reason, locator: this.locator(place), title: task.title, through, judged: place };
  }

  // The links that name what took a closed task's place. A label counts only
  // when it closes a task the way this one is closed.
  replacements(task) {
    const { replacesDone, replacesCanceled } = this.env.rule;
    const labels = { done: replacesDone, canceled: replacesCanceled }[this.lane(task)];
    return labels ? task.links.filter((link) => labels.has(link.label)) : [];
  }

  // How far one task has come, whatever it waits for itself.
  standing(task) {
    const closed = { done: "task_done", canceled: "target_canceled", closed: "not_a_task" }[this.lane(task)];
    if (closed) return closed;
    const isTagged = agentWaitIsTagged(task.text);
    if (isTagged && task.refused) return "request_refused";
    let speaks = null;
    for (const { linkPath } of agentWalkLinks(task.text, this.env.folder)) {
      const reason = this.reading(linkPath);
      // The tag asks for a new run, so only one that is still going counts.
      if (!reason || (isTagged && reason !== "agent_active" && reason !== "agent_asks")) continue;
      // The later link wins a tie, as on the agent walk.
      if (!speaks || agentWaitReasonRank(reason) <= agentWaitReasonRank(speaks)) speaks = reason;
    }
    return speaks || (isTagged ? "agent_requested" : task.logged ? "agent_logged" : "no_agent");
  }

  // What the agent at work on a task is doing, such as `running 12m`, or "".
  working(task, now) {
    if (this.standing(task) !== "agent_active") return "";
    const { linkPath } = agentWalkLinks(task.text, this.env.folder)
      .findLast((link) => this.reading(link.linkPath) === "agent_active");
    return agentWaitWorking(this.env.facts(linkPath), now);
  }

  reading(linkPath) {
    if (!this.readings.has(linkPath)) this.readings.set(linkPath, agentWaitRunReason(this.env.facts(linkPath)));
    return this.readings.get(linkPath);
  }

  unfinished(task) {
    return this.lane(task) === "open" && agentWaitReasonState(this.standing(task)) !== "finished";
  }

  // Whether what the task at `start` needs leads to `source`, so that neither
  // can ever start.
  leadsBack(start, source) {
    const seen = new Set([agentWaitPlaceKey(start)]);
    const open = [start];
    while (open.length) {
      for (const next of this.needs(open.pop())) {
        if (agentWaitSamePlace(next, source)) return true;
        if (seen.has(agentWaitPlaceKey(next))) continue;
        seen.add(agentWaitPlaceKey(next));
        open.push(next);
      }
    }
    return false;
  }

  // The tasks that have to finish before the one at `place` can. A finished
  // task needs nothing. A replaced one stands for its replacements, but only
  // behind a wait label: a Depends On link to a closed task is met.
  needs(place) {
    const task = this.task(place);
    if (!task) return [];
    const found = (links) => links.map((link) => this.find(place.path, link).place).filter(Boolean);
    if (!this.unfinished(task)) return found(this.replacements(task));
    return [
      ...found(task.links.filter((link) => this.env.rule.labels.has(link.label))),
      ...found(task.dependsOn).filter((next) => this.lane(this.task(next)) === "open"),
    ];
  }
}

function agentWaitLocator(path, blockId) {
  return `${path}#^${blockId}`;
}

// The `{ path, blockId }` a locator names.
function agentWaitLocated(locator) {
  const at = locator.lastIndexOf("#^");
  return { path: locator.slice(0, at), blockId: locator.slice(at + 2) };
}

function agentWaitPlaceKey(place) {
  return `${place.path}\n${place.line}`;
}

function agentWaitSamePlace(left, right) {
  return left.path === right.path && left.line === right.line;
}

// --- The words --------------------------------------------------------------------

const AGENT_WAIT_TITLE_MAX = 28;
const AGENT_WAIT_STATE_WORDS = Object.freeze({
  refused: "can't start",
  needs_you: "needs you",
  not_started: "not started",
});

// What is still unfinished, most urgent first. Equals keep the order of their
// links.
function agentWaitsUnfinished(waits) {
  return (waits || []).filter((wait) => wait.state !== "finished")
    .sort((left, right) => AGENT_WAIT_STATES.indexOf(left.state) - AGENT_WAIT_STATES.indexOf(right.state));
}

// `{ text, amber }` for `⧗ after “Fix the parser” +1 · needs you`, or null
// when nothing holds the task. Amber: only Bryan can move what it waits for.
function agentWaitChip(waits) {
  const open = agentWaitsUnfinished(waits);
  if (!open.length) return null;
  const [first] = open;
  const word = AGENT_WAIT_STATE_WORDS[first.state];
  return Object.freeze({
    text: `⧗ after “${taskTodoClip(first.title, AGENT_WAIT_TITLE_MAX)}”` +
      (open.length > 1 ? ` +${open.length - 1}` : "") + (word ? ` · ${word}` : ""),
    amber: first.state === "refused" || first.state === "needs_you",
  });
}

// What will start the agent for the waiting chip's tooltip, or null when
// nothing holds the task or any unfinished wait is refused.
function agentWaitStarts(waits) {
  const open = agentWaitsUnfinished(waits);
  if (!open.length) return null;
  if (open.length === 1) return AGENT_WAIT_REASONS[open[0].reason][2];
  return open.some((wait) => wait.state === "refused") ? null : AGENT_WAIT_STARTS_MANY;
}

// `“Fix the parser” lands`, for the capsule's sentence, or "".
function agentWaitLands(waits) {
  const open = agentWaitsUnfinished(waits);
  if (!open.length) return "";
  return `“${open[0].title}” ` + (open.length > 1 ? `and ${open.length - 1} more land` : "lands");
}

// What asking for changes misses: the agents that already started from the work
// about to change. "" for none.
function agentWaitRedoCaution(count) {
  if (!count) return "";
  return count === 1
    ? "1 agent already started from this work · it won't see the redo"
    : `${count} agents already started from this work · they won't see the redo`;
}
