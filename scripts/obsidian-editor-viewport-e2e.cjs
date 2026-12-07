#!/usr/bin/env node
// Focused real-Obsidian probe for incremental Live Preview decorations.
// Uses only synthetic notes in an owned scratch vault and profile.
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const scratchLifecycle = require("./e2e-scratch.cjs");
const fixtureLib = require("./obsidian-editor-viewport-e2e-lib.cjs");
const taskReqs = require("./obsidian-task-reqs-e2e.cjs");

const repoRoot = path.resolve(__dirname, "..");
const PLUGINS = ["bob-ledger-tools", "bob-chips"];
const TASKS_ID = "obsidian-tasks-plugin";
const DATAVIEW_ID = "dataview";
const HELP = [
  "Usage: node scripts/obsidian-editor-viewport-e2e.cjs [OPTIONS]",
  "",
  "Compare incremental editor decorations with same-view full rebuilds in real Obsidian.",
  "Uses a synthetic scratch vault only. Run with xvfb-run on Linux.",
  "",
  "  -e, --executable PATH   Obsidian Electron executable",
  "  -r, --report PATH       Write the sanitized JSON report",
  "      --fixture-date DATE Freeze the synthetic bank/daily note date (YYYY-MM-DD)",
  "Environment: BOB_E2E_TASKS_PLUGIN_DIR and BOB_E2E_DATAVIEW_PLUGIN_DIR can select installed query plugins.",
  "  -k, --keep              Keep a successful scratch run for debugging",
  "  -s, --self-test         Run offline fixture and probe checks",
  "  -h, --help              Print help",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, report: null, fixtureDate: null, keep: false, selfTest: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "-h" || token === "--help") args.help = true;
    else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else if (token === "-k" || token === "--keep") args.keep = true;
    else if (["-e", "--executable"].includes(token)) {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error(token + " requires a PATH value");
      args.executable = value;
    } else if (["-r", "--report"].includes(token)) {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error(token + " requires a PATH value");
      args.report = value;
    } else if (token === "--fixture-date") {
      const value = argv[++index];
      if (!value || value.startsWith("-")) throw new Error("--fixture-date requires a YYYY-MM-DD value");
      args.fixtureDate = fixtureLib.normalizeIsoDate(value);
    } else throw new Error("Unknown argument: " + token);
  }
  return args;
}

function findExecutable(override) {
  const candidates = [override, process.env.OBSIDIAN_BIN,
    "/snap/obsidian/current/app/obsidian", "/snap/bin/obsidian"].filter(Boolean);
  for (const candidate of candidates) {
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch (_) {}
  }
  return null;
}

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hashFile(file) {
  return hash(fs.readFileSync(file));
}

function shaTree(root) {
  const rows = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile()) rows.push([path.relative(root, file).split(path.sep).join("/"), hashFile(file)]);
    }
  };
  walk(root);
  return hash(JSON.stringify(rows));
}

function pluginProvenance() {
  const git = (args) => {
    const result = spawnSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" });
    if (result.status !== 0) throw new Error("could not inspect plugin source provenance");
    return String(result.stdout || "").trim();
  };
  const sourceStatus = git(["status", "--porcelain", "--", ...PLUGINS.map((id) => "plugins/" + id)]);
  if (sourceStatus) throw new Error("plugin source must be clean before running the real-app probe");
  const builds = {};
  for (const id of PLUGINS) {
    const directory = path.join(repoRoot, "plugins", id);
    for (const name of ["manifest.json", "main.js"]) {
      if (!fs.existsSync(path.join(directory, name))) throw new Error("missing built plugin file for " + id);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
    builds[id] = {
      version: manifest.version,
      manifestSha256: hashFile(path.join(directory, "manifest.json")),
      mainSha256: hashFile(path.join(directory, "main.js")),
    };
  }
  return { sourceSha: git(["rev-parse", "HEAD"]), sourceTreeSha256: hash(JSON.stringify(builds)), cleanPluginSource: true, builds };
}

function writeNote(vault, relative, text) {
  const file = path.join(vault, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function copyPlugin(vault, id, source) {
  const destination = path.join(vault, ".obsidian", "plugins", id);
  fs.mkdirSync(destination, { recursive: true });
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    const sourcePath = path.join(source, name);
    if (fs.existsSync(sourcePath)) fs.copyFileSync(sourcePath, path.join(destination, name));
  }
}

function findTasksPluginSource() {
  const candidates = [process.env.BOB_E2E_TASKS_PLUGIN_DIR, process.env.OBSIDIAN_TASKS_PLUGIN_DIR,
    path.join(os.homedir(), "bob", ".obsidian", "plugins", TASKS_ID)].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, "main.js"))
    && fs.existsSync(path.join(candidate, "manifest.json"))) || null;
}

function findDataviewPluginSource() {
  const candidates = [process.env.BOB_E2E_DATAVIEW_PLUGIN_DIR, process.env.OBSIDIAN_DATAVIEW_PLUGIN_DIR,
    path.join(os.homedir(), "bob", ".obsidian", "plugins", DATAVIEW_ID)].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(path.join(candidate, "main.js"))
    && fs.existsSync(path.join(candidate, "manifest.json"))) || null;
}

function fixturePluginEvidence(source) {
  const manifestPath = path.join(source, "manifest.json");
  const mainPath = path.join(source, "main.js");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  return {
    version: manifest.version || null,
    manifestSha256: hashFile(manifestPath),
    mainSha256: hashFile(mainPath),
  };
}

function writeBobShim(shimDir, logPath) {
  fs.mkdirSync(shimDir, { recursive: true });
  const shim = path.join(shimDir, "bob");
  fs.writeFileSync(shim, `#!/usr/bin/env node
const fs=require("node:fs");
const {spawnSync}=require("node:child_process");
const args=process.argv.slice(2);
const supported=Boolean(process.env.BOB_BIN)||(args.length===1&&(args[0]==="version"||args[0]==="--version"));
if(process.env.BOB_BIN){
  const result=spawnSync(process.env.BOB_BIN,args,{encoding:"utf8"});
  try{fs.appendFileSync(${JSON.stringify(logPath)},JSON.stringify({args,supported:result.status===0,exitCode:result.status})+"\\n")}catch(_){}
  if(result.stdout)process.stdout.write(result.stdout);
  if(result.stderr)process.stderr.write(result.stderr);
  process.exit(result.status===null?1:result.status);
}
try{fs.appendFileSync(${JSON.stringify(logPath)},JSON.stringify({args,supported})+"\\n")}catch(_){}
if(supported){process.stdout.write("bob editor-acceptance fixture\\n");process.exit(0)}
process.stderr.write("Bob fixture has no response for this command.\\n");
process.exit(64);
`);
  fs.chmodSync(shim, 0o755);
}

