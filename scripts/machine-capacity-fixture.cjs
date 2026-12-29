// `bob agents capacity -f json` answers (bob-cli `docs/agents.md`, "Capacity"),
// shared by the machine capacity unit and end-to-end tests.
"use strict";

const STALE_AFTER_MS = 180e3;
const stamp = (ms) => (ms === null ? null : `${new Date(ms).toISOString().slice(0, 19)}Z`);
const NUMBERS = { used: null, limit: null, free: null, room: null, queued: null };
const MACHINES = {
  athena: {
    label: "home server", hue: "blue", tone: "room", glance: "1", fill: 0.22, headline: "1 free",
    detail: "6.25 of 8 in use · 2 queued", note: null, used: 6.25, limit: 8, free: 1.75, room: 1, queued: 2,
  },
  apollo: {
    label: "rendezvous server", hue: "orange", tone: "none", glance: "0", fill: 0.15, headline: "0 free",
    detail: "4.25 of 5 in use", note: "0.75 unit free, so a default agent would queue",
    used: 4.25, limit: 5, free: 0.75, room: 0, queued: 0,
  },
  mac: {
    label: "laptop", hue: "green", tone: "room", glance: "2", fill: 1, headline: "2 free",
    detail: "0 of 2 in use", note: null, used: 0, limit: 2, free: 2, room: 2, queued: 0,
  },
};
const BLOCKED = { ...NUMBERS, tone: "blocked", glance: "!", fill: null, headline: "blocked", detail: null, note: "New agents are blocked" };

// One machine as bob reports it: `live`, `stale` or `unavailable`.
function machine(name, status, asOf, extra = {}) {
  const base = MACHINES[name];
  const stale = {
    tone: "unknown", glance: "–", fill: null, headline: "no answer",
    detail: asOf === null ? null : `Last seen ${base.used} of ${base.limit} in use`,
  };
  return {
    name, status, ...base, ...(status === "live" ? {} : { ...NUMBERS, ...stale, note: null }), warnings: [],
    as_of: stamp(asOf), stale_at: stamp(asOf === null ? null : asOf + STALE_AFTER_MS), stale, ...extra,
  };
}

function capacityReport(now, machines) {
  return {
    ok: true, schema_version: 1, now: stamp(now),
    machines: machines || Object.keys(MACHINES).map((name) => machine(name, "live", now - 6e3)),
  };
}

module.exports = { BLOCKED, capacityReport, machine };
