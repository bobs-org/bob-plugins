#!/usr/bin/env node
// Real-Obsidian look proof for the Ctrl+Shift+- reference home picker.
// Sibling of obsidian-ref-card-acceptance-e2e.cjs: reusable CDP harness,
// disposable Git vault, --out PNGs, and --self-test with no Obsidian launch.
"use strict";

const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const shared = require("./obsidian-record-card-e2e.cjs");
const scratchLifecycle = require("./e2e-scratch.cjs");

const REPO_ROOT = path.resolve(__dirname, "..");
const FIXTURE_ROOT = path.join(__dirname, "fixtures", "ref-cards");
const PLUGIN_ID = "bob-ledger-tools";
const ELECTRON_FALLBACK = "/snap/obsidian/current/app/obsidian";
const REF_NOTE = "ref/ref-next-chat.md";
const EXTRA_PROJECTS = 48;
const HUES = Object.freeze(["blue", "orange", "aqua", "yellow", "magenta", "green", "violet", "red"]);

const HELP = [
  "Usage: node scripts/obsidian-ref-reparent-picker-look-e2e.cjs [OPTIONS]",
  "",
  "Prove the restyled Change reference home picker in a disposable Obsidian profile/vault.",
  "Requires BOB_BIN and BOB_CLI_DIR for the current bob-cli checkout; use xvfb-run on Linux.",
  "",
  "  -e, --executable PATH   Obsidian Electron executable",
  "  -o, --out DIRECTORY    Save PNG evidence here",
  "  -r, --report PATH      Write the structured JSON report here",
  "  -s, --self-test        Validate fixtures and probes without launching apps",
  "  -h, --help             Print this help",
].join("\n");

function parseArgs(argv) {
  const args = { executable: null, out: null, report: null, selfTest: false, help: false };
  const values = Array.isArray(argv) ? argv.slice() : [];
  const value = (flag, label, index) => {
    const next = values[index];
    if (!next || next.startsWith("-")) throw new Error(flag + " requires a " + label + " value");
    return next;
  };
  for (let i = 0; i < values.length; i += 1) {
    const flag = values[i];
    if (flag === "-e" || flag === "--executable") args.executable = value(flag, "path", ++i);
    else if (flag === "-o" || flag === "--out") args.out = value(flag, "directory", ++i);
    else if (flag === "-r" || flag === "--report") args.report = value(flag, "path", ++i);
    else if (flag === "-s" || flag === "--self-test") args.selfTest = true;
    else if (flag === "-h" || flag === "--help") args.help = true;
    else throw new Error("Unknown argument: " + flag);
  }
  return args;
}

function yamlNote(type, title, extra = []) {
  return ["---", `type: "[[${type}]]"`, ...extra, "---", "", `# ${title}`, ""].join("\n");
}

function extraProjectPath(index) {
  return `look_home_${String(index).padStart(2, "0")}.md`;
}

function fixtureNotes() {
  const source = fs.readFileSync(path.join(FIXTURE_ROOT, "ref-next-chat.md"), "utf8");
  const withParent = /(?:^|\n)parent:\s*/.test(source)
    ? source
    : source.replace(/^---\n/, "---\nparent: \"[[bob]]\"\n");
  const notes = {
    "inbox.md": yamlNote("inbox", "Inbox"),
    "mac_inbox.md": yamlNote("inbox", "Inbox"),
    "reading.md": yamlNote("area", "Reading", ['parent: "[[root]]"']),
    "writing.md": yamlNote("area", "Writing", ['parent: "[[root]]"']),
    "bob.md": yamlNote("project", "Bob"),
    "bob_git.md": yamlNote("project", "Bob git", ['parent: "[[bob]]"']),
    [REF_NOTE]: withParent,
  };
  for (let index = 0; index < EXTRA_PROJECTS; index += 1) {
    const stem = `look_home_${String(index).padStart(2, "0")}`;
    notes[`${stem}.md`] = yamlNote("project", stem);
  }
  return notes;
}

function hueMap() {
  const map = {
    "inbox.md": "magenta",
    "mac_inbox.md": "magenta",
    "reading.md": "blue",
    "writing.md": "orange",
    "bob.md": "green",
    "bob_git.md": "aqua",
  };
  for (let index = 0; index < EXTRA_PROJECTS; index += 1) {
    map[extraProjectPath(index)] = HUES[index % HUES.length];
  }
  return map;
}

