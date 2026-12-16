// Pure JavaScript twin of bob-cli's task_recur rule, shorthand, and date engine.
// Canonical vectors are kept under scripts/fixtures/task_recur/.
const TASK_RECUR_WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TASK_RECUR_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function taskRecurTitleCase(value) {
  const text = String(value || "");
  return text ? text[0].toUpperCase() + text.slice(1) : "";
}

function taskRecurIsOrdinal(value) {
  return /^(?:\d+)(?:st|nd|rd|th)$/iu.test(String(value || ""));
}

function taskRecurParseDayNumber(value) {
  const text = String(value || "").toLowerCase();
  const number = Number.parseInt(text.replace(/(?:st|nd|rd|th)$/u, ""), 10);
  if (!Number.isInteger(number) || number < 1 || number > 31) return null;
  if (!/^\d+$/u.test(text) && !taskRecurIsOrdinal(text)) return null;
  return number;
}

function taskRecurLexicalNormalize(input) {
  const words = String(input || "").trim().split(/\s+/u).filter(Boolean);
  if (words.length < 2 || words[0].toLowerCase() !== "every") return null;
  const whenDone = words.length >= 2 && words.at(-2).toLowerCase() === "when" && words.at(-1).toLowerCase() === "done";
  const ruleWords = whenDone ? words.slice(0, -2) : words;
  if (ruleWords.length < 2) return null;
  const second = ruleWords[1].toLowerCase();
  let normalized;
  if (TASK_RECUR_WEEKDAYS.some((day) => day.toLowerCase() === second) && ruleWords.length === 2) {
    normalized = `every week on ${taskRecurTitleCase(second)}`;
  } else {
    const units = new Set(["day", "days", "weekday", "weekdays", "week", "weeks", "month", "months", "year", "years"]);
    const numericBase = /^\d+$/u.test(second) && Number(second) > 0 && ruleWords.length >= 3 && units.has(ruleWords[2].toLowerCase());
    if (!units.has(second) && !TASK_RECUR_MONTHS.some((month) => month.toLowerCase() === second) && !numericBase) return null;
    const out = [];
    for (const word of ruleWords) {
      const punctuation = (word.match(/,+$/u) || [""])[0].length;
      const bare = punctuation ? word.slice(0, -punctuation) : word;
      const lower = bare.toLowerCase();
      let value;
      if (TASK_RECUR_WEEKDAYS.some((day) => day.toLowerCase() === lower) || TASK_RECUR_MONTHS.some((month) => month.toLowerCase() === lower)) value = taskRecurTitleCase(lower);
      else if (/^\d+$/u.test(lower) || taskRecurIsOrdinal(lower) || ["every", ...units, "on", "the", "last", "and"].includes(lower)) value = lower;
      else return null;
      out.push(value + ",".repeat(punctuation));
    }
    if (out[0] !== "every") return null;
    normalized = out.join(" ");
  }
  return { canonical: normalized + (whenDone ? " when done" : ""), whenDone };
}

function taskRecurStripComma(token) { return String(token || "").replace(/,+$/u, ""); }
function taskRecurWeekday(token) {
  const index = TASK_RECUR_WEEKDAYS.findIndex((day) => day.toLowerCase() === String(token || "").toLowerCase());
  return index < 0 ? null : index;
}
function taskRecurMonth(token) {
  const index = TASK_RECUR_MONTHS.findIndex((month) => month.toLowerCase() === String(token || "").toLowerCase());
  return index < 0 ? null : index + 1;
}

