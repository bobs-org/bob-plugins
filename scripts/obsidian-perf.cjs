#!/usr/bin/env node
"use strict";

const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CdpClient, freePort, seedProfileVault } = require("./obsidian-startup-smoke.cjs");
const support = require("./obsidian-perf-support.cjs");
const { earlyInjectionScript, indexMilestoneCollectScript, indexMilestoneInstallScript, laneTraceCollectScript, laneTraceInstallScript } = require("./obsidian-perf-instrumentation.cjs");
const landingMode = require("./obsidian-perf-landings.cjs");
const bigNoteMode = require("./obsidian-perf-big-note.cjs");

const repoRoot = path.resolve(__dirname, "..");
let activePluginRoot = repoRoot;
const STARTUP_TIMEOUT_MS = 300_000;
const PLUGIN_TIMEOUT_MS = 180_000;
const CDP_TIMEOUT_MS = 10_000;
// The lane-trace buffer can hold tens of thousands of runs; give its one
// collection round trip more room than an ordinary probe.
const LANE_TRACE_COLLECT_TIMEOUT_MS = 30_000;
const SETUP_INPUT_TIMEOUT_MS = 2_000;
// One budget per profiler step: CDP acknowledges an input event only after the renderer
// has run its handlers, so the acknowledgement includes whatever main-thread work the
// key starts (a Quick Switcher index, a 4 s review-walk task). Each step's inputs and
// its postcondition therefore share this bound instead of a shorter input-only limit
// that would fail a slow gesture rather than measure it.
const GESTURE_TIMEOUT_MS = 20_000;
// After an input acknowledgement times out, wait this long for the renderer to answer
// so the failure can report the main-thread stall that blocked the dispatch.
const RENDERER_STALL_PROBE_MS = 30_000;
// Live-vault sample 2026-11-30: all-enabled plus part of a second scenario took
// 89 minutes on the 7.6k-note vault before the old 90-minute bound self-fired.
const OVERALL_TIMEOUT_MS = 180 * 60_000;
const IDLE_WINDOW_MS = 1_000;
const MAX_IDLE_WINDOW_MS = 300_000;
const WALK_PRESSES = 3;
const FIXED_SENTENCE = "Bob profiler fixed sentence.";
const SAVE_MARKER_PREFIX = "Bob profiler save boundary ";
const PROBE_MARKER = support.PROBE_MARKER;
const REVIEW_QUEUE_MIN = WALK_PRESSES + 1;
const PRIVATE_TEMP_PREFIX = "bob-obsidian-perf-";
const CHROME_UNIX_SOCKET_LIMIT = 107;
const SCENARIO_DIR_NAMES = Object.freeze({
  "all-enabled": "s1",
  "without-metadata-menu-and-copy-chips": "s2",
  "third-party-only": "s3",
});
const activeProcesses = new Set();
let interrupted = null;

const HELP_TEXT = [
  "Usage: node [--experimental-websocket] scripts/obsidian-perf.cjs [OPTIONS]",
  "",
  "Measure real Obsidian editor gestures in an isolated, network-disabled scratch vault.",
  "The source vault is copied read-only; private copies, profiles, and CPU data are deleted.",
  "",
  "Options (alphabetical):",
  "  -g, --background-only       Measure startup, census reload, and idle; skip gestures",
  "  -B, --big-note NOTE         Only time typing, saving, and Alt+P in NOTE, whole and with its parked tasks split off",
  "  -b, --bob-binary PATH       Bob executable (default: bob from PATH)",
  "  -e, --executable PATH       Obsidian Electron executable (default: /snap/bin/obsidian)",
  "  -f, --fixture-date DATE     Freeze the daily-note date (YYYY-MM-DD; default: today)",
  "  -h, --help                  Print this help and exit",
  "  -i, --idle-ms MS            Requested idle window in milliseconds (default: 1000; max: 300000)",
  "  -n, --landings N            Only time N review answers that lead to another note, with five open tabs",
  "  -l, --lane-trace            Time every bob-ledger-tools burst lane run and attribute idle Long Tasks to lanes",
  "  -o, --output PATH           Sanitized JSON report (Markdown summary uses the same stem)",
  "  -p, --plugin-root PATH      Install managed plugin builds from this checkout (default: this repository)",
  "  -r, --runs N                Measured repetitions per supported operation (default: 10; minimum: 1)",
  "  -s, --scenario NAME         Run one scenario; default runs the full three-scenario matrix",
  "  -v, --vault PATH            Source Obsidian vault (required; copied, never opened directly)",
  "  -w, --warmups N             Warmup repetitions before measured samples (default: 3)",
  "",
  `Scenarios: ${support.SCENARIO_NAMES.join(", ")}`,
  "The full matrix requires 10 or more measured repetitions for percentile evidence.",
  "The default three-scenario matrix is bounded to 180 minutes, including vault copies and startup.",
  "--lane-trace wraps the burst coordinator after the census pass; a Long Task is lane-attributed when a",
  "traced lane run of at least 50 ms overlaps it. Each idle Long Task is also bucketed to the sanitized",
  "subsystem sampled inside its interval, with the profile clock aligned to the idle window. A missing",
  "plugin or coordinator reports the trace unavailable.",
  "Node 22+ has WebSocket enabled by default. Node 20 requires --experimental-websocket.",
  "Run under an independent Xvfb display, for example: xvfb-run -a node --experimental-websocket scripts/obsidian-perf.cjs -v ~/bob -e /snap/obsidian/current/app/obsidian -o /tmp/obsidian-perf.json",
].join("\n");

function resolvePluginRoot(value) {
  if (value == null || value === "") return repoRoot;
  const candidate = path.resolve(value);
  if (!fs.existsSync(path.join(candidate, "plugins"))) throw new Error("--plugin-root must be a bob-plugins checkout containing plugins/");
  try { return fs.realpathSync(candidate); } catch { throw new Error("--plugin-root must be a readable directory"); }
}

function setActivePluginRoot(root) {
  activePluginRoot = root || repoRoot;
  return activePluginRoot;
}

function parseArgs(argv) {
  const args = { backgroundOnly: false, bigNote: null, bobBinary: null, executable: null, fixtureDate: null, help: false, idleMs: IDLE_WINDOW_MS, landings: 0, laneTrace: false, output: null, pluginRoot: null, runs: 10, scenario: null, vault: null, warmups: 3 };
  const list = Array.isArray(argv) ? argv : [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index];
    const readValue = (name) => {
      const value = list[++index];
      if (!value || value.startsWith("-")) throw new Error(`${name} requires a value`);
      return value;
    };
    if (token === "-g" || token === "--background-only") args.backgroundOnly = true;
    else if (token === "-B" || token === "--big-note") args.bigNote = readValue("--big-note");
    else if (token === "-b" || token === "--bob-binary") args.bobBinary = readValue("--bob-binary");
    else if (token === "-e" || token === "--executable") args.executable = readValue("--executable");
    else if (token === "-f" || token === "--fixture-date") args.fixtureDate = readValue("--fixture-date");
    else if (token === "-h" || token === "--help") args.help = true;
    else if (token === "-i" || token === "--idle-ms") {
      const value = list[++index];
      if (value == null) throw new Error("--idle-ms requires a value");
      args.idleMs = parseIdleDuration(value);
    }
    else if (token === "-l" || token === "--lane-trace") args.laneTrace = true;
    else if (token === "-n" || token === "--landings") args.landings = parsePositiveInteger(readValue("--landings"), "--landings");
    else if (token === "-o" || token === "--output") args.output = readValue("--output");
    else if (token === "-p" || token === "--plugin-root") args.pluginRoot = readValue("--plugin-root");
    else if (token === "-r" || token === "--runs") args.runs = parsePositiveInteger(readValue("--runs"), "--runs");
    else if (token === "-s" || token === "--scenario") args.scenario = readValue("--scenario");
    else if (token === "-v" || token === "--vault") args.vault = readValue("--vault");
    else if (token === "-w" || token === "--warmups") args.warmups = parseNonnegativeInteger(readValue("--warmups"), "--warmups");
    else throw new Error(`unknown option ${token}`);
  }
  if (args.scenario && !support.SCENARIO_NAMES.includes(args.scenario)) throw new Error("--scenario must be one of the listed scenario names");
  if (args.backgroundOnly && args.scenario && args.scenario !== "all-enabled") throw new Error("--background-only only supports the all-enabled scenario");
  if (args.landings > landingMode.MAX_LANDINGS) throw new Error(`--landings must be ${landingMode.MAX_LANDINGS} or fewer`);
  if (args.landings && (args.backgroundOnly || args.laneTrace || (args.scenario && args.scenario !== "all-enabled"))) throw new Error("--landings runs alone, in the all-enabled scenario");
  if (args.bigNote && (args.backgroundOnly || args.laneTrace || args.landings || (args.scenario && args.scenario !== "all-enabled"))) throw new Error("--big-note runs alone, in the all-enabled scenario");
  if (args.bigNote && (!/\.md$/u.test(args.bigNote) || path.isAbsolute(args.bigNote) || args.bigNote.split("/").includes(".."))) throw new Error("--big-note must be a Markdown path inside the vault, such as area.md");
  if (args.fixtureDate && !isValidDateStamp(args.fixtureDate)) throw new Error("--fixture-date must be a real date in YYYY-MM-DD format");
  if (!args.help && !args.vault) throw new Error("--vault is required");
  return args;
}

function parseIdleDuration(text) {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/u.test(text)) throw new Error("--idle-ms must be a finite positive duration no greater than 300000");
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_IDLE_WINDOW_MS) throw new Error("--idle-ms must be a finite positive duration no greater than 300000");
  return value;
}

function parsePositiveInteger(text, name) {
  if (!/^\d+$/u.test(text) || Number(text) < 1 || !Number.isSafeInteger(Number(text))) throw new Error(`${name} must be a positive integer`);
  return Number(text);
}

function parseNonnegativeInteger(text, name) {
  if (!/^\d+$/u.test(text) || !Number.isSafeInteger(Number(text))) throw new Error(`${name} must be a nonnegative integer`);
  return Number(text);
}

function fail(message, code = 1) {
  const error = new Error(message);
  error.exitCode = code;
  throw error;
}

function executableFor(override) {
  const candidates = [override, "/snap/bin/obsidian"].filter(Boolean);
  for (const candidate of candidates) {
    try { fs.accessSync(candidate, fs.constants.X_OK); return path.resolve(candidate); } catch {}
  }
  return path.resolve(candidates[0] || "/snap/bin/obsidian");
}

function findBobBinary(override) {
  if (override) return path.resolve(override);
  const candidates = ["/home/bryan/.cargo/bin/bob", "/usr/local/bin/bob", "/usr/bin/bob"];
  for (const candidate of candidates) {
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch {}
  }
  for (const directory of String(process.env.PATH || "").split(path.delimiter)) {
    const candidate = path.join(directory, "bob");
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch {}
  }
  return "bob";
}

function readManagedPlugins() {
  const pluginsDir = path.join(activePluginRoot, "plugins");
  const result = [];
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pluginDir = path.join(pluginsDir, entry.name);
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, "manifest.json"), "utf8")); } catch { continue; }
    if (!manifest || typeof manifest.id !== "string" || typeof manifest.version !== "string") continue;
    const hash = (name) => {
      try { return crypto.createHash("sha256").update(fs.readFileSync(path.join(pluginDir, name))).digest("hex"); } catch { return null; }
    };
    result.push({
      id: manifest.id,
      folder: entry.name,
      version: manifest.version,
      sourceHashes: { manifest: hash("manifest.json"), main: hash("main.js"), styles: hash("styles.css") },
    });
  }
  return result.sort((a, b) => a.id.localeCompare(b.id));
}

function sourceSha() {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: activePluginRoot, encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : "unknown";
}

// Runs in the unsandboxed parent with the caller's git configuration, the same view
// as a developer's `git status`. Inside the sandbox HOME is private, so git there
// cannot read the global excludes file and would count globally ignored files
// (Python bytecode, editor swap files) as untracked source changes.
function sourceDirty(runSpawn = spawnSync) {
  const env = { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME, GIT_OPTIONAL_LOCKS: "0" };
  if (process.env.XDG_CONFIG_HOME) env.XDG_CONFIG_HOME = process.env.XDG_CONFIG_HOME;
  const result = runSpawn("git", ["-c", "core.fsmonitor=false", "status", "--porcelain"], {
    cwd: activePluginRoot,
    encoding: "utf8",
    timeout: 5000,
    env,
  });
  if (result.error) return { ok: false, error: result.error.code || "spawn-error" };
  if (result.status !== 0) return { ok: false, error: `git-status-exit-${result.status}` };
  return { ok: true, dirty: Boolean(result.stdout.trim()) };
}

// The sandboxed child receives only the parent's verdict; a missing or malformed
// value fails closed instead of re-probing with the wrong git configuration.
function forwardedSourceDirty(value = process.env.BOB_OBSIDIAN_PERF_SOURCE_DIRTY) {
  if (value === "0") return { ok: true, dirty: false };
  if (value === "1") return { ok: true, dirty: true };
  return { ok: false, error: "source-dirtiness-not-forwarded" };
}

function inputFingerprint(vault) {
  return support.hashFiles(vault, (relative) => /\.md$/iu.test(relative) || relative.startsWith(`.obsidian${path.sep}`));
}

// The sandbox read-only binds the source vault, so the profiler cannot write it. A
// live vault still changes underneath a long run (git sync commits roughly every
// minute while another device is active). Those concurrent edits do not reach the
// frozen copy every scenario measures, so they are recorded rather than treated as
// profiler modification; drift in the frozen input itself still fails the profile.
function assertSourceReadOnly(sourceVault, access = fs.accessSync) {
  try {
    access(sourceVault, fs.constants.W_OK);
  } catch (error) {
    if (error && (error.code === "EROFS" || error.code === "EACCES" || error.code === "EPERM")) return;
    throw new Error("source vault write protection could not be verified");
  }
  throw new Error("source vault is writable inside the profiler sandbox; refusing to profile");
}

function sourceVaultIntegrity(before, after) {
  const unchanged = before.sha256 === after.sha256 && before.fileCount === after.fileCount;
  return { sourceUnchanged: unchanged, sourceChangedDuringProfile: !unchanged };
}

function configurationFingerprint(vault) {
  const hash = crypto.createHash("sha256");
  const root = path.resolve(vault);
  const files = support.walkRegularFiles(root).filter((file) => file.relative.startsWith(`.obsidian${path.sep}`));
  let bytes = 0;
  for (const file of files) {
    const normalized = fs.readFileSync(file.path).toString("utf8").split(root).join("<profile-vault>");
    hash.update(file.relative.replaceAll(path.sep, "/"));
    hash.update("\0");
    hash.update(normalized);
    hash.update("\0");
    bytes += file.size;
  }
  return { sha256: hash.digest("hex"), fileCount: files.length, bytes };
}

