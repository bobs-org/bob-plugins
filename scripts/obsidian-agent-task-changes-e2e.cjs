#!/usr/bin/env node
// The task-change marks in a real Obsidian, over a scratch vault: every chip
// state in Live Preview and Reading view, the Agent Card's rows, both themes,
// forced colors, a phone's width, and a note edited while it is on screen.
//
//   xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-agent-task-changes-e2e.cjs --out /tmp/agent-changes-look
"use strict";
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { hands, options, shared } = require("./obsidian-answer-card-e2e.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");

const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const sent = { task_changes_sent: 2, task_changes_at: ago(6) };
const review = { state: "review", evidence: 3, state_since: ago(2), ended_at: ago(2), observed_at: null };
// One run per row: its frontmatter and the chip a person should read.
const RUNS = {
  plain: [{}, /^● Running on athena · 1[23]m$/],
  read: [{ ...sent, task_changes_state: "read", task_changes_read_at: ago(4), task_block_changed: true }, /^● Running on athena · 1[23]m$/],
  unread: [{ ...sent, task_changes_state: "sent" }, /^● Running on athena · 1[23]m ✎$/],
  blocked: [{ ...sent, task_changes_state: "blocked", task_changes_reason: "private_note" }, /^● Running on athena · 1[23]m ✎ not sent$/],
  long: [{ task_changes_state: "blocked", task_changes_reason: "store_unknown", state_since: ago(125) }, /^● Running on athena · 2h ✎ not sent$/],
  silent: [{ task_changes_state: "sent", task_changes_sent: 1, observed_at: ago(30) }, /^◌ Checking athena · seen 3[01]m ago ✎$/],
  quiet: [{ observed_at: ago(20) }, /^● Running on athena · 1[23]m$/],
  missed: [{ ...review, ...sent, task_changes_state: "missed", task_changes_missed: 1 }, /^✓ Review · athena · 1 change missed$/],
  newer: [{ task_changes_state: "blocked", task_changes_reason: "from_a_newer_bob" }, /^● Running on athena · 1[23]m$/],
  closer: [{ ...review, for_bead: "garden-lk", for_bead_state: "closed", host_outcome: "completed", host_commits: 2, outcome: "done" }, /^✓ Review · athena · 3$/],
  keeper: [{ ...review, for_bead: "garden-lk", for_bead_state: "open", outcome: "partial" }, /^✓ Review · athena · 3$/],
};
const IDS = Object.keys(RUNS);
const TASKS = ["# Garden", "", ...IDS.map((id) => `- [/] #task Water the ${id} ferns [[agents/2026/run-${id}|🤖 run-${id}]] ^${id}`), ""].join("\n");
const agentNote = (id, extra = {}) => {
  const facts = {
    agent: `run-${id}`, run: `run-${id}`, bead: `run-${id}`, task: `[[garden#^${id}]]`, project: "garden", mode: "direct",
    origin: "dispatch", request: `run-${id}`, dispatch_host: "athena", host: "athena", state: "running", state_since: ago(12), launched_at: ago(12),
    observed_at: ago(1), evidence: 0, content: "agent-authored", ...RUNS[id][0], ...extra,
  };
  return `---\n${Object.entries(facts).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n`;
};

