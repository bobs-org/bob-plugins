#!/usr/bin/env node
// `d` on the Agent Card and Run again on the Task Card, in a real, scratch Obsidian
// with a real debug bob: every run is claimed, returned and filed by bob itself, and
// the vault's files are compared before and after. Never opens the live vault.
// `sase` is a stand-in that answers `sase bob preview` from the saved note.
//   BOB_AGENT_LOG_BOB=<bob-cli>/target/debug/bob \
//     node --experimental-websocket scripts/obsidian-agent-run-log-e2e.cjs [-e PATH] [-r REPORT]
"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const base = require("./obsidian-task-reqs-e2e.cjs");
const { CONFIG, MACHINES, fence } = require("./task-card-agent-harness.cjs");
const { key, waitFor, closeStrayModals } = base;

const HELP = [
  "Usage: BOB_AGENT_LOG_BOB=PATH node --experimental-websocket scripts/obsidian-agent-run-log-e2e.cjs [OPTIONS]",
  "",
  "Log finished runs from the Agent Card and with Run again, in an isolated real",
  "Obsidian vault with the real bob that BOB_AGENT_LOG_BOB names.",
  "",
  "  -e, --executable PATH   Obsidian executable",
  "  -h, --help              Print help",
  "  -r, --report PATH       Write the JSON report",
].join("\n");

const CARD = ".bob-agent-card-modal";
const STAGE = ".bob-task-card-agent";
const QUESTION = ".bob-agent-run-log-question";
const TASK = "- [ ] #task Compare parsers ^parser";
const OLD = "#plan Compare speed";
const DRAFT = "#plan Compare memory";
const REST = "\n\t- Keep the old names\n- [ ] #task Sibling ^sibling\n\nBelow\n";
const js = JSON.stringify;

// --- The vault and its bob ------------------------------------------------------

let tools = null;

function installTools(bob) {
  tools = fs.mkdtempSync(path.join(os.tmpdir(), "bob-run-log-tools-"));
  fs.symlinkSync(bob, path.join(tools, "bob"));
  fs.writeFileSync(path.join(tools, "sase"), `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args.slice(0, 3).join(" ") !== "bob preview --task") process.exit(2);
const { previewReport } = require(${js(path.join(__dirname, "task-card-agent-harness.cjs"))});
const [note, id] = args[3].split("#^");
const contents = fs.readFileSync(path.join(process.env.BOB_DIR, note), "utf8");
console.log(JSON.stringify(previewReport(contents, contents.split("\\n").findIndex((line) => line.endsWith(" ^" + id)))));
`, { mode: 0o755 });
  // Obsidian gets this PATH and this host name. Both name only what is in the sandbox.
  process.env.PATH = tools + path.delimiter + process.env.PATH;
  process.env.HOSTNAME = "athena";
}

// The same bob on the same files as the one that Obsidian starts.
function bob(vault, ...args) {
  const root = path.dirname(vault);
  const env = {
    PATH: "/usr/bin:/bin", HOME: root, HOSTNAME: "athena", LANG: "C.UTF-8", BOB_DIR: vault,
    XDG_CONFIG_HOME: path.join(root, "xdg"), XDG_STATE_HOME: path.join(root, "state"),
    BOB_VAULT_SYNC_LOCK_FILE: path.join(root, "lock"), BOB_VAULT_SYNC_STATE_FILE: path.join(root, "sync.json"),
  };
  const reply = JSON.parse(execFileSync(path.join(tools, "bob"), ["agents", ...args, "-f", "json"], { env, encoding: "utf8" }));
  assert.ok(reply.ok, js(reply));
  return reply;
}

function files(vault) {
  const found = {};
  for (const name of fs.readdirSync(vault, { recursive: true })) {
    if (name.endsWith(".md") && !name.startsWith(".")) found[name] = fs.readFileSync(path.join(vault, name), "utf8");
  }
  return found;
}

const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .filter((name) => before[name] !== after[name]).sort();

// `d` presses and their stamps differ from run to run.
const timeless = (text) => text.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/g, "NOW");

let count = 0;

