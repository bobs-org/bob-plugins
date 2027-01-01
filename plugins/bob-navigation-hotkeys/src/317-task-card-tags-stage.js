// Pure model for the Task Card Tags stage. The stage consumes Bob's `tags`
// report and the byte-pinned line twin; it never reads the vault or touches
// the DOM. Draft changes remain separate from the source lines until a later
// commit phase applies the returned edit plan.

const TASK_CARD_TAGS_PRE_POST_TIERS = new Set(["pre", "post"]);
const TASK_CARD_TAGS_DEPRECATED_OFF = new Set([
  "offclock",
  "off-clock",
  "untracked",
]);

function taskCardTagsKey(value) {
  return String(value == null ? "" : value).replace(/[A-Z]/g, (letter) =>
    letter.toLowerCase(),
  );
}

function taskCardTagsCopyDraft(draft) {
  return (Array.isArray(draft) ? draft : []).map((entry) => ({ ...entry }));
}

function taskCardTagsCopyState(state) {
  const source = state && typeof state === "object" ? state : {};
  const snapshots = {};
  for (const [key, snapshot] of Object.entries(source.mixedSnapshots || {})) {
    snapshots[key] = {
      draft: taskCardTagsCopyDraft(snapshot.draft),
      skips: (snapshot.skips || []).map((entry) => ({ ...entry })),
      keys: (snapshot.keys || []).slice(),
    };
  }
  return {
    draft: taskCardTagsCopyDraft(source.draft),
    mixedSteps: { ...(source.mixedSteps || {}) },
    mixedSnapshots: snapshots,
    skips: (source.skips || []).map((entry) => ({ ...entry })),
    query: typeof source.query === "string" ? source.query : "",
    overtype: source.overtype ? { ...source.overtype } : null,
    lastAction: source.lastAction ? { ...source.lastAction } : null,
  };
}

function taskCardTagsReport(input) {
  const source = input && typeof input === "object" ? input : {};
  return source.report || source.catalogReport || source.taskTags || source.catalog || {};
}

// g inside Tags toggles #agent alongside the catalog shortcut. Leave
// configured accelerators (including multi-key sequences) authoritative.
function taskCardTagsGFree(list) {
  return !list.some((entry) => taskCardTagsKey(entry?.accelerator).startsWith("g"));
}

// Retired agent request spellings stay reserved in bob-cli but never enter
// the catalog. A stale desktop report or persisted last-good catalog can
// still list them; drop those rows here so every stage/commit entry point
// (including picker-held reports) offers only writable tags. Lines carrying
// the retired spellings surface through the foreign strip instead.
const TASK_CARD_TAGS_RETIRED_AGENT_NAMES = Object.freeze([
  "agent_plan",
  "agent_research",
]);

function taskCardTagsIsRetiredAgentName(name) {
  const key = taskCardTagsKey(name);
  return TASK_CARD_TAGS_RETIRED_AGENT_NAMES.some(
    (candidate) => candidate === key,
  );
}

function taskCardTagsRows(report) {
  const list = report && Array.isArray(report.tags) ? report.tags : [];
  const gFree = taskCardTagsGFree(list);
  return list
    .filter(
      (entry) =>
        entry &&
        typeof entry.name === "string" &&
        entry.name !== "" &&
        !taskCardTagsIsRetiredAgentName(entry.name),
    )
    .map((entry, index) => ({
      name: entry.name,
      tag: typeof entry.tag === "string" ? entry.tag : `#${entry.name}`,
      accelerator: typeof entry.accelerator === "string" && entry.accelerator !== ""
        ? entry.accelerator
        : gFree && entry.name === "agent" ? "g" : null,
      description: typeof entry.description === "string" ? entry.description : "",
      hue: entry.hue == null ? null : entry.hue,
      group: typeof entry.group === "string" && entry.group !== "" ? entry.group : null,
      listed: entry.listed !== false,
      reserved: entry.reserved === true,
      origin: typeof entry.origin === "string" ? entry.origin : null,
      catalogIndex: index,
    }));
}