function bobShimSummary(logPath) {
  try {
    if (!fs.existsSync(logPath)) return { calls: 0, unsupported: 0 };
    const rows = fs.readFileSync(logPath, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    return { calls: rows.length, unsupported: rows.filter((row) => row.supported !== true).length };
  } catch (_) { return { calls: -1, unsupported: -1 }; }
}

function installVault(vault, profile, xdg, fixture) {
  fs.mkdirSync(vault, { recursive: true });
  writeNote(vault, fixture.mainPath, fixture.main);
  writeNote(vault, fixture.bankPath, fixture.bank);
  writeNote(vault, fixture.bankHubPath, fixture.bankHub);
  writeNote(vault, fixture.targetPath, fixture.target);
  const obsidian = path.join(vault, ".obsidian");
  fs.mkdirSync(obsidian, { recursive: true });
  for (const id of PLUGINS) copyPlugin(vault, id, path.join(repoRoot, "plugins", id));
  const enabled = [...PLUGINS];
  const tasksSource = findTasksPluginSource();
  const dataviewSource = findDataviewPluginSource();
  if (!tasksSource) throw new Error("Tasks plugin source is required; set BOB_E2E_TASKS_PLUGIN_DIR");
  if (!dataviewSource) throw new Error("Dataview plugin source is required; set BOB_E2E_DATAVIEW_PLUGIN_DIR");
  copyPlugin(vault, TASKS_ID, tasksSource);
  fs.writeFileSync(path.join(obsidian, "plugins", TASKS_ID, "data.json"), JSON.stringify({
    globalFilter: "#task", taskFormat: "dataview",
    statusSettings: { coreStatuses: [
      { symbol: " ", name: "Ready", type: "TODO" },
      { symbol: "x", name: "Done", type: "DONE" },
    ], customStatuses: [
      { symbol: "*", name: "Next", type: "ON_HOLD" },
      { symbol: "?", name: "Blocked", type: "TODO" },
      { symbol: "/", name: "In Progress", type: "IN_PROGRESS" },
      { symbol: "-", name: "Canceled", type: "CANCELLED" },
    ] },
  }, null, 2) + "\n");
  enabled.push(TASKS_ID);

  copyPlugin(vault, DATAVIEW_ID, dataviewSource);
  const dataviewDataPath = path.join(dataviewSource, "data.json");
  const dataviewData = fs.existsSync(dataviewDataPath)
    ? JSON.parse(fs.readFileSync(dataviewDataPath, "utf8"))
    : {};
  dataviewData.prettyRenderInlineFieldsInLivePreview = true;
  fs.writeFileSync(path.join(obsidian, "plugins", DATAVIEW_ID, "data.json"), JSON.stringify(dataviewData, null, 2) + "\n");
  enabled.push(DATAVIEW_ID);
  fs.writeFileSync(path.join(obsidian, "community-plugins.json"), JSON.stringify(enabled, null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "core-plugins.json"), JSON.stringify([
    "file-explorer", "global-search", "switcher", "page-preview", "command-palette", "properties", "daily-notes",
  ], null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "app.json"), JSON.stringify({
    livePreview: true, vimMode: false, autoPairBrackets: true, showLineNumber: false,
    showInlineTitle: true, propertiesInDocument: "visible",
  }, null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2) + "\n");
  fs.writeFileSync(path.join(obsidian, "daily-notes.json"), JSON.stringify({
    folder: "", format: "YYYY/YYYYMMDD", template: "",
  }, null, 2) + "\n");
  fs.mkdirSync(path.join(xdg, "bob"), { recursive: true });
  fs.writeFileSync(path.join(xdg, "bob", "config.yml"), [
    "timezone: America/New_York",
    "properties:",
    "  - name: scheduled",
    "    values: date",
    "  - name: dependsOn",
    "    values: local_task_id",
    "",
  ].join("\n"));
  fs.mkdirSync(profile, { recursive: true });
  const id = crypto.randomBytes(8).toString("hex");
  fs.writeFileSync(path.join(profile, "obsidian.json"), JSON.stringify({
    vaults: { [id]: { path: fs.realpathSync(vault), ts: Date.now(), open: true } },
  }, null, 2) + "\n");
  return {
    enabled,
    tasksPlugin: fixturePluginEvidence(tasksSource),
    dataviewPlugin: fixturePluginEvidence(dataviewSource),
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function selectTarget(port, vault, isExited) {
  const deadline = Date.now() + 120_000;
  let last = "no DevTools target";
  while (Date.now() < deadline) {
    if (isExited()) throw new Error("owned Obsidian exited before loading the scratch vault");
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) });
      const targets = response.ok ? await response.json() : [];
      for (const target of (Array.isArray(targets) ? targets : []).filter((row) => row.type === "page" && row.webSocketDebuggerUrl)) {
        let client = null;
        try {
          client = await taskReqs.Cdp.connect(target.webSocketDebuggerUrl, 5000);
          const base = await client.evaluate("window.app?.vault?.adapter?.basePath||null", 5000);
          if (base && path.resolve(base) === path.resolve(vault)) return client;
          last = "DevTools target belongs to another vault";
        } catch (error) { last = String(error && error.message || error).slice(0, 180); }
        if (client) client.close();
      }
    } catch (error) { last = String(error && error.message || error).slice(0, 180); }
    await sleep(400);
  }
  throw new Error("timed out waiting for the synthetic vault DevTools page: " + last);
}

async function waitFor(client, expression, predicate, label, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await client.evaluate(expression);
      if (predicate(last)) return last;
    } catch (error) { last = String(error && error.message || error).slice(0, 200); }
    await sleep(120);
  }
  throw new Error("timed out waiting for " + label + ": " + JSON.stringify(last).slice(0, 300));
}

async function trustPlugins(client) {
  await waitFor(client, `(() => {
    if (window.app?.plugins?.plugins?.[${JSON.stringify(PLUGINS[0])}]) return "loaded";
    const button = Array.from(document.querySelectorAll("button")).find((node) => /Trust author and enable plugins/i.test(node.textContent || ""));
    if (button) { button.click(); return "trusted"; }
    return null;
  })()`, Boolean, "community plugin trust or startup", 35_000);
  for (const id of PLUGINS) await waitFor(client,
    `Boolean(window.app?.plugins?.plugins?.[${JSON.stringify(id)}])`, Boolean, id + " loaded", 35_000);
}

async function openNote(client, notePath, mode = "live") {
  const viewState = mode === "preview" ? { mode: "preview", source: false }
    : { mode: "source", source: mode === "source" };
  const opened = await client.evaluate(`(async()=>{
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(notePath)});
    if(!file)return {ok:false};
    const leaf=app.workspace.getLeaf(false);
    await leaf.openFile(file,{state:${JSON.stringify(viewState)}});
    const view=leaf.view;
    if(view?.setState) await view.setState({...view.getState(),...${JSON.stringify(viewState)}},{history:false});
    app.workspace.setActiveLeaf(leaf,{focus:true});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {ok:Boolean(view?.editor),path:view?.file?.path||null,mode:view?.getMode?.()||null};
  })()`, 30_000);
  if (!opened || !opened.ok) throw new Error("could not open synthetic note " + notePath);
  await sleep(300);
  return opened;
}

async function editorState(client) {
  return client.evaluate(`(()=>{
    const leaf=app.workspace.activeLeaf,view=leaf?.view,editor=view?.editor,cm=editor?.cm;
    const rawFolds=editor?.getFoldOffsets?.();
    const folds=Array.isArray(rawFolds)?rawFolds:(rawFolds&&typeof rawFolds[Symbol.iterator]==="function"?Array.from(rawFolds):Object.keys(rawFolds||{}));
    const scrollTop=cm?.scrollDOM?.scrollTop??null;
    let scrollAnchor=null;
    try {
      const doc=cm?.state?.doc,scroller=cm?.scrollDOM,paddingTop=Number(cm?.documentPadding?.top)||0;
      if(doc&&scroller&&typeof cm.lineBlockAtHeight==="function"){
        const block=cm.lineBlockAtHeight(Number(scroller.scrollTop)+paddingTop);
        const line=doc.lineAt(block.from).number;
        scrollAnchor={line,offset:Math.round((block.top-(Number(scroller.scrollTop)+paddingTop))*100)/100};
      }
    } catch (_) {}
    return {path:view?.file?.path||null,mode:view?.getMode?.()||null,source:Boolean(view?.getState?.()?.source),
      lineCount:editor?.lineCount?.()||0,scrollTop,
      scrollHeight:cm?.scrollDOM?.scrollHeight??null,clientHeight:cm?.scrollDOM?.clientHeight??null,
      scrollAnchor,folds,
      selections:editor?.listSelections?.()||[]};
  })()`);
}