// A run that bob claimed on `note`, and what became of it. It returns its agent.
function runOnce(vault, note, state) {
  count += 1;
  const agent = `demo-${count}`;
  const own = ["-a", agent, "--run", `request-${count}`, "--request", `request-${count}`, "--origin", "dispatch"];
  bob(vault, "bind", "--task", `${note}#^parser`, ...own, "--state", "claimed",
    "--bead", agent, "--project", "dev", "--mode", "plan", "--visibility", "private");
  const at = new Date().toISOString();
  bob(vault, "update", ...own, "--state", "running", "--launched-at", at);
  const facts = { review: ["--outcome", "done", "--summary", "The new parser is faster", "--verify", "Run the benchmark"],
    failed: ["--reason", "Tests failed"], needs_you: [] }[state];
  bob(vault, "update", ...own, "--state", state, ...facts);
  return agent;
}

// --- Obsidian --------------------------------------------------------------------

// Writes `contents`, runs the task once, and opens the note with the caret on the task.
// `edit` is what the reader changes in the note while the run is at work.
async function open(client, { vault }, { state, edit = (text) => text, input = TASK + fence(OLD) + REST, panes = 1 }) {
  await closeStrayModals(client);
  await client.evaluate('document.querySelectorAll(".notice").forEach((el) => el.remove())');
  const note = `runs-${count + 1}.md`;
  fs.writeFileSync(path.join(vault, note), input);
  const agent = runOnce(vault, note, state);
  const text = edit(fs.readFileSync(path.join(vault, note), "utf8"));
  fs.writeFileSync(path.join(vault, note), text);
  await reopen(client, { note, agent, text, panes, state });
  return { note, agent, text };
}

async function reopen(client, { note, agent, text, panes = 1, state }) {
  const agentPath = `agents/${new Date().getFullYear()}/${agent}.md`;
  await waitFor(client, `(() => {
    const at = (path) => window.app.vault.getAbstractFileByPath(path);
    const run = at(${js(agentPath)});
    return Boolean(at(${js(note)})) && run ? window.app.metadataCache.getFileCache(run)?.frontmatter?.state : null;
  })()`, (found) => found === state, "the note and its agent in Obsidian");
  await client.evaluate(`(async () => {
    const { vault, workspace } = window.app;
    const [first, ...others] = workspace.getLeavesOfType("markdown");
    for (const leaf of others) leaf.detach();
    const file = vault.getAbstractFileByPath(${js(note)});
    const shown = { state: { mode: "source", source: false } };
    await first.openFile(file, shown);
    for (let i = 1; i < ${panes}; i += 1) await workspace.createLeafBySplit(first).openFile(file, shown);
    workspace.setActiveLeaf(first, { focus: true });
    first.view.editor.setCursor({ line: 0, ch: 12 });
    first.view.editor.focus();
  })()`);
  await waitFor(client, "window.app.workspace.activeLeaf.view.editor.getValue()", (shown) => shown === text, "the note on screen");
}

const VIEW = `(() => {
  const leaves = window.app.workspace.getLeavesOfType("markdown").map(({ view }) => view);
  const { editor } = window.app.workspace.activeLeaf.view;
  return {
    docs: leaves.map((one) => one.editor.getValue()),
    shown: leaves.map((one) => one.editor.cm.contentDOM.textContent),
    line: editor.getCursor().line,
  };
})()`;
const view = (client) => client.evaluate(VIEW);
const waitForView = (client, holds, what) => waitFor(client, VIEW, holds, what);

const command = (client, id) => client.evaluate(`window.app.commands.executeCommandById(${js(id)})`);
const cardText = (client) => client.evaluate(`document.querySelector("${CARD}")?.textContent || ""`);

async function openCard(client, wanted) {
  await command(client, "bob-ledger-tools:open-agent-card");
  return waitFor(client, `document.querySelector("${CARD} .bob-agent-card-actions")?.textContent || ""`,
    (text) => wanted.test(text), `Agent Card with ${wanted}`);
}

const notice = (client, text) => waitFor(client,
  'Array.from(document.querySelectorAll(".notice")).map((el) => el.textContent)', (texts) => texts.includes(text), `notice "${text}"`);

// The file has the entry, and every editor shows the file.
async function settled(client, vault, note, panes = 1) {
  const disk = await waitFor(client, `(async () => {
    const text = await window.app.vault.adapter.read(${js(note)});
    const views = window.app.workspace.getLeavesOfType("markdown").map(({ view }) => view.editor.getValue());
    return views.length === ${panes} && views.every((doc) => doc === text) ? text : null;
  })()`, (text) => /AGENT LOG/.test(text || ""), "the log in the file and in every editor");
  assert.equal(disk, fs.readFileSync(path.join(vault, note), "utf8"));
  return disk;
}

