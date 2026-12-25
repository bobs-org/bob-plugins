// --- Agent walk queue (api.agentWalk v1): pure model ------------------------
// The `a` rule from bob-cli's `docs/walks.md`: open tasks whose agent waits on
// Bryan. A task counts once, under the most urgent agent its own line links;
// the later link wins a tie, as on task-link robot marks. Planning state never
// hides a task here. Pinned against Bob by the A vectors at
// plugins/bob-ledger-tools/scripts/fixtures/walks/agent-attention.json.

// Most urgent first: this is the walk order, and the first occupied group is
// the attention tier. Indexes match `taskLinkAgentMarkRank`.
const AGENT_WALK_GROUPS = Object.freeze([
  Object.freeze({ key: "needs_you", label: "NEEDS YOU" }),
  Object.freeze({ key: "failed", label: "FAILED" }),
  Object.freeze({ key: "review", label: "REVIEW" }),
]);
const AGENT_WALK_OPEN_STATUSES = Object.freeze([" ", "*", "/", "?"]);
const AGENT_WALK_EXCLUDED_DIRS = Object.freeze(["_templates", "_generated", "_conflicts"]);
const AGENT_WALK_DEFAULT_FOLDER = "agents";
// Agent-written text is untrusted: every entry carries it as one bounded line.
const AGENT_WALK_NAME_MAX = 60;
const AGENT_WALK_TEXT_MAX = 160;
// Control characters, and the marks that reorder the text around them.
const AGENT_WALK_UNPRINTABLE_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

// An agent's name as one bounded, printable line. A name with nothing to print
// falls back to the note's own. Bob's `printable_name`.
function agentWalkName(name, stem) {
  const oneLine = String(name || "").replace(/[\s\u0085]+/g, " ");
  return agentChipTrim(oneLine.replace(AGENT_WALK_UNPRINTABLE_RE, ""), AGENT_WALK_NAME_MAX) || stem;
}

// `<folder>` exactly as bob-cli's `is_plain_relative_folder` accepts it.
function agentWalkPlainFolder(folder) {
  if (folder.startsWith("/")) return false;
  const parts = folder.split("/").filter((part, index) => part && !(part === "." && index > 0));
  return parts.length > 0 && parts.every((part) => !part.startsWith("."));
}

function agentWalkHostIsValid(value) {
  const host = value.trim();
  return host.length > 0 && host.length <= 253 &&
    host.split(".").every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

// Bob's `parse_agents_config`, for the parts that can make the family
// unavailable. Returns `{ ok: true, folder }` or `{ ok: false, message }` with
// Bob's own wording.
function agentWalkConfigFromParsed(parsed, configPath) {
  const invalid = (message) => Object.freeze({ ok: false, message });
  const valid = (folder) => Object.freeze({ ok: true, folder });
  if (parsed === null || parsed === undefined) return valid(AGENT_WALK_DEFAULT_FOLDER);
  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return invalid(`parse ${configPath}: expected a mapping`);
  }
  const agents = parsed.agents;
  if (agents === null || agents === undefined) return valid(AGENT_WALK_DEFAULT_FOLDER);
  if (typeof agents !== "object" || Array.isArray(agents)) {
    return invalid(`agents in ${configPath} must be a mapping`);
  }
  const hosts = agents.evidence_link_hosts;
  if (hosts !== null && hosts !== undefined) {
    if (!Array.isArray(hosts)) {
      return invalid(`agents.evidence_link_hosts in ${configPath} must be a sequence of host names`);
    }
    for (const host of hosts) {
      if (typeof host !== "string") {
        return invalid(`agents.evidence_link_hosts in ${configPath} must contain only host names`);
      }
      if (!agentWalkHostIsValid(host)) {
        return invalid(
          `agents.evidence_link_hosts in ${configPath} contains invalid host ${JSON.stringify(host.trim().toLowerCase())}`,
        );
      }
    }
  }
  if (agents.folder === null || agents.folder === undefined) return valid(AGENT_WALK_DEFAULT_FOLDER);
  if (typeof agents.folder !== "string") {
    return invalid(`agents.folder in ${configPath} must be a string`);
  }
  const folder = agents.folder.trim();
  if (!folder) return invalid(`agents.folder in ${configPath} must not be empty`);
  if (!agentWalkPlainFolder(folder)) {
    return invalid(`agents.folder in ${configPath} must be a relative path without parent segments`);
  }
  return valid(folder.replace(/\/+$/, ""));
}

