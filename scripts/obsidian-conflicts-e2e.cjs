#!/usr/bin/env node
// Bob Conflicts in a real Obsidian, with a real bob, over conflicts that real
// syncs between two scratch clones left behind. It never touches a live vault.
// `BOB_BIN` names a bob that has `bob conflicts resolve`.
//
//   BOB_BIN=/path/to/bob xvfb-run -a node --experimental-websocket \
//     scripts/obsidian-conflicts-e2e.cjs --out /tmp/bob-conflicts-look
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
const CTRL = 2;
const now = new Date();
const today = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
const DAILY = `${now.getFullYear()}/${today}.md`;

const AREA = (title, body) => `---\ntype: "[[area]]"\n---\n# ${title}\n\n## Ready\n\n${body}`;
const HINGES = "- [ ] #task Oil the hinges ^oil-hinges\n\t- Both doors\n";
const PAINT = "- [ ] #task Paint the door ^paint-door\n";
const TRAYS = (what) => `- [ ] #task Order ${what} [priority:: high] ^order-seed-trays\n\t- Two sizes\n`;
const FILLER = Array.from({ length: 60 }, (_, at) => `- [ ] #task Chore number ${at + 1} ^chore-${at + 1}\n`).join("");
const PLUGINS = ["bob-conflicts", "bob-navigation-hotkeys"];

function fixture(dir, bob) {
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
  fs.writeFileSync(at("home/.config/bob/config.yml"), `plugins:\n  sync: [${PLUGINS.join(", ")}]\n`);
  fs.writeFileSync(at("home/.gitconfig"), "[user]\n\tname = Scratch\n\temail = scratch@example.com\n[init]\n\tdefaultBranch = master\n");
  execFileSync("git", ["init", "-q", "--bare", at("origin.git")], { env });
  execFileSync("git", ["clone", "-q", at("origin.git"), at("vault")], { env, stdio: "ignore" });
  const write = (clone, note, text) => shared.writeNote(at(clone), note, text);
  write("vault", ".gitignore", ".obsidian/\n");
  write("vault", "garden.md", AREA("Garden", TRAYS("seed trays") + FILLER));
  write("vault", "shed.md", AREA("Shed", FILLER.replaceAll("Chore", "Repair").replaceAll("^chore", "^repair") + HINGES + PAINT));
  write("vault", "beds.canvas", '{"nodes":[],"edges":[]}\n');
  write("vault", "today.md", "[[shed#^oil-hinges]]\n");
  push("vault");
  execFileSync("git", ["clone", "-q", at("origin.git"), at("peer")], { env });

  // Both sides edit one task, replace one file, and start the same day.
  write("vault", "garden.md", AREA("Garden", TRAYS("ten seed trays") + FILLER));
  write("vault", "beds.canvas", '{"nodes":[],"edges":[],"mine":1}\n');
  write("vault", DAILY, "# Today\n\n- [ ] #task Water the beds ^water-beds\n\t- Early\n- [ ] #task Feed the hens ^feed-hens\n");
  write("peer", "garden.md", AREA("Garden", TRAYS("peat pots") + FILLER));
  write("peer", "beds.canvas", '{"nodes":[],"edges":[],"theirs":1}\n');
  write("peer", DAILY, "# Today\n\n- [ ] #task Mend the fence ^mend-fence\n");
  push("peer");
  sync();
  // Then a task that another note links to goes missing.
  write("vault", "shed.md", read("shed.md").replace(HINGES, ""));
  loseTasks();

  const deploy = spawnSync(bob, ["plugins", "sync", "--repo", path.join(__dirname, ".."), "--no-pull"], { env, encoding: "utf8" });
  assert.equal(deploy.status, 0, deploy.stderr + deploy.stdout);
  const json = (file, value) => write("vault", `.obsidian/${file}`, JSON.stringify(value));
  json("app.json", { livePreview: true, showInlineTitle: false, vimMode: true });
  json("community-plugins.json", PLUGINS);
  json("plugins/bob-conflicts/data.json", { bobPath: bob });
  shared.seedProfile(at("profile"), fs.realpathSync(at("vault")));
  const list = () => JSON.parse(execFileSync(bob, ["conflicts", "-f", "json"], { env, encoding: "utf8", cwd: at("vault") }));
  return { vault: at("vault"), profile: at("profile"), env, read, list, loseTasks, write: (note, text) => write("vault", note, text), git: (...args) => git("vault", ...args) };
}