function taskRecurParseDaySpecs(tokens) {
  const days = [];
  const weekdays = [];
  let position = 0;
  while (position < tokens.length) {
    const bare = taskRecurStripComma(tokens[position]);
    if (bare.toLowerCase() === "and") { position += 1; continue; }
    const lower = bare.toLowerCase();
    const weekday = taskRecurWeekday(bare);
    if (weekday !== null) { weekdays.push({ type: "every", weekday }); position += 1; continue; }
    if (lower === "last") {
      const nextDay = tokens[position + 1] && taskRecurWeekday(taskRecurStripComma(tokens[position + 1]));
      if (nextDay !== null && nextDay !== undefined) { weekdays.push({ type: "nthLast", n: 1, weekday: nextDay }); position += 2; }
      else { days.push({ type: "last" }); position += 1; }
      continue;
    }
    const number = taskRecurParseDayNumber(bare);
    if (number === null) return null;
    const next = tokens[position + 1] ? taskRecurStripComma(tokens[position + 1]).toLowerCase() : "";
    const nextWeekday = tokens[position + 2] ? taskRecurWeekday(taskRecurStripComma(tokens[position + 2])) : null;
    if (next === "last") {
      if (nextWeekday === null || number > 5) return null;
      weekdays.push({ type: "nthLast", n: number, weekday: nextWeekday }); position += 3;
    } else if (tokens[position + 1] && taskRecurWeekday(taskRecurStripComma(tokens[position + 1])) !== null) {
      const day = taskRecurWeekday(taskRecurStripComma(tokens[position + 1]));
      if (!taskRecurIsOrdinal(lower) || number > 5) return null;
      weekdays.push({ type: "nth", n: number, weekday: day }); position += 2;
    } else { days.push({ type: "day", n: number }); position += 1; }
  }
  return { days, weekdays };
}

function taskRecurParseMonthOn(tokens) {
  if (!tokens.length || taskRecurStripComma(tokens[0]).toLowerCase() !== "on") return null;
  let specs = tokens.slice(1);
  if (specs.length && taskRecurStripComma(specs[0]).toLowerCase() === "the") specs = specs.slice(1);
  const parsed = taskRecurParseDaySpecs(specs);
  return parsed && (parsed.days.length || parsed.weekdays.length) ? parsed : null;
}

function taskRecurParseYearOn(tokens) {
  if (!tokens.length || taskRecurStripComma(tokens[0]).toLowerCase() !== "on") return null;
  const months = [];
  let position = 1;
  while (position < tokens.length) {
    const bare = taskRecurStripComma(tokens[position]);
    if (bare.toLowerCase() === "and") { position += 1; continue; }
    const month = taskRecurMonth(bare);
    if (month === null) break;
    months.push(month); position += 1;
  }
  if (!months.length) return null;
  const parsed = taskRecurParseDaySpecs(tokens.slice(position));
  if (!parsed) return null;
  const widest = Math.max(...months.map((month) => month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31));
  if (parsed.days.some((day) => day.type === "day" && day.n > widest)) return null;
  return { months, ...parsed };
}

function taskRecurParseYearMonths(tokens) {
  const months = [];
  let position = 0;
  while (position < tokens.length) {
    const bare = taskRecurStripComma(tokens[position]);
    if (bare.toLowerCase() === "and") { position += 1; continue; }
    const month = taskRecurMonth(bare);
    if (month === null) break;
    months.push(month); position += 1;
  }
  if (!months.length) return null;
  if (position === tokens.length) return { months, days: [], weekdays: [] };
  const on = taskRecurParseMonthOn(tokens.slice(position));
  return on ? { months, ...on } : null;
}

