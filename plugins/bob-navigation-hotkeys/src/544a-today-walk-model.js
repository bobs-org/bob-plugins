// Today-walk pure model: 5-tier origin resolution, anchor-gap recovery,
// and `]t` / `[t` + `]T` / `[T` jump planners with notice models.
// Navigation-only: reads the `api.todayWalk` queue snapshot, never writes.
// `running_behavior = running_entry` keeps pure ledger order and cold-starts
// into the running Pomodoro's first task; `daily_pomodoro_origin = dive`
// lands on the linked task (or Pomodoro edge) from `## Pomodoros` lines.
const TODAY_WALK_REQUIRED_API_VERSION = 1;
const TODAY_WALK_API_REQUIRED_NOTICE = "Bob Ledger Tools today walk api required";
const TODAY_WALK_TASKS_NOTICE = "Today walk unavailable — Tasks is still indexing";
const TODAY_WALK_TODAY_NOTICE = "Today walk unavailable — today's plan is still loading";
const TODAY_WALK_STALE_NOTICE = "Today changed — try again";
const TODAY_WALK_JUMP_FAILURE_NOTICE = "Could not jump to task";

function getTodayWalkApi(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const api =
      plugins &&
      plugins["bob-ledger-tools"] &&
      plugins["bob-ledger-tools"].api;
    const todayWalk = api && api.todayWalk;
    if (!todayWalk || typeof todayWalk !== "object") {
      return null;
    }
    if (
      !Number.isInteger(todayWalk.version) ||
      todayWalk.version < TODAY_WALK_REQUIRED_API_VERSION
    ) {
      return null;
    }
    if (typeof todayWalk.queue !== "function") {
      return null;
    }
    return todayWalk;
  } catch (error) {
    return null;
  }
}

function todayWalkEntryKey(entry) {
  try {
    return reviewQueueEntryKey(entry);
  } catch (error) {
    return entry && typeof entry.key === "string" ? entry.key : "";
  }
}

// Anchor: `{ day, key, groupId, afterKeys, beforeKeys, afterGroupIds,
// beforeGroupIds }`, recorded after every successful landing so a later
// close, unlink, snooze, or Pomodoro reorder resumes at the first surviving
// ledger neighbor instead of cold-starting.
function buildTodayWalkAnchor(entries, groups, landedIndex, todayText) {
  try {
    const list = Array.isArray(entries) ? entries : [];
    const rings = Array.isArray(groups) ? groups : [];
    const day = typeof todayText === "string" ? todayText : "";
    const at = Number.isInteger(landedIndex) ? landedIndex : -1;
    const landed = at >= 0 && at < list.length ? list[at] : null;
    const key = landed ? todayWalkEntryKey(landed) : "";
    const groupId =
      landed && typeof landed.groupId === "string" ? landed.groupId : "";
    const afterKeys = [];
    const beforeKeys = [];
    for (let index = 0; index < list.length; index += 1) {
      if (index === at) {
        continue;
      }
      const itemKey = todayWalkEntryKey(list[index]);
      if (!itemKey) {
        continue;
      }
      if (index > at) {
        afterKeys.push(itemKey);
      } else {
        beforeKeys.push(itemKey);
      }
    }
    const landedGroupIndex = landed
      ? rings.findIndex((group) => group && group.id === groupId)
      : -1;
    const afterGroupIds = [];
    const beforeGroupIds = [];
    for (let index = 0; index < rings.length; index += 1) {
      const id = rings[index] && rings[index].id;
      if (typeof id !== "string" || !id || index === landedGroupIndex) {
        continue;
      }
      if (index > landedGroupIndex) {
        afterGroupIds.push(id);
      } else {
        beforeGroupIds.push(id);
      }
    }
    return Object.freeze({
      day,
      key,
      groupId,
      afterKeys: Object.freeze(afterKeys),
      beforeKeys: Object.freeze(beforeKeys),
      afterGroupIds: Object.freeze(afterGroupIds),
      beforeGroupIds: Object.freeze(beforeGroupIds),
    });
  } catch (error) {
    return null;
  }
}

