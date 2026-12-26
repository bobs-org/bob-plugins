#!/usr/bin/env node
// Offline self-test for the real-Obsidian task text keys e2e, and a check that
// its marked fixture agrees with the plugin's own span finder.
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { helpers } = require("./task-status-cycler-harness.cjs");
const { ROWS } = require("./obsidian-task-text-keys-e2e.cjs");

test("obsidian-task-text-keys-e2e --self-test", () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, "obsidian-task-text-keys-e2e.cjs"), "--self-test"],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(result.status, 0, (result.stdout || "") + "\n" + (result.stderr || ""));
  assert.match(String(result.stdout || ""), /offline self-test complete/);
});

test("the marked rows are the spans the plugin finds", () => {
  for (const { line, start, end, words } of ROWS) {
    if (words) assert.deepEqual(helpers.cyclerTextSpan(line), { start, end }, line);
  }
});
