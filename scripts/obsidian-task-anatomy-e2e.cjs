#!/usr/bin/env node
// Real-Obsidian CDP verification of task anatomy marks (answer, warning, log, link,
// and wire glyphs, the relation wrap fix, the ANSWERED pill, and the reference
// screenshot task) in an owned scratch vault/profile. Never opens the live vault.
"use strict";

const base = require("./obsidian-task-reqs-e2e.cjs");
const look = require("./obsidian-task-anatomy-look-e2e.cjs");
const fs = require("node:fs");
const path = require("node:path");

const GROUPS = ["look", "question", "screenshot", "agent"];
const HELP = [
  "Usage: node scripts/obsidian-task-anatomy-e2e.cjs [OPTIONS]",
  "",
  "Verify task-anatomy marks in an isolated real Obsidian vault through CDP.",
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
  if (look.SCREENSHOT_CASES.length !== 4) throw new Error("screenshot matrix must cover light/dark and live/reading");
  if (!look.SOURCE.includes("**REOPEN LOG**") || !look.SOURCE.includes("✉️ Mail thread")) {
    throw new Error("all-roles fixture lacks a managed log or Gmail wire row");
  }
  if (!look.SOURCE.includes("🅰️ **ANSWER:**") || !look.QUESTION_SOURCE.includes("[type:: QUESTION]")) {
    throw new Error("the fixtures lack an answer or a question");
  }
  if (!look.SOURCE.includes("- ⚠️ AGENT:")) throw new Error("all-roles fixture lacks one of Bob's warnings");
  for (const label of ["DEPENDS ON:", "LINKS:", "BLOCKS:", "LINKED FROM:", "MOVED:", "Sub-projects:"]) {
    if (!look.SOURCE.includes("**" + label + "**")) throw new Error("all-roles fixture lacks the " + label + " link row");
  }
  if (!look.SCREENSHOT_SOURCE.includes("^ranked-task-links") || look.SCREENSHOT_TASK.length !== 14) {
    throw new Error("screenshot fixture is not the reference task verbatim");
  }
  const source = fs.readFileSync(__filename, "utf8");
  const lookSource = fs.readFileSync(path.join(__dirname, "obsidian-task-anatomy-look-e2e.cjs"), "utf8");
  for (const token of ["Page.captureScreenshot", "toggleTaskAnatomyMarks", "runE2e", "task anatomy", "runScreenshot", "before", "after"]) {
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
    configLines: look.QUESTION_CONFIG,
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
      question: {
        cases: look.CASES.map(({ theme, mode }) => ({ name: "question " + theme + " " + mode, theme, mode })),
        run: (client, entry) => look.runQuestion(client, entry, {
          setDoc: base.setDoc, setMode: base.setMode, waitFor: base.waitFor, args,
        }),
      },
      agent: {
        cases: look.CASES.map(({ theme, mode }) => ({ name: "agent capsule " + theme + " " + mode, theme, mode })),
        run: (client, entry) => look.runAgent(client, entry, {
          setDoc: base.setDoc, setMode: base.setMode, waitFor: base.waitFor, args,
        }),
      },
      screenshot: {
        cases: look.SCREENSHOT_CASES,
        run: (client, entry) => look.runScreenshot(client, entry, {
          setDoc: base.setDoc,
          setMode: base.setMode,
          waitFor: base.waitFor,
          args,
        }),
      },
    },
  });
}

module.exports = { GROUPS, selfTest };

if (require.main === module) {
  main().catch((error) => {
    console.error((error && error.stack) || error);
    process.exitCode = error && error.exitCode ? error.exitCode : 1;
  });
}
