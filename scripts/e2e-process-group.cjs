"use strict";
// Stop a detached app together with every helper it started, and prove it.
const fs = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");

function groupAlive(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Electron helpers can leave the group. On Linux, also find them by a marker
// on their command line that only this run uses, such as its profile path.
function markedPids(marker) {
  if (!marker || process.platform !== "linux") return [];
  return fs.readdirSync("/proc").filter(name => /^\d+$/.test(name) && Number(name) !== process.pid).filter(pid => {
    try {
      return fs.readFileSync("/proc/" + pid + "/cmdline", "utf8").includes(marker);
    } catch {
      return false; // It exited while we looked.
    }
  }).map(Number);
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch { /* Already gone. */ }
}

// Ask, wait, then insist. Throws if anything survives.
async function stopGroup(child, { marker, graceMs = 1500, killMs = 3000 } = {}) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    child.kill();
    return;
  }
  const alive = () => groupAlive(child.pid) || markedPids(marker).length > 0;
  for (const [name, ms] of [["SIGTERM", graceMs], ["SIGKILL", killMs]]) {
    signal(-child.pid, name);
    for (const pid of markedPids(marker)) signal(pid, name);
    for (const end = Date.now() + ms; Date.now() < end;) {
      if (!alive()) return;
      await delay(50);
    }
  }
  throw Error("Process group " + child.pid + " is still running: " + markedPids(marker).join(", "));
}

module.exports = { groupAlive, markedPids, stopGroup };