function taskCardTagsTwinCatalog(rows) {
  return { entries: rows.map(({ name, tag, group }) => ({ name, tag, group })) };
}

function taskCardTagsNormalizeTarget(target, index) {
  const source = target && typeof target === "object" ? target : {};
  const lineNumber = Number.isInteger(source.line)
    ? source.line
    : Number.isInteger(source.lineNumber)
      ? source.lineNumber
      : Number.isInteger(source.index)
        ? source.index
        : index;
  const rawLine = typeof source.rawLine === "string"
    ? source.rawLine
    : typeof source.lineText === "string"
      ? source.lineText
      : typeof source.text === "string"
        ? source.text
        : "";
  const noteText = typeof source.noteText === "string"
    ? source.noteText
    : typeof source.content === "string"
      ? source.content
      : "";
  const lineTags = typeof taskLineTagsRead === "function"
    ? taskLineTagsRead(rawLine, { entries: [] })
    : { present: [], groupMembers: [], foreign: [], bobOwned: [], protected: [] };
  return {
    index,
    path: typeof source.path === "string" ? source.path : "",
    line: lineNumber,
    rawLine,
    noteText,
    closed: source.closed === true,
    landed: source.landed === true,
    status: source.status || source.lane || source.taskStatus || null,
    isEventTask: source.isEventTask === true || source.eventTask === true,
    isRecurring: source.isRecurring === true || source.recurring === true,
    hasAgentLink: source.hasAgentLink === true,
    inbox: source.inbox === true,
    _source: source,
    _initialTags: lineTags,
  };
}

function taskCardTagsLineTags(target, catalog) {
  if (typeof taskLineTagsRead !== "function") {
    return { present: [], groupMembers: [], foreign: [], bobOwned: [], protected: [] };
  }
  return taskLineTagsRead(target.rawLine, catalog);
}

// Map a card session's targets onto the stage/commit model input shape. The
// card row projection and the commit model share this so both judge the same
// targets. Closed flags ride the session targets; the landed flag stays false
// here because the row never settles the walk.
function taskCardTagsCardTargets(session, filePath) {
  const targets = session && Array.isArray(session.targets) ? session.targets : [];
  return targets.map((target, index) => {
    const source = target && typeof target === "object" ? target : {};
    const line = Number.isInteger(source.line)
      ? source.line
      : Number.isInteger(source.cursorLine)
        ? source.cursorLine
        : index;
    return {
      path: typeof source.path === "string" && source.path
        ? source.path
        : typeof filePath === "string" ? filePath : "",
      line,
      rawLine: typeof source.rawLine === "string"
        ? source.rawLine
        : typeof source.lineText === "string"
          ? source.lineText
          : "",
      noteText: typeof source.content === "string"
        ? source.content
        : typeof source.noteText === "string"
          ? source.noteText
          : typeof session.content === "string" ? session.content : "",
      closed: source.closed === true,
      landed: false,
    };
  });
}

function taskCardTagsHasName(tags, name) {
  const key = taskCardTagsKey(name);
  return (tags && Array.isArray(tags.present) ? tags.present : []).some(
    (entry) => taskCardTagsKey(entry.name) === key,
  );
}

function taskCardTagsIsOffMember(name) {
  const key = taskCardTagsKey(name);
  return key === "off" || TASK_CARD_TAGS_DEPRECATED_OFF.has(key);
}

function taskCardTagsTargetHasRow(target, row, catalog) {
  const tags = taskCardTagsLineTags(target, catalog);
  if (row.group === "clock" && taskCardTagsKey(row.name) === "off") {
    return (tags.groupMembers || []).some(
      (entry) => entry.group === "clock" && taskCardTagsIsOffMember(entry.name),
    );
  }
  return taskCardTagsHasName(tags, row.name);
}

function taskCardTagsDraftValue(state, targetIndex, name) {
  const key = taskCardTagsKey(name);
  const found = state.draft.find(
    (entry) => entry.targetIndex === targetIndex && entry.key === key,
  );
  return found ? found.present : undefined;
}