const PLUGIN = 'app.plugins.plugins["bob-conflicts"]';
const LOOK = `(() => {
  const root = document.querySelector(".bob-conflicts-card");
  const all = (name) => root ? Array.from(root.querySelectorAll(name), (el) => el.textContent) : [];
  const chip = document.querySelector(".bob-conflicts-chip");
  const editor = app.workspace.activeEditor?.editor;
  return {
    card: Boolean(root), busy: Boolean(root?.classList.contains("is-busy")), heading: all(".bob-conflicts-heading")[0], count: all(".bob-conflicts-count")[0],
    place: all(".bob-conflicts-place")[0], label: all(".bob-conflicts-label")[0], rows: all(".bob-conflicts-row"),
    choice: all(".is-highlighted")[0], message: all(".bob-conflicts-message")[0], warning: all(".bob-conflicts-warning")[0],
    panes: all(".bob-conflicts-pane-title"), hints: all(".bob-conflicts-hint").join(" | "),
    inCard: Boolean(root?.contains(document.activeElement)),
    chip: chip && chip.getClientRects().length ? chip.textContent.replace(/[^ -~·]/g, "").trim() : null,
    chipWidth: chip?.getBoundingClientRect().width,
    note: app.workspace.getActiveFile()?.path, line: editor ? editor.getLine(editor.getCursor().line) : null,
    typing: Boolean(document.activeElement?.closest(".cm-content")),
    notices: Array.from(document.querySelectorAll(".notice"), (el) => el.textContent),
  };
})()`;
const KEYS = { Enter: 13, Escape: 27, Tab: 9, "[": 219, "]": 221 };
const CODES = { "[": "BracketLeft", "]": "BracketRight" };

