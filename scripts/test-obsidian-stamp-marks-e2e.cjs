"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const look = require("./obsidian-stamp-marks-look-e2e.cjs");

test("stamp marks Obsidian e2e has an offline scenario contract", () => {
  const result = spawnSync(process.execPath, [
    path.join(__dirname, "obsidian-stamp-marks-e2e.cjs"),
    "--self-test",
  ], { encoding: "utf8", timeout: 20_000 });
  assert.equal(result.status, 0, (result.stdout || "") + "\n" + (result.stderr || ""));
  assert.match(String(result.stdout || ""), /offline self-test complete/);
  assert.equal(look.CASES.length, 4);
  assert.ok(look.SOURCE.includes("SCHEDULE LOG"));
  assert.ok(look.SOURCE.includes("agent-signed drawer note"));
  assert.ok(look.SOURCE.includes("stamped requirement"));
});