function sha256File(filePath) {
  try { return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex"); }
  catch { return null; }
}

function prepareFrozenInput(sourceVault, root, effectiveDay, includeGestureFixtures = true) {
  const vault = path.join(root, "input");
  fs.mkdirSync(vault, { recursive: true, mode: 0o700 });
  support.copyMarkdownTree(sourceVault, vault);
  const config = support.copyObsidianConfig(sourceVault, vault, { gestureFixtures: includeGestureFixtures });
  const appConfigPath = path.join(vault, ".obsidian", "app.json");
  let appConfig = {};
  try { appConfig = JSON.parse(fs.readFileSync(appConfigPath, "utf8")); } catch {}
  appConfig.livePreview = true;
  appConfig.vimMode = true;
  appConfig.prettyRenderInlineFieldsInLivePreview = true;
  fs.writeFileSync(appConfigPath, JSON.stringify(appConfig, null, 2), { mode: 0o600 });
  const notes = includeGestureFixtures
    ? { ...ensureProbeContent(vault, new Date(`${effectiveDay}T12:00:00`)), gestureFixturePrepared: true }
    : { dailyNote: null, otherNote: null, rowsAdded: 0, sourceDailyNoteFound: false, effectiveDay, otherNoteAdded: false, gestureFixturePrepared: false };
  const fixture = support.fixtureSummary(vault);
  return { vault, config, notes, fixture, configurationFingerprint: configurationFingerprint(vault) };
}

function probeObsidian(executable) {
  try { fs.accessSync(executable, fs.constants.X_OK); } catch { return { ok: false, kind: "missing-executable" }; }
  const result = spawnSync(executable, ["--help"], { encoding: "utf8", timeout: 20_000, maxBuffer: 1024 * 1024 });
  const combined = `${result.stdout || ""}\n${result.stderr || ""}`;
  if (/unable to find Obsidian/i.test(combined)) return { ok: false, kind: "cli-shim" };
  return { ok: true };
}

function readInstalledObsidianVersion(executable) {
  const roots = [];
  try {
    let cursor = fs.realpathSync(executable);
    for (let index = 0; index < 6; index += 1) {
      cursor = path.dirname(cursor);
      roots.push(cursor);
    }
  } catch {}
  for (const root of roots) {
    for (const candidate of [path.join(root, "resources", "app", "package.json"), path.join(root, "app", "package.json")]) {
      try {
        const manifest = JSON.parse(fs.readFileSync(candidate, "utf8"));
        if (typeof manifest.version === "string" && /^\d+\.\d+(?:\.\d+)?/u.test(manifest.version)) return manifest.version;
      } catch {}
    }
    for (const candidate of [path.join(root, "meta", "snap.yaml"), path.join(root, "snap.yaml")]) {
      try {
        const text = fs.readFileSync(candidate, "utf8");
        const match = text.match(/^version:\s*["']?([0-9]+\.[0-9]+(?:\.[0-9]+)?)/mu);
        if (match) return match[1];
      } catch {}
    }
  }
  return null;
}

function checkPrerequisites(args) {
  if (typeof globalThis.WebSocket !== "function") {
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    fail(nodeMajor === 20
      ? "Node 20 needs the WebSocket flag: rerun with node --experimental-websocket scripts/obsidian-perf.cjs"
      : "the CDP WebSocket API is unavailable in this Node runtime", 2);
  }
  if (!process.env.DISPLAY) fail("no X display; run the profiler under an independent Xvfb display", 2);
  if (!process.env.BOB_OBSIDIAN_PERF_SANDBOXED) {
    const bubble = spawnSync("bwrap", ["--ro-bind", "/", "/", "--unshare-net", "--", "true"], { encoding: "utf8", timeout: 10_000 });
    if (bubble.status !== 0) fail("bubblewrap with a private network namespace is required for scratch isolation", 2);
  }
  try { fs.accessSync(args.executable, fs.constants.X_OK); } catch { fail("Obsidian Electron executable is unavailable", 2); }
  try { fs.accessSync(args.bobBinary, fs.constants.X_OK); } catch { fail("selected Bob executable is unavailable", 2); }
}

function temporaryFileFor(output) {
  const absolute = path.resolve(output);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  const temp = path.join(os.tmpdir(), `.bob-obsidian-perf-${crypto.randomBytes(6).toString("hex")}-${path.basename(absolute)}.tmp`);
  fs.writeFileSync(temp, "", { mode: 0o600, flag: "wx" });
  return { absolute, temp };
}

function ancestorsBelow(pathValue, root) {
  const base = path.resolve(root);
  const target = path.resolve(pathValue);
  if (target === base || !target.startsWith(base + path.sep)) return [];
  const relative = path.relative(base, path.dirname(target));
  const parts = relative ? relative.split(path.sep) : [];
  const out = [];
  let current = base;
  for (const part of parts) { current = path.join(current, part); out.push(current); }
  return out;
}

function scenarioDirName(scenarioId) {
  return SCENARIO_DIR_NAMES[scenarioId] || "s0";
}

function privateTempParent() {
  const sample = (parent) => chromeProfileSocketPath(path.join(parent, `${PRIVATE_TEMP_PREFIX}XXXXXX`), "without-metadata-menu-and-copy-chips");
  const candidates = [];
  for (const dir of ["/tmp", os.tmpdir()]) {
    const resolved = path.resolve(dir);
    if (!candidates.includes(resolved)) candidates.push(resolved);
  }
  for (const parent of candidates) {
    try {
      fs.accessSync(parent, fs.constants.W_OK);
      if (sample(parent).length <= CHROME_UNIX_SOCKET_LIMIT) return parent;
    } catch {}
  }
  return candidates[0] || os.tmpdir();
}

function chromeProfileSocketPath(root, scenarioId = "all-enabled") {
  return path.join(root, "scenarios", scenarioDirName(scenarioId), "profile", "scoped_dirXXXXXX", "SingletonSocket");
}

function spawnEnvironment(env) {
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (value == null) continue;
    out[key] = String(value);
  }
  return out;
}

function stageXauthority(root) {
  const candidates = [process.env.XAUTHORITY, path.join(os.homedir(), ".Xauthority")].filter(Boolean);
  for (const source of candidates) {
    try {
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) continue;
      const dest = path.join(root, "xdg", "runtime", "Xauthority");
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      fs.copyFileSync(source, dest);
      fs.chmodSync(dest, 0o600);
      return dest;
    } catch {}
  }
  return null;
}

function sandboxArguments(root, sourceVault, outputFiles, bobBinary, xauthority, pluginSourceDirty, keyDiagnostics = process.env.BOB_OBSIDIAN_PERF_KEY_DIAG === "1") {
  const home = os.homedir();
  const args = ["--die-with-parent", "--new-session", "--unshare-net", "--ro-bind", "/", "/", "--dev", "/dev", "--tmpfs", "/dev/shm", "--tmpfs", home];
  const dirs = new Set();
  for (const target of [repoRoot, sourceVault, activePluginRoot]) {
    for (const dir of ancestorsBelow(target, home)) dirs.add(dir);
    if (path.resolve(target).startsWith(path.resolve(home) + path.sep)) dirs.add(path.resolve(target));
  }
  for (const dir of [...dirs].sort((a, b) => a.length - b.length)) args.push("--dir", dir);
  args.push("--ro-bind", repoRoot, repoRoot);
  args.push("--ro-bind", sourceVault, sourceVault);
  if (path.resolve(activePluginRoot) !== path.resolve(repoRoot)) args.push("--ro-bind", activePluginRoot, activePluginRoot);
  args.push("--bind", root, root);
  for (const output of outputFiles) args.push("--bind", output.temp, output.temp);
  args.push("--chdir", repoRoot, "--clearenv");
  const env = {
    BOB_OBSIDIAN_PERF_SANDBOXED: "1",
    BOB_OBSIDIAN_PERF_ROOT: root,
    BOB_OBSIDIAN_PERF_BOB_SOURCE: bobBinary,
    BOB_OBSIDIAN_PERF_SOURCE_DIRTY: pluginSourceDirty === true ? "1" : pluginSourceDirty === false ? "0" : "",
    BOB_OBSIDIAN_PERF_JSON_TMP: outputFiles[0].temp,
    BOB_OBSIDIAN_PERF_MARKDOWN_TMP: outputFiles[1].temp,
    HOME: path.join(root, "home"),
    XDG_CONFIG_HOME: path.join(root, "xdg", "config"),
    XDG_CACHE_HOME: path.join(root, "xdg", "cache"),
    XDG_DATA_HOME: path.join(root, "xdg", "data"),
    XDG_STATE_HOME: path.join(root, "xdg", "state"),
    XDG_RUNTIME_DIR: path.join(root, "xdg", "runtime"),
    TMPDIR: path.join(root, "tmp"),
    PATH: `${path.join(root, "home", ".cargo", "bin")}:${path.join(root, "bin")}:` + "/usr/local/bin:/usr/bin:/bin",
    LANG: process.env.LANG || "C.UTF-8",
    DISPLAY: process.env.DISPLAY || "",
    XAUTHORITY: xauthority || "",
  };
  for (const [key, value] of Object.entries(env)) if (value) args.push("--setenv", key, value);
  // The opt-in diagnostic records only dispatched key names/modifiers and Vim
  // readiness. Forward only the exact enable value into the isolated process.
  if (keyDiagnostics === true) args.push("--setenv", "BOB_OBSIDIAN_PERF_KEY_DIAG", "1");
  args.push("--", path.join(root, "bin", "node"), ...process.execArgv, path.join(repoRoot, "scripts", "obsidian-perf.cjs"), ...process.argv.slice(2));
  return args;
}

function allowedPrivateRootParents() {
  const parents = [path.resolve("/tmp"), path.resolve(os.tmpdir())];
  return [...new Set(parents)];
}

function isAllowedPrivateRoot(absolute) {
  if (!path.basename(absolute).startsWith(PRIVATE_TEMP_PREFIX)) return false;
  const parent = path.dirname(absolute);
  if (allowedPrivateRootParents().includes(parent)) return true;
  const configured = process.env.BOB_OBSIDIAN_PERF_ROOT && path.resolve(process.env.BOB_OBSIDIAN_PERF_ROOT);
  return Boolean(configured && configured === absolute);
}

function ensurePrivateRoot() {
  const existing = process.env.BOB_OBSIDIAN_PERF_ROOT;
  if (existing) return path.resolve(existing);
  const root = fs.mkdtempSync(path.join(privateTempParent(), PRIVATE_TEMP_PREFIX));
  fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-owned"), "1\n", { mode: 0o600, flag: "wx" });
  return root;
}

function cleanupOwnedRoot(root) {
  if (!root) return null;
  const absolute = path.resolve(root);
  if (!isAllowedPrivateRoot(absolute)) return "refused unowned private-root cleanup";
  if (!fs.existsSync(absolute)) return null;
  if (!fs.existsSync(path.join(absolute, ".bob-obsidian-perf-owned"))) return "private-root ownership marker is missing";
  try { fs.rmSync(absolute, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); return null; }
  catch { return "could not remove private scratch root"; }
}

function copyBobIntoPrivateHome(root, sourceBinary) {
  const destination = path.join(root, "home", ".cargo", "bin", "bob");
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(sourceBinary, destination);
  fs.chmodSync(destination, 0o700);
  return destination;
}

function copyNodeIntoPrivateRoot(root) {
  const destination = path.join(root, "bin", "node");
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(process.execPath, destination);
  fs.chmodSync(destination, 0o700);
  return destination;
}

function publishOutput(temp, target) {
  const absolute = path.resolve(target);
  const sibling = path.join(path.dirname(absolute), `.${path.basename(absolute)}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  fs.copyFileSync(temp, sibling);
  fs.chmodSync(sibling, 0o600);
  fs.renameSync(sibling, absolute);
  fs.rmSync(temp, { force: true });
}

async function enterSandbox(args, root, outputFiles) {
  setActivePluginRoot(resolvePluginRoot(args.pluginRoot));
  const sourceVault = fs.realpathSync(args.vault);
  const sourceProbe = sourceDirty();
  if (!sourceProbe.ok) throw new Error("plugin source dirtiness could not be verified; refusing to start an unproven comparison");
  const privateBob = copyBobIntoPrivateHome(root, args.bobBinary);
  copyNodeIntoPrivateRoot(root);
  const xauthority = stageXauthority(root);
  const sandbox = spawn("bwrap", sandboxArguments(root, sourceVault, outputFiles, privateBob, xauthority, sourceProbe.dirty), {
    cwd: repoRoot,
    detached: true,
    stdio: "inherit",
  });
  activeProcesses.add(sandbox);
  let timeout;
  const outcome = await new Promise((resolve, reject) => {
    timeout = setTimeout(async () => {
      await stopOwnedProcess(sandbox);
      reject(new Error(`total profiler run exceeded its ${OVERALL_TIMEOUT_MS / 60_000} minute bound`));
    }, OVERALL_TIMEOUT_MS + 30_000);
    sandbox.once("error", reject);
    sandbox.once("close", (code, signal) => resolve({ code, signal }));
  }).finally(() => clearTimeout(timeout));
  activeProcesses.delete(sandbox);
  if (outcome.code !== 0) throw new Error("isolated profiler process failed");
  for (const output of outputFiles) {
    if (!fs.existsSync(output.temp) || fs.statSync(output.temp).size === 0) throw new Error("isolated profiler did not produce sanitized report files");
    publishOutput(output.temp, output.absolute);
  }
}

function managedSourceCounts(plugins) {
  const output = {};
  const patterns = {
    domListenerCallSites: /\b(?:registerDomEvent|addEventListener)\s*\(/gu,
    eventCallSites: /\b(?:registerEvent|\.on)\s*\(/gu,
    observerCallSites: /\b(?:new\s+(?:Mutation|Intersection|Resize|Performance)Observer|\.observe\s*\()/gu,
    editorExtensionCallSites: /\b(?:registerEditorExtension|ViewPlugin\.(?:fromClass|define))\s*\(/gu,
  };
  for (const plugin of plugins) {
    let text = "";
    try { text = fs.readFileSync(path.join(activePluginRoot, "plugins", plugin.folder, "main.js"), "utf8"); } catch {}
    const counts = {};
    for (const [name, pattern] of Object.entries(patterns)) counts[name] = [...text.matchAll(pattern)].length;
    output[plugin.id] = counts;
  }
  return { method: "literal call-site matches in current managed main.js bundles; static diagnostics only", byPlugin: output };
}

function pluginManifest(vaultRoot, id) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(vaultRoot, ".obsidian", "plugins", id, "manifest.json"), "utf8"));
    return { id, version: typeof manifest.version === "string" ? manifest.version : null };
  } catch { return { id, version: null }; }
}

function readPluginScenario(vaultRoot, setup, scenarioId) {
  const managed = readManagedPlugins();
  const managedIds = managed.map((plugin) => plugin.id);
  if (scenarioId !== "third-party-only") support.installManagedPlugins(vaultRoot, activePluginRoot, managed);
  const scenario = support.configureScenario(vaultRoot, scenarioId, setup.enabledAfterSuppressions, managedIds);
  scenario.installedPlugins = [];
  for (const id of fs.readdirSync(path.join(vaultRoot, ".obsidian", "plugins"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    scenario.installedPlugins.push(pluginManifest(vaultRoot, id));
  }
  scenario.expectedPluginIds = scenario.enabledPluginIds;
  scenario.managedPluginsInstalled = scenarioId !== "third-party-only" ? managedIds.filter((id) => fs.existsSync(path.join(vaultRoot, ".obsidian", "plugins", id, "manifest.json"))) : [];
  return { scenario, managed, managedIds };
}

function dateStamp(date) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDateStamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  return dateStamp(new Date(year, month - 1, day, 12, 0, 0)) === value;
}

function assertEffectiveDay(expectedDay, now = new Date()) {
  if (!isValidDateStamp(expectedDay)) throw new Error("effective day must be a real YYYY-MM-DD date");
  const actual = dateStamp(now);
  if (actual !== expectedDay) throw new Error("effective day changed during the profile comparison; discard this comparison and rerun with one frozen day");
  return actual;
}

function assertFreshSaveBoundary(readResult, stage) {
  if (!readResult || readResult.readable !== true) throw new Error(`save adapter could not read the intended note ${stage}`);
  if (readResult.contains) throw new Error(stage === "before Ctrl+S"
    ? "Obsidian autosaved the fresh edit before Ctrl+S; this sample cannot isolate the explicit save gesture"
    : "fresh save edit was already present in the on-disk note before the gesture");
}

function reviewWalkLandingValid(origin, current, priorEpoch) {
  if (!current || current.busy || !(Number(current.epoch) > Number(priorEpoch))) return false;
  if (!current.focused || !current.path || current.path !== current.landingPath || current.lineText !== current.landingText) return false;
  return selectionMoved(origin, current);
}

function ensureProbeContent(vaultRoot, now = new Date()) {
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const dailyNote = `${year}/${year}${month}${day}.md`;
  const dailyPath = path.join(vaultRoot, dailyNote);
  fs.mkdirSync(path.dirname(dailyPath), { recursive: true, mode: 0o700 });
  const sourceDailyNoteFound = fs.existsSync(dailyPath);
  if (!fs.existsSync(dailyPath)) fs.writeFileSync(dailyPath, `---\nparent: profiler-other.md\n---\n\n# ${year}-${month}-${day}\n\n`, { mode: 0o600 });
  let content = fs.readFileSync(dailyPath, "utf8");
  let rowsAdded = 0;
  if (!content.includes(support.probeTaskLine(1))) {
    const rows = ["", "## Bob profiler scratch probes", ""];
    for (let index = 1; index <= 6; index += 1) rows.push(support.probeTaskLine(index));
    rows.push(support.closeTaskLine(), "", "Bob profiler typing anchor.", "");
    content += `${content.endsWith("\n") ? "" : "\n"}${rows.join("\n")}`;
    fs.writeFileSync(dailyPath, content, { mode: 0o600 });
    rowsAdded = 7;
  } else if (!content.includes(support.closeTaskLine()) && !content.includes(support.CLOSE_MARKER)) {
    content += `${content.endsWith("\n") ? "" : "\n"}${support.closeTaskLine()}\n`;
    fs.writeFileSync(dailyPath, content, { mode: 0o600 });
    rowsAdded = 1;
  }
  const otherNote = "profiler-other.md";
  const otherPath = path.join(vaultRoot, otherNote);
  const otherNoteAdded = !fs.existsSync(otherPath);
  if (otherNoteAdded) fs.writeFileSync(otherPath, "---\nparent: profiler-other.md\n---\n\n# Bob profiler switch target\n\n", { mode: 0o600 });
  const dependencySource = support.dependencySourceLine();
  const dependencyTarget = support.dependencyTargetLine();
  let dependencyRowsAdded = 0;
  content = fs.readFileSync(dailyPath, "utf8");
  if (!content.includes(dependencySource)) {
    fs.appendFileSync(dailyPath, `${content.endsWith("\n") ? "" : "\n"}${dependencySource}\n`);
    dependencyRowsAdded += 1;
  }
  let otherContent = fs.readFileSync(otherPath, "utf8");
  if (!otherContent.includes(dependencyTarget)) {
    fs.appendFileSync(otherPath, `${otherContent.endsWith("\n") ? "" : "\n"}${dependencyTarget}\n`);
    dependencyRowsAdded += 1;
  }
  return {
    dailyNote,
    otherNote,
    dependencySourceMarker: support.DEPENDENCY_SOURCE_MARKER,
    dependencyTargetMarker: support.DEPENDENCY_TARGET_MARKER,
    dependencySourceBlock: support.DEPENDENCY_SOURCE_BLOCK,
    dependencyTargetBlock: support.DEPENDENCY_TARGET_BLOCK,
    rowsAdded,
    dependencyRowsAdded,
    sourceDailyNoteFound,
    effectiveDay: dateStamp(now),
    otherNoteAdded,
  };
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function selectOwnedTarget(port, expectedVault, shouldStop) {
  const deadline = Date.now() + 45_000;
  const probe = `(() => { try { const a=window.app; const v=a&&a.vault; return v&&v.adapter&&v.adapter.basePath || null; } catch { return null; } })()`;
  let observedWrongVault = false;
  while (Date.now() < deadline) {
    if (shouldStop && shouldStop()) throw new Error("Obsidian process exited before its private vault opened");
    let targets = [];
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(CDP_TIMEOUT_MS) });
      if (response.ok) targets = await response.json();
    } catch {}
    for (const target of targets.filter((entry) => entry && entry.type === "page" && entry.webSocketDebuggerUrl)) {
      let client = null;
      try {
        client = await CdpClient.connect(target.webSocketDebuggerUrl, 5000);
        const reported = await client.evaluate(probe, 5000);
        if (reported && path.resolve(reported) === path.resolve(expectedVault)) return target;
        if (reported) observedWrongVault = true;
      } catch {} finally { if (client) client.close(); }
    }
    await sleep(250);
  }
  throw new Error(observedWrongVault ? "Obsidian renderer did not resolve the owned private vault" : "owned Obsidian CDP target was not ready");
}

function safeChildEnvironment(root, vault, bobConfigText = support.SCRATCH_BOB_CONFIG) {
  const home = path.join(root, "home");
  const xdg = path.join(root, "xdg");
  for (const dir of [home, path.join(home, ".cargo", "bin"), path.join(root, "bin"), path.join(xdg, "config"), path.join(xdg, "cache"), path.join(xdg, "data"), path.join(xdg, "state"), path.join(xdg, "runtime"), path.join(root, "tmp")]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copiedBob = path.join(home, ".cargo", "bin", "bob");
  try { fs.copyFileSync(process.env.BOB_OBSIDIAN_PERF_BOB_SOURCE, copiedBob); fs.chmodSync(copiedBob, 0o700); } catch { throw new Error("selected Bob executable could not be copied into private HOME"); }
  const bobConfig = path.join(xdg, "config", "bob", "config.yml");
  fs.mkdirSync(path.dirname(bobConfig), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(bobConfig)) fs.writeFileSync(bobConfig, bobConfigText, { mode: 0o600 });
  const stub = "#!/bin/sh\nexit 0\n";
  for (const command of ["xdg-open", "gio", "sensible-browser", "firefox", "chromium", "google-chrome"]) {
    const file = path.join(root, "bin", command);
    fs.writeFileSync(file, stub, { mode: 0o700 });
    fs.chmodSync(file, 0o700);
  }
  return {
    HOME: home,
    XDG_CONFIG_HOME: path.join(xdg, "config"),
    XDG_CACHE_HOME: path.join(xdg, "cache"),
    XDG_DATA_HOME: path.join(xdg, "data"),
    XDG_STATE_HOME: path.join(xdg, "state"),
    XDG_RUNTIME_DIR: path.join(xdg, "runtime"),
    TMPDIR: path.join(root, "tmp"),
    PATH: `${path.join(root, "bin")}:${path.join(home, ".cargo", "bin")}:${path.join(root, "home", ".cargo", "bin")}:` + "/usr/local/bin:/usr/bin:/bin",
    BOB_DIR: vault,
    BOB_CONFIG_FILE: path.join(xdg, "config", "bob", "config.yml"),
    DISPLAY: process.env.DISPLAY,
    XAUTHORITY: process.env.XAUTHORITY || undefined,
    LANG: process.env.LANG || "C.UTF-8",
    ELECTRON_RUN_AS_NODE: undefined,
    DBUS_SESSION_BUS_ADDRESS: undefined,
    SSH_AUTH_SOCK: undefined,
    GPG_AGENT_INFO: undefined,
    NO_PROXY: "*",
    no_proxy: "*",
  };
}

function cpuProfileStart(client) { return client.call("Profiler.start", {}, CDP_TIMEOUT_MS); }

async function cpuProfileStop(client, scenario, window, details = {}) {
  const response = await client.call("Profiler.stop", {}, CDP_TIMEOUT_MS);
  const context = client.bobPerfContext || {};
  const knownPluginIds = details.knownPluginIds || context.knownPluginIds || [];
  const scriptOwners = details.scriptOwners || context.scriptOwners || new Map();
  return {
    scenario,
    window,
    phase: details.phase || window,
    sampleIndex: Number.isInteger(details.sampleIndex) ? details.sampleIndex : 0,
    attribution: support.attributeCpuProfile(response.profile, knownPluginIds, scriptOwners),
    sampleCount: (response.profile && response.profile.samples || []).length,
    rawProfile: response.profile || null,
    profileStartPerfMs: details.profileStartPerfMs == null || !Number.isFinite(Number(details.profileStartPerfMs)) ? null : Number(details.profileStartPerfMs),
  };
}

async function evaluate(client, expression, timeout = CDP_TIMEOUT_MS) {
  return client.evaluate(expression, timeout);
}

function modifiers({ ctrl = false, shift = false, alt = false, meta = false } = {}) {
  return (alt ? 1 : 0) | (ctrl ? 2 : 0) | (meta ? 4 : 0) | (shift ? 8 : 0);
}

function isCdpTimeout(error) {
  return /timed out/i.test(String(error && error.message || ""));
}

function keyLabel(key, modifierBits = 0) {
  const names = [];
  if (modifierBits & 2) names.push("Ctrl");
  if (modifierBits & 1) names.push("Alt");
  if (modifierBits & 4) names.push("Meta");
  if (modifierBits & 8) names.push("Shift");
  names.push(key);
  return names.join("+");
}

// Labels every failure with the profiler step that was running so a matrix failure
// names its scenario, operation, phase, sample, and stage instead of a bare CDP error.
async function inStep(label, fn) {
  try {
    return await fn();
  } catch (error) {
    if (error && typeof error === "object" && !error.bobPerfStep) {
      error.bobPerfStep = label;
      error.message = `${label}: ${error.message}`;
    }
    throw error;
  }
}

// Only sanitized numbers and profiler window ids leave the renderer here.
function rendererStallExpression(dispatchEpochMs) {
  return `(() => {
    const origin=performance.timeOrigin;
    const since=${Number(dispatchEpochMs)}-origin-1000;
    const tasks=window.__bobPerfLongTasks?window.__bobPerfLongTasks():[];
    const overlapping=tasks.filter((task)=>task.startMs+task.durationMs>=since).sort((a,b)=>b.durationMs-a.durationMs);
    return {
      longTasksNearDispatch:overlapping.length,
      longTaskMsNearDispatch:Math.round(overlapping.reduce((sum,task)=>sum+task.durationMs,0)),
      longest:overlapping.slice(0,3).map((task)=>({durationMs:Math.round(task.durationMs),window:String(task.window||"unassigned"),startOffsetMs:Math.round(task.startMs+origin-${Number(dispatchEpochMs)})})),
    };
  })()`;
}

async function rendererStallSnapshot(client, dispatchEpochMs, recoveryMs = RENDERER_STALL_PROBE_MS) {
  const deadline = Date.now() + recoveryMs;
  while (Date.now() < deadline) {
    try {
      const snapshot = await evaluate(client, rendererStallExpression(dispatchEpochMs), Math.max(500, Math.min(5000, deadline - Date.now())));
      return `renderer answered ${Date.now() - dispatchEpochMs} ms after dispatch; long tasks ${JSON.stringify(snapshot)}`;
    } catch {}
    await sleep(100);
  }
  return `renderer still unresponsive ${Date.now() - dispatchEpochMs} ms after dispatch`;
}

async function dispatchKeyEvent(client, params, timeoutMs, diagnose) {
  const dispatchedAt = Date.now();
  try {
    await client.call("Input.dispatchKeyEvent", params, timeoutMs);
  } catch (error) {
    if (!isCdpTimeout(error)) throw error;
    const label = `${params.type} ${keyLabel(params.key, params.modifiers)}`;
    const stall = diagnose ? `; ${await rendererStallSnapshot(client, dispatchedAt)}` : "";
    throw new Error(`Input.dispatchKeyEvent ${label} timed out after ${timeoutMs} ms${stall}`);
  }
}

function stepDeadline() { return Date.now() + GESTURE_TIMEOUT_MS; }

function remainingMs(deadline) { return Math.max(1, deadline - Date.now()); }

async function sendKey(client, key, code, modifierBits = 0, text = undefined, timeoutMs = GESTURE_TIMEOUT_MS, { diagnose = true } = {}) {
  const virtualKeyCode = key.length === 1
    ? key.toUpperCase().charCodeAt(0)
    : ({ Enter: 13, End: 35 }[key]);
  const params = { key, code, modifiers: modifierBits, windowsVirtualKeyCode: virtualKeyCode, nativeVirtualKeyCode: virtualKeyCode };
  if (text != null) params.text = text;
  const downType = text != null ? "keyDown" : "rawKeyDown";
  await dispatchKeyEvent(client, { type: downType, ...params }, timeoutMs, diagnose);
  await dispatchKeyEvent(client, { type: "keyUp", ...params }, timeoutMs, diagnose);
}

async function sendKeyBestEffort(client, key, code, modifierBits = 0, text = undefined) {
  try {
    await sendKey(client, key, code, modifierBits, text, SETUP_INPUT_TIMEOUT_MS, { diagnose: false });
    return true;
  } catch (error) {
    if (!isCdpTimeout(error)) throw error;
    return false;
  }
}

async function typeText(client, text, timeoutMs = GESTURE_TIMEOUT_MS) {
  const dispatchedAt = Date.now();
  try {
    await client.call("Input.insertText", { text }, timeoutMs);
  } catch (error) {
    if (!isCdpTimeout(error)) throw error;
    throw new Error(`Input.insertText (${text.length} chars) timed out after ${timeoutMs} ms; ${await rendererStallSnapshot(client, dispatchedAt)}`);
  }
}

async function chord(client, key, code, mods = { ctrl: true }, timeoutMs = GESTURE_TIMEOUT_MS) {
  await sendKey(client, key, code, modifiers(mods), undefined, timeoutMs);
}

async function waitFor(client, expression, label, timeout = GESTURE_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error(`profile interrupted by ${interrupted}`);
    try { if (await evaluate(client, expression, 3000)) return; } catch {}
    await sleep(100);
  }
  let snapshot = "unavailable";
  try {
    snapshot = await evaluate(client, `JSON.stringify({bobPerf:Boolean(window.__bobPerf),app:Boolean(window.app),vault:Boolean(window.app&&window.app.vault),workspace:Boolean(window.app&&window.app.workspace),href:String(location&&location.href||"")})`, 3000);
  } catch {}
  throw new Error(`${label} postcondition failed ${snapshot}`);
}

