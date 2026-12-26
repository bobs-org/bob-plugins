#!/usr/bin/env node
// The early sync in a real Obsidian: real keys in a task with `#agent`, a real
// bob, and the vault's Git remote on the other end.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-agent-edit-sync-e2e.cjs
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const shared = require("./obsidian-record-card-e2e.cjs");
const { AREA, keyboard, run } = require("./obsidian-conflicts-e2e-lib.cjs");

const LEDGER = 'app.plugins.plugins["bob-ledger-tools"]';
const GARDEN = AREA("Garden", [
  "- [ ] #task Water the ferns #agent ^ferns",
  "\t- Use",
  "- [/] #task Prune the roses [[agents/2026/run-1|🤖 run-1]] ^roses",
  "- [ ] #task Buy seeds ^seeds",
  "",
].join("\n"));
const AGENT = ["---", "agent: run-1", "run: run-1", "bead: run-1", "origin: dispatch", "state: running", "evidence: 0", "---", ""].join("\n");

function seed(files) {
  const { at, git, write } = files;
  const bob = at("bob");
  const log = at("syncs.log");
  // bob, with a line for each sync that Obsidian starts.
  fs.writeFileSync(bob, `#!/bin/sh\n[ "$*" = "vault-sync -q" ] && date +%s%3N >> '${log}'\nexec '${process.env.BOB_BIN}' "$@"\n`, { mode: 0o755 });
  fs.appendFileSync(at("home/.config/bob/config.yml"), `stats:\n  bob_path: ${bob}\n`);
  write("vault", "garden.md", GARDEN);
  write("vault", "shed.md", AREA("Shed", "- [ ] #task Paint the door #agent ^door\n"));
  write("vault", "agents/2026/run-1.md", AGENT);
  files.push("vault");
  files.starts = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map(Number) : []);
  files.pushed = (note) => git("origin.git", "show", `master:${note}`);
}

async function scenarios(client, files) {
  const { keys } = keyboard(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const typeAt = async (words, text) => {
    await client.evaluate(`(() => {
      const { editor } = app.workspace.activeLeaf.view;
      const line = editor.getValue().split("\\n").findIndex((text) => text.includes(${JSON.stringify(words)}));
      editor.setCursor({ line, ch: 0 }); editor.focus(); return line;
    })()`);
    await keys("A");
    for (const key of text) { await keys(key); await shared.sleep(250); }
    await keys("Escape");
    return Date.now();
  };
  const arrives = async (note, text, from) => {
    while (!files.pushed(note).includes(text)) {
      assert.ok(Date.now() - from < 20000, `${text} did not reach the remote`);
      await shared.sleep(50);
    }
    return Date.now() - from;
  };

  const opened = await shared.openNote(client, "garden.md");
  assert.ok(opened.ok, JSON.stringify(opened));
  await shared.sleep(1000);
  await typeAt("Buy seeds", " and soil");
  await shared.sleep(9000);
  assert.deepEqual(files.starts(), [], "an edit of another task started a sync");
  pass("an edit of another task in the same note starts nothing");

  const words = " rain water, never the hose";
  const typed = await typeAt("- Use", words);
  const took = await arrives("garden.md", `- Use${words}`, typed);
  assert.equal(files.starts().length, 1);
  const quiet = files.starts()[0] - typed;
  assert.ok(quiet >= 4500 && quiet <= 8000, `the sync started ${quiet} ms after the last key`);
  pass(`one sync, ${quiet} ms after the last key; the text was on the remote after ${took} ms`);

  // A command writes to a note that is not open.
  const before = files.starts().length;
  const written = Date.now();
  await client.evaluate('app.vault.process(app.vault.getAbstractFileByPath("shed.md"), (text) => text.replace("Paint", "Sand")).then(() => true)');
  await arrives("shed.md", "Sand the door", written);
  assert.equal(files.starts().length, before + 1);
  pass("a write to a note that is not open counts too");

  await client.evaluate('(app.setting.open(), app.setting.openTabById("bob-ledger-tools"), true)');
  // Obsidian may show its settings in a window of their own.
  const row = `Array.from(app.setting.activeTab?.containerEl.querySelectorAll(".setting-item") || [])
    .find((el) => el.textContent.startsWith("Sync agent tasks after edits"))`;
  await shared.waitFor(client, `Boolean(${row})`, Boolean, "the setting", 8000);
  assert.equal(await client.evaluate(`${row}.querySelector(".checkbox-container").classList.contains("is-enabled")`), true);
  await client.evaluate(`${row}.querySelector(".checkbox-container").click()`);
  await shared.waitFor(client, `${LEDGER}.loadData().then((data) => data.syncAgentTaskEdits)`, (value) => value === false, "the stored setting", 8000);
  await client.evaluate("app.setting.close()");
  await typeAt("Prune the roses", " x");
  await shared.sleep(9000);
  assert.equal(files.starts().length, before + 1, "a sync started with the setting off");
  pass("with the setting off, nothing starts");
}

run({
  plugins: ["bob-ledger-tools"], seed, scenarios,
  look: `(${LEDGER}?.agentEditSync ? { ...${LEDGER}.agentEditSync, tasks: Array.from(${LEDGER}.agentEditSync.tasks) } : null)`,
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
