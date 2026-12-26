// One set of rules for when the shared vault reports (areas, projects,
// notebooks, albums) are read again and when their views are told. Each
// service keeps its own command, decoder, and state; these helpers decide the
// timing and the notifications for all of them. The bank service (241j) reads
// several commands, so it only borrows the plan, the age test, and the lanes.
//
// - Note switch: read again only when a write made the report out of date,
//   the last try failed, or the report is too old.
// - Vault write: say nothing, and read once after the writes go quiet.
// - Window focus: always read again.
// - Views hear only about something they show: another report object, a
//   failure or a recovery, the day, or the sync state.

// A write that Obsidian misses can hide for this long before a note switch
// reads the report again. Every report service shares it.
const REPORT_MAX_AGE_MS = 5 * 60 * 1000;
// A run of writes becomes one read this long after the last write...
const REPORT_WRITE_QUIET_MS = 1000;
// ...but never later than this after the first one.
const REPORT_WRITE_MAX_WAIT_MS = 5000;
// Switches, window focus, and Bob's own writes keep the short delay.
const REPORT_PROMPT_DELAY_MS = 300;

// The property and method names one service gives these helpers.
function reportRecheckService(prefix, api) {
  return Object.freeze({
    prefix,
    active: `${prefix}DataActive`,
    report: `${prefix}Report`,
    stale: `${prefix}ReportStale`,
    generation: `${prefix}VaultGeneration`,
    reportGeneration: `${prefix}ReportGeneration`,
    error: `${prefix}ReportError`,
    checkedAt: `${prefix}ReportCheckedAt`,
    flight: `${prefix}ListFlight`,
    queuedGeneration: `${prefix}QueuedGeneration`,
    queuedPrompt: `${prefix}QueuedPrompt`,
    subscribers: `${prefix}Subscribers`,
    transitions: `${prefix}TransitionSubscribers`,
    seen: `${prefix}SeenKeys`,
    timer: `${prefix}RevalidateTimer`,
    plan: `${prefix}RevalidatePlan`,
    laneFetch: `${prefix}LaneFetch`,
    timerApi: `${prefix}TimerApi`,
    setTimeout: `${prefix}SetTimeout`,
    clearTimeout: `${prefix}ClearTimeout`,
    state: `${prefix}ReportState`,
    start: `${prefix}StartListFetch`,
    read: `api${api}Report`,
    fetchLane: `${prefix}-report-fetch`,
    notifyLane: `${prefix}-report-notify`,
  });
}

const PROJECTS_RECHECK = reportRecheckService("projects", "Projects");
const AREAS_RECHECK = reportRecheckService("areas", "Areas");
const NOTEBOOK_RECHECK = reportRecheckService("notebook", "Notebook");
const ALBUM_RECHECK = reportRecheckService("album", "Album");

// What a view may show, next to the exact `stale` and `refreshing` flags that
// write guards read. `outdated`: a report is on screen and the last read
// failed. `checking`: a read is running and there is nothing good to show.
function reportDisplayState(state) {
  const hasReport = Boolean(state.report);
  const failed = Boolean(state.error);
  state.outdated = hasReport && failed;
  state.checking = Boolean(state.refreshing) && (!hasReport || failed);
  return state;
}

function reportDisplayKey(state) {
  return [
    state.report || null,
    Boolean(state.unavailable),
    Boolean(state.outdated),
    Boolean(state.checking),
    state.error || null,
    state.today || "",
    Boolean(state.syncBusy),
    state.syncError || null,
  ];
}

function reportDisplayKeyEquals(left, right) {
  return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
    left.every((value, index) => value === right[index]);
}

// Paint keys that are strings need a name for "this report object". Identical
// command output keeps the object, so it keeps the name.
const reportIdentityIds = new WeakMap();
let reportIdentityNext = 1;