function taskRecurParseStructural(core) {
  const tokens = String(core).split(/\s+/u);
  if (tokens[0] !== "every" || tokens.length < 2) return null;
  let position = 1;
  let interval = 1;
  const first = taskRecurStripComma(tokens[1]);
  if (/^\d+$/u.test(first)) { interval = Number(first); if (!interval) return null; position = 2; }
  const unit = taskRecurStripComma(tokens[position] || "").toLowerCase();
  if (!unit) return null;
  position += 1;
  const rest = tokens.slice(position);
  if (["day", "days"].includes(unit)) return rest.length ? null : { unit: "daily", interval };
  if (["weekday", "weekdays"].includes(unit)) return interval === 1 && !rest.length ? { unit: "weekday" } : null;
  if (["week", "weeks"].includes(unit)) {
    if (!rest.length) return { unit: "weekly", interval, days: [] };
    if (taskRecurStripComma(rest[0]).toLowerCase() !== "on") return null;
    const days = rest.slice(1).filter((token) => taskRecurStripComma(token).toLowerCase() !== "and").map((token) => taskRecurWeekday(taskRecurStripComma(token)));
    return days.length && days.every((day) => day !== null) ? { unit: "weekly", interval, days } : null;
  }
  if (["month", "months"].includes(unit)) {
    if (!rest.length) return { unit: "monthly", interval, on: null };
    const on = taskRecurParseMonthOn(rest);
    return on ? { unit: "monthly", interval, on } : null;
  }
  if (["year", "years"].includes(unit)) {
    if (!rest.length) return { unit: "yearly", interval, named: null };
    const named = taskRecurParseYearOn(rest);
    return named ? { unit: "yearly", interval, named } : null;
  }
  if (interval !== 1) return null;
  const named = taskRecurParseYearMonths(tokens.slice(1));
  return named ? { unit: "yearly", interval: 1, named } : null;
}

function taskRecurParseRule(text) {
  const lexical = taskRecurLexicalNormalize(text);
  if (!lexical) return null;
  const core = lexical.whenDone ? lexical.canonical.slice(0, -" when done".length) : lexical.canonical;
  const kind = taskRecurParseStructural(core);
  return kind ? { kind, whenDone: lexical.whenDone, canonical: lexical.canonical } : null;
}

function taskRecurNormalizeShorthand(input) {
  const original = String(input || "");
  const trimmed = original.trim();
  if (!trimmed) return null;
  const bang = trimmed.endsWith("!");
  const core = bang ? trimmed.slice(0, -1).trim() : trimmed;
  if (!core) return null;
  const lower = core.toLowerCase();
  let canonical = null;
  const duration = lower.match(/^(\d+)([dwmy])$/u);
  if (duration && Number(duration[1]) > 0) {
    const count = Number(duration[1]);
    const unit = { d: "day", w: "week", m: "month", y: "year" }[duration[2]];
    canonical = `every ${count === 1 ? "" : `${count} `}${unit}${count === 1 ? "" : "s"}`;
  } else if (["weekday", "weekdays"].includes(lower)) canonical = "every weekday";
  else if (lower === "last") canonical = "every month on the last";
  else if (/^\d+(?:st|nd|rd|th)$/u.test(lower)) {
    const number = Number(lower.replace(/\D+$/u, ""));
    if (number >= 1 && number <= 31) {
      const suffix = number % 100 >= 11 && number % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th");
      canonical = `every month on the ${number}${suffix}`;
    }
  } else {
    const tokens = lower.split(/[ ,\t]+/u).filter(Boolean);
    const aliases = { mon: "Monday", monday: "Monday", tue: "Tuesday", tues: "Tuesday", tuesday: "Tuesday", wed: "Wednesday", wednesday: "Wednesday", thu: "Thursday", thur: "Thursday", thurs: "Thursday", thursday: "Thursday", fri: "Friday", friday: "Friday", sat: "Saturday", saturday: "Saturday", sun: "Sunday", sunday: "Sunday" };
    if (tokens.length && tokens.every((token) => aliases[token])) canonical = `every week on ${tokens.map((token) => aliases[token]).join(", ")}`;
  }
  const normalizedInput = canonical ? `${canonical}${bang ? " when done" : ""}` : trimmed;
  const rule = taskRecurParseRule(normalizedInput);
  return rule ? rule.canonical : null;
}

function taskRecurDateParts(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/u.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? { year, month, day } : null;
}
function taskRecurDateString(year, month, day) {
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > taskRecurDaysInMonth(year, month)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function taskRecurAddDays(value, count) {
  const parts = taskRecurDateParts(value); if (!parts) return null;
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + count));
  return taskRecurDateString(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}