async function scenarios(client, { read, list, write, git, loseTasks }) {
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
  const look = (label, test) => shared.waitFor(client, LOOK, (view) => Boolean(view && !view.busy && test(view)), label, 12000);
  const card = (label, test = () => true) => look(label, (view) => view.card && test(view));
  const pass = (text) => console.log(`PASS ${text}`);
  const shoot = async (name) => {
    const faults = {};
    for (const [scheme, forced] of LOOKS) {
      const shot = `${name}-${forced ? "forced" : scheme}`;
      await shared.setTheme(client, scheme);
      await client.call("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: forced ? "active" : "none" }] });
      const found = await client.evaluate(audit(".modal.bob-conflicts-modal"));
      if (found.length) faults[shot] = found;
      if (options.out) await shared.capture(client, options.out, shot, 1000, scheme, name);
    }
    await client.call("Emulation.setEmulatedMedia", { features: [] });
    await shared.setTheme(client, "light");
    assert.deepEqual(faults, {}, name);
  };
  const openNote = async (note, line = 0) => {
    await client.evaluate(`(async () => {
      await app.workspace.openLinkText(${JSON.stringify(note)}, "");
      const { editor } = app.workspace.activeEditor;
      editor.setCursor({ line: ${line}, ch: 0 });
      editor.focus();
    })()`);
    return look(`${note} open`, (view) => view.note === note && view.typing);
  };

  // The alarm, from a note that has nothing to do with it.
  const items = list().items;
  assert.deepEqual(items.map(({ kind, title }) => [kind, title]).sort(), [
    ["edit", "Order peat pots"], ["file", "beds.canvas"], ["task", "Feed the hens"], ["task", "Oil the hinges"], ["task", "Water the beds"],
  ]);
  await openNote("today.md");
  await look("the chip", (view) => view.chip === "5 conflicts");
  pass("the chip counts what sync set aside");

  // ]c, Enter.
  await keys("]", "c");
  let view = await card("the first conflict", ({ note, count }) => note === items[0].path && count === "1 of 5");
  assert.equal(view.inCard, true, "the note opens behind the card, which keeps the keys");
  assert.match(view.rows.join("\n"), new RegExp(items[0].title));
  await shoot("task");
  await press("Enter");
  view = await card("the next conflict", ({ count }) => count === "1 of 4");
  assert.match(view.message, /^✓ Restored /);
  assert.match(read(items[0].path), new RegExp(`${items[0].title}`));
  await look("the chip after one", ({ chip }) => chip === "4 conflicts");
  pass("]c Enter restores a lost task and moves to the next");

  // u, then a.
  const before = git("rev-parse", "HEAD~1:" + items[0].path);
  await press("u");
  view = await card("the undone conflict", ({ count }) => count === "1 of 5");
  assert.equal(git("rev-parse", "HEAD:" + items[0].path), before, "byte for byte");
  assert.match(view.message, /^✓ Undid/);
  await press("a");
  view = await card("only the ones to look at", ({ count }) => count === "1 of 2");
  assert.deepEqual(list().items.map(({ kind }) => kind), ["edit", "file"]);
  assert.ok(read("shed.md").includes(HINGES + PAINT), "back in its place");
  assert.match(read(DAILY), /Water the beds \^water-beds\n\t- Early\n[\s\S]*Feed the hens/);
  pass("u brings a note back byte for byte, and a restores every safe one");

  // Same words: keep is the default, the other version is previewed.
  assert.equal(view.label, "Competing edit");
  assert.equal(view.choice, "Keep what is there⏎");
  await shoot("edit");
  await press("e");
  view = await card("the comparison", ({ panes }) => panes.length === 2);
  assert.match(view.panes.join(), /In the vault now · garden\.md,Set aside · _conflicts\/garden/);
  await shoot("compare");
  await press("[", CTRL);
  await card("the card again", ({ panes, choice }) => !panes.length && choice);
  await press("Tab");
  view = await card("the preview", ({ warning }) => warning?.startsWith("Press ⏎"));
  assert.match(read("garden.md"), /Order peat pots/, "nothing is written yet");
  await shoot("preview");

  // The note changes under the card, so the list it shows is old.
  write("garden.md", read("garden.md").replace("[priority:: high]", "[priority:: highest]"));
  await press("Enter");
  view = await card("a list that is up to date", ({ message, warning }) => /has changed/.test(message) || warning?.startsWith("Press ⏎"));
  assert.match(read("garden.md"), /Order peat pots \[priority:: highest\]/, "an old list writes nothing");
  // After a refusal the safe choice is back, and the other one is asked for again.
  if (view.choice.startsWith("Keep")) await press("Tab");
  await card("a new preview", ({ warning, rows }) => warning?.startsWith("Press ⏎") && /highest/.test(rows.join()));
  await press("Enter");
  await card("the file", ({ label }) => label === "Other version of a file");
  assert.match(read("garden.md"), /Order ten seed trays \[priority:: highest\]/);
  pass("a competing edit is previewed, and an old list is refused and read again");

  // x on the last one closes the card.
  await shoot("file");
  await press("x");
  view = await look("the end", ({ card: isOpen, chip }) => !isOpen && chip === null);
  assert.ok(view.notices.some((text) => /Undo$/.test(text)), "a receipt offers Undo");
  assert.equal(view.chipWidth, 0, "no gap is left");
  assert.equal(list().counts.open, 0);
  assert.match(read("beds.canvas"), /theirs/);
  pass("x keeps the file, and then nothing red is left");

  // ]c u after the card closed, then restore and land on the line.
  await client.evaluate('document.querySelectorAll(".notice").forEach((el) => el.click())');
  await openNote("garden.md", 9);
  await keys("]", "c", "u");
  await card("the file again", ({ label }) => label === "Other version of a file");
  await press("q");
  await look("closed by q", ({ card: isOpen, chip }) => !isOpen && chip === "1 conflict");
  await keys("]", "c", "x");
  await look("kept again", ({ card: isOpen, chip }) => !isOpen && chip === null);
  pass("]c u takes the last answer back after the card closed");

  // Removed on purpose: quiet, and there for a mistake. What is typed and not
  // saved yet survives the restore.
  const CHORE = "- [ ] #task Chore number 7 ^chore-7\n";
  write("garden.md", read("garden.md").replace(CHORE, ""));
  loseTasks();
  await client.evaluate(`${PLUGIN}.source.refresh()`);
  await look("no alarm for a removal", ({ chip }) => chip === null);
  await openNote("garden.md", 9);
  await client.evaluate('app.workspace.activeEditor.editor.replaceRange("Typed just now.\\n", { line: 9, ch: 0 })');
  await keys("]", "c");
  view = await card("nothing open", ({ hints }) => /1 recently removed/.test(hints));
  assert.equal(view.heading, "Conflicts");
  await shoot("empty");
  await press("r");
  view = await card("the removed task", ({ heading, rows }) => heading === "Recently removed" && rows.length);
  assert.match(view.rows[0], /Chore number 7/);
  await shoot("removed");
  await press("Enter");
  view = await look("the restored line", ({ card: isOpen, line, typing }) => !isOpen && typing && line === CHORE.trim());
  assert.match(read("garden.md"), /Typed just now\.\n/);
  assert.ok(read("garden.md").includes(`^chore-6\n${CHORE}`));
  pass("a removed task is quiet, and r Enter puts it back under the cursor");

  // Outside the card: the receipt's button, the palette, a link, the chip.
  await client.evaluate('Array.from(document.querySelectorAll(".bob-conflicts-receipt button")).at(-1).click()');
  await look("undone from the receipt", ({ notices }) => notices.some((text) => text.startsWith("Undid")));
  assert.ok(!read("garden.md").includes(CHORE));
  await client.evaluate('app.commands.executeCommandById("bob-conflicts:undo-last-answer")');
  await look("undone from the palette", ({ chip }) => chip === "1 conflict");
  const [{ id }] = list().items;
  // Obsidian calls this for `obsidian://bob-conflicts?id=…&choice=restore`. The
  // link itself would leave through the desktop, to whatever Obsidian is there.
  await client.evaluate(`void window.OBS_ACT(${JSON.stringify({ action: "bob-conflicts", id, choice: "restore" })})`);
  view = await card("the card from a link", ({ label }) => label === "Other version of a file");
  assert.equal(view.choice, "Keep the file as it is⏎");
  await press("Escape");
  await look("closed by Esc", ({ card: isOpen }) => !isOpen);
  await client.evaluate('document.querySelector(".bob-conflicts-chip").click()');
  await card("the card from the chip");
  await press("[", CTRL);
  await look("closed by Ctrl+[", ({ card: isOpen }) => !isOpen);
  assert.equal(list().counts.open, 1, "opening and closing answers nothing");
  pass("the receipt, the palette, the link and the chip all work without the keys");

  // Without the plugin the keys are Vim's again.
  await client.evaluate('app.plugins.disablePlugin("bob-conflicts")');
  const left = await client.evaluate(`(() => {
    const probe = { state: {} };
    const { Vim } = window.CodeMirrorAdapter;
    Vim.findKey(probe, "]", "mapping");
    Vim.findKey(probe, "c", "mapping");
    return [probe.state.vim.inputState.selectedCharacter, document.querySelectorAll(".bob-conflicts-chip").length];
  })()`);
  assert.deepEqual(left[1], 0);
  pass("nothing is left after the plugin is turned off");
}

async function run() {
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
    files = fixture(scratch.dir, bob);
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
    await stage("enable plugins", 60000, async () => {
      for (const domain of ["Page", "Runtime"]) await client.call(`${domain}.enable`);
      await client.call("Emulation.setFocusEmulationEnabled", { enabled: true });
      await shared.trustCommunityPlugins(client);
      await shared.waitFor(client, `Boolean(${PLUGIN} && app.plugins.plugins["bob-navigation-hotkeys"])`, Boolean, "plugin activation", 20000);
      await client.evaluate("new Promise((resolve) => app.workspace.onLayoutReady(() => resolve(true)))");
      await shared.setViewport(client, 1000, 800);
      await shared.collapseSidebars(client);
      await shared.setTheme(client, "light");
      await client.evaluate("app.setting.close()");
      await shared.waitFor(client, "activeWindow === window", Boolean, "the main window", 8000);
    });
    await stage("the card", 120000, () => scenarios(client, files));
    assert.deepEqual(errors, []);
    console.log("PASS no renderer exceptions");
    success = true;
  } catch (error) {
    if (client) {
      if (options.out) await shared.capture(client, options.out, "failure", 1000, "light", "failure").catch(() => {});
      console.error("bob:", await client.evaluate(`JSON.stringify([${PLUGIN}?.source.failure, ${PLUGIN}?.source.report?.open])`).catch(() => null));
      console.error("view:", JSON.stringify(await client.evaluate(LOOK).catch(() => null), null, 1), errors);
    }
    throw error;
  } finally {
    client?.close();
    try {
      if (child) await stopGroup(child, { marker: files.profile });
    } finally {
      finishScratch(scratch, { success });
    }
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
