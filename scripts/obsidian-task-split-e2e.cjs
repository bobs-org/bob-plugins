#!/usr/bin/env node
// Real Task Split and Bring back through CDP. Includes the LF final-newline
// regression (1d551c94) and the round trip for links to a requirement branch.
// Owned scratch vault/profile. Never opens the live vault.
//
//   node --experimental-websocket scripts/obsidian-task-split-e2e.cjs [-e PATH] [-r REPORT]
//   node scripts/obsidian-task-split-e2e.cjs --self-test
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const roundTrip = require("./obsidian-task-split-round-trip.cjs");

const COMMAND = "bob-navigation-hotkeys:split-bullets-into-tasks";
const ROLLBACK = "Split task anchor could not be resolved; the split was rolled back";
const SOURCE = [
  "- [ ] #task Upgrade Postgres to 17 [created:: 2026-10-20] ^upgrade",
  "  - Ping Alice about the cutover window",
  "  - Write the rollback runbook",
  "    - include pg_dump timing",
  "",
].join("\n");
const GROUPS = ["split", "round-trip"];
const HELP = [
  "Usage: node scripts/obsidian-task-split-e2e.cjs [OPTIONS]",
  "",
  "Verify Task Split and Bring back in an isolated real Obsidian vault through CDP.",
  "Never opens the live vault.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/obsidian/current/app/obsidian)",
  "  -h, --help              Print help",
  "      --only NAME         Run just split or round-trip (needs bob task demote)",
  "  -r, --report PATH       Write the JSON report and round-trip screenshots beside it",
  "  -s, --self-test         Run offline self-tests",
].join("\n");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectBlockIds(doc) {
  return new Set([...String(doc).matchAll(/\s\^([A-Za-z0-9_-]+)\s*$/gm)].map((match) => match[1]));
}

function splitLanded(after, before) {
  if (after === before) return false;
  if (!/^- \[.\] #task Ping Alice about the cutover window/m.test(after)) return false;
  const beforeIds = collectBlockIds(before);
  const afterIds = collectBlockIds(after);
  for (const id of afterIds) {
    if (!beforeIds.has(id)) return true;
  }
  return false;
}

const CASES = [
  {
    name: "lf same-note Task Split lands with a block id",
    doc: SOURCE,
    caret: [1, 2],
    viaCommand: COMMAND,
  },
];

async function runSplitCase(client, entry) {
  await base.setMode(client, false, true);
  await base.closeStrayModals(client);
  await base.setDoc(client, entry.doc, entry.caret);
  await client.evaluate(
    `(async()=>{await window.app.commands.executeCommandById(${JSON.stringify(entry.viaCommand)});return true;})()`,
    20_000,
  );
  const deadline = Date.now() + 15_000;
  let state = null;
  while (Date.now() < deadline) {
    state = await base.readEditor(client);
    const notices = (state && state.notices) || [];
    if (notices.some((text) => String(text).includes(ROLLBACK))) {
      throw new Error("rollback notice: " + JSON.stringify(notices));
    }
    if (state && splitLanded(state.doc, entry.doc)) {
      if (notices.some((text) => String(text).includes(ROLLBACK))) {
        throw new Error("rollback notice after land: " + JSON.stringify(notices));
      }
      return "split landed; new block ids " + [...collectBlockIds(state.doc)].join(",");
    }
    await sleep(200);
  }
  throw new Error(
    "timed out waiting for same-note Task Split; doc=" +
      JSON.stringify(state && state.doc) +
      " notices=" +
      JSON.stringify(state && state.notices),
  );
}

function selfTest() {
  const parsed = base.parseArgs(["--self-test", "--report", "/tmp/bob-task-split-e2e.json"]);
  if (!parsed.selfTest || parsed.report !== "/tmp/bob-task-split-e2e.json") {
    throw new Error("argument parsing failed");
  }
  if (!SOURCE.endsWith("\n")) throw new Error("fixture must end with a final newline");
  if (SOURCE.includes("\r")) throw new Error("fixture must be LF, not CRLF");
  if (!SOURCE.includes("- [ ] #task Upgrade Postgres")) throw new Error("fixture lacks a parent task");
  if (!SOURCE.includes("  - Ping Alice about the cutover window")) {
    throw new Error("fixture lacks a splitable bullet");
  }
  if (CASES.length !== 1 || CASES[0].viaCommand !== COMMAND) {
    throw new Error("split case must run split-bullets-into-tasks");
  }
  if (CASES[0].caret[0] !== 1) throw new Error("caret must sit on the Ping Alice bullet");
  if (splitLanded(SOURCE, SOURCE)) throw new Error("unsplit fixture must not look landed");
  const fakeAfter = [
    "- [ ] #task Upgrade Postgres to 17 [created:: 2026-10-20] ^upgrade",
    "- [ ] #task Ping Alice about the cutover window [created:: 2026-12-16] ^ping-alice-about",
    "  - Write the rollback runbook",
    "    - include pg_dump timing",
    "",
  ].join("\n");
  if (!splitLanded(fakeAfter, SOURCE)) throw new Error("landed fixture must detect the new task and block id");
  const source = fs.readFileSync(__filename, "utf8");
  const harness = fs.readFileSync(path.join(__dirname, "obsidian-task-reqs-e2e.cjs"), "utf8");
  for (const token of [
    "executeCommandById",
    "split-bullets-into-tasks",
    ROLLBACK,
    "runE2e",
    "-e, --executable",
    "-r, --report",
    "-s, --self-test",
    "/snap/bin/obsidian",
  ]) {
    if (!source.includes(token) && !harness.includes(token)) throw new Error("e2e is missing " + token);
  }
  if (!harness.includes("XDG_CONFIG_HOME")) throw new Error("harness must isolate XDG_CONFIG_HOME");
  if (!source.includes("Never opens the live vault")) {
    throw new Error("e2e must declare it never opens the live vault");
  }
  roundTrip.selfTest();
  console.log("offline self-test complete (not an Obsidian pass)");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  if (args.selfTest) {
    selfTest();
    return;
  }
  await base.runE2e(args, {
    defaultGroups: GROUPS,
    ...(!args.only || args.only === "round-trip" ? roundTrip.fixture() : {}),
    groups: {
      split: { cases: CASES, run: runSplitCase },
      "round-trip": { cases: roundTrip.cases, run: roundTrip.run },
    },
  });
}

module.exports = { CASES, COMMAND, GROUPS, ROLLBACK, SOURCE, selfTest, splitLanded };

if (require.main === module) {
  main().catch((error) => {
    console.error((error && error.stack) || error);
    process.exitCode = error && error.exitCode ? error.exitCode : 1;
  });
}
