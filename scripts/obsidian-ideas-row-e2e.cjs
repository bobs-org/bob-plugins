#!/usr/bin/env node
// Real-Obsidian check of the Ideas row on Area and Project Cards and of the
// idea note's own card, with the real Tasks plugin and synthetic notes in an
// isolated vault. Saves a screenshot for every note, theme, and width.
//
//   xvfb-run -a node --experimental-websocket scripts/obsidian-ideas-row-e2e.cjs [-e OBSIDIAN] [-o DIR]
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const home = require("./obsidian-home-cards-e2e.cjs");
const homeLib = require("./obsidian-home-cards-e2e-lib.cjs");
const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");

const TODAY = homeLib.FIXTURE_TODAY;
const note = (fields, body) => `---\n${fields.join("\n")}\n---\n${body}`;
const parked = (level, count, date = "2027-01-12") => Array.from({ length: count },
  (_, index) => `- [?] #task Parked ${level} ${index} [priority:: ${level}] [scheduled:: ${date}]\n`).join("");
const ideaNote = (owner, body) => note([`parent: "[[${owner}]]"`, 'type: "[[idea_note]]"'], body);

const NOTES = {
  "four.md": note(['type: "[[area]]"', 'parent: "[[area]]"', "color: blue", "task_refresh: 30", 'idea_note: "[[four_ideas]]"'],
    "# Four levels\n\n## Tasks\n\n- [ ] #task Live work\n"),
  "four_ideas.md": ideaNote("four", [
    "## Tasks\n",
    `### Due today\n\n- [ ] #task Due one [priority:: high] [scheduled:: ${TODAY}]\n`
      + `- [ ] #task Due two [priority:: low] [scheduled:: ${TODAY}]\n`
      + `- [ ] #task Kept today [fresh:: ${TODAY}] [priority:: low] [scheduled:: ${TODAY}]\n`,
    `### P1\n\n${parked("high", 11)}`,
    `### P2\n\n${parked("medium", 14)}`,
    `### P3\n\n${parked("low", 55)}- [x] #task Finished [priority:: low] [completion:: ${TODAY}]\n`,
    `### P4\n\n${parked("lowest", 3, "2026-12-02")}`,
  ].join("\n")),
  "one.md": note(['type: "[[project]]"', 'parent: "[[four]]"', 'idea_note: "[[one_ideas]]"'],
    "- [ ] #task #prj Ship one level ^prj\n"),
  "one_ideas.md": ideaNote("one", `## Tasks\n\n### P3\n\n${parked("low", 1)}`),
  "empty.md": note(['type: "[[area]]"', 'parent: "[[area]]"', 'idea_note: "[[empty_ideas]]"'], "# No levels\n"),
  "empty_ideas.md": ideaNote("empty", "## Tasks\n"),
  "broken.md": note(['type: "[[area]]"', 'parent: "[[area]]"', 'idea_note: "[[four_ideas]]"'], "# Someone else's idea note\n"),
  "lost_ideas.md": note(['type: "[[idea_note]]"'], `## Tasks\n\n### P1\n\n${parked("high", 2)}`),
};

const PROBE = `(() => {
  const view = app.workspace.activeLeaf?.view;
  const reading = view?.getMode?.() === "preview";
  const root = view?.containerEl?.querySelector(reading ? ".markdown-preview-view" : ".markdown-source-view");
  const card = root?.querySelector(".bob-home-card");
  const row = card?.querySelector(".bob-home-card-ideas");
  const text = (node) => node ? String(node.innerText || "").replace(/\\s+/g, " ").trim() : null;
  const overflow = row ? Array.from(row.children).some((node) => node.getBoundingClientRect().right > row.getBoundingClientRect().right + 1) : false;
  return {
    path: view?.file?.path || null,
    mode: reading ? "reading" : "live",
    kind: card?.getAttribute("data-card-kind") || null,
    hue: card?.getAttribute("data-root-hue") || null,
    title: text(card?.querySelector(".bob-property-card-title")),
    crumbs: Array.from(card?.querySelectorAll(".bob-property-card-kicker-link") || []).map((node) => node.textContent.trim()),
    lifecycle: text(card?.querySelector(".bob-home-card-lifecycle")),
    settings: Boolean(card?.querySelector(".bob-home-card-settings")),
    row: text(row),
    marks: row ? Array.from(row.querySelectorAll(".bob-priority-mark")).map((node) => node.getAttribute("data-priority")) : [],
    rowHeight: row ? row.getBoundingClientRect().height : 0,
    visibleHeight: row ? row.parentElement.getBoundingClientRect().height : 0,
    overflow,
    foot: Boolean(card?.querySelector(".bob-property-card-foot")),
    cards: root?.querySelectorAll(".bob-property-card").length || 0,
  };
})()`;