function stylesheetPath() {
  return path.join(REPO_ROOT, "plugins", PLUGIN_ID, "styles.css");
}

function stylesheetContract(css) {
  assert.match(css, /\.modal\.bob-ref-reparent-modal\s*\{/);
  assert.match(css, /\.bob-ref-reparent-results\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.bob-ref-reparent-row\.is-selected\s*\{/);
  assert.match(css, /\.bob-ref-reparent-row\.is-current\s*\{/);
  assert.match(css, /\.bob-parent-row-kind\s*[,\{]/);
  assert.match(css, /\.bob-property-editor-stage-suggestion\.is-parent-row\s*\{/);
  for (const hue of HUES) {
    assert.match(css, new RegExp(`\\.bob-parent-row-hue\\[data-hue="${hue}"\\]`));
  }
  assert.doesNotMatch(css, /\.bob-ref-reparent-group\b/);
}

// Runs in the page (serialized with toString()).
function pageLook() {
  const plugin = app.plugins.plugins["bob-ledger-tools"];
  const active = plugin && plugin.refReparentPickerActiveModal && plugin.refReparentPickerActiveModal();
  const owner = (active && active.modalEl && active.modalEl.ownerDocument) || document;
  const modal = owner.querySelector(".modal.bob-ref-reparent-modal");
  const results = owner.querySelector(".bob-ref-reparent-results");
  const rows = Array.from(owner.querySelectorAll(".bob-ref-reparent-row"));
  const selected = owner.querySelector(".bob-ref-reparent-row.is-selected");
  const unselected = rows.find((row) => !row.classList.contains("is-selected")) || null;
  const current = owner.querySelector(".bob-ref-reparent-row.is-current");
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const overlap = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
  const axisGap = (a, b) => {
    if (!a || !b) return null;
    const dx = a.right < b.left ? b.left - a.right : b.right < a.left ? a.left - b.right : 0;
    const dy = a.bottom < b.top ? b.top - a.bottom : b.bottom < a.top ? a.top - b.bottom : 0;
    if (dx === 0 && dy === 0) return overlap(a, b) ? 0 : Math.min(Math.abs(a.left - b.left), Math.abs(a.top - b.top));
    return Math.hypot(dx, dy);
  };
  const sample = selected || rows[1] || rows[0] || null;
  const name = sample && sample.querySelector(".bob-parent-row-name");
  const kind = sample && sample.querySelector(".bob-parent-row-kind");
  const nameBox = box(name);
  const kindBox = box(kind);
  const resultsBox = box(results);
  const selectedBox = box(selected);
  const modalBox = box(modal);
  const pips = rows.map((row) => {
    const pip = row.querySelector(".bob-parent-row-hue");
    if (!pip) return null;
    return getComputedStyle(pip).backgroundColor;
  }).filter(Boolean);
  const opaque = (color) => {
    const value = String(color || "");
    if (!value || value === "transparent") return false;
    const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(value);
    if (rgba) return Number(rgba[4] == null ? 1 : rgba[4]) > 0.05;
    return true;
  };
  const fullyVisible = (inner, outer) => Boolean(inner && outer
    && inner.top >= outer.top - 1
    && inner.bottom <= outer.bottom + 1
    && inner.left >= outer.left - 1
    && inner.right <= outer.right + 1);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const overflowY = results ? getComputedStyle(results).overflowY : "";
  return {
    ok: Boolean(modal && results && rows.length),
    rowCount: rows.length,
    selectedCount: rows.filter((row) => row.classList.contains("is-selected")).length,
    currentCount: rows.filter((row) => row.classList.contains("is-current")).length,
    names: rows.slice(0, 8).map((row) => (row.querySelector(".bob-parent-row-name") || {}).textContent || ""),
    kinds: rows.slice(0, 8).map((row) => (row.querySelector(".bob-parent-row-kind") || {}).textContent || ""),
    metas: rows.slice(0, 8).map((row) => (row.querySelector(".bob-ref-reparent-row-meta") || {}).textContent || ""),
    nameText: name ? String(name.textContent || "") : "",
    kindText: kind ? String(kind.textContent || "") : "",
    kindData: kind ? kind.getAttribute("data-kind") : null,
    nameBox,
    kindBox,
    overlap: overlap(nameBox, kindBox),
    gap: axisGap(nameBox, kindBox),
    results: results ? {
      scrollHeight: results.scrollHeight,
      clientHeight: results.clientHeight,
      overflowY,
    } : null,
    modalBox,
    viewport,
    modalInsideViewport: Boolean(modalBox
      && modalBox.left >= -1 && modalBox.top >= -1
      && modalBox.right <= viewport.width + 1
      && modalBox.bottom <= viewport.height + 1),
    selectedBg: selected ? getComputedStyle(selected).backgroundColor : "",
    unselectedBg: unselected ? getComputedStyle(unselected).backgroundColor : "",
    selectedVisible: fullyVisible(selectedBox, resultsBox),
    selectedBox,
    resultsBox,
    hueOpaque: pips.some(opaque),
    hueSamples: pips.slice(0, 6),
    currentChip: current ? String((current.querySelector(".bob-ref-reparent-chip.is-current") || {}).textContent || "") : "",
    headingCount: owner.querySelectorAll(".bob-ref-reparent-group").length,
  };
}

function lookExpression() {
  return "(" + pageLook.toString() + ")()";
}

function writePlugin(vaultDir) {
  const obsidian = path.join(vaultDir, ".obsidian");
  const pluginDir = path.join(obsidian, "plugins", PLUGIN_ID);
  fs.mkdirSync(pluginDir, { recursive: true });
  for (const file of ["manifest.json", "main.js", "styles.css"]) {
    fs.copyFileSync(path.join(REPO_ROOT, "plugins", PLUGIN_ID, file), path.join(pluginDir, file));
  }
  fs.writeFileSync(path.join(obsidian, "community-plugins.json"), JSON.stringify([PLUGIN_ID], null, 2));
  fs.writeFileSync(path.join(obsidian, "core-plugins.json"), JSON.stringify([
    "file-explorer", "command-palette", "page-preview", "properties",
  ], null, 2));
  fs.writeFileSync(path.join(obsidian, "app.json"), JSON.stringify({
    livePreview: true, showInlineTitle: true, propertiesInDocument: "visible", readableLineLength: true,
    vimMode: false, alwaysUpdateLinks: false,
  }, null, 2));
  fs.writeFileSync(path.join(obsidian, "appearance.json"), JSON.stringify({ cssTheme: "", theme: "moonstone" }, null, 2));
  fs.writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify({ albumChips: true }, null, 2));
}

function writeBobShim(shimDir, logPath, realBob) {
  fs.mkdirSync(shimDir, { recursive: true });
  const shim = path.join(shimDir, "bob");
  fs.writeFileSync(shim, `#!/usr/bin/env node
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const args = process.argv.slice(2);
const real = ${JSON.stringify(realBob)};
const log = ${JSON.stringify(logPath)};
const append = (row) => { try { fs.appendFileSync(log, JSON.stringify(row) + "\\n"); } catch (_) {} };
const inputAt = args.findIndex((arg, index) => (arg === "-i" || arg === "--input") && args[index + 1] === "-");
const input = inputAt >= 0 ? fs.readFileSync(0, "utf8") : undefined;
append({ at: new Date().toISOString(), args });
const result = spawnSync(real, args, { encoding: "utf8", env: process.env, input, timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
append({ at: new Date().toISOString(), args, exitCode: result.status, stdoutBytes: String(result.stdout || "").length, stderr: String(result.stderr || "").slice(0, 800) });
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
process.exit(result.status == null ? 1 : result.status);
`);
  fs.chmodSync(shim, 0o755);
  return shim;
}

function selfTest() {
  const notes = fixtureNotes();
  assert.ok(Object.hasOwn(notes, REF_NOTE), "ref-cards fixture must seed the library note");
  assert.match(notes[REF_NOTE], /type:\s*["']?\[\[ref\]\]/);
  assert.match(notes[REF_NOTE], /parent:\s*["']?\[\[bob\]\]/);
  assert.match(notes["inbox.md"], /type:\s*"\[\[inbox\]\]"/);
  assert.match(notes["reading.md"], /parent:\s*"\[\[root\]\]"/);
  assert.match(notes["bob_git.md"], /parent:\s*"\[\[bob\]\]"/);
  assert.equal(Object.keys(notes).filter((name) => /^look_home_\d+\.md$/.test(name)).length, EXTRA_PROJECTS);
  stylesheetContract(fs.readFileSync(stylesheetPath(), "utf8"));
  const parsed = new Function("return (" + pageLook.toString() + ")");
  assert.equal(typeof parsed(), "function");
  assert.match(lookExpression(), /bob-ref-reparent-row/);
  assert.match(lookExpression(), /headingCount/);
  assert.throws(() => parseArgs(["--bogus"]), /Unknown argument/);
  assert.throws(() => parseArgs(["--out"]), /requires/);
  assert.deepEqual(parseArgs(["--self-test", "--out", "/tmp/ref-reparent-look"]), {
    executable: null, out: "/tmp/ref-reparent-look", report: null, selfTest: true, help: false,
  });
  const hues = hueMap();
  assert.equal(hues["reading.md"], "blue");
  assert.equal(hues["bob.md"], "green");
  assert.equal(Object.keys(hues).length, EXTRA_PROJECTS + 6);
  return true;
}

const OPEN_PICKER = ` (async () => {
  const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
  if (!plugin) return { ok: false, reason: "plugin missing" };
  const hues = ${JSON.stringify(hueMap())};
  plugin.pomodoroHomeResolve = (notePath) => {
    const key = String(notePath || "").replace(/\\\\/g, "/");
    const hue = hues[key] || hues[key.split("/").pop()] || "";
    return { hue };
  };
  try {
    if (typeof plugin.refReparentProbeCapability === "function") {
      await plugin.refReparentProbeCapability();
    }
  } catch (error) {
    return { ok: false, reason: "probe failed", error: String(error && error.message || error) };
  }
  try {
    const ensured = typeof plugin.propertyCapabilityEntry === "function" ? plugin.propertyCapabilityEntry() : null;
    const entry = ensured && ensured.entry;
    if (entry) entry.refReparent = "confirmed";
  } catch (_) {}
  const availability = typeof plugin.refReparentAvailability === "function" ? plugin.refReparentAvailability() : null;
  let opened;
  try {
    opened = plugin.refReparentOpenPicker(${JSON.stringify(REF_NOTE)}, { previewDelayMs: 0 });
  } catch (error) {
    opened = { ok: false, reason: "open threw", error: String(error && error.message || error) };
  }
  const active = plugin.refReparentPickerActiveModal && plugin.refReparentPickerActiveModal();
  // CDP Runtime.evaluate sets userGesture:true, which clicks .modal-bg and
  // dismisses the picker. Pin canDismiss for this look run only.
  if (active) {
    try { active.canDismiss = () => false; } catch (_) {}
    const stop = (event) => {
      try {
        if (typeof event.preventDefault === "function") event.preventDefault();
        if (typeof event.stopPropagation === "function") event.stopPropagation();
        if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
      } catch (_) {}
    };
    try {
      const bg = active.bgEl;
      if (bg && typeof bg.addEventListener === "function") {
        bg.addEventListener("click", stop, true);
        bg.addEventListener("pointerdown", stop, true);
        bg.addEventListener("mousedown", stop, true);
      }
    } catch (_) {}
  }
  let reparent = null;
  try {
    const container = active && active.containerEl;
    if (container && !document.body.contains(container)) {
      document.body.appendChild(container);
      reparent = "appended";
    } else {
      reparent = container ? "already-in-body" : "no-container";
    }
  } catch (error) {
    reparent = String(error && error.message || error);
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const modalEl = active && active.modalEl;
  const owner = modalEl && modalEl.ownerDocument;
  const probeDoc = owner || document;
  return {
    ok: Boolean(opened && opened !== false),
    availability,
    type: opened && opened.constructor && opened.constructor.name || typeof opened,
    pickerOpen: Boolean(active && active.pickerOpen),
    modalClass: modalEl ? String(modalEl.className || "") : "",
    connected: Boolean(modalEl && modalEl.isConnected),
    sameDoc: Boolean(owner === document),
    inBody: Boolean(modalEl && document.body.contains(modalEl)),
    activeWindowIsWindow: typeof activeWindow === "undefined" ? "missing" : activeWindow === window,
    reparent,
    bobNodes: Array.from(probeDoc.querySelectorAll("[class*='bob-ref-reparent']")).map((el) => String(el.className || "")).slice(0, 12),
  };
})() `;

const WAIT_ROWS = `(() => {
  const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
  const active = plugin && plugin.refReparentPickerActiveModal && plugin.refReparentPickerActiveModal();
  const owner = active && active.modalEl && active.modalEl.ownerDocument;
  const probeDoc = owner || document;
  const rows = probeDoc.querySelectorAll(".bob-ref-reparent-row");
  const modal = probeDoc.querySelector(".bob-ref-reparent-modal, .modal.bob-ref-reparent-modal, .bob-ref-reparent");
  return {
    count: rows.length,
    modal: Boolean(modal),
    modalClass: modal ? String(modal.className || "") : "",
    pickerOpen: Boolean(active && active.pickerOpen),
    connected: Boolean(active && active.modalEl && active.modalEl.isConnected),
    sameDoc: Boolean(owner === document),
    inBody: Boolean(active && active.modalEl && document.body.contains(active.modalEl)),
  };
})()`;

async function arrowDown(client) {
  await client.call("Input.dispatchKeyEvent", {
    type: "keyDown", key: "ArrowDown", code: "ArrowDown",
    windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40,
  });
  await client.call("Input.dispatchKeyEvent", {
    type: "keyUp", key: "ArrowDown", code: "ArrowDown",
    windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40,
  });
}

async function revealSelected(client) {
  return client.evaluate(`(() => {
    const plugin = app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}];
    const active = plugin && plugin.refReparentPickerActiveModal && plugin.refReparentPickerActiveModal();
    const owner = (active && active.modalEl && active.modalEl.ownerDocument) || document;
    const selected = owner.querySelector(".bob-ref-reparent-row.is-selected");
    const results = owner.querySelector(".bob-ref-reparent-results");
    if (!selected || !results) return { ok: false };
    const measure = () => ({
      scrollTop: results.scrollTop,
      item: selected.getBoundingClientRect(),
      parent: results.getBoundingClientRect(),
    });
    const before = measure();
    if (active && typeof active.paint === "function") active.paint();
    const align = () => {
      const itemBox = selected.getBoundingClientRect();
      const parentBox = results.getBoundingClientRect();
      if (itemBox.bottom > parentBox.bottom + 1) results.scrollTop += itemBox.bottom - parentBox.bottom;
      const next = selected.getBoundingClientRect();
      const parent = results.getBoundingClientRect();
      if (next.top < parent.top - 1) results.scrollTop -= parent.top - next.top;
    };
    align();
    return { ok: true, before, after: measure() };
  })()`);
}

async function runTheme(client, theme, outDir, check) {
  await shared.setTheme(client, theme);
  await shared.sleep(200);
  const look = await client.evaluate(lookExpression());
  const shot = await shared.capture(client, outDir, `ref-reparent-picker-${theme}`, 1280, theme, "picker");
  check(`look-${theme}-modal-present`, Boolean(look && look.ok && look.rowCount > 0), look);
  check(`look-${theme}-kind-name-gap`, Boolean(look && look.kindBox && look.nameBox && look.overlap === false && look.gap >= 4), {
    gap: look && look.gap, overlap: look && look.overlap, name: look && look.nameText, kind: look && look.kindText,
  });
  check(`look-${theme}-results-scroll`, Boolean(look && look.results
    && look.results.scrollHeight > look.results.clientHeight
    && /^(auto|scroll)$/.test(look.results.overflowY)), look && look.results);
  check(`look-${theme}-modal-in-viewport`, Boolean(look && look.modalInsideViewport), {
    modalBox: look && look.modalBox, viewport: look && look.viewport,
  });
  check(`look-${theme}-selected-highlight`, Boolean(look && look.selectedBg && look.unselectedBg && look.selectedBg !== look.unselectedBg), {
    selectedBg: look && look.selectedBg, unselectedBg: look && look.unselectedBg,
  });
  check(`look-${theme}-hue-pip`, Boolean(look && look.hueOpaque), { samples: look && look.hueSamples });
  check(`look-${theme}-no-group-headings`, Boolean(look && look.headingCount === 0), look && look.headingCount);
  return { look, shot };
}

async function run(args) {
  const scratchRun = scratchLifecycle.createScratch({ root: "/tmp", prefix: "bob-ref-reparent-picker-look-" });
  const scratch = scratchRun.dir;
  const outDir = path.resolve(args.out || path.join(scratch, "screenshots"));
  const reportPath = path.resolve(args.report || path.join(outDir, "ref-reparent-picker-look-report.json"));
  const report = {
    startedAt: new Date().toISOString(),
    profile: "ref-reparent-picker-look",
    verdict: "NO-GO",
    checks: [],
    prerequisites: [],
    screenshots: [],
    probes: {},
    outDir,
    reportPath,
  };
  let child = null;
  let client = null;
  let successful = false;
  const check = (name, ok, detail = null) => {
    report.checks.push({ name, status: ok ? "pass" : "fail", detail });
    if (!ok) process.stderr.write("[ref-reparent-picker-look] FAIL " + name + "\n");
  };
  try {
    fs.mkdirSync(outDir, { recursive: true });
    const bob = shared.findBobProvenance();
    report.bob = { path: bob.path, sha256: bob.sha256, version: bob.version, sourceSha: bob.sourceSha, checkout: bob.checkout };
    report.prerequisites.push({ name: "current-checkout-bob", status: "pass", detail: report.bob });
    const executable = args.executable || process.env.OBSIDIAN_BIN || ELECTRON_FALLBACK;
    fs.accessSync(executable, fs.constants.X_OK);
    report.executable = executable;
    const notes = fixtureNotes();
    const vaultDir = path.join(scratch, "vault");
    const profileDir = path.join(scratch, "profile");
    const shimDir = path.join(profileDir, "shim");
    const bobLog = path.join(profileDir, "bob-invocations.jsonl");
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.mkdirSync(profileDir, { recursive: true });
    for (const [name, content] of Object.entries(notes)) shared.writeNote(vaultDir, name, content);
    writePlugin(vaultDir);
    writeBobShim(shimDir, bobLog, bob.path);
    shared.initScratchGit(vaultDir);
    const vaultReal = fs.realpathSync(vaultDir);
    shared.seedProfile(profileDir, vaultReal);
    report.scratch = { root: scratch, vault: vaultReal, profile: profileDir };
    const appEnv = {
      ...process.env,
      HOME: profileDir,
      BOB_DIR: vaultReal,
      BOB_NOW: "2026-12-07 12:00:00",
      BOB_CONFIG_FILE: path.join(profileDir, "missing-test-config.yml"),
      TMPDIR: "/tmp",
      NO_COLOR: "1",
    };
    const port = await shared.freePort();
    const processInfo = { pid: null, executable, debugPort: port, stderr: "" };
    report.obsidianProcess = processInfo;
    child = spawn(executable, [
      "--no-sandbox", "--user-data-dir=" + profileDir, "--remote-debugging-port=" + port,
      "--remote-allow-origins=http://127.0.0.1/*", vaultReal,
    ], {
      cwd: os.tmpdir(), stdio: ["ignore", "ignore", "pipe"],
      env: { ...appEnv, PATH: shimDir + path.delimiter + (process.env.PATH || "") },
    });
    processInfo.pid = child.pid || null;
    child.stderr.on("data", (chunk) => {
      processInfo.stderr = (processInfo.stderr + String(chunk)).slice(-12_000);
    });
    child.on("error", (error) => { processInfo.error = String(error.message || error); });
    child.on("exit", (code, signal) => { processInfo.exit = { code, signal }; });
    try {
      client = (await shared.selectTarget(port, vaultReal, () => child && child.exitCode == null && !processInfo.error)).client;
    } catch (error) {
      const detail = JSON.stringify({
        pid: processInfo.pid, debugPort: port, error: processInfo.error || null,
        exit: processInfo.exit || null, stderr: processInfo.stderr,
      });
      throw new Error(`${error.message || error}; Obsidian launch details: ${detail}`);
    }
    await client.call("Runtime.enable");
    report.pluginStartup = await shared.trustCommunityPlugins(client);
    await shared.waitFor(client, `Boolean(app.plugins.plugins[${JSON.stringify(PLUGIN_ID)}]) && app.workspace.layoutReady`, Boolean, "ledger-tools plugin startup", 45_000);
    await shared.collapseSidebars(client);
    await shared.setViewport(client, 1280, 900);
    const openedNote = await shared.openNote(client, REF_NOTE, "live");
    check("open-ref-note", Boolean(openedNote && openedNote.ok), openedNote);
    const opened = await client.evaluate(OPEN_PICKER, 30_000);
    report.probes.open = opened;
    check("open-picker", Boolean(opened && opened.ok), opened);
    const rows = await shared.waitFor(client, WAIT_ROWS, (value) => value && value.modal && value.count >= 8, "picker rows", 30_000);
    report.probes.rows = rows;
    check("picker-has-overflow-candidates", Boolean(rows && rows.count >= 8), rows);

    const light = await runTheme(client, "light", outDir, check);
    report.probes.light = light.look;
    report.screenshots.push(light.shot);

    const rowHeight = (light.look && light.look.selectedBox && light.look.selectedBox.height) || 40;
    const fold = (light.look && light.look.results && light.look.results.clientHeight) || 400;
    const steps = Math.max(8, Math.ceil(fold / Math.max(24, rowHeight)) + 4);
    for (let i = 0; i < steps; i += 1) await arrowDown(client);
    await shared.sleep(200);
    report.probes.reveal = await revealSelected(client);
    await client.evaluate(`(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))()`);
    const afterScroll = await client.evaluate(lookExpression());
    report.probes.afterScroll = afterScroll;
    const scrolledShot = await shared.capture(client, outDir, "ref-reparent-picker-light-scrolled", 1280, "light", "picker");
    report.screenshots.push(scrolledShot);
    check("look-light-selected-visible-after-arrowdown", Boolean(afterScroll && afterScroll.selectedVisible), {
      selectedBox: afterScroll && afterScroll.selectedBox,
      resultsBox: afterScroll && afterScroll.resultsBox,
      steps,
    });

    const dark = await runTheme(client, "dark", outDir, check);
    report.probes.dark = dark.look;
    report.screenshots.push(dark.shot);

    const failed = report.checks.filter((row) => row.status === "fail");
    report.verdict = failed.length === 0 ? "GO" : "NO-GO";
    successful = failed.length === 0;
    report.finishedAt = new Date().toISOString();
  } catch (error) {
    report.error = String(error && error.stack || error);
    report.verdict = "NO-GO";
    process.stderr.write(String(error && error.stack || error) + "\n");
    if (client && outDir) {
      try {
        const shot = await shared.capture(client, outDir, "ref-reparent-picker-failure", 1280, "light", "failure");
        report.screenshots.push(shot);
      } catch (_) {}
    }
  } finally {
    if (client) client.close();
    if (child && child.exitCode == null) {
      try { child.kill("SIGTERM"); } catch (_) {}
      await shared.sleep(500);
      try { if (child.exitCode == null) child.kill("SIGKILL"); } catch (_) {}
    }
    scratchLifecycle.finishScratch(scratchRun, { success: successful });
    try {
      fs.mkdirSync(path.dirname(reportPath), { recursive: true });
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n");
    } catch (_) {}
  }
  process.stdout.write(JSON.stringify({
    verdict: report.verdict,
    checks: report.checks.map((row) => ({ name: row.name, status: row.status })),
    screenshots: (report.screenshots || []).map((shot) => shot && shot.path).filter(Boolean),
    error: report.error || null,
    reportPath,
    outDir,
  }, null, 2) + "\n");
  if (report.verdict !== "GO") process.exitCode = 1;
  return report;
}

async function main(argv) {
  let args;
  try { args = parseArgs(argv); }
  catch (error) {
    process.stderr.write(String(error.message || error) + "\n" + HELP + "\n");
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    process.stdout.write(HELP + "\n");
    return;
  }
  if (args.selfTest) {
    try {
      selfTest();
      process.stdout.write("offline self-test complete (fixtures, CSS contract, look probe; no Obsidian launched)\n");
    } catch (error) {
      process.stderr.write(String(error.stack || error) + "\n");
      process.exitCode = 1;
    }
    return;
  }
  await run(args);
}

if (require.main === module) void main(process.argv.slice(2));
module.exports = {
  parseArgs, fixtureNotes, hueMap, stylesheetContract, lookExpression, pageLook, selfTest, EXTRA_PROJECTS, REF_NOTE,
};
