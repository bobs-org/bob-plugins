// --- Machine capacity: pure model --------------------------------------------
// How many more default agents each `agents.machines` machine can start now,
// from `bob agents capacity -f json` (bob-cli `docs/agents.md`, "Capacity").
// bob writes every word, tone and number; this file only picks the form that
// still holds: from `stale_at` on, a row wears its `stale` form, even when bob
// itself stopped answering. No DOM, no clock of its own; never throws.

const MACHINE_CAPACITY_SCHEMA_VERSION = 1;
const MACHINE_CAPACITY_TONES = Object.freeze(["room", "none", "blocked", "unknown"]);
const MACHINE_CAPACITY_COUNTS = Object.freeze(["used", "limit", "free", "room", "queued"]);
const MACHINE_CAPACITY_UNKNOWN = Object.freeze({
  tone: "unknown", glance: "–", fill: null, headline: "no answer", detail: null,
});

function machineCapacityText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function machineCapacityNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function machineCapacityTime(value) {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

// How one form of a row looks. A missing or unknown field never reads as room.
function machineCapacityLook(raw) {
  const look = raw && typeof raw === "object" ? raw : {};
  const glance = machineCapacityText(look.glance);
  const headline = machineCapacityText(look.headline);
  if (!glance || !headline || !MACHINE_CAPACITY_TONES.includes(look.tone)) return MACHINE_CAPACITY_UNKNOWN;
  const fill = machineCapacityNumber(look.fill);
  return Object.freeze({
    tone: look.tone,
    glance,
    fill: fill === null ? null : Math.min(1, Math.max(0, fill)),
    headline,
    detail: machineCapacityText(look.detail),
  });
}

function machineCapacityMachine(raw) {
  const name = machineCapacityText(raw && raw.name);
  if (!name) return null;
  const counts = {};
  for (const key of MACHINE_CAPACITY_COUNTS) counts[key] = machineCapacityNumber(raw[key]);
  return Object.freeze({
    name,
    label: machineCapacityText(raw.label) || "",
    hue: machineCapacityText(raw.hue),
    status: machineCapacityText(raw.status) || "unavailable",
    look: machineCapacityLook(raw),
    note: machineCapacityText(raw.note),
    counts: Object.freeze(counts),
    asOf: machineCapacityTime(raw.as_of),
    staleAt: machineCapacityTime(raw.stale_at),
    stale: machineCapacityLook(raw.stale),
  });
}

// Decoder for `bobSpawnJson`. `unsupported` is a bob without the command, or
// with a newer format; `config_invalid` comes from bob. Both mean that no
// machine can be shown. Any other failure says nothing about the last answer.
function machineCapacityDecode(stdout, stderr) {
  let body = null;
  try {
    body = JSON.parse(String(stdout || ""));
  } catch (error) {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return /unrecognized subcommand|unexpected argument/i.test(String(stderr || ""))
      ? { ok: false, code: "unsupported", message: "This bob has no “bob agents capacity” yet. Update bob." }
      : { ok: false, code: "bad-json", message: "bob agents capacity returned output that is not JSON." };
  }
  if (body.ok === false) {
    const { code, message } = body.error && typeof body.error === "object" ? body.error : {};
    return {
      ok: false,
      code: machineCapacityText(code) || "bob-error",
      message: machineCapacityText(message) || "bob agents capacity reported an error.",
    };
  }
  if (body.schema_version !== MACHINE_CAPACITY_SCHEMA_VERSION || !Array.isArray(body.machines)) {
    return { ok: false, code: "unsupported", message: "bob agents capacity uses a format this plugin cannot read. Update Bob Ledger Tools." };
  }
  return { ok: true, report: Object.freeze(body.machines.map(machineCapacityMachine).filter(Boolean)) };
}

// Like bob, trust a reading only while `as_of <= now < stale_at`: after the
// clock moved back nobody knows how old it is. A row that bob itself already
// calls stale or unavailable has nothing left to lose, and keeps its note.
function machineCapacityExpires(machine) {
  return machine.status === "live" && machine.staleAt !== null;
}

function machineCapacityExpired(machine, nowMs) {
  return machineCapacityExpires(machine)
    && (nowMs >= machine.staleAt || (machine.asOf !== null && nowMs < machine.asOf));
}

// The rows as they hold at `nowMs`: what `api.machineCapacity` hands out.
function machineCapacityRows(machines, nowMs) {
  return Object.freeze((machines || []).map((machine) => {
    const expired = machineCapacityExpired(machine, nowMs);
    const known = !expired && machine.look.tone !== "unknown";
    const counts = {};
    for (const key of MACHINE_CAPACITY_COUNTS) counts[key] = known ? machine.counts[key] : null;
    return Object.freeze({
      name: machine.name,
      label: machine.label,
      hue: machine.hue,
      status: expired ? "stale" : machine.status,
      ...(expired ? machine.stale : machine.look),
      // The note of a reading that ran out ("Over by 1.5") no longer holds.
      note: expired ? null : machine.note,
      ...counts,
      asOf: machine.asOf,
      staleAt: machine.staleAt,
    });
  }));
}

// Milliseconds until the next row runs out, or null when none will.
function machineCapacityNextExpiry(machines, nowMs) {
  const waits = (machines || [])
    .filter((machine) => machineCapacityExpires(machine) && !machineCapacityExpired(machine, nowMs))
    .map((machine) => machine.staleAt - nowMs);
  return waits.length ? Math.min(...waits) : null;
}

// Everything a reader can see in the rows, without the two clock times.
function machineCapacityKey(rows) {
  return JSON.stringify(rows, (key, value) => (key === "asOf" || key === "staleAt" ? undefined : value));
}

function machineCapacityAge(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 5) return "just now";
  const [count, unit] = seconds < 60 ? [seconds, "second"]
    : seconds < 3600 ? [Math.floor(seconds / 60), "minute"]
      : seconds < 86400 ? [Math.floor(seconds / 3600), "hour"]
        : [Math.floor(seconds / 86400), "day"];
  return `${count} ${unit}${count === 1 ? "" : "s"} ago`;
}