function editorFocusedExpression() {
  return `Boolean(document.querySelector(".workspace-leaf.mod-active .cm-editor.cm-focused") || document.querySelector(".cm-editor.cm-focused") || (document.activeElement && document.activeElement.closest && document.activeElement.closest(".cm-editor")))`;
}

function pickMarkdownLeaf(leaves, notePath) {
  const list = Array.isArray(leaves) ? leaves.filter((item) => item && item.view) : [];
  const matching = list.find((item) => item.view.file && item.view.file.path === notePath);
  if (matching) return matching;
  const markdown = list.find((item) => item.view.getViewType && item.view.getViewType() === "markdown");
  return markdown || list[0] || null;
}

function noteIsOpenFromState(state, notePath) {
  if (!state || !notePath) return false;
  return state.activePath === notePath || state.viewPath === notePath || state.markdownHasTarget === true;
}

function publicNoteOpenSnapshot(state) {
  const info = state && typeof state === "object" ? state : {};
  return {
    exists: Boolean(info.exists),
    isFolder: Boolean(info.isFolder),
    layoutReady: info.layoutReady !== false,
    hasActiveFile: Boolean(info.hasActiveFile),
    activeMatches: Boolean(info.activeMatches),
    viewMatches: Boolean(info.viewMatches),
    markdownHasTarget: Boolean(info.markdownHasTarget),
    viewType: typeof info.viewType === "string" ? info.viewType : null,
    markdownLeafCount: Number.isFinite(info.markdownLeafCount) ? info.markdownLeafCount : 0,
    modals: Number.isFinite(info.modals) ? info.modals : 0,
    via: typeof info.via === "string" ? info.via : null,
  };
}

function noteIsOpenExpression(notePath) {
  const target = JSON.stringify(notePath);
  return `(() => {
    const w=window.app&&window.app.workspace;
    const target=${target};
    const active=w&&w.getActiveFile&&w.getActiveFile();
    if(active&&active.path===target) return true;
    const view=w&&w.activeLeaf&&w.activeLeaf.view;
    if(view&&view.file&&view.file.path===target) return true;
    const markdown=w&&typeof w.getLeavesOfType==="function"?w.getLeavesOfType("markdown"):[];
    return Boolean(Array.isArray(markdown)&&markdown.some((leaf)=>leaf&&leaf.view&&leaf.view.file&&leaf.view.file.path===target));
  })()`;
}

function openNoteExpression(notePath) {
  const target = JSON.stringify(notePath);
  return `(() => (async () => {
    const target=${target};
    const a=window.app;
    if(!a||!a.vault||!a.workspace) return {ok:false,via:"no-app"};
    const w=a.workspace;
    const file=a.vault.getAbstractFileByPath(target);
    if(!file) return {ok:false,via:"missing"};
    if(file.children) return {ok:false,via:"folder"};
    let leaf=null;
    const markdown=typeof w.getLeavesOfType==="function"?w.getLeavesOfType("markdown"):[];
    if(Array.isArray(markdown)&&markdown.length) {
      leaf=markdown.find((item)=>item&&item.view&&item.view.file&&item.view.file.path===target)||markdown[0];
    }
    if(!leaf&&typeof w.getLeaf==="function") {
      try { leaf=w.getLeaf("tab"); } catch {}
      if(!leaf) try { leaf=w.getLeaf(true); } catch {}
      if(!leaf) try { leaf=w.getLeaf(false); } catch {}
    }
    if(!leaf&&typeof w.getMostRecentLeaf==="function") leaf=w.getMostRecentLeaf();
    if(!leaf) leaf=w.activeLeaf;
    if(leaf&&typeof leaf.openFile==="function") {
      await leaf.openFile(file,{active:true});
      if(typeof w.setActiveLeaf==="function") w.setActiveLeaf(leaf,{focus:true});
    } else if(typeof w.openLinkText==="function") {
      await w.openLinkText(target,"",true);
    } else {
      return {ok:false,via:"no-leaf"};
    }
    await new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const active=w.getActiveFile&&w.getActiveFile();
    const view=w.activeLeaf&&w.activeLeaf.view;
    const markdownAfter=typeof w.getLeavesOfType==="function"?w.getLeavesOfType("markdown"):[];
    const matching=Array.isArray(markdownAfter)?markdownAfter.find((item)=>item&&item.view&&item.view.file&&item.view.file.path===target):null;
    if(matching&&matching!==w.activeLeaf&&typeof w.setActiveLeaf==="function") w.setActiveLeaf(matching,{focus:true});
    const ok=Boolean((active&&active.path===target)||(view&&view.file&&view.file.path===target)||matching);
    return {ok,via:"api"};
  })())()`;
}

function activateNoteLeafExpression(notePath) {
  const target = JSON.stringify(notePath);
  return `(() => {
    const w=window.app&&window.app.workspace;
    const target=${target};
    if(!w) return false;
    const active=w.getActiveFile&&w.getActiveFile();
    if(active&&active.path===target) {
      if(w.activeLeaf&&typeof w.setActiveLeaf==="function") w.setActiveLeaf(w.activeLeaf,{focus:true});
      return true;
    }
    const markdown=typeof w.getLeavesOfType==="function"?w.getLeavesOfType("markdown"):[];
    const matching=Array.isArray(markdown)?markdown.find((leaf)=>leaf&&leaf.view&&leaf.view.file&&leaf.view.file.path===target):null;
    if(matching&&typeof w.setActiveLeaf==="function") {
      w.setActiveLeaf(matching,{focus:true});
      return true;
    }
    return false;
  })()`;
}

function noteOpenSnapshotExpression(notePath) {
  const target = JSON.stringify(notePath);
  return `(() => {
    const target=${target};
    const a=window.app;
    const w=a&&a.workspace;
    const v=a&&a.vault;
    const file=v&&v.getAbstractFileByPath&&v.getAbstractFileByPath(target);
    const active=w&&w.getActiveFile&&w.getActiveFile();
    const view=w&&w.activeLeaf&&w.activeLeaf.view;
    const markdown=w&&typeof w.getLeavesOfType==="function"?w.getLeavesOfType("markdown"):[];
    return {
      exists:Boolean(file),
      isFolder:Boolean(file&&file.children),
      layoutReady:!w||w.layoutReady!==false,
      hasActiveFile:Boolean(active),
      activeMatches:Boolean(active&&active.path===target),
      viewMatches:Boolean(view&&view.file&&view.file.path===target),
      markdownHasTarget:Boolean(Array.isArray(markdown)&&markdown.some((leaf)=>leaf&&leaf.view&&leaf.view.file&&leaf.view.file.path===target)),
      viewType:view&&view.getViewType&&view.getViewType()||null,
      markdownLeafCount:Array.isArray(markdown)?markdown.length:0,
      modals:document.querySelectorAll(".modal-container,.prompt").length
    };
  })()`;
}

function collectEditorClickGeometryExpression() {
  return `(() => {
    const root=document.querySelector(".workspace-leaf.mod-active")||document;
    const overlays=[...document.querySelectorAll(".workspace-leaf.mod-active .bob-property-card,.workspace-leaf.mod-active .bob-home-card,.workspace-leaf.mod-active .bob-note-card,.workspace-leaf.mod-active .view-header,.floating-nav,.workspace-ribbon")];
    const overlayBottom=overlays.reduce((max,el)=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0?Math.max(max,r.bottom):max;},0);
    const lines=[...root.querySelectorAll(".cm-editor .cm-content .cm-line")].map((el)=>{
      const r=el.getBoundingClientRect();
      return {x:r.left,y:r.top,width:r.width,height:r.height,bottom:r.bottom,preferred:/Bob profiler/.test(el.textContent||"")};
    });
    const a=window.app;
    const editor=(a&&a.workspace&&a.workspace.activeEditor&&a.workspace.activeEditor.editor)||(a&&a.workspace&&a.workspace.activeLeaf&&a.workspace.activeLeaf.view&&a.workspace.activeLeaf.view.editor);
    let cursor=null;
    try {
      const pos=editor&&editor.getCursor&&editor.getCursor();
      const coords=pos&&editor.coordsAtPos&&editor.coordsAtPos(pos);
      if(coords) cursor={x:coords.left+6,y:(coords.top+coords.bottom)/2,height:Math.max(8,coords.bottom-coords.top)};
    } catch {}
    const el=root.querySelector(".cm-editor .cm-content")||root.querySelector(".cm-editor");
    const r=el?el.getBoundingClientRect():null;
    return {overlayBottom,cursor,lines,contentRect:r?{x:r.left,y:r.top,width:r.width,height:r.height}:null};
  })()`;
}

function pickEditorClickPoint(geometry) {
  const info = geometry && typeof geometry === "object" ? geometry : {};
  const overlayBottom = Number(info.overlayBottom) || 0;
  const below = (top, height) => (Number(top) + (Number(height) || 0)) > overlayBottom + 2;
  const cursor = info.cursor;
  if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y) && below(cursor.y, cursor.height || 8)) {
    return { x: cursor.x, y: cursor.y };
  }
  const visible = (Array.isArray(info.lines) ? info.lines : []).filter((line) => (
    line
    && Number.isFinite(line.x)
    && Number.isFinite(line.y)
    && Number(line.width) >= 8
    && Number(line.height) >= 8
    && below(line.y, line.height)
  ));
  const preferred = visible.find((line) => line.preferred) || visible[0] || null;
  if (preferred) {
    return {
      x: preferred.x + Math.min(40, Math.max(8, preferred.width / 4)),
      y: preferred.y + preferred.height / 2,
    };
  }
  const content = info.contentRect;
  if (!content || !Number.isFinite(content.x) || !Number.isFinite(content.y) || Number(content.width) < 8 || Number(content.height) < 8) return null;
  const top = content.y;
  const bottom = content.y + content.height;
  const y = Math.min(bottom - 12, Math.max(top + 12, overlayBottom + 24, top + Math.min(160, content.height * 0.45)));
  return { x: content.x + Math.min(40, Math.max(8, content.width / 4)), y };
}

async function editorFocusSnapshot(client) {
  try {
    return await evaluate(client, `JSON.stringify((() => {
      const ae=document.activeElement;
      const a=window.app;
      const leaf=a&&a.workspace&&a.workspace.activeLeaf;
      const view=leaf&&leaf.view;
      const file=a&&a.workspace&&a.workspace.getActiveFile&&a.workspace.getActiveFile();
      const content=document.querySelector(".workspace-leaf.mod-active .cm-editor .cm-content")||document.querySelector(".cm-editor .cm-content");
      const cards=[...document.querySelectorAll(".workspace-leaf.mod-active .bob-property-card,.workspace-leaf.mod-active .bob-home-card")].slice(0,4).map((el)=>{const r=el.getBoundingClientRect();return {className:String(el.className||"").slice(0,80),h:Math.round(r.height),bottom:Math.round(r.bottom)};});
      return {
        title:String(document.title||""),
        hasFocus:Boolean(document.hasFocus&&document.hasFocus()),
        active:ae?{tag:ae.tagName,className:String(ae.className||"").slice(0,120),id:ae.id||""}:null,
        contentActive:Boolean(content&&content.contains&&content.contains(ae)),
        modals:document.querySelectorAll(".modal-container,.prompt").length,
        cards,
        cm:[...document.querySelectorAll(".cm-editor")].slice(0,6).map((el)=>{const r=el.getBoundingClientRect();return {className:String(el.className||"").slice(0,80),w:Math.round(r.width),h:Math.round(r.height),focused:el.classList.contains("cm-focused")};}),
        viewType:view&&view.getViewType&&view.getViewType(),
        source:Boolean(view&&view.getState&&view.getState()&&view.getState().source),
        file:file&&file.path||null,
        bodyClass:String(document.body.className||"").slice(0,160)
      };
    })())`);
  } catch {
    return "unavailable";
  }
}

async function removeOverlayDom(client) {
  try {
    await evaluate(client, `(() => { for (const el of document.querySelectorAll(".modal-container, .prompt, .suggestion-container, .notice")) { try { el.remove(); } catch {} } })()`);
  } catch {}
}

async function dismissOverlays(client) {
  await removeOverlayDom(client);
  await sendKeyBestEffort(client, "Escape", "Escape");
}

async function focusEditor(client) {
  let inputUsable = true;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await evaluate(client, `(() => {
      const a=window.app;
      const workspace=a&&a.workspace;
      const leaf=workspace&&workspace.activeLeaf;
      if(leaf&&workspace.setActiveLeaf) workspace.setActiveLeaf(leaf,{focus:true});
      const commands=a&&a.commands;
      if(commands&&typeof commands.executeCommandById==="function") commands.executeCommandById("editor:focus");
      const editor=(workspace&&workspace.activeEditor&&workspace.activeEditor.editor)||(leaf&&leaf.view&&leaf.view.editor);
      if(editor&&typeof editor.focus==="function") editor.focus();
      const cm=editor&&editor.cm;
      if(cm&&typeof cm.focus==="function") cm.focus();
      try {
        const pos=editor&&editor.getCursor&&editor.getCursor();
        if(pos&&typeof editor.scrollIntoView==="function") editor.scrollIntoView(pos,true);
      } catch {}
      const el=(cm&&cm.contentDOM)||document.querySelector(".workspace-leaf.mod-active .cm-editor .cm-content")||document.querySelector(".cm-editor .cm-content");
      if(el&&typeof el.focus==="function") el.focus();
    })()`);
    if (await evaluate(client, editorFocusedExpression(), 3000)) return;
    if (inputUsable) {
      let geometry = null;
      try { geometry = await evaluate(client, collectEditorClickGeometryExpression(), 3000); } catch {}
      const point = pickEditorClickPoint(geometry);
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
        try {
          await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 }, SETUP_INPUT_TIMEOUT_MS);
          await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 }, SETUP_INPUT_TIMEOUT_MS);
        } catch (error) {
          if (!isCdpTimeout(error)) throw error;
          inputUsable = false;
        }
      }
      if (await evaluate(client, editorFocusedExpression(), 3000)) return;
    }
    if (inputUsable) await dismissOverlays(client);
    else await removeOverlayDom(client);
    await sleep(200);
  }
}

async function noteOpenSnapshot(client, notePath) {
  try {
    const raw = await evaluate(client, noteOpenSnapshotExpression(notePath), 3000);
    return JSON.stringify(publicNoteOpenSnapshot(raw));
  } catch {
    return JSON.stringify(publicNoteOpenSnapshot(null));
  }
}

async function tryCreateLeafOpen(client, notePath) {
  try {
    const result = await evaluate(client, `(() => (async () => {
      const target=${JSON.stringify(notePath)};
      const a=window.app;
      const w=a&&a.workspace;
      const file=a&&a.vault&&a.vault.getAbstractFileByPath(target);
      if(!w||!file||file.children) return {ok:false,via:"missing"};
      let leaf=null;
      if(typeof w.getLeaf==="function") {
        try { leaf=w.getLeaf("tab"); } catch {}
        if(!leaf) try { leaf=w.getLeaf(true); } catch {}
      }
      if(leaf&&typeof leaf.openFile==="function") {
        await leaf.openFile(file,{active:true});
        if(typeof w.setActiveLeaf==="function") w.setActiveLeaf(leaf,{focus:true});
        return {ok:true,via:"new-leaf"};
      }
      if(typeof w.openLinkText==="function") {
        await w.openLinkText(target,"",true);
        return {ok:true,via:"openLinkText"};
      }
      return {ok:false,via:"no-leaf"};
    })())()`, CDP_TIMEOUT_MS);
    return Boolean(result && result.ok);
  } catch {
    return false;
  }
}

async function openNote(client, notePath) {
  await removeOverlayDom(client);
  try {
    await waitFor(client, `Boolean(window.app&&window.app.workspace&&window.app.workspace.layoutReady===true)`, "workspace-layout", GESTURE_TIMEOUT_MS);
  } catch {}
  try {
    await waitFor(client, `Boolean(window.app&&window.app.vault&&window.app.vault.getAbstractFileByPath(${JSON.stringify(notePath)}))`, "note-indexed");
  } catch (error) {
    throw new Error(`${error.message} ${await noteOpenSnapshot(client, notePath)}`);
  }
  const deadline = Date.now() + GESTURE_TIMEOUT_MS;
  let open = false;
  while (Date.now() < deadline && !open) {
    if (interrupted) throw new Error(`profile interrupted by ${interrupted}`);
    try { open = Boolean(await evaluate(client, noteIsOpenExpression(notePath), 3000)); } catch { open = false; }
    if (open) break;
    try {
      await evaluate(client, openNoteExpression(notePath), Math.min(CDP_TIMEOUT_MS, Math.max(1000, deadline - Date.now())));
    } catch {}
    try { open = Boolean(await evaluate(client, noteIsOpenExpression(notePath), 3000)); } catch { open = false; }
    if (open) break;
    await removeOverlayDom(client);
    await sleep(150);
  }
  if (!open) {
    await tryCreateLeafOpen(client, notePath);
    try {
      await waitFor(client, noteIsOpenExpression(notePath), "note-open");
    } catch (error) {
      const snapshot = await noteOpenSnapshot(client, notePath);
      console.error(`note-open diagnostics: ${snapshot}`);
      throw new Error(`${error.message} ${snapshot}`);
    }
  }
  try { await evaluate(client, activateNoteLeafExpression(notePath), 3000); } catch {}
  await waitFor(client, `Boolean(document.querySelector(".cm-editor .cm-content"))`, "editor-ready");
  const widgetDeadline = Date.now() + 2000;
  while (Date.now() < widgetDeadline) {
    try {
      if (await evaluate(client, `Boolean(document.querySelector(".workspace-leaf.mod-active .cm-editor .cm-content .cm-line"))`, 3000)) break;
    } catch {}
    await sleep(100);
  }
  await sendKeyBestEffort(client, "Escape", "Escape");
  await focusEditor(client);
  try {
    await waitFor(client, editorFocusedExpression(), "editor-focus");
  } catch (error) {
    const snapshot = await editorFocusSnapshot(client);
    console.error(`editor-focus diagnostics: ${snapshot}`);
    throw new Error(`${error.message} ${snapshot}`);
  }
}

function quickSwitcherSelectionMatches(notePath, selected) {
  const target = String(notePath || "");
  const item = selected && typeof selected === "object" ? selected : {};
  if (item.path) return item.path === target;
  const expected = path.basename(target).replace(/\.md$/iu, "").normalize("NFKC");
  const text = String(item.text || "").trim().normalize("NFKC");
  return Boolean(expected && (text === expected || text.split(/\s+/u).includes(expected)));
}

