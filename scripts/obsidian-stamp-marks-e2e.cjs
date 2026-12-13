#!/usr/bin/env node
// Real-Obsidian CDP verification of note stamp shorthands
// (datetime_shorthands) in an owned scratch vault/profile. Never opens the
// live vault.
"use strict";

const base = require("./obsidian-task-reqs-e2e.cjs");
const look = require("./obsidian-stamp-marks-look-e2e.cjs");
const fs = require("node:fs");
const path = require("node:path");

const GROUPS = ["look"];
const HELP = [
  "Usage: node scripts/obsidian-stamp-marks-e2e.cjs [OPTIONS]",
  "",
  "Verify note stamp shorthands in an isolated real Obsidian vault through CDP.",
  "Never opens the live vault.",
  "",
  "  -e, --executable PATH   Obsidian executable (default: /snap/bin/obsidian)",
  "  -h, --help              Print help",
  "      --only NAME         Run only a named group (" + GROUPS.join(", ") + ")",
  "  -r, --report PATH       Write the structured JSON report",
  "  -s, --self-test         Run offline self-tests",
].join("\n");

function selfTest() {
  const parsed = base.parseArgs(["--self-test", "--only", "look"]);
  if (!parsed.selfTest || parsed.only !== "look") throw new Error("argument parsing failed");
  if (look.CASES.length !== 4) throw new Error("look matrix must cover light/dark and live/reading");
  for (const needle of [
    "loose note stamped today",
    "agent-signed drawer note",
    "stamped requirement",
    "SCHEDULE LOG",
    "WORK LOG",
    "ROTTEN LOG",
    "REOPEN LOG",
    "CANCEL LOG",
  ]) {
    if (!look.SOURCE.includes(needle)) throw new Error("stamp fixture lacks " + needle);
  }
  const source = fs.readFileSync(__filename, "utf8");
  const lookSource = fs.readFileSync(path.join(__dirname, "obsidian-stamp-marks-look-e2e.cjs"), "utf8");
  for (const token of ["Page.captureScreenshot", "toggleDateMarks", "runE2e", "stamp marks", "data-label", "4.5"]) {
    if (!source.includes(token) && !lookSource.includes(token)) throw new Error("e2e is missing " + token);
  }
  console.log("offline self-test complete (not an Obsidian pass)");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.selfTest) { selfTest(); return; }
  if (args.only && !GROUPS.includes(args.only)) throw new Error("--only must be one of " + GROUPS.join(", "));
  await base.runE2e(args, {
    defaultGroups: GROUPS,
    groups: {
      look: {
        cases: look.CASES,
        run: (client, entry) => look.run(client, entry, {
          setDoc: base.setDoc,
          setMode: base.setMode,
          waitFor: base.waitFor,
          args,
        }),
      },
    },
  });
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
