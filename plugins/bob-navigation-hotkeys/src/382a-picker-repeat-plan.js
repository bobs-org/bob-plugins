// Pure Repeat-stage planners (bob-cli-105.12): preset cadences, rule
// parsing, line edits, and the fast-forward plan. The stage mixin lives
// in `382-picker-repeat.js`; both fragments share one script scope.
const REPEAT_PRESET_WEEKDAYS = Object.freeze([
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
]);

function repeatOrdinal(day) {
  const number = Math.floor(Number(day));
  if (!Number.isInteger(number) || number < 1 || number > 31) {
    return "";
  }
  const teen = number % 100 >= 11 && number % 100 <= 13;
  const suffix = teen
    ? "th"
    : number % 10 === 1
      ? "st"
      : number % 10 === 2
        ? "nd"
        : number % 10 === 3
          ? "rd"
          : "th";
  return `${number}${suffix}`;
}

// The five preset cadences for `baseDate` (a local-midnight Date). Weekly
// pins today's weekday; monthly pins today's month-day. Frozen, in stage
// order. Never throws.
function repeatStagePresets(baseDate) {
  try {
    const base = baseDate instanceof Date && !Number.isNaN(baseDate.getTime())
      ? baseDate
      : getLocalDateStart(new Date());
    const weekday = REPEAT_PRESET_WEEKDAYS[base.getDay()] || "Monday";
    const monthDay = repeatOrdinal(base.getDate()) || "1st";
    const make = (id, label, canonical) =>
      Object.freeze({
        kind: "repeat-preset",
        id,
        label,
        canonical,
        searchText: `${label} ${canonical} repeat preset`,
      });
    return Object.freeze([
      make("daily", "Daily", "every day"),
      make("weekdays", "Weekdays", "every weekday"),
      make("weekly", `Weekly · ${weekday}`, `every week on ${weekday}`),
      make("monthly", `Monthly · ${monthDay}`, `every month on the ${monthDay}`),
      make("yearly", "Yearly", "every year"),
    ]);
  } catch (_error) {
    return Object.freeze([]);
  }
}

function repeatStageTaskRecur(picker) {
  try {
    return relationTaskRecurApi(picker && picker.app);
  } catch (_error) {
    return null;
  }
}

function repeatStageEngineAvailable(api) {
  return Boolean(
    api &&
      Number(api.version) === 1 &&
      typeof api.parseRule === "function" &&
      typeof api.normalizeShorthand === "function" &&
      typeof api.describe === "function" &&
      typeof api.upcoming === "function" &&
      typeof api.firstOnOrAfter === "function" &&
      typeof api.nextDates === "function",
  );
}

// Parse free input through the twin: shorthand first, then full Tasks
// English. Returns `{ ok, canonical, whenDone }` or `{ ok: false, error }`.
// Never throws.
function parseRepeatRuleText(api, text) {
  const input = String(text || "").trim();
  if (!input) {
    return Object.freeze({ ok: false, error: "Type a repeat rule first" });
  }
  if (!repeatStageEngineAvailable(api)) {
    return Object.freeze({
      ok: false,
      error: "Repeats need Bob Ledger Tools — edit the [repeat::] field",
    });
  }
  let canonical = null;
  try {
    canonical = api.normalizeShorthand(input);
  } catch (_error) {
    canonical = null;
  }
  let rule = null;
  try {
    rule = api.parseRule(
      typeof canonical === "string" && canonical ? canonical : input,
    );
  } catch (_error) {
    rule = null;
  }
  if (!rule || typeof rule.canonical !== "string" || !rule.canonical) {
    return Object.freeze({
      ok: false,
      error: `'${input}' is not a Tasks repeat rule (try 'every week', '1w', 'weekdays')`,
    });
  }
  return Object.freeze({
    ok: true,
    canonical: rule.canonical,
    whenDone: rule.whenDone === true,
  });
}

