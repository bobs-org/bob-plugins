// --- Today walk queue (api.todayWalk v1) ----------------------------------
// Pure ledger-order walk behind `]t` / `[t` and `]T` / `[T`. Membership is
// the dedicated Task Links under today's open Pomodoros
// (`todayCache.resolvedLinks`), filtered to unique open `#task` rows.
// Groups stay in first-occurrence ledger order (`running_behavior =
// running_entry`); duplicate-only Pomodoros are not occupied. Never calls
// `freshnessEnsureMemo` / `dependencyTasksDuplicateKeys`.

function todayWalkWithMdPath(path) {
  const text = typeof path === "string" ? path : "";
  if (!text) {
    return "";
  }
  return /\.md$/i.test(text) ? text : `${text}.md`;
}

function todayWalkTaskKey(task) {
  const rawPath = planTaskPath(task);
  if (typeof rawPath !== "string" || !rawPath) {
    return null;
  }
  const blockId = planTaskBlockId(task);
  if (!blockId) {
    return null;
  }
  return `${todayWalkWithMdPath(rawPath)}#${blockId}`;
}

function todayWalkTaskLine(task) {
  if (!task || typeof task !== "object") {
    return 1;
  }
  if (Number.isInteger(task.lineNumber)) {
    return task.lineNumber + 1;
  }
  if (Number.isInteger(task.line)) {
    return task.line;
  }
  const location = task.taskLocation;
  if (location && Number.isInteger(location.lineNumber)) {
    return location.lineNumber + 1;
  }
  return 1;
}

function todayWalkTaskLine0(task) {
  if (task && Number.isInteger(task.lineNumber)) {
    return task.lineNumber;
  }
  return todayWalkTaskLine(task) - 1;
}

function todayWalkDisposition(task) {
  const symbol = planTaskStatusSymbol(task);
  if (symbol === "?" || symbol === " " || symbol === "*" || symbol === "/") {
    return "open";
  }
  const type =
    task && task.status && typeof task.status === "object"
      ? task.status.type
      : null;
  if (type === "NON_TASK") {
    return "unresolved";
  }
  if (type === "TODO" || type === "IN_PROGRESS" || type === "ON_HOLD") {
    return "open";
  }
  return "drop";
}

function todayWalkStatusName(task) {
  const name =
    task && task.status && typeof task.status.name === "string"
      ? task.status.name
      : "";
  if (name) {
    return name;
  }
  const symbol = planTaskStatusSymbol(task);
  if (symbol === "*") {
    return "Next";
  }
  if (symbol === "/") {
    return "In Progress";
  }
  if (symbol === "?") {
    return "Blocked";
  }
  if (symbol === "x" || symbol === "X") {
    return "Done";
  }
  if (symbol === "-") {
    return "Cancelled";
  }
  return "Todo";
}

function todayWalkLane(task) {
  if (dashboardLaneStatusMatches(task, "pending")) {
    return "pending";
  }
  if (dashboardLaneStatusMatches(task, "next")) {
    return "next";
  }
  return "ready";
}

function todayWalkCall(fn, fallback, arg1, arg2) {
  if (typeof fn !== "function") {
    return fallback;
  }
  try {
    return fn(arg1, arg2);
  } catch (error) {
    return fallback;
  }
}

function todayWalkIndexTasks(tasks) {
  const tasksByKey = new Map();
  const duplicateTaskKeys = new Set();
  const list = Array.isArray(tasks) ? tasks : [];
  for (const task of list) {
    const key = todayWalkTaskKey(task);
    if (!key) {
      continue;
    }
    if (tasksByKey.has(key)) {
      duplicateTaskKeys.add(key);
      continue;
    }
    tasksByKey.set(key, task);
  }
  return { tasksByKey, duplicateTaskKeys };
}

function todayWalkBlockVerdict(blockLineFor, task, key) {
  if (typeof blockLineFor !== "function") {
    return "ok";
  }
  const parts = todayKeyParts(key);
  const verdict = todayWalkCall(blockLineFor, null, parts.path, parts.blockId);
  if (verdict === true) {
    return "unresolved";
  }
  if (verdict && typeof verdict === "object") {
    if (verdict.duplicate === true) {
      return "unresolved";
    }
    if (Number.isInteger(verdict.line) && verdict.line !== todayWalkTaskLine0(task)) {
      return "unresolved";
    }
  }
  return "ok";
}

function todayWalkGroupExempt(name, exemptKeys) {
  const components = pomodoroThemeComponentsWithOffsets(name);
  if (!components.length) {
    return false;
  }
  const exempt = exemptKeys instanceof Set ? exemptKeys : new Set();
  return components.every((component) => exempt.has(component.key));
}

