"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const test = require("node:test");
const { groupAlive, markedPids, stopGroup } = require("./e2e-process-group.cjs");

const posix = { skip: process.platform === "win32" && "process groups are POSIX only" };
let runs = 0;

// A parent and a helper that prints once both are up.
async function family(t, { ignore = "", escape = false }) {
  const marker = "bob-e2e-group-" + process.pid + "-" + ++runs;
  const stay = (ignore ? `process.on(${JSON.stringify(ignore)}, () => {});` : "") + "setInterval(() => {}, 1000);";
  const parent = `const child = require("node:child_process").spawn(process.execPath,
    ["-e", ${JSON.stringify(stay + "console.log('up')")}, "--", ${JSON.stringify(marker)}],
    { detached: ${escape}, stdio: ["ignore", "inherit", "ignore"] });` + stay;
  const child = spawn(process.execPath, ["-e", parent, "--", marker], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => stopGroup(child, { marker }));
  await once(child.stdout, "data");
  return { child, marker };
}

test("stopping a group ends the app and its helper", posix, async t => {
  const { child } = await family(t, {});
  assert.ok(groupAlive(child.pid));
  await stopGroup(child);
  assert.equal(groupAlive(child.pid), false);
});

test("a group that ignores SIGTERM is killed after the grace period", posix, async t => {
  const { child } = await family(t, { ignore: "SIGTERM" });
  const started = Date.now();
  await stopGroup(child, { graceMs: 200 });
  assert.ok(Date.now() - started >= 200);
  assert.equal(groupAlive(child.pid), false);
});

test("a helper that left the group is found by its marker", { skip: process.platform !== "linux" && "reads /proc" }, async t => {
  const { child, marker } = await family(t, { escape: true });
  assert.equal(markedPids(marker).length, 2);
  await stopGroup(child, { marker });
  assert.deepEqual(markedPids(marker), []);
});

test("a process that never started needs no cleanup", async () => {
  await stopGroup(undefined);
  await stopGroup({ pid: undefined });
});