function reportIdentityKey(report) {
  if (!report || typeof report !== "object") return "0";
  let id = reportIdentityIds.get(report);
  if (!id) {
    id = String(reportIdentityNext);
    reportIdentityNext += 1;
    reportIdentityIds.set(report, id);
  }
  return id;
}

function reportOutputUnchanged(report, currentRaw, nextRaw) {
  return Boolean(report) && typeof currentRaw === "string" && currentRaw === nextRaw;
}

function reportRecheckNow(plugin, service) {
  try {
    const timers = plugin[service.timerApi]();
    if (typeof timers.now === "number") return timers.now;
    if (typeof timers.now === "function") return Number(timers.now()) || 0;
  } catch (_error) { /* fall back to the wall clock */ }
  return Date.now();
}

function reportRecheckTooOld(plugin, service) {
  const checkedAt = plugin[service.checkedAt];
  if (!plugin[service.report] || !Number.isFinite(checkedAt)) return false;
  return reportAgeTooOld(checkedAt, reportRecheckNow(plugin, service));
}

function reportAgeTooOld(checkedAt, now) {
  const age = now - checkedAt;
  return age > REPORT_MAX_AGE_MS || age < 0;
}

function reportRecheckHasReaders(plugin, service) {
  return plugin[service.active] !== false &&
    plugin[service.subscribers] instanceof Set && plugin[service.subscribers].size > 0;
}

function reportRecheckRunLane(plugin, lane, work, bypass) {
  if (typeof plugin.burstRefreshRunLane !== "function") {
    work();
    return;
  }
  // `freshFacts`: a lane that already ran in this flush runs again, so news
  // that arrives during a flush is never dropped.
  plugin.burstRefreshRunLane(lane, work, bypass ? { bypass: true, freshFacts: true } : { freshFacts: true });
}

function reportRecheckTell(plugin, service, subscriber, state) {
  plugin[service.seen]?.set?.(subscriber, reportDisplayKey(state));
  try { subscriber(state); } catch (_error) { /* one view cannot break another */ }
}

function reportRecheckBehind(plugin, service, subscriber, key) {
  if (plugin[service.transitions]?.has?.(subscriber)) return false;
  return !reportDisplayKeyEquals(plugin[service.seen]?.get?.(subscriber), key);
}

function reportRecheckNotify(plugin, service, options = {}) {
  if (!reportRecheckHasReaders(plugin, service)) return;
  if (!(plugin[service.seen] instanceof WeakMap)) plugin[service.seen] = new WeakMap();
  // Write guards watch every step, at once.
  if (plugin[service.transitions]?.size) {
    for (const subscriber of [...plugin[service.transitions]]) {
      reportRecheckTell(plugin, service, subscriber, plugin[service.state]());
    }
  }
  const key = reportDisplayKey(plugin[service.state]());
  if (![...plugin[service.subscribers]].some((subscriber) => reportRecheckBehind(plugin, service, subscriber, key))) return;
  reportRecheckRunLane(plugin, service.notifyLane, () => {
    if (!reportRecheckHasReaders(plugin, service)) return;
    for (const subscriber of plugin[service.subscribers]) {
      // A view may change the state while it paints, so read it each time.
      const state = plugin[service.state]();
      if (reportRecheckBehind(plugin, service, subscriber, reportDisplayKey(state))) {
        reportRecheckTell(plugin, service, subscriber, state);
      }
    }
  }, options.bypass === true);
}

function reportRecheckSubscribe(plugin, service, subscriber, options = {}) {
  if (typeof subscriber !== "function" || plugin[service.active] === false) return () => {};
  if (!(plugin[service.subscribers] instanceof Set)) plugin[service.subscribers] = new Set();
  if (!(plugin[service.transitions] instanceof Set)) plugin[service.transitions] = new Set();
  if (!(plugin[service.seen] instanceof WeakMap)) plugin[service.seen] = new WeakMap();
  plugin[service.subscribers].add(subscriber);
  if (options && options.transitions === true) plugin[service.transitions].add(subscriber);
  reportRecheckTell(plugin, service, subscriber, plugin[service.state]());
  // An opening card shows the last good report and asks at once. Only the
  // answer may wait for a burst of writes to end.
  void plugin[service.read]({
    force: reportRecheckTooOld(plugin, service),
    quiet: Boolean(plugin[service.report]),
  });
  return () => {
    plugin[service.subscribers]?.delete?.(subscriber);
    plugin[service.transitions]?.delete?.(subscriber);
    plugin[service.seen]?.delete?.(subscriber);
  };
}