async function restoreEditorViewport(client, state) {
  const restored = await client.evaluate(`(async()=>{
    const view=app.workspace.activeLeaf?.view,editor=view?.editor,scroller=editor?.cm?.scrollDOM;
    if(!view||!editor||!scroller||view.file?.path!==${JSON.stringify(state.path)})return {ok:false};
    if(typeof view.setState==="function") await view.setState({...view.getState(),mode:${JSON.stringify(state.mode)},source:${JSON.stringify(state.source)}},{history:false});
    const activeView=app.workspace.activeLeaf?.view,activeEditor=activeView?.editor,activeScroller=activeEditor?.cm?.scrollDOM;
    if(!activeView||!activeEditor||!activeScroller||activeView.file?.path!==${JSON.stringify(state.path)})return {ok:false};
    if(typeof activeEditor.setSelections==="function")activeEditor.setSelections(${JSON.stringify(state.selections || [])},0);
    else if(Array.isArray(${JSON.stringify(state.selections || [])})&&${JSON.stringify((state.selections || []).length)}===1)
      activeEditor.setCursor(${JSON.stringify((state.selections || [])[0]?.head || null)});
    // Selection restoration may scroll the cursor into view. Let that settle before
    // restoring the independently captured viewport position.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    let targetScrollTop=${JSON.stringify(state.scrollTop)};
    try {
      const cm=activeEditor.cm,doc=cm?.state?.doc,anchor=${JSON.stringify(state.scrollAnchor || null)};
      const paddingTop=Number(cm?.documentPadding?.top)||0;
      if(anchor&&Number.isInteger(anchor.line)&&doc&&anchor.line>=1&&anchor.line<=doc.lines&&typeof cm.lineBlockAt==="function"){
        const block=cm.lineBlockAt(doc.line(anchor.line).from);
        targetScrollTop=block.top-anchor.offset-paddingTop;
      }
    } catch (_) {}
    activeScroller.scrollTop=Math.max(0,targetScrollTop);
    activeScroller.dispatchEvent(new Event("scroll"));
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {ok:true,scrollTop:activeScroller.scrollTop,scrollHeight:activeScroller.scrollHeight,clientHeight:activeScroller.clientHeight};
  })()`);
  return Boolean(restored?.ok);
}

function sameEditorViewport(left, right) {
  try {
    const scrollMatches = left?.scrollAnchor && right?.scrollAnchor
      ? left.scrollAnchor.line === right.scrollAnchor.line &&
        Math.abs(Number(left.scrollAnchor.offset) - Number(right.scrollAnchor.offset)) <= 1
      : Math.abs(Number(left?.scrollTop) - Number(right?.scrollTop)) <= 1;
    return Boolean(left && right && left.path === right.path && left.mode === right.mode &&
      left.source === right.source && scrollMatches &&
      JSON.stringify(left.selections || []) === JSON.stringify(right.selections || []));
  } catch (_) { return false; }
}

const SNAPSHOT_EXPRESSION = `(()=>{
  const snapshotRowLabel=${fixtureLib.snapshotRowLabel.toString()};
  const leaf=app.workspace.activeLeaf,root=leaf?.view?.containerEl;
  if(!root)return [];
  const visible=(el)=>{
    if(!el.isConnected||!el.getClientRects().length)return false;
    const style=getComputedStyle(el),r=el.getBoundingClientRect();
    return style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0
      &&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight;
  };
  return Array.from(root.querySelectorAll("*")).filter(visible).map((el)=>{
    const classes=Array.from(el.classList||[]);
    const attrs=Array.from(el.attributes||[]).filter((attr)=>attr.name.startsWith("data-"));
    if(!classes.some((name)=>name.startsWith("bob-"))&&!attrs.some((attr)=>/^data-(bob|task)/.test(attr.name)))return null;
    return {tag:el.tagName,classes,data:Object.fromEntries(attrs.map((attr)=>[attr.name,attr.value])),
      label:snapshotRowLabel(el.textContent,el.matches(".cm-content")||Boolean(el.querySelector(".cm-content")))};
  }).filter(Boolean);
})()`;

async function snapshot(client) {
  const rows = await client.evaluate(SNAPSHOT_EXPRESSION);
  return fixtureLib.canonicalSnapshot(rows);
}

async function reloadPlugins(client, afterReload) {
  await client.evaluate(`(async()=>{
    await app.plugins.disablePlugin(${JSON.stringify(PLUGINS[1])});
    await app.plugins.disablePlugin(${JSON.stringify(PLUGINS[0])});
    await app.plugins.enablePlugin(${JSON.stringify(PLUGINS[0])});
    await app.plugins.enablePlugin(${JSON.stringify(PLUGINS[1])});
    return true;
  })()`, 45_000);
  for (const id of PLUGINS) await waitFor(client,
    `Boolean(window.app?.plugins?.plugins?.[${JSON.stringify(id)}])`, Boolean, id + " reloaded", 35_000);
  if (afterReload) await afterReload();
  await sleep(500);
}

function markdownFiles(vault) {
  const map = new Map();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".obsidian" || entry.name === ".git") continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && file.endsWith(".md")) map.set(path.relative(vault, file).split(path.sep).join("/"), fs.readFileSync(file, "utf8"));
    }
  };
  walk(vault);
  return map;
}

async function checkNoteBytes(client, vault, expected) {
  const adapter = await client.evaluate(`(async()=>{
    const paths=${JSON.stringify(Object.keys(expected))};
    const values={};
    for(const p of paths) values[p]=await app.vault.adapter.read(p);
    return values;
  })()`, 20_000);
  for (const [notePath, content] of Object.entries(expected)) {
    if (adapter[notePath] !== content) throw new Error("vault adapter bytes differ from the intended synthetic note state: " + notePath);
  }
  const actual = markdownFiles(vault);
  const expectedPaths = Object.keys(expected).sort();
  if (JSON.stringify([...actual.keys()].sort()) !== JSON.stringify(expectedPaths)) {
    throw new Error("unexpected Markdown path appeared in the scratch vault");
  }
  for (const [notePath, content] of Object.entries(expected)) {
    if (actual.get(notePath) !== content) throw new Error("scratch Markdown bytes differ from the intended edit: " + notePath);
  }
  return Object.fromEntries(Object.entries(expected).map(([notePath, content]) => [notePath, hash(content)]));
}

function changedPaths(before, after) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((key) => before[key] !== after[key]).sort();
}

async function captureStep({ client, vault, expected, steps, label, rebuild = true, afterReload = null }) {
  await sleep(250);
  const viewportBefore = await editorState(client);
  const incremental = await snapshot(client);
  const beforeBytes = await checkNoteBytes(client, vault, expected);
  let reference = incremental;
  let viewportRestored = true;
  let viewportAfter = viewportBefore;
  let viewportRestoreAttempts = 0;
  if (rebuild) {
    await reloadPlugins(client, afterReload);
    viewportRestored = false;
    while (!viewportRestored && viewportRestoreAttempts < 6) {
      viewportRestoreAttempts += 1;
      await restoreEditorViewport(client, viewportBefore);
      await sleep(250);
      viewportAfter = await editorState(client);
      viewportRestored = sameEditorViewport(viewportBefore, viewportAfter);
    }
    reference = await snapshot(client);
  }
  const afterBytes = await checkNoteBytes(client, vault, expected);
  const decorationsEqual = fixtureLib.snapshotEqual(incremental, reference);
  const viewportEqual = viewportRestored && sameEditorViewport(viewportBefore, viewportAfter);
  const equal = decorationsEqual && viewportEqual;
  const item = {
    step: label,
    comparedWith: rebuild ? "same viewport/selection after full plugin reload" : "same viewport/selection plugin reload",
    equal,
    decorationsEqual,
    viewportEqual,
    viewportBefore: {
      mode: viewportBefore.mode,
      source: viewportBefore.source,
      scrollTop: Math.round(Number(viewportBefore.scrollTop) || 0),
      scrollHeight: Math.round(Number(viewportBefore.scrollHeight) || 0),
      clientHeight: Math.round(Number(viewportBefore.clientHeight) || 0),
      scrollAnchor: viewportBefore.scrollAnchor,
      selectionCount: Array.isArray(viewportBefore.selections) ? viewportBefore.selections.length : 0,
    },
    viewportAfter: {
      mode: viewportAfter.mode,
      source: viewportAfter.source,
      scrollTop: Math.round(Number(viewportAfter.scrollTop) || 0),
      selectionCount: Array.isArray(viewportAfter.selections) ? viewportAfter.selections.length : 0,
      scrollHeight: Math.round(Number(viewportAfter.scrollHeight) || 0),
      clientHeight: Math.round(Number(viewportAfter.clientHeight) || 0),
      scrollAnchor: viewportAfter.scrollAnchor,
    },
    viewportRestoreAttempts,
    viewport: {
      path: viewportBefore.path,
      scrollTop: Math.round(Number(viewportBefore.scrollTop) || 0),
      scrollAnchor: viewportBefore.scrollAnchor,
      selectionCount: Array.isArray(viewportBefore.selections) ? viewportBefore.selections.length : 0,
    },
    incremental: fixtureLib.snapshotSummary(incremental),
    rebuilt: fixtureLib.snapshotSummary(reference),
    noteBytes: { changedPaths: changedPaths(beforeBytes, afterBytes), hashes: afterBytes },
  };
  steps.push(item);
  if (!decorationsEqual) item.mismatch = fixtureLib.safeSnapshotMismatch(incremental, reference);
  return incremental;
}