const entry = (agent, result, recipe) => {
  const facts = result === "✓ Done"
    ? { tail: " · The new parser is faster", rows: "\n\t\t\t- **Check:** Run the benchmark" }
    : { tail: result === "✕ Failed" ? " · Tests failed" : "", rows: "" };
  return `\n\t\t- *NOW* — ${result} · [[agents/${new Date().getFullYear()}/${agent}|${agent}]]${facts.tail}${facts.rows}` +
    `\n\t\t\t- **Run:** Plan · <1m\n\t\t\t\`\`\`sase\n\t\t\t${recipe}\n\t\t\t\`\`\``;
};
const LOG = "\n\t- 🤖 **AGENT LOG**";
// The task's own rows, with the Work Log that the claims of these runs left.
const kept = (...agents) => "\n\t- Keep the old names\n\t- 🛠️ **WORK LOG**" +
  agents.map((agent) => `\n\t\t- *NOW* — 🤖 ${agent} picked up`).join("");
// A claim takes the task's status to In Progress, and d leaves it there.
const filed = (recipe, agents, entries) => `${TASK.replace("[ ]", "[/]")}${recipe}${kept(...agents)}${LOG}${entries}`;

// What is on disk has to be the task as `filed` says it, and then the untouched rest.
function assertNote(disk, task, rest = REST.slice(REST.indexOf("\n- ["))) {
  assert.equal(timeless(disk).replace(/\*\*Run:\*\*[^\n]*/g, "**Run:** Plan · <1m"), task + rest);
}

const agentFile = (agent) => `agents/${new Date().getFullYear()}/${agent}.md`;

// --- Cases -----------------------------------------------------------------------

