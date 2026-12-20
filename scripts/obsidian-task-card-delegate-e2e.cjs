#!/usr/bin/env node
// Real Obsidian, isolated scratch vault/profile. Never opens the live vault.
// Only the opt-in config and the preview subprocess are stubbed.
// node scripts/obsidian-task-card-delegate-e2e.cjs [-e PATH] [-r REPORT]
"use strict";

const assert = require("node:assert/strict");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { key, waitFor, readEditor } = base;
const task = "- [ ] #task Compare parsers ^parser";
const armed = task.replace(" ^", " #agent ^");
const link = "\n\t- 🪢 **LINKS:** [[#^b]]";
const req = "\n\t- [ ] Keep comments\n- [ ] #task Sibling ^b";
const block = (body) => "\n\t```sase\n\t" + body + "\n\t```";
const plan = "+dev %m:fast #plan\n\tKeep the prose";
const research = plan.replace("#plan", "#research_swarm");
const cases = [
  { name: "Edit inserts a Zone 3 skeleton and focuses it", input: task + link + req, action: "e",
    output: task + link + block("") + req, cursor: [3, 1] },
  { name: "Edit focuses the existing payload", input: task + block(plan), mode: "plan", action: "e",
    output: task + block(plan), cursor: [2, 1] },
  { name: "Plan replaces the legacy tag and adds a recipe in one undo",
    input: task.replace(" ^", " #agent_research ^") + link + req, action: "2",
    output: armed + link + block("#plan") + req },
  { name: "Research requires review and Tags g disarms without touching the recipe",
    input: task + block(plan) + req, action: "3", mode: "plan", review: true,
    output: armed + block(research) + req },
];

async function openCard(client, stage) {
  await client.evaluate('window.app.commands.executeCommandById("bob-navigation-hotkeys:set-bullet-property")');
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent',
    (title) => title?.includes("Compare parsers"), "Task Card");
  await key(client, stage);
}

async function run(client, entry) {
  await base.closeStrayModals(client);
  await base.setMode(client, false, true);
  await base.setDoc(client, entry.input, [0, 12]);
  const allowed = { allowed: true, visibility: "private" };
  const preview = {
    schema_version: 1, ok: true, route: { project: "dev" }, visibility: "private",
    modes: { direct: allowed, plan: allowed, research: allowed },
    sase_block: { present: Boolean(entry.mode), mode: entry.mode || "direct" },
  };
  await client.evaluate(`(() => {
    const nav = window.app.plugins.plugins["bob-navigation-hotkeys"];
    nav.taskCardDelegateTestOptions = {
      configPath: "/synthetic/delegate.yml",
      fsModule: {
        statSync: () => ({mtimeMs: 1, size: 30}),
        readFileSync: () => "agent_card:\\n  delegate: true\\n"
      },
      saseBin: "fixture-sase",
      execFile: (_cmd, _args, _opts, cb) => cb(null, JSON.stringify(${JSON.stringify(preview)}), "")
    };
    return true;
  })()`);
  await openCard(client, "d");
  await waitFor(client, 'document.querySelector(".bob-task-card-delegate-banner")?.textContent',
    (text) => text?.includes("Private stores") && text.includes("Edit sase block") &&
      (!entry.mode || text.includes("Current recipe · " + entry.mode)), "Delegate preview");
  await key(client, entry.action);
  if (entry.review) {
    await waitFor(client, 'Array.from(document.querySelectorAll(".bob-task-card-delegate-recipe"), el => el.textContent)',
      (bodies) => bodies.length === 2 && bodies[0] === plan.replace("\t", "") &&
        bodies[1] === research.replace("\t", ""), "Before and After");
    assert.equal((await readEditor(client)).doc, entry.input);
    await key(client, "Enter");
  }
  await base.waitForGone(client, ".bob-cnp-modal", "Delegate");
  const result = await readEditor(client);
  assert.equal(result.doc, entry.output, "Delegate output " + JSON.stringify(result));
  if (entry.cursor) {
    assert.deepEqual(result.caret, entry.cursor);
    assert.ok(await client.evaluate('document.activeElement?.classList.contains("cm-content")'));
  }
  if (entry.review) {
    await openCard(client, "g");
    await key(client, "g");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "Tags");
    assert.equal((await readEditor(client)).doc, task + block(research) + req);
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, entry.output, "Undo Tags only");
  }
  if (entry.output !== entry.input) {
    await key(client, { key: "z", modifiers: base.CTRL });
    assert.equal((await readEditor(client)).doc, entry.input);
  }
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log("Usage: node scripts/obsidian-task-card-delegate-e2e.cjs [-e PATH] [-r REPORT]");
  if (args.selfTest) return base.selfTest();
  await base.runE2e(args, { defaultGroups: ["delegate"], groups: { delegate: { cases, run } } });
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = error.exitCode || 1;
});