// The cards by note. CSS draws the dot before "due", so the text has none.
const EXPECTED = {
  "four.md": { kind: "area", row: "💡four ideas P1 12 P2 14 P3 57 P4 3 2 due" },
  "four_ideas.md": { kind: "idea_note", title: "four ideas", crumbs: ["four"], hue: "blue", row: "86 tasks P1 12 P2 14 P3 57 P4 3 2 due next Dec 2" },
  "one.md": { kind: "project", row: "💡one ideas P3 1" },
  "one_ideas.md": { kind: "idea_note", title: "one ideas", crumbs: ["four", "one"], row: "1 task P3 1 next Jan 12, 2027" },
  "empty.md": { kind: "area", row: "💡empty ideas" },
  "empty_ideas.md": { kind: "idea_note", title: "empty ideas", crumbs: ["empty"], row: "No tasks" },
  "broken.md": { kind: "area", row: null },
  "lost_ideas.md": { kind: "idea_note", title: "lost ideas", crumbs: [], lifecycle: "NO OWNER fix its parent: link", row: "2 tasks P1 2 next Jan 12, 2027" },
};

function matches(probe, expected) {
  return Object.entries(expected).every(([key, value]) => JSON.stringify(probe?.[key]) === JSON.stringify(value));
}

async function run(args) {
  const executable = args.executable || process.env.OBSIDIAN_BIN || "/snap/bin/obsidian";
  const tasks = home.tasksPluginSource();
  if (!tasks) throw new Error("The real Tasks plugin is required; set OBSIDIAN_TASKS_PLUGIN_DIR.");
  const scratch = scratchLifecycle.createScratch({ prefix: "bob-ideas-row-" });
  const shots = args.out || path.join(scratch.dir, "screenshots");
  fs.mkdirSync(shots, { recursive: true });
  const vault = path.join(scratch.dir, "vault");
  const profile = path.join(scratch.dir, "profile");
  const shim = path.join(profile, "shim");
  const bobLog = path.join(profile, "bob.jsonl");
  fs.mkdirSync(shim, { recursive: true });
  const { configPath } = home.installVault(vault, profile, tasks);
  for (const [name, text] of Object.entries(NOTES)) shared.writeNote(vault, name, text);
  fs.writeFileSync(path.join(shim, "bob"),
    `#!/usr/bin/env node\nrequire("node:fs").appendFileSync(${JSON.stringify(bobLog)}, JSON.stringify({ args: process.argv.slice(2) }) + "\\n");\nprocess.exit(87);\n`,
    { mode: 0o755 });
  const spawned = () => (fs.existsSync(bobLog) ? fs.readFileSync(bobLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);

  const port = await shared.freePort();
  const real = fs.realpathSync(vault);
  const child = spawn(executable, [
    "--no-sandbox", `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, "--remote-allow-origins=http://127.0.0.1/*", real,
  ], {
    cwd: os.tmpdir(),
    stdio: "ignore",
    env: {
      ...process.env, HOME: profile, XDG_CONFIG_HOME: path.join(profile, ".config"), BOB_DIR: real, BOB_CONFIG_FILE: configPath,
      BOB_NOW: `${TODAY} 12:00:00`, PATH: shim + path.delimiter + process.env.PATH, DBUS_SESSION_BUS_ADDRESS: "disabled:", TMPDIR: "/tmp",
    },
  });
  let client = null;
  let passed = false;
  try {
    ({ client } = await shared.selectTarget(port, real, () => child.exitCode === null));
    await client.call("Runtime.enable");
    await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `app.plugins.plugins["bob-ledger-tools"]?.homeCardActive === true
      && app.plugins.plugins["obsidian-tasks-plugin"]?.getState?.() === "Warm"`, Boolean, "plugins", 40_000);
    await client.call("Page.bringToFront").catch(() => null);
    await client.call("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => null);
    await home.ensureMainWindow(client);
    await home.pinFixtureClock(client);
    await shared.collapseSidebars(client);
    await shared.setViewport(client, homeLib.WIDE_VIEWPORT, 700);
    const before = shared.markdownFilesHash(vault);
    const show = async (name, mode, expected = EXPECTED[name]) => {
      await shared.openNote(client, name, mode);
      const probe = await shared.waitFor(client, PROBE, (row) => row?.path === name && row.mode === mode && matches(row, expected),
        `${name} in ${mode}`, 15_000);
      assert.equal(probe.foot, true, `${name} has the shared foot`);
      assert.equal(probe.cards, 1, `${name} has one card`);
      assert.equal(probe.settings, probe.kind !== "idea_note", `${name} Settings button`);
      return probe;
    };

    for (const name of Object.keys(EXPECTED)) for (const mode of ["live", "reading"]) await show(name, mode);
    const four = await show("four.md", "live");
    assert.deepEqual(four.marks, ["high", "medium", "low", "lowest"]);

    for (const theme of ["light", "dark"]) {
      await shared.setTheme(client, theme);
      for (const [width, pixels] of [["narrow", homeLib.NARROW_VIEWPORT], ["wide", homeLib.WIDE_VIEWPORT]]) {
        await shared.setViewport(client, pixels, 700);
        for (const name of ["four.md", "four_ideas.md", "one.md", "empty.md", "lost_ideas.md"]) {
          const probe = await show(name, "live");
          assert.equal(probe.overflow, false, `${name} fits at ${width}`);
          await shared.capture(client, shots, `${name.replace(/\.md$/, "")}-${width}-${theme}`, pixels, theme, "live");
        }
      }
    }
    await shared.setTheme(client, "light");

    // A count opens the note at its group, and the name opens the note.
    for (const [selector, heading] of [['[data-ideas-level="P3"]', "### P3"], [".bob-home-card-ideas-due", "### Due today"], [".bob-home-card-ideas-link", null]]) {
      await show("four.md", "live");
      await client.evaluate(`document.querySelector(${JSON.stringify(`.mod-active .bob-home-card-ideas ${selector}`)}).click()`);
      await shared.waitFor(client, `(() => {
        const view = app.workspace.activeLeaf.view;
        return view.file?.path === "four_ideas.md" && (${JSON.stringify(heading)} === null
          || view.editor.getLine(view.editor.getCursor().line) === ${JSON.stringify(heading)});
      })()`, Boolean, `${selector} opens ${heading || "the note"}`, 10_000);
    }
    assert.equal(shared.markdownFilesHash(vault), before, "painting and clicking write nothing");

    // Other services start bob on their own, so wait for a quiet log, repaint,
    // and check that the log has not grown.
    assert.deepEqual(spawned().filter((row) => row.args[0] === "ideas"), [], "the card never asks bob for ideas");
    await show("four.md", "live");
    let quiet = spawned().length;
    for (let tries = 0; tries < 10; tries += 1) {
      await shared.sleep(1_000);
      if (spawned().length === quiet) break;
      quiet = spawned().length;
    }
    for (let paint = 0; paint < 3; paint += 1) {
      await client.evaluate('app.plugins.plugins["bob-ledger-tools"].scheduleHomeCardRefresh()');
      await shared.sleep(300);
    }
    assert.deepEqual(spawned().slice(quiet), [], "painting runs no bob");

    // Folding hides the row with the rest of the card.
    await show("four.md", "live");
    await client.evaluate('document.querySelector(".mod-active .bob-home-card-collapse").click()');
    await shared.waitFor(client, PROBE, (row) => row.visibleHeight < 1, "the fold hides the row", 10_000);
    await client.evaluate('document.querySelector(".mod-active .bob-home-card-collapse").click()');
    await shared.waitFor(client, PROBE, (row) => row.visibleHeight > 10, "the row comes back", 10_000);

    // The open card follows a change to the other note.
    await show("one.md", "live");
    await client.evaluate(`app.vault.process(app.vault.getAbstractFileByPath("one_ideas.md"),
      (text) => text + "- [?] #task Another [priority:: medium]\\n")`);
    await shared.waitFor(client, PROBE, (row) => row.row === "💡one ideas P2 1 P3 1", "the count follows the note", 15_000);

    // Until Tasks has loaded there is a link and no counts.
    await client.evaluate(`(() => {
      const tasks = app.plugins.plugins["obsidian-tasks-plugin"];
      tasks.getState = () => "Initializing";
      app.plugins.plugins["bob-ledger-tools"].scheduleHomeCardRefresh();
    })()`);
    await shared.waitFor(client, PROBE, (row) => row.row === "💡one ideas", "no counts without Tasks data", 10_000);
    passed = true;
    process.stdout.write(`PASS Ideas row in Obsidian\nScreenshots: ${shots}\n`);
  } catch (error) {
    if (client) {
      process.stderr.write(`${JSON.stringify(await client.evaluate(PROBE).catch(() => null))}\n`);
      await shared.capture(client, shots, "failure", 0, "any", "any").catch(() => null);
    }
    throw error;
  } finally {
    if (client) client.close();
    if (child.exitCode === null) child.kill("SIGTERM");
    await shared.sleep(300);
    if (child.exitCode === null) child.kill("SIGKILL");
    scratchLifecycle.finishScratch(scratch, { success: passed });
  }
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = { "-e": "executable", "--executable": "executable", "-o": "out", "--out": "out" }[argv[index]];
    if (!name || !argv[index + 1]) throw new Error("Usage: obsidian-ideas-row-e2e.cjs [-e OBSIDIAN] [-o DIR]");
    args[name] = argv[index + 1];
  }
  return args;
}

if (require.main === module) {
  run(parseArgs(process.argv.slice(2))).catch((error) => {
    process.stderr.write(`${error.stack || error}\n`);
    process.exitCode = 1;
  });
}