function todayWalkBaseHue(parts) {
  const list = Array.isArray(parts) ? parts : [];
  for (const part of list) {
    if (part && typeof part.hue === "string" && part.hue) {
      return part.hue;
    }
  }
  return null;
}

function todayWalkBudgetLinks(budgetSummary) {
  const links =
    budgetSummary && budgetSummary.links && typeof budgetSummary.links === "object"
      ? budgetSummary.links
      : null;
  return {
    count: links && typeof links.count === "number" ? links.count : 0,
    cap: links && typeof links.cap === "number" ? links.cap : 0,
    over: !!(links && links.over),
    offClock: links && typeof links.offClock === "number" ? links.offClock : 0,
  };
}

function todayWalkCreated(task) {
  for (const key of ["createdDate", "created", "createdDay"]) {
    const value = task && task[key];
    if (typeof value === "string" && value) {
      return value;
    }
  }
  return null;
}

// Pure queue over Tasks-plugin task objects and a todayCache snapshot.
// `options.blockLineFor(path, blockId)` may return `{ duplicate: true }` or
// `{ line }` (0-based) to reject ambiguous `^blockId`s. `options.hueFor`,
// `options.exemptKeys`, `options.isEvent`, `options.isOffClock`,
// `options.snoozedCount`, and `options.nextWakeAt` fill display fields.
// Returns a frozen `{ entries, groups, ledgerMap, counts }`.
function todayWalkQueueFromTasks(tasks, todayCache, options = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const cache = todayCache && typeof todayCache === "object" ? todayCache : {};
  const resolved = Array.isArray(cache.resolvedLinks) ? cache.resolvedLinks : [];
  const openEntries = Array.isArray(cache.openEntries) ? cache.openEntries : [];
  const homeLabels =
    cache.homeLabels instanceof Map ? cache.homeLabels : new Map();
  const runningEntryLine =
    typeof cache.runningEntryLine === "number" ? cache.runningEntryLine : null;
  const opts = options && typeof options === "object" ? options : {};
  const blockLineFor = opts.blockLineFor;
  const hueFor = opts.hueFor;
  const exemptKeys =
    opts.exemptKeys instanceof Set ? opts.exemptKeys : new Set();
  const isEvent = opts.isEvent;
  const isOffClock = opts.isOffClock;
  const offClockKeys =
    cache.offClockKeys instanceof Set ? cache.offClockKeys : new Set();
  const { tasksByKey, duplicateTaskKeys } = todayWalkIndexTasks(list);
  const entryByLine = new Map();
  for (const entry of openEntries) {
    if (entry && typeof entry.entryLine === "number") {
      entryByLine.set(entry.entryLine, entry);
    }
  }

  const firstOwner = new Map();
  let unresolvedExtra = 0;
  for (const item of resolved) {
    if (!item || typeof item.key !== "string" || !item.key || !item.link) {
      continue;
    }
    const key = item.key;
    const link = item.link;
    if (duplicateTaskKeys.has(key)) {
      unresolvedExtra += 1;
      continue;
    }
    const task = tasksByKey.get(key);
    if (!task) {
      unresolvedExtra += 1;
      continue;
    }
    const disposition = todayWalkDisposition(task);
    if (disposition === "unresolved") {
      unresolvedExtra += 1;
      continue;
    }
    if (todayWalkBlockVerdict(blockLineFor, task, key) === "unresolved") {
      unresolvedExtra += 1;
      continue;
    }
    if (disposition !== "open") {
      continue;
    }
    const owner = firstOwner.get(key);
    if (owner) {
      if (typeof link.entryLine === "number") {
        owner.entryLines.add(link.entryLine);
      }
      if (
        typeof runningEntryLine === "number" &&
        link.entryLine === runningEntryLine &&
        owner.link.entryLine !== runningEntryLine
      ) {
        const running = entryByLine.get(runningEntryLine);
        owner.alsoRunningRange =
          running && typeof running.range === "string" ? running.range : null;
      }
      continue;
    }
    const entryLines = new Set();
    if (typeof link.entryLine === "number") {
      entryLines.add(link.entryLine);
    }
    firstOwner.set(key, {
      task,
      link,
      key,
      entryLines,
      alsoRunningRange: null,
    });
  }

  const occupiedOrder = [];
  const occupiedSeen = new Set();
  const walked = [];
  for (const owner of firstOwner.values()) {
    const entryLine = owner.link.entryLine;
    if (typeof entryLine === "number" && !occupiedSeen.has(entryLine)) {
      occupiedSeen.add(entryLine);
      occupiedOrder.push(entryLine);
    }
    walked.push(owner);
  }

  const groupDrafts = occupiedOrder.map((entryLine) => {
    const entry = entryByLine.get(entryLine) || {};
    const name =
      typeof entry.name === "string" && entry.name ? entry.name : null;
    const home = homeLabels.get(entryLine);
    const label =
      name || (typeof home === "string" && home ? home : PLAN_UNNAMED_THEME);
    const parts = Object.freeze(
      pomodoroThemePillModels(name || "", hueFor).slice(),
    );
    const hue = todayWalkBaseHue(parts);
    return {
      id: String(entryLine),
      entryLine,
      endLine:
        typeof entry.endLine === "number" ? entry.endLine : entryLine,
      name,
      label,
      parts,
      baseHue: hue,
      exempt: todayWalkGroupExempt(name || "", exemptKeys),
      unnamed: !name,
      running: entryLine === runningEntryLine,
      range: typeof entry.range === "string" ? entry.range : null,
      placeholder: entry.placeholder === true,
      firstIndex: -1,
      lastIndex: -1,
      count: 0,
    };
  });
  const groupIndexByLine = new Map();
  for (let index = 0; index < groupDrafts.length; index += 1) {
    groupIndexByLine.set(groupDrafts[index].entryLine, index);
  }
  const labelCounts = new Map();
  for (const draft of groupDrafts) {
    labelCounts.set(draft.label, (labelCounts.get(draft.label) || 0) + 1);
  }
  const labelSeen = new Map();
  for (const draft of groupDrafts) {
    const total = labelCounts.get(draft.label) || 1;
    const seen = (labelSeen.get(draft.label) || 0) + 1;
    labelSeen.set(draft.label, seen);
    draft.duplicateIndex = seen;
    draft.duplicateTotal = total;
    draft.displayLabel = total > 1 ? `${draft.label} #${seen}` : draft.label;
  }

  const rawEntries = [];
  const entryIndexByKey = new Map();
  for (const owner of walked) {
    const task = owner.task;
    const link = owner.link;
    const key = owner.key;
    const entryLine = link.entryLine;
    const groupIndex = groupIndexByLine.has(entryLine)
      ? groupIndexByLine.get(entryLine)
      : -1;
    const draft = groupIndex >= 0 ? groupDrafts[groupIndex] : null;
    if (draft) {
      if (draft.firstIndex < 0) {
        draft.firstIndex = rawEntries.length;
      }
      draft.lastIndex = rawEntries.length;
      draft.count += 1;
    }
    const line = todayWalkTaskLine(task);
    const path = todayWalkWithMdPath(planTaskPath(task));
    const blockId = planTaskBlockId(task);
    const offClock =
      todayWalkCall(isOffClock, false, key) === true || offClockKeys.has(key);
    rawEntries.push({
      key,
      path,
      line,
      lineNumber: line - 1,
      originalMarkdown:
        typeof task.originalMarkdown === "string" ? task.originalMarkdown : "",
      text:
        typeof task.description === "string"
          ? task.description
          : typeof task.text === "string"
            ? task.text
            : "",
      blockId,
      statusSymbol: planTaskStatusSymbol(task),
      statusName: todayWalkStatusName(task),
      lane: todayWalkLane(task),
      created: todayWalkCreated(task),
      isEvent: todayWalkCall(isEvent, false, task) === true,
      isBlocked: planTaskIsBlocked(task, list) === true,
      offClock,
      groupId: draft ? draft.id : String(entryLine),
      groupIndex,
      groupLabel: draft ? draft.displayLabel : PLAN_UNNAMED_THEME,
      groupHue: draft ? draft.baseHue : null,
      groupExempt: draft ? draft.exempt : false,
      groupRunning: draft ? draft.running : false,
      groupRange: draft ? draft.range : null,
      groupParts: draft ? draft.parts : Object.freeze([]),
      ledgerLine: link.ledgerLine,
      extraGroups: Math.max(0, owner.entryLines.size - 1),
      alsoRunningRange: owner.alsoRunningRange,
      _groupRankSlot: draft ? draft.count : 0,
    });
    entryIndexByKey.set(key, rawEntries.length - 1);
  }

  const total = rawEntries.length;
  const entries = rawEntries.map((entry, at) => {
    const draft =
      entry.groupIndex >= 0 ? groupDrafts[entry.groupIndex] : null;
    const groupTotal = draft ? draft.count : 0;
    return Object.freeze({
      key: entry.key,
      path: entry.path,
      line: entry.line,
      lineNumber: entry.lineNumber,
      originalMarkdown: entry.originalMarkdown,
      text: entry.text,
      blockId: entry.blockId,
      statusSymbol: entry.statusSymbol,
      statusName: entry.statusName,
      lane: entry.lane,
      created: entry.created,
      isEvent: entry.isEvent,
      isBlocked: entry.isBlocked,
      offClock: entry.offClock,
      groupId: entry.groupId,
      groupIndex: entry.groupIndex,
      groupRank: entry._groupRankSlot,
      groupTotal,
      groupLabel: entry.groupLabel,
      groupHue: entry.groupHue,
      groupExempt: entry.groupExempt,
      groupRunning: entry.groupRunning,
      groupRange: entry.groupRange,
      groupParts: entry.groupParts,
      ledgerLine: entry.ledgerLine,
      extraGroups: entry.extraGroups,
      alsoRunningRange: entry.alsoRunningRange,
      rank: at + 1,
      total,
    });
  });

  const groups = groupDrafts.map((draft) =>
    Object.freeze({
      id: draft.id,
      entryLine: draft.entryLine,
      endLine: draft.endLine,
      name: draft.name,
      label: draft.label,
      displayLabel: draft.displayLabel,
      parts: draft.parts,
      baseHue: draft.baseHue,
      exempt: draft.exempt,
      unnamed: draft.unnamed,
      running: draft.running,
      range: draft.range,
      placeholder: draft.placeholder,
      first: draft.firstIndex >= 0 ? entries[draft.firstIndex] : null,
      last: draft.lastIndex >= 0 ? entries[draft.lastIndex] : null,
      count: draft.count,
      duplicateIndex: draft.duplicateIndex,
      duplicateTotal: draft.duplicateTotal,
    }),
  );

  const linksByLine = Object.create(null);
  for (const item of resolved) {
    const link = item && item.link;
    if (!link || typeof link.ledgerLine !== "number") {
      continue;
    }
    const walkedIndex = entryIndexByKey.has(item.key)
      ? entryIndexByKey.get(item.key)
      : -1;
    const entryLine = link.entryLine;
    const groupIndex = groupIndexByLine.has(entryLine)
      ? groupIndexByLine.get(entryLine)
      : -1;
    linksByLine[link.ledgerLine] = Object.freeze({
      entryIndex: walkedIndex,
      groupIndex,
      groupId: String(entryLine),
      entryLine,
    });
  }
  const entrySpanByLine = Object.create(null);
  for (const entry of openEntries) {
    if (!entry || typeof entry.entryLine !== "number") {
      continue;
    }
    const entryLine = entry.entryLine;
    const endLine =
      typeof entry.endLine === "number" ? entry.endLine : entryLine;
    const groupIndex = groupIndexByLine.has(entryLine)
      ? groupIndexByLine.get(entryLine)
      : -1;
    const span = Object.freeze({
      entryLine,
      endLine,
      groupIndex,
      groupId: String(entryLine),
    });
    for (let line = entryLine; line <= endLine; line += 1) {
      entrySpanByLine[line] = span;
    }
  }

  let runningGroupIndex = -1;
  if (typeof runningEntryLine === "number") {
    const found = groupIndexByLine.get(runningEntryLine);
    runningGroupIndex = typeof found === "number" ? found : -1;
  }
  const budgetLinks = todayWalkBudgetLinks(cache.budgetSummary);
  const unresolvedBase =
    typeof cache.unresolvedLinksCount === "number"
      ? cache.unresolvedLinksCount
      : 0;
  const snoozedCount =
    typeof opts.snoozedCount === "number" ? opts.snoozedCount : 0;
  const nextWakeAt =
    typeof opts.nextWakeAt === "string" ? opts.nextWakeAt : null;

  return Object.freeze({
    entries: Object.freeze(entries),
    groups: Object.freeze(groups),
    ledgerMap: Object.freeze({
      linksByLine: Object.freeze(linksByLine),
      entrySpanByLine: Object.freeze(entrySpanByLine),
    }),
    counts: Object.freeze({
      total,
      groups: groups.length,
      runningGroupIndex,
      linksCount: budgetLinks.count,
      linksCap: budgetLinks.cap,
      linksOver: budgetLinks.over,
      offClockLinks: budgetLinks.offClock,
      hasSection: cache.hasSection === true,
      unresolved: unresolvedBase + unresolvedExtra,
      snoozed: snoozedCount,
      nextWakeAt,
    }),
  });
}