function quickSwitcherInputExpression() {
  return `(() => {
    const dialog=document.querySelector(".prompt");
    const input=dialog&&dialog.querySelector("input.prompt-input, input[type=search], input");
    return Boolean(dialog&&input&&document.activeElement===input);
  })()`;
}

function quickSwitcherRuntimeDiagnosticsExpression() {
  return `(() => {
    const app=window.app;
    const dialog=document.querySelector(".prompt");
    const input=dialog&&dialog.querySelector("input.prompt-input, input[type=search], input");
    const active=document.activeElement;
    let commandRegistered=null;
    let bindings=null;
    try { commandRegistered=Boolean(app&&app.commands&&app.commands.findCommand&&app.commands.findCommand("switcher:open")); } catch {}
    let switcherPluginEnabled=null;
    try {
      const plugin=app&&app.internalPlugins&&app.internalPlugins.getPluginById&&app.internalPlugins.getPluginById("switcher");
      switcherPluginEnabled=Boolean(plugin&&plugin.enabled);
    } catch {}
    try {
      const values=app&&app.hotkeyManager&&app.hotkeyManager.getHotkeys&&app.hotkeyManager.getHotkeys("switcher:open");
      if(Array.isArray(values)) bindings=values.slice(0,6).map((item)=>({
        key:/^[A-Za-z0-9]+$/u.test(String(item&&item.key||""))?String(item.key):null,
        modifiers:Array.isArray(item&&item.modifiers)?item.modifiers.filter((value)=>["Ctrl","Meta","Mod","Alt","Shift"].includes(value)):null
      }));
    } catch {}
    const hasCtrlO=Array.isArray(bindings)&&bindings.some((item)=>String(item.key||"").toLowerCase()==="o"&&Array.isArray(item.modifiers)&&(item.modifiers.includes("Ctrl")||item.modifiers.includes("Mod")));
    return {
      commandRegistered,
      switcherPluginEnabled,
      hasCtrlO,
      bindings,
      promptPresent:Boolean(dialog),
      inputPresent:Boolean(input),
      inputFocused:Boolean(input&&document.activeElement===input),
      activeTag:active&&active.tagName||null,
      activeClass:String(active&&active.className||"").slice(0,100),
      documentHasFocus:Boolean(document.hasFocus&&document.hasFocus()),
      editorFocused:Boolean(document.querySelector(".cm-editor.cm-focused")||(active&&active.closest&&active.closest(".cm-editor")))
    };
  })()`;
}

function quickSwitcherQueryMatchesExpression(query) {
  return `(() => {
    const dialog=document.querySelector(".prompt");
    const input=dialog&&dialog.querySelector("input.prompt-input, input[type=search], input");
    return Boolean(dialog&&input&&String(input.value||"")===${JSON.stringify(query)});
  })()`;
}

function quickSwitcherDiagnosticsExpression(notePath, query) {
  const expected = path.basename(notePath).replace(/\.md$/iu, "").normalize("NFKC");
  return `(() => {
    const dialog=document.querySelector(".prompt");
    const input=dialog&&dialog.querySelector("input.prompt-input, input[type=search], input");
    const rows=dialog?[...dialog.querySelectorAll(".suggestion-item")]:[];
    const selected=rows.find((row)=>row.classList.contains("is-selected")||row.getAttribute("aria-selected")==="true")||null;
    const identity=(row)=>row&&(row.getAttribute("data-path")||row.dataset&&row.dataset.path)||null;
    const title=(row)=>String(row&&((row.querySelector(".suggestion-title")||{}).textContent)||row&&row.textContent||"").trim().normalize("NFKC");
    const target=${JSON.stringify(notePath)};
    const expected=${JSON.stringify(expected)};
    const query=${JSON.stringify(query)};
    const matches=(row)=>identity(row)===target||(!identity(row)&&Boolean(expected&&title(row).split(/\\s+/u).includes(expected)));
    return {
      dialog:Boolean(dialog),
      inputFocused:Boolean(input&&document.activeElement===input),
      inputMatches:Boolean(input&&String(input.value||"")===query),
      inputLength:input?String(input.value||"").length:0,
      rowCount:rows.length,
      selectedIndex:selected?rows.indexOf(selected):-1,
      selectedHasPath:Boolean(identity(selected)),
      selectedMatchesTarget:Boolean(selected&&matches(selected)),
      matchingRows:rows.filter(matches).length
    };
  })()`;
}

function quickSwitcherSelectionExpression() {
  return `(() => {
    const row=document.querySelector(".prompt .suggestion-item.is-selected, .prompt .suggestion-item[aria-selected=true]");
    if(!row) return null;
    const title=row.querySelector(".suggestion-title");
    return {path:row.getAttribute("data-path")||row.dataset&&row.dataset.path||null,text:String(title&&title.textContent||row.textContent||"").trim()};
  })()`;
}

async function quickSwitcherGesture(client, notePath) {
  const before = await editorSelection(client);
  if (before.path === notePath) throw new Error("quick switcher setup did not begin on a different note");
  const openDeadline = stepDeadline();
  await chord(client, "o", "KeyO", { ctrl: true }, remainingMs(openDeadline));
  try {
    await waitFor(client, quickSwitcherInputExpression(), "quick-switcher-input", remainingMs(openDeadline));
  } catch (error) {
    const diagnostics = await evaluate(client, quickSwitcherRuntimeDiagnosticsExpression(), 3000).catch(() => null);
    throw new Error(`${error.message}; quick-switcher runtime diagnostics ${JSON.stringify(diagnostics)}`);
  }
  const query = path.basename(notePath).replace(/\.md$/iu, "");
  const queryDeadline = stepDeadline();
  await typeText(client, query, remainingMs(queryDeadline));
  await waitForQuickSwitcherQuery(client, query, remainingMs(queryDeadline));
  await waitForQuickSwitcherSelection(client, notePath, remainingMs(queryDeadline));
  const enterDeadline = stepDeadline();
  await sendKey(client, "Enter", "Enter", 0, undefined, remainingMs(enterDeadline));
  await waitFor(client, `(() => { const w=window.app&&window.app.workspace; const f=w&&w.getActiveFile&&w.getActiveFile(); return Boolean(f&&f.path===${JSON.stringify(notePath)}&&${editorFocusedExpression()}); })()`, "quick-switcher-target-and-focus", remainingMs(enterDeadline));
  const after = await editorSelection(client);
  if (!after || after.path !== notePath || !after.focused) throw new Error("quick switcher did not leave the exact target focused");
  return after;
}

async function waitForQuickSwitcherQuery(client, query, timeout = GESTURE_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error(`profile interrupted by ${interrupted}`);
    try {
      if (await evaluate(client, quickSwitcherQueryMatchesExpression(query), Math.min(3000, Math.max(500, deadline - Date.now())))) return;
    } catch {}
    await sleep(Math.min(100, Math.max(1, deadline - Date.now())));
  }
  const snapshot = await evaluate(client, quickSwitcherDiagnosticsExpression("", query), 3000).catch(() => null);
  throw new Error(`quick switcher did not accept the requested query ${snapshot ? JSON.stringify(snapshot) : ""}`.trim());
}

async function waitForQuickSwitcherSelection(client, notePath, timeout = GESTURE_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error(`profile interrupted by ${interrupted}`);
    try {
      const selected = await evaluate(client, quickSwitcherSelectionExpression(), Math.min(3000, Math.max(500, deadline - Date.now())));
      // Obsidian may render a note's visible title while omitting its path from the
      // suggestion DOM. A pathless selected row is therefore only a selectable
      // result; quickSwitcherGesture verifies the exact active file after Enter.
      if (selected && selected.path && quickSwitcherSelectionMatches(notePath, selected)) return selected;
      if (selected && !selected.path && String(selected.text || "").trim()) return selected;
    } catch {}
    await sleep(Math.min(100, Math.max(1, deadline - Date.now())));
  }
  const snapshot = await evaluate(client, quickSwitcherDiagnosticsExpression(notePath, path.basename(notePath).replace(/\.md$/iu, "")), 3000).catch(() => null);
  throw new Error(`quick switcher did not expose a selectable result ${snapshot ? JSON.stringify(snapshot) : ""}`.trim());
}

async function clickMarker(client, marker) {
  const placed = await evaluate(client, `(() => {
    const editor=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    if(!editor||typeof editor.getValue!=="function") return false;
    const text=String(editor.getValue()||"");
    const index=text.indexOf(${JSON.stringify(marker)});
    if(index<0) return false;
    if(typeof editor.offsetToPos==="function" && typeof editor.setCursor==="function") {
      const pos=editor.offsetToPos(index);
      editor.setCursor({line:pos.line,ch:0});
      if(typeof editor.scrollIntoView==="function") editor.scrollIntoView({from:pos,to:pos},true);
    }
    if(typeof editor.focus==="function") editor.focus();
    const el=document.querySelector(".workspace-leaf.mod-active .cm-editor .cm-content") || document.querySelector(".cm-editor .cm-content");
    if(el&&typeof el.focus==="function") el.focus();
    return true;
  })()`);
  if (!placed) {
    const rect = await evaluate(client, `(() => { const rows=[...document.querySelectorAll(".workspace-leaf.mod-active .cm-line, .cm-line")]; const row=rows.find((line)=>line.textContent.includes(${JSON.stringify(marker)})); if(!row) return null; const r=row.getBoundingClientRect(); return {x:r.left+Math.min(24,Math.max(5,r.width/3)),y:r.top+r.height/2}; })()`);
    if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.y)) throw new Error(`scratch task row is not visible in the editor ${await editorFocusSnapshot(client)}`);
    await client.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y }, CDP_TIMEOUT_MS);
    await client.call("Input.dispatchMouseEvent", { type: "mousePressed", x: rect.x, y: rect.y, button: "left", clickCount: 1 }, CDP_TIMEOUT_MS);
    await client.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: rect.x, y: rect.y, button: "left", clickCount: 1 }, CDP_TIMEOUT_MS);
  }
  await focusEditor(client);
  try {
    await waitFor(client, editorFocusedExpression(), "editor-focus");
  } catch (error) {
    const snapshot = await editorFocusSnapshot(client);
    console.error(`editor-focus diagnostics: ${snapshot}`);
    throw new Error(`${error.message} ${snapshot}`);
  }
}

function editorSelectionExpression() {
  return `(() => {
    const a=window.app; const w=a&&a.workspace; const file=w&&w.getActiveFile&&w.getActiveFile();
    const editor=w&&w.activeEditor&&w.activeEditor.editor;
    let line=null; let head=null;
    try { const cm=editor&&editor.cm; head=cm&&cm.state&&cm.state.selection.main.head; line=cm&&cm.state&&cm.state.doc.lineAt(head).number; } catch {}
    const vimConfig=Boolean(a&&a.vault&&a.vault.getConfig&&a.vault.getConfig("vimMode"));
    return { path:file&&file.path||null, line, head, focused:Boolean(document.querySelector(".cm-editor.cm-focused") || (document.activeElement && document.activeElement.closest && document.activeElement.closest(".cm-editor"))), vim:Boolean(vimConfig||document.body.classList.contains("is-vim-mode")||document.querySelector(".cm-editor.cm-vimMode")) };
  })()`;
}

async function editorSelection(client, timeout = CDP_TIMEOUT_MS) {
  return evaluate(client, editorSelectionExpression(), timeout);
}

async function editorState(client) {
  return evaluate(client, `(() => {
    const selection=${editorSelectionExpression()};
    const editor=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    let text="";
    try { text=editor&&editor.getValue?editor.getValue():""; } catch {}
    return Object.assign(selection, { text });
  })()`);
}

async function markWindow(client, name) {
  await evaluate(client, `window.__bobPerfMark && window.__bobPerfMark(${JSON.stringify(name)})`);
}

async function timedGesture(client, scenario, operation, phase, sampleIndex, fn, cpuProfiles) {
  const window = `${scenario}:${operation}:${phase}:${sampleIndex}`;
  await cpuProfileStart(client);
  await markWindow(client, window);
  const start = await evaluate(client, "performance.now()");
  await fn();
  const end = await evaluate(client, "performance.now()");
  const profile = await cpuProfileStop(client, scenario, window, { phase, sampleIndex });
  cpuProfiles.push(profile);
  await markWindow(client, "between-gestures");
  return Math.max(0, end - start);
}

async function explicitNormal(client, state) {
  const deadline = stepDeadline();
  await sendKey(client, "Escape", "Escape", 0, undefined, remainingMs(deadline));
  await sleep(80);
  if (state && state.vim) {
    try {
      await waitFor(client, `Boolean(document.querySelector(".cm-editor.cm-vimMode") || document.body.classList.contains("is-vim-mode"))`, "vim-normal-mode", remainingMs(deadline));
    } catch {
      await sendKey(client, "Escape", "Escape", 0, undefined, remainingMs(stepDeadline()));
    }
  }
}

async function reviewQueueSnapshot(client) {
  try {
    return await evaluate(client, `JSON.stringify((() => {
      const plugins=(window.app&&window.app.plugins&&window.app.plugins.plugins)||{};
      const tasks=plugins[${JSON.stringify(support.TASKS_PLUGIN_ID)}];
      const list=tasks&&typeof tasks.getTasks==="function"?tasks.getTasks():null;
      const api=plugins["bob-ledger-tools"]&&plugins["bob-ledger-tools"].api&&plugins["bob-ledger-tools"].api.freshness;
      const queue=api&&typeof api.queue==="function"?api.queue():null;
      return {
        tasksLoaded:Boolean(tasks),
        tasksState:tasks&&typeof tasks.getState==="function"?tasks.getState():null,
        taskCount:Array.isArray(list)?list.length:null,
        freshness:Boolean(api),
        queueLength:Array.isArray(queue)?queue.length:null,
        tiers:Array.isArray(queue)?queue.map((entry)=>entry&&entry.tier).filter(Boolean):null
      };
    })())`);
  } catch {
    return "unavailable";
  }
}

// A fresh scratch profile indexes the copied vault from scratch, and Obsidian
// keeps parsing thousands of notes long after the workspace and Tasks report
// ready. Gestures must not run mid-index: the Depends-on pool would miss
// unindexed fixture rows, and measured windows would absorb indexing CPU.
// The wait is untimed, outside every measured window, and its duration is
// reported so comparisons can disclose it.
const METADATA_INDEX_TIMEOUT_MS = 20 * 60_000;

function metadataIndexCleanExpression() {
  return `(() => {
    const cache=window.app&&window.app.metadataCache;
    if(!cache) return false;
    if(typeof cache.isCacheClean==="function") return cache.isCacheClean()===true;
    return cache.inProgressTaskCount===0;
  })()`;
}

async function waitForMetadataIndex(client, timeoutMs = METADATA_INDEX_TIMEOUT_MS) {
  const started = Date.now();
  try {
    await waitFor(client, metadataIndexCleanExpression(), "metadata-index-clean", timeoutMs);
  } catch (error) {
    const pending = await evaluate(client, `(() => { const cache=window.app&&window.app.metadataCache; return cache&&typeof cache.inProgressTaskCount==="number"?cache.inProgressTaskCount:null; })()`, 3000).catch(() => null);
    throw new Error(`${error.message}; metadata files still queued ${JSON.stringify(pending)}`);
  }
  return Date.now() - started;
}

async function waitForReviewQueue(client) {
  const expression = `(() => {
    const plugins=(window.app&&window.app.plugins&&window.app.plugins.plugins)||{};
    const tasks=plugins[${JSON.stringify(support.TASKS_PLUGIN_ID)}];
    if(!tasks) return false;
    const state=typeof tasks.getState==="function"?tasks.getState():"Warm";
    if(state&&state!=="Warm") return false;
    const list=typeof tasks.getTasks==="function"?tasks.getTasks():[];
    if(!Array.isArray(list)||list.length<${REVIEW_QUEUE_MIN}) return false;
    const api=plugins["bob-ledger-tools"]&&plugins["bob-ledger-tools"].api&&plugins["bob-ledger-tools"].api.freshness;
    if(!api||typeof api.queue!=="function") return false;
    const queue=api.queue();
    return Array.isArray(queue)&&queue.length>=${REVIEW_QUEUE_MIN};
  })()`;
  try {
    await waitFor(client, expression, "review-queue", PLUGIN_TIMEOUT_MS);
  } catch {
    throw new Error(`review walk queue is not ready ${await reviewQueueSnapshot(client)}`);
  }
}

function selectionChanged(before, after) {
  if (!after || after.line == null) return false;
  const origin = before && typeof before === "object" ? before : {};
  if (origin.path && after.path && origin.path !== after.path) return true;
  if (origin.line != null && after.line !== origin.line) return true;
  if (origin.head != null && after.head !== origin.head) return true;
  return false;
}

function selectionMoved(before, after) {
  return Boolean(after && after.focused === true && selectionChanged(before, after));
}

function selectionIdentity(state) {
  const value = state && typeof state === "object" ? state : {};
  return {
    path: value.path || null,
    line: value.line == null ? null : value.line,
    head: value.head == null ? null : value.head,
    focused: Boolean(value.focused),
    vim: Boolean(value.vim),
  };
}

function publicSelectionIdentity(state, origin) {
  const id = selectionIdentity(state);
  const originPath = origin && origin.path;
  return {
    hasPath: Boolean(id.path),
    pathChanged: Boolean(originPath && id.path && originPath !== id.path),
    line: id.line,
    head: id.head,
    focused: id.focused,
    vim: id.vim,
  };
}

function closeMarkerLine(text) {
  return String(text || "").split("\n").find((row) => row.includes(support.CLOSE_MARKER)) || "";
}

function closeTargetIsOpen(text) {
  return /^\s*[-*+]\s+\[[ */?]\]/.test(closeMarkerLine(text));
}

function closeTargetIsClosed(text) {
  return /^\s*[-*+]\s+\[[xX]\]/.test(closeMarkerLine(text));
}