function reportRecheckCancel(plugin, service) {
  plugin[service.clearTimeout](plugin[service.timer]);
  plugin[service.timer] = null;
  plugin[service.plan] = null;
}

function reportRecheckArm(plugin, service, plan, now) {
  plugin[service.clearTimeout](plugin[service.timer]);
  plugin[service.plan] = plan;
  plugin[service.timer] = plugin[service.setTimeout](
    () => reportRecheckFire(plugin, service),
    Math.max(0, plan.dueAt - now),
  );
}

// What to wait for next, or null when the read that already waits is enough.
// `cause` is "write", "switch", "focus", or "prompt" (Bob changed the note
// itself and waits for the result).
function reportRecheckNextPlan(plan, cause, now, promptDelayMs = REPORT_PROMPT_DELAY_MS) {
  const soon = now + promptDelayMs;
  if (cause === "switch") {
    return plan ? null : { prompt: false, force: false, dueAt: soon, firstWriteAt: null };
  }
  if (cause === "write") {
    // A write never moves a read that somebody waits for.
    if (plan?.prompt) return null;
    const firstWriteAt = plan?.firstWriteAt ?? now;
    return {
      prompt: false,
      force: plan?.force === true,
      dueAt: Math.min(now + REPORT_WRITE_QUIET_MS, firstWriteAt + REPORT_WRITE_MAX_WAIT_MS),
      firstWriteAt,
    };
  }
  if (cause === "focus") {
    return {
      prompt: plan?.prompt === true,
      force: true,
      dueAt: plan ? Math.min(plan.dueAt, soon) : soon,
      firstWriteAt: plan?.firstWriteAt ?? null,
    };
  }
  return {
    prompt: true,
    force: plan?.force === true,
    dueAt: plan && !plan.prompt ? Math.min(plan.dueAt, soon) : soon,
    firstWriteAt: null,
  };
}

function reportRecheckSchedule(plugin, service, cause) {
  if (!reportRecheckHasReaders(plugin, service)) return;
  const now = reportRecheckNow(plugin, service);
  const waiting = plugin[service.timer] !== null && plugin[service.timer] !== undefined;
  let force = false;
  if (cause === "switch") {
    // A read that is running or waiting already covers this switch.
    if (waiting || plugin[service.laneFetch] || plugin[service.flight]) return;
    force = reportRecheckTooOld(plugin, service);
    const current = plugin[service.report] && !plugin[service.stale] && !plugin[service.error] &&
      (plugin[service.reportGeneration] || 0) >= (plugin[service.generation] || 0);
    if (current && !force) return;
  }
  const plan = reportRecheckNextPlan(waiting ? plugin[service.plan] : null, cause, now);
  if (plan) reportRecheckArm(plugin, service, { ...plan, force: plan.force || force }, now);
}

function reportRecheckFire(plugin, service) {
  const plan = plugin[service.plan] || { prompt: true, force: false };
  plugin[service.timer] = null;
  plugin[service.plan] = null;
  if (!reportRecheckHasReaders(plugin, service)) return;
  if (plan.prompt) void plugin[service.read]({ force: plan.force });
  else reportRecheckInLane(plugin, service, plan.force);
}

