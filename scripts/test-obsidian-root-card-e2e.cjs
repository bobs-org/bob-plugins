#!/usr/bin/env node
// Offline self-test for the Root Card real-Obsidian e2e (bob-cli-t6.6).
// Never launches Obsidian.
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const lib = require("./obsidian-root-card-e2e-lib.cjs");

test("obsidian-root-card-e2e --self-test", () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, "obsidian-root-card-e2e.cjs"), "--self-test"],
    { encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(result.status, 0, `${result.stdout || ""}\n${result.stderr || ""}`);
  assert.match(String(result.stdout || ""), /offline self-test complete/);
  assert.match(String(result.stdout || ""), /no Obsidian launched/);
});

test("root-card fixtures cover default and life vault-root writes, namesakes, branches, and period chain", () => {
  lib.selfTest();
  const notes = lib.fixtureNotes();
  assert.match(notes[lib.PATHS.root], /Bugyi/);
  assert.match(notes[lib.PATHS.legacyOrg], /parent: "\[\[root\]\]"/);
  assert.match(notes[lib.PATHS.stray], /# Stray/);
  assert.doesNotMatch(notes[lib.PATHS.stray], /^summary:/m);
  assert.ok(notes[lib.PATHS.namesake]);
  assert.ok(!Object.prototype.hasOwnProperty.call(notes, "2026/2026-W49.md"));
  assert.equal(lib.AREA_HUES.length, 6);

  const lifePaths = lib.pathsFor("life");
  const lifeNotes = lib.fixtureNotes("life");
  assert.equal(lifePaths.root, "life.md");
  assert.equal(lifePaths.decoyRoot, "root.md");
  assert.equal(lifePaths.nestedRoot, "sub/life.md");
  assert.match(lifeNotes[lifePaths.root], /Bugyi/);
  assert.match(lifeNotes[lifePaths.legacyOrg], /parent: "\[\[life\]\]"/);
  assert.match(lifeNotes[lifePaths.allTime], /\[\[life\|↑ life\]\]/);
  const lifeReport = lib.warmAreasReportFor("life");
  assert.equal(lifeReport.root.path, "life.md");
  assert.equal(lifeReport.catalogs[0].path, "life.md");
  assert.equal(lifeReport.catalogs[0].host, "life");
});

test("screenshot inventory covers cold/warm Root Card plus Area and Bank comparators", () => {
  const needed = lib.screenshotNeeds();
  assert.equal(needed.length, 32);
  assert.ok(needed.includes("root-cold-live-light-wide"));
  assert.ok(needed.includes("root-warm-reading-dark-narrow"));
  assert.ok(needed.includes("area-live-light-wide"));
  assert.ok(needed.includes("bank-reading-dark-narrow"));
});

test("required checks cover takeover, identity, data, cabinets, navigation, native, capability, passive", () => {
  for (const name of [
    "root-live-takeover", "namesake-never-mounts", "typed-root-still-root",
    "warm-areas-and-ring", "cold-no-areas-neutral-ring", "missing-week-dashed",
    "midnight-today-chip", "branches-lists-children", "open-vault-root-command",
    "at-root-notice", "source-native", "pending-capability-native", "bytes-unchanged",
  ]) assert.ok(lib.REQUIRED_CHECKS.includes(name), name);
});