function todayWalkGroupIndexOfEntry(queue, entryIndex) {
  try {
    const entries = queue && Array.isArray(queue.entries) ? queue.entries : [];
    const entry = entries[entryIndex];
    if (!entry) {
      return -1;
    }
    const groups = queue && Array.isArray(queue.groups) ? queue.groups : [];
    const found = groups.findIndex(
      (group) => group && group.id === entry.groupId,
    );
    if (found >= 0) {
      return found;
    }
    return Number.isInteger(entry.groupIndex) ? entry.groupIndex : -1;
  } catch (error) {
    return -1;
  }
}

function todayWalkAnchorIsCurrentDay(anchor, todayText) {
  try {
    return reviewAnchorIsCurrentDay(anchor, todayText);
  } catch (error) {
    if (!anchor || typeof anchor !== "object") {
      return false;
    }
    const day = typeof anchor.day === "string" ? anchor.day.trim() : "";
    if (!day) {
      return true;
    }
    const today = typeof todayText === "string" ? todayText.trim() : "";
    if (!today) {
      return true;
    }
    return day === today;
  }
}

// 5-tier origin pipeline. Options: `{ cursor, anchor, todayText,
// direction (+1/-1), groupJump }`. Returns a frozen
// `{ kind, entryIndex, groupIndex, wrapped }` where indexes are -1 when the
// tier does not resolve one. Tiers:
// 1. task definition under the cursor (`findReviewCursorIndex`);
// 2. daily-note `## Pomodoros` link line (dive onto the linked task) or
//    Pomodoro header/child (enter its edge);
// 3. live same-day anchor; 4. anchor-gap neighbor; 5. cold start.
function resolveTodayWalkOrigin(queue, options = {}) {
  const entries = queue && Array.isArray(queue.entries) ? queue.entries : [];
  const groups = queue && Array.isArray(queue.groups) ? queue.groups : [];
  const ledgerMap = queue && queue.ledgerMap ? queue.ledgerMap : null;
  const todayText =
    options && typeof options.todayText === "string" ? options.todayText : "";
  const cursor =
    options && options.cursor && typeof options.cursor === "object"
      ? options.cursor
      : null;
  const direction = options && options.direction < 0 ? -1 : 1;
  const groupJump = Boolean(options && options.groupJump === true);
  const freeze = (kind, entryIndex, groupIndex, wrapped) =>
    Object.freeze({
      kind,
      entryIndex: Number.isInteger(entryIndex) ? entryIndex : -1,
      groupIndex: Number.isInteger(groupIndex) ? groupIndex : -1,
      wrapped: wrapped === true,
    });
  let anchor =
    options && options.anchor && typeof options.anchor === "object"
      ? options.anchor
      : null;
  if (anchor && !todayWalkAnchorIsCurrentDay(anchor, todayText)) {
    anchor = null;
  }
  const keyIndex = new Map();
  for (let index = 0; index < entries.length; index += 1) {
    const key = todayWalkEntryKey(entries[index]);
    if (key && !keyIndex.has(key)) {
      keyIndex.set(key, index);
    }
  }
  const groupIdIndex = new Map();
  for (let index = 0; index < groups.length; index += 1) {
    const id = groups[index] && groups[index].id;
    if (typeof id === "string" && id && !groupIdIndex.has(id)) {
      groupIdIndex.set(id, index);
    }
  }
  // Tier 1: cursor sits on a walked task definition.
  if (cursor) {
    let cursorIndex = -1;
    try {
      cursorIndex = findReviewCursorIndex(entries, cursor, new Set());
    } catch (error) {
      cursorIndex = -1;
    }
    if (cursorIndex >= 0) {
      return freeze(
        "task-cursor",
        cursorIndex,
        todayWalkGroupIndexOfEntry(queue, cursorIndex),
        false,
      );
    }
  }
  // Tier 2: daily-note `## Pomodoros` (dive). Link lines land on the linked
  // task even for duplicate links; headers/children enter the Pomodoro edge.
  if (
    cursor &&
    ledgerMap &&
    typeof cursor.path === "string" &&
    cursor.path &&
    cursor.path === queue.dailyPath &&
    Number.isInteger(cursor.line)
  ) {
    const linksByLine = ledgerMap.linksByLine || {};
    const hit = Object.hasOwn(linksByLine, cursor.line)
      ? linksByLine[cursor.line]
      : null;
    if (hit && typeof hit === "object") {
      let entryIndex = -1;
      if (Number.isInteger(hit.entryIndex) && hit.entryIndex >= 0) {
        entryIndex = hit.entryIndex;
      }
      let groupIndex = -1;
      if (Number.isInteger(hit.groupIndex) && hit.groupIndex >= 0) {
        groupIndex = hit.groupIndex;
      } else if (!groupJump && entryIndex >= 0) {
        groupIndex = todayWalkGroupIndexOfEntry(queue, entryIndex);
      }
      if (entryIndex >= 0 || groupIndex >= 0) {
        return freeze("daily-link", entryIndex, groupIndex, false);
      }
    }
    const spans = ledgerMap.entrySpanByLine || {};
    const span = Object.hasOwn(spans, cursor.line) ? spans[cursor.line] : null;
    if (span && typeof span === "object") {
      let groupIndex = -1;
      if (Number.isInteger(span.groupIndex) && span.groupIndex >= 0) {
        groupIndex = span.groupIndex;
      }
      return freeze("daily-header", -1, groupIndex, false);
    }
  }
  // Tier 3: live same-day anchor.
  if (anchor && typeof anchor.key === "string" && anchor.key) {
    const anchorIndex = keyIndex.has(anchor.key)
      ? keyIndex.get(anchor.key)
      : -1;
    if (anchorIndex >= 0) {
      return freeze(
        "anchor",
        anchorIndex,
        todayWalkGroupIndexOfEntry(queue, anchorIndex),
        false,
      );
    }
    // Tier 4: anchor-gap — first surviving ledger neighbor. Step jumps
    // resume at the surviving task; group jumps at the surviving group.
    const afterKeys = Array.isArray(anchor.afterKeys) ? anchor.afterKeys : [];
    const beforeKeys = Array.isArray(anchor.beforeKeys) ? anchor.beforeKeys : [];
    const afterGroupIds = Array.isArray(anchor.afterGroupIds)
      ? anchor.afterGroupIds
      : [];
    const beforeGroupIds = Array.isArray(anchor.beforeGroupIds)
      ? anchor.beforeGroupIds
      : [];
    if (groupJump) {
      const survivingAfter = afterGroupIds.filter((id) => groupIdIndex.has(id));
      const survivingBefore = beforeGroupIds.filter((id) =>
        groupIdIndex.has(id),
      );
      if (direction > 0 && survivingAfter.length > 0) {
        const groupIndex = groupIdIndex.get(survivingAfter[0]);
        const first = groups[groupIndex] && groups[groupIndex].first;
        return freeze(
          "anchor-gap",
          first ? entries.findIndex((entry) => entry === first) : -1,
          groupIndex,
          false,
        );
      }
      if (direction < 0 && survivingBefore.length > 0) {
        const groupIndex = groupIdIndex.get(
          survivingBefore[survivingBefore.length - 1],
        );
        const first = groups[groupIndex] && groups[groupIndex].first;
        return freeze(
          "anchor-gap",
          first ? entries.findIndex((entry) => entry === first) : -1,
          groupIndex,
          false,
        );
      }
      if (survivingAfter.length > 0) {
        const groupIndex = groupIdIndex.get(survivingAfter[0]);
        const first = groups[groupIndex] && groups[groupIndex].first;
        return freeze(
          "anchor-gap",
          first ? entries.findIndex((entry) => entry === first) : -1,
          groupIndex,
          true,
        );
      }
      if (survivingBefore.length > 0) {
        const groupIndex = groupIdIndex.get(
          survivingBefore[survivingBefore.length - 1],
        );
        const first = groups[groupIndex] && groups[groupIndex].first;
        return freeze(
          "anchor-gap",
          first ? entries.findIndex((entry) => entry === first) : -1,
          groupIndex,
          true,
        );
      }
    } else {
      const survivingAfter = afterKeys.filter((key) => keyIndex.has(key));
      const survivingBefore = beforeKeys.filter((key) => keyIndex.has(key));
      if (direction > 0 && survivingAfter.length > 0) {
        const entryIndex = keyIndex.get(survivingAfter[0]);
        return freeze(
          "anchor-gap",
          entryIndex,
          todayWalkGroupIndexOfEntry(queue, entryIndex),
          false,
        );
      }
      if (direction < 0 && survivingBefore.length > 0) {
        const entryIndex = keyIndex.get(
          survivingBefore[survivingBefore.length - 1],
        );
        return freeze(
          "anchor-gap",
          entryIndex,
          todayWalkGroupIndexOfEntry(queue, entryIndex),
          false,
        );
      }
      if (survivingAfter.length > 0) {
        const entryIndex = keyIndex.get(survivingAfter[0]);
        return freeze(
          "anchor-gap",
          entryIndex,
          todayWalkGroupIndexOfEntry(queue, entryIndex),
          true,
        );
      }
      if (survivingBefore.length > 0) {
        const entryIndex = keyIndex.get(
          survivingBefore[survivingBefore.length - 1],
        );
        return freeze(
          "anchor-gap",
          entryIndex,
          todayWalkGroupIndexOfEntry(queue, entryIndex),
          true,
        );
      }
    }
  }
  // Tier 5: cold start resolves in the planners (running-first forward).
  return freeze("cold", -1, -1, false);
}