function rewriteCloseMarkerCheckbox(text, nextSymbol) {
  const original = String(text || "");
  const pattern = nextSymbol === "x" ? /^(\s*[-*+]\s+\[)[ */?]/ : /^(\s*[-*+]\s+\[)[xX-]/;
  let changed = false;
  const next = original.split("\n").map((row) => {
    if (!row.includes(support.CLOSE_MARKER)) return row;
    const rewritten = row.replace(pattern, `$1${nextSymbol}`);
    if (rewritten !== row) changed = true;
    return rewritten;
  }).join("\n");
  return { text: next, changed };
}

function rewriteCloseTargetDone(text) {
  return rewriteCloseMarkerCheckbox(text, "x");
}

function rewriteCloseTargetOpen(text) {
  return rewriteCloseMarkerCheckbox(text, " ");
}

function closeLineSnapshot(text) {
  const line = closeMarkerLine(text);
  const checkboxMatch = line.match(/^\s*[-*+]\s+\[([^\]]*)\]/);
  return {
    hasMarker: Boolean(line),
    hasTaskTag: /(?:^|[^A-Za-z0-9_/#-])#task(?:$|[^A-Za-z0-9_-])/.test(line),
    checkbox: checkboxMatch ? checkboxMatch[1] : null,
    hasCompletion: /\[completion::/i.test(line),
    open: closeTargetIsOpen(line),
    closed: closeTargetIsClosed(line),
  };
}

function closeTargetClosedExpression(notePath) {
  return `(() => {
    const v=window.app&&window.app.vault;
    const adapter=v&&v.adapter;
    if(!adapter||typeof adapter.read!=="function") return false;
    return adapter.read(${JSON.stringify(notePath)}).then((t)=>{
      const line=(String(t).split("\\n").find((row)=>row.includes(${JSON.stringify(support.CLOSE_MARKER)}))||"");
      return /^\\s*[-*+]\\s+\\[[xX]\\]/.test(line);
    }).catch(()=>false);
  })()`;
}

function closeTargetPersistedOpenExpression(notePath) {
  return `(() => {
    const adapter=window.app&&window.app.vault&&window.app.vault.adapter;
    if(!adapter||typeof adapter.read!=="function") return false;
    return adapter.read(${JSON.stringify(notePath)}).then((t)=>{
      const line=(String(t).split("\\n").find((row)=>row.includes(${JSON.stringify(support.CLOSE_MARKER)}))||"");
      return /^\\s*[-*+]\\s+\\[[ */?]\\]/.test(line);
    }).catch(()=>false);
  })()`;
}

function closeTargetOpenExpression() {
  return `(() => {
    const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    const t=e&&e.getValue?e.getValue():"";
    const line=(String(t).split("\\n").find((row)=>row.includes(${JSON.stringify(support.CLOSE_MARKER)}))||"");
    return /^\\s*[-*+]\\s+\\[[ */?]\\]/.test(line);
  })()`;
}

function closeTargetRewriteExpression(nextSymbol) {
  const from = nextSymbol === "x" ? "[ */?]" : "[xX-]";
  return `(() => {
    const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    if(!e||typeof e.getValue!=="function"||typeof e.setValue!=="function") return false;
    const marker=${JSON.stringify(support.CLOSE_MARKER)};
    const next=e.getValue().split("\\n").map((row)=>row.includes(marker)?row.replace(/^(\\s*[-*+]\\s+\\[)${from}/, "$1${nextSymbol}"):row).join("\\n");
    if(next===e.getValue()) return false;
    e.setValue(next);
    return true;
  })()`;
}

async function waitForSelectionMove(client, origin, timeout = GESTURE_TIMEOUT_MS) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (interrupted) throw new Error(`profile interrupted by ${interrupted}`);
    try {
      const after = await editorSelection(client, 3000);
      if (selectionChanged(origin, after)) return after;
    } catch {}
    await sleep(100);
  }
  return null;
}

async function walkFailureSnapshot(client, origin) {
  const queue = await reviewQueueSnapshot(client);
  const after = await editorSelection(client).catch(() => null);
  let nav = null;
  try {
    nav = await evaluate(client, `(() => {
      const plugin=window.app&&window.app.plugins&&window.app.plugins.plugins["bob-navigation-hotkeys"];
      const current=plugin&&plugin.reviewWalkCurrent;
      const landing=plugin&&plugin.reviewLanding;
      const commands=window.app&&window.app.commands;
      const commandId="bob-navigation-hotkeys:jump-to-next-due-task";
      return {
        busy:Boolean(plugin&&typeof plugin.reviewWalkBusy==="function"&&plugin.reviewWalkBusy()),
        hasJump:Boolean(plugin&&typeof plugin.jumpToDueTask==="function"),
        command:Boolean(commands&&((typeof commands.findCommand==="function"&&commands.findCommand(commandId))||(commands.commands&&commands.commands[commandId]))),
        current:current?{hasPath:Boolean(current.path),line:current.line==null?null:current.line,hasKey:Boolean(current.key),tier:current.tier||null}:null,
        landing:landing?{hasPath:Boolean(landing.path),hasKey:Boolean(landing.key),tier:landing.tier||null}:null
      };
    })()`);
  } catch {
    nav = "unavailable";
  }
  let parsedQueue = queue;
  try { parsedQueue = JSON.parse(queue); } catch {}
  return JSON.stringify({
    origin: publicSelectionIdentity(origin),
    after: publicSelectionIdentity(after, origin),
    nav,
    queue: parsedQueue,
  });
}

function reviewWalkSettledExpression(origin, priorEpoch) {
  return `(() => {
    const a=window.app; const w=a&&a.workspace;
    const nav=a&&a.plugins&&a.plugins.plugins&&a.plugins.plugins["bob-navigation-hotkeys"];
    const landing=nav&&nav.reviewLanding;
    const editor=w&&w.activeEditor&&w.activeEditor.editor;
    const file=w&&w.getActiveFile&&w.getActiveFile();
    let cursor=null; let line=null;
    try { cursor=editor&&editor.getCursor&&editor.getCursor(); line=cursor&&editor.getLine&&editor.getLine(cursor.line); } catch {}
    const selection=${editorSelectionExpression()};
    const moved=Boolean(selection.path&&selection.line!=null&&(
      selection.path!==${JSON.stringify(origin.path || null)}||
      selection.line!==${JSON.stringify(origin.line == null ? null : origin.line)}||
      selection.head!==${JSON.stringify(origin.head == null ? null : origin.head)}
    ));
    let busy=true;
    try { busy=Boolean(nav&&typeof nav.reviewWalkBusy==="function"&&nav.reviewWalkBusy()); } catch {}
    return Boolean(nav&&Number(nav.reviewLandingEpoch)>${Number(priorEpoch) || 0}&&!busy&&landing&&file&&file.path===landing.path&&line===landing.text&&selection.focused&&moved);
  })()`;
}

function reviewWalkStateExpression() {
  return `(() => {
    const a=window.app; const w=a&&a.workspace;
    const nav=a&&a.plugins&&a.plugins.plugins&&a.plugins.plugins["bob-navigation-hotkeys"];
    const landing=nav&&nav.reviewLanding;
    const editor=w&&w.activeEditor&&w.activeEditor.editor;
    const file=w&&w.getActiveFile&&w.getActiveFile();
    let cursor=null; let lineText=null;
    try { cursor=editor&&editor.getCursor&&editor.getCursor(); lineText=cursor&&editor.getLine&&editor.getLine(cursor.line); } catch {}
    const selection=${editorSelectionExpression()};
    let busy=true;
    try { busy=Boolean(nav&&typeof nav.reviewWalkBusy==="function"&&nav.reviewWalkBusy()); } catch {}
    return {path:selection.path,line:selection.line,head:selection.head,focused:selection.focused,lineText,landingPath:landing&&landing.path||null,landingText:landing&&landing.text||null,epoch:Number(nav&&nav.reviewLandingEpoch)||0,busy};
  })()`;
}

async function prepareWalkGesture(client) {
  await waitForReviewQueue(client);
  await waitFor(client, `(() => { const nav=window.app&&window.app.plugins&&window.app.plugins.plugins["bob-navigation-hotkeys"]; try { return Boolean(nav&&typeof nav.reviewWalkBusy==="function"&&!nav.reviewWalkBusy()); } catch { return false; } })()`, "review-walk-ready");
  const state = await editorState(client);
  if (!state.focused) await focusEditor(client);
  const focused = await editorState(client);
  if (!focused.vim) throw new Error("review walk requires Vim mode to be enabled before timing");
  await explicitNormal(client, focused);
  const ready = await editorState(client);
  if (!ready.focused || !ready.vim) throw new Error("review walk editor focus or Vim mode was not ready before timing");
}

async function walkGesture(client) {
  let previous = await editorSelection(client);
  if (!previous.focused || !previous.vim) throw new Error("walk requires a focused editor in Vim mode");
  for (let index = 0; index < WALK_PRESSES; index += 1) {
    const origin = selectionIdentity(previous);
    const priorEpoch = await evaluate(client, `(() => { const nav=window.app&&window.app.plugins&&window.app.plugins.plugins["bob-navigation-hotkeys"]; return Number(nav&&nav.reviewLandingEpoch)||0; })()`);
    const pressDeadline = stepDeadline();
    await sendKey(client, "]", "BracketRight", 0, "]", remainingMs(pressDeadline));
    await sendKey(client, "s", "KeyS", 0, "s", remainingMs(pressDeadline));
    try { await waitFor(client, reviewWalkSettledExpression(origin, priorEpoch), "review-walk-settled", remainingMs(pressDeadline)); }
    catch (error) { throw new Error(`${error.message} ${await walkFailureSnapshot(client, origin)}`); }
    const settled = await evaluate(client, reviewWalkStateExpression());
    if (!reviewWalkLandingValid(origin, settled, priorEpoch)) throw new Error(`review walk did not reach its settled product landing ${await walkFailureSnapshot(client, origin)}`);
    previous = selectionIdentity(settled);
    if (!previous.focused) throw new Error(`review walk landed without editor focus ${await walkFailureSnapshot(client, origin)}`);
  }
  return previous.line;
}

async function closeFailureSnapshot(client, notePath, extras = {}) {
  const state = await editorState(client).catch(() => null);
  let persistedDone = false;
  try { persistedDone = Boolean(await evaluate(client, closeTargetClosedExpression(notePath))); } catch {}
  let cursor = null;
  try {
    cursor = await evaluate(client, `(() => {
      const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
      return e&&e.getCursor?e.getCursor():null;
    })()`);
  } catch {
    cursor = "unavailable";
  }
  return JSON.stringify({
    ...extras,
    activeTarget: closeLineSnapshot(state && state.text),
    persistedDone,
    focused: Boolean(state && state.focused),
    cursor: cursor && typeof cursor === "object" ? { line: cursor.line, ch: cursor.ch } : cursor,
  });
}

async function installCloseKeyDiagnostic(client) {
  if (process.env.BOB_OBSIDIAN_PERF_KEY_DIAG !== "1") return false;
  return evaluate(client, `(() => {
    const events=[];
    const capture=(event)=>events.push({key:String(event.key||""),code:String(event.code||""),keyCode:Number(event.keyCode||0),which:Number(event.which||0),ctrl:Boolean(event.ctrlKey),shift:Boolean(event.shiftKey),targetEditor:Boolean(event.target&&event.target.closest&&event.target.closest(".cm-editor"))});
    document.addEventListener("keydown",capture,true);
    document.addEventListener("keyup",capture,true);
    window.__bobPerfCloseKeyDiagnostic=()=>{
      document.removeEventListener("keydown",capture,true);
      document.removeEventListener("keyup",capture,true);
      const plugins=window.app&&window.app.plugins&&window.app.plugins.plugins||{};
      const cycler=plugins["task-status-cycler"];
      const app=window.app;
      const commandId="task-status-cycler:toggle-task-open-done";
      let commandRegistered=false;
      let hotkeyManagerApiAvailable=false;
      let hotkeys=null;
      let hasCtrlEnter=null;
      try { commandRegistered=Boolean(app&&app.commands&&app.commands.findCommand&&app.commands.findCommand(commandId)); } catch {}
      try {
        const manager=app&&app.hotkeyManager;
        hotkeyManagerApiAvailable=Boolean(manager&&typeof manager.getHotkeys==="function");
        const values=hotkeyManagerApiAvailable?manager.getHotkeys(commandId):null;
        if(Array.isArray(values)) {
          hotkeys=values.slice(0,6).map((item)=>({
            key:String(item&&item.key||"").slice(0,20),
            modifiers:Array.isArray(item&&item.modifiers)?item.modifiers.filter((value)=>["Ctrl","Control","Meta","Mod","Alt","Shift"].includes(value)):[],
          }));
          hasCtrlEnter=hotkeys.some((item)=>item.key==="Enter"&&item.modifiers.some((value)=>value==="Ctrl"||value==="Control"));
        }
      } catch {}
      return {events,cyclerLoaded:Boolean(cycler),commandRegistered,hotkeyManagerApiAvailable,hotkeys,hasCtrlEnter,vimMappingsRegistered:Boolean(cycler&&cycler.vimMappingsRegistered),hasVimToggle:Boolean(cycler&&typeof cycler.handleVimTaskToggleOpenDone==="function"),vim:Boolean(document.querySelector(".cm-editor.cm-vimMode")||document.body.classList.contains("is-vim-mode"))};
    };
    return true;
  })()`);
}

async function closeGesture(client, dailyNote) {
  const before = await editorState(client);
  if (before.path !== dailyNote || !before.focused || !closeTargetIsOpen(before.text)) throw new Error("close target is not an open scratch task in the active target note");
  const closed = closeTargetClosedExpression(dailyNote);
  const keyDiagnostic = await installCloseKeyDiagnostic(client).catch(() => false);
  const deadline = stepDeadline();
  await chord(client, "Enter", "Enter", { ctrl: true }, remainingMs(deadline));
  try {
    await waitFor(client, closed, "task-closed", remainingMs(deadline));
    const selection = await editorSelection(client);
    if (keyDiagnostic) await evaluate(client, "window.__bobPerfCloseKeyDiagnostic&&window.__bobPerfCloseKeyDiagnostic()").catch(() => null);
    return selection;
  } catch (error) {
    const snapshot = await closeFailureSnapshot(client, dailyNote);
    const keys = keyDiagnostic ? await evaluate(client, "window.__bobPerfCloseKeyDiagnostic&&window.__bobPerfCloseKeyDiagnostic()").catch(() => null) : null;
    throw new Error(`${error.message} ${snapshot}${keys ? ` key diagnostics ${JSON.stringify(keys)}` : ""}`);
  }
}

async function typeGesture(client) {
  const deadline = stepDeadline();
  await typeText(client, FIXED_SENTENCE, remainingMs(deadline));
  await waitFor(client, `(() => { const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor; return Boolean(e&&e.getValue&&e.getValue().includes(${JSON.stringify(FIXED_SENTENCE)})); })()`, "fixed-sentence-typed", remainingMs(deadline));
}

function adapterContainsExpression(notePath, text) {
  return `(() => {
    const adapter=window.app&&window.app.vault&&window.app.vault.adapter;
    if(!adapter||typeof adapter.read!=="function") return Promise.resolve({readable:false,contains:false});
    return adapter.read(${JSON.stringify(notePath)}).then((value)=>({readable:true,contains:String(value).includes(${JSON.stringify(text)})})).catch(()=>({readable:false,contains:false}));
  })()`;
}

async function prepareSaveGesture(client, dailyNote) {
  const state = await editorState(client);
  if (state.path !== dailyNote || !state.focused) throw new Error("save preparation requires the intended daily note active and focused");
  const placed = await evaluate(client, `(() => {
    const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    if(!e||!e.getValue||!e.offsetToPos||!e.setCursor) return false;
    e.setCursor(e.offsetToPos(e.getValue().length));
    if(typeof e.focus==="function") e.focus();
    return true;
  })()`);
  if (!placed) throw new Error("save fixture cursor could not be prepared");
  await explicitNormal(client, state);
  if (state.vim) await sendKey(client, "i", "KeyI", 0, "i");
}

async function saveGesture(client, dailyNote, token) {
  const before = await evaluate(client, adapterContainsExpression(dailyNote, token));
  assertFreshSaveBoundary(before, "before the gesture");
  const editDeadline = stepDeadline();
  await typeText(client, token, remainingMs(editDeadline));
  await waitFor(client, `(() => { const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor; return Boolean(e&&e.getValue&&e.getValue().includes(${JSON.stringify(token)})); })()`, "save-edit-in-editor", remainingMs(editDeadline));
  const beforeSave = await evaluate(client, adapterContainsExpression(dailyNote, token));
  assertFreshSaveBoundary(beforeSave, "before Ctrl+S");
  const saveDeadline = stepDeadline();
  await chord(client, "s", "KeyS", { ctrl: true }, remainingMs(saveDeadline));
  await waitFor(client, `(() => ${adapterContainsExpression(dailyNote, token)}.then((value)=>Boolean(value&&value.readable&&value.contains)))()`, "fresh-save-persisted", remainingMs(saveDeadline));
}

async function runOperationSample(client, scenario, operation, notes, profiles, phase, sampleIndex) {
  const label = `${scenario}:${operation}:${phase}:${sampleIndex}`;
  await inStep(`${label} setup`, () => prepareOperationSample(client, operation, notes));
  return inStep(`${label} gesture`, () => timedGesture(client, scenario, operation, phase, sampleIndex, async () => {
    if (operation === "open_today") await quickSwitcherGesture(client, notes.dailyNote);
    else if (operation === "walk") await walkGesture(client);
    else if (operation === "close_task") await closeGesture(client, notes.dailyNote);
    else if (operation === "dependency_edit") await dependencyEditGesture(client, notes);
    else if (operation === "type") await typeGesture(client);
    else if (operation === "switch_note") await quickSwitcherGesture(client, notes.otherNote);
    else if (operation === "save") await saveGesture(client, notes.dailyNote, notes.lastSaveToken);
    else throw new Error("unknown gesture operation");
  }, profiles));
}

async function prepareOperationSample(client, operation, notes) {
  if (operation === "dependency_edit") {
    await resetDependencyProbe(client, notes);
    await waitFor(client, dependencyTargetCachedExpression(notes), "dependency-target-cached", PLUGIN_TIMEOUT_MS);
    await openNote(client, notes.dailyNote);
    await clickMarker(client, notes.dependencySourceMarker);
    await installDependencyKeyDiagnostic(client);
  } else if (operation === "open_today") {
    await openNote(client, notes.otherNote);
  } else {
    await openNote(client, notes.dailyNote);
  }
  if (operation === "walk") {
    await clickMarker(client, `${PROBE_MARKER} 1`);
    await prepareWalkGesture(client);
  } else if (operation === "close_task") {
    await clickMarker(client, support.CLOSE_MARKER);
    await explicitNormal(client, await editorState(client));
  } else if (operation === "type") {
    await clickMarker(client, "Bob profiler typing anchor.");
    const state = await editorState(client);
    await explicitNormal(client, state);
    if (state.vim) await sendKey(client, "i", "KeyI", 0, "i");
    await evaluate(client, `(() => { const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor; if(!e||!e.getValue||!e.offsetToPos||!e.setCursor) return false; e.setCursor(e.offsetToPos(e.getValue().length)); return true; })()`);
  } else if (operation === "switch_note") {
    // The timed portion is the user-facing quick-switcher command below.
  } else if (operation === "save") {
    await prepareSaveGesture(client, notes.dailyNote);
    notes.lastSaveToken = `${SAVE_MARKER_PREFIX}${crypto.randomBytes(8).toString("hex")}`;
  }
}

async function resetBetweenSamples(client, operation, notes) {
  let current = await editorState(client);
  if (current.path !== notes.dailyNote) await openNote(client, notes.dailyNote);
  current = await editorState(client);
  if (operation === "close_task") {
    if (!closeTargetIsOpen(current.text)) {
      await evaluate(client, closeTargetRewriteExpression(" "));
      const deadline = stepDeadline();
      await chord(client, "s", "KeyS", { ctrl: true }, remainingMs(deadline));
      await waitFor(client, closeTargetPersistedOpenExpression(notes.dailyNote), "task-reset-persisted", remainingMs(deadline));
    }
  }
  if (operation === "dependency_edit") {
    await resetDependencyProbe(client, notes);
  }
  current = await editorState(client);
  const toRemove = operation === "save" ? notes.lastSaveToken : (operation === "type" ? FIXED_SENTENCE : null);
  if (toRemove && current.text.includes(toRemove)) {
    await evaluate(client, `(() => { const e=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor; if(!e||!e.getValue||!e.setValue) return false; const text=e.getValue(); const next=text.replace(${JSON.stringify(toRemove)},""); if(next===text) return false; e.setValue(next); return true; })()`);
    const deadline = stepDeadline();
    await chord(client, "s", "KeyS", { ctrl: true }, remainingMs(deadline));
    await waitFor(client, `(() => ${adapterContainsExpression(notes.dailyNote, toRemove)}.then((value)=>Boolean(value&&value.readable&&!value.contains)))()`, "scratch-text-reset-persisted", remainingMs(deadline));
  }
  if (operation === "save") notes.lastSaveToken = null;
  await openNote(client, notes.otherNote);
}

async function resetDependencyProbe(client, notes) {
  await evaluate(client, `window.__bobPerfDependencyKeys&&window.__bobPerfDependencyKeys(), true`).catch(() => null);
  await openNote(client, notes.dailyNote);
  const reset = await evaluate(client, `(() => {
    const editor=window.app&&window.app.workspace&&window.app.workspace.activeEditor&&window.app.workspace.activeEditor.editor;
    if(!editor||typeof editor.getValue!=="function"||typeof editor.setValue!=="function") return false;
    const rows=String(editor.getValue()||"").split(/\\r?\\n/);
    const source=${JSON.stringify(support.dependencySourceLine())};
    const marker=${JSON.stringify(notes.dependencySourceMarker)};
    const index=rows.findIndex((row)=>row.includes(marker));
    if(index<0) return false;
    rows[index]=source;
    while(index+1<rows.length && /^\\s+- ⛓️ \\*\\*DEPENDS ON:\\*\\*/u.test(rows[index+1])) rows.splice(index+1,1);
    editor.setValue(rows.join("\\n"));
    if(typeof editor.focus==="function") editor.focus();
    return true;
  })()`);
  if (!reset) throw new Error("dependency fixture could not be reset in the scratch editor");
  const deadline = stepDeadline();
  await chord(client, "s", "KeyS", { ctrl: true }, remainingMs(deadline));
  await waitFor(client, `(() => {
    const adapter=window.app&&window.app.vault&&window.app.vault.adapter;
    if(!adapter||typeof adapter.read!=="function") return Promise.resolve(false);
    return adapter.read(${JSON.stringify(notes.dailyNote)}).then((text)=>{
      const body=String(text||"");
      return body.includes(${JSON.stringify(support.dependencySourceLine())}) && !body.includes(${JSON.stringify(`__${notes.dependencyTargetBlock}`)}) && !body.includes(${JSON.stringify(`[[profiler-other#^${notes.dependencyTargetBlock}]]`)});
    }).catch(()=>false);
  })()`, "dependency-fixture-reset-persisted", remainingMs(deadline));
  // The gesture also writes a cross-note BLOCKS mirror under the target. Restore
  // the target row through the vault so every sample starts from the same bytes.
  const targetReset = await evaluate(client, `(async () => {
    const vault=window.app&&window.app.vault;
    const file=vault&&vault.getAbstractFileByPath&&vault.getAbstractFileByPath(${JSON.stringify(notes.otherNote)});
    if(!file||typeof vault.process!=="function") return false;
    const mirror=new RegExp(${JSON.stringify(BLOCKS_MIRROR_PATTERN)},"u");
    let found=false;
    await vault.process(file,(text)=>{
      const rows=String(text||"").split("\\n");
      const index=rows.findIndex((row)=>row.includes(${JSON.stringify(notes.dependencyTargetMarker)}));
      if(index<0) return text;
      found=true;
      rows[index]=${JSON.stringify(support.dependencyTargetLine())};
      while(index+1<rows.length && mirror.test(rows[index+1])) rows.splice(index+1,1);
      return rows.join("\\n");
    });
    return found;
  })()`);
  if (!targetReset) throw new Error("dependency target fixture could not be reset in the scratch vault");
  await waitFor(client, dependencyTargetPersistedExpression(notes, false), "dependency-target-reset-persisted", remainingMs(deadline));
}

const BLOCKS_MIRROR_PATTERN = "^\\s+- 🧱 \\*\\*BLOCKS:\\*\\*";

// Persisted target-note bytes. After the gesture the target row carries its
// identity projection with the managed BLOCKS mirror naming the source directly
// below; after a reset it is the canonical row with no mirror.
function dependencyTargetPersistedExpression(notes, projected) {
  return `(() => {
    const adapter=window.app&&window.app.vault&&window.app.vault.adapter;
    if(!adapter||typeof adapter.read!=="function") return Promise.resolve(false);
    const blocks=new RegExp(${JSON.stringify(BLOCKS_MIRROR_PATTERN)},"u");
    return adapter.read(${JSON.stringify(notes.otherNote)}).then((text)=>{
      const rows=String(text||"").split(/\\r?\\n/);
      const index=rows.findIndex((row)=>row.includes(${JSON.stringify(notes.dependencyTargetMarker)}));
      if(index<0) return false;
      const row=rows[index];
      const next=String(rows[index+1]||"");
      if(${projected ? "false" : "true"}) return row===${JSON.stringify(support.dependencyTargetLine())} && !blocks.test(next);
      return row.includes("[id:: ") && row.includes(${JSON.stringify(`__${notes.dependencyTargetBlock}]`)}) && blocks.test(next) && next.includes(${JSON.stringify(`#^${notes.dependencySourceBlock}]]`)});
    }).catch(()=>false);
  })()`;
}

// Untimed setup: the Depends-on pool reads the Tasks cache when it is Warm, so
// the reset target row must be re-indexed there before the picker opens. With
// no Tasks API, or a cache that is not Warm, the picker scans the vault itself.
function dependencyTargetCachedExpression(notes) {
  return `(() => {
    const plugin=window.app&&window.app.plugins&&window.app.plugins.plugins&&window.app.plugins.plugins["obsidian-tasks-plugin"];
    const api=[plugin&&plugin.apiV1,plugin&&plugin.api,plugin].find((candidate)=>candidate&&typeof candidate.getTasks==="function");
    if(!api) return true;
    if(typeof api.getState==="function"&&api.getState()!=="Warm") return true;
    const tasks=api.getTasks();
    if(!Array.isArray(tasks)) return true;
    const target=${JSON.stringify(support.dependencyTargetLine())};
    const pathOf=(task)=>String(task&&(task.path||(task.taskLocation&&task.taskLocation.path)||(task.file&&task.file.path))||"");
    return tasks.some((task)=>pathOf(task)===${JSON.stringify(notes.otherNote)}&&String(task&&task.originalMarkdown||"").trim()===target);
  })()`;
}

const DEPENDENCY_COMMAND_ID = "bob-navigation-hotkeys:edit-task-dependencies";
// Fixed plugin notices the picker can raise before opening; anything else is "other".
const DEPENDENCY_KNOWN_NOTICES = [
  "Bullet property config",
  "Bullet property entry",
  "No active markdown editor",
  "Selection spans several tasks",
  "Several links here",
];

// Sanitized failure diagnostics: booleans, counts, key names, and command ids only.
function dependencyPickerDiagnosticsExpression(notes) {
  return `(() => {
    const app=window.app;
    const commandId=${JSON.stringify(DEPENDENCY_COMMAND_ID)};
    const active=document.activeElement;
    const editor=app&&app.workspace&&app.workspace.activeEditor&&app.workspace.activeEditor.editor;
    let commandRegistered=null; let bindings=null; let sameChord=null; let cursorOnSource=null;
    try { commandRegistered=Boolean(app.commands.findCommand(commandId)); } catch {}
    const isChord=(item)=>String(item&&item.key||"").toLowerCase()==="d"&&Array.isArray(item.modifiers)&&item.modifiers.includes("Shift")&&(item.modifiers.includes("Ctrl")||item.modifiers.includes("Mod"));
    try { bindings=(app.hotkeyManager.getHotkeys(commandId)||[]).slice(0,4).map((item)=>({key:String(item.key||"").slice(0,12),modifiers:(item.modifiers||[]).slice(0,4)})); } catch {}
    try {
      const ids=new Set([...Object.keys(app.hotkeyManager.customKeys||{}),...Object.keys(app.hotkeyManager.defaultKeys||{})]);
      sameChord=[...ids].filter((id)=>(app.hotkeyManager.getHotkeys(id)||app.hotkeyManager.getDefaultHotkeys(id)||[]).some(isChord)).slice(0,6);
    } catch {}
    try { const cursor=editor.getCursor(); cursorOnSource=String(editor.getLine(cursor.line)||"").includes(${JSON.stringify(notes.dependencySourceMarker)}); } catch {}
    return {
      commandRegistered,bindings,sameChord,cursorOnSource,
      activeFileIsSource:Boolean(app&&app.workspace&&app.workspace.getActiveFile&&app.workspace.getActiveFile()&&app.workspace.getActiveFile().path===${JSON.stringify(notes.dailyNote)}),
      modalCount:document.querySelectorAll(".modal-container").length,
      noticeCount:document.querySelectorAll(".notice").length,
      activeTag:active&&active.tagName||null,
      editorFocused:Boolean(document.querySelector(".cm-editor.cm-focused")||(active&&active.closest&&active.closest(".cm-editor"))),
      vim:Boolean(document.querySelector(".cm-editor.cm-vimMode")),
      keys:window.__bobPerfDependencyKeys?window.__bobPerfDependencyKeys():null
    };
  })()`;
}

async function dependencyPickerFailure(client, notes, error) {
  const diagnostics = await evaluate(client, dependencyPickerDiagnosticsExpression(notes), 3000).catch(() => null);
  let viaCommand = null;
  try {
    const invoked = await evaluate(client, `(() => {
      try {
        const app=window.app; const command=app.commands.findCommand(${JSON.stringify(DEPENDENCY_COMMAND_ID)});
        const view=app.workspace.activeEditor; const editor=view&&view.editor;
        if(!command||typeof command.editorCallback!=="function") return {callback:false};
        const result=command.editorCallback(editor,view);
        return {callback:true,result:result===true||result===false?result:typeof result};
      } catch (error) { return {callback:true,error:String(error&&error.name||"Error")+": "+String(error&&error.message||"").slice(0,160)}; }
    })()`, 3000);
    await sleep(1500);
    const after = await evaluate(client, `(() => ({
      input:Boolean(document.querySelector(".bob-cnp-input")),
      modalCount:document.querySelectorAll(".modal-container").length,
      modalClasses:[...document.querySelectorAll(".modal-container .modal")].slice(0,3).map((el)=>String(el.className||"").slice(0,80)),
      noticeCount:document.querySelectorAll(".notice").length,
      noticeKnown:[...document.querySelectorAll(".notice")].slice(-1).map((el)=>{
        const text=String(el.textContent||"");
        return ${JSON.stringify(DEPENDENCY_KNOWN_NOTICES)}.find((known)=>text.startsWith(known))||(text?"other":null);
      })[0]||null,
      activePicker:Boolean(window.app.plugins.plugins["bob-navigation-hotkeys"]&&window.app.plugins.plugins["bob-navigation-hotkeys"].activeBulletPropertyPicker)
    }))()`, 3000);
    viaCommand = { ...invoked, ...after };
  } catch (commandError) { viaCommand = { failed: String(commandError && commandError.message || "").slice(0, 160) }; }
  return new Error(`${error.message}; dependency picker diagnostics ${JSON.stringify({ ...diagnostics, opensViaCommand: viaCommand })}`);
}

// Installed during untimed setup and removed by the next reset, so a successful
// gesture pays for no extra renderer round trip inside the timed window.
async function installDependencyKeyDiagnostic(client) {
  await evaluate(client, `(() => {
    if(window.__bobPerfDependencyKeys) window.__bobPerfDependencyKeys();
    const events=[];
    const capture=(event)=>{ if(events.length<8) events.push({type:event.type,key:String(event.key||"").slice(0,12),code:String(event.code||"").slice(0,12),ctrl:Boolean(event.ctrlKey),shift:Boolean(event.shiftKey)}); };
    document.addEventListener("keydown",capture,true);
    window.__bobPerfDependencyKeys=()=>{ document.removeEventListener("keydown",capture,true); window.__bobPerfDependencyKeys=null; return events; };
    return true;
  })()`).catch(() => false);
}

// Sanitized stage diagnostics: counts, booleans, row kinds, and bob-cnp class
// names only. Vault row text never leaves the renderer; the synthetic target
// marker is the only string compared.
function dependencyStageDiagnosticsExpression(notes) {
  return `(() => {
    const marker=${JSON.stringify(notes.dependencyTargetMarker)};
    const rows=[...document.querySelectorAll(".bob-cnp-dep-row")];
    const input=document.querySelector(".bob-cnp-input");
    const query=input?String(input.value||""):null;
    let picker=null;
    try { picker=window.app.plugins.plugins["bob-navigation-hotkeys"].activeBulletPropertyPicker||null; } catch {}
    const stage=picker&&picker.vaultStage||null;
    const items=picker&&Array.isArray(picker.visibleItems)?picker.visibleItems:[];
    const candidates=stage&&Array.isArray(stage.candidates)?stage.candidates:null;
    const isTarget=(item)=>String(item&&item.displayText||"").includes(marker);
    const target=candidates?candidates.find(isTarget)||null:null;
    const otherPath=${JSON.stringify(notes.otherNote)};
    let otherNoteInVault=null; let otherListItems=null; let otherOpenInLeaf=null; let otherCache=null;
    try {
      const file=window.app.vault.getAbstractFileByPath(otherPath);
      otherNoteInVault=Boolean(file);
      const cache=file&&window.app.metadataCache.getFileCache(file);
      otherListItems=cache&&Array.isArray(cache.listItems)?cache.listItems.length:null;
      const entry=window.app.metadataCache.fileCache&&window.app.metadataCache.fileCache[otherPath];
      otherCache={
        fileCacheNull:cache==null,
        keys:cache?Object.keys(cache).slice(0,10):null,
        sections:cache&&Array.isArray(cache.sections)?cache.sections.length:null,
        blocks:cache&&cache.blocks?Object.keys(cache.blocks).length:null,
        size:file&&file.stat?file.stat.size:null,
        entryPresent:Boolean(entry),
        entryHashed:Boolean(entry&&entry.hash),
        entryMtimeMatches:Boolean(entry&&file&&file.stat&&entry.mtime===file.stat.mtime),
        hashCached:Boolean(entry&&entry.hash&&window.app.metadataCache.metadataCache&&window.app.metadataCache.metadataCache[entry.hash]),
        inProgress:typeof window.app.metadataCache.inProgressTaskCount==="number"?window.app.metadataCache.inProgressTaskCount:null,
        resolvedFlag:typeof window.app.metadataCache.resolved==="boolean"?window.app.metadataCache.resolved:null
      };
      otherOpenInLeaf=window.app.workspace.getLeavesOfType("markdown").some((leaf)=>leaf&&leaf.view&&leaf.view.file&&leaf.view.file.path===otherPath);
    } catch {}
    let tasksState=null; let tasksTotal=null; let tasksFromOther=null; let tasksTargetInCache=null;
    try {
      const plugin=window.app.plugins.plugins["obsidian-tasks-plugin"];
      const api=[plugin&&plugin.apiV1,plugin&&plugin.api,plugin].find((candidate)=>candidate&&typeof candidate.getTasks==="function");
      if(api){
        tasksState=typeof api.getState==="function"?String(api.getState()).slice(0,16):"no-state";
        const all=api.getTasks()||[];
        tasksTotal=all.length;
        const pathOf=(task)=>String(task&&(task.path||(task.taskLocation&&task.taskLocation.path)||(task.file&&task.file.path))||"");
        const fromOther=all.filter((task)=>pathOf(task)===otherPath);
        tasksFromOther=fromOther.length;
        tasksTargetInCache=fromOther.some((task)=>String(task&&(task.description||task.originalMarkdown)||"").includes(marker));
      } else tasksState=plugin?"no-api":"no-plugin";
    } catch { tasksState=tasksState||"error"; }
    const first=items[0]||null;
    return {
      tasksState,tasksTotal,tasksFromOther,tasksTargetInCache,otherListItems,otherOpenInLeaf,otherCache,
      firstVisibleFromOther:first?String(first.path||"")===otherPath:null,
      firstVisibleFromDaily:first?String(first.path||"")===${JSON.stringify(notes.dailyNote)}:null,
      firstVisibleIsTargetBlock:first?String(first.blockId||"")===${JSON.stringify(notes.dependencyTargetBlock)}:null,
      rowCount:rows.length,
      selectedIndex:rows.findIndex((row)=>row.classList.contains("is-selected")),
      targetIndex:rows.findIndex((row)=>row.textContent.includes(marker)),
      pickerOpen:Boolean(input),
      queryLength:query===null?null:query.length,
      queryIsMarker:query===marker,
      pickerStage:picker?String(picker.stage||"").slice(0,24):null,
      vaultStage:Boolean(stage),
      cacheReady:stage?Boolean(stage.cacheReady):null,
      refreshed:stage?Boolean(stage.refreshOf):null,
      poolSize:stage&&Number.isFinite(stage.poolSize)?stage.poolSize:null,
      candidateCount:candidates?candidates.length:null,
      candidateHasTarget:candidates?Boolean(target):null,
      targetFromOtherNote:target?String(target.path||"")===${JSON.stringify(notes.otherNote)}:null,
      targetStatus:target?String(target.status||"").slice(0,12):null,
      targetHidden:target?Boolean(target.hidden):null,
      visibleItemCount:items.length,
      visibleHasTarget:items.some(isTarget),
      visibleKinds:items.slice(0,3).map((item)=>item&&item.kind?String(item.kind).slice(0,16):"row"),
      visibleDisabled:items.slice(0,3).map((item)=>Boolean(item&&item.disabled)),
      rowClasses:rows.slice(0,3).map((row)=>String(row.className||"").split(/\\s+/).filter((name)=>/^(bob-cnp-|is-)/u.test(name)).slice(0,10).join(" ")),
      otherNoteInVault
    };
  })()`;
}

async function dependencyEditGesture(client, notes) {
  const deadline = stepDeadline();
  await chord(client, "D", "KeyD", { ctrl: true, shift: true }, remainingMs(deadline));
  try {
    await waitFor(client, `Boolean(document.querySelector(".bob-cnp-input"))`, "dependency-picker-open", remainingMs(deadline));
  } catch (error) {
    throw await dependencyPickerFailure(client, notes, error);
  }
  await typeText(client, notes.dependencyTargetMarker, remainingMs(deadline));
  // A Depends-on row commits on one Return; the selected row must be the target.
  try {
    await waitFor(client, `(() => { const row=document.querySelector(".bob-cnp-dep-row.is-selected"); return Boolean(row&&row.textContent.includes(${JSON.stringify(notes.dependencyTargetMarker)})); })()`, "dependency-target-selected", remainingMs(deadline));
  } catch (error) {
    const rows = await evaluate(client, dependencyStageDiagnosticsExpression(notes), 3000).catch(() => null);
    throw new Error(`${error.message}; dependency stage diagnostics ${JSON.stringify(rows)}`);
  }
  await sendKey(client, "Enter", "Enter", 0, undefined, remainingMs(deadline));
  await waitFor(client, `(() => {
    const adapter=window.app&&window.app.vault&&window.app.vault.adapter;
    if(!adapter||typeof adapter.read!=="function") return Promise.resolve(false);
    return adapter.read(${JSON.stringify(notes.dailyNote)}).then((text)=>{
      const body=String(text||"");
      return /\\[dependsOn:: [^\\]]*__${notes.dependencyTargetBlock}\\]/u.test(body) && body.includes(${JSON.stringify(`[[profiler-other#^${notes.dependencyTargetBlock}]]`)});
    }).catch(()=>false);
  })()`, "dependency-edit-projection-persisted", remainingMs(deadline));
  await waitFor(client, dependencyTargetPersistedExpression(notes, true), "dependency-edit-target-projection-persisted", remainingMs(deadline));
}

function supportedOperationIds(scenario) { return scenario.supportedOperations.slice(); }

async function runMeasuredOperations(client, scenario, notes, warmups, runs, profiles) {
  const operations = supportedOperationIds(scenario);
  const firstUse = {};
  const samples = Object.fromEntries(operations.map((operation) => [operation, []]));
  for (const operation of operations) {
    const reset = (phase, index) => inStep(`${scenario.id}:${operation}:${phase}:${index} reset`, () => resetBetweenSamples(client, operation, notes));
    firstUse[operation] = await runOperationSample(client, scenario.id, operation, notes, profiles, "first-use", 0);
    await reset("first-use", 0);
    for (let index = 0; index < warmups; index += 1) {
      await runOperationSample(client, scenario.id, operation, notes, profiles, "warmup", index + 1);
      await reset("warmup", index + 1);
    }
    for (let index = 0; index < runs; index += 1) {
      samples[operation].push(await runOperationSample(client, scenario.id, operation, notes, profiles, "steady-state", index + 1));
      await reset("steady-state", index + 1);
    }
  }
  return { firstUsePhase: "first-use", firstUseMs: firstUse, steadyState: Object.fromEntries(Object.entries(samples).map(([id, values]) => [id, { phase: "steady-state", samplesMs: values, summary: support.percentileSummary(values) }])) };
}

async function runGesturePhase(backgroundOnly, runGestures) {
  if (backgroundOnly) return { requested: false, status: "not-requested", measurements: { status: "not-requested", steadyState: {} } };
  return { requested: true, status: "completed", measurements: await runGestures() };
}

function makeMarkdown(report) {
  const lines = [
    report.profileMode === "background-only" ? "# Real Obsidian background profile" : "# Real Obsidian gesture profile",
    "",
    `Schema: v${report.schemaVersion}; host: ${report.provenance.host}; source SHA: ${report.provenance.pluginSourceSha}.`,
    "",
    "Measurements use the instrumented renderer and include CDP input and profiler overhead. CPU samples are leaf-frame self time; Long Tasks are separate, strictly over 50 ms. No raw profiles or private note content are included.",
    "",
  ];
  if (report.profileMode === "background-only") lines.push("Gesture coverage: not requested; this report contains one all-enabled background sample, not a gesture matrix.", "");
  for (const scenario of report.scenarios) {
    const enabledCount = Number.isInteger(scenario.enablement.enabledPluginCount) ? scenario.enablement.enabledPluginCount : scenario.enablement.enabledPluginIds.length;
    const expectedCount = Number.isInteger(scenario.enablement.expectedPluginCount) ? scenario.enablement.expectedPluginCount : scenario.enablement.enabledPluginIds.length;
    const loadedCount = Number.isInteger(scenario.enablement.loadedPluginCount) ? scenario.enablement.loadedPluginCount : scenario.enablement.loadedPluginIds.length;
    lines.push(`## ${scenario.id}`, "", `Enabled plugins: ${enabledCount}; expected: ${expectedCount}; loaded versions verified: ${loadedCount}.`);
    if (scenario.operations.unsupported.length) lines.push(`Unsupported: ${scenario.operations.unsupported.map((item) => `${item.id} (${item.reason})`).join(", ")}.`);
    if (scenario.operations.status === "not-requested") {
      lines.push("", "Gesture measurements were not requested.");
    } else {
      lines.push("", "| Operation | Samples | Min ms | Median ms | p95 ms |", "| --- | ---: | ---: | ---: | ---: |");
      for (const [id, row] of Object.entries(scenario.measurements.steadyState)) {
        const value = row.summary;
        lines.push(`| ${id} | ${value.count} | ${fmt(value.minMs)} | ${fmt(value.medianMs)} | ${fmt(value.p95Ms)} |`);
      }
    }
    const indexWait = Number.isFinite(scenario.startup.metadataIndexWaitMs) ? ` Untimed metadata-index wait before the first gesture: ${fmt(scenario.startup.metadataIndexWaitMs)} ms.` : "";
    lines.push("", `Startup: ${fmt(scenario.startup.coldProcessLaunchMs)} ms cold process; ${fmt(scenario.startup.rendererReloadToPluginsReadyMs)} ms census reload. Idle window: ${fmt(scenario.startup.idleWindowRequestedMs)} ms requested, ${fmt(scenario.startup.idleWindowActualMs)} ms actual.${indexWait}`, "", `Instrumentation incomplete: ${scenario.instrumentation.incomplete.join(", ") || "none"}.`, "");
    if (scenario.startup.indexMilestones) {
      const milestone = scenario.startup.indexMilestones;
      lines.push("Index milestones relative to idle-window start (ms):", `- Metadata cache clean: ${fmt(milestone.metadataCacheCleanMs)}.`, `- Dataview index ready: ${fmt(milestone.dataviewIndexReadyMs)}.`, `- Tasks Warm: ${fmt(milestone.tasksWarmMs)}.`, "");
    }
    if (scenario.startup.indexReadiness) {
      const evidence = scenario.startup.indexReadiness;
      const signalText = Object.entries(evidence.signals || {}).map(([name, signal]) => `${name}: ${signal.status}`).join("; ");
      lines.push(`Complete-index eligibility: ${evidence.completeIndexEligible ? "eligible" : "ineligible"}; settling interval: ${fmt(evidence.settleMs)} ms (requires ${fmt(evidence.settleRequirementMs)} ms).`, `Readiness evidence: ${signalText || "unavailable"}.`, `Eligibility reasons: ${(evidence.reasons || []).join(", ") || "none"}.`, "");
    }
    if (scenario.laneTrace) lines.push(...laneTraceMarkdown(scenario.laneTrace));
  }
  return `${lines.join("\n")}\n`;
}