async function setScroll(client, edge) {
  const result = await client.evaluate(`(()=>{
    const cm=app.workspace.activeLeaf?.view?.editor?.cm,scroller=cm?.scrollDOM;
    if(!scroller)return {ok:false,top:null,height:null};
    scroller.scrollTop=${JSON.stringify(edge)}==="end"?scroller.scrollHeight:0;
    scroller.dispatchEvent(new Event("scroll"));
    return {ok:true,top:scroller.scrollTop,height:scroller.scrollHeight};
  })()`);
  if (!result?.ok) throw new Error("Live Preview editor scroller is unavailable");
  await sleep(250);
  return result;
}

async function scrollEditorToLine(client, needle) {
  const result = await client.evaluate(`(()=>{
    const view=app.workspace.activeLeaf?.view,editor=view?.editor;
    if(!editor)return {ok:false,path:view?.file?.path||null};
    let line=-1,ch=0;
    for(let index=0;index<editor.lineCount();index+=1){
      const text=editor.getLine(index),at=text.indexOf(${JSON.stringify(needle)});
      if(at>=0){line=index;ch=at;break;}
    }
    if(line<0)return {ok:false,path:view?.file?.path||null};
    editor.scrollIntoView({from:{line,ch},to:{line,ch}},true);
    return {ok:true,path:view?.file?.path||null,line};
  })()`);
  if (!result?.ok) throw new Error("could not scroll the active editor to a synthetic fixture line");
  await waitFor(client, `(()=>{
    const root=app.workspace.activeLeaf?.view?.containerEl;
    const scroller=app.workspace.activeLeaf?.view?.editor?.cm?.scrollDOM;
    return Boolean(root&&scroller&&scroller.clientHeight>0&&root.getClientRects().length>0);
  })()`, Boolean, "active editor viewport after scrolling", 5_000);
  return result;
}

function visibleInEditorExpression(selector) {
  return `(()=>{
    const root=app.workspace.activeLeaf?.view?.containerEl;
    if(!root)return {visible:false,count:0,inActiveEditor:false};
    const visible=(el)=>{
      if(!el.isConnected||!el.getClientRects().length)return false;
      const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
      return style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0
        &&rect.width>0&&rect.height>0&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight;
    };
    const rows=Array.from(root.querySelectorAll(${JSON.stringify(selector)})).filter(visible);
    const view=app.workspace.activeLeaf?.view?.editor?.cm;
    const widgets=Array.from(root.querySelectorAll('.dataview.inline-field'));
    return {visible:rows.length>0,count:rows.length,inActiveEditor:true,
      fieldWidgets:widgets.length,
      fieldKeys:Array.from(root.querySelectorAll('.dataview.inline-field-key[data-dv-key]')).map(el=>el.getAttribute('data-dv-key')).slice(0,8),
      editorMode:app.workspace.activeLeaf?.view?.getMode?.()??null,
      selection:view?.state?.selection?.main?.head??null,
      visibleRanges:view?.visibleRanges?.map(range=>[range.from,range.to]).slice(0,3)??[]};
  })()`;
}

async function visibleFamilyReport(client, families) {
  const output = [];
  for (const family of families) {
    await scrollEditorToLine(client, family.needle);
    let result = { visible: false, count: 0, inActiveEditor: false };
    try {
      result = await waitFor(client, visibleInEditorExpression(family.selector), (value) => value && value.visible,
        family.family + " visible in active editor", 1_800);
    } catch (error) {
      const last = await client.evaluate(visibleInEditorExpression(family.selector)).catch(() => null);
      if (last) result = last;
    }
    output.push({ family: family.family, visible: Boolean(result.visible), count: Number(result.count) || 0,
      inActiveEditor: Boolean(result.inActiveEditor) });
  }
  return output;
}

async function setCursorLine(client, needle) {
  const result = await client.evaluate(`(()=>{
    const editor=app.workspace.activeLeaf?.view?.editor;
    if(!editor)return {ok:false};
    let line=-1;
    for(let i=0;i<editor.lineCount();i+=1)if(editor.getLine(i).includes(${JSON.stringify(needle)})){line=i;break;}
    if(line<0)return {ok:false};
    const ch=editor.getLine(line).indexOf(${JSON.stringify(needle)})+${JSON.stringify(needle)}.length;
    editor.setCursor({line,ch});editor.focus();
    const raw=editor.getFoldOffsets?.();
    const folds=Array.isArray(raw)?raw:(raw&&typeof raw[Symbol.iterator]==="function"?Array.from(raw):Object.keys(raw||{}));
    return {ok:true,line,folds};
  })()`);
  if (!result?.ok) throw new Error("fixture line is missing for editor gesture");
  return result;
}

async function toggleFoldAt(client, needle, expectedFolded) {
  await setCursorLine(client, needle);
  const method=expectedFolded?"foldMore":"foldLess";
  const folded=await client.evaluate(`(()=>{
    const editor=app.workspace.activeLeaf?.view?.editor;
    if(typeof editor?.[${JSON.stringify(method)}]!=="function")return false;
    editor[${JSON.stringify(method)}]();
    return true;
  })()`);
  if(!folded)throw new Error("Obsidian editor " + method + " API is unavailable");
  const result = await waitFor(client,
    `(()=>{const raw=app.workspace.activeLeaf?.view?.editor?.getFoldOffsets?.();return Array.isArray(raw)?raw:(raw&&typeof raw[Symbol.iterator]==="function"?Array.from(raw):Object.keys(raw||{}))})()`,
    (folds) => expectedFolded ? folds.length > 0 : folds.length === 0,
    expectedFolded ? "editor fold" : "editor unfold", 8_000);
  return { folds: result.length };
}

async function editLine(client, line, text) {
  await client.evaluate(`(async()=>{
    const leaf=app.workspace.activeLeaf,view=leaf?.view,editor=view?.editor;
    if(!editor)throw new Error("editor unavailable");
    editor.replaceRange(${JSON.stringify(text)},{line:${line},ch:0});
    if(view.save)await view.save();
    return true;
  })()`, 20_000);
  await sleep(400);
}