// A read nobody waits for starts when the writes around it settle.
function reportRecheckInLane(plugin, service, force) {
  plugin[service.laneFetch] = { force: force === true || plugin[service.laneFetch]?.force === true };
  reportRecheckRunLane(plugin, service.fetchLane, () => {
    const queued = plugin[service.laneFetch];
    plugin[service.laneFetch] = null;
    if (queued && reportRecheckHasReaders(plugin, service)) {
      void plugin[service.read]({ force: queued.force, passive: true });
    }
  }, false);
}

// The read that starts now answers everything asked for before it, so a timer
// that was waiting has nothing left to do.
function reportRecheckBegin(plugin, service, generation, options = {}) {
  let urgent = options.passive !== true && options.quiet !== true;
  if (generation >= (plugin[service.generation] || 0)) {
    if (plugin[service.plan]?.prompt) urgent = true;
    reportRecheckCancel(plugin, service);
  }
  if ((plugin[service.queuedGeneration] || 0) <= generation) {
    plugin[service.queuedGeneration] = 0;
    plugin[service.queuedPrompt] = false;
  }
  plugin[service.laneFetch] = null;
  const flight = {
    generation,
    epoch: plugin[`${service.prefix}DataEpoch`] || 0,
    startedAt: reportRecheckNow(plugin, service),
    urgent,
    promise: null,
  };
  plugin[service.flight] = flight;
  reportRecheckNotify(plugin, service, { bypass: urgent });
  return flight;
}

// Demand that arrives while a read is running.
function reportRecheckJoin(plugin, service, target, options = {}) {
  const flight = plugin[service.flight];
  if (options.passive !== true && options.quiet !== true) flight.urgent = true;
  if (target <= flight.generation) return;
  plugin[service.queuedGeneration] = Math.max(plugin[service.queuedGeneration] || 0, target);
  if (options.passive !== true) plugin[service.queuedPrompt] = true;
}

// A write that landed during a read needs one more read after it.
function reportRecheckFollowUp(plugin, service, flight) {
  const queued = plugin[service.queuedGeneration] || 0;
  if (plugin[service.active] === false || queued <= flight.generation) return;
  const waiting = plugin[service.timer] !== null && plugin[service.timer] !== undefined;
  const prompt = plugin[service.queuedPrompt] === true;
  // The timer that is already set will do it, unless somebody waits now and
  // the timer only follows a run of writes.
  if (waiting && (!prompt || plugin[service.plan]?.prompt !== false)) return;
  if (prompt) plugin[service.start](queued, { quiet: !flight.urgent });
  else if (reportRecheckHasReaders(plugin, service)) reportRecheckInLane(plugin, service, false);
}

function reportRecheckSetup(plugin, service) {
  plugin[service.checkedAt] = null;
  plugin[service.queuedGeneration] = 0;
  plugin[service.queuedPrompt] = false;
  plugin[service.subscribers] = new Set();
  plugin[service.transitions] = new Set();
  plugin[service.seen] = new WeakMap();
  plugin[service.timer] = null;
  plugin[service.plan] = null;
  plugin[service.laneFetch] = null;
}

function reportRecheckTeardown(plugin, service) {
  reportRecheckCancel(plugin, service);
  plugin[service.laneFetch] = null;
  plugin[service.queuedPrompt] = false;
  plugin[service.checkedAt] = null;
  plugin[service.subscribers]?.clear?.();
  plugin[service.transitions]?.clear?.();
}

// Some painted facts come from the metadata cache instead of a report: the
// date chips on album records, a catalog's hue, a notebook header's links.
// The reports no longer speak on every write, so refresh those views when a
// note's frontmatter really changed.
function reportRefreshNoteFacts(plugin) {
  reportRecheckRunLane(plugin, "report-note-facts", () => {
    for (const method of [
      "scheduleAlbumRecordsRefresh",
      "scheduleAlbumCatalogRefresh",
      "scheduleProjectsCatalogRefresh",
      "scheduleNotebookCatalogRefresh",
      "scheduleNotebookHeaderRefresh",
    ]) {
      try { plugin[method]?.(); } catch (_error) { /* one view cannot block another */ }
    }
  }, false);
}