function laneTraceMarkdown(trace) {
  const idle = trace.idle || {};
  const longTasks = idle.longTasks || { count: 0, totalMs: 0, maxMs: 0 };
  const lines = ["### Lane trace (idle window)", ""];
  const phases = idle.indexPhases || {};
  const phaseNames = ["pre-index", "post-index", "unknown"];
  if (phaseNames.some((phase) => phases[phase])) {
    lines.push("Long Tasks are classified by start time against the metadata-clean milestone; a task starting exactly at the milestone is post-index.", "", "| Index phase | Long Tasks |", "| --- | ---: |");
    for (const phase of phaseNames) lines.push(`| ${phase} | ${(phases[phase] && phases[phase].longTaskCount) || 0} |`);
    lines.push("", "| Index phase | Subsystem bucket | Long Tasks |", "| --- | --- | ---: |");
    for (const phase of phaseNames) {
      const buckets = Object.entries((phases[phase] && phases[phase].byBucket) || {});
      if (buckets.length) for (const [bucket, count] of buckets) lines.push(`| ${phase} | ${bucket} | ${count} |`);
      else lines.push(`| ${phase} | — | 0 |`);
    }
    lines.push("");
  }
  if (trace.status !== "active") {
    lines.push(`Lane trace unavailable (${trace.reason || "unknown"}). Idle Long Tasks: ${longTasks.count} (${fmt(longTasks.totalMs)} ms total, ${fmt(longTasks.maxMs)} ms max); none can be attributed to lanes.`, "");
    if (trace.profileClock) {
      lines.push(`Profile clock: start ${fmt(trace.profileClock.profileStartPerfMs)} ms, window ${fmt(trace.profileClock.windowStartPerfMs || trace.profileClock.windowStartMs)} ms, delta ${fmt(trace.profileClock.deltaMs)} ms, aligned: ${trace.profileClock.aligned ? "yes" : "no"}.`, "");
    }
    const unavailableBuckets = Object.entries(idle.buckets || {});
    if (unavailableBuckets.length) {
      lines.push("| Subsystem bucket | Long Tasks | Total ms | Max ms | Sampled ms |", "| --- | ---: | ---: | ---: | ---: |");
      for (const [bucket, row] of unavailableBuckets) lines.push(`| ${bucket} | ${row.longTasks} | ${fmt(row.totalMs)} | ${fmt(row.maxMs)} | ${fmt(row.sampledMs)} |`);
      lines.push("");
    }
    return lines;
  }
  const attributed = idle.laneAttributed;
  const other = idle.unattributed;
  const byLane = Object.entries(attributed.byLane || {}).map(([lane, count]) => `${lane} ${count}`).join(", ");
  lines.push(
    `A Long Task is lane-attributed when a traced lane run of at least ${trace.minimumRunMs} ms overlaps it.`,
    `Each idle Long Task is also bucketed to the top subsystem sampled inside its interval. Buckets are sanitized owner/function identifiers; freshness memo work lands in bob-ledger-tools buckets.`,
    `Idle Long Tasks: ${longTasks.count} (${fmt(longTasks.totalMs)} ms total, ${fmt(longTasks.maxMs)} ms max). Lane-attributed: ${attributed.count}${byLane ? ` (${byLane})` : ""}. Not attributed: ${other.count}, of which ${other.shortLaneOverlapCount} overlap only lane runs under ${trace.minimumRunMs} ms.`,
    `Traced lane runs: ${trace.tracedRuns} overall, ${idle.laneRunCount} in the idle window; dropped runs: ${trace.droppedRuns}; coordinator replaced: ${trace.coordinatorReplaced ? "yes" : "no"}.`,
  );
  if (trace.profileClock) {
    lines.push(`Profile clock: start ${fmt(trace.profileClock.profileStartPerfMs)} ms, window ${fmt(trace.profileClock.windowStartMs)} ms, delta ${fmt(trace.profileClock.deltaMs)} ms, aligned: ${trace.profileClock.aligned ? "yes" : "no"}.`);
  }
  const lanes = Object.entries(idle.lanes || {});
  if (lanes.length) {
    lines.push("", "| Lane | Runs | Total ms | Max ms | Runs over 50 ms | Long Tasks |", "| --- | ---: | ---: | ---: | ---: | ---: |");
    for (const [lane, row] of lanes) lines.push(`| ${lane} | ${row.runs} | ${fmt(row.totalMs)} | ${fmt(row.maxMs)} | ${row.over50Ms} | ${(attributed.byLane || {})[lane] || 0} |`);
  }
  const buckets = Object.entries(idle.buckets || {});
  if (buckets.length) {
    lines.push("", "| Subsystem bucket | Long Tasks | Total ms | Max ms | Sampled ms |", "| --- | ---: | ---: | ---: | ---: |");
    for (const [bucket, row] of buckets) lines.push(`| ${bucket} | ${row.longTasks} | ${fmt(row.totalMs)} | ${fmt(row.maxMs)} | ${fmt(row.sampledMs)} |`);
  }
  lines.push("");
  return lines;
}

