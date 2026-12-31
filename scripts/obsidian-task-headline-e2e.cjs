#!/usr/bin/env node
// Real-Obsidian check that a jump to a task puts its headline at the top.
//
//   xvfb-run -a node scripts/obsidian-task-headline-e2e.cjs -o <dir>/shots -r <dir>/report.json
//
// It opens a scratch vault, never the live one, with Vim mode and in-note
// backlinks on. Each task jump is measured just after it lands and again two
// seconds later, once the cards above have settled.
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const base = require("./obsidian-section-map-e2e.cjs");
const lib = require("./obsidian-startup-smoke-lib.cjs");

const ROOT = path.resolve(__dirname, "..");
const { sleep, waitFor, key } = base;
const PLUGIN = "bob-navigation-hotkeys";
const TASKS = "obsidian-tasks-plugin";
const SETTLE_MS = 2000;
const TOP_MIN = 0;
const TOP_MAX = 12;

const filler = (name, count) =>
  Array.from({ length: count }, (_, index) => `- ${name} filler ${index}`);
const LONG_TITLE = "Wrapped headline " + "that keeps going well past the width of the pane ".repeat(6).trim();
const task = (title, id) => `- [ ] #task ${title} [created:: 2026-12-01] ^${id}`;
const lineOf = (lines, id) => lines.findIndex((line) => line.endsWith("^" + id));

const TARGET = "headline-target.md";
const TARGET_LINES = [
  "---", "status: active", "type: project", "---", "# Target", ...filler("Upper", 60),
  task("Middle target", "middle"), "  - A child note", ...filler("Lower", 40),
  task(LONG_TITLE, "wrapped"), ...filler("Tail", 60),
  "- [[#^middle|Same-note link]]", ...filler("End", 6),
  task("Last target", "last"),
];
const SHORT = "headline-short.md";
const SHORT_LINES = ["# Short", "", task("Short target", "short"), ""];
const SECOND = "headline-second.md";
const SECOND_LINES = ["# Second", ...filler("Second", 90), task("Second last", "second-last")];
const LEDGER = "headline-ledger.md";
const LEDGER_LINES = [
  "# Ledger", ...filler("Early", 60), "## Pomodoros",
  "- [ ] (**0900-0930**) — ALPHA", ...filler("Late", 60),
];
const SOURCE = "headline-source.md";
const SOURCE_LINKS = [
  [TARGET, "middle"], [TARGET, "wrapped"], [TARGET, "last"], [SHORT, "short"], [SECOND, "second-last"],
];
const SOURCE_LINES = [
  "# Source", "",
  ...SOURCE_LINKS.map(([file, id]) => `- [[${file.replace(/\.md$/, "")}#^${id}|Link ${id}]]`),
];
const NOTES = {
  [TARGET]: TARGET_LINES, [SHORT]: SHORT_LINES, [SECOND]: SECOND_LINES,
  [LEDGER]: LEDGER_LINES, [SOURCE]: SOURCE_LINES,
};

function buildFixture(vault, profile) {
  const built = base.buildFixture(vault, profile);
  for (const [file, lines] of Object.entries(NOTES)) {
    fs.writeFileSync(path.join(vault, file), lines.join("\n") + "\n");
  }
  const config = path.join(vault, ".obsidian");
  const core = JSON.parse(fs.readFileSync(path.join(config, "core-plugins.json"), "utf8"));
  fs.writeFileSync(path.join(config, "core-plugins.json"), JSON.stringify([...core, "backlink"]));
  fs.writeFileSync(path.join(config, "backlink.json"), JSON.stringify({ backlinkInDocument: true }));
  // `]s` reads its queue from the Tasks plugin, copied from the live vault.
  const tasks = path.join(os.homedir(), "bob", ".obsidian", "plugins", TASKS);
  if (fs.existsSync(tasks)) {
    const target = path.join(config, "plugins", TASKS);
    fs.mkdirSync(target, { recursive: true });
    for (const file of ["manifest.json", "main.js", "styles.css"]) {
      fs.copyFileSync(path.join(tasks, file), path.join(target, file));
    }
    fs.writeFileSync(path.join(target, "data.json"), JSON.stringify({ globalFilter: "#task", taskFormat: "dataview" }));
    fs.writeFileSync(path.join(config, "community-plugins.json"), JSON.stringify([...built.enabled, TASKS]));
  }
  return built;
}