// The live config, validated. `null` means the file was changing underneath
// the read, so the caller keeps what it had. A device with no filesystem has
// no config to break and uses the default, like a missing file. `key` changes
// with the file, so it also covers the machine names an entry shows.
function agentWalkConfigLive(options) {
  try {
    const snapshot = sharedConfigSnapshotSafe(options || {});
    if (!snapshot || snapshot.status === "unstable") return null;
    const configPath = snapshot.configPath;
    let config = null;
    if (snapshot.status === "ok") {
      config = agentWalkConfigFromParsed(snapshot.parsed, configPath);
    } else if (snapshot.status === "missing" || snapshot.status === "unavailable") {
      config = agentWalkConfigFromParsed(null, configPath);
    } else {
      const verb = snapshot.status === "invalid" ? "parse" : "read";
      const cause = snapshot.parseError && snapshot.parseError.message || snapshot.errorCode;
      config = Object.freeze({ ok: false, message: `${verb} ${configPath}: ${cause}` });
    }
    return Object.freeze({
      ...config,
      key: [configPath, snapshot.status, snapshot.fingerprint, config.folder || config.message].join("\0"),
    });
  } catch (error) {
    return null;
  }
}

// The exact `#task` word outside inline code. Tasks may match its global
// filter as a substring, so `#tasks` can reach this rule too.
function agentWalkHasTaskTag(line) {
  return agentLinkStripMaskCode(line).split(/\s+/).includes("#task");
}

// A live note's path. `hasRootNote(stem)` answers whether `<stem>.md` sits at
// the vault root, which is what makes `<stem>/tracks/` an album's.
function agentWalkIsLivePath(path, hasRootNote) {
  const value = String(path || "");
  if (!value || value.toLowerCase() === "dash.md" || isDoneArchivePath(value)) return false;
  const segments = value.split("/");
  const folders = segments.slice(0, -1);
  if (folders.some((part) => part.startsWith(".") || AGENT_WALK_EXCLUDED_DIRS.includes(part))) return false;
  return !(segments.length > 2 && segments[1] === "tracks" &&
    typeof hasRootNote === "function" && hasRootNote(segments[0]));
}

// Links Bob would count, from the tokenizer "Open agent card" uses, so a
// landing column always means the same link to both. Chips are laxer than Bob
// about letter case, `^` in a path, and unclosed code spans.
function agentWalkLinks(line, folder) {
  const tokens = agentLinkTokens(line, folder);
  if (!tokens.length) return [];
  const masked = agentLinkStripMaskCode(line);
  const links = [];
  tokens.forEach((token, index) => {
    if (!masked.startsWith("[[", token.start)) return;
    const target = agentLinkStripTarget(line.slice(token.start + 2, token.end - 2));
    const linkPath = target.endsWith(".md") ? target.slice(0, -3) : target;
    if (linkPath !== token.pathPart || !linkPath.startsWith(folder + "/")) return;
    if (token.stem !== token.stem.trim() || /^\.|\.md$|[\\:\u0000-\u001f\u007f-\u009f]/.test(token.stem)) return;
    // The command opens the line's first link from anywhere outside a link.
    // A later one needs the caret past its `[[`: adjacent links share the
    // boundary column, and the earlier link would win it.
    links.push({ linkPath, stem: token.stem, linkCh: index === 0 ? 0 : token.start + 2 });
  });
  return links;
}

// The group these facts wait in, or -1. A `next` pointer means a newer run
// took over; a change request means Bryan sent a returned run back.
function agentWalkGroupIndex(facts) {
  if (!facts || (Array.isArray(facts.next) && facts.next.length > 0)) return -1;
  const chip = agentChipModel(facts, null, "");
  if (!chip || chip.neutral) return -1;
  const rank = taskLinkAgentMarkRank(facts.state);
  if (rank === null || rank >= AGENT_WALK_GROUPS.length) return -1;
  return AGENT_WALK_GROUPS[rank].key !== "needs_you" && facts.changeRequest ? -1 : rank;
}

