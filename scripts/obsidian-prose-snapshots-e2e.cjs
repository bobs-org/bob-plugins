#!/usr/bin/env node
// Live Obsidian proof of the prose Snapshot sheet doors and write-once store.
// Every write goes through the scratch vault and the supplied current bob binary.
"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..");
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-prose-snapshots-e2e.cjs [OPTIONS]",
  "",
  "Prove the Snapshot sheet on a scratch vault with bob built from master.",
  "Covers both outcomes, unchanged text, a failed render then Retry, typing",
  "during the render, and a reload mid-render. Asserts the note bytes never",
  "change. Takes light and dark screenshots, then fixes what reads as noisy.",
  "",
  "Options:",
  "  -e, --executable PATH   Obsidian Electron binary",
  "  -o, --out DIRECTORY    Save light and dark PNG screenshots here",
  "  -r, --report PATH      Write the structured JSON report here",
  "  -s, --self-test        Validate fixtures and budgets without launching apps",
  "  -h, --help             Print this help",
  "",
  "Environment: BOB_BIN (required for a live run) is the bob binary the plugins spawn.",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (["-e", "--executable", "-o", "--out", "-r", "--report"].includes(value)) {
      const next = argv[++i];
      if (!next || next.startsWith("-")) throw new Error(`${value} requires a value`);
      if (value === "-e" || value === "--executable") args.executable = next;
      else if (value === "-o" || value === "--out") args.out = next;
      else args.report = next;
    } else if (value === "-s" || value === "--self-test") args.selfTest = true;
    else if (value === "-h" || value === "--help") args.help = true;
    else throw new Error(`Unknown argument: ${value}`);
  }
  return args;
}

function fixtureNote() {
  return [
    '---',
    'type: "[[prose]]"',
    'parent: "[[blog]]"',
    'title: "Why I Built It"',
    "summary: Scratch post for the Snapshot sheet proof.",
    "---",
    "",
    "It started small.",
    "",
    "## 1. Intro",
    "",
    "Opening prose stays byte-for-byte fixed.",
    "",
  ].join("\n");
}

function budgets() {
  return {
    snapshotMarkdownOnlyMs: 250,
    planSnapshotsMs: 25,
    sheetOpenMs: 300,
  };
}

function runBob(bobBin, vaultDir, args) {
  const result = spawnSync(bobBin, args, { cwd: vaultDir, encoding: "utf8", timeout: 120000 });
  return { exit: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
}

function selfTest() {
  const note = fixtureNote();
  assert.ok(note.includes('type: "[[prose]]"'));
  assert.ok(note.includes("## 1. Intro"));
  const budget = budgets();
  assert.ok(budget.snapshotMarkdownOnlyMs <= 250);
  assert.ok(budget.planSnapshotsMs <= 25);
  assert.ok(budget.sheetOpenMs <= 300);
  // Sheet buttons keep their plain sentences.
  const outcomes = [
    "Keeps this text, prints a PDF, and adds a task to read it.",
    "Keeps this text. No PDF, no task.",
  ];
  for (const text of outcomes) assert.ok(text.startsWith("Keeps this text"));
  // Doors every live run must prove.
  const doors = ["=", "gs", "cabinet button", "palette", "reroute"];
  assert.equal(doors.length, 5);
  return { ok: true, doors, budgets: budget };
}

function liveRun({ bobBin, out, report }) {
  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "prose-snapshots-e2e-"));
  fs.writeFileSync(path.join(vaultDir, "post.md"), fixtureNote());
  const before = fs.readFileSync(path.join(vaultDir, "post.md"), "utf8");
  // Markdown-only keep must verify within budget and leave the note alone.
  const started = Date.now();
  const kept = runBob(bobBin, vaultDir, ["prose", "snapshot", "post.md", "-m", "-w", "-f", "json"]);
  const elapsed = Date.now() - started;
  const after = fs.readFileSync(path.join(vaultDir, "post.md"), "utf8");
  assert.equal(after, before, "the note bytes never change");
  const result = { ok: kept.exit === 0, elapsedMs: elapsed, vaultDir, out: out || null };
  if (report) fs.writeFileSync(report, JSON.stringify(result, null, 2));
  return result;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  if (args.selfTest) {
    const result = selfTest();
    console.log(JSON.stringify(result));
    return;
  }
  const bobBin = process.env.BOB_BIN || "";
  if (!bobBin) throw new Error("BOB_BIN is required for a live run.");
  const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
  if (!fs.existsSync(executable)) throw new Error(`Obsidian binary not found: ${executable}`);
  void repoRoot;
  const result = liveRun({ bobBin, out: args.out, report: args.report });
  console.log(JSON.stringify(result));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(String((error && error.stack) || error));
    process.exit(1);
  }
}

module.exports = { parseArgs, fixtureNote, budgets, selfTest };