// Resolve one walked entry to a 0-based line without writing. Requires
// both the queue line check (`resolveReviewQueueLine`) and the unique open
// `#task` block-ID check (`findUniqueLinkPickerTargetLine`): closed,
// non-task, duplicated, or moved lines are stale.
function todayWalkResolveEntryLine(content, entry) {
  try {
    const base = resolveReviewQueueLine(content, entry);
    if (!base || base.ok !== true || !Number.isInteger(base.line)) {
      return Object.freeze({ ok: false, reason: "stale" });
    }
    const blockId =
      entry && typeof entry.blockId === "string" ? entry.blockId : "";
    if (!blockId) {
      return Object.freeze({ ok: false, reason: "stale" });
    }
    const unique = findUniqueLinkPickerTargetLine(content, blockId);
    if (!unique || unique.valid !== true || !Number.isInteger(unique.line)) {
      return Object.freeze({ ok: false, reason: "stale" });
    }
    if (unique.line !== base.line) {
      return Object.freeze({ ok: false, reason: "stale" });
    }
    return Object.freeze({ ok: true, line: base.line, ch: 0 });
  } catch (error) {
    return Object.freeze({ ok: false, reason: "stale" });
  }
}

function todayWalkModulo(index, total) {
  const rem = index % total;
  return rem < 0 ? rem + total : rem;
}

