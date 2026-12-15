// --- Task birth and close minutes: the instant resolver ----------------------
// The JavaScript twin of bob-cli `src/native/task_instants.rs`. Owned by
// bob-cli `docs/task-instants.md`; both sides run the shared vectors in
// `tests/fixtures/task_instants/vectors.json`, copied byte for byte into
// `scripts/fixtures/task_instants/`. A behavior change edits bob-cli first.
//
// A companion is an optional, Bob-owned `[key:: YYYY-MM-DDTHH:MM]` field
// that refines its date-only Tasks partner (`created`, or `completion` /
// `cancelled`) to the local wall-clock minute. Readers judge one line at a
// time and never infer a minute from frontmatter, file times, git, or
// inherited page fields. Only a valid companion yields a minute; anything
// else is absent plus one issue code. `taskInstantsPlace` writes through
// the resolver, so it can never produce a companion the resolver rejects.
//
// Other plugins reach this through `api.taskInstants` (namespace v1).
// Offsets are UTF-16 code units; the Rust side uses bytes, which agree
// on every boundary the grammar can produce.

// The birth-minute companion of `created`.
const TASK_INSTANTS_CREATED_AT_KEY = "created_at";
// The close-minute companion of `completion` (done) or `cancelled`.
const TASK_INSTANTS_CLOSED_AT_KEY = "closed_at";
// Both keys in canonical writer order (`closed_at` before `created_at`).
const TASK_INSTANTS_KEYS = Object.freeze([
  TASK_INSTANTS_CLOSED_AT_KEY,
  TASK_INSTANTS_CREATED_AT_KEY,
]);

// Issue codes in rule order: the first failing rule wins, and each key
// gets at most one issue.
const TASK_INSTANTS_ISSUE = Object.freeze({
  duplicate: "task_time_duplicate",
  malformed: "task_time_malformed",
  misplaced: "task_time_misplaced",
  onRecurring: "task_time_on_recurring",
  closedAtOnOpenTask: "closed_at_on_open_task",
  mismatch: "task_time_mismatch",
});

// A strict `YYYY-MM-DDTHH:MM` local minute: 16 characters, zero-padded, a
// capital `T`, hour `00`-`23`, minute `00`-`59`, and a valid calendar
// date. Seconds, offsets, and padding are rejected. Returns the canonical
// string or null. `T00:00` is real midnight, never a "no time" sentinel.
// Mirrors the Rust `parse_strict_local_minute`.
function taskInstantsParseMinute(value) {
  if (typeof value !== "string" || value.length !== 16) {
    return null;
  }
  if (value[10] !== "T" || value[13] !== ":") {
    return null;
  }
  if (parseFreshDateStrict(value.slice(0, 10)) === null) {
    return null;
  }
  const hour = value.slice(11, 13);
  const minute = value.slice(14, 16);
  if (!/^[0-9]{2}$/.test(hour) || !/^[0-9]{2}$/.test(minute)) {
    return null;
  }
  if (Number(hour) > 23 || Number(minute) > 59) {
    return null;
  }
  return value;
}

// Replace every inline code span with NUL characters, keeping offsets. A
// run of N backticks opens a span that the next run of exactly N
// backticks closes; an unmatched run is literal text. NUL is neither a
// key character, a bracket, nor padding, so masked text never forms or
// completes a field.
function taskInstantsMaskInlineCode(line) {
  const text = String(line || "");
  const runLength = (at) => {
    let end = at;
    while (text[end] === "`") {
      end += 1;
    }
    return end - at;
  };
  const masked = text.split("");
  let cursor = 0;
  for (;;) {
    const open = text.indexOf("`", cursor);
    if (open === -1) {
      break;
    }
    const width = runLength(open);
    let search = open + width;
    let closeEnd = null;
    for (;;) {
      const tick = text.indexOf("`", search);
      if (tick === -1) {
        break;
      }
      const run = runLength(tick);
      if (run === width) {
        closeEnd = tick + run;
        break;
      }
      search = tick + run;
    }
    if (closeEnd === null) {
      cursor = open + width;
    } else {
      masked.fill("\0", open, closeEnd);
      cursor = closeEnd;
    }
  }
  return masked.join("");
}