function taskCardTagsWanted(state, target, row, catalog) {
  const value = taskCardTagsDraftValue(state, target.index, row.name);
  return value === undefined ? taskCardTagsTargetHasRow(target, row, catalog) : value;
}

function taskCardTagsSetWanted(state, target, row, catalog, wanted) {
  const baseline = taskCardTagsTargetHasRow(target, row, catalog);
  const key = taskCardTagsKey(row.name);
  const existing = state.draft.findIndex(
    (entry) => entry.targetIndex === target.index && entry.key === key,
  );
  if (wanted === baseline) {
    if (existing >= 0) state.draft.splice(existing, 1);
  } else if (existing >= 0) {
    state.draft[existing].present = wanted;
  } else {
    state.draft.push({ targetIndex: target.index, key, name: row.name, present: wanted });
  }
}

function taskCardTagsHideOwner(target) {
  if (typeof taskLineTagsHideOwner !== "function") return null;
  try {
    return taskLineTagsHideOwner(target.noteText, target.line);
  } catch (_error) {
    return null;
  }
}

function taskCardTagsChangeRefusal(target, row, wanted) {
  if (target.closed) return "Closed tasks keep their tag history";
  if (!wanted) {
    if (taskCardTagsKey(row.name) === "hide" && taskCardTagsHideOwner(target) === "Prj") {
      return "bob projects sync owns #hide on ^prj";
    }
    return null;
  }
  if (!row.listed) return "This tag is not listed in the current catalog";
  if (row.group === "agent" && target.inbox) return TASK_CARD_AGENT_HOME_HINT;
  if (taskCardTagsKey(row.name) === "hide") {
    const owner = taskCardTagsHideOwner(target);
    if (owner === "Prj") return "bob projects sync owns #hide on ^prj";
    if (owner === "DatedProject") return "bob projects sync strips #hide in dated projects";
  }
  return null;
}

function taskCardTagsTargetStatus(target) {
  const explicit = taskCardTagsKey(target.status).replace(/[ _-]+/g, "");
  if (explicit === "blocked") return "blocked";
  if (explicit === "next") return "next";
  if (explicit === "wip" || explicit === "inprogress") return "wip";
  if (explicit === "ready" || explicit === "todo" || explicit === "open") return "ready";
  const line = target.rawLine;
  const match = /^\s*(?:[-+*]|\d+[.)])\s+\[([^\]])\]/.exec(line);
  if (!match) return "unknown";
  if (match[1] === "*") return "next";
  if (match[1] === ">") return "next";
  if (match[1] === "/") return "wip";
  if (match[1] === "?") return "blocked";
  if (match[1] === "x" || match[1] === "X" || match[1] === "-") return "closed";
  return "ready";
}

function taskCardTagsInEventsSection(target) {
  const lines = target.noteText.split("\n");
  let line = target.line;
  if (line < 0 || line >= lines.length) return false;
  let currentHeading = "";
  for (let index = 0; index <= line; index += 1) {
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[index]);
    if (heading) currentHeading = taskCardTagsKey(heading[1]).replace(/\s+/g, " ");
  }
  return currentHeading === "events";
}

function taskCardTagsIsEventTask(target) {
  return target.isEventTask || taskCardTagsInEventsSection(target);
}