// The rule text on `rawLine`: the `[repeat::]` field, else the Tasks emoji
// rule via the planner's own reader when the engine offers it. Null when
// neither is present. Never throws.
function repeatRuleTextFromLine(api, rawLine) {
  try {
    const line = String(rawLine || "");
    const field = findBulletPropertyField(line, "repeat");
    const value = normalizeBulletPropertyValue(field && field.value);
    if (value) {
      return value;
    }
    if (api && typeof api.ruleFromLine === "function") {
      const rule = api.ruleFromLine(line);
      if (typeof rule === "string" && rule.trim()) {
        return rule.trim();
      }
    } else {
      const emoji = line.match(/🔁\s*([^\[]*?)(?=\s+\[|\s+\^|$)/u);
      if (emoji && emoji[1].trim()) {
        return emoji[1].trim();
      }
    }
    return null;
  } catch (_error) {
    return null;
  }
}

// Date-only `[start::]/[scheduled::]/[due::]` values on `rawLine`. Never throws.
function readRepeatTaskDates(rawLine) {
  const read = (name) => {
    try {
      const field = findBulletPropertyField(String(rawLine || ""), name);
      const match = /^(\d{4}-\d{2}-\d{2})/.exec(
        normalizeBulletPropertyValue(field && field.value),
      );
      return match ? match[1] : null;
    } catch (_error) {
      return null;
    }
  };
  return Object.freeze({
    start: read("start"),
    scheduled: read("scheduled"),
    due: read("due"),
  });
}

function repeatTaskReference(dates) {
  const timeline = dates && typeof dates === "object" ? dates : {};
  return timeline.due || timeline.scheduled || timeline.start || null;
}

// Strip one parenthesized `(repeat:: …)` field, if present. The Tasks
// contract's canonical form is the bracket field; a stale paren copy next
// to a new bracket rule would read as a second rule source.
function stripParenRepeatField(line) {
  try {
    const text = String(line || "");
    const match = /\(\s*repeat\s*::[^()\n]*\)/i.exec(text);
    if (!match) {
      return text;
    }
    const before = text.slice(0, match.index).replace(/[ \t]+$/, "");
    const after = text
      .slice(match.index + match[0].length)
      .replace(/^[ \t]+/, " ");
    if (!before) {
      return after;
    }
    if (!after) {
      return before;
    }
    return `${before} ${after}`;
  } catch (_error) {
    return String(line || "");
  }
}

// Strip the Tasks `🔁 <rule>` source, if present, using the same boundary
// the planner reads (rule text runs to ` [`, ` ^`, or end of line). One
// committed `[repeat::]` rule must remain: a leftover emoji rule would
// hand Tasks a second spawn alongside Bob's planner.
function stripTasksEmojiRule(line) {
  try {
    const text = String(line || "");
    const match = /\s*🔁[^\[]*?(?=\s+\[|\s+\^|$)/u.exec(text);
    if (!match) {
      return text;
    }
    const before = text.slice(0, match.index).replace(/[ \t]+$/, "");
    const after = text.slice(match.index + match[0].length);
    if (!before) {
      return after.replace(/^[ \t]+/, "");
    }
    if (!after) {
      return before;
    }
    return `${before}${after}`;
  } catch (_error) {
    return String(line || "");
  }
}

function repeatStageLineEnding(content) {
  return String(content || "").includes("\r\n") ? "\r\n" : "\n";
}

// The next task line after setting `canonical`: emoji and paren rule
// sources go, the bracket field is upserted, and an undated task gains
// `[scheduled:: <firstRunDate>]` as its first run. Returns `{ ok, line,
// changed, scheduledAdded }` or `{ ok: false, reason }`. Never throws.
function planRepeatLineEdit(rawLine, canonical, firstRunDate) {
  try {
    const rule = String(canonical || "").trim();
    if (!rule) {
      return Object.freeze({ ok: false, reason: "empty-rule" });
    }
    const original = String(rawLine || "");
    let next = stripTasksEmojiRule(stripParenRepeatField(original));
    const upserted = upsertBulletProperty(next, "repeat", rule);
    if (!upserted || upserted.reason) {
      return Object.freeze({
        ok: false,
        reason: (upserted && upserted.reason) || "not-bullet",
      });
    }
    next = upserted.line;
    let scheduledAdded = false;
    const dates = readRepeatTaskDates(next);
    if (
      !dates.start &&
      !dates.scheduled &&
      !dates.due &&
      /^\d{4}-\d{2}-\d{2}$/.test(String(firstRunDate || ""))
    ) {
      const inserted = upsertBulletProperty(next, "scheduled", firstRunDate);
      if (inserted && !inserted.reason) {
        next = inserted.line;
        scheduledAdded = true;
      }
    }
    return Object.freeze({
      ok: true,
      line: next,
      changed: next !== original,
      scheduledAdded,
    });
  } catch (_error) {
    return Object.freeze({ ok: false, reason: "plan-failed" });
  }
}

// Fast-forward plan for an overdue fixed-cadence row: shift the dates with
// `firstOnOrAfter(today)` and name the skipped runs. Returns `{ ok, rule,
// from, to, missed, dates }` or `{ ok: false, reason }`. Creates no
// cancelled rows. Never throws.
function planRepeatFastForward(api, rawLine, todayIso) {
  const fail = (reason) => Object.freeze({ ok: false, reason });
  try {
    const day = String(todayIso || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      return fail("today-unavailable");
    }
    if (!repeatStageEngineAvailable(api)) {
      return fail("engine-unavailable");
    }
    const ruleText = repeatRuleTextFromLine(api, rawLine);
    if (!ruleText) {
      return fail("not-recurring");
    }
    let rule = null;
    try {
      rule = api.parseRule(ruleText);
    } catch (_error) {
      rule = null;
    }
    if (!rule || !rule.canonical) {
      return fail("unparseable-rule");
    }
    if (rule.whenDone === true) {
      return fail("when-done");
    }
    const dates = readRepeatTaskDates(rawLine);
    const from = repeatTaskReference(dates);
    if (!from) {
      return fail("undated");
    }
    if (!(from < day)) {
      return fail("not-overdue");
    }
    const referenceOf = (result) =>
      result && result.dates
        ? result.dates.due || result.dates.scheduled || result.dates.start
        : null;
    const missed = [];
    let cursor = dates;
    for (let step = 0; step < 5000; step += 1) {
      let next = null;
      try {
        next = api.nextDates(rule, cursor, day);
      } catch (_error) {
        return fail("unsupported");
      }
      if (!next || next.ok !== true) {
        return fail("unsupported");
      }
      const reference = referenceOf(next);
      if (!reference || reference > day) {
        break;
      }
      missed.push(reference);
      cursor = next.dates;
    }
    let jumped = null;
    try {
      jumped = api.firstOnOrAfter(rule, dates, day);
    } catch (_error) {
      return fail("unsupported");
    }
    if (!jumped || jumped.ok !== true || !jumped.dates) {
      return fail("unsupported");
    }
    const to = referenceOf(jumped);
    if (!to || !(to > day)) {
      return fail("unsupported");
    }
    return Object.freeze({
      ok: true,
      rule,
      from,
      to,
      missed: Object.freeze(missed),
      dates: Object.freeze({ ...jumped.dates }),
    });
  } catch (_error) {
    return fail("plan-failed");
  }
}

function formatRepeatMissedNames(missed) {
  const runs = Array.isArray(missed) ? missed : [];
  if (runs.length === 0) {
    return "";
  }
  const named = runs.slice(0, 10).join(", ");
  const more = runs.length > 10 ? ` +${runs.length - 10} more` : "";
  return `${runs.length} missed ${runs.length === 1 ? "run" : "runs"}: ${named}${more}`;
}

function getRepeatHints(options = {}) {
  const selected = options.selected || null;
  const enter =
    selected === "fast-forward"
      ? "Skip missed runs"
      : selected === "when-done"
        ? "Flip when done"
        : selected === "invalid"
          ? "Fix the rule"
          : "Repeat with this rule";
  return [
    { keys: ["↵"], label: enter },
    { keys: ["ctrl+d"], label: "Stop repeating" },
    { keys: ["esc"], label: "Keep as-is" },
  ];
}