// Switch Live Preview/Source with the user's own command. Obsidian's
// editor:toggle-source goes through leaf.setViewState, which fires the
// workspace layout-change event that editor plugins such as Dataview use to
// notice the mode flip; a bare view.setState skips that event.
async function setMode(client, source) {
  const result = await client.evaluate(`(async()=>{
    const leaf=app.workspace.activeLeaf,view=leaf?.view;
    if(!view?.getState)return {ok:false};
    app.workspace.setActiveLeaf(leaf,{focus:true});
    let layoutChanges=0;
    const ref=app.workspace.on("layout-change",()=>{layoutChanges+=1;});
    let executed=false;
    try {
      if(Boolean(view.getState().source)!==${source ? "true" : "false"})executed=app.commands.executeCommandById("editor:toggle-source");
      // The command does not await leaf.setViewState; layout-change follows
      // the mode flip once the view state settles.
      const deadline=performance.now()+3000;
      while(performance.now()<deadline&&(Boolean(view.getState().source)!==${source ? "true" : "false"}||layoutChanges<1))
        await new Promise(resolve=>setTimeout(resolve,16));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    } finally { app.workspace.offref(ref); }
    return {ok:true,executed:Boolean(executed),layoutChanges,source:Boolean(view.getState?.().source)};
  })()`);
  if (!result?.ok || !result.executed || result.source !== Boolean(source)) {
    throw new Error("editor:toggle-source did not switch the Markdown editor mode");
  }
  if (result.layoutChanges < 1) throw new Error("editor:toggle-source switched modes without a workspace layout-change");
  await sleep(350);
  return { gesture: "editor:toggle-source", layoutChanges: result.layoutChanges };
}

async function setMultipleSelections(client) {
  const result = await client.evaluate(`(()=>{
    const editor=app.workspace.activeLeaf?.view?.editor;
    if(!editor||typeof editor.setSelections!=="function")return {ok:false,reason:"multiple-selection editor API unavailable"};
    const find=(needle,part)=>{for(let line=0;line<editor.lineCount();line+=1){const text=editor.getLine(line),at=text.indexOf(needle);if(at>=0)return {line,from:at,to:at+needle.length};}return null;};
    const first=find("#task Priority and date probe","#task"),second=find("[scheduled:: ","scheduled"),third=find("#off","off");
    if(!first||!second||!third)return {ok:false,reason:"selection probe tokens missing"};
    const ranges=[first,second,third].map((row)=>({anchor:{line:row.line,ch:row.from},head:{line:row.line,ch:row.to}}));
    editor.setSelections(ranges,0);editor.focus();
    return {ok:true,count:ranges.length};
  })()`);
  if (!result?.ok) throw new Error("could not set multiple nonempty selections through Obsidian's editor API");
  return result;
}

async function clearSelections(client) {
  await client.evaluate(`(()=>{const e=app.workspace.activeLeaf?.view?.editor;if(!e)return false;e.setCursor(e.getCursor());e.focus();return true})()`);
}

async function changeTargetMetadata(client, fixture, expected) {
  const updated = expected[fixture.targetPath].replace("probe_state: before", "probe_state: after");
  if (updated === expected[fixture.targetPath]) throw new Error("cross-note metadata fixture is not editable");
  const result = await client.evaluate(`(async()=>{
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(fixture.targetPath)});
    if(!file)return {ok:false};
    await app.vault.modify(file,${JSON.stringify(updated)});
    await new Promise(resolve=>setTimeout(resolve,250));
    const cache=app.metadataCache.getFileCache(file);
    return {ok:true,cache:Boolean(cache),state:cache?.frontmatter?.probe_state||null};
  })()`);
  if (!result?.ok || result.state !== "after") throw new Error("cross-note metadata refresh did not settle");
  expected[fixture.targetPath] = updated;
}

async function applyClockSeam(client, timeMs) {
  const result = await client.evaluate(`(()=>{
    const plugin=app.plugins?.plugins?.[${JSON.stringify(PLUGINS[0])}],clock=new Date(${Number(timeMs)});
    if(!plugin||typeof plugin.minuteTickerTick!=="function")return {ok:false};
    plugin.minuteTickerNowOverride=()=>new Date(clock.getTime());
    plugin.minuteTickerLastTickMs=0;
    return {ok:plugin.minuteTickerTick(clock,"manual")===true,iso:clock.toISOString()};
  })()`);
  if (!result?.ok) throw new Error("shared minute ticker clock seam is unavailable");
  return result;
}

async function clickTarget(client, selector) {
  const point = await client.evaluate(`(()=>{
    const node=Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find((el)=>el.getClientRects().length>0);
    if(!node)return null;
    node.scrollIntoView({block:"center",inline:"nearest"});
    const r=node.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};
  })()`);
  if (!point) throw new Error("visible action target is missing: " + selector);
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
  await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", buttons: 1, clickCount: 1 });
  await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", buttons: 0, clickCount: 1 });
  await sleep(500);
}

async function seedGapGhostFixture(client, fixture) {
  const seeded = await client.evaluate(`(()=>{
    const plugin=app.plugins?.plugins?.[${JSON.stringify(PLUGINS[0])}];
    if(!plugin||typeof plugin.gapSectionStatsRequestForDay!=="function"||typeof plugin.statsCacheSet!=="function")return false;
    const report={day_spans:[{
      version:1,date:${JSON.stringify(fixture.isoDate)},state:"closed",quality:"ok",as_of:${JSON.stringify(fixture.isoDate + "T23:59:00")},
      span:{start:"09:00",end:"10:00",minutes:60},
      segments:[
        {kind:"gap",start:"09:00",end:"09:30",minutes:30,notes:[{at:"09:00",text:"Synthetic anchor",line:1,start:"09:00",end:"09:30",minutes:30}]},
        {kind:"gap",start:"09:30",end:"10:00",minutes:30,notes:[]},
      ],
      gap_notes:{threshold_minutes:15,noted:1,noteworthy:2,covered:[],outside:[],display:{summary:"1 of 2"}},
      display:{span:"1h",tracked:"30m",gaps:"30m",coverage:"50%",summary:""},
    }]};
    // The day's request key depends on the cached default report: seeding the
    // default key for today redirects the day to a range request. Seed every
    // key the chooser selects until the painter's key is stable.
    let key=null;
    for(let attempt=0;attempt<4;attempt+=1){
      const request=plugin.gapSectionStatsRequestForDay(${JSON.stringify(fixture.isoDate)});
      if(!request||!request.key)return false;
      if(request.key===key)break;
      if(attempt===3)return false;
      key=request.key;
      plugin.statsCacheSet(key,report);
    }
    window.__bobGapGhostOpen=null;
    window.__bobGapGhostErrors=[];
    const record=(event)=>{
      const name=String(event?.error?.name||"");
      const message=String(event?.error?.message||event?.message||"");
      if(name==="RangeError"||/RangeError|block decorations may not be specified/iu.test(message))window.__bobGapGhostErrors.push("render-error");
    };
    window.addEventListener("error",record);
    window.addEventListener("unhandledrejection",record);
    plugin.gapNotesOpen=(args)=>{window.__bobGapGhostOpen=args;return Promise.resolve({ok:true})};
    return true;
  })()`);
  if (!seeded) throw new Error("could not seed the synthetic day-span report for the Gaps ghost-row regression");
}

async function checkGapGhostRendering(client, fixture, expected) {
  await scrollEditorToLine(client, "Synthetic gap anchor");
  const evidence = await waitFor(client, `(()=>{
    const root=app.workspace.activeLeaf?.view?.containerEl;
    const ghost=root?.querySelector('.bob-gap-ghost[data-bob-gap-ghost-pin="0930"]');
    const anchor=Array.from(root?.querySelectorAll('.cm-line')||[]).find((line)=>line.textContent.includes("Synthetic gap anchor"));
    if(!ghost||!anchor)return {rendered:Boolean(ghost),placed:false};
    const ghostRect=ghost.getBoundingClientRect(),anchorRect=anchor.getBoundingClientRect();
    const visible=(node,rect)=>node.getClientRects().length>0&&rect.width>0&&rect.height>0&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight;
    return {rendered:visible(ghost,ghostRect),anchorVisible:visible(anchor,anchorRect),placed:ghostRect.top>=anchorRect.bottom-1};
  })()`, (value) => value && value.rendered && value.anchorVisible && value.placed, "a visible Gaps ghost row below its source row");
  await clickTarget(client, '.bob-gap-ghost[data-bob-gap-ghost-pin="0930"]');
  const click = await waitFor(client, "window.__bobGapGhostOpen||null",
    (value) => value && value.date === fixture.isoDate && value.pin === "0930", "Gaps ghost click callback");
  const after = await client.evaluate(`(async()=>{
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(fixture.mainPath)});
    const source=file?await app.vault.cachedRead(file):null;
    return {sourceUnchanged:source===${JSON.stringify(expected[fixture.mainPath])},rangeErrorCount:(window.__bobGapGhostErrors||[]).length};
  })()`);
  if (!after.sourceUnchanged) throw new Error("Gaps ghost rendering or click changed source Markdown");
  if (after.rangeErrorCount) throw new Error("real CodeMirror reported a RangeError while rendering Gaps ghost rows");
  return { ...evidence, clickReceived: click.pin === "0930" && click.date === fixture.isoDate, sourceUnchanged: after.sourceUnchanged, rangeErrorCount: after.rangeErrorCount };
}