const TASK_INSTANTS_GATES = new Map();

// The occurrence gate `(^|[^A-Za-z0-9_-])key\s*::`, ASCII
// case-insensitive on the key: the date-mark gate, so `created\s*::`
// never matches `created_at::`. Group 1 is the key as written and group 2
// the spacing before `::`.
function taskInstantsGate(key) {
  let gate = TASK_INSTANTS_GATES.get(key);
  if (!gate) {
    const pattern = key
      .split("")
      .map((ch) =>
        /[A-Za-z]/.test(ch)
          ? "[" + ch.toLowerCase() + ch.toUpperCase() + "]"
          : ch.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&"),
      )
      .join("");
    gate = new RegExp("(?:^|[^A-Za-z0-9_-])(" + pattern + ")(\\s*)::", "g");
    TASK_INSTANTS_GATES.set(key, gate);
  }
  gate.lastIndex = 0;
  return gate;
}

function taskInstantsGateCount(masked, key) {
  const gate = taskInstantsGate(key);
  let count = 0;
  while (gate.exec(masked) !== null) {
    count += 1;
  }
  return count;
}

// The canonical form of the first gated occurrence of `key` on the
// masked line: a matching bracket pair, ASCII-space padding only, and the
// lowercase key touching `::`. Returns `{ start, end, value }` (the value
// unparsed; `start` is the opener and `end` sits just past the closer) or
// null.
function taskInstantsCanonicalField(masked, key) {
  const match = taskInstantsGate(key).exec(masked);
  if (match === null) {
    return null;
  }
  const keyStart = match.index + match[0].length - 2 - match[2].length - match[1].length;
  if (match[1] !== key || match[2] !== "") {
    return null;
  }
  const before = masked.slice(0, keyStart).replace(/ +$/, "");
  const opener = before[before.length - 1];
  const close = opener === "[" ? "]" : opener === "(" ? ")" : null;
  if (close === null) {
    return null;
  }
  const valueStart = keyStart + key.length + 2;
  const closeAt = masked.indexOf(close, valueStart);
  if (closeAt === -1) {
    return null;
  }
  const value = masked.slice(valueStart, closeAt).replace(/^ +| +$/g, "");
  return { start: before.length - 1, end: closeAt + 1, value };
}

// One line prepared for judging: its masked twin and the facts every rule
// shares.
function taskInstantsLineView(line) {
  const text = String(line || "");
  const status = freshnessTaskStatus(text);
  return {
    masked: taskInstantsMaskInlineCode(text),
    isTask: status !== null && text.split(/\s+/).includes("#task"),
    status,
    run: freshnessTrailingRun(text),
  };
}

function taskInstantsCloseStatus(view) {
  if (!view.isTask) {
    return null;
  }
  if (view.status === "x" || view.status === "X") {
    return "done";
  }
  return view.status === "-" ? "cancelled" : null;
}

function taskInstantsPartnerKey(closeStatus) {
  return closeStatus === "done" ? "completion" : "cancelled";
}

// The date of a valid partner: exactly one gated occurrence, and that
// occurrence canonical with a strict calendar date.
function taskInstantsPartnerDate(view, key) {
  if (taskInstantsGateCount(view.masked, key) !== 1) {
    return null;
  }
  const field = taskInstantsCanonicalField(view.masked, key);
  return field === null ? null : parseFreshDateStrict(field.value);
}

// R <= `start` < S on a `#task` line that has a Tasks suffix.
function taskInstantsIsPlaced(view, start) {
  const run = view.run;
  return (
    view.isTask &&
    run !== null &&
    run.suffixStart !== null &&
    run.runStart <= start &&
    start < run.suffixStart
  );
}