const cases = [
  { name: "d saves unsaved text in two panes, logs the run, folds the log and keeps the cursor", async run(client, { vault }) {
    const { note, agent, text } = await open(client, { vault }, { state: "review", panes: 2 });
    await openCard(client, /Log run/);
    const before = files(vault);
    // Typed a moment ago, so Obsidian has not saved it yet.
    await client.evaluate(`(() => {
      const { editor } = window.app.workspace.activeLeaf.view;
      const line = editor.getValue().split("\\n").indexOf("Below");
      editor.replaceRange("Below, and typed just now", { line, ch: 0 }, { line, ch: 5 });
    })()`);
    assert.equal(fs.readFileSync(path.join(vault, note), "utf8"), text, "the text is not on disk yet");
    await key(client, "d");
    await notice(client, "Logged. The recipe moved to the Agent Log.");
    const disk = await settled(client, vault, note, 2);
    assertNote(disk, filed("", [agent], entry(agent, "✓ Done", OLD)), "\n- [ ] #task Sibling ^sibling\n\nBelow, and typed just now\n");
    assert.deepEqual(changed(before, files(vault)), [agentFile(agent), note], "nothing else changed");
    // The editors have the new text a moment before the log in them is folded.
    const { shown } = await waitForView(client,
      (now) => now.shown.every((pane) => !/Run the benchmark/.test(pane)) && now.line === 0, "the folded log and the cursor on the task");
    for (const pane of shown) assert.match(pane, /AGENT LOG/);
    // The card stays, with the real result and nothing left to do.
    const card = await waitFor(client, `document.querySelector("${CARD}")?.textContent || ""`, (body) => /Logged \d/.test(body), "the logged card");
    assert.match(card, /Done/);
    assert.match(card, /stopping on athena/);
    const actions = await client.evaluate(`[...document.querySelectorAll("${CARD} .bob-agent-card-action-label")].map((el) => el.textContent)`);
    assert.deepEqual(actions, ["Open note", "Close"]);
    // An autosave that was still due must not bring the old text back.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    assert.equal(fs.readFileSync(path.join(vault, note), "utf8"), disk);
  } },
  { name: "d keeps a recipe that was changed meanwhile, and a log that was open stays open", async run(client, { vault }) {
    const first = await open(client, { vault }, { state: "failed" });
    bob(vault, "drop", "-a", first.agent, "--log", "--keep-recipe");
    const agent = runOnce(vault, first.note, "review");
    const file = path.join(vault, first.note);
    // The first of the two is the task's own.
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(OLD, DRAFT));
    const text = fs.readFileSync(file, "utf8");
    await reopen(client, { note: first.note, agent, text, state: "review" });
    assert.match((await view(client)).shown[0], /Tests failed/, "the log starts open");
    const before = files(vault);
    await openCard(client, /Log run/);
    await key(client, "d");
    await notice(client, "Logged. Your new recipe is unchanged.");
    await waitFor(client, "window.app.workspace.activeLeaf.view.editor.getValue()", (doc) => doc.includes(`|${agent}]]`) && !doc.includes("|🤖"), "the new entry");
    assertNote(await settled(client, vault, first.note), filed(fence(DRAFT), [agent, first.agent], entry(agent, "✓ Done", OLD) + entry(first.agent, "✕ Failed", OLD)));
    assert.deepEqual(changed(before, files(vault)), [agentFile(agent), first.note].sort());
    const { shown, line } = await view(client);
    assert.match(shown[0], /Tests failed/, "the log is still open");
    assert.equal(line, 0);
  } },
  { name: "A run that may still be working is stopped only after the question", async run(client, { vault }) {
    const { note, agent, text } = await open(client, { vault }, { state: "needs_you" });
    await openCard(client, /Stop and log/);
    const before = files(vault);
    const asked = `Boolean(document.querySelector("${QUESTION}"))`;
    await key(client, "d");
    await waitFor(client, asked, Boolean, "the question");
    assert.match(await cardText(client), new RegExp(`Stop ${agent} on athena and log it\\?`));
    await key(client, "d");
    assert.ok(await client.evaluate(asked), "a second d does not answer");
    await key(client, "Escape");
    await base.waitForGone(client, QUESTION, "the question");
    assert.match(await cardText(client), /Stop and log/, "Esc goes back to the card");
    assert.deepEqual(changed(before, files(vault)), [], "asking writes nothing");
    assert.equal((await view(client)).docs[0], text);
    await key(client, "d");
    await waitFor(client, asked, Boolean, "the question again");
    await key(client, "Enter");
    await notice(client, "Logged. The recipe moved to the Agent Log. athena stops what is left of it.");
    assertNote(await settled(client, vault, note), filed("", [agent], entry(agent, "⊘ Stopped", OLD)));
    assert.deepEqual(changed(before, files(vault)), [agentFile(agent), note]);
  } },
  { name: "Nothing happens when the note can't be saved", async run(client, { vault }) {
    const { note, text } = await open(client, { vault }, { state: "review" });
    await openCard(client, /Log run/);
    const before = files(vault);
    await client.evaluate('window.app.workspace.activeLeaf.view.save = async () => { throw new Error("disk full"); }');
    try {
      await key(client, "d");
      await notice(client, "Not logged. Obsidian could not save the task's note.");
    } finally {
      await client.evaluate("delete window.app.workspace.activeLeaf.view.save");
    }
    assert.deepEqual(changed(before, files(vault)), []);
    assert.equal(fs.readFileSync(path.join(vault, note), "utf8"), text);
  } },
  { name: "After d, a opens the composer, and the launch waits for the logged run", async run(client, { vault }) {
    const { note, agent } = await open(client, { vault }, { state: "failed" });
    await openCard(client, /Log run/);
    await key(client, "d");
    await notice(client, "Logged. The recipe moved to the Agent Log. athena stops what is left of it.");
    await settled(client, vault, note);
    await closeStrayModals(client);
    const before = files(vault);
    await stage(client);
    await key(client, "3");
    assert.deepEqual(changed(before, files(vault)), [], "choosing writes nothing");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "the composer");
    const doc = await waitFor(client, "window.app.workspace.activeLeaf.view.editor.getValue()", (text) => text.includes("#agent"), "the tag");
    assert.match(doc, /^- \[\/\] #task Compare parsers .*#agent \^parser\n\t```sase\n\t#research_swarm\(plan=true\)\n\t```\n/);
    assert.equal(timeless(doc.slice(doc.indexOf(LOG))), timeless(before[note].slice(before[note].indexOf(LOG))), "the log is as it was");
    await command(client, "bob-navigation-hotkeys:set-bullet-property");
    await waitFor(client, 'Boolean(document.querySelector(".bob-task-card-title"))', Boolean, "Task Card");
    await key(client, "a");
    await waitFor(client, `document.querySelector("${STAGE}")?.textContent || ""`,
      (text) => text.includes(`Waiting for ${agent} to stop on athena`), "the run it waits for");
  } },
  { name: "Run again changes nothing until Enter, then logs the old run and launches the new recipe", async run(client, { vault }) {
    const { note, agent, text } = await open(client, { vault }, { state: "review" });
    const before = files(vault);
    await stage(client, "n");
    await key(client, "3");
    await key(client, "Escape");
    await closeStrayModals(client);
    assert.deepEqual(changed(before, files(vault)), [], "Esc writes nothing");
    assert.equal((await view(client)).docs[0], text);
    await stage(client, "n");
    await key(client, "3");
    await key(client, "Enter");
    await base.waitForGone(client, ".bob-cnp-modal", "the composer");
    const doc = await waitFor(client, "window.app.workspace.activeLeaf.view.editor.getValue()", (now) => now.includes("#agent"), "the tag");
    const [task, log] = doc.split(LOG);
    // The link has left the line, and the recipe that ran is only in the log.
    assert.equal(timeless(task), `${TASK.replace("[ ]", "[/]").replace(" ^", " #agent ^")}${fence("#research_swarm(plan=true) Compare speed")}${kept(agent)}`);
    assert.equal(timeless(log).replace(/\*\*Run:\*\*[^\n]*/, "**Run:** Plan · <1m"), entry(agent, "✓ Done", OLD) + REST.slice(REST.indexOf("\n- [")));
    await waitFor(client, `window.app.vault.adapter.read(${js(note)})`, (disk) => disk === doc, "the launch on disk");
    assert.deepEqual(changed(before, files(vault)), [agentFile(agent), note]);
  } },
  { name: "With the switch off, d only drops the run", async run(client, { vault }) {
    const config = path.join(path.dirname(vault), "xdg", "bob", "config.yml");
    const on = fs.readFileSync(config, "utf8");
    fs.writeFileSync(config, on.replace('"run_log":true', '"run_log":false'));
    try {
      const { note, agent } = await open(client, { vault }, { state: "review" });
      const actions = await openCard(client, /Drop/);
      assert.doesNotMatch(actions, /[Ll]og/);
      const before = files(vault);
      await key(client, "d");
      await waitFor(client, `(() => {
        const file = window.app.vault.getAbstractFileByPath(${js(agentFile(agent))});
        return window.app.metadataCache.getFileCache(file)?.frontmatter?.state;
      })()`, (state) => state === "dropped", "the dropped run");
      assert.deepEqual(changed(before, files(vault)), [agentFile(agent)], "the task keeps its link and recipe");
      assert.ok(fs.readFileSync(path.join(vault, note), "utf8").includes(`|🤖 ${agent}]]`));
    } finally {
      fs.writeFileSync(config, on);
    }
  } },
];