function taskCardTagsIsRecurring(target) {
  return target.isRecurring || /(?:🔁|\[(?:repeat|recurrence|rrule)::)/i.test(target.rawLine);
}

function taskCardTagsClockResolution(target, input) {
  const resolver = input && typeof input.effectiveClock === "function"
    ? input.effectiveClock
    : null;
  if (resolver) {
    try {
      const result = resolver(target.path, target.rawLine, target._source);
      if (typeof result === "boolean") return { offClock: result, source: null, notePath: null };
      if (result && typeof result.offClock === "boolean") {
        return {
          offClock: result.offClock,
          source: result.source == null ? null : result.source,
          notePath: result.notePath == null ? null : result.notePath,
        };
      }
    } catch (_error) {
      // An unavailable resolver leaves the physical line tags authoritative.
    }
  }
  const tags = taskCardTagsLineTags(target, input._catalog);
  const clock = (tags.groupMembers || []).find((entry) => entry.group === "clock");
  if (!clock) return { offClock: null, source: null, notePath: null };
  return {
    offClock: !taskCardTagsKey(clock.name).startsWith("on"),
    source: "tag",
    notePath: null,
  };
}

function taskCardTagsSourceLabel(resolution) {
  const raw = resolution && (resolution.notePath || resolution.source);
  if (typeof raw !== "string" || raw === "") return null;
  const withoutExtension = raw.split("/").pop().replace(/\.md$/i, "");
  return withoutExtension || raw;
}

function taskCardTagsBuildForeignStrip(targets, catalog) {
  const rows = [];
  const byName = new Map();
  for (const target of targets) {
    const tags = taskCardTagsLineTags(target, catalog);
    for (const entry of tags.foreign || []) {
      const key = taskCardTagsKey(entry.name);
      let row = byName.get(key);
      if (!row) {
        row = { name: entry.name, tag: `#${entry.name}`, presentCount: 0, targets: [] };
        byName.set(key, row);
        rows.push(row);
      }
      if (!row.targets.includes(target.index)) {
        row.presentCount += 1;
        row.targets.push(target.index);
      }
    }
  }
  return rows;
}

function taskCardTagsResolveReview(input, editPlan) {
  const review = input.review || input.reviewContext || {};
  const hasLanding = review.hasLanding === true || review.landing === true ||
    (review.landing && typeof review.landing === "object");
  const tier = taskCardTagsKey(review.tier || review.landingTier).toUpperCase();
  if (!hasLanding || TASK_CARD_TAGS_PRE_POST_TIERS.has(tier.toLowerCase())) return false;
  const targets = input._targets || [];
  const byIndex = new Map(editPlan.map((edit) => [edit.targetIndex, edit]));
  return targets.some((target) => {
    if (!target.landed || target.closed) return false;
    const edit = byIndex.get(target.index);
    if (!edit || edit.refusal || edit.before === edit.after) return false;
    if ((edit.skippedChanges || []).some((entry) => taskCardTagsKey(entry.name) === "hide")) return false;
    const beforeTags = taskCardTagsLineTags(target, input._catalog);
    const afterTags = typeof taskLineTagsRead === "function"
      ? taskLineTagsRead(edit.after, input._catalog)
      : { present: [] };
    return !taskCardTagsHasEffectiveHide(beforeTags) && taskCardTagsHasEffectiveHide(afterTags);
  });
}

function taskCardTagsHasEffectiveHide(tags) {
  const names = [];
  for (const entry of [...(tags.present || []), ...(tags.foreign || [])]) names.push(entry.name);
  return names.some((name) => {
    const key = taskCardTagsKey(name);
    return key === "hide" || key.startsWith("hide/");
  });
}

function taskCardTagsChangedEntries(target, row, catalog, state) {
  const before = taskCardTagsTargetHasRow(target, row, catalog);
  const after = taskCardTagsWanted(state, target, row, catalog);
  return before === after ? null : { before, after };
}

function taskCardTagsPlanEdits(input, rows, targets, catalog, state) {
  const plan = [];
  const refusals = [];
  for (const target of targets) {
    const before = target.rawLine;
    const removals = [];
    const additions = [];
    const skipped = [];
    for (const row of rows) {
      const change = taskCardTagsChangedEntries(target, row, catalog, state);
      if (!change) continue;
      const refusal = taskCardTagsChangeRefusal(target, row, change.after);
      if (refusal) {
        skipped.push({ name: row.name, tag: row.tag, reason: refusal });
        refusals.push({ path: target.path, line: target.line, tag: row.tag, reason: refusal });
        continue;
      }
      if (change.after) additions.push({ add: row.name });
      else removals.push({ remove: row.group === "clock" && taskCardTagsKey(row.name) === "off" ? "off" : row.name });
    }
    let after = before;
    let refusal = null;
    if (!target.closed && (removals.length || additions.length)) {
      const uniqueRemovals = [];
      const removedKeys = new Set();
      for (const edit of removals) {
        const key = taskCardTagsKey(edit.remove);
        if (!removedKeys.has(key)) {
          removedKeys.add(key);
          uniqueRemovals.push(edit);
        }
      }
      const result = taskLineTagsApply(before, catalog, [...uniqueRemovals, ...additions]);
      if (result && result.ok) after = result.line;
      else {
        refusal = result && result.message ? result.message : "The line could not be edited";
        refusals.push({ path: target.path, line: target.line, reason: refusal });
      }
    }
    for (const request of state.skips.filter((entry) => entry.targetIndex === target.index)) {
      if (!skipped.some((entry) => taskCardTagsKey(entry.name) === request.key)) {
        skipped.push({ name: request.name, tag: request.tag, reason: request.reason });
      }
    }
    const edit = {
      targetIndex: target.index,
      path: target.path,
      line: target.line,
      before,
      after,
    };
    if (target.closed) {
      edit.skipped = true;
      edit.refusal = "Closed tasks keep their tag history";
    } else if (skipped.length) {
      edit.skipped = true;
      edit.skippedChanges = skipped;
    } else if (refusal) {
      edit.refusal = refusal;
    }
    plan.push(edit);
  }
  return { plan, refusals };
}

// A new `#agent` tag brings a block ID, a lane and a freshness mark with it.
// `arming(target, used)` plans those, and `used` keeps two new IDs in one note
// apart. The edit carries the plan as `arming`.
function taskCardTagsArmEdits(plan, targets, arming) {
  if (typeof arming !== "function") return plan;
  const used = new Map();
  return plan.map((edit) => {
    if (edit.refusal || !agentTodoLineArms(edit.before, edit.after)) return edit;
    const target = targets[edit.targetIndex];
    if (!used.has(target.path)) used.set(target.path, taskCardAgentUsedIds(target.noteText, target.path));
    const ids = used.get(target.path);
    const armed = arming(target, ids);
    ids.add(armed.blockId);
    return { ...edit, after: taskCardAgentArmLine(edit.after, armed), arming: armed };
  });
}

// What arming does besides asking for an agent, on one line for all targets.
function taskCardTagsArmingClause(armings) {
  const linked = armings.filter(({ today }) => today && today.outcome === "linked");
  const names = [...new Set(linked.map(({ today }) => today.pomodoro || "Unnamed Pomodoro"))];
  const ids = armings.filter(({ mints }) => mints).map(({ blockId }) => blockId);
  return [...new Set([
    linked.length ? `🍅 ${names.join(", ")} · today` : "",
    ...armings.filter((item) => !linked.includes(item)).map(({ today }) => taskCardAgentTodayPlanned(today)),
    armings.some(({ next }) => next) ? "Ready → Next" : "",
    ids.length > 1 ? `adds ${ids.length} block IDs` : ids.length ? `adds ^${ids[0]}` : "",
  ])].filter(Boolean).join(" · ");
}

// The line after an arming edit in order, word by word, because a lane, a
// freshness mark and an ID change in different places: `{ kind: same |
// removed | inserted, text }`.
function taskCardTagsWordSegments(before, after) {
  const words = (line) => line.match(/\[.\](?=\s)|\s+|\S+/g) || [];
  const [old, now] = [words(before), words(after)];
  const pairs = editorLineMyersPairs(old, now, EDITOR_LINE_DIFF_MAX_EDITS) || [];
  const segments = [];
  const push = (kind, text) => {
    const last = segments.at(-1);
    if (last && last.kind === kind) last.text += text;
    else if (text) segments.push({ kind, text });
  };
  let [oldAt, nowAt] = [0, 0];
  for (const [oldIndex, nowIndex] of [...pairs, [old.length, now.length]]) {
    push("removed", old.slice(oldAt, oldIndex).join(""));
    push("inserted", now.slice(nowAt, nowIndex).join(""));
    if (nowIndex < now.length) push("same", now[nowIndex]);
    [oldAt, nowAt] = [oldIndex + 1, nowIndex + 1];
  }
  return segments;
}

function taskCardTagsDiffRanges(before, after) {
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  return {
    inserted: afterEnd > start ? [{ start, end: afterEnd, text: after.slice(start, afterEnd) }] : [],
    removed: beforeEnd > start ? [{ start, end: beforeEnd, text: before.slice(start, beforeEnd) }] : [],
  };
}

function taskCardTagsBuildDiffChips(rows, targets, catalog, state) {
  const chips = [];
  const totals = new Map();
  for (const target of targets) {
    if (target.closed) continue;
    for (const row of rows) {
      const change = taskCardTagsChangedEntries(target, row, catalog, state);
      if (!change) continue;
      const action = change.after ? "add" : "remove";
      const key = `${action}:${taskCardTagsKey(row.name)}`;
      let item = totals.get(key);
      if (!item) {
        item = { kind: action, name: row.name, tag: row.tag, count: 0, targetCount: 0 };
        totals.set(key, item);
        chips.push(item);
      }
      item.targetCount += 1;
      if (change.after) {
        item.count += 1;
      } else {
        const tags = taskCardTagsLineTags(target, catalog);
        const physical = row.group === "clock" && taskCardTagsKey(row.name) === "off"
          ? (tags.groupMembers || []).filter((entry) => entry.group === "clock" && taskCardTagsIsOffMember(entry.name))
          : (tags.present || []).filter((entry) => taskCardTagsKey(entry.name) === taskCardTagsKey(row.name));
        item.count += Math.max(1, physical.length);
        if (physical.length && !item.removedNames) item.removedNames = [];
        for (const entry of physical) {
          if (!item.removedNames.includes(entry.name)) item.removedNames.push(entry.name);
        }
      }
    }
  }
  return chips.map((chip) => {
    const tag = chip.removedNames && chip.removedNames.length === 1
      ? `#${chip.removedNames[0]}`
      : chip.tag;
    return Object.freeze({
      ...chip,
      displayTag: tag,
      label: `${chip.kind === "add" ? "+" : "−"} ${tag}`,
    });
  });
}

function taskCardTagsRowAnnotation(row, baseCount, draftCount, total, rows, targets, catalog, state) {
  if (baseCount === draftCount) return "";
  const replacement = row.group && draftCount > 0
    ? rows.find((peer) => peer.group === row.group && taskCardTagsKey(peer.name) !== taskCardTagsKey(row.name) &&
        targets.some((target) => !target.closed && taskCardTagsTargetHasRow(target, peer, catalog) &&
          !taskCardTagsWanted(state, target, peer, catalog)))
    : null;
  if (replacement) return `↔ replaces ${replacement.tag}`;
  if (draftCount > baseCount) {
    return total > 1 ? `+ on ${draftCount} of ${total}` : "+ add";
  }
  return total > 1 ? `− on ${draftCount} of ${total}` : "− remove";
}

function taskCardTagsRowReason(row, targets, state, catalog) {
  const reasons = [];
  for (const target of targets) {
    if (target.closed) continue;
    const present = taskCardTagsWanted(state, target, row, catalog);
    const refusal = taskCardTagsChangeRefusal(target, row, !present);
    if (refusal && !reasons.includes(refusal)) reasons.push(refusal);
  }
  return reasons.join(" · ") || null;
}

function taskCardTagsGhostRows(rows, targets, input, catalog) {
  const byTarget = new Map();
  for (const target of targets) {
    const tags = taskCardTagsLineTags(target, catalog);
    const explicitClock = (tags.groupMembers || []).some((entry) => entry.group === "clock");
    const resolution = taskCardTagsClockResolution(target, input);
    byTarget.set(target.index, {
      explicitClock,
      resolution,
      ghostOff: !explicitClock && resolution.offClock === true,
    });
  }
  return rows.map((row) => {
    const clockRow = row.group === "clock";
    const ghostTargets = clockRow && taskCardTagsKey(row.name) === "off"
      ? targets.filter((target) => byTarget.get(target.index).ghostOff)
      : [];
    const source = ghostTargets.map((target) => taskCardTagsSourceLabel(byTarget.get(target.index).resolution)).find(Boolean) || null;
    return { ...row, ghost: ghostTargets.length > 0, ghostCount: ghostTargets.length, ghostSource: source };
  });
}

function taskCardTagsConsequenceClauses(rows, targets, catalog, state, resolvesWalk, input, armings = []) {
  const clauses = [];
  const push = (text) => {
    if (text && !clauses.includes(text) && clauses.length < 3) clauses.push(text);
  };
  for (const row of rows) {
    const changes = targets
      .filter((target) => !target.closed)
      .map((target) => ({ target, change: taskCardTagsChangedEntries(target, row, catalog, state) }))
      .filter((entry) => entry.change);
    if (!changes.length) continue;
    const added = changes.some((entry) => entry.change.after);
    const removed = changes.some((entry) => !entry.change.after);
    const recurring = changes.some(({ target }) => taskCardTagsIsRecurring(target));
    const name = taskCardTagsKey(row.name);
    if (name === "hide") {
      if (added) {
        let clause = "leaves walks, plan counts, and pull-in offers";
        if (resolvesWalk) clause += " · walk moves on";
        const nextOrWip = changes.some(({ target, change }) => change.after && ["next", "wip"].includes(taskCardTagsTargetStatus(target)));
        if (nextOrWip) clause += " · stays Next · skips its daily lane review";
        push(clause);
      }
      if (removed) push("back in walks and plan counts");
      if (recurring) push("carries to each next occurrence");
      if (row.origin === "config" && row.description) push(row.description);
      continue;
    }
    if (row.group === "agent") {
      if (added) {
        const blocked = changes.some(({ target, change }) => change.after && taskCardTagsTargetStatus(target) === "blocked");
        push(blocked
          ? "🤖 request waits · Blocked tasks are not dispatched"
          : "🤖 shows in bob agents requests");
        push(taskCardTagsArmingClause(armings));
      }
      if (removed) {
        const running = changes.some(({ target, change }) => !change.after && target.hasAgentLink);
        push(running ? "withdraws the agent request · 🤖 keeps running" : "withdraws the agent request");
      }
      if (recurring) push("carries to each next occurrence");
      if (row.origin === "config" && row.description) push(row.description);
      continue;
    }
    if (row.group === "clock") {
      for (const { target, change } of changes) {
        if (!change.after) continue;
        const resolution = taskCardTagsClockResolution(target, input);
        let clause;
        if (taskCardTagsIsEventTask(target)) {
          clause = "your clock tag now wins over Google's";
        } else if (taskCardTagsKey(row.name) === "off" && resolution.offClock === true && resolution.source !== "tag") {
          const source = taskCardTagsSourceLabel(resolution);
          clause = `already off via ${source || "the inherited clock"} · the tag pins it`;
        } else if (taskCardTagsKey(row.name) === "off") {
          clause = "clock on → off for future sessions · closed rows keep theirs";
        } else {
          clause = "clock off → on for future sessions · closed rows keep theirs";
        }
        if (taskCardTagsIsRecurring(target)) clause += " · carries to each next occurrence";
        push(clause);
      }
      if (removed) push("clock follows the inherited default for future sessions · closed rows keep theirs");
      if (recurring && removed) push("carries to each next occurrence");
      if (row.origin === "config" && row.description) push(row.description);
      continue;
    }
    if (row.description) push(row.description);
    if (recurring) push("carries to each next occurrence");
  }
  return clauses;
}
