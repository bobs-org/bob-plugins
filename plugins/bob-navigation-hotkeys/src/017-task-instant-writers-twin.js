// --- Task instant writers: the companion minute a gesture may write ----------
// The plugin writers' side of bob-cli `docs/task-instants.md` (task birth
// and close minutes, bob-cli-y6). The cycler owns this file;
// bob-navigation-hotkeys copies it byte for byte (checked by
// `scripts/test-task-instant-writers-twin.cjs`). Pure except
// `taskInstantsApiOf`, which reads only the `app` it is given; no clock is
// ever read here, so callers sample one `Date` per gesture and pass it in.
//
// The witness rule: a gesture writes `[created_at::]` or `[closed_at::]`
// only beside a partner date it writes itself, from the same clock sample,
// on the same day. Anything else writes the date alone, byte-identical to
// a host without companions. Placement and validity belong to the
// bob-ledger-tools resolver (`api.taskInstants`, namespace v1): every
// companion that is not part of a fixed template goes through its `place`,
// and a missing, older, or refusing resolver means date-only.

const TASK_INSTANT_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TASK_INSTANT_MINUTE_RE = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d$/;
const TASK_INSTANT_STAMP_RE = /^(\d{4}-\d{2}-\d{2}) ((?:[01]\d|2[0-3]):[0-5]\d)$/;
const TASK_INSTANT_API_MEMBERS = Object.freeze(["resolve", "parseMinute", "place", "remove"]);

function taskInstantPad(value, width) {
  return String(value).padStart(width, "0");
}

// A `YYYY-MM-DD` string naming a real calendar day.
function taskInstantIsDate(value) {
  const match = typeof value === "string" ? TASK_INSTANT_DATE_RE.exec(value) : null;
  if (!match) {
    return false;
  }
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }
  const probe = new Date(0);
  probe.setUTCFullYear(Number(match[1]), month, 0);
  return day <= probe.getUTCDate();
}

// The local `YYYY-MM-DDTHH:MM` of one `Date`, or null for anything else.
function taskInstantMinute(date) {
  if (!date || typeof date.getTime !== "function" || Number.isNaN(date.getTime())) {
    return null;
  }
  const day = [
    taskInstantPad(date.getFullYear(), 4),
    taskInstantPad(date.getMonth() + 1, 2),
    taskInstantPad(date.getDate(), 2),
  ].join("-");
  return `${day}T${taskInstantPad(date.getHours(), 2)}:${taskInstantPad(date.getMinutes(), 2)}`;
}

// The minute of a `YYYY-MM-DD HH:MM` task-log stamp whose day is `date`,
// so a gesture that already stamps a log shares that one sample; null when
// the stamp is malformed or names another day.
function taskInstantMinuteFromStamp(stamp, date) {
  const match = typeof stamp === "string" ? TASK_INSTANT_STAMP_RE.exec(stamp) : null;
  if (!match || match[1] !== date || !taskInstantIsDate(date)) {
    return null;
  }
  return `${match[1]}T${match[2]}`;
}

// `minute` iff it is a strict local minute on the partner date's day, else
// null: a backdated or other-day partner gets the date alone.
function taskInstantWitness(minute, partnerDate) {
  if (typeof minute !== "string" || !TASK_INSTANT_MINUTE_RE.test(minute)) {
    return null;
  }
  const day = minute.slice(0, 10);
  return day === partnerDate && taskInstantIsDate(day) ? minute : null;
}

// Place `[key:: minute]` on `line` through the resolver's `place`. Returns
// the placed line, or `line` unchanged when the API is missing, the minute
// is absent, or the resolver refuses.
function taskInstantPlace(api, line, key, minute) {
  const text = typeof line === "string" ? line : String(line == null ? "" : line);
  if (!minute || !api || typeof api.place !== "function") {
    return text;
  }
  try {
    const placed = api.place(text, key, minute);
    return placed && !placed.refused && typeof placed.line === "string" ? placed.line : text;
  } catch (_error) {
    return text;
  }
}

// The close twin's `placeInstant(line, key, minute)` over `api`, or null
// without one, so `taskCloseSet` stays pure and writes date-only.
function taskInstantPlacer(api) {
  return api && typeof api.place === "function"
    ? (line, key, minute) => taskInstantPlace(api, line, key, minute)
    : null;
}

// bob-ledger-tools' `api.taskInstants` (namespace `version >= 1` with every
// v1 member a function) on `app`, or null; callers then write date-only.
function taskInstantsApiOf(app) {
  try {
    const plugins = app && app.plugins;
    const byId = plugins && plugins.plugins ? plugins.plugins["bob-ledger-tools"] : null;
    const holder =
      byId ||
      (plugins && typeof plugins.getPlugin === "function"
        ? plugins.getPlugin("bob-ledger-tools")
        : null);
    const namespace = holder && holder.api ? holder.api.taskInstants : null;
    if (!namespace || !(Number(namespace.version) >= 1)) {
      return null;
    }
    return TASK_INSTANT_API_MEMBERS.every((name) => typeof namespace[name] === "function")
      ? namespace
      : null;
  } catch (_error) {
    return null;
  }
}