function finishTodayWalkJump(queue, at, wrapped, origin, extra = {}) {
  const entries = queue.entries;
  const entry = entries[at];
  const groups = Array.isArray(queue.groups) ? queue.groups : [];
  const groupIndex = todayWalkGroupIndexOfEntry(queue, at);
  const group = groupIndex >= 0 ? groups[groupIndex] : null;
  return Object.freeze({
    kind: "jump",
    entry,
    index: at,
    rank: at + 1,
    total: entries.length,
    group,
    groupIndex,
    groupRank: Number.isInteger(entry && entry.groupRank)
      ? entry.groupRank
      : 1,
    groupTotal: Number.isInteger(entry && entry.groupTotal)
      ? entry.groupTotal
      : 1,
    wrapped: wrapped === true,
    origin: origin || null,
    ...extra,
  });
}

// Pure step planner for `]t` / `[t`. `direction` is +1 / -1 and `repeat`
// counts Vim-style steps with wrap. Origins that already sit on the landing
// (daily link/edge, anchor-gap neighbor, cold start) count as step 1, so
// only `(repeat - 1)` further steps apply; task-cursor and live-anchor
// origins step `repeat` past the origin.
function planTodayWalkJump(queue, options = {}) {
  const entries = queue && Array.isArray(queue.entries) ? queue.entries : [];
  if (entries.length === 0) {
    return Object.freeze({ kind: "empty" });
  }
  const direction = options.direction < 0 ? -1 : 1;
  const repeat = normalizeVimRepeat(options.repeat);
  const origin = resolveTodayWalkOrigin(queue, {
    cursor: options.cursor || null,
    anchor: options.anchor || null,
    todayText: options.todayText || "",
    direction,
    groupJump: false,
  });
  const stepFrom = (at, wrapped, originKind, extraSteps) => {
    if (entries.length <= 1) {
      return finishTodayWalkJump(queue, 0, true, originKind, {
        alreadyThere: true,
      });
    }
    const raw = at + direction * extraSteps;
    const finalIndex = todayWalkModulo(raw, entries.length);
    return finishTodayWalkJump(
      queue,
      finalIndex,
      Boolean(wrapped) || raw < 0 || raw >= entries.length,
      originKind,
    );
  };
  if (origin.kind === "task-cursor" || origin.kind === "anchor") {
    return stepFrom(
      origin.entryIndex + direction,
      origin.entryIndex + direction < 0 ||
        origin.entryIndex + direction >= entries.length,
      origin.kind,
      repeat - 1,
    );
  }
  if (origin.kind === "daily-link" && origin.entryIndex >= 0) {
    return stepFrom(origin.entryIndex, origin.wrapped, origin.kind, repeat - 1);
  }
  if (origin.kind === "anchor-gap" && origin.entryIndex >= 0) {
    return stepFrom(origin.entryIndex, origin.wrapped, origin.kind, repeat - 1);
  }
  if (origin.kind === "daily-header" || origin.kind === "daily-link") {
    const groups = Array.isArray(queue.groups) ? queue.groups : [];
    let groupIndex = origin.groupIndex;
    let group =
      groupIndex >= 0 && groupIndex < groups.length
        ? groups[groupIndex]
        : null;
    let wrapped = origin.wrapped;
    if (!group || group.count <= 0) {
      const spans =
        queue.ledgerMap && queue.ledgerMap.entrySpanByLine
          ? queue.ledgerMap.entrySpanByLine
          : {};
      const spanCursor = options.cursor || null;
      const spanHint =
        spanCursor &&
        Number.isInteger(spanCursor.line) &&
        Object.hasOwn(spans, spanCursor.line)
          ? spans[spanCursor.line]
          : null;
      const stepped = stepTodayWalkOccupiedGroup(
        groups,
        -1,
        direction,
        spanHint,
      );
      if (!stepped.group) {
        return planTodayWalkCold(queue, direction, repeat, origin.kind);
      }
      group = stepped.group;
      groupIndex = stepped.groupIndex;
      wrapped = wrapped || stepped.wrapped;
    }
    const edge = groupEdgeEntry(entries, group, direction);
    if (edge < 0) {
      return planTodayWalkCold(queue, direction, repeat, origin.kind);
    }
    return stepFrom(edge, wrapped, origin.kind, repeat - 1);
  }
  return planTodayWalkCold(queue, direction, repeat, origin.kind);
}

