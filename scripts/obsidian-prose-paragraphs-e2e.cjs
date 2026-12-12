#!/usr/bin/env node
// Real Obsidian acceptance for Bob Prose paragraph indentation. Uses an owned
// scratch vault/profile and never opens the live vault.
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const scratchLifecycle = require("./e2e-scratch.cjs");
const startupLib = require("./obsidian-startup-smoke-lib.cjs");

const repoRoot = path.resolve(__dirname, "..");
const PLUGIN_ID = "bob-articles";
const TIMEOUT_MS = 360_000;
const HELP = [
  "Usage: xvfb-run -a node scripts/obsidian-prose-paragraphs-e2e.cjs [options]",
  "",
  "Check Bob Prose paragraph rendering in a real Obsidian scratch vault.",
  "",
  "Options:",
  "  -e, --executable PATH  Obsidian Electron executable",
  "  -o, --out DIR          Screenshot directory outside the repository",
  "  -r, --report PATH      JSON report path",
  "  -k, --keep             Keep a successful scratch vault/profile",
  "  -s, --self-test        Run offline fixture checks only",
  "  -h, --help             Show this help",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, keep: false, selfTest: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const value = () => {
      const next = argv[++index];
      if (!next || next.startsWith("-")) throw new Error(token + " requires a value");
      return next;
    };
    if (token === "-e" || token === "--executable") args.executable = value();
    else if (token === "-o" || token === "--out") args.out = path.resolve(value());
    else if (token === "-r" || token === "--report") args.report = path.resolve(value());
    else if (token === "-k" || token === "--keep") args.keep = true;
    else if (token === "-s" || token === "--self-test") args.selfTest = true;
    else if (token === "-h" || token === "--help") args.help = true;
    else throw new Error("Unknown argument: " + token);
  }
  return args;
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function sha256(value) { return crypto.createHash("sha256").update(value).digest("hex"); }
function writeJson(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n"); }

function findExecutable(override) {
  const candidates = [override, process.env.OBSIDIAN_BIN, "/snap/bin/obsidian", "/snap/obsidian/current/app/obsidian"].filter(Boolean);
  return candidates.find((candidate) => {
    try { fs.accessSync(candidate, fs.constants.X_OK); return true; } catch (_) { return false; }
  }) || null;
}

function seedNotes() {
  const prose = [
    "---", 'type: "[[prose]]"', "---", "", "# Paragraph look", "", "> [!summary] A short dek", "",
    "Opening paragraph starts flush.", "This soft break joins the opening paragraph.", "", "→ [[outline trail]]", "",
    "Second paragraph gets the book indent.", "Its continuation carries the quiet joined mark.", "", "# Next heading", "",
    "Heading-following paragraph stays flush.", "", "- list item stays flush", "lazy list continuation stays flush", "",
    "    Four-space code stays code", "", "```text", "Fenced code stays code", "```", "",
    "Paragraph after code stays flush.", "", "TODO", "", "Paragraph after TODO stays flush.", "", "![[figure.png]]", "",
    "Paragraph after the figure stays flush.", "",
  ].join("\n");
  const stale = [
    "---", 'type: "[[prose]]"', "---", "", "# Stale-role check", "", "Existing paragraph.", "", "TODO", "",
    "Target paragraph must start flush until TODO becomes prose.", "",
  ].join("\n");
  const plain = ["---", 'type: "[[note]]"', "---", "", "# Plain note", "", "First plain paragraph.", "", "Second plain paragraph.", ""].join("\n");
  return { "paragraphs.md": prose, "stale.md": stale, "plain.md": plain };
}

function setupScratch(run) {
  const vaultDir = path.join(run.dir, "vault");
  const profileDir = path.join(run.dir, "profile");
  const homeDir = path.join(run.dir, "home");
  const xdgDir = path.join(run.dir, "xdg");
  fs.mkdirSync(vaultDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(xdgDir, { recursive: true });
  const notes = seedNotes();
  for (const [name, contents] of Object.entries(notes)) fs.writeFileSync(path.join(vaultDir, name), contents);

  const pluginDir = path.join(vaultDir, ".obsidian", "plugins", PLUGIN_ID);
  fs.mkdirSync(pluginDir, { recursive: true });
  const sourceDir = path.join(repoRoot, "plugins", PLUGIN_ID);
  for (const name of ["manifest.json", "main.js", "styles.css"]) fs.copyFileSync(path.join(sourceDir, name), path.join(pluginDir, name));
  writeJson(path.join(pluginDir, "data.json"), {
    formatOnLeave: false, formatOnSave: false, staleNumberHints: false, articleTypeface: "serif",
  });
  writeJson(path.join(vaultDir, ".obsidian", "community-plugins.json"), [PLUGIN_ID]);
  writeJson(path.join(vaultDir, ".obsidian", "core-plugins.json"), ["file-explorer", "command-palette", "editor-status"]);
  writeJson(path.join(vaultDir, ".obsidian", "app.json"), {
    livePreview: true, vimMode: true, showLineNumber: true,
  });
  writeJson(path.join(vaultDir, ".obsidian", "appearance.json"), { theme: "obsidian", cssTheme: "" });
  const vaultRealPath = fs.realpathSync(vaultDir);
  const vaultId = crypto.randomBytes(8).toString("hex");
  writeJson(path.join(profileDir, "obsidian.json"), {
    vaults: { [vaultId]: { path: vaultRealPath, ts: Date.now(), open: true } },
  });
  return {
    vaultDir, profileDir, homeDir, xdgDir,
    vaultRealPath,
    noteHashes: Object.fromEntries(Object.keys(notes).map((name) => [name, sha256(Buffer.from(notes[name]))])),
  };
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch (_) { return; }
      const item = this.pending.get(message.id);
      if (!item) return;
      this.pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(new Error(item.method + ": " + message.error.message));
      else item.resolve(message.result || {});
    });
    socket.addEventListener("close", () => {
      this.closed = true;
      for (const item of this.pending.values()) {
        clearTimeout(item.timer);
        item.reject(new Error(item.method + ": CDP socket closed"));
      }
      this.pending.clear();
    });
  }

  static async connect(endpoint) {
    const WebSocketClient = globalThis.WebSocket;
    if (typeof WebSocketClient !== "function") throw new Error("Run with Node's --experimental-websocket support");
    const socket = new WebSocketClient(endpoint);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP connect timed out")), 15_000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("CDP connect failed")); }, { once: true });
    });
    return new CdpClient(socket);
  }

  call(method, params = {}, timeoutMs = 15_000) {
    if (this.closed) return Promise.reject(new Error(method + ": CDP socket is closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + " timed out")); }, timeoutMs);
      this.pending.set(id, { method, resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression, timeoutMs = 15_000) {
    const result = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (result.exceptionDetails) throw new Error("CDP evaluate failed: " + JSON.stringify(result.exceptionDetails).slice(0, 400));
    return result.result ? result.result.value : undefined;
  }
}

async function selectTarget(port, vaultPath, childState) {
  const deadline = Date.now() + 60_000;
  let lastError = "";
  let lastTarget = "";
  let lastVaultPath = null;
  while (Date.now() < deadline) {
    if (childState.exit) throw new Error("Obsidian exited before opening the scratch vault: " + childState.exit);
    let targets = [];
    try {
      targets = await new Promise((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, path: "/json/list" }, (response) => {
          let body = "";
          response.on("data", (chunk) => { body += chunk; });
          response.on("end", () => {
            try { resolve(response.statusCode === 200 ? JSON.parse(body) : []); }
            catch (error) { reject(error); }
          });
        });
        request.once("error", reject);
        request.setTimeout(3000, () => request.destroy(new Error("DevTools HTTP request timed out")));
      });
    } catch (error) { lastError = String(error && error.message || error); }
    for (const target of Array.isArray(targets) ? targets : []) {
      if (target.type !== "page" || !target.webSocketDebuggerUrl) continue;
      lastTarget = String(target.title || target.url || target.type);
      let probe = null;
      try {
        probe = await CdpClient.connect(target.webSocketDebuggerUrl);
        const pathValue = await probe.evaluate("window.app?.vault?.adapter?.basePath||null", 5000);
        lastVaultPath = pathValue;
        if (startupLib.verifyVaultPath(pathValue, vaultPath)) return target.webSocketDebuggerUrl;
      } catch (error) { lastError = String(error && error.message || error); }
      finally { if (probe && !probe.closed) probe.socket.close(); }
    }
    await sleep(250);
  }
  throw new Error("No Obsidian page opened the scratch vault" + (lastError ? ": " + lastError.slice(0, 200) : "")
    + ` (last target=${lastTarget || "none"}, vaultPath=${String(lastVaultPath)})`);
}

async function waitFor(client, expression, predicate, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await client.evaluate("(() => { try { return (" + expression + "); } catch (_) { return null; } })()").catch(() => null);
    if (predicate(last)) return last;
    await sleep(200);
  }
  throw new Error("Timed out waiting for " + label + "; last=" + JSON.stringify(last));
}