function fmt(value) { return Number.isFinite(value) ? value.toFixed(2) : "n/a"; }

async function startObsidian({ executable, vault, profile, env }) {
  const port = await freePort();
  const args = [
    "--no-sandbox",
    "--no-proxy-server",
    "--no-first-run",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-default-apps",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--remote-allow-origins=http://127.0.0.1/*",
    vault,
  ];
  const child = spawn(executable, args, { cwd: vault, env: spawnEnvironment(env), stdio: ["ignore", "ignore", "pipe"] });
  activeProcesses.add(child);
  let exitInfo = null;
  let spawnError = null;
  let stderrTail = "";
  if (child.stderr) {
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderrTail += chunk;
      if (stderrTail.length > 4000) stderrTail = stderrTail.slice(-4000);
    });
  }
  child.on("error", (error) => {
    spawnError = error;
    exitInfo = `spawn error=${error.code || "unknown"}`;
  });
  child.once("exit", (code, signal) => { exitInfo = `code=${code} signal=${signal || "none"}`; });
  const launchError = await new Promise((resolve) => {
    child.once("spawn", () => resolve(null));
    child.once("error", resolve);
  });
  if (launchError) {
    activeProcesses.delete(child);
    const error = new Error(`Obsidian process could not be launched (${launchError.code || "unknown"}).`);
    error.exitCode = 2;
    throw error;
  }
  const startedAt = Date.now();
  return {
    child,
    port,
    startedAt,
    get exitInfo() { return exitInfo; },
    get spawnError() { return spawnError; },
    get stderrTail() { return stderrTail; },
  };
}

function childPidsOf(pid) {
  try {
    const text = fs.readFileSync(path.join("/proc", String(pid), "task", String(pid), "children"), "utf8").trim();
    return text ? text.split(/\s+/u).map(Number).filter((value) => Number.isInteger(value) && value > 1) : [];
  } catch {
    return [];
  }
}

function descendantPids(pid) {
  const seen = new Set();
  const stack = [pid];
  while (stack.length) {
    const current = stack.pop();
    for (const child of childPidsOf(current)) {
      if (seen.has(child)) continue;
      seen.add(child);
      stack.push(child);
    }
  }
  return [...seen];
}

function signalProcess(pid, signal) {
  try { process.kill(pid, signal); } catch {}
}

function signalProcessTree(pid, signal) {
  if (!pid) return;
  for (const descendant of descendantPids(pid).reverse()) signalProcess(descendant, signal);
  signalProcess(pid, signal);
  try { process.kill(-pid, signal); } catch {}
}

function processTreeAlive(child) {
  if (!child || !child.pid) return false;
  if (child.exitCode == null && child.signalCode == null) return true;
  try { process.kill(child.pid, 0); return true; } catch (error) { return Boolean(error && error.code === "EPERM"); }
}

async function stopOwnedProcess(child) {
  if (!child) return null;
  activeProcesses.delete(child);
  const pid = child.pid;
  if (pid) signalProcessTree(pid, "SIGTERM");
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && (processTreeAlive(child) || descendantPids(pid).length)) await sleep(100);
  if (processTreeAlive(child) || descendantPids(pid).length) {
    if (pid) signalProcessTree(pid, "SIGKILL");
    const killDeadline = Date.now() + 3000;
    while (Date.now() < killDeadline && (processTreeAlive(child) || descendantPids(pid).length)) await sleep(100);
  }
  return processTreeAlive(child) || descendantPids(pid).length ? "owned Obsidian process tree did not exit" : null;
}

function requestStop(signal) {
  interrupted = signal || "SIGTERM";
  for (const child of activeProcesses) {
    try { process.kill(-child.pid, interrupted); } catch {}
  }
}