function fixture(dir) {
  const vault = path.join(dir, "vault");
  const profile = path.join(dir, "profile");
  shared.writeNote(dir, "home/.config/bob/config.yml", [
    "agents:", "  writer: athena", "  machines:", "    - { name: athena, label: home server, color: blue }", "stats:", "  bob_path: /bin/false", "",
  ].join("\n"));
  shared.writeNote(vault, "garden.md", TASKS);
  for (const id of IDS) shared.writeNote(vault, `agents/2026/run-${id}.md`, agentNote(id));
  const json = (file, value) => shared.writeNote(vault, `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false });
  json("community-plugins.json", ["bob-ledger-tools"]);
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    shared.writeNote(vault, `.obsidian/plugins/bob-ledger-tools/${file}`, fs.readFileSync(path.join(__dirname, "../plugins/bob-ledger-tools", file)));
  }
  shared.seedProfile(profile, fs.realpathSync(vault));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SASE|AI_AGENT|BOB_)/.test(name)));
  Object.assign(env, {
    HOME: path.join(dir, "home"), XDG_CONFIG_HOME: path.join(dir, "home/.config"), XDG_STATE_HOME: path.join(dir, "state"),
    BOB_DIR: vault, BOB_VAULT_SYNC_LOCK_FILE: path.join(dir, "lock"), TMPDIR: "/tmp", DBUS_SESSION_BUS_ADDRESS: "disabled:",
  });
  return { vault, profile, env };
}

const CHIPS = `Array.from(document.querySelectorAll(".bob-agent-chip")).filter((el) => el.getClientRects().length).map((el) => {
  const pencil = el.querySelector(".bob-agent-changes");
  return { text: el.textContent, label: el.getAttribute("aria-label"), tone: el.dataset.bobAgentTone, right: el.getBoundingClientRect().right,
    ink: getComputedStyle(el).color, pencil: pencil && { kind: pencil.dataset.bobAgentChanges, ink: getComputedStyle(pencil).color } };
})`;
const CARD = `(() => {
  const card = document.querySelector(".modal .bob-agent-card");
  if (!card) return null;
  const row = card.querySelector(".bob-agent-card-changes");
  const bead = card.querySelector(".bob-agent-card-for-bead");
  const pill = card.querySelector(".bob-agent-card-pill");
  const box = card.getBoundingClientRect();
  return { pill: pill.textContent, row: row && Array.from(row.querySelectorAll(".bob-agent-card-facts-text > div"), (el) => el.textContent),
    bead: bead && bead.querySelector(".bob-agent-card-facts-text").textContent,
    fits: [pill, row, bead].every((el) => !el || el.getBoundingClientRect().right <= box.right + 1) && card.scrollWidth <= card.clientWidth };
})()`;

async function scenarios(client, vault) {
  const { press } = hands(client);
  const pass = (text) => console.log(`PASS ${text}`);
  const shoot = async (name, width = 1000) => { if (options.out) await shared.capture(client, options.out, name, width, "", name); };
  const readable = (chips) => chips.length === IDS.length && IDS.every((id, index) => RUNS[id][1].test(chips[index].text));
  const chipsReady = (label) => shared.waitFor(client, CHIPS, readable, label, 15000);
  const looks = async (name, colors = []) => {
    await client.call("Emulation.setEmulatedMedia", { features: colors });
    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      const chips = await chipsReady(`${name} in ${theme}`);
      const [plain, , unread, blocked] = chips;
      assert.deepEqual([plain.pencil, unread.pencil.kind, blocked.pencil.kind], [null, "sent", "blocked"]);
      if (colors.length) assert.deepEqual([blocked.pencil.ink, chips[7].ink], [blocked.ink, blocked.ink], "forced colors use one ink");
      else assert.notEqual(blocked.pencil.ink, unread.pencil.ink, "amber is not muted");
      await shoot(`${name}-${theme}`);
    }
    await client.call("Emulation.setEmulatedMedia", { features: [] });
    await shared.setTheme(client, "light");
  };

  await looks("live-preview");
  const chips = await chipsReady("the accessible names");
  assert.match(chips[2].label, /the agent has not read it yet/);
  assert.match(chips[3].label, /was not sent to the agent/);
  assert.match(chips[7].label, /1 change missed by this run/);
  assert.equal(chips[7].tone, "thin");
  await looks("forced-colors", [{ name: "forced-colors", value: "active" }]);
  pass("each chip state reads as documented in both themes and in forced colors");

  await shared.openNote(client, "garden.md", "reading");
  await looks("reading");
  await shared.openNote(client, "garden.md");
  pass("Reading view shows the same chips");

  const open = async (id) => {
    await client.evaluate(`app.plugins.plugins["bob-ledger-tools"].openAgentCard({ pathPart: "agents/2026/run-${id}", stem: "run-${id}", sourcePath: "garden.md", lineText: "" }), true`);
    return shared.waitFor(client, CARD, Boolean, `the card of ${id}`, 8000);
  };
  const rows = {
    plain: null,
    read: [/^2 sent · last \d\d:\d\d · read \d\d:\d\d$/, /^Agent settings changed · applies to the next run$/],
    unread: [/ · not read yet$/],
    blocked: [/ · newest change not sent$/, /private note, so move it back\.$/],
    missed: [/ · 1 missed$/, /^Request changes to start a new run/],
    closer: null,
    keeper: null,
  };
  const beads = { closer: "Also closed garden-lk", keeper: "garden-lk stays open" };
  for (const [id, expected] of Object.entries(rows)) {
    for (const [size, width] of [["wide", 1000], ["narrow", 390]]) {
      await shared.setViewport(client, width, 800);
      const card = await open(id);
      assert.match(card.pill, RUNS[id][1]);
      assert.equal(card.row && card.row.length, expected && expected.length, `${id}: ${JSON.stringify(card.row)}`);
      (expected || []).forEach((pattern, index) => assert.match(card.row[index], pattern));
      assert.equal(card.bead, beads[id] || null, `the bead row of ${id}`);
      assert.ok(card.fits, `the ${id} card overflows when ${size}`);
      await shoot(`card-${id}-${size}`, width);
      if (id === "blocked" || id === "closer") {
        await shared.setTheme(client, "dark");
        await shoot(`card-${id}-${size}-dark`, width);
        await shared.setTheme(client, "light");
      }
      await press("Escape");
      await shared.waitFor(client, CARD, (value) => value === null, "the card to close", 8000);
    }
  }
  await shared.setViewport(client, 390, 800);
  const narrow = await chipsReady("the chips on a phone's width");
  assert.ok(narrow.every(({ right }) => right <= 390), "a chip runs off a narrow screen");
  await shoot("live-preview-narrow", 390);
  await shared.setViewport(client, 1000, 800);
  pass("the card's rows give the facts and what to do, and fit a phone's width");

  // What the bridge does once the agent has read the change.
  shared.writeNote(vault, "agents/2026/run-unread.md", agentNote("unread", { task_changes_state: "read", task_changes_read_at: ago(0) }));
  await shared.waitFor(client, CHIPS, (list) => list.length === IDS.length && !list[2].pencil, "the pencil to go", 8000);
  shared.writeNote(vault, "agents/2026/run-unread.md", agentNote("unread"));
  await chipsReady("the pencil again");
  pass("the pencil comes and goes with the agent note, without an edit to the task");
}

async function main() {
  const scratch = createScratch({ prefix: "bob-agent-changes-e2e-" });
  const files = fixture(scratch.dir);
  const errors = [];
  let child;
  let client;
  let success = false;
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Error(reason)); });
  stopped.catch(() => {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => stop(`Stopped by ${name}`));
  const stage = (label, ms, work) => Promise.race([shared.withTimeout(work(), ms, label), stopped]);
  try {
    client = await stage("open the scratch vault", 60000, async () => {
      const port = await shared.freePort();
      child = spawn(process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian", [
        "--no-sandbox", "--password-store=basic", `--user-data-dir=${files.profile}`,
        `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", files.vault,
      ], { cwd: files.vault, detached: true, stdio: "ignore", env: files.env });
      child.once("error", (error) => stop(error.message));
      return (await shared.selectTarget(port, files.vault, () => child.exitCode == null)).client;
    });
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await stage("enable the plugin", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, 'Boolean(app.plugins.plugins["bob-ledger-tools"])', Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 1000, 800);
      await shared.collapseSidebars(client);
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
      await shared.openNote(client, "garden.md");
    });
    await stage("the scenarios", 90000, () => scenarios(client, files.vault));
    assert.equal(fs.readFileSync(path.join(files.vault, "garden.md"), "utf8"), TASKS, "the task note changed");
    assert.deepEqual(errors, []);
    console.log("PASS the task note is untouched and nothing threw");
    success = true;
  } catch (error) {
    if (client && options.out) await shared.capture(client, options.out, "failure", 1000, "", "failure").catch(() => {});
    if (client) console.error("chips:", JSON.stringify(await client.evaluate(CHIPS).catch(() => null)), errors);
    throw error;
  } finally {
    client?.close();
    try {
      await stopGroup(child, { marker: files.profile });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
