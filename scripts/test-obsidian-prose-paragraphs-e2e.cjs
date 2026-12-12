"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const e2e = require("./obsidian-prose-paragraphs-e2e.cjs");

test("prose paragraph real-Obsidian runner passes its offline self-test", () => {
  assert.deepEqual(e2e.parseArgs(["--self-test"]), {
    executable: null, out: null, report: null, keep: false, selfTest: true, help: false,
  });
  assert.throws(() => e2e.parseArgs(["--unknown"]), /Unknown argument/);
  const result = spawnSync(process.execPath, [path.join(__dirname, "obsidian-prose-paragraphs-e2e.cjs"), "--self-test"], {
    encoding: "utf8", timeout: 20_000,
  });
  assert.equal(result.status, 0, (result.stdout || "") + "\n" + (result.stderr || ""));
  assert.match(String(result.stdout || ""), /offline self-test complete/);
  assert.doesNotMatch(String(result.stdout || ""), /E2E PASS/);
});