async function openNote(client, notePath, mode) {
  const state = mode === "reading" ? { mode: "preview", source: false }
    : { mode: "source", source: mode === "source" };
  const result = await client.evaluate(`(async()=>{
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(notePath)});
    if(!file)return {ok:false};
    const leaf=app.workspace.getLeaf(false);
    await leaf.openFile(file,{state:${JSON.stringify(state)}});
    if(leaf.view?.setState) await leaf.view.setState({...leaf.view.getState(),...${JSON.stringify(state)}},{history:false});
    app.workspace.setActiveLeaf(leaf,{focus:true});
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return {ok:Boolean(leaf.view?.editor),path:leaf.view?.file?.path||null,mode:leaf.view?.getMode?.()||null,source:Boolean(leaf.view?.getState?.()?.source)};
  })()`, 30_000);
  if (!result || !result.ok) throw new Error("Could not open scratch note " + notePath);
  await sleep(350);
  return result;
}

async function waitForLineClass(client, text, className, timeoutMs = 15_000) {
  const needle = JSON.stringify(text);
  return waitFor(client, `(() => {
    const rows=Array.from(document.querySelectorAll('.markdown-source-view .cm-line'));
    const row=rows.find((el)=>String(el.textContent||'').includes(${needle}));
    return row?{className:row.className,textIndent:getComputedStyle(row).textIndent,rect:{x:row.getBoundingClientRect().x,y:row.getBoundingClientRect().y}}:null;
  })()`, (value) => value && String(value.className).includes(className), text + " line " + className, timeoutMs);
}

