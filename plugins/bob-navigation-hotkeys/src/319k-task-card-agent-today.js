// What a new `#agent` tag does besides asking for an agent: the task gets a
// block ID, a Ready task becomes Next, and today's note links to it. Both ways
// to add the tag, the Agent stage and the Tags stage, plan that here. Bob
// Ledger Tools says where the link goes, and only `bob` writes it.

const TASK_CARD_AGENT_HOME_HINT = "Give it a home first · Ctrl+Shift+M";
const TASK_CARD_AGENT_LINKS_LATER = "🍅 links in when the agent starts";
const TASK_CARD_AGENT_UNNAMED = "an unnamed Pomodoro";

// `api.agentToday` v1, or null. Without it a tag is only a tag.
function taskCardAgentTodayApi(app) {
  const plugins = app && app.plugins && app.plugins.plugins;
  const api = plugins && plugins["bob-ledger-tools"] && plugins["bob-ledger-tools"].api;
  return api && api.agentToday && api.agentToday.version >= 1 ? api.agentToday : null;
}

// Today's answer for the task on the zero-based `line`, or null when nobody
// knows. Reads memory only, so it can run before the first paint.
function taskCardAgentToday(app, { path, line, contents }) {
  try {
    const api = taskCardAgentTodayApi(app);
    return (api && api.forTask({ path, line: line + 1, text: contents })) || null;
  } catch (_error) {
    return null;
  }
}

function taskCardAgentUsedIds(contents, path) {
  const own = [...String(contents).matchAll(/(?:^|\s)\^([A-Za-z0-9-]+)(?=\s|$)/g)].map(([, id]) => id);
  return new Set([...own, ...ideaNoteReservedIds(path)]);
}

// How the plugin stamps a task that somebody pulls into today by hand.
function taskCardAgentStamps(plugin) {
  const call = (name) => (plugin && typeof plugin[name] === "function" ? plugin[name]() : undefined);
  return { date: call("getFreshnessDateText"), stamp: call("getFreshnessStampLine"), keep: freshnessUncountedKeepLine(plugin) };
}

// What arming the task on `rawLine` adds to that line: `{ today, blockId,
// mints, next, stamp }`. `used` holds the note's block IDs. `stamps` is null on
// a line that never takes a stamp.
//
// A held task keeps its lane. So does every task while nobody can say what
// today's note does with it.
function taskCardAgentArming({ rawLine, today, used, stamps }) {
  const own = getTrailingBlockId(rawLine);
  const isReady = getObsidianTaskCheckboxStatus(rawLine) === " ";
  const next = isReady && today !== null && today.outcome !== "blocked";
  // A pull by hand confirms the task: a new lane stamps it, and a task that
  // was already Next or In Progress is kept.
  const stamp = next ? stamps && stamps.stamp : today && today.outcome === "linked" ? stamps && stamps.keep : null;
  return Object.freeze({
    today, next, mints: !own, blockId: own || mintDependentBlockId(stripAgentLinks(rawLine), used),
    stamp: stamp ? (line) => applyFreshStampLine(line, stamp, stamps.date) : null,
  });
}

// `line` is the task's line with its new tag.
function taskCardAgentArmLine(line, { next, mints, blockId, stamp }) {
  let armed = next ? taskReqWriteRewriteCheckbox(line, "*") || line : line;
  if (mints) armed = appendBlockIdToLine(armed, blockId);
  return stamp ? stamp(armed) : armed;
}

// The planned link as a value: `🍅 FIX · today`. Everything else is a sentence
// of Bob's own, and a link you took out today says nothing.
function taskCardAgentTodayPlanned(today) {
  if (!today) return "";
  if (today.outcome !== "linked") return today.text || "";
  return `🍅 ${today.pomodoro || "Unnamed Pomodoro"} · today`;
}

// The rest of what arming writes, for the Agent stage: the link, the lane and
// the new ID, each as `{ kind, text }`.
function taskCardAgentArmingParts({ today, next, mints, blockId }) {
  const planned = taskCardAgentTodayPlanned(today);
  return [
    ...(planned ? [{ kind: "today", text: planned }] : []),
    ...(next ? [{ kind: "lane", text: "Ready → Next" }] : []),
    ...(mints ? [{ kind: "id", text: `^${blockId}` }] : []),
  ];
}

// What the notice says once the link is in, or why it is not. `null` is a bob
// that could not run: the pickup check adds the link then.
function taskCardAgentTodayDone(today) {
  if (!today) return TASK_CARD_AGENT_LINKS_LATER;
  if (today.outcome === "linked") return `🍅 ${today.pomodoro || "Unnamed Pomodoro"}`;
  return today.text || "";
}

// The Pomodoro that still links to a task, for taking its request back.
function taskCardAgentStillLinked(today) {
  return today && today.outcome === "present" && !today.snoozedUntil
    ? `still linked under ${today.pomodoro || TASK_CARD_AGENT_UNNAMED}` : "";
}

// Ask bob for the links of newly tagged tasks, one at a time, because they can
// share one new Pomodoro. `tasks` is `[{ path, blockId, today, saved }]`:
// `today` is the plan, and `saved` says bob can read the tag on disk. Only a
// task that can still get a link needs bob. Resolves to one answer for each
// task, or to none without Bob Ledger Tools. Never rejects.
async function taskCardAgentLinkToday(app, tasks) {
  const api = taskCardAgentTodayApi(app);
  if (!api) return [];
  const done = [];
  for (const { path, blockId, today, saved } of tasks) {
    if (today && today.outcome !== "linked" && today.outcome !== "deferred") {
      done.push(today);
      continue;
    }
    try {
      done.push((saved && (await api.link({ path, blockId }))) || null);
    } catch (_error) {
      done.push(null);
    }
  }
  return done;
}

// The notice of a batch: `🍅 FIX` for one task, `🍅 linked 2 under FIX, RSCH`
// for more, then whatever else happened, once each.
function taskCardAgentTodaySummary(links) {
  if (!links.length) return "";
  if (links.length === 1) return taskCardAgentTodayDone(links[0]);
  const linked = links.filter((link) => link && link.outcome === "linked");
  const names = [...new Set(linked.map(({ pomodoro }) => pomodoro || TASK_CARD_AGENT_UNNAMED))];
  const others = links.filter((link) => !linked.includes(link)).map(taskCardAgentTodayDone);
  return [...new Set([linked.length ? `🍅 linked ${linked.length} under ${names.join(", ")}` : "", ...others])]
    .filter(Boolean).join(" · ");
}