// Judge one companion: `{ minute: null }` absent, `{ minute }` valid,
// `{ code }` the first failing rule.
function taskInstantsJudge(view, key) {
  const count = taskInstantsGateCount(view.masked, key);
  if (count === 0) {
    return { minute: null };
  }
  if (count > 1) {
    return { code: TASK_INSTANTS_ISSUE.duplicate };
  }
  const field = taskInstantsCanonicalField(view.masked, key);
  const minute = field === null ? null : taskInstantsParseMinute(field.value);
  if (minute === null) {
    return { code: TASK_INSTANTS_ISSUE.malformed };
  }
  if (!taskInstantsIsPlaced(view, field.start)) {
    return { code: TASK_INSTANTS_ISSUE.misplaced };
  }
  let partner = "created";
  if (key === TASK_INSTANTS_CREATED_AT_KEY) {
    if (taskInstantsGateCount(view.masked, "repeat") > 0) {
      return { code: TASK_INSTANTS_ISSUE.onRecurring };
    }
  } else {
    const closeStatus = taskInstantsCloseStatus(view);
    if (closeStatus === null) {
      return { code: TASK_INSTANTS_ISSUE.closedAtOnOpenTask };
    }
    partner = taskInstantsPartnerKey(closeStatus);
  }
  const date = taskInstantsPartnerDate(view, partner);
  if (date === null || date !== minute.slice(0, 10)) {
    return { code: TASK_INSTANTS_ISSUE.mismatch };
  }
  return { minute };
}

// Resolve the birth and close instants on one line:
// - `created`: `{ date, minute }` iff the line is a `#task` line with a
//   valid `created`; `minute` is set iff `created_at` is valid;
// - `closed`: `{ status, date, minute }` (`status` is `done` or
//   `cancelled`) iff the line is a closed `#task` line whose matching
//   partner is valid; `minute` is set iff `closed_at` is valid;
// - `issues`: `[{ key, code }]`, `created_at` first, then `closed_at`.
// Dates are `YYYY-MM-DD` strings and minutes `YYYY-MM-DDTHH:MM` strings.
function taskInstants(line) {
  const view = taskInstantsLineView(line);
  const createdAt = taskInstantsJudge(view, TASK_INSTANTS_CREATED_AT_KEY);
  const closedAt = taskInstantsJudge(view, TASK_INSTANTS_CLOSED_AT_KEY);
  const issues = [];
  if (createdAt.code) {
    issues.push({ key: TASK_INSTANTS_CREATED_AT_KEY, code: createdAt.code });
  }
  if (closedAt.code) {
    issues.push({ key: TASK_INSTANTS_CLOSED_AT_KEY, code: closedAt.code });
  }

  let created = null;
  if (view.isTask) {
    const date = taskInstantsPartnerDate(view, "created");
    if (date !== null) {
      created = { date, minute: createdAt.minute || null };
    }
  }
  let closed = null;
  const closeStatus = taskInstantsCloseStatus(view);
  if (closeStatus !== null) {
    const date = taskInstantsPartnerDate(view, taskInstantsPartnerKey(closeStatus));
    if (date !== null) {
      closed = { status: closeStatus, date, minute: closedAt.minute || null };
    }
  }
  return { created, closed, issues };
}

// Remove every exact-key `key` field outside inline code, collapsing the
// whitespace each removal leaves to a single space. A field that overlaps
// a code span stays, so a removal never re-pairs backticks. A line
// without one comes back unchanged.
function taskInstantsRemove(line, key) {
  const text = String(line || "");
  const masked = taskInstantsMaskInlineCode(text);
  const ranges = freshnessInlineFields(masked, key)
    .filter((field) => text.slice(field.start, field.end) === masked.slice(field.start, field.end))
    .map((field) => [field.start, field.end]);
  return freshnessRemoveRangesCollapsing(text, ranges);
}