async function launchScenario(scenarioId, sourceVault, root, managedPlugins, notes, effectiveDay, explicitFixtureDate = false, backgroundOnly = false, idleMs = IDLE_WINDOW_MS, laneTrace = false, landings = 0, bigNote = null) {
  assertEffectiveDay(effectiveDay, explicitFixtureDate ? new Date(`${effectiveDay}T12:00:00`) : new Date());
  // Two characters, like the scenario names: Chrome's socket path has a length limit.
  const scenarioRoot = path.join(root, "scenarios", bigNote ? bigNote.variant.slice(0, 2) : scenarioDirName(scenarioId));
  const vault = path.join(scenarioRoot, "vault");
  const profile = path.join(scenarioRoot, "profile");
  fs.mkdirSync(scenarioRoot, { recursive: true, mode: 0o700 });
  fs.mkdirSync(vault, { recursive: true, mode: 0o700 });
  fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(vault, ".obsidian", "plugins"), { recursive: true, mode: 0o700 });
  const copiedNotes = support.copyMarkdownTree(sourceVault, vault);
  const bigNoteSize = bigNote ? bigNoteMode.prepareBigNote(vault, bigNote.note, bigNote.variant, bigNote.warmups + bigNote.runs) : null;
  const config = support.copyObsidianConfig(sourceVault, vault, { gestureFixtures: !backgroundOnly && !landings && !bigNote });
  const { scenario, managed, managedIds } = readPluginScenario(vault, config, scenarioId);
  const fixture = support.fixtureSummary(vault);
  const installed = scenario.installedPlugins;
  const missingFiles = scenario.expectedPluginIds.filter((id) => !installed.some((plugin) => plugin.id === id && plugin.version));
  if (missingFiles.length) throw new Error("one or more enabled community plugins are missing from the scratch copy");
  const configProbe = path.join(vault, ".obsidian", "app.json");
  const settings = (() => { try { return JSON.parse(fs.readFileSync(configProbe, "utf8")); } catch { return {}; } })();
  settings.livePreview = true;
  settings.vimMode = true;
  settings.prettyRenderInlineFieldsInLivePreview = true;
  fs.writeFileSync(configProbe, JSON.stringify(settings, null, 2), { mode: 0o600 });
  const profileVaultPath = fs.realpathSync(vault);
  seedProfileVault(profile, profileVaultPath);
  const env = safeChildEnvironment(scenarioRoot, vault, landings || bigNote ? landingMode.LANDING_BOB_CONFIG : backgroundOnly ? support.SCRATCH_BOB_CONFIG : support.SCRATCH_GESTURE_BOB_CONFIG);
  const app = await startObsidian({ executable: process.env.BOB_OBSIDIAN_PERF_EXECUTABLE, vault: profileVaultPath, profile, env });
  let client = null;
  const profiles = [];
  try {
    const target = await selectOwnedTarget(app.port, profileVaultPath, () => Boolean(app.exitInfo));
    client = await CdpClient.connect(target.webSocketDebuggerUrl, CDP_TIMEOUT_MS);
    const parsedScripts = new Map();
    client.onEvent = (method, params) => {
      if (method === "Debugger.scriptParsed" && params && params.scriptId != null) {
        parsedScripts.set(String(params.scriptId), { scriptId: String(params.scriptId), url: String(params.url || "") });
      }
    };
    await client.call("Page.enable", {}, CDP_TIMEOUT_MS);
    await client.call("Runtime.enable", {}, CDP_TIMEOUT_MS);
    await client.call("Profiler.enable", {}, CDP_TIMEOUT_MS);
    await client.call("Debugger.enable", {}, CDP_TIMEOUT_MS);
    try { await client.call("Page.bringToFront", {}, CDP_TIMEOUT_MS); } catch {}
    try { await client.call("Emulation.setFocusEmulationEnabled", { enabled: true }, CDP_TIMEOUT_MS); } catch {}
    try { await client.call("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }, CDP_TIMEOUT_MS); } catch {}
    await waitFor(client, `Boolean(window.app&&window.app.vault&&window.app.vault.adapter&&window.app.vault.adapter.basePath)`, "cold-vault-ready", STARTUP_TIMEOUT_MS);
    const beforePath = await evaluate(client, `(() => { const v=window.app&&window.app.vault; return v&&v.adapter&&v.adapter.basePath||null; })()`);
    if (!beforePath || path.resolve(beforePath) !== profileVaultPath) throw new Error("renderer vault identity check failed before instrumentation");
    await cpuProfileStart(client);
    await waitFor(client, `Boolean(window.app&&window.app.vault&&window.app.workspace&&window.app.workspace.layoutReady===true)`, "cold-workspace-ready", STARTUP_TIMEOUT_MS);
    const coldProcessMs = Date.now() - app.startedAt;
    await enableScratchCommunityPlugins(client);
    const initialPlugins = await waitForPlugins(client, scenario.expectedPluginIds);
    const loadedPluginIds = initialPlugins.filter((plugin) => plugin.loaded).map((plugin) => plugin.id).sort();
    const scriptOwners = support.scriptOwnersFromParsed([...parsedScripts.values()], loadedPluginIds);
    const startupProfile = await cpuProfileStop(client, scenarioId, "startup", {
      phase: "cold-process",
      sampleIndex: 0,
      knownPluginIds: loadedPluginIds,
      scriptOwners,
    });
    profiles.push(startupProfile);
    if (landings) return await launchLandings(client, { id: scenario.id, notes, landings, coldProcessMs, loadedPluginIds });
    if (bigNote) return await launchBigNote(client, { id: scenario.id, bigNote, size: bigNoteSize, coldProcessMs, loadedPluginIds });

    const injection = earlyInjectionScript([...new Set([...managedIds, ...scenario.expectedPluginIds])]);
    await client.call("Page.addScriptToEvaluateOnNewDocument", { source: injection }, CDP_TIMEOUT_MS);
    await cpuProfileStart(client);
    const reloadStarted = Date.now();
    const href = await evaluate(client, `String(location && location.href || "app://obsidian.md/index.html")`, CDP_TIMEOUT_MS);
    try { await client.call("Page.navigate", { url: href || "app://obsidian.md/index.html" }, CDP_TIMEOUT_MS); } catch {}
    await waitFor(client, `Boolean(window.__bobPerf && window.app && window.app.vault && window.app.workspace)`, "early-instrumentation", STARTUP_TIMEOUT_MS);
    const afterPath = await evaluate(client, `(() => { const v=window.app&&window.app.vault; return v&&v.adapter&&v.adapter.basePath||null; })()`);
    if (!afterPath || path.resolve(afterPath) !== profileVaultPath) throw new Error("renderer vault identity check failed after reload");
    await enableScratchCommunityPlugins(client);
    const plugins = await waitForPlugins(client, scenario.expectedPluginIds);
    const reloadedPluginIds = plugins.filter((plugin) => plugin.loaded).map((plugin) => plugin.id).sort();
    if (JSON.stringify(reloadedPluginIds) !== JSON.stringify(loadedPluginIds)) throw new Error("loaded plugin set changed between clean startup and instrumentation pass");
    await waitFor(client, `(() => { const plugin=window.app&&window.app.plugins&&window.app.plugins.plugins&&window.app.plugins.plugins["bob-ledger-tools"]; if(!plugin) return true; const api=typeof plugin.relationIndexApi==="function"?plugin.relationIndexApi():null; return Boolean(api&&api.ready&&api.ready()); })()`, "relation-index", PLUGIN_TIMEOUT_MS);
    if (!backgroundOnly && scenario.supportedOperations.includes("walk")) {
      const tasksInstalled = fs.existsSync(path.join(vault, ".obsidian", "plugins", support.TASKS_PLUGIN_ID, "main.js"));
      if (!tasksInstalled) throw new Error("obsidian-tasks-plugin is required for the review-walk fixture");
      await waitForReviewQueue(client);
    }
    await waitFor(client, `Boolean(window.app&&window.app.workspace&&window.app.workspace.layoutReady===true)`, "workspace-layout", STARTUP_TIMEOUT_MS);
    const reloadMs = Date.now() - reloadStarted;
    const census = await evaluate(client, `window.__bobPerfCensus ? window.__bobPerfCensus() : null`);
    if (!census) throw new Error("early instrumentation state is unavailable");
    const instrumentationScriptOwners = support.scriptOwnersFromParsed([...parsedScripts.values()], loadedPluginIds);
    client.bobPerfContext = { knownPluginIds: loadedPluginIds, scriptOwners: instrumentationScriptOwners };
    const reloadProfile = await cpuProfileStop(client, scenarioId, "instrumented-reload", {
      phase: "census-pass",
      sampleIndex: 0,
      knownPluginIds: loadedPluginIds,
      scriptOwners: instrumentationScriptOwners,
    });
    profiles.push(reloadProfile);
    await evaluate(client, `window.__bobPerfStopCensus && window.__bobPerfStopCensus()`);
    const runtimeAppVersion = await evaluate(client, `(() => { try { return window.app.getVersion ? window.app.getVersion() : window.app.version||null; } catch { return null; } })()`);
    const appVersion = runtimeAppVersion || readInstalledObsidianVersion(process.env.BOB_OBSIDIAN_PERF_EXECUTABLE);
    if (!appVersion) throw new Error("Obsidian version could not be read from the running application");
    await waitFor(client, `Boolean(window.app&&window.app.plugins&&window.app.plugins.plugins)`, "plugins-ready-after-census", PLUGIN_TIMEOUT_MS);
    if (!backgroundOnly && scenario.supportedOperations.includes("walk")) await waitForReviewQueue(client);
    census.incomplete = support.incompleteInstrumentation(census.hookCoverage);
    census.sourceCodeCounts = managedSourceCounts(managed);
    census.censusPass = {
      method: "instrumented renderer reload after clean cold startup",
      durationMs: reloadMs,
      scriptParsedCount: parsedScripts.size,
      pluginScriptCount: instrumentationScriptOwners.size,
      pluginScriptsById: [...instrumentationScriptOwners.values()].reduce((counts, id) => { counts[id] = (counts[id] || 0) + 1; return counts; }, {}),
      cpuAttribution: reloadProfile.attribution,
    };
    // Best-effort: a failed install leaves the renderer trace absent, and
    // collection then reports it unavailable instead of failing the profile.
    if (laneTrace) { try { await evaluate(client, laneTraceInstallScript()); } catch {} }
    const idleWindowId = `${scenarioId}:idle:idle:0`;
    if (backgroundOnly) await evaluate(client, indexMilestoneInstallScript(idleMs, idleWindowId, scenario.expectedPluginIds));
    const idleProfileStartPerfMs = await evaluate(client, "performance.now()");
    await cpuProfileStart(client);
    const idleWindowStartedAt = Date.now();
    await markWindow(client, idleWindowId);
    await sleep(idleMs);
    const idleWindowActualMs = Date.now() - idleWindowStartedAt;
    if (backgroundOnly) await markWindow(client, "after-idle");
    profiles.push(await cpuProfileStop(client, scenarioId, "idle", { phase: "idle", sampleIndex: 0, knownPluginIds: loadedPluginIds, scriptOwners: instrumentationScriptOwners, profileStartPerfMs: idleProfileStartPerfMs }));
    const indexEvidence = backgroundOnly ? await evaluate(client, indexMilestoneCollectScript()) : null;
    const indexMilestones = backgroundOnly ? (indexEvidence && indexEvidence.indexMilestones) || { metadataCacheCleanMs: null, dataviewIndexReadyMs: null, tasksWarmMs: null } : null;
    const indexReadiness = backgroundOnly ? {
      signals: indexEvidence && indexEvidence.indexSignals || {},
      ...support.assessCompleteIndexReadiness(indexEvidence && indexEvidence.indexSignals, idleWindowActualMs),
    } : null;
    let metadataIndexWaitMs = null;
    const gesturePhase = await runGesturePhase(backgroundOnly, async () => {
      metadataIndexWaitMs = await waitForMetadataIndex(client);
      await markWindow(client, "between-gestures");
      const measured = await runMeasuredOperations(client, scenario, notes, process.env.BOB_OBSIDIAN_PERF_WARMUPS, process.env.BOB_OBSIDIAN_PERF_RUNS, profiles);
      await markWindow(client, "finished");
      return measured;
    });
    const measurements = gesturePhase.measurements;
    const stateLongTasks = await evaluate(client, `window.__bobPerfLongTasks ? window.__bobPerfLongTasks() : []`);
    const laneTraceState = laneTrace ? await collectLaneTrace(client) : null;
    const profileByWindow = {};
    for (const profile of profiles) {
      profileByWindow[profile.window] = profileByWindow[profile.window] || [];
      profileByWindow[profile.window].push(profile);
    }
    const operationWindows = stateLongTasks.reduce((map, item) => {
      const key = String(item.window || "unknown");
      const bucket = map[key] || (map[key] = { count: 0, totalMs: 0, maxMs: 0 });
      bucket.count += 1;
      bucket.totalMs += item.durationMs;
      bucket.maxMs = Math.max(bucket.maxMs, item.durationMs);
      return map;
    }, {});
    return {
      id: scenario.id,
      enablement: {
        sourceEnabledPluginIds: config.sourceEnabled,
        enabledPluginIds: scenario.enabledPluginIds,
        enabledPluginCount: scenario.enabledPluginIds.length,
        expectedPluginCount: scenario.expectedPluginIds.length,
        loadedPluginCount: loadedPluginIds.length,
        installedPlugins: scenario.installedPlugins,
        loadedPluginIds,
        loadedVersions: plugins.filter((plugin) => plugin.loaded).map((plugin) => ({ id: plugin.id, version: plugin.version })).sort((a, b) => a.id.localeCompare(b.id)),
        managedPluginsInstalled: scenario.managedPluginsInstalled,
        excludedPluginIds: scenario.excludedPluginIds,
        absentByDesignIds: scenario.absentByDesignIds,
        retiredInstalledIds: scenario.retiredInstalledIds,
      },
      operations: {
        requested: gesturePhase.requested,
        status: gesturePhase.status,
        supported: gesturePhase.requested ? scenario.supportedOperations : [],
        unsupported: gesturePhase.requested ? scenario.unsupportedOperations : [],
        samplesPerOperation: gesturePhase.requested ? process.env.BOB_OBSIDIAN_PERF_RUNS : null,
        warmupsPerOperation: gesturePhase.requested ? process.env.BOB_OBSIDIAN_PERF_WARMUPS : null,
        percentileDefinition: gesturePhase.requested ? "nearest-rank: sorted[ceil(p*n)-1]" : null,
      },
      startup: {
        coldProcessLaunchMs: coldProcessMs,
        rendererReloadToPluginsReadyMs: reloadMs,
        coldReadinessMilestone: "workspace layout ready",
        gestureReadinessMilestone: gesturePhase.requested ? "metadata cache clean (untimed, before the first gesture)" : null,
        metadataIndexWaitMs,
        obsidianVersion: appVersion,
        idleWindowMs: idleMs,
        idleWindowRequestedMs: idleMs,
        idleWindowActualMs,
        ...(backgroundOnly ? { indexMilestones } : {}),
        ...(backgroundOnly ? { indexReadiness } : {}),
        startupCpuAttribution: startupProfile.attribution,
        censusReloadCpuAttribution: reloadProfile.attribution,
        idleCpuAttribution: profiles.find((profile) => profile.window === "idle")?.attribution || [],
      },
      measurements,
      cpuAttributionByWindow: profiles.filter((profile) => !["startup", "idle"].includes(profile.window)).map((profile) => ({ operation: profile.window, phase: profile.phase, sampleIndex: profile.sampleIndex, selfTime: profile.attribution, sampleCount: profile.sampleCount })),
      longTasks: {
        supported: census.longTasksSupported,
        thresholdMsExclusive: 50,
        overall: { count: stateLongTasks.length, totalMs: roundSum(stateLongTasks.map((task) => task.durationMs)), maxMs: stateLongTasks.length ? Math.max(...stateLongTasks.map((task) => task.durationMs)) : 0 },
        byWindow: operationWindows,
      },
      ...(laneTrace ? {
        laneTrace: (() => {
          const idleProfile = profiles.find((profile) => profile.window === "idle") || null;
          return support.laneTraceSummary(laneTraceState, stateLongTasks, idleWindowId, support.LANE_TRACE_MIN_RUN_MS, {
            profile: idleProfile ? idleProfile.rawProfile : null,
            profileStartPerfMs: idleProfile ? idleProfile.profileStartPerfMs : null,
            indexMetadataCleanMs: indexMilestones && indexMilestones.metadataCacheCleanMs,
            knownPluginIds: loadedPluginIds,
            scriptOwners: instrumentationScriptOwners,
            managedIds,
          });
        })(),
      } : {}),
      instrumentation: census,
      scratchFixture: { ...fixture, copiedMarkdownFiles: copiedNotes.length, probeRowsAdded: notes.rowsAdded, sourceDailyNoteFound: notes.sourceDailyNoteFound },
      integrationSuppressions: config.suppressions,
      fixtureOverrides: config.fixtureOverrides,
    };
  } catch (error) {
    const extras = [app && app.exitInfo, app && app.stderrTail && app.stderrTail.trim()].filter(Boolean);
    if (extras.length && error && error.message && !extras.some((extra) => error.message.includes(extra.slice(0, 80)))) {
      error.message = `${error.message} (${extras.map((extra) => extra.replace(/\s+/gu, " ").slice(0, 500)).join("; ")})`;
    }
    throw error;
  } finally {
    if (client) client.close();
    const stopError = await stopOwnedProcess(app.child);
    if (stopError) throw new Error(stopError);
  }
}

// The landing and big-note runs need no census, so they skip the instrumented
// reload and measure the first renderer once the vault is indexed.
async function waitForIndexedStart(client, coldProcessMs) {
  const obsidianVersion = await evaluate(client, `(() => { try { return window.app.getVersion ? window.app.getVersion() : window.app.version||null; } catch { return null; } })()`)
    || readInstalledObsidianVersion(process.env.BOB_OBSIDIAN_PERF_EXECUTABLE);
  const metadataIndexWaitMs = await waitForMetadataIndex(client);
  await waitForReviewQueue(client);
  return { coldProcessLaunchMs: coldProcessMs, metadataIndexWaitMs, obsidianVersion };
}

async function launchLandings(client, { id, notes, landings, coldProcessMs, loadedPluginIds }) {
  const startup = await waitForIndexedStart(client, coldProcessMs);
  const measured = await landingMode.measureLandings(client, {
    notes, landings, evaluate, waitFor, sendKey, modifiers,
    prepare: dismissOverlays,
  });
  return { id, enablement: { loadedPluginIds }, startup, landings: measured };
}

async function launchBigNote(client, { id, bigNote, size, coldProcessMs, loadedPluginIds }) {
  const startup = await waitForIndexedStart(client, coldProcessMs);
  const measured = await bigNoteMode.measureBigNote(client, { ...bigNote, evaluate, waitFor, sendKey, modifiers, openNote, inStep });
  return { id, enablement: { loadedPluginIds }, startup, bigNote: { size, ...measured } };
}

function roundSum(values) { return Number((values || []).reduce((sum, value) => sum + value, 0).toFixed(3)); }

async function collectLaneTrace(client) {
  try {
    return await evaluate(client, laneTraceCollectScript(), LANE_TRACE_COLLECT_TIMEOUT_MS);
  } catch {
    return { status: "unavailable", reason: "collect-failed" };
  }
}

async function waitForPlugins(client, expectedIds) {
  const deadline = Date.now() + PLUGIN_TIMEOUT_MS;
  let live = [];
  while (Date.now() < deadline) {
    live = await evaluate(client, `(() => { const installed=(window.app&&window.app.plugins&&window.app.plugins.plugins)||{}; return ${JSON.stringify(expectedIds)}.map((id)=>({id,loaded:Boolean(installed[id]),version:installed[id]&&installed[id].manifest&&installed[id].manifest.version||null})); })()`);
    const missing = support.missingExpectedPlugins(expectedIds, live);
    if (!missing.length) return live;
    await sleep(250);
  }
  throw new Error("one or more expected plugins did not load in the isolated scenario");
}

async function enableScratchCommunityPlugins(client) {
  const result = await evaluate(client, `(() => (async () => {
    try {
      const plugins=window.app&&window.app.plugins;
      if(!plugins||typeof plugins.isEnabled!=="function"||typeof plugins.setEnable!=="function") return {ok:false};
      const wasEnabled=Boolean(plugins.isEnabled());
      if(!wasEnabled) await plugins.setEnable(true);
      return {ok:Boolean(plugins.isEnabled()), changed:!wasEnabled};
    } catch { return {ok:false}; }
  })())()`);
  if (!result || result.ok !== true) throw new Error("community plugins could not be enabled in the owned scratch profile");
  return result;
}

async function runProfile(args, root) {
  setActivePluginRoot(resolvePluginRoot(args.pluginRoot));
  const sourceVault = fs.realpathSync(args.vault);
  if (!fs.statSync(sourceVault).isDirectory()) throw new Error("source vault is not a directory");
  const obsidianProbe = probeObsidian(args.executable);
  if (!obsidianProbe.ok) fail(obsidianProbe.kind === "cli-shim" ? "the Obsidian CLI shim was selected; pass the Electron executable with --executable" : "Obsidian Electron executable is unavailable", 2);
  const effectiveDay = args.fixtureDate || dateStamp(new Date());
  const explicitFixtureDate = Boolean(args.fixtureDate);
  const assertProfileDay = () => assertEffectiveDay(effectiveDay, explicitFixtureDate ? new Date(`${effectiveDay}T12:00:00`) : new Date());
  assertProfileDay();
  if (process.env.BOB_OBSIDIAN_PERF_SANDBOXED) assertSourceReadOnly(sourceVault);
  const sourceBefore = inputFingerprint(sourceVault);
  const configBefore = configurationFingerprint(sourceVault);
  const sourceMarkdown = support.fixtureSummary(sourceVault);
  const managed = readManagedPlugins();
  const pluginSha = sourceSha();
  const dirtyProbe = forwardedSourceDirty();
  if (!dirtyProbe.ok) throw new Error("plugin source dirtiness could not be verified; refusing to start an unproven comparison");
  const started = Date.now();
  const scenarios = [];
  if (args.bigNote && !fs.existsSync(path.join(sourceVault, args.bigNote))) throw new Error("the --big-note note is not in the vault");
  const bigNotes = args.bigNote ? bigNoteMode.VARIANTS.map((variant) => ({ note: args.bigNote, variant, warmups: args.warmups, runs: args.runs })) : [null];
  const selected = args.backgroundOnly || args.landings || args.bigNote ? ["all-enabled"] : (args.scenario ? [args.scenario] : support.SCENARIO_NAMES);
  const frozen = prepareFrozenInput(sourceVault, root, effectiveDay, !args.backgroundOnly && !args.landings && !args.bigNote);
  if (args.landings) {
    Object.assign(frozen.notes, landingMode.addLandingRows(frozen.vault, args.landings, effectiveDay), { rowsAdded: args.landings + 2 });
    frozen.fixture = support.fixtureSummary(frozen.vault);
  }
  const profileInputBefore = inputFingerprint(frozen.vault);
  process.env.BOB_OBSIDIAN_PERF_EXECUTABLE = executableFor(args.executable);
  process.env.BOB_OBSIDIAN_PERF_RUNS = String(args.runs);
  process.env.BOB_OBSIDIAN_PERF_WARMUPS = String(args.warmups);
  for (const [scenarioId, bigNote] of selected.flatMap((id) => bigNotes.map((variant) => [id, variant]))) {
    assertProfileDay();
    console.log(`Profiling scenario ${scenarioId}${bigNote ? `, ${bigNote.variant} note` : ""}`);
    const scenario = await launchScenario(scenarioId, frozen.vault, root, managed, frozen.notes, effectiveDay, explicitFixtureDate, args.backgroundOnly, args.idleMs, args.laneTrace, args.landings, bigNote);
    scenarios.push(scenario);
  }
  assertProfileDay();
  const sourceIntegrity = sourceVaultIntegrity(sourceBefore, inputFingerprint(sourceVault));
  const profileInputAfter = inputFingerprint(frozen.vault);
  if (profileInputBefore.sha256 !== profileInputAfter.sha256 || profileInputBefore.fileCount !== profileInputAfter.fileCount) throw new Error("frozen comparison input changed during profiling");
  const bobVersionResult = spawnSync(process.env.BOB_OBSIDIAN_PERF_BOB_SOURCE, ["--version"], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000,
    env: safeChildEnvironment(root, root),
  });
  const bobVersion = bobVersionResult.status === 0 ? String(bobVersionResult.stdout || "").trim().split(/\s+/u).slice(-1)[0] : "unavailable";
  const report = support.sanitizeReport({
    schemaVersion: 1,
    tool: "obsidian-perf",
    profileMode: args.bigNote ? "big-note" : args.landings ? "landings" : args.backgroundOnly ? "background-only" : "full",
    gestureCoverage: { requested: !args.backgroundOnly && !args.landings && !args.bigNote, status: args.backgroundOnly || args.landings || args.bigNote ? "not-requested" : "completed" },
    generatedAt: new Date().toISOString(),
    provenance: {
      host: os.hostname(),
      os: { platform: process.platform, release: os.release(), arch: process.arch },
      nodeVersion: process.version,
      obsidianVersion: scenarios[0] && scenarios[0].startup.obsidianVersion || null,
      bobVersion,
      bobExecutableSha256: sha256File(process.env.BOB_OBSIDIAN_PERF_BOB_SOURCE),
      pluginSourceSha: pluginSha,
      pluginSourceDirty: dirtyProbe.dirty,
      pluginCheckout: path.resolve(activePluginRoot) === path.resolve(repoRoot) ? "tool-repo" : "alternate-checkout",
      pluginSourceStatusProbe: "git status --porcelain with GIT_OPTIONAL_LOCKS=0 and the caller's git configuration, before sandbox entry",
      toolSourceSha256: support.hashFiles(repoRoot, (relative) => ["scripts/obsidian-perf.cjs", "scripts/obsidian-perf-support.cjs", "scripts/obsidian-perf-instrumentation.cjs", "scripts/obsidian-perf-landings.cjs", "scripts/obsidian-perf-big-note.cjs", "scripts/obsidian-startup-smoke.cjs", "scripts/run-obsidian-perf-repeat.cjs"].includes(relative)).sha256,
      managedBuildHashes: Object.fromEntries(managed.map((plugin) => [plugin.id, plugin.sourceHashes])),
    },
    input: {
      markdownFiles: sourceMarkdown.markdownFiles,
      markdownBytes: sourceMarkdown.markdownBytes,
      sourceInputFiles: sourceBefore.fileCount,
      sourceInputBytes: sourceBefore.bytes,
      fingerprint: sourceBefore.sha256,
      sourceConfigurationFingerprint: configBefore.sha256,
      configurationFingerprint: frozen.configurationFingerprint.sha256,
      dataviewPillsEnabled: true,
      profileFixtureFingerprint: frozen.fixture.fingerprint,
      effectiveDay,
      augmentations: {
        dailyNoteAlreadyPresent: frozen.notes.sourceDailyNoteFound,
        probeRowsAdded: frozen.notes.rowsAdded,
        otherNoteAdded: frozen.notes.otherNoteAdded,
        gestureFixturePrepared: frozen.notes.gestureFixturePrepared,
      },
      privateCopy: true,
      sourceAccess: "read-only bind mount inside the profiler sandbox",
      sourceUnchanged: sourceIntegrity.sourceUnchanged,
      sourceChangedDuringProfile: sourceIntegrity.sourceChangedDuringProfile,
    },
    configuration: {
      measurementRuns: args.backgroundOnly || args.landings ? null : args.runs,
      warmups: args.backgroundOnly || args.landings ? null : args.warmups,
      ...(args.landings ? { landings: args.landings } : {}),
      idleWindowMs: args.idleMs,
      idleWindowRequestedMs: args.idleMs,
      laneTrace: args.laneTrace === true,
      networkIsolation: "bubblewrap private network namespace",
      profileAndVaultDirectories: "private temporary root; deleted after aggregation",
      rawProfiles: "held only in memory and deleted after aggregation",
      knownRetiredBobPlugins: support.RETIRED_BOB_PLUGIN_IDS,
      saveOperation: "fresh edit followed by Ctrl+S; Obsidian autosave remains enabled and adapter persistence is checked",
    },
    scenarios,
    elapsedMs: Date.now() - started,
    privacy: { noteTextIncluded: false, noteNamesIncluded: false, absolutePrivatePathsIncluded: false, rawProfilesIncluded: false, errorsIncluded: false },
  }, [root, sourceVault, os.homedir()]);
  const markdown = args.bigNote ? bigNoteMode.bigNoteMarkdown(report) : args.landings ? landingMode.landingsMarkdown(report) : makeMarkdown(report);
  fs.writeFileSync(process.env.BOB_OBSIDIAN_PERF_JSON_TMP, JSON.stringify(report, null, 2), { mode: 0o600 });
  fs.writeFileSync(process.env.BOB_OBSIDIAN_PERF_MARKDOWN_TMP, markdown, { mode: 0o600 });
  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(HELP_TEXT); return 0; }
  args.executable = executableFor(args.executable);
  if (process.env.BOB_OBSIDIAN_PERF_SANDBOXED) args.bobBinary = process.env.BOB_OBSIDIAN_PERF_BOB_SOURCE;
  else args.bobBinary = findBobBinary(args.bobBinary);
  args.vault = fs.realpathSync(args.vault);
  if (!fs.statSync(args.vault).isDirectory()) fail("source vault is not a directory", 2);
  checkPrerequisites(args);
  if (!process.env.BOB_OBSIDIAN_PERF_SANDBOXED) {
    const root = ensurePrivateRoot();
    const output = path.resolve(args.output || path.join(process.cwd(), "obsidian-perf-report.json"));
    const stem = output.replace(/\.json$/iu, "");
    const outputFiles = [temporaryFileFor(output), temporaryFileFor(`${stem}.md`)];
    let runError = null;
    try {
      await enterSandbox(args, root, outputFiles);
      console.log(`Sanitized report: ${output}`);
      console.log(`Markdown summary: ${stem}.md`);
      return 0;
    } catch (error) {
      runError = error;
      throw error;
    } finally {
      for (const file of outputFiles) if (fs.existsSync(file.temp)) fs.rmSync(file.temp, { force: true });
      const cleanupError = cleanupOwnedRoot(root);
      if (cleanupError && !runError) {
        const error = new Error(`cleanup failed: ${cleanupError}; private scratch remains at ${root}`);
        error.exitCode = 2;
        throw error;
      }
      if (cleanupError && runError) console.error(`cleanup failed: ${cleanupError}; private scratch remains at ${root}`);
    }
  }
  const root = ensurePrivateRoot();
  fs.chmodSync(root, 0o700);
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-owned"), "1\n", { mode: 0o600 });
  let timeout;
  let runError = null;
  try {
    timeout = setTimeout(() => requestStop("SIGTERM"), OVERALL_TIMEOUT_MS);
    await runProfile(args, root);
    if (interrupted) throw new Error("total profiler run was interrupted or exceeded its time limit");
    return 0;
  } catch (error) {
    runError = error;
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
    await Promise.all([...activeProcesses].map((child) => stopOwnedProcess(child)));
    if (!process.env.BOB_OBSIDIAN_PERF_SANDBOXED) {
      const cleanupError = cleanupOwnedRoot(root);
      if (cleanupError && !runError) {
        const error = new Error(`cleanup failed: ${cleanupError}; private scratch remains at ${root}`);
        error.exitCode = 2;
        throw error;
      }
      if (cleanupError && runError) console.error(`cleanup failed: ${cleanupError}; private scratch remains at ${root}`);
    }
  }
}

if (require.main === module) {
  process.once("SIGINT", () => requestStop("SIGINT"));
  process.once("SIGTERM", () => requestStop("SIGTERM"));
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    const code = Number(error && error.exitCode) || 1;
    const redacted = support.sanitizeReport(String((error && error.message) || "unknown failure"), [os.homedir(), os.tmpdir(), "/tmp"]);
    const safe = error && error.exitCode === 2
      ? String(error.message || "preflight failed")
      : `profile failed; no report was published (${redacted})`;
    console.error(safe);
    process.exitCode = code;
  });
}

module.exports = {
  HELP_TEXT,
  MAX_IDLE_WINDOW_MS,
  OVERALL_TIMEOUT_MS,
  PLUGIN_TIMEOUT_MS,
  SETUP_INPUT_TIMEOUT_MS,
  STARTUP_TIMEOUT_MS,
  assertEffectiveDay,
  assertFreshSaveBoundary,
  assertSourceReadOnly,
  chromeProfileSocketPath,
  cleanupOwnedRoot,
  closeLineSnapshot,
  closeTargetIsClosed,
  closeTargetIsOpen,
  dateStamp,
  dependencyStageDiagnosticsExpression,
  dependencyTargetCachedExpression,
  dependencyTargetPersistedExpression,
  ensureProbeContent,
  forwardedSourceDirty,
  inStep,
  isValidDateStamp,
  laneTraceMarkdown,
  metadataIndexCleanExpression,
  makeMarkdown,
  noteIsOpenFromState,
  parseArgs,
  parseIdleDuration,
  resolvePluginRoot,
  setActivePluginRoot,
  prepareFrozenInput,
  pickEditorClickPoint,
  runGesturePhase,
  pickMarkdownLeaf,
  publicNoteOpenSnapshot,
  publicSelectionIdentity,
  quickSwitcherQueryMatchesExpression,
  quickSwitcherSelectionMatches,
  waitForQuickSwitcherQuery,
  waitForQuickSwitcherSelection,
  readInstalledObsidianVersion,
  rendererStallSnapshot,
  rewriteCloseTargetDone,
  rewriteCloseTargetOpen,
  reviewWalkLandingValid,
  selectionChanged,
  selectionIdentity,
  selectionMoved,
  privateTempParent,
  readManagedPlugins,
  sendKey,
  sourceDirty,
  sourceVaultIntegrity,
  sandboxArguments,
  startObsidian,
  stopOwnedProcess,
};
