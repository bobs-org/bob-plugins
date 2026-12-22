// Per-note freshness input snapshots and cache keys. A cheap O(task-count)
// signature pass identifies which notes still match their last adapted
// rows and full evaluations. Validity is never the Tasks array identity,
// a task object identity, or a block id alone.

function freshnessSnapshotUnrepresentable() {
  return { unrepresentable: true };
}

function freshnessSnapshotAtom(value) {
  if (value === undefined) {
    return ["u"];
  }
  if (value === null) {
    return ["n"];
  }
  const kind = typeof value;
  if (kind === "string") {
    return ["s", value];
  }
  if (kind === "boolean") {
    return ["b", value];
  }
  if (kind === "number") {
    return Number.isFinite(value) ? ["num", value] : ["num", String(value)];
  }
  if (kind === "bigint") {
    return freshnessSnapshotUnrepresentable();
  }
  if (kind === "function" || kind === "symbol") {
    return freshnessSnapshotUnrepresentable();
  }
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isNaN(time)) {
      return ["date", "invalid"];
    }
    try {
      return ["date", formatLocalDate(value)];
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
  }
  if (Array.isArray(value)) {
    const items = [];
    for (const entry of value) {
      const atom = freshnessSnapshotAtom(entry);
      if (atom && atom.unrepresentable) {
        return atom;
      }
      items.push(atom);
    }
    return ["a", items];
  }
  return freshnessSnapshotUnrepresentable();
}

// A Tasks `TasksDate` wrapper: what Tasks 8.x returns from `task.due`,
// `task.start`, `task.scheduled`, and `task.created`. It exposes only a
// `moment` getter, which is `null` when the task has no such date.
function freshnessSnapshotIsTasksDate(value) {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    !(value instanceof Date) &&
    !Array.isArray(value) &&
    typeof value.isSameOrBefore !== "function" &&
    "moment" in value
  );
}

// An invalid moment, which Tasks keeps for a malformed date such as
// `📅 2026-02-30`. The row adapter reads it as no date at all.
function freshnessSnapshotIsInvalidMoment(value) {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (
    typeof value.isSameOrBefore !== "function" ||
    typeof value.isValid !== "function"
  ) {
    return false;
  }
  try {
    return value.isValid() === false;
  } catch (error) {
    return false;
  }
}