// Tier-5 cold start (`running_behavior = running_entry`): forward `]t` /
// `]T` enter the running Pomodoro's first task when one is occupied, else
// `entries[0]`; backward `[t` / `[T` enter the last entry / group.
function planTodayWalkCold(queue, direction, repeat, originKind) {
  const entries = queue.entries;
  const counts = queue.counts || {};
  const runningGroupIndex = Number.isInteger(counts.runningGroupIndex)
    ? counts.runningGroupIndex
    : -1;
  if (entries.length <= 1) {
    return finishTodayWalkJump(queue, 0, true, originKind || "cold", {
      alreadyThere: true,
    });
  }
  if (direction > 0) {
    let at = 0;
    if (
      runningGroupIndex >= 0 &&
      queue.groups &&
      queue.groups[runningGroupIndex] &&
      queue.groups[runningGroupIndex].first
    ) {
      const first = queue.groups[runningGroupIndex].first;
      const found = entries.findIndex((entry) => entry === first);
      if (found >= 0) {
        at = found;
      }
    }
    const raw = at + (normalizeVimRepeat(repeat) - 1);
    const finalIndex = todayWalkModulo(raw, entries.length);
    return finishTodayWalkJump(
      queue,
      finalIndex,
      raw < 0 || raw >= entries.length,
      originKind || "cold",
    );
  }
  const raw = entries.length - 1 - (normalizeVimRepeat(repeat) - 1);
  const finalIndex = todayWalkModulo(raw, entries.length);
  return finishTodayWalkJump(
    queue,
    finalIndex,
    raw < 0 || raw >= entries.length,
    originKind || "cold",
  );
}