// The Agent stage of the Task Card, ready to launch. `first` is a key on the run face.
async function stage(client, first = "") {
  await command(client, "bob-navigation-hotkeys:set-bullet-property");
  await waitFor(client, 'document.querySelector(".bob-task-card-title")?.textContent || ""', (title) => title.includes("Compare parsers"), "Task Card");
  await key(client, "a");
  if (first) {
    await waitFor(client, `document.querySelector("${STAGE}")?.textContent || ""`, (text) => /Run again/.test(text), "the run face");
    await key(client, first);
  }
  await waitFor(client, 'document.querySelector(".bob-task-card-agent-state")?.textContent || ""',
    (text) => /Ready|Macros unchecked/.test(text), "the check");
}

async function main() {
  const args = base.parseArgs(process.argv.slice(2));
  if (args.help) return console.log(HELP);
  const bobPath = process.env.BOB_AGENT_LOG_BOB || "";
  if (!path.isAbsolute(bobPath) || !fs.existsSync(bobPath)) {
    throw Object.assign(new Error("unrun: BOB_AGENT_LOG_BOB must be the absolute path of a debug bob"), { exitCode: 2 });
  }
  installTools(bobPath);
  try {
    await base.runE2e(args, {
      defaultGroups: ["log"],
      groups: { log: { cases, run: (client, entry, context) => entry.run(client, context) } },
      configLines: [`agent_card: ${js({ ...CONFIG, actions: true })}`, `agents: ${js({ ...MACHINES.agents, run_log: true })}`],
    });
  } finally {
    fs.rmSync(tools, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = error.exitCode || 1;
});