async function copyChipAction(client) {
  const current = await editorState(client);
  if (current.mode !== "source" || current.source) throw new Error("copy chip action requires Live Preview");
  await scrollEditorToLine(client, "copy: viewport synthetic payload");
  await waitFor(client, `(()=>{const root=app.workspace.activeLeaf?.view?.containerEl;
    const chip=root?.querySelector('.bob-copy-chip');
    if(!chip)return false;
    const r=chip.getBoundingClientRect();
    return chip.getClientRects().length>0&&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight;
  })()`, Boolean, "copy chip visible in Live Preview editor");
  await client.evaluate(`(()=>{
    const root=app.workspace.activeLeaf?.view?.containerEl;
    window.__bobViewportCopyFeedback={seen:false};
    if(!root)return false;
    const observer=new MutationObserver(()=>{
      if(root.querySelector(".bob-copy-chip.is-copied"))window.__bobViewportCopyFeedback.seen=true;
    });
    observer.observe(root,{subtree:true,attributes:true,attributeFilter:["class"]});
    window.__bobViewportCopyFeedback.observer=observer;
    return true;
  })()`);
  await clickTarget(client, ".bob-copy-chip");
  const copied = await waitFor(client, "navigator.clipboard.readText().catch(()=>null)", (value) => value === "viewport synthetic payload", "copy chip clipboard action", 8_000);
  // The success check mark and the hover tip are transient: Bob clears
  // is-copied after its feedback dwell, and the tip shows only while hovered.
  // A plugin reload legitimately drops both, so compare only after the pointer
  // leaves and the dwell expires, and record that the feedback did appear.
  await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  const settled = await waitFor(client, `(()=>{
    const root=app.workspace.activeLeaf?.view?.containerEl,feedback=window.__bobViewportCopyFeedback||{};
    const visibleTip=Array.from(root?.querySelectorAll(".bob-copy-chip-tip")||[]).some((tip)=>{
      const style=getComputedStyle(tip);return tip.getClientRects().length>0&&style.display!=="none"&&style.visibility!=="hidden"&&Number(style.opacity||1)>0;
    });
    return {seen:Boolean(feedback.seen),copied:Boolean(root?.querySelector(".bob-copy-chip.is-copied")),visibleTip};
  })()`, (value) => value && !value.copied && !value.visibleTip, "copy chip feedback dwell and hover tip settle", 6_000);
  await client.evaluate("(()=>{window.__bobViewportCopyFeedback?.observer?.disconnect?.();delete window.__bobViewportCopyFeedback;return true})()");
  if (!settled.seen) throw new Error("copy chip success feedback never appeared");
  return { copied: copied === "viewport synthetic payload", characters: copied.length, view: "live-preview",
    feedback: { copiedShown: true, settledBeforeComparison: true } };
}

function insertAtLine(source, line, text) {
  const lines = source.split("\n");
  const offset = lines.slice(0, line).join("\n").length + (line > 0 ? 1 : 0);
  return source.slice(0, offset) + text + source.slice(offset);
}

async function dependencyAction(client, fixture) {
  const targetSelector = ".bob-dep-chip";
  await scrollEditorToLine(client, "**DEPENDS ON:**");
  const present = await client.evaluate(`(()=>{const root=app.workspace.activeLeaf?.view?.containerEl;
    return Boolean(root?.querySelector(${JSON.stringify(targetSelector)}))})()`);
  if (!present) throw new Error("rendered cross-note dependency chip is missing");
  await clickTarget(client, targetSelector);
  const opened = await waitFor(client, "app.workspace.getActiveFile()?.path||null",
    (value) => value === fixture.targetPath, "dependency chip opens its target note", 10_000);
  return { openedTarget: opened === fixture.targetPath };
}

async function waitForChild(child, timeoutMs = 4000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} resolve(); }, timeoutMs);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
  });
}

