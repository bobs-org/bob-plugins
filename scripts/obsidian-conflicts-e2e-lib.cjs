// What the Bob Conflicts runs in a real Obsidian share: two scratch clones that
// a real bob syncs, one Obsidian on the first of them, and real keys.
"use strict";
const assert = require("node:assert/strict");
const { execFileSync, spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { LOOKS, audit } = require("./bob-conflicts-look.cjs");
const { stopGroup } = require("./e2e-process-group.cjs");
const { createScratch, finishScratch } = require("./e2e-scratch.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");

const { values: options } = parseArgs({ options: { out: { type: "string" } } });
const PLUGIN = 'app.plugins.plugins["bob-conflicts"]';
const CTRL = 2;
const AREA = (title, body, properties = "") => `---\ntype: "[[area]]"\n${properties}---\n# ${title}\n\n## Ready\n\n${body}`;
const tasks = (count, word = "Chore") => Array.from({ length: count }, (_, at) => (
  `- [ ] #task ${word} number ${at + 1} ^${word.toLowerCase()}-${at + 1}\n`)).join("");

// The vault, a second clone, and what can be done with them.
function createVault(dir, bob, plugins) {
  const at = (name) => path.join(dir, name);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SASE|AI_AGENT|BOB_|CLAUDE)/.test(name)));
  Object.assign(env, {
    HOME: at("home"), XDG_CONFIG_HOME: at("home/.config"), XDG_STATE_HOME: at("state"), XDG_CACHE_HOME: at("cache"),
    BOB_DIR: at("vault"), BOB_VAULT_SYNC_LOCK_FILE: at("lock"), BOB_VAULT_SYNC_NOTIFY: "0", BOB_REF_JOBS_KICK: "off",
    BOB_GMAIL_KICK: "off", HOSTNAME: "mac", TMPDIR: "/tmp", DBUS_SESSION_BUS_ADDRESS: "disabled:",
  });
  const git = (clone, ...args) => execFileSync("git", args, { cwd: at(clone), env, encoding: "utf8" });
  const read = (note) => fs.readFileSync(path.join(at("vault"), note), "utf8");
  const sync = () => {
    const done = spawnSync(bob, ["vault-sync"], { env, encoding: "utf8", cwd: at("vault") });
    assert.equal(done.status, 0, done.stderr + done.stdout);
  };
  // Bob waits a while before it calls a missing task lost.
  const loseTasks = () => {
    sync();
    const state = execFileSync("find", [at("state"), "-name", "*.json"], { encoding: "utf8" }).trim().split("\n")
      .find((file) => fs.readFileSync(file, "utf8").includes("pending_task_losses"));
    fs.writeFileSync(state, fs.readFileSync(state, "utf8").replace(/("first_seen": ")[^"]+/g, (_, name) => `${name}2020-01-01T00:00:00Z`));
    sync();
  };
  const push = (clone) => {
    git(clone, "add", "-A", ".");
    git(clone, "commit", "-q", "-m", "notes");
    git(clone, "push", "-q", "origin", "master");
  };

  fs.mkdirSync(at("home/.config/bob"), { recursive: true });
  // The sync has to have the new plugin on its list.
  fs.writeFileSync(at("home/.config/bob/config.yml"), `plugins:\n  sync: [${plugins.join(", ")}]\n`);
  fs.writeFileSync(at("home/.gitconfig"), "[user]\n\tname = Scratch\n\temail = scratch@example.com\n[init]\n\tdefaultBranch = master\n");
  execFileSync("git", ["init", "-q", "--bare", at("origin.git")], { env });
  execFileSync("git", ["clone", "-q", at("origin.git"), at("vault")], { env, stdio: "ignore" });
  const write = (clone, note, text) => shared.writeNote(at(clone), note, text);
  write("vault", ".gitignore", ".obsidian/\n");
  const clonePeer = () => execFileSync("git", ["clone", "-q", at("origin.git"), at("peer")], { env });
  return { at, env, git, read, write, sync, loseTasks, push, clonePeer };
}

