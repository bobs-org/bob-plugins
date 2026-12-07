"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const runner = require("./obsidian-ref-reparent-picker-look-e2e.cjs");

test("look fixtures seed a rooted vault with overflow candidates and a library ref", () => {
  const notes = runner.fixtureNotes();
  assert.ok(Object.hasOwn(notes, runner.REF_NOTE));
  assert.match(notes[runner.REF_NOTE], /parent:\s*["']?\[\[bob\]\]/);
  assert.match(notes["inbox.md"], /\[\[inbox\]\]/);
  assert.match(notes["reading.md"], /parent:\s*"\[\[root\]\]"/);
  assert.match(notes["bob_git.md"], /parent:\s*"\[\[bob\]\]"/);
  assert.equal(Object.keys(notes).filter((name) => /^look_home_\d+\.md$/.test(name)).length, runner.EXTRA_PROJECTS);
  const hues = runner.hueMap();
  assert.equal(hues["reading.md"], "blue");
  assert.equal(hues["bob.md"], "green");
});

test("the look probe and stylesheet contract cover the restyled picker", () => {
  runner.stylesheetContract(fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8"));
  assert.match(runner.lookExpression(), /bob-parent-row-kind/);
  assert.match(runner.lookExpression(), /bob-parent-row-hue/);
  assert.match(runner.lookExpression(), /headingCount/);
});

test("offline self-test runs without launching Obsidian", () => {
  runner.selfTest();
  const result = spawnSync(process.execPath, [path.join(__dirname, "obsidian-ref-reparent-picker-look-e2e.cjs"), "--self-test"], {
    encoding: "utf8", timeout: 10_000,
  });
  assert.equal(result.status, 0, (result.stdout || "") + "\n" + (result.stderr || ""));
  assert.match(String(result.stdout || ""), /no Obsidian launched/);
});

test("runner arguments reject missing values and unknown options", () => {
  assert.equal(runner.parseArgs(["--self-test", "--out", "/tmp/ref-reparent-look"]).selfTest, true);
  assert.throws(() => runner.parseArgs(["--out"]), /requires/);
  assert.throws(() => runner.parseArgs(["--unknown"]), /Unknown argument/);
});