// bob's detail. A machine that stopped answering also says how long ago.
function machineCapacityDetail(row, nowMs) {
  if (row.tone !== "unknown" || row.asOf === null || nowMs < row.asOf) return row.detail || "";
  const age = machineCapacityAge(nowMs - row.asOf);
  return row.detail ? `${row.detail}, ${age}` : `Last seen ${age}`;
}

// "Updated 20 seconds ago", for the oldest number shown, so it never claims
// more than every row can keep. Empty while no machine has a number.
function machineCapacityUpdated(rows, nowMs) {
  const times = rows.filter((row) => row.tone !== "unknown" && row.asOf !== null).map((row) => row.asOf);
  return times.length ? `Updated ${machineCapacityAge(nowMs - Math.min(...times))}` : "";
}

// The hover text: one line per machine, its note below it, then the age.
function machineCapacityTooltip(rows, nowMs) {
  return [
    ...rows.flatMap((row) => [
      [row.name, row.headline, machineCapacityDetail(row, nowMs)].filter(Boolean).join(" · "),
      ...(row.note ? [`  ${row.note}`] : []),
    ]),
    machineCapacityUpdated(rows, nowMs),
  ].filter(Boolean).join("\n");
}

// The footer item: `athena 1 · apollo 0 · mac 2 free`. "free" only follows a
// number, never the dash or `!` of the last machine.
function machineCapacityView(rows) {
  const segments = rows.map(({ name, hue, tone, glance }) => ({ name, hue, tone, glance }));
  return {
    visible: segments.length > 0,
    segments,
    suffix: ["room", "none"].includes(segments.at(-1)?.tone) ? "free" : "",
    label: `Machine capacity: ${rows.map((row) => `${row.name} ${row.headline}`).join(", ")}`,
  };
}