async function run(args) {
  const provenance = pluginProvenance();
  const fixture = fixtureLib.buildFixture(args.fixtureDate || new Date().toISOString().slice(0, 10));
  const executable = findExecutable(args.executable);
  if (!executable) throw new Error("Obsidian Electron was not found; pass -e or set OBSIDIAN_BIN");
  const scratchRun = scratchLifecycle.createScratch({ root: process.platform === "linux" ? "/tmp" : os.tmpdir(), prefix: "bob-editor-viewport-" });
  const scratchRoot = scratchRun.dir;
  const vault = path.join(scratchRoot, "vault");
  const profile = path.join(scratchRoot, "profile");
  const xdg = path.join(scratchRoot, "xdg");
  const shim = path.join(scratchRoot, "shim");
  const obsidianLog = path.join(scratchRoot, "obsidian.log");
  const bobLog = path.join(scratchRoot, "bob-commands.jsonl");
  const setup = installVault(vault, profile, xdg, fixture);
  writeBobShim(shim, bobLog);
  const vaultReal = fs.realpathSync(vault);
  const profileReal = fs.realpathSync(profile);
  const env = taskReqs.launchEnv({
    HOME: profileReal, BOB_DIR: vaultReal, BOB_CONFIG_FILE: path.join(xdg, "bob", "config.yml"),
    XDG_CONFIG_HOME: xdg, XDG_STATE_HOME: path.join(xdg, "state"), TMPDIR: "/tmp",
    PATH: shim + path.delimiter + process.env.PATH, BOB_E2E_COMMAND_LOG: bobLog, NO_COLOR: "1",
    BOB_BIN: process.env.BOB_BIN || "",
  });
  const port = await freePort();
  const logFd = fs.openSync(obsidianLog, "w");
  const child = spawn(executable, ["--no-sandbox", "--user-data-dir=" + profileReal,
    "--remote-debugging-port=" + port, "--remote-allow-origins=http://127.0.0.1/*", vaultReal], {
    cwd: vaultReal, env, detached: true, stdio: ["ignore", logFd, logFd],
  });
  fs.closeSync(logFd);
  let exited = false;
  child.once("exit", () => { exited = true; });
  let client = null;
  const steps = [];
  const expected = {
    [fixture.mainPath]: fixture.main,
    [fixture.bankPath]: fixture.bank,
    [fixture.bankHubPath]: fixture.bankHub,
    [fixture.targetPath]: fixture.target,
  };
  const report = {
    schemaVersion: 1,
    pass: false,
    startedAt: new Date().toISOString(),
    fixture: {
      date: fixture.isoDate,
      lineCount: fixture.main.split("\n").length,
      syntheticNotes: 4,
      tasksPlugin: setup.tasksPlugin,
      dataviewPlugin: setup.dataviewPlugin,
      dataviewPillsEnabled: true,
    },
    provenance,
    loadedPlugins: [],
    steps,
    actions: {},
    failures: [],
  };
  let success = false;
  try {
    client = await selectTarget(port, vaultReal, () => exited);
    await client.call("Runtime.enable");
    await waitFor(client, "Boolean(app.workspace?.layoutReady)", Boolean, "workspace layout", 60_000);
    await trustPlugins(client);
    const loadedRequiredPlugins = [TASKS_ID, DATAVIEW_ID];
    for (const id of loadedRequiredPlugins) await waitFor(client,
      `Boolean(app.plugins?.plugins?.[${JSON.stringify(id)}])`, Boolean, id + " plugin", 35_000);
    const pluginReadiness = await waitFor(client, `(()=>{
      const tasks=app.plugins?.plugins?.[${JSON.stringify(TASKS_ID)}];
      const dataview=app.plugins?.plugins?.[${JSON.stringify(DATAVIEW_ID)}];
      const getTasks=tasks&&(typeof tasks.getTasks==="function"?tasks.getTasks.bind(tasks):null);
      let taskCount=-1;
      try { const rows=getTasks?getTasks():null; if(Array.isArray(rows))taskCount=rows.length; } catch (_) {}
      const settings=dataview?.settings||{};
      return {tasksLoaded:Boolean(tasks),taskCount,dataviewLoaded:Boolean(dataview),
        pills:settings.prettyRenderInlineFieldsInLivePreview===true};
    })()`,
    (value) => value && value.tasksLoaded && value.taskCount > 0 && value.dataviewLoaded && value.pills,
    "Tasks rows, Dataview, and Live Preview inline-field pills", 35_000);
    report.fixture.taskCount = pluginReadiness.taskCount;
    report.appVersion = await client.evaluate("app.version||null");
    report.loadedPlugins = await client.evaluate(`(${JSON.stringify([...PLUGINS, TASKS_ID, DATAVIEW_ID])}).map((id)=>{
      const plugin=app.plugins?.plugins?.[id];
      return {id,loaded:Boolean(plugin),version:plugin?.manifest?.version||app.plugins?.manifests?.[id]?.version||null};
    })`);
    await seedGapGhostFixture(client, fixture);
    await openNote(client, fixture.mainPath, "live");
    const initial = await waitFor(client,
      `(()=>{const leaf=app.workspace.activeLeaf;return {path:leaf?.view?.file?.path||null,lines:leaf?.view?.editor?.lineCount?.()||0,mode:leaf?.view?.getMode?.()||null}})()`,
      (value) => value.path === fixture.mainPath && value.lines >= fixtureLib.FILLER_LINES && value.mode === "source",
      "long Live Preview editor", 30_000);
    report.editor = { path: initial.path, lineCount: initial.lines, mode: "live-preview" };
    report.gapsRendering = await checkGapGhostRendering(client, fixture, expected);
    const baseline = await snapshot(client);
    const baselineClasses = fixtureLib.snapshotSummary(baseline).classes;
    report.initialDecorationClasses = baselineClasses;
    report.providerFamilies = { daily: [], bank: [] };
    await setCursorLine(client, "## Work");
    await scrollEditorToLine(client, "[dependsOn:: viewport-target]");
    const dataviewPill = await waitFor(client,
      visibleInEditorExpression('.dataview.inline-field-key[data-dv-key="dependsOn"]'),
      (value) => value && value.visible,
      "visible Dataview inline-field pill in active editor", 12_000);
    report.fixture.dataviewFieldPillVisible = dataviewPill.visible;
    await captureStep({ client, vault, expected, steps, label: "initial-live-preview" });

    await openNote(client, fixture.bankPath, "live");
    await scrollEditorToLine(client, "$12.00 Synthetic bank row");
    const bankFamilies = await visibleFamilyReport(client, [{
      family: "bank rows", needle: "$12.00 Synthetic bank row", selector: ".bob-bank-mark-amount",
    }]);
    report.providerFamilies.bank = bankFamilies;
    await captureStep({ client, vault, expected, steps, label: "canonical-bank-row-visible" });
    await openNote(client, fixture.mainPath, "live");
    await scrollEditorToLine(client, "#task Priority and date probe");
    report.providerFamilies.daily.push(...await visibleFamilyReport(client, [
      { family: "priority", needle: "#task Priority and date probe", selector: ".bob-priority-mark" },
      { family: "date", needle: "[scheduled:: ", selector: ".bob-date-mark" },
      { family: "task themes", needle: "[theme:: WRITE]", selector: "[data-bob-type]" },
      { family: "requirements", needle: "Requirement owner", selector: "[data-bob-req]" },
      { family: "drawers", needle: "**NOTES**", selector: "[data-bob-drawer]" },
      { family: "task anatomy", needle: "**NOTES**", selector: "[data-bob-anatomy-role]" },
      { family: "dependency rows", needle: "**DEPENDS ON:**", selector: ".bob-dep-chip" },
      { family: "BLOCKS rows", needle: "**BLOCKS:**", selector: ".bob-blocks-chip" },
      { family: "relation rows", needle: "**LINKS:**", selector: ".bob-relation-chip" },
      { family: "task links", needle: "target task", selector: ".bob-task-link-mark" },
      { family: "copy chips", needle: "copy: viewport synthetic payload", selector: ".bob-copy-chip" },
      { family: "command chips", needle: "run: bob version", selector: ".bob-run-chip" },
      { family: "daily Events rows", needle: "Synthetic event", selector: ".bob-calendar-event-time" },
      { family: "daily Pomodoros rows", needle: "[t:: 10m]", selector: ".bob-pomo-theme, .bob-event-link-time" },
    ]));
    for (const family of [...report.providerFamilies.daily, ...report.providerFamilies.bank]) {
      if (!family.visible) report.failures.push("provider family is not observably rendered: " + family.family);
    }
    await captureStep({ client, vault, expected, steps, label: "daily-provider-families-visible" });

    const far = await setScroll(client, "end");
    if (far.top < 1000) throw new Error("long note did not scroll far enough to exercise the virtual viewport");
    await captureStep({ client, vault, expected, steps, label: "scroll-to-end" });
    await setScroll(client, "start");
    await captureStep({ client, vault, expected, steps, label: "scroll-back-to-start" });

    const headingFold = await toggleFoldAt(client, "## Work", true);
    await captureStep({ client, vault, expected, steps, label: "fold-heading" });
    await toggleFoldAt(client, "## Work", false);
    await captureStep({ client, vault, expected, steps, label: "unfold-heading" });
    await setCursorLine(client, "- [ ] #task Requirement owner");
    const listBefore = await editorState(client);
    await client.evaluate("app.workspace.activeLeaf.view.editor.foldMore()");
    const listFolded = await waitFor(client,
      "(()=>{const raw=app.workspace.activeLeaf.view.editor.getFoldOffsets?.();return Array.isArray(raw)?raw:(raw&&typeof raw[Symbol.iterator]==='function'?Array.from(raw):Object.keys(raw||{}))})()",
      (folds) => folds.length > 0, "list fold", 8_000);
    await captureStep({ client, vault, expected, steps, label: "fold-list-block" });
    await client.evaluate("app.workspace.activeLeaf.view.editor.foldLess()");
    await waitFor(client, "(()=>{const raw=app.workspace.activeLeaf.view.editor.getFoldOffsets?.();return Array.isArray(raw)?raw:(raw&&typeof raw[Symbol.iterator]==='function'?Array.from(raw):Object.keys(raw||{}))})()", (folds) => folds.length === 0, "list unfold", 8_000);
    await captureStep({ client, vault, expected, steps, label: "unfold-list-block" });
    report.foldProbe = { headingFoldCount: headingFold.folds, listFoldCount: listFolded.length, initialFoldCount: listBefore.folds.length };

    await setScroll(client, "end");
    const baselineMain = expected[fixture.mainPath];
    const editLineIndex = baselineMain.split("\n").findIndex((line) => line.includes("## Work"));
    if (editLineIndex < 0) throw new Error("synthetic editor insertion point is missing");
    await editLine(client, editLineIndex, "\n");
    expected[fixture.mainPath] = insertAtLine(baselineMain, editLineIndex, "\n");
    await captureStep({ client, vault, expected, steps, label: "insert-newline-above-viewport" });
    await client.evaluate(`(async()=>{
      const view=app.workspace.activeLeaf?.view,editor=view?.editor;
      const line=${editLineIndex};
      editor.replaceRange("",{line,ch:0},{line:line+1,ch:0});
      if(view?.save)await view.save();
      return true;
    })()`);
    expected[fixture.mainPath] = baselineMain;
    await sleep(400);
    await captureStep({ client, vault, expected, steps, label: "delete-newline-above-viewport" });

    const undoText = "<!-- viewport undo redo probe -->\n";
    await editLine(client, editLineIndex, undoText);
    const withUndoText = insertAtLine(baselineMain, editLineIndex, undoText);
    expected[fixture.mainPath] = withUndoText;
    await captureStep({ client, vault, expected, steps, label: "undo-redo-edit" });
    await client.evaluate(`(async()=>{const view=app.workspace.activeLeaf?.view,editor=view?.editor;if(typeof editor?.undo!=="function")throw new Error("editor undo API unavailable");editor.undo();if(view?.save)await view.save();return true})()`);
    await sleep(350);
    expected[fixture.mainPath] = baselineMain;
    await captureStep({ client, vault, expected, steps, label: "undo" });
    await client.evaluate(`(async()=>{const view=app.workspace.activeLeaf?.view,editor=view?.editor;if(typeof editor?.redo!=="function")throw new Error("editor redo API unavailable");editor.redo();if(view?.save)await view.save();return true})()`);
    await sleep(350);
    expected[fixture.mainPath] = withUndoText;
    await captureStep({ client, vault, expected, steps, label: "redo" });
    await client.evaluate(`(async()=>{const view=app.workspace.activeLeaf?.view,editor=view?.editor;if(typeof editor?.undo!=="function")throw new Error("editor undo API unavailable");editor.undo();if(view?.save)await view.save();return true})()`);
    await sleep(350);
    expected[fixture.mainPath] = baselineMain;
    await captureStep({ client, vault, expected, steps, label: "undo-restore" });

    report.modeProbe = { toSource: await setMode(client, true) };
    await captureStep({ client, vault, expected, steps, label: "switch-to-source-mode" });
    report.modeProbe.toLivePreview = await setMode(client, false);
    await captureStep({ client, vault, expected, steps, label: "switch-back-to-live-preview" });
    const selection = await setMultipleSelections(client);
    await captureStep({ client, vault, expected, steps, label: "multiple-nonempty-selections-enter-tokens" });
    await clearSelections(client);
    await captureStep({ client, vault, expected, steps, label: "multiple-selections-leave-tokens" });

    await openNote(client, fixture.targetPath, "live");
    await captureStep({ client, vault, expected, steps, label: "switch-to-cross-note-target" });
    await openNote(client, fixture.mainPath, "live");
    await captureStep({ client, vault, expected, steps, label: "switch-back-to-long-note" });
    report.selectionProbe = { count: selection.count, nonempty: true };

    await changeTargetMetadata(client, fixture, expected);
    await captureStep({ client, vault, expected, steps, label: "cross-note-metadata-only-refresh" });
    const timeMs = Math.floor(Date.now() / 60_000) * 60_000 + 60_000;
    const clock = await applyClockSeam(client, timeMs);
    await captureStep({ client, vault, expected, steps, label: "shared-clock-time-only-refresh",
      afterReload: () => applyClockSeam(client, timeMs) });
    report.clockProbe = { seam: "minuteTickerTick", instant: clock.iso };

    const beforeReload = await snapshot(client);
    await reloadPlugins(client);
    const afterReload = await snapshot(client);
    const reloadEqual = fixtureLib.snapshotEqual(beforeReload, afterReload);
    steps.push({ step: "disable-and-reenable-ledger-tools-and-chips", comparedWith: "pre-reload same-view snapshot",
      equal: reloadEqual, incremental: fixtureLib.snapshotSummary(beforeReload), rebuilt: fixtureLib.snapshotSummary(afterReload),
      noteBytes: { changedPaths: [], hashes: await checkNoteBytes(client, vault, expected) } });
    if (!reloadEqual) throw new Error("plugin disable/re-enable changed the decoration snapshot");

    try { report.actions.copyChip = await copyChipAction(client); }
    catch (error) {
      report.actions.copyChip = { copied: false, view: "live-preview" };
      report.failures.push("live copy-chip action failed: " + String(error && error.message || error).slice(0, 240));
    }
    await captureStep({ client, vault, expected, steps, label: "copy-chip-action" });
    try { report.actions.dependency = await dependencyAction(client, fixture); }
    catch (error) {
      report.actions.dependency = { openedTarget: false };
      report.failures.push("dependency-chip action failed: " + String(error && error.message || error).slice(0, 240));
    }
    await captureStep({ client, vault, expected, steps, label: "dependency-chip-opens-target" });
    await openNote(client, fixture.mainPath, "live");
    await captureStep({ client, vault, expected, steps, label: "return-to-live-preview-after-actions" });

    report.bobShim = bobShimSummary(bobLog);
    if (report.bobShim.unsupported > 0 || report.bobShim.calls < 0) {
      report.failures.push("Bob fixture shim received commands without canonical fixture responses");
    }
    const mismatches = steps.filter((item) => !item.equal).map((item) => item.step);
    report.pass = report.failures.length === 0 && mismatches.length === 0 &&
      Boolean(report.actions.copyChip?.copied) && Boolean(report.actions.dependency?.openedTarget);
    if (!report.pass) throw new Error("viewport acceptance recorded failed coverage or comparisons: " +
      JSON.stringify({ coverageFailures: report.failures, comparisonMismatches: mismatches }));
    success = true;
  } catch (error) {
    report.failures.push(String(error && error.message || error).slice(0, 1000));
    throw error;
  } finally {
    if (client) client.close();
    try { process.kill(-child.pid, "SIGTERM"); } catch (_) { try { child.kill("SIGTERM"); } catch (_) {} }
    await waitForChild(child);
    if (success) {
      report.pass = true;
      const reportPath = path.resolve(args.report || path.join(os.tmpdir(), "obsidian-editor-viewport-e2e.json"));
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
      process.stdout.write(`PASS real-Obsidian editor viewport probe (${steps.length} rebuild comparisons)\nReport: ${reportPath}\n`);
    } else {
      const reportPath = path.resolve(args.report || path.join(os.tmpdir(), "obsidian-editor-viewport-e2e.json"));
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
      process.stderr.write(`FAIL real-Obsidian editor viewport probe; sanitized report: ${reportPath}\n`);
    }
    scratchLifecycle.finishScratch(scratchRun, { success, keep: args.keep, log: (line) => process.stdout.write(line) });
  }
}

