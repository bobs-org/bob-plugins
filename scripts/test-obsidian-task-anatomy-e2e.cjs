"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const look = require("./obsidian-task-anatomy-look-e2e.cjs");

test("task anatomy Obsidian e2e has an offline scenario contract", () => {
  const result = spawnSync(process.execPath, [
    path.join(__dirname, "obsidian-task-anatomy-e2e.cjs"),
    "--self-test",
  ], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, (result.stdout || "") + "\n" + (result.stderr || ""));
  assert.match(String(result.stdout || ""), /offline self-test complete/);
  assert.equal(look.CASES.length, 4);
  assert.ok(look.SOURCE.includes("SCHEDULE LOG"));
  assert.ok(look.SOURCE.includes("REOPEN LOG"));
  assert.ok(look.SOURCE.includes("Ordinary note stays dotted"));
  assert.ok(look.SOURCE.includes("LINKED FROM"));
  assert.ok(look.SOURCE.includes("\t```sase"));
  assert.ok(look.SOURCE.includes("  - ~~~sase"));
  for (const status of ["?", "/", "*", "x"]) {
    assert.ok(look.AGENT_SOURCE.includes("- [" + status + "] #task "));
  }
  assert.equal(typeof look.runAgent, "function");
  assert.ok(look.SOURCE.includes("🅰️ **ANSWER:**"));
  assert.equal(typeof look.runQuestion, "function");
  for (const status of [" ", "x", "-"]) {
    assert.ok(look.QUESTION_SOURCE.includes("- [" + status + "] #task "));
  }
  assert.equal(look.SCREENSHOT_CASES.length, 4);
  assert.ok(look.SCREENSHOT_SOURCE.includes("Rank each task link with a number starting at 1!"));
});