// Re-emit the run [R, S) of `line` canonically with `field` in its key's
// slot: the freshness-group fields (text and relative order kept), then
// both companions in canonical key order (the other companion keeps its
// text), then a single space and the suffix unchanged.
function taskInstantsRebuildRun(line, run, key, field) {
  const suffixStart = run.suffixStart === null ? run.runStart : run.suffixStart;
  const trimmedLen = line.trimEnd().length;
  const inRun = run.fields.filter((runField) => runField.start < suffixStart);
  let output = line.slice(0, run.runStart).trimEnd();
  for (const runField of inRun) {
    if (!TASK_INSTANTS_KEYS.includes(runField.key)) {
      output += " " + line.slice(runField.start, runField.end);
    }
  }
  for (const slot of TASK_INSTANTS_KEYS) {
    // Same-key fields left here straddled inline code and survived
    // removal; keeping their text makes the resolver refuse.
    for (const runField of inRun) {
      if (runField.key === slot) {
        output += " " + line.slice(runField.start, runField.end);
      }
    }
    if (slot === key) {
      output += " " + field;
    }
  }
  return output + " " + line.slice(suffixStart, trimmedLen);
}

// Write `[key:: minute]` in canonical position on `line`. Every exact-key
// occurrence is removed first, then the trailing run left of the Tasks
// suffix is re-emitted canonically. Returns `{ line, changed, refused }`:
// if the resolver would not accept `key` on the result, the input comes
// back unchanged with `refused` set to the resolver's code. A `minute`
// that is not a strict `YYYY-MM-DDTHH:MM` is refused as malformed, and an
// unknown key as misplaced.
function taskInstantsPlace(line, key, minute) {
  const text = String(line || "");
  const refuse = (code) => ({ line: text, changed: false, refused: code });
  if (!TASK_INSTANTS_KEYS.includes(key)) {
    return refuse(TASK_INSTANTS_ISSUE.misplaced);
  }
  const canonical = taskInstantsParseMinute(minute);
  if (canonical === null) {
    return refuse(TASK_INSTANTS_ISSUE.malformed);
  }
  const field = "[" + key + ":: " + canonical + "]";
  const stripped = taskInstantsRemove(text, key);
  const run = freshnessTrailingRun(stripped);
  // No Tasks suffix: the resolver refuses any placement, so the candidate
  // only has to carry the field.
  const candidate =
    run !== null && run.suffixStart !== null
      ? taskInstantsRebuildRun(stripped, run, key, field)
      : stripped.trimEnd() + " " + field;
  const judged = taskInstantsJudge(taskInstantsLineView(candidate), key);
  if (judged.code) {
    return refuse(judged.code);
  }
  if (judged.minute === null) {
    // The field never lands inside inline code, so the resolver always
    // finds it; refuse rather than write if that ever stops holding.
    return refuse(TASK_INSTANTS_ISSUE.misplaced);
  }
  return { line: candidate, changed: candidate !== text, refused: null };
}

// The `api.taskInstants` namespace (v1): read-only resolver plus the
// placement and removal helpers later writers share. Every member is
// synchronous and never throws.
function createTaskInstantsApi() {
  return Object.freeze({
    version: 1,
    keys: TASK_INSTANTS_KEYS,
    resolve: (line) => {
      try {
        return taskInstants(line);
      } catch (error) {
        return null;
      }
    },
    parseMinute: (value) => {
      try {
        return taskInstantsParseMinute(value);
      } catch (error) {
        return null;
      }
    },
    place: (line, key, minute) => {
      try {
        return taskInstantsPlace(line, key, minute);
      } catch (error) {
        return {
          line: typeof line === "string" ? line : "",
          changed: false,
          refused: TASK_INSTANTS_ISSUE.misplaced,
        };
      }
    },
    remove: (line, key) => {
      try {
        return taskInstantsRemove(line, key);
      } catch (error) {
        return typeof line === "string" ? line : "";
      }
    },
  });
}