function freshnessSnapshotDateField(value, depth = 0) {
  if (value === undefined) {
    return ["u"];
  }
  if (value === null) {
    return ["n"];
  }
  if (typeof value === "string" || typeof value === "number") {
    return freshnessSnapshotAtom(value);
  }
  if (freshnessSnapshotIsTasksDate(value)) {
    // `planCoerceDate` reads a wrapper as its moment, so the wrapper's
    // snapshot is its moment's snapshot. An undated wrapper is a null
    // field: the row adapter skips both alike.
    if (depth > 2) {
      return freshnessSnapshotUnrepresentable();
    }
    let moment = null;
    try {
      moment = value.moment;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    if (moment === undefined || moment === null) {
      return ["n"];
    }
    return freshnessSnapshotDateField(moment, depth + 1);
  }
  try {
    const coerced = planCoerceDate(value);
    if (coerced) {
      return ["date", formatLocalDate(coerced)];
    }
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
  if (freshnessSnapshotIsInvalidMoment(value)) {
    return ["date", "invalid"];
  }
  return freshnessSnapshotUnrepresentable();
}

// Tasks keeps `task.recurrence` as a `Recurrence` object. The row adapter
// reads only its truthiness; the rule text keeps the signature exact.
function freshnessSnapshotRecurrence(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value instanceof Date
  ) {
    return freshnessSnapshotAtom(value);
  }
  let text = null;
  try {
    text = typeof value.toText === "function" ? value.toText() : null;
  } catch (error) {
    text = null;
  }
  return ["recurrence", typeof text === "string" ? text : null];
}

// Compact collision-safe encoding for the input signature. Variable-length
// strings are length-prefixed (`len:text;`), so concatenation stays injective
// without JSON quoting. Returns true when representable, false when the caller
// must fall back to a full re-evaluation.
function freshnessCompactAppend(out, value) {
  if (value === undefined) {
    out.push("u;");
    return true;
  }
  if (value === null) {
    out.push("n;");
    return true;
  }
  const kind = typeof value;
  if (kind === "string") {
    out.push("s" + value.length + ":" + value + ";");
    return true;
  }
  if (kind === "boolean") {
    out.push(value ? "b1;" : "b0;");
    return true;
  }
  if (kind === "number") {
    out.push("d" + String(value) + ";");
    return true;
  }
  if (kind === "bigint" || kind === "function" || kind === "symbol") {
    return false;
  }
  if (value instanceof Date) {
    const time = value.getTime();
    if (Number.isNaN(time)) {
      out.push("X;");
      return true;
    }
    try {
      out.push("D" + formatLocalDate(value) + ";");
      return true;
    } catch (error) {
      return false;
    }
  }
  if (Array.isArray(value)) {
    out.push("a" + value.length + ";");
    for (const entry of value) {
      if (!freshnessCompactAppend(out, entry)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

const freshnessDateTokenCache = new Map();
const freshnessStatusTokenCache = new Map();

function freshnessCompactAppendStatus(out, task) {
  let status = null;
  try {
    status =
      task && task.status && typeof task.status === "object"
        ? task.status
        : null;
  } catch (error) {
    return false;
  }
  if (!status) {
    out.push("Snnn;");
    return true;
  }
  let type = null;
  let name = null;
  let symbol = null;
  try {
    type = status.type;
  } catch (error) {
    return false;
  }
  try {
    name = status.name;
  } catch (error) {
    return false;
  }
  try {
    symbol = status.symbol;
  } catch (error) {
    return false;
  }
  if (
    (typeof type === "string" || type === null || type === undefined) &&
    (typeof name === "string" || name === null || name === undefined) &&
    (typeof symbol === "string" || symbol === null || symbol === undefined)
  ) {
    const cacheKey =
      String(type) + "\0" + String(name) + "\0" + String(symbol);
    const cached = freshnessStatusTokenCache.get(cacheKey);
    if (cached !== undefined) {
      out.push(cached);
      return true;
    }
    const scratch = ["S"];
    if (
      !freshnessCompactAppend(scratch, type) ||
      !freshnessCompactAppend(scratch, name) ||
      !freshnessCompactAppend(scratch, symbol)
    ) {
      return false;
    }
    const token = scratch.join("");
    if (freshnessStatusTokenCache.size < 500) {
      freshnessStatusTokenCache.set(cacheKey, token);
    }
    out.push(token);
    return true;
  }
  out.push("S");
  if (!freshnessCompactAppend(out, type)) {
    return false;
  }
  if (!freshnessCompactAppend(out, name)) {
    return false;
  }
  if (!freshnessCompactAppend(out, symbol)) {
    return false;
  }
  return true;
}

function freshnessCompactAppendRecurrence(out, value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value instanceof Date
  ) {
    return freshnessCompactAppend(out, value);
  }
  let text = null;
  try {
    text = typeof value.toText === "function" ? value.toText() : null;
  } catch (error) {
    text = null;
  }
  out.push("R");
  if (typeof text === "string") {
    out.push(text.length + ":" + text + ";");
    return true;
  }
  out.push("n;");
  return true;
}

// Effective date for one row-adapter group (for example
// `["scheduledDate", "scheduled", "scheduledDay"]`). Mirrors the row adapter:
// the first alias that coerces to a real date wins, throwing getters force a
// full rebuild, and an invalid moment without a valid alias records `X;`
// (representable, row reads it as no date). Returns the token string, or null
// when unrepresentable.
function freshnessEffectiveDateToken(task, keys) {
  let sawInvalid = false;
  for (const key of keys) {
    let value;
    try {
      value = task[key];
    } catch (error) {
      return null;
    }
    if (value === undefined || value === null) {
      continue;
    }
    if (freshnessSnapshotIsTasksDate(value)) {
      try {
        const moment = value.moment;
        if (moment === undefined || moment === null) {
          continue;
        }
        value = moment;
      } catch (error) {
        return null;
      }
    }
    let coerced = null;
    try {
      coerced = planCoerceDate(value);
    } catch (error) {
      return null;
    }
    if (coerced) {
      try {
        const time = coerced.getTime();
        const cached = freshnessDateTokenCache.get(time);
        if (cached !== undefined) {
          return cached;
        }
        const token = "D" + formatLocalDate(coerced) + ";";
        if (freshnessDateTokenCache.size < 2000) {
          freshnessDateTokenCache.set(time, token);
        }
        return token;
      } catch (error) {
        return null;
      }
    }
    try {
      if (freshnessSnapshotIsInvalidMoment(value)) {
        sawInvalid = true;
      }
    } catch (error) {
      return null;
    }
  }
  return sawInvalid ? "X;" : "N;";
}

function freshnessSnapshotStatus(task) {
  const status =
    task && task.status && typeof task.status === "object" ? task.status : null;
  if (!status) {
    return ["status", null, null, null];
  }
  const typeAtom = freshnessSnapshotAtom(status.type);
  const nameAtom = freshnessSnapshotAtom(status.name);
  const symbolAtom = freshnessSnapshotAtom(status.symbol);
  if (
    (typeAtom && typeAtom.unrepresentable) ||
    (nameAtom && nameAtom.unrepresentable) ||
    (symbolAtom && symbolAtom.unrepresentable)
  ) {
    return freshnessSnapshotUnrepresentable();
  }
  return ["status", typeAtom, nameAtom, symbolAtom];
}

function freshnessTaskIdentityKey(task) {
  try {
    const path = planTaskPath(task) || "";
    const blockId = planTaskBlockId(task);
    if (blockId) {
      return path + "#" + blockId;
    }
    if (Number.isInteger(task && task.lineNumber)) {
      return path + ":" + (task.lineNumber + 1);
    }
    return path ? path + ":?" : null;
  } catch (error) {
    return null;
  }
}

function freshnessTaskIdentityFact(task, list) {
  let blocked = false;
  try {
    blocked = planTaskIsBlocked(task, list);
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
  let done = false;
  try {
    done = planTaskIsDone(task);
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
  const status =
    task && task.status && typeof task.status === "object" ? task.status : null;
  return {
    key: freshnessTaskIdentityKey(task),
    path: planTaskPath(task) || "",
    blockId: planTaskBlockId(task),
    done,
    statusType: status && typeof status.type === "string" ? status.type : null,
    blocked: Boolean(blocked),
  };
}

function freshnessDependencyTokens(task, rawLine) {
  const tokens = [];
  const pushToken = (value) => {
    if (typeof value !== "string") {
      return false;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return true;
    }
    tokens.push(trimmed);
    return true;
  };
  try {
    const dependsOn = task && task.dependsOn;
    if (Array.isArray(dependsOn)) {
      for (const item of dependsOn) {
        if (typeof item === "string") {
          if (!pushToken(item)) {
            return freshnessSnapshotUnrepresentable();
          }
          continue;
        }
        if (item && typeof item === "object") {
          if (typeof item.id === "string") {
            if (!pushToken(item.id)) {
              return freshnessSnapshotUnrepresentable();
            }
            continue;
          }
          if (typeof item.blockId === "string") {
            if (!pushToken(item.blockId)) {
              return freshnessSnapshotUnrepresentable();
            }
            continue;
          }
          return freshnessSnapshotUnrepresentable();
        }
        if (item === undefined || item === null) {
          continue;
        }
        return freshnessSnapshotUnrepresentable();
      }
    } else if (typeof dependsOn === "string") {
      if (!pushToken(dependsOn)) {
        return freshnessSnapshotUnrepresentable();
      }
    } else if (dependsOn !== undefined && dependsOn !== null) {
      return freshnessSnapshotUnrepresentable();
    }
    const blockedBy = task && task.blockedBy;
    if (Array.isArray(blockedBy)) {
      for (const item of blockedBy) {
        if (typeof item === "string") {
          pushToken(item);
        } else if (item && typeof item === "object" && typeof item.id === "string") {
          pushToken(item.id);
        } else if (item !== undefined && item !== null) {
          return freshnessSnapshotUnrepresentable();
        }
      }
    } else if (typeof blockedBy === "string") {
      pushToken(blockedBy);
    } else if (blockedBy !== undefined && blockedBy !== null) {
      return freshnessSnapshotUnrepresentable();
    }
    const text = typeof rawLine === "string" ? rawLine : "";
    if (text.includes("::")) {
      const field = /\[dependsOn::\s*([^\]]*)\]/i.exec(text);
      if (field) {
        for (const part of field[1].split(/[\s,]+/)) {
          pushToken(part);
        }
      }
    }
    if (text.includes("#^")) {
      const wiki = text.matchAll(/#\^([A-Za-z0-9-]+)/g);
      for (const match of wiki) {
        pushToken(match[1]);
      }
    }
    return { tokens };
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
}

function freshnessTaskInputSnapshot(
  task,
  index,
  context,
  list,
  noteRefreshRawCached,
  pathCached,
) {
  try {
    if (!task || typeof task !== "object") {
      return {
        value: "M" + (Number.isInteger(index) ? index : -1) + ";",
        identity: null,
        tokens: [],
      };
    }
    let path = "";
    if (typeof pathCached === "string") {
      path = pathCached;
    } else {
      try {
        path = planTaskPath(task) || "";
      } catch (error) {
        return freshnessSnapshotUnrepresentable();
      }
    }
    let description = null;
    try {
      description = planTaskDescription(task);
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    let originalMarkdown;
    try {
      originalMarkdown = task.originalMarkdown;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    const rawLine =
      typeof originalMarkdown === "string"
        ? originalMarkdown
        : typeof description === "string"
          ? description
          : "";
    const identity = freshnessTaskIdentityFact(task, list);
    if (identity && identity.unrepresentable) {
      return identity;
    }
    const tokens = freshnessDependencyTokens(task, rawLine);
    if (tokens && tokens.unrepresentable) {
      return tokens;
    }
    let noteRefreshRaw = undefined;
    if (arguments.length >= 5) {
      noteRefreshRaw = noteRefreshRawCached;
    } else {
      try {
        noteRefreshRaw =
          context && typeof context.noteRefreshRawFor === "function"
            ? context.noteRefreshRawFor(path)
            : undefined;
      } catch (error) {
        noteRefreshRaw = undefined;
      }
    }
    let isToday = false;
    try {
      isToday =
        context && typeof context.isToday === "function"
          ? Boolean(context.isToday(task))
          : false;
    } catch (error) {
      isToday = false;
    }
    let isSnoozed = false;
    try {
      isSnoozed =
        context && typeof context.isSnoozed === "function"
          ? Boolean(context.isSnoozed(task))
          : false;
    } catch (error) {
      isSnoozed = false;
    }
    const out = ["v1;"];
    out.push("p" + path.length + ":" + path + ";");
    let lineNumber = null;
    try {
      lineNumber = task.lineNumber;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    if (Number.isInteger(lineNumber)) {
      out.push("L" + lineNumber + ";");
    } else {
      out.push("F" + (Number.isInteger(index) ? index : -1) + ";");
    }
    if (!freshnessCompactAppend(out, description)) {
      return freshnessSnapshotUnrepresentable();
    }
    if (originalMarkdown === description) {
      out.push("E0;");
    } else if (!freshnessCompactAppend(out, originalMarkdown)) {
      return freshnessSnapshotUnrepresentable();
    }
    if (rawLine === originalMarkdown) {
      out.push("E1;");
    } else if (rawLine === description) {
      out.push("E0;");
    } else if (!freshnessCompactAppend(out, rawLine)) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppendStatus(out, task)) {
      return freshnessSnapshotUnrepresentable();
    }
    let done = false;
    try {
      done = task.done === true;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(done ? "b1;" : "b0;");
    let recurrenceValue = null;
    try {
      recurrenceValue = task.recurrence;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppendRecurrence(out, recurrenceValue)) {
      return freshnessSnapshotUnrepresentable();
    }
    let isRecurring = false;
    let recurring = false;
    try {
      isRecurring = task.isRecurring === true;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    try {
      recurring = task.recurring === true;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(isRecurring ? "b1;" : "b0;");
    out.push(recurring ? "b1;" : "b0;");
    let blockLink = null;
    let blockId = null;
    try {
      blockLink = task.blockLink;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    try {
      blockId = task.blockId;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppend(out, blockLink)) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppend(out, blockId)) {
      return freshnessSnapshotUnrepresentable();
    }
    let tagsValue = [];
    try {
      tagsValue = Array.isArray(task.tags) ? task.tags : [];
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppend(out, tagsValue)) {
      return freshnessSnapshotUnrepresentable();
    }
    const scheduledToken = freshnessEffectiveDateToken(task, [
      "scheduledDate",
      "scheduled",
      "scheduledDay",
    ]);
    if (scheduledToken === null) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(scheduledToken);
    const dueToken = freshnessEffectiveDateToken(task, [
      "dueDate",
      "due",
      "dueDay",
    ]);
    if (dueToken === null) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(dueToken);
    const startToken = freshnessEffectiveDateToken(task, [
      "startDate",
      "start",
      "startDay",
    ]);
    if (startToken === null) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(startToken);
    const createdToken = freshnessEffectiveDateToken(task, [
      "createdDate",
      "created",
      "createdDay",
    ]);
    if (createdToken === null) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(createdToken);
    let dependsOnRaw = null;
    let blockedByRaw = null;
    try {
      dependsOnRaw = task.dependsOn;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    try {
      blockedByRaw = task.blockedBy;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    const dependsOnValue =
      typeof dependsOnRaw === "string" ||
      Array.isArray(dependsOnRaw) ||
      dependsOnRaw === undefined ||
      dependsOnRaw === null
        ? dependsOnRaw
        : null;
    const blockedByValue =
      typeof blockedByRaw === "string" ||
      Array.isArray(blockedByRaw) ||
      blockedByRaw === undefined ||
      blockedByRaw === null
        ? blockedByRaw
        : null;
    if (
      (dependsOnRaw !== undefined &&
        dependsOnRaw !== null &&
        dependsOnValue === null) ||
      (blockedByRaw !== undefined &&
        blockedByRaw !== null &&
        blockedByValue === null)
    ) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppend(out, dependsOnValue)) {
      return freshnessSnapshotUnrepresentable();
    }
    if (!freshnessCompactAppend(out, blockedByValue)) {
      return freshnessSnapshotUnrepresentable();
    }
    let blockedFlag = false;
    try {
      blockedFlag = task.isBlocked === true || task.blocked === true;
    } catch (error) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(blockedFlag ? "b1;" : "b0;");
    out.push(identity && identity.blocked ? "b1;" : "b0;");
    if (!freshnessCompactAppend(out, noteRefreshRaw)) {
      return freshnessSnapshotUnrepresentable();
    }
    out.push(isToday ? "b1;" : "b0;");
    out.push(isSnoozed ? "b1;" : "b0;");
    const sortedTokens =
      tokens && Array.isArray(tokens.tokens)
        ? tokens.tokens.slice().sort()
        : [];
    out.push("T" + sortedTokens.length + ";");
    for (const token of sortedTokens) {
      out.push(token.length + ":" + token + ";");
    }
    return {
      value: out.join(""),
      identity,
      tokens: tokens && Array.isArray(tokens.tokens) ? tokens.tokens : [],
    };
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
}

function freshnessNoteInputSignature(entries, context, list, notePath) {
  const parts = [];
  const identities = [];
  const tokens = [];
  let noteRefreshRaw = undefined;
  let refreshReady = false;
  if (typeof notePath === "string" && notePath) {
    try {
      noteRefreshRaw =
        context && typeof context.noteRefreshRawFor === "function"
          ? context.noteRefreshRawFor(notePath)
          : undefined;
    } catch (error) {
      noteRefreshRaw = undefined;
    }
    refreshReady = true;
  }
  for (const entry of entries) {
    let entryPath = "";
    if (typeof notePath === "string") {
      entryPath = notePath;
    } else {
      try {
        entryPath = planTaskPath(entry.task) || "";
      } catch (error) {
        return freshnessSnapshotUnrepresentable();
      }
    }
    let refreshForEntry = noteRefreshRaw;
    if (!refreshReady) {
      try {
        refreshForEntry =
          context && typeof context.noteRefreshRawFor === "function"
            ? context.noteRefreshRawFor(entryPath)
            : undefined;
      } catch (error) {
        refreshForEntry = undefined;
      }
    }
    const snapshot = freshnessTaskInputSnapshot(
      entry.task,
      entry.index,
      context,
      list,
      refreshForEntry,
      entryPath,
    );
    if (!snapshot || snapshot.unrepresentable) {
      return freshnessSnapshotUnrepresentable();
    }
    parts.push(snapshot.value);
    if (snapshot.identity) {
      identities.push(snapshot.identity);
    }
    if (Array.isArray(snapshot.tokens)) {
      for (const token of snapshot.tokens) {
        tokens.push(token);
      }
    }
  }
  try {
    const encoded = [];
    encoded.push("v1n" + parts.length + ";");
    for (const part of parts) {
      encoded.push(part.length + ":" + part + ";");
    }
    return {
      key: encoded.join(""),
      identities,
      tokens,
    };
  } catch (error) {
    return freshnessSnapshotUnrepresentable();
  }
}

function freshnessGroupTasksByPath(list) {
  const groups = new Map();
  const items = Array.isArray(list) ? list : [];
  for (let index = 0; index < items.length; index += 1) {
    const task = items[index];
    let path = "";
    try {
      path = planTaskPath(task) || "";
    } catch (error) {
      path = "";
    }
    if (!groups.has(path)) {
      groups.set(path, []);
    }
    groups.get(path).push({ task, index });
  }
  return groups;
}

function freshnessChangedIdentityKeys(previousFacts, currentFacts) {
  const changed = new Set();
  const currentMap = new Map();
  const facts = Array.isArray(currentFacts) ? currentFacts : [];
  for (const fact of facts) {
    if (!fact || typeof fact !== "object") {
      continue;
    }
    if (!fact.key) {
      continue;
    }
    currentMap.set(fact.key, fact);
    const previous =
      previousFacts instanceof Map ? previousFacts.get(fact.key) : null;
    if (
      !previous ||
      previous.done !== fact.done ||
      previous.statusType !== fact.statusType ||
      previous.blocked !== fact.blocked ||
      previous.path !== fact.path ||
      previous.blockId !== fact.blockId
    ) {
      changed.add(fact.key);
      if (fact.blockId) {
        changed.add(fact.blockId);
      }
      if (previous && previous.blockId) {
        changed.add(previous.blockId);
      }
    }
  }
  if (previousFacts instanceof Map) {
    for (const [key, previous] of previousFacts) {
      if (!currentMap.has(key)) {
        changed.add(key);
        if (previous && previous.blockId) {
          changed.add(previous.blockId);
        }
      }
    }
  }
  return changed;
}

function freshnessNoteDependsOnIdentities(cached, changed) {
  if (!(changed instanceof Set) || changed.size === 0) {
    return false;
  }
  const tokens = cached && Array.isArray(cached.tokens) ? cached.tokens : [];
  for (const token of tokens) {
    if (changed.has(token)) {
      return true;
    }
  }
  return false;
}

function freshnessLookupFromEvaluated(evaluated) {
  const safe = evaluated && typeof evaluated === "object" ? evaluated : {};
  return {
    state: safe.state,
    bucket: freshnessBucketForState(safe.state),
    tier: safe.tier || null,
    baseTier: safe.baseTier || safe.tier || null,
    lane: safe.lane || null,
    fresh: safe.fresh,
    dueOn: safe.dueOn,
    daysOverdue: safe.daysOverdue,
    intervalDays: safe.intervalDays,
    intervalSource: safe.intervalSource,
    returnedBy: safe.returnedBy || null,
    unblockedOn: safe.unblockedOn || null,
  };
}

function freshnessPathFromVaultRef(file, fallback) {
  if (typeof file === "string" && file) {
    return file;
  }
  if (file && typeof file.path === "string" && file.path) {
    return file.path;
  }
  if (typeof fallback === "string" && fallback) {
    return fallback;
  }
  return "";
}

function freshnessResolvedEvaluation(row, todayText, config, cached) {
  if (cached && typeof cached === "object") {
    return cached;
  }
  return freshnessEvaluate(row, todayText, config);
}