function deployPlugins({ at, env, write }, bob, plugins) {
  const deploy = spawnSync(bob, ["plugins", "sync", "--repo", path.join(__dirname, ".."), "--no-pull"], { env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stderr + deploy.stdout);
  const json = (file, value) => write("vault", `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false, vimMode: true });
  json("community-plugins.json", plugins);
  json("plugins/bob-conflicts/data.json", { bobPath: bob });
  shared.seedProfile(at("profile"), fs.realpathSync(at("vault")));
}

const KEYS = { Enter: 13, Escape: 27, Tab: 9, "[": 219, "]": 221 };
const CODES = { "[": "BracketLeft", "]": "BracketRight" };

function keyboard(client) {
  const press = async (key, modifiers = 0) => {
    const parts = {
      key, modifiers, code: CODES[key] || (key.length === 1 ? `Key${key.toUpperCase()}` : key),
      windowsVirtualKeyCode: KEYS[key] || key.toUpperCase().charCodeAt(0),
    };
    const text = modifiers & CTRL ? undefined : key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
    await client.call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...parts, ...(text && { text }) });
    await client.call("Input.dispatchKeyEvent", { type: "keyUp", ...parts });
  };
  const keys = async (...list) => { for (const key of list) await press(key); };
  return { press, keys };
}

// Pictures of `root` in every look, each checked for text that is hard to read
// or spills out.
async function shoot(client, name, ...roots) {
  const faults = {};
  for (const [scheme, forced] of LOOKS) {
    const shot = `${name}-${forced ? "forced" : scheme}`;
    await shared.setTheme(client, scheme);
    await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
    const found = [];
    for (const root of roots) found.push(...await client.evaluate(audit(root)));
    if (found.length) faults[shot] = found;
    if (options.out) await shared.capture(client, options.out, shot, 1000, scheme, name);
  }
  await client.call("Emulation.setEmulatedMedia", { features: [] });
  await shared.setTheme(client, "light");
  assert.deepEqual(faults, {}, name);
}

// `seed(vault)` makes the conflicts, `scenarios(client, vault)` looks at them,
// `look` is what a failure prints, and `known` an exception to expect.
async function run({ plugins, seed, scenarios, look, known }) {
  const bob = process.env.BOB_BIN;
  assert.ok(bob && path.isAbsolute(bob), "set BOB_BIN to a bob with `bob conflicts resolve`");
  execFileSync(bob, ["conflicts", "resolve", "--help"], { stdio: "ignore" });
  const scratch = createScratch({ prefix: "bob-conflicts-e2e-" });
  let child;
  let client;
  let success = false;
  const errors = [];
  let stop;
  const stopped = new Promise((_, reject) => { stop = (reason) => reject(new Error(reason)); });
  stopped.catch(() => {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(name, () => stop(`Stopped by ${name}`));
  const stage = (label, ms, work) => Promise.race([shared.withTimeout(work(), ms, label), stopped]);
  let files;
  try {
    files = createVault(scratch.dir, bob, plugins);
    seed(files);
    deployPlugins(files, bob, plugins);
    files.list = () => JSON.parse(execFileSync(bob, ["conflicts", "-f", "json"], { env: files.env, encoding: "utf8", cwd: files.at("vault") }));
    client = await stage("open the scratch vault", 60000, async () => {
      const port = await shared.freePort();
      child = spawn(process.env.OBSIDIAN_BIN || "/snap/obsidian/current/app/obsidian", [
        "--no-sandbox", "--password-store=basic", `--user-data-dir=${files.at("profile")}`,
        `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", files.at("vault"),
      ], { cwd: files.at("vault"), detached: true, stdio: "ignore", env: files.env });
      child.once("error", (error) => stop(error.message));
      return (await shared.selectTarget(port, files.at("vault"), () => child.exitCode == null)).client;
    });
    client.on("Runtime.exceptionThrown", ({ exceptionDetails }) => {
      errors.push(exceptionDetails.exception?.description || exceptionDetails.text);
    });
    await stage("enable plugins", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, `${JSON.stringify(plugins)}.every((id) => app.plugins.plugins[id])`, Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 1000, 800);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
    });
    await stage("the scenarios", 120000, () => scenarios(client, files));
    assert.deepEqual(errors.filter((text) => !known?.test(text)), []);
    console.log("PASS no renderer exceptions");
    success = true;
  } catch (error) {
    if (client) {
      if (options.out) await shared.capture(client, options.out, "failure", 1000, "light", "failure").catch(() => {});
      console.error("bob:", await client.evaluate(`JSON.stringify([${PLUGIN}?.source.failure, ${PLUGIN}?.source.report?.open])`).catch(() => null));
      console.error("view:", JSON.stringify(await client.evaluate(look).catch(() => null), null, 1), errors);
    }
    throw error;
  } finally {
    client?.close();
    try {
      if (child) await stopGroup(child, { marker: files.at("profile") });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

module.exports = { AREA, CTRL, PLUGIN, keyboard, options, run, shoot, tasks };