// `top` is the first row's distance from the pane top. `room` says whether Bob
// added blank space, and `max` how far the pane can scroll.
const PROBE = `(() => {
  const view = app.workspace.activeLeaf.view, cm = view.editor && view.editor.cm;
  if (!cm) return null;
  const line = cm.state.doc.lineAt(cm.state.selection.main.head);
  const at = cm.coordsAtPos(line.from), pane = cm.scrollDOM.getBoundingClientRect();
  return { path: view.file.path, line: line.number - 1, mode: view.getMode(),
    top: at && Math.round((at.top - pane.top) * 10) / 10, height: pane.height,
    scrollTop: cm.scrollDOM.scrollTop, max: cm.scrollDOM.scrollHeight - cm.scrollDOM.clientHeight,
    room: Boolean(cm.scrollDOM.querySelector(".bob-nav-headline-room")) };
})()`;

function checkTop(state, file, line, when) {
  if (!state || state.path !== file || state.line !== line) {
    throw new Error(`${when}: expected ${file}:${line}, got ${JSON.stringify(state)}`);
  }
  if (!(state.top >= TOP_MIN && state.top <= TOP_MAX)) {
    // A note that already starts at its top cannot scroll any higher.
    throw new Error(`${when}: headline is ${state.top} px down: ${JSON.stringify(state)}`);
  }
}

function gotoUri(vault, file, line, block) {
  const target = encodeURIComponent(path.join(vault, file));
  return `obsidian://bob-goto-task?path=${target}&line=${line + 1}${block ? "&block=" + block : ""}`;
}

function parseArgs(argv) {
  const args = { executable: null, help: false, only: null, out: null, report: null, selfTest: false };
  const values = { "-e": "executable", "--executable": "executable", "--only": "only", "-o": "out", "--out": "out", "-r": "report", "--report": "report" };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "-h" || token === "--help") args.help = true;
    else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else if (values[token] && argv[index + 1]) args[values[token]] = argv[++index];
    else throw new Error("Unknown argument: " + token);
  }
  return args;
}

const HELP = `Usage: xvfb-run -a node scripts/obsidian-task-headline-e2e.cjs [OPTIONS]

  -e, --executable PATH   Obsidian executable
  -h, --help              Print help
      --only TEXT         Run only the checks whose name has TEXT
  -o, --out DIRECTORY     Screenshot directory
  -r, --report PATH       JSON report
  -s, --self-test         Offline checks only, no Obsidian`;