function groupEdgeEntry(entries, group, direction) {
  try {
    if (!group) {
      return -1;
    }
    const target = direction > 0 ? group.first : group.last;
    if (!target) {
      return -1;
    }
    const found = entries.findIndex((entry) => entry === target);
    if (found >= 0) {
      return found;
    }
    if (typeof target.key === "string" && target.key) {
      return entries.findIndex((entry) => entry && entry.key === target.key);
    }
    return -1;
  } catch (error) {
    return -1;
  }
}

// Step one occupied group from `fromGroupIndex` (-1 when the header names
// an empty Pomodoro: callers pass the header's ring position via
// `ringHint`). Returns `{ group, groupIndex, wrapped }`.
function stepTodayWalkOccupiedGroup(groups, fromGroupIndex, direction, ringHint) {
  const rings = Array.isArray(groups) ? groups : [];
  const occupied = [];
  for (let index = 0; index < rings.length; index += 1) {
    if (rings[index] && rings[index].count > 0) {
      occupied.push(index);
    }
  }
  if (occupied.length === 0) {
    return { group: null, groupIndex: -1, wrapped: false };
  }
  if (occupied.length === 1) {
    return {
      group: rings[occupied[0]],
      groupIndex: occupied[0],
      wrapped: true,
    };
  }
  let pos = -1;
  if (Number.isInteger(fromGroupIndex) && fromGroupIndex >= 0) {
    pos = occupied.indexOf(fromGroupIndex);
  }
  if (pos < 0 && ringHint && typeof ringHint === "object") {
    const hintLine = Number.isInteger(ringHint.entryLine)
      ? ringHint.entryLine
      : null;
    if (hintLine !== null) {
      if (direction > 0) {
        for (let index = 0; index < occupied.length; index += 1) {
          if (rings[occupied[index]].entryLine > hintLine) {
            return {
              group: rings[occupied[index]],
              groupIndex: occupied[index],
              wrapped: false,
            };
          }
        }
        return {
          group: rings[occupied[0]],
          groupIndex: occupied[0],
          wrapped: true,
        };
      }
      for (let index = occupied.length - 1; index >= 0; index -= 1) {
        if (rings[occupied[index]].entryLine < hintLine) {
          return {
            group: rings[occupied[index]],
            groupIndex: occupied[index],
            wrapped: false,
          };
        }
      }
      return {
        group: rings[occupied[occupied.length - 1]],
        groupIndex: occupied[occupied.length - 1],
        wrapped: true,
      };
    }
  }
  if (pos < 0) {
    return {
      group: rings[direction > 0 ? occupied[0] : occupied[occupied.length - 1]],
      groupIndex: direction > 0 ? occupied[0] : occupied[occupied.length - 1],
      wrapped: false,
    };
  }
  const raw = pos + direction;
  const wrapped = raw < 0 || raw >= occupied.length;
  const finalPos = todayWalkModulo(raw, occupied.length);
  return {
    group: rings[occupied[finalPos]],
    groupIndex: occupied[finalPos],
    wrapped,
  };
}