async function setSourceMode(client, source) {
  return client.evaluate(`(async()=>{
    const leaf=app.workspace.activeLeaf,view=leaf?.view;
    if(!view?.getState)return false;
    if(Boolean(view.getState().source)!==${source ? "true" : "false"}) app.commands.executeCommandById('editor:toggle-source');
    const deadline=performance.now()+4000;
    while(performance.now()<deadline&&Boolean(view.getState().source)!==${source ? "true" : "false"}) await new Promise(r=>setTimeout(r,20));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return Boolean(view.getState().source)===${source ? "true" : "false"};
  })()`);
}

async function capture(client, outDir, name, width) {
  await client.call("Emulation.setDeviceMetricsOverride", { width, height: 950, deviceScaleFactor: 1, mobile: false }).catch(() => {});
  await client.evaluate("new Promise((r)=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  const image = await client.call("Page.captureScreenshot", { format: "png", fromSurface: true }, 20_000);
  const file = path.join(outDir, name + ".png");
  fs.writeFileSync(file, Buffer.from(image.data, "base64"));
  return file;
}

async function setTheme(client, theme) {
  await client.evaluate(`(()=>{document.body.classList.remove('theme-light','theme-dark');document.body.classList.add(${JSON.stringify(theme === "dark" ? "theme-dark" : "theme-light")});return true})()`);
  await sleep(250);
}

function selfTest() {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, "plugins", PLUGIN_ID, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "0.7.0");
  assert.ok(fs.existsSync(path.join(repoRoot, "plugins", PLUGIN_ID, "main.js")), "built plugin exists");
  const fixtures = seedNotes();
  assert.match(fixtures["paragraphs.md"], /Second paragraph gets the book indent/);
  assert.match(fixtures["stale.md"], /TODO[\s\S]*Target paragraph/);
  const runnerSource = fs.readFileSync(__filename, "utf8");
  for (const token of ["e2e-scratch.cjs", "Page.captureScreenshot", "bob-prose-joined", "textIndent", "getCursor", "sha256"]) {
    assert.ok(runnerSource.includes(token), "runner source covers " + token);
  }
  console.log("offline self-test complete (not an Obsidian pass)");
}