function taskRecurDateDiff(left, right) {
  const a = taskRecurDateParts(left); const b = taskRecurDateParts(right);
  if (!a || !b) return 0;
  return Math.round((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / 86400000);
}
function taskRecurWeekdayIndex(value) {
  const parts = taskRecurDateParts(value); if (!parts) return null;
  return (new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay() + 6) % 7;
}
function taskRecurDaysInMonth(year, month) { return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
function taskRecurAddMonths(value, months) {
  const parts = taskRecurDateParts(value); if (!parts) return null;
  const total = parts.month - 1 + months;
  const year = parts.year + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12 + 1;
  return { year, month };
}
function taskRecurResolveMonth(year, month, spec, fallbackDay) {
  const out = [];
  const width = taskRecurDaysInMonth(year, month);
  for (const day of spec.days || []) {
    const number = day.type === "last" ? width : day.n;
    if (number <= width) out.push(taskRecurDateString(year, month, number));
  }
  const firstWeekday = (weekday) => {
    const first = taskRecurDateString(year, month, 1);
    return taskRecurAddDays(first, (weekday + 7 - taskRecurWeekdayIndex(first)) % 7);
  };
  for (const weekday of spec.weekdays || []) {
    if (weekday.type === "nth") {
      const date = taskRecurAddDays(firstWeekday(weekday.weekday), (weekday.n - 1) * 7);
      const parts = taskRecurDateParts(date);
      if (parts && parts.month === month) out.push(date);
    } else if (weekday.type === "nthLast") {
      const last = taskRecurDateString(year, month, width);
      const date = taskRecurAddDays(last, -((taskRecurWeekdayIndex(last) + 7 - weekday.weekday) % 7) - (weekday.n - 1) * 7);
      const parts = taskRecurDateParts(date);
      if (parts && parts.month === month) out.push(date);
    } else {
      let date = firstWeekday(weekday.weekday);
      while (date && taskRecurDateParts(date).month === month) { out.push(date); date = taskRecurAddDays(date, 7); }
    }
  }
  if (!(spec.days || []).length && !(spec.weekdays || []).length && fallbackDay && fallbackDay <= width) out.push(taskRecurDateString(year, month, fallbackDay));
  return out.filter(Boolean);
}
function taskRecurNextReference(kind, base) {
  const p = taskRecurDateParts(base); if (!p) return null;
  if (kind.unit === "daily") return taskRecurAddDays(base, kind.interval);
  if (kind.unit === "weekday") {
    let candidate = base;
    for (let i = 0; i < 7; i += 1) { candidate = taskRecurAddDays(candidate, 1); if (![5, 6].includes(taskRecurWeekdayIndex(candidate))) return candidate; }
    return null;
  }
  if (kind.unit === "weekly") {
    if (!kind.days.length) return taskRecurAddDays(base, kind.interval * 7);
    const monday = taskRecurAddDays(base, -taskRecurWeekdayIndex(base));
    let best = null;
    for (let cycle = 0; cycle <= Math.max(kind.interval, 1); cycle += 1) for (const weekday of kind.days) {
      const date = taskRecurAddDays(monday, cycle * kind.interval * 7 + weekday);
      if (date > base && (!best || date < best)) best = date;
    }
    return best;
  }
  if (kind.unit === "monthly") {
    if (!kind.on) {
      const date = taskRecurAddMonths(base, kind.interval);
      return date && taskRecurDateString(date.year, date.month, Math.min(p.day, taskRecurDaysInMonth(date.year, date.month)));
    }
    for (let step = 0; step < 60; step += 1) {
      const date = taskRecurAddMonths(base, kind.interval * step); if (!date) return null;
      const candidates = taskRecurResolveMonth(date.year, date.month, kind.on);
      const best = candidates.filter((candidate) => candidate > base).sort()[0];
      if (best) return best;
    }
    return null;
  }
  if (kind.unit === "yearly") {
    if (!kind.named) {
      const year = p.year + kind.interval;
      return taskRecurDateString(year, p.month, Math.min(p.day, taskRecurDaysInMonth(year, p.month)));
    }
    const spec = kind.named;
    const fallback = !spec.days.length && !spec.weekdays.length ? p.day : null;
    for (let step = 0; step < 24; step += 1) {
      const year = p.year + kind.interval * step;
      const candidates = spec.months.flatMap((month) => taskRecurResolveMonth(year, month, spec, fallback));
      const best = candidates.filter((candidate) => candidate > base).sort()[0];
      if (best) return best;
    }
  }
  return null;
}
function taskRecurReference(dates) { return dates.due || dates.scheduled || dates.start || null; }
function taskRecurNextDates(ruleInput, datesInput, gestureDay) {
  const rule = typeof ruleInput === "string" ? taskRecurParseRule(ruleInput) : ruleInput;
  if (!rule) return { ok: false, kind: "unsupported", message: `unsupported recurrence rule: '${String(ruleInput || "").trim()}'` };
  const dates = { start: datesInput && datesInput.start || null, scheduled: datesInput && datesInput.scheduled || null, due: datesInput && datesInput.due || null };
  const reference = taskRecurReference(dates);
  if (!reference) return { ok: false, kind: "undated", message: `recurring task has no due, scheduled, or start date for rule '${rule.canonical}'` };
  const base = rule.whenDone ? gestureDay : reference;
  const nextReference = taskRecurNextReference(rule.kind, base);
  if (!nextReference) return { ok: false, kind: "unsupported", message: `unsupported recurrence rule: '${rule.canonical}'` };
  const shifted = (date) => date ? taskRecurAddDays(nextReference, taskRecurDateDiff(date, reference)) : null;
  return { ok: true, dates: { start: shifted(dates.start), scheduled: shifted(dates.scheduled), due: shifted(dates.due) } };
}
function taskRecurUpcoming(ruleInput, datesInput, gestureDay, count) {
  const rule = typeof ruleInput === "string" ? taskRecurParseRule(ruleInput) : ruleInput;
  if (!rule) return { ok: false, kind: "unsupported", message: `unsupported recurrence rule: '${String(ruleInput || "").trim()}'` };
  const runs = []; let dates = datesInput; let gesture = gestureDay;
  for (let i = 0; i < count; i += 1) {
    const next = taskRecurNextDates(rule, dates, gesture); if (!next.ok) return next;
    dates = next.dates; if (rule.whenDone) gesture = taskRecurReference(dates); runs.push(dates);
  }
  return { ok: true, runs };
}
function taskRecurFirstOnOrAfter(ruleInput, datesInput, day) {
  const rule = typeof ruleInput === "string" ? taskRecurParseRule(ruleInput) : ruleInput;
  if (!rule) return { ok: false, kind: "unsupported", message: `unsupported recurrence rule: '${String(ruleInput || "").trim()}'` };
  if (rule.whenDone) return taskRecurNextDates(rule, datesInput, day);
  let current = datesInput;
  for (let i = 0; i < 5000; i += 1) {
    const next = taskRecurNextDates(rule, current, day); if (!next.ok) return next;
    if (taskRecurReference(next.dates) > day) return next;
    current = next.dates;
  }
  return { ok: false, kind: "unsupported", message: `unsupported recurrence rule: '${rule.canonical}'` };
}
function taskRecurOrdinal(number) {
  const suffix = number % 100 >= 11 && number % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th");
  return `${number}${suffix}`;
}
function taskRecurShortWeekday(index) { return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][index] || "Sun"; }
function taskRecurDescribeMonthOn(spec) {
  const parts = [];
  for (const day of spec.days || []) parts.push(day.type === "last" ? "last" : taskRecurOrdinal(day.n));
  for (const weekday of spec.weekdays || []) {
    if (weekday.type === "nth") parts.push(`${taskRecurOrdinal(weekday.n)} ${taskRecurShortWeekday(weekday.weekday)}`);
    else if (weekday.type === "nthLast") parts.push(`${weekday.n === 1 ? "last" : `${taskRecurOrdinal(weekday.n)} last`} ${taskRecurShortWeekday(weekday.weekday)}`);
    else parts.push(`${TASK_RECUR_WEEKDAYS[weekday.weekday]}s`);
  }
  return parts.join(", ");
}
function taskRecurDescribe(ruleInput) {
  const rule = typeof ruleInput === "string" ? taskRecurParseRule(ruleInput) : ruleInput;
  if (!rule) return null;
  const { kind } = rule; let label;
  const head = (unit, count) => count === 1 ? unit : `every ${count} ${unit.replace(/ly$/u, "s")}`;
  if (kind.unit === "daily") label = kind.interval === 1 ? "daily" : `every ${kind.interval} days`;
  else if (kind.unit === "weekday") label = "weekdays";
  else if (kind.unit === "weekly") label = `${kind.interval === 1 ? "weekly" : `every ${kind.interval} weeks`}${kind.days.length ? ` · ${kind.days.map(taskRecurShortWeekday).join(", ")}` : ""}`;
  else if (kind.unit === "monthly") label = `${kind.interval === 1 ? "monthly" : `every ${kind.interval} months`}${kind.on ? ` · ${taskRecurDescribeMonthOn(kind.on)}` : ""}`;
  else {
    const base = kind.interval === 1 ? "yearly" : `every ${kind.interval} years`;
    if (!kind.named) label = base;
    else {
      const months = kind.named.months.map((month) => TASK_RECUR_MONTHS[month - 1].slice(0, 3)).join(", ");
      const specs = taskRecurDescribeMonthOn(kind.named);
      label = `${base} · ${months}${specs ? ` ${specs}` : ""}`;
    }
  }
  return label + (rule.whenDone ? " · when done" : "");
}

const TASK_RECUR_DATED_ID = /^(.+)-(\d{8})(?:-(?:[2-9]|[1-9]\d+))?$/u;
function taskRecurIsValidId(value) { return typeof value === "string" && value.length > 0 && /^[A-Za-z0-9-]+$/u.test(value); }
function taskRecurIsMintedOccurrenceId(id, occurrenceDate) {
  if (!taskRecurIsValidId(id) || !taskRecurDateParts(occurrenceDate)) return false;
  const match = String(id).match(TASK_RECUR_DATED_ID);
  return Boolean(match && match[2] === occurrenceDate.replace(/-/gu, "") && !String(id).endsWith("-1"));
}
function taskRecurRawWords(text) { return String(text || "").toLowerCase().match(/[a-z0-9]+/gu) || []; }
function taskRecurSuggestionStem(description) {
  const stop = new Set(["a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is", "it", "of", "on", "or", "the", "to", "with"]);
  const filler = new Set(["please", "just", "quickly", "today", "tomorrow", "now", "task", "thing"]);
  const words = taskRecurRawWords(description).filter((word) => !stop.has(word) && !filler.has(word));
  const selected = words.slice(0, 3);
  if (!selected.length) return "task";
  let joined = selected.join("-");
  if (joined.length > 20 && selected.length >= 2) joined = selected.slice(0, 2).join("-");
  if (joined.length > 32) {
    const prefix = joined.slice(0, 32);
    const cut = prefix.lastIndexOf("-");
    joined = cut > 0 ? joined.slice(0, cut) : "";
  }
  return joined || "task";
}
function taskRecurMintOccurrenceId(description, existingId, occurrenceDate, usedIds = []) {
  if (!taskRecurDateParts(occurrenceDate)) return null;
  const used = usedIds instanceof Set ? new Set(usedIds) : new Set(Array.isArray(usedIds) ? usedIds : []);
  const validExisting = taskRecurIsValidId(existingId) ? existingId : null;
  const stem = validExisting ? validExisting.replace(TASK_RECUR_DATED_ID, "$1") : taskRecurSuggestionStem(description);
  const date = occurrenceDate.replace(/-/gu, "");
  for (let counter = 1; ; counter += 1) {
    const suffix = `-${date}${counter === 1 ? "" : `-${counter}`}`;
    const limit = 32 - suffix.length;
    let prefix = stem;
    if (prefix.length > limit) {
      const cut = prefix.slice(0, limit).lastIndexOf("-");
      prefix = cut > 0 ? prefix.slice(0, cut) : "task";
    }
    const candidate = `${prefix}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}