function selfTest() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "bob-hl-self-"));
  try {
    buildFixture(path.join(temp, "vault"), path.join(temp, "profile"));
    const read = (file) => JSON.parse(fs.readFileSync(path.join(temp, "vault", ".obsidian", file), "utf8"));
    if (read("app.json").vimMode !== true) throw new Error("the fixture needs Vim mode");
    if (read("backlink.json").backlinkInDocument !== true || !read("core-plugins.json").includes("backlink")) {
      throw new Error("the fixture needs in-note backlinks");
    }
    for (const [file, id] of SOURCE_LINKS) {
      if (lineOf(NOTES[file], id) < 0) throw new Error("no fixture task ^" + id);
    }
    checkTop({ path: TARGET, line: 3, top: 5 }, TARGET, 3, "self-test");
    for (const bad of [{ line: 3, top: 400 }, { line: 3, top: -4 }, { line: 4, top: 5 }]) {
      let refused = false;
      try { checkTop({ path: TARGET, ...bad }, TARGET, 3, "self-test"); } catch (_) { refused = true; }
      if (!refused) throw new Error("checkTop accepted " + JSON.stringify(bad));
    }
    if (!gotoUri("/v", "a b.md", 4, "x").endsWith("path=%2Fv%2Fa%20b.md&line=5&block=x")) throw new Error("bad goto URI");
    console.log("offline self-test complete (not an Obsidian pass)");
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function run(args) {
  const executable = args.executable || "/snap/obsidian/current/app/obsidian";
  const probe = base.probeExecutable(executable);
  if (!probe.ok) throw new Error("unrun: " + probe.reason);
  // Obsidian's sockets live under TMPDIR and fail when that path is long.
  const runRoot = fs.mkdtempSync("/tmp/bhl-");
  const vault = path.join(runRoot, "v");
  const profile = path.join(runRoot, "p");
  const outDir = path.resolve(args.out || fs.mkdtempSync(path.join(os.tmpdir(), "bob-headline-shots-")));
  fs.mkdirSync(outDir, { recursive: true });
  buildFixture(vault, profile);
  const port = await base.freePort();
  const env = { ...process.env, BOB_DIR: vault, TMPDIR: runRoot };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [
    "--no-sandbox", "--user-data-dir=" + profile, "--remote-debugging-port=" + port,
    "--remote-allow-origins=http://127.0.0.1/*", vault,
  ], { cwd: vault, env, stdio: "ignore" });
  let exited = false;
  child.once("exit", () => { exited = true; });
  let client = null;
  const cases = [];
  const errors = [];
  try {
    const target = await base.selectTarget(port, vault, () => exited);
    client = await base.Cdp.connect(target.webSocketDebuggerUrl);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    client.on("Runtime.exceptionThrown", (row) => errors.push(row.exceptionDetails?.exception?.description || "exception"));
    await waitFor(client, "Boolean(window.app?.workspace?.layoutReady)", Boolean, "layout", lib.LAYOUT_READY_TIMEOUT_MS);
    await base.dismissTrust(client);
    await waitFor(client, `Boolean(app.plugins.plugins["${PLUGIN}"]?.api)`, Boolean, "the navigation plugin", 30_000);
    await waitFor(client, `Boolean(app.metadataCache.getCache(${JSON.stringify(TARGET)})?.blocks)`, Boolean, "the metadata cache");
    await client.evaluate("app.workspace.leftSplit.collapse(), app.workspace.rightSplit.collapse(), window.resizeTo(1100, 900), true");
    await sleep(1000);

    const evaluate = (source) => client.evaluate(`(async () => { ${source} })()`);
    const state = () => client.evaluate(PROBE);
    const shot = async (name) => {
      const image = await client.call("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(image.data, "base64"));
    };
    // One tab, on `file`, in normal mode at `line`.
    const reset = async (file, line = 0) => {
      await evaluate(`
        const [first, ...rest] = app.workspace.getLeavesOfType("markdown");
        const leaf = first || app.workspace.getLeaf(false);
        app.workspace.setActiveLeaf(leaf, { focus: true });
        for (const other of rest) other.detach();
        await leaf.setViewState({ type: "markdown", state: { file: ${JSON.stringify(file)}, mode: "source", source: false }, active: true });
        app.workspace.setActiveLeaf(leaf, { focus: true });
        leaf.view.editor.setCursor(${line}, 6);
        leaf.view.editor.focus();`);
      await key(client, "Escape");
      await sleep(300);
      await waitFor(client, PROBE, (now) => now && now.path === file, "a tab on " + file);
    };
    const landed = async (name, file, line) => {
      await waitFor(client, PROBE, (now) => now && now.path === file && now.line === line, name);
      await sleep(60);
      const first = await state();
      checkTop(first, file, line, "just landed");
      await sleep(SETTLE_MS);
      const settled = await state();
      checkTop(settled, file, line, "two seconds later");
      return `${first.top} px, then ${settled.top} px${settled.room ? ", room added" : ""}`;
    };
    // The entry point Obsidian's own main process calls for an obsidian:// URL.
    const uri = (link) => evaluate(`
      const url = new URL(${JSON.stringify(link)});
      window.OBS_ACT({ ...Object.fromEntries(url.searchParams), action: url.hostname });`);
    const command = (id) => evaluate(`return app.commands.executeCommandById("${PLUGIN}:${id}");`);
    const check = async (name, action) => {
      if (args.only && !name.includes(args.only)) return;
      try {
        const detail = await action();
        cases.push({ name, pass: true, detail });
        console.log(`PASS ${name} (${detail})`);
      } catch (error) {
        cases.push({ name, pass: false, detail: error.message });
        console.error(`FAIL ${name}: ${error.message}`);
        await shot("fail-" + name.replace(/[^a-z0-9]+/gi, "-")).catch(() => {});
      }
    };
    // The vault's vimrc maps Enter to Obsidian's follow-link command.
    await evaluate(`window.CodeMirrorAdapter.Vim.defineEx("bob_follow", "", () => app.commands.executeCommandById("editor:follow-link"));
      window.CodeMirrorAdapter.Vim.noremap("<CR>", ":bob_follow<CR>", "normal");`);

    const enter = async (index) => {
      const [file, id] = SOURCE_LINKS[index];
      await reset(SOURCE, index + 2);
      await key(client, "Enter");
      return landed(id, file, lineOf(NOTES[file], id));
    };
    const at = (id) => lineOf(TARGET_LINES, id);
    const secondLast = lineOf(SECOND_LINES, "second-last");

    await check("Enter on a link to a middle task", () => enter(0));
    await check("Enter on a link to a wrapped headline", async () => {
      const detail = await enter(1);
      await shot("wrapped");
      return detail;
    });
    await check("Enter on a link to the last task", async () => {
      const detail = await enter(2);
      await shot("last");
      return detail;
    });
    await check("Enter on a link to a task in a short note", () => enter(3));
    await check("the added room goes when the tab changes notes", async () => {
      await reset(TARGET);
      const now = await state();
      if (now.room) throw new Error(JSON.stringify(now));
      return "no room left";
    });
    await check("Enter on a same-note link", async () => {
      await reset(TARGET, TARGET_LINES.findIndex((line) => line.includes("Same-note")));
      await key(client, "Enter");
      return landed("same-note link", TARGET, at("middle"));
    });
    await check("Enter on a link to a note open in another tab", async () => {
      await reset(SOURCE, 6);
      await evaluate(`await app.workspace.getLeaf("tab").openFile(app.vault.getFileByPath("${SECOND}"));
        const leaf = app.workspace.getLeavesOfType("markdown").find((item) => item.view.file.path === "${SOURCE}");
        app.workspace.setActiveLeaf(leaf, { focus: true });`);
      await sleep(500);
      await key(client, "Enter");
      return landed("other tab", SECOND, secondLast);
    });
    await check("a mouse click on a link", async () => {
      await reset(SOURCE, 0);
      const box = await evaluate(`const el = [...document.querySelectorAll(".workspace-leaf.mod-active .cm-hmd-internal-link")]
        .find((item) => item.textContent.includes("Link last"));
        if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
      if (!box) throw new Error("no link to click");
      for (const type of ["mousePressed", "mouseReleased"]) {
        await client.call("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...box });
      }
      return landed("click", TARGET, at("last"));
    });
    await check("a file opened at a line", async () => {
      await reset(SOURCE);
      await evaluate(`await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath("${TARGET}"), { eState: { line: ${at("middle")} } });`);
      return landed("eState line", TARGET, at("middle"));
    });
    for (const id of ["middle", "last"]) {
      await check(`bob-goto-task on the ${id} task`, async () => {
        await reset(SOURCE);
        await uri(gotoUri(vault, TARGET, at(id)));
        return landed(id, TARGET, at(id));
      });
    }
    await check("bob-goto-task with a stale line and a block ID", async () => {
      await reset(SOURCE);
      await uri(gotoUri(vault, TARGET, 9, "middle") + "&ref=10:00000000");
      return landed("stale", TARGET, at("middle"));
    });
    await check("bob-goto-task into a Reading view tab", async () => {
      await reset(TARGET);
      await evaluate(`const leaf = app.workspace.activeLeaf, view = leaf.getViewState(); view.state.mode = "preview"; await leaf.setViewState(view);`);
      await sleep(500);
      await uri(gotoUri(vault, TARGET, at("last")));
      return landed("reading", TARGET, at("last"));
    });
    await check("bob-goto-task on a Pomodoro stays centered", async () => {
      await reset(SOURCE);
      const line = LEDGER_LINES.findIndex((text) => text.includes("ALPHA"));
      await uri(gotoUri(vault, LEDGER, line));
      await waitFor(client, PROBE, (now) => now && now.path === LEDGER && now.line === line, "Pomodoro");
      await sleep(SETTLE_MS);
      const now = await state();
      if (Math.abs(now.top - now.height / 2) > now.height / 8) throw new Error(JSON.stringify(now));
      return `${now.top} px of ${now.height}`;
    });
    await check("bob-open-notes aligns both tabs", async () => {
      await reset(SOURCE);
      const params = new URLSearchParams({
        count: "2", path1: path.join(vault, TARGET), line1: String(at("middle") + 1),
        path2: path.join(vault, SECOND), line2: String(secondLast + 1),
      });
      await uri("obsidian://bob-open-notes?" + params);
      const first = await landed("primary", TARGET, at("middle"));
      await evaluate(`const leaf = app.workspace.getLeavesOfType("markdown").find((item) => item.view.file.path === "${SECOND}");
        app.workspace.setActiveLeaf(leaf, { focus: true });`);
      return `${first}; background ${await landed("background", SECOND, secondLast)}`;
    });
    await check("Ctrl+Shift+J to the next open task", async () => {
      await reset(TARGET, at("middle"));
      await command("jump-to-next-open-task");
      return landed("next open task", TARGET, at("wrapped"));
    });
    await check("]s in the same note and in another note", async () => {
      await reset(TARGET);
      const seen = { same: null, other: null };
      let before = await state();
      for (let step = 0; step < 6 && !(seen.same && seen.other); step += 1) {
        await command("jump-to-next-due-task");
        await waitFor(client, PROBE, (now) => now && (now.path !== before.path || now.line !== before.line), "]s");
        await sleep(400);
        const now = await state();
        const detail = await landed("]s", now.path, now.line);
        seen[now.path === before.path ? "same" : "other"] = `${now.path}:${now.line} ${detail}`;
        before = now;
      }
      if (!seen.same || !seen.other) throw new Error("the walk did not cover both: " + JSON.stringify(seen));
      return `${seen.same}; ${seen.other}`;
    });
    await check("scrolling right after a landing is not undone", async () => {
      await reset(SOURCE);
      await uri(gotoUri(vault, TARGET, at("middle")));
      await waitFor(client, PROBE, (now) => now && now.path === TARGET && now.line === at("middle"), "landing");
      await client.call("Input.dispatchMouseEvent", { type: "mouseWheel", x: 500, y: 400, deltaX: 0, deltaY: -200 });
      await sleep(SETTLE_MS);
      const now = await state();
      if (!(now.top > 100)) throw new Error("the scroll was undone: " + JSON.stringify(now));
      return `${now.top} px after the wheel`;
    });
    await check("no page errors", async () => {
      if (errors.length) throw new Error(errors.slice(0, 3).join(" | "));
      return "none";
    });
  } finally {
    if (client) client.close();
    if (!exited) child.kill("SIGTERM");
    for (let wait = 0; wait < 40 && !exited; wait += 1) await sleep(100);
    if (!exited) child.kill("SIGKILL");
    await sleep(200);
    fs.rmSync(runRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const pass = cases.length > 0 && cases.every((item) => item.pass);
  if (args.report) {
    const sourceSha = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(args.report, JSON.stringify({ pass, sourceSha, cases }, null, 2));
  }
  console.log(`${cases.filter((item) => item.pass).length} of ${cases.length} passed; screenshots in ${outDir}`);
  if (!pass) process.exitCode = 1;
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) console.log(HELP);
  else if (args.selfTest) selfTest();
  else run(args).catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
}
module.exports = { selfTest };