function selfTest() {
  const fixture = fixtureLib.buildFixture("2026-12-02");
  if (fixture.main.split("\n").length < 2000) throw new Error("fixture must be at least 2,000 lines");
  for (const token of ["scrollTop", "getFoldOffsets", "setSelections", "minuteTickerTick", "bob-copy-chip", "bob-dep-chip", "app.vault.adapter.read"]) {
    if (!fs.readFileSync(__filename, "utf8").includes(token)) throw new Error("viewport probe is missing " + token);
  }
  for (const token of ["seedGapGhostFixture", "checkGapGhostRendering", "data-bob-gap-ghost-pin", "sourceUnchanged"]) {
    if (!fs.readFileSync(__filename, "utf8").includes(token)) throw new Error("viewport probe is missing Gaps rendering coverage: " + token);
  }
  console.log("offline self-test complete (synthetic fixture and probe wiring; no Obsidian launched)");
}

async function main(argv = process.argv.slice(2)) {
  let args;
  try { args = parseArgs(argv); }
  catch (error) { process.stderr.write(String(error.message || error) + "\n" + HELP + "\n"); process.exitCode = 2; return; }
  if (args.help) { process.stdout.write(HELP + "\n"); return; }
  if (args.selfTest) {
    try { selfTest(); } catch (error) { process.stderr.write(String(error.stack || error) + "\n"); process.exitCode = 1; }
    return;
  }
  try { await run(args); }
  catch (error) { process.stderr.write(String(error && error.stack || error) + "\n"); process.exitCode = error && error.exitCode || 1; }
}

if (require.main === module) void main();
module.exports = { HELP, SNAPSHOT_EXPRESSION, parseArgs, selfTest, visibleInEditorExpression };
