// --- Agent links in today's note: the rule ------------------------------------
// JavaScript mirror of `src/native/agents/today.rs`: whether an agent task has a
// link in today's note, or gets one, under which Pomodoro, and what every
// surface says about it. Owned by bob-cli `docs/agents.md`, "Today links". It
// runs bob's own vectors (`scripts/fixtures/agent_today/vectors.json`). Pure:
// only `bob agents today -w` adds a link.

const AGENT_TODAY_UNNAMED = "an unnamed Pomodoro";
const AGENT_TODAY_BLOCKED_PROJECT_RE = /(?:^|\s)#prj_is_blocked(?=\s|$)/;

// What a task line allows before anybody looks at today's note: "missing",
// "closed", "blocked" or "open". `isOpen(id)` says whether a prerequisite's ID
// belongs to an open task. `line` is null for a task that is gone.
function agentTodayStanding(line, today, isOpen) {
  const status = typeof line === "string" ? freshnessCheckboxStatus(line) : null;
  if (status === null || status === undefined) return "missing";
  if (TASK_TODO_CLOSED.has(status)) return "closed";
  const scheduled = freshnessFirstValidDate(line, "scheduled");
  const isHeld = status === "?" || AGENT_TODAY_BLOCKED_PROJECT_RE.test(line) ||
    (scheduled !== null && scheduled > today) ||
    agentTodayPrerequisites(line).some((id) => isOpen(id));
  return isHeld ? "blocked" : "open";
}

function agentTodayPrerequisites(line) {
  return freshnessInlineFields(line, "dependsOn")
    .flatMap(({ value }) => String(value).split(","))
    .map((id) => id.trim())
    .filter(Boolean);
}

// Why today's note cannot take a link yet, or null. A raw template already has
// a `## Pomodoros` section, so a pending tag comes first.
function agentTodayWaiting(day) {
  if (day === null) return "note_missing";
  if (gcalEventsFindPendingTag(day)) return "note_unrendered";
  return todayHasPomodorosSection(day) ? null : "pomodoros_missing";
}

// The link of a bullet that is nothing but a link, struck or not.
function agentTodayDedicatedLink(body) {
  const bare = (text) => todayBareLink(text.replace(/^(?:🍅\s*)+/u, ""));
  const struck = /^~~(.*)~~$/u.exec(body.replace(/^(?:🍅\s*)+/u, ""));
  return struck ? bare(struck[1]) : bare(body);
}

// Every Pomodoro of today's note as `{ name, open, running, links }`.
function agentTodayEntries(day) {
  const entries = [];
  todayEachEntry(day, ({ lines, parsed, leading, entryName, range }) => {
    const open = parsed.state === "open";
    const indent = range.length ? todayIndentLen(lines[range[0]]) : 0;
    const links = range
      .filter((line) => todayIndentLen(lines[line]) === indent)
      .map((line) => todayBulletBody(lines[line]))
      .map((bullet) => bullet && agentTodayDedicatedLink(bullet.body))
      .filter(Boolean);
    entries.push({ name: entryName, open, running: open && Boolean(leading.timeRange), links });
  });
  return entries;
}

// `path#^block` → where today's note has that task: `{ pomodoro, open }` or
// `{ snoozedUntil }`. An open Pomodoro wins over a closed one, a later closed
// one over an earlier, and both over a snooze. `resolve(target)` gives the path
// of a link's note, or null.
function agentTodayPlaces(day, resolve) {
  const places = new Map();
  const keyOf = (target, blockId) => {
    const path = resolve(target);
    return path ? `${path}#^${blockId}` : null;
  };
  const section = snoozeParseSection(day);
  for (const row of section ? section.rows : []) {
    if (row.kind !== "active") continue;
    const key = keyOf(row.target, row.blockId);
    const until = `${row.hhmm.slice(0, 2)}:${row.hhmm.slice(2)}`;
    const known = places.get(key);
    if (key && (!known || until < known.snoozedUntil)) places.set(key, { snoozedUntil: until });
  }
  for (const { name, open, links } of agentTodayEntries(day)) {
    for (const { pathPart, blockId } of links) {
      const key = keyOf(pathPart, blockId);
      if (key && !(places.get(key) || {}).open) places.set(key, { pomodoro: name, open });
    }
  }
  return places;
}

// The first open untimed Pomodoro of a type, or a new one: `{ name, created }`,
// or `{ reason }`. A running session is never the one.
function agentTodayDestination(entries, type, exempt) {
  const untimed = entries.map(({ name, open, running }) => ({ name, open: open && !running, running: false }));
  const placed = planPlacement({ typeKey: type && type.key, typeName: type && type.name, entries: untimed, exempt });
  if (placed.kind === "entry") return { name: untimed[placed.index].name, created: false };
  const first = placed.kind === "create" ? null : untimed.find(({ open }) => open);
  if (first) return { name: first.name, created: false };
  // Bob can't tell where a new one goes while two sessions run.
  if (entries.filter(({ running }) => running).length > 1) return { reason: "multiple_open_timed" };
  return { name: placed.kind === "create" ? placed.name : null, created: true };
}

// One answer for each task, in order. `input` is `{ day, resolve, exempt, had,
// tasks }`: the text of today's note or null, the types a Pomodoro's own type
// ignores, the keys today has already had, and each task as `{ key, standing,
// type: { key, name } | null }`.
function agentTodayPlan({ day, resolve, exempt, had, tasks }) {
  const waiting = agentTodayWaiting(day);
  const entries = waiting ? [] : agentTodayEntries(day);
  const places = waiting ? new Map() : agentTodayPlaces(day, resolve);
  return tasks.map(({ key, standing, type }) => {
    const link = (outcome, extra) => Object.freeze({
      outcome, reason: null, pomodoro: null, created: false, snoozedUntil: null, ...extra,
    });
    if (standing === "missing" || standing === "closed") return link(standing);
    const { pomodoro, snoozedUntil } = places.get(key) || {};
    if (snoozedUntil) return link("present", { snoozedUntil });
    if (pomodoro !== undefined) return link("present", { pomodoro });
    if (!waiting && had.has(key)) return link("settled");
    if (standing === "blocked") return link("blocked");
    const { reason, name, created } = waiting ? { reason: waiting } : agentTodayDestination(entries, type, exempt);
    if (reason) return link("deferred", { reason });
    // The next task of this plan can share the new Pomodoro.
    if (created) entries.push({ name, open: true, running: false, links: [] });
    return link("linked", { pomodoro: name, created });
  });
}

// The line every surface shows, or null when there is nothing to say.
function agentTodayText({ outcome, pomodoro, snoozedUntil }, written = false) {
  const under = pomodoro || AGENT_TODAY_UNNAMED;
  if (outcome === "linked") return `🍅 ${written ? "linked" : "links"} under ${under}`;
  if (outcome === "present") return snoozedUntil ? `⏰ later today · ${snoozedUntil}` : `🍅 already under ${under}`;
  if (outcome === "blocked") return "🍅 links in when the agent starts";
  return outcome === "deferred" ? "🍅 links in once today's note is ready" : null;
}

// What the `#agent` capsule says about the task's link: where it is now, or
// that it comes when the agent starts. A link you took out stays out, so there
// is nothing to say about it.
function agentTodayCapsuleLine(place, isSettled) {
  if (!place) return isSettled ? "" : "Links in when it starts";
  return place.snoozedUntil ? `Later today at ${place.snoozedUntil}`
    : `Linked under ${place.pomodoro || AGENT_TODAY_UNNAMED} today`;
}