// Pure group planner for `]T` / `[T`: jumps to the first walked task of the
// next / previous occupied open Pomodoro, cycling. From mid-group, `[T`
// lands on the previous occupied Pomodoro's first task. Counts cycle along
// occupied groups; a single occupied group self-wraps with `alreadyThere`.
function planTodayWalkGroupJump(queue, options = {}) {
  const entries = queue && Array.isArray(queue.entries) ? queue.entries : [];
  const groups = queue && Array.isArray(queue.groups) ? queue.groups : [];
  if (entries.length === 0 || groups.length === 0) {
    return Object.freeze({ kind: "empty" });
  }
  const direction = options.direction < 0 ? -1 : 1;
  const steps = Math.max(1, normalizeVimRepeat(options.repeat));
  const origin = resolveTodayWalkOrigin(queue, {
    cursor: options.cursor || null,
    anchor: options.anchor || null,
    todayText: options.todayText || "",
    direction,
    groupJump: true,
  });
  const occupied = [];
  for (let index = 0; index < groups.length; index += 1) {
    if (groups[index] && groups[index].count > 0) {
      occupied.push(index);
    }
  }
  if (occupied.length === 0) {
    return Object.freeze({ kind: "empty" });
  }
  const landFirst = (groupIndex, wrapped, originKind) => {
    const group = groups[groupIndex];
    const edge = groupEdgeEntry(entries, group, 1);
    if (edge < 0) {
      return Object.freeze({ kind: "empty" });
    }
    if (occupied.length === 1) {
      return finishTodayWalkJump(queue, edge, true, originKind, {
        alreadyThere: true,
        groupJump: true,
      });
    }
    return finishTodayWalkJump(queue, edge, wrapped, originKind, {
      groupJump: true,
    });
  };
  // No origin (cold): forward enters the running group or the first group,
  // backward the last group, then `(steps - 1)` further group steps.
  const dailyHeaderOrigin = origin.kind === "daily-header" ||
    (origin.kind === "daily-link" && origin.groupIndex < 0);
  if (
    origin.kind === "cold" ||
    (origin.groupIndex < 0 && !dailyHeaderOrigin)
  ) {
    const counts = queue.counts || {};
    const runningGroupIndex = Number.isInteger(counts.runningGroupIndex)
      ? counts.runningGroupIndex
      : -1;
    let startPos;
    if (direction > 0) {
      const runningPos = occupied.indexOf(runningGroupIndex);
      startPos = runningPos >= 0 ? runningPos : 0;
    } else {
      startPos = occupied.length - 1;
    }
    const raw = startPos + direction * (steps - 1);
    const finalPos = todayWalkModulo(raw, occupied.length);
    return landFirst(
      occupied[finalPos],
      raw < 0 || raw >= occupied.length,
      origin.kind,
    );
  }
  if (origin.kind === "anchor-gap" && origin.groupIndex >= 0) {
    const gapPos = occupied.indexOf(origin.groupIndex);
    if (gapPos >= 0) {
      const raw = gapPos + direction * (steps - 1);
      const finalPos = todayWalkModulo(raw, occupied.length);
      return landFirst(
        occupied[finalPos],
        Boolean(origin.wrapped) || raw < 0 || raw >= occupied.length,
        origin.kind,
      );
    }
  }
  let fromRingIndex = origin.groupIndex;
  let ringHint = null;
  if (dailyHeaderOrigin) {
    const spans =
      queue.ledgerMap && queue.ledgerMap.entrySpanByLine
        ? queue.ledgerMap.entrySpanByLine
        : {};
    const cursor = options.cursor || null;
    if (
      cursor &&
      Number.isInteger(cursor.line) &&
      Object.hasOwn(spans, cursor.line)
    ) {
      ringHint = spans[cursor.line];
    }
    if (
      !Number.isInteger(fromRingIndex) ||
      fromRingIndex < 0 ||
      !groups[fromRingIndex] ||
      groups[fromRingIndex].count <= 0
    ) {
      // Empty header: the header's ledger position is the origin. The
      // first group step already moves off it, so only `(steps - 1)`
      // further steps apply below.
      const first = stepTodayWalkOccupiedGroup(
        groups,
        -1,
        direction,
        ringHint,
      );
      if (!first.group) {
        return Object.freeze({ kind: "empty" });
      }
      if (steps <= 1) {
        return landFirst(first.groupIndex, first.wrapped, origin.kind);
      }
      const startPos = occupied.indexOf(first.groupIndex);
      const raw = startPos + direction * (steps - 1);
      const finalPos = todayWalkModulo(raw, occupied.length);
      return landFirst(
        occupied[finalPos],
        Boolean(first.wrapped) || raw < 0 || raw >= occupied.length,
        origin.kind,
      );
    }
  }
  let currentPos = occupied.indexOf(fromRingIndex);
  if (currentPos < 0) {
    currentPos = direction > 0 ? -1 : occupied.length;
  }
  let wrapped = false;
  let pos = currentPos;
  for (let step = 0; step < steps; step += 1) {
    const raw = pos + direction;
    wrapped = wrapped || raw < 0 || raw >= occupied.length;
    pos = todayWalkModulo(raw, occupied.length);
  }
  return landFirst(occupied[pos], wrapped, origin.kind);
}