// The agent that makes a line wait on Bryan: `{ link, facts, groupIndex }` for
// the most urgent one it links (a later link wins a tie), or null. The walk
// and the REVIEW lane both ask here, each after its own status test.
// `options` is `{ folder, hasRootNote, onUnindexed }`; the last one hears each
// linked note whose metadata is still loading.
function agentWalkWaitingAgent(line, path, factsFor, options = {}) {
  if (!line.includes("[[")) return null;
  const links = agentWalkLinks(line, options.folder || AGENT_WALK_DEFAULT_FOLDER);
  if (!links.length || !agentWalkHasTaskTag(line)) return null;
  if (!agentWalkIsLivePath(path, options.hasRootNote)) return null;
  let winner = null;
  for (const link of links) {
    const facts = factsFor(link.linkPath);
    if (facts && facts.unindexed) {
      if (typeof options.onUnindexed === "function") options.onUnindexed(link.linkPath);
      continue;
    }
    const groupIndex = agentWalkGroupIndex(facts);
    if (groupIndex >= 0 && (!winner || groupIndex <= winner.groupIndex)) winner = { link, facts, groupIndex };
  }
  return winner;
}

function agentWalkLabel(counts) {
  const parts = [];
  if (counts.needs_you > 0) parts.push(`${counts.needs_you} ${counts.needs_you === 1 ? "needs" : "need"} you`);
  if (counts.failed > 0) parts.push(`${counts.failed} failed`);
  if (counts.review > 0) parts.push(`${counts.review} to review`);
  return parts.length ? `Agents: ${parts.join(" · ")}` : null;
}

// Pure queue over Tasks-plugin task objects. `factsFor(linkPath)` returns the
// linked note's facts, `{ unindexed: true }` while its metadata is still
// loading, or null for no such note. `options` is `{ folder, hasRootNote,
// now }`. Returns a frozen `{ entries, counts, tier, label, indexing }`:
// `counts` and `label` are Bob's, and `indexing` is how many linked notes
// could not be read yet. Each entry carries the lane walk's identity and line
// fields, its group and ranks, and the winning link. `linkCh` is the UTF-16
// column where "Open agent card" opens that agent.
function agentWalkQueueFromTasks(tasks, factsFor, options = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const todayDay = planDayNumber(options.now === undefined ? new Date() : options.now);
  const indexing = new Set();
  const rule = {
    folder: options.folder,
    hasRootNote: options.hasRootNote,
    onUnindexed: (linkPath) => indexing.add(linkPath),
  };
  const built = [];
  for (let index = 0; index < list.length; index += 1) {
    const task = list[index];
    const line = task && typeof task.originalMarkdown === "string" ? task.originalMarkdown : "";
    if (!line.includes("[[") || !AGENT_WALK_OPEN_STATUSES.includes(planTaskStatusSymbol(task))) continue;
    const winner = agentWalkWaitingAgent(line, planTaskPath(task), factsFor, rule);
    const identity = winner && walkEntryIdentityFromTask(task, index, list, todayDay, false);
    if (!identity) continue;
    const { link, facts, groupIndex } = winner;
    built.push({
      groupIndex,
      sinceMs: agentsDashStateSinceMs(facts),
      entry: {
        ...identity,
        group: AGENT_WALK_GROUPS[groupIndex].key,
        groupLabel: AGENT_WALK_GROUPS[groupIndex].label,
        linkPath: link.linkPath,
        linkCh: link.linkCh,
        stem: link.stem,
        agent: agentWalkName(facts.agent, link.stem),
        machine: facts.machine ? agentChipTrim(facts.machine.name, AGENT_WALK_NAME_MAX) : "",
        state: facts.state,
        reason: agentChipTrim(facts.reason, AGENT_WALK_TEXT_MAX),
        stateSince: facts.stateSince,
        summary: agentChipTrim(facts.summary, AGENT_WALK_TEXT_MAX),
        origin: agentChipTrim(facts.origin, AGENT_WALK_NAME_MAX),
      },
    });
  }
  built.sort((left, right) =>
    left.groupIndex - right.groupIndex ||
    right.sinceMs - left.sinceMs ||
    freshnessComparePathLine(left.entry, right.entry));
  const counts = { tasks: built.length, needs_you: 0, failed: 0, review: 0 };
  for (const { entry } of built) counts[entry.group] += 1;
  let groupRank = 0;
  const entries = built.map(({ entry }, index) => {
    groupRank = index > 0 && built[index - 1].entry.group === entry.group ? groupRank + 1 : 1;
    return Object.freeze({
      ...entry,
      rank: index + 1,
      total: built.length,
      groupRank,
      groupTotal: counts[entry.group],
    });
  });
  return Object.freeze({
    entries: Object.freeze(entries),
    counts: Object.freeze(counts),
    tier: entries.length ? entries[0].group : null,
    label: agentWalkLabel(counts),
    indexing: indexing.size,
  });
}