async function runE2e(args) {
  const executable = findExecutable(args.executable);
  if (!executable) throw Object.assign(new Error("Obsidian executable not found; pass -e PATH"), { exitCode: 2 });
  if (!process.env.DISPLAY && !process.env.XVFB_RUN_TMPDIR) {
    throw Object.assign(new Error("No X display; run under xvfb-run -a"), { exitCode: 2 });
  }
  const outDir = args.out || path.join(os.tmpdir(), "bob-prose-paragraphs-shots-" + Date.now());
  const resolvedOut = path.resolve(outDir);
  const relative = path.relative(repoRoot, resolvedOut);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    throw Object.assign(new Error("Screenshot output must be outside this repository"), { exitCode: 2 });
  }
  fs.mkdirSync(resolvedOut, { recursive: true });

  const run = scratchLifecycle.createScratch({ root: os.tmpdir(), prefix: "bob-prose-paragraphs-" });
  const scratch = setupScratch(run);
  const report = { pass: false, executable, vault: scratch.vaultRealPath, screenshots: [], checks: [], obsidianVersion: null };
  const check = (name, ok, details = "") => {
    report.checks.push({ name, ok: Boolean(ok), details });
    console.log((ok ? "PASS " : "FAIL ") + name + (details ? " (" + String(details).slice(0, 240) + ")" : ""));
    if (!ok) throw new Error("Acceptance check failed: " + name + (details ? " — " + details : ""));
  };

  const port = await freePort();
  const child = spawn(executable, [
    "--no-sandbox", "--user-data-dir=" + scratch.profileDir, "--remote-debugging-port=" + port,
    "--remote-allow-origins=http://127.0.0.1/*", scratch.vaultRealPath,
  ], {
    cwd: scratch.vaultRealPath,
    env: { ...process.env, HOME: scratch.homeDir, XDG_CONFIG_HOME: scratch.xdgDir, TMPDIR: os.tmpdir() },
    stdio: "ignore",
  });
  const childState = { exit: "" };
  child.once("exit", (code, signal) => { childState.exit = "code=" + code + " signal=" + (signal || "none"); });
  let client = null;
  let successful = false;
  try {
    const endpoint = await selectTarget(port, scratch.vaultRealPath, childState);
    client = await CdpClient.connect(endpoint);
    await client.call("Page.enable");
    await client.call("Runtime.enable");
    await waitFor(client, "Boolean(window.app&&window.app.workspace&&window.app.workspace.layoutReady)", Boolean, "Obsidian layout ready", 45_000);
    await waitFor(client, `(() => {
      if(window.app?.plugins?.plugins?.[${JSON.stringify(PLUGIN_ID)}])return 'loaded';
      const button=Array.from(document.querySelectorAll('button')).find((node)=>/Trust author and enable plugins/i.test(node.textContent||''));
      if(button){button.click();return 'trusted';}
      return null;
    })()`, Boolean, "plugin trust/startup", 30_000);
    await waitFor(client, `Boolean(window.app?.plugins?.plugins?.[${JSON.stringify(PLUGIN_ID)}])`, Boolean, "Bob Prose plugin loaded", 35_000);
    report.obsidianVersion = await client.evaluate("window.app.version||((/obsidian\\/([\\d.]+)/i.exec(navigator.userAgent)||[])[1]||null)").catch(() => null);
    const pluginVersion = await client.evaluate(`window.app.plugins.manifests[${JSON.stringify(PLUGIN_ID)}]?.version||null`);
    check("Bob Prose 0.7.0 loads", pluginVersion === "0.7.0", "Obsidian " + String(report.obsidianVersion || "unknown"));

    const opened = await openNote(client, "paragraphs.md", "live");
    check("Live Preview opens", opened.source === false && opened.mode === "source", JSON.stringify(opened));
    const indent = await waitForLineClass(client, "Second paragraph gets the book indent.", "bob-prose-indent");
    check("eligible paragraph has a nonzero first-line indent", indent.textIndent !== "0px", indent.textIndent);
    const joined = await waitForLineClass(client, "Its continuation carries the quiet joined mark.", "bob-prose-joined");
    check("soft-break continuation has joined marker", joined.className.includes("bob-prose-joined"));

    const excluded = await client.evaluate(`(()=>{
      const find=(needle)=>Array.from(document.querySelectorAll('.markdown-source-view .cm-line')).find((el)=>String(el.textContent||'').includes(needle));
      const keys=['# Paragraph look','→ [[outline trail]]','- list item','lazy list continuation','Four-space code stays code','Fenced code stays code','Heading-following paragraph stays flush','Paragraph after code stays flush','Paragraph after TODO stays flush','Paragraph after the figure stays flush'];
      return Object.fromEntries(keys.map((key)=>{const line=find(key);return[key,line?line.classList.contains('bob-prose-indent'):false]}));
    })()`);
    check("headings, trails, lists, code, TODO and figures stay flush", Object.values(excluded).every((value) => value === false), JSON.stringify(excluded));

    const caret = await client.evaluate(`(()=>{
      const view=app.workspace.activeLeaf?.view,editor=view?.editor;
      const lines=editor?.getValue?.().split('\\n')||[];
      const line=lines.findIndex((value)=>value.includes('Second paragraph gets the book indent.'));
      if(line<0||!editor?.setCursor)return {ok:false};
      editor.setCursor({line,ch:0});
      const cursor=editor.getCursor();
      const row=Array.from(document.querySelectorAll('.markdown-source-view .cm-line')).find((el)=>String(el.textContent||'').includes('Second paragraph gets the book indent.'));
      const gutter=document.querySelector('.markdown-source-view .cm-gutters');
      return {ok:cursor.line===line&&cursor.ch===0,line:cursor.line,ch:cursor.ch,textIndent:row?getComputedStyle(row).textIndent:null,
        gutterWidth:gutter?Math.round(gutter.getBoundingClientRect().width*100)/100:null,
        gutterRows:gutter?Array.from(gutter.querySelectorAll('.cm-gutterElement')).map((el)=>String(el.textContent||'').trim()).filter(Boolean):[]};
    })()`);
    check("caret can sit at column zero of an indented line", Boolean(caret.ok), JSON.stringify(caret));
    const beforeMotion = await client.evaluate("({value:app.workspace.activeLeaf.view.editor.getValue(),cursor:app.workspace.activeLeaf.view.editor.getCursor(),gutter:Array.from(document.querySelectorAll('.cm-gutters .cm-gutterElement')).map((el)=>String(el.textContent||'').trim()).filter(Boolean)})");
    const dispatchVimKey = async (key) => {
      const keyCode = key.toUpperCase().charCodeAt(0);
      await client.call("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: "Key" + key.toUpperCase(), windowsVirtualKeyCode: keyCode });
      await client.call("Input.dispatchKeyEvent", { type: "keyUp", key, code: "Key" + key.toUpperCase(), windowsVirtualKeyCode: keyCode });
      await sleep(80);
      return client.evaluate("app.workspace.activeLeaf.view.editor.getCursor()");
    };
    const afterJ = await dispatchVimKey("j");
    const afterK = await dispatchVimKey("k");
    const afterMotion = await client.evaluate("({value:app.workspace.activeLeaf.view.editor.getValue(),cursor:app.workspace.activeLeaf.view.editor.getCursor(),gutter:Array.from(document.querySelectorAll('.cm-gutters .cm-gutterElement')).map((el)=>String(el.textContent||'').trim()).filter(Boolean),gutterWidth:(()=>{const e=document.querySelector('.markdown-source-view .cm-gutters');return e?Math.round(e.getBoundingClientRect().width*100)/100:null})()})");
    check("Vim j/k and line-number gutter remain stable", beforeMotion.value === afterMotion.value && afterJ.line === beforeMotion.cursor.line + 1 && afterK.line === beforeMotion.cursor.line && afterMotion.cursor.ch === 0 && afterMotion.gutterWidth === caret.gutterWidth && JSON.stringify(beforeMotion.gutter) === JSON.stringify(afterMotion.gutter), JSON.stringify({ before: beforeMotion.cursor, afterJ, afterK: afterMotion.cursor, gutter: afterMotion.gutter }));

    const joinedGeometry = await client.evaluate(`(()=>{
      const row=Array.from(document.querySelectorAll('.markdown-source-view .cm-line')).find((el)=>String(el.textContent||'').includes('Its continuation carries the quiet joined mark.'));
      if(!row)return null;
      const firstText=()=>{const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);let node;while((node=walker.nextNode()))if(node.nodeValue.trim())return node;return null};
      const measure=()=>{const node=firstText();if(!node)return null;const range=document.createRange();range.setStart(node,0);range.setEnd(node,1);return Math.round(range.getBoundingClientRect().x*100)/100};
      const marked=measure();row.classList.remove('bob-prose-joined');const plain=measure();row.classList.add('bob-prose-joined');
      return {marked,plain,delta:Math.abs(marked-plain)};
    })()`);
    check("joined marker does not move the continuation text", Boolean(joinedGeometry && joinedGeometry.delta === 0), JSON.stringify(joinedGeometry));

    await setTheme(client, "light");
    report.screenshots.push(await capture(client, resolvedOut, "prose-live-light", 950));
    check("light theme keeps the indent", (await waitForLineClass(client, "Second paragraph gets the book indent.", "bob-prose-indent")).textIndent !== "0px");
    await setTheme(client, "dark");
    report.screenshots.push(await capture(client, resolvedOut, "prose-live-dark", 950));
    await client.call("Emulation.setDeviceMetricsOverride", { width: 620, height: 950, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    report.screenshots.push(await capture(client, resolvedOut, "prose-live-narrow", 620));
    check("narrow pane keeps the indent", (await waitForLineClass(client, "Second paragraph gets the book indent.", "bob-prose-indent")).textIndent !== "0px");

    check("source mode switches cleanly", await setSourceMode(client, true));
    const sourceIndent = await client.evaluate(`(()=>{const row=Array.from(document.querySelectorAll('.markdown-source-view .cm-line')).find((el)=>String(el.textContent||'').includes('Second paragraph gets the book indent.'));return row?{className:row.className,textIndent:getComputedStyle(row).textIndent}:null})()`);
    check("Source mode remains raw", Boolean(sourceIndent && sourceIndent.textIndent === "0px"));
    check("return to Live Preview", await setSourceMode(client, false));

    const reading = await openNote(client, "paragraphs.md", "reading");
    check("Reading view opens", reading.mode === "preview", JSON.stringify(reading));
    const readingParagraph = await waitFor(client, `(()=>{
      const p=Array.from(document.querySelectorAll('.bob-article .markdown-rendered p,.bob-article .markdown-preview-view p')).find((el)=>String(el.textContent||'').includes('Second paragraph gets the book indent.'));
      return p?{className:p.className,textIndent:getComputedStyle(p).textIndent,inElP:Boolean(p.closest('.el-p'))}:null;
    })()`, (value) => value && String(value.className).includes("bob-prose-indent"), "Reading paragraph indentation", 20_000);
    check("Reading indent lands on paragraph inside Obsidian wrapper", readingParagraph.inElP && readingParagraph.textIndent !== "0px", JSON.stringify(readingParagraph));
    report.screenshots.push(await capture(client, resolvedOut, "prose-reading-dark", 950));

    await openNote(client, "stale.md", "reading");
    const initialTarget = await waitFor(client, `(()=>Array.from(document.querySelectorAll('.bob-article p')).find((el)=>String(el.textContent||'').includes('Target paragraph must start flush')))()`, Boolean, "stale-role target paragraph");
    check("TODO keeps the Reading target flush", await client.evaluate(`(()=>{const p=Array.from(document.querySelectorAll('.bob-article p')).find((el)=>String(el.textContent||'').includes('Target paragraph must start flush'));return Boolean(p&&!p.classList.contains('bob-prose-indent'))})()`));
    await openNote(client, "stale.md", "live");
    const inserted = await client.evaluate(`(()=>{
      const view=app.workspace.activeLeaf?.view,cm=view?.editor?.cm;
      const text=cm?.state?.doc?.toString?.()||'';const from=text.indexOf('TODO');
      if(from<0)return false;
      app.vault.modify=async()=>{};
      cm.dispatch({changes:{from,to:from+4,insert:'Inserted paragraph.'}});
      return cm.state.doc.toString().includes('Inserted paragraph.');
    })()`);
    check("insert paragraph above the stale-role target", inserted);
    await openNote(client, "stale.md", "reading");
    const refreshedTarget = await waitFor(client, `(()=>Array.from(document.querySelectorAll('.bob-article p')).find((el)=>String(el.textContent||'').includes('Target paragraph must start flush')))()`, Boolean, "rerendered stale-role target", 20_000);
    const staleIndented = await client.evaluate(`(()=>{const p=Array.from(document.querySelectorAll('.bob-article p')).find((el)=>String(el.textContent||'').includes('Target paragraph must start flush'));return Boolean(p&&p.classList.contains('bob-prose-indent'))})()`);
    check("Reading rerender updates the next paragraph after predecessor changes", staleIndented, String(refreshedTarget && refreshedTarget.className));

    await openNote(client, "plain.md", "live");
    const plainState = await client.evaluate(`(()=>({scoped:document.querySelectorAll('.bob-article').length,indented:document.querySelectorAll('.bob-prose-indent').length}))()`);
    check("non-prose note stays untouched", plainState.scoped === 0 && plainState.indented === 0, JSON.stringify(plainState));

    const hashes = {};
    for (const name of Object.keys(scratch.noteHashes)) hashes[name] = sha256(fs.readFileSync(path.join(scratch.vaultDir, name)));
    check("scratch note file hashes are unchanged", Object.keys(hashes).every((name) => hashes[name] === scratch.noteHashes[name]), JSON.stringify(hashes));
    report.pass = true;
    successful = true;
  } finally {
    if (client && !client.closed) {
      try { client.socket.close(); } catch (_) {}
    }
    try { child.kill("SIGTERM"); } catch (_) {}
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 5000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    if (args.report) fs.writeFileSync(args.report, JSON.stringify(report, null, 2) + "\n");
    if (!successful && !report.pass) process.stderr.write("E2E FAIL\n");
    scratchLifecycle.finishScratch(run, { success: successful, keep: args.keep });
  }
  console.log("E2E PASS");
  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP); return; }
  if (args.selfTest) { selfTest(); return; }
  const timer = setTimeout(() => { console.error("overall timeout after " + TIMEOUT_MS + " ms"); process.exitCode = 2; }, TIMEOUT_MS);
  timer.unref();
  await runE2e(args);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(String(error && error.stack || error));
    process.exitCode = error && error.exitCode ? error.exitCode : 1;
  });
}

module.exports = { parseArgs, findExecutable, seedNotes, selfTest };
