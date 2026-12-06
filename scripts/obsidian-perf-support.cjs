"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const retiredPluginFile = path.join(__dirname, "..", "retired-plugins.json");
const retiredPluginEntries = JSON.parse(fs.readFileSync(retiredPluginFile, "utf8"));
if (!Array.isArray(retiredPluginEntries) || retiredPluginEntries.some((entry) => !entry || typeof entry.id !== "string")) {
  throw new Error("retired-plugins.json must be an array of plugin entries with ids");
}
const RETIRED_BOB_PLUGIN_IDS = Object.freeze([...new Set(retiredPluginEntries.map((entry) => entry.id))].sort());
const SCENARIO_NAMES = Object.freeze(["all-enabled", "without-metadata-menu-and-copy-chips", "third-party-only"]);
const TASKS_PLUGIN_ID = "obsidian-tasks-plugin";
const VIMRC_SUPPORT_PLUGIN_ID = "obsidian-vimrc-support";
const SYNTHETIC_VIMRC = [
  "---",
  "parent: profiler-other.md",
  "---",
  "",
  "exmap bob_next_due obcommand bob-navigation-hotkeys:jump-to-next-due-task",
  "nnoremap ]s :bob_next_due<CR>",
  "",
].join("\n");
const PROBE_MARKER = "Bob profiler scratch probe";
const CLOSE_MARKER = "Bob profiler close target";
// The private Bob config never copies the user's config. Gesture profiles define
// only the managed Depends-On bullet property, which the dependency picker needs.
const SCRATCH_BOB_CONFIG = "{}\n";
const SCRATCH_GESTURE_BOB_CONFIG = "properties:\n  - name: dependsOn\n    values: local_task_id\n";
const DEPENDENCY_SOURCE_MARKER = "Bob profiler dependency source";
const DEPENDENCY_TARGET_MARKER = "Bob profiler dependency target";
const DEPENDENCY_SOURCE_BLOCK = "profiler-dependency-source";
const DEPENDENCY_TARGET_BLOCK = "profiler-dependency-target";
const TASKS_FIXTURE_DATA = Object.freeze({
  globalFilter: "#task",
  taskFormat: "dataview",
  statusSettings: {
    coreStatuses: [
      { symbol: " ", name: "Ready", type: "TODO" },
      { symbol: "x", name: "Done", type: "DONE" },
    ],
    customStatuses: [
      { symbol: "*", name: "Next", type: "ON_HOLD" },
      { symbol: "?", name: "Blocked", type: "TODO" },
      { symbol: "/", name: "In Progress", type: "IN_PROGRESS" },
      { symbol: "-", name: "Canceled", type: "CANCELLED" },
    ],
  },
});
const AUTO_SYNC_PLUGIN_IDS = Object.freeze([
  "obsidian-git",
  "obsidian-livesync",
  "remotely-save",
  "obsidian-sync",
]);
const CORE_CONFIG_FILES = Object.freeze([
  "app.json",
  "appearance.json",
  "backlink.json",
  "community-plugins.json",
  "core-plugins.json",
  "daily-notes.json",
  "graph.json",
  "hotkeys.json",
  "page-preview.json",
  "templates.json",
  "types.json",
]);

function assertContained(root, target) {
  const base = path.resolve(root);
  const candidate = path.resolve(target);
  const relative = path.relative(base, candidate);
  if (relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
    return candidate;
  }
  throw new Error("target escapes private root");
}

function isRegularFileNoFollow(filePath) {
  try {
    return fs.lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isSafeFileName(name) {
  return !/(?:^|\.)(?:lock|sock|socket|pid|sqlite-wal|sqlite-shm)$/iu.test(name) && !name.startsWith(".");
}

function walkRegularFiles(root, options = {}) {
  const rootReal = fs.realpathSync(root);
  const output = [];
  const ignoredDirectories = new Set(options.ignoredDirectories || [".git", "old_lib", "node_modules", "cache", "Cache"]);
  function visit(current, relative) {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relative ? path.join(relative, entry.name) : entry.name;
      if (entry.isDirectory()) {
        if (ignoredDirectories.has(entry.name)) continue;
        visit(path.join(current, entry.name), rel);
      } else if (entry.isFile()) {
        const full = path.join(current, entry.name);
        const real = path.resolve(full);
        if (!real.startsWith(rootReal + path.sep) || !isRegularFileNoFollow(full)) continue;
        output.push({ path: full, relative: rel, size: fs.statSync(full).size });
      }
    }
  }
  visit(rootReal, "");
  return output;
}

function rewritePathValues(value, oldRoot, newRoot) {
  if (Array.isArray(value)) return value.map((item) => rewritePathValues(item, oldRoot, newRoot));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = rewritePathValues(item, oldRoot, newRoot);
    return out;
  }
  if (typeof value !== "string") return value;
  const old = path.resolve(oldRoot);
  const normalized = path.resolve(value);
  const relative = path.relative(old, normalized);
  if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) {
    return path.join(newRoot, relative);
  }
  return value;
}

function copyFileRegular(source, target) {
  if (!isRegularFileNoFollow(source)) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(target, 0o600);
  return true;
}

function copyMarkdownTree(sourceRoot, targetRoot) {
  const source = fs.realpathSync(sourceRoot);
  const target = path.resolve(targetRoot);
  if (target === source || target.startsWith(source + path.sep)) throw new Error("private copy must be outside the source vault");
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  fs.chmodSync(target, 0o700);
  const copied = [];
  for (const file of walkRegularFiles(source)) {
    if (file.relative === ".obsidian" || file.relative.startsWith(`.obsidian${path.sep}`)) continue;
    if (!/\.md$/iu.test(file.relative)) continue;
    if (file.relative.split(path.sep).some((part) => part === ".git" || part === "old_lib")) continue;
    const destination = assertContained(target, path.join(target, file.relative));
    if (copyFileRegular(file.path, destination)) copied.push({ relative: file.relative, size: file.size });
  }
  fs.chmodSync(target, 0o700);
  return copied;
}

function readEnabledPluginIds(vaultRoot) {
  const filePath = path.join(vaultRoot, ".obsidian", "community-plugins.json");
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return [...new Set(Array.isArray(raw) ? raw.filter((id) => typeof id === "string" && /^[a-z0-9-]+$/iu.test(id)) : [])].sort();
  } catch {
    return [];
  }
}

function copyPluginDirectory(sourceDir, destinationDir, sourceRoot, targetRoot) {
  if (!fs.existsSync(sourceDir) || !fs.lstatSync(sourceDir).isDirectory()) return false;
  fs.mkdirSync(destinationDir, { recursive: true, mode: 0o700 });
  let copied = false;
  for (const file of walkRegularFiles(sourceDir, { ignoredDirectories: [".git", "node_modules", "cache", "Cache"] })) {
    if (!isSafeFileName(path.basename(file.relative))) continue;
    const destination = assertContained(targetRoot, path.join(destinationDir, file.relative));
    const relativeSource = path.relative(sourceRoot, file.path);
    const target = path.resolve(destination);
    if (relativeSource.startsWith("..") || !target.startsWith(path.resolve(targetRoot) + path.sep)) continue;
    const ext = path.extname(file.relative).toLowerCase();
    if (ext === ".json") {
      try {
        const json = JSON.parse(fs.readFileSync(file.path, "utf8"));
        fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
        fs.writeFileSync(destination, JSON.stringify(rewritePathValues(json, sourceRoot, targetRoot), null, 2), { mode: 0o600 });
        copied = true;
        continue;
      } catch {
        // Malformed settings remain an installed file; plugin load diagnostics
        // will report whether that plugin can use them.
      }
    }
    copied = copyFileRegular(file.path, destination) || copied;
  }
  return copied;
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function copyObsidianConfig(sourceVault, targetVault, options = {}) {
  const source = fs.realpathSync(sourceVault);
  const target = path.resolve(targetVault);
  const sourceConfig = path.join(source, ".obsidian");
  const targetConfig = path.join(target, ".obsidian");
  fs.mkdirSync(targetConfig, { recursive: true, mode: 0o700 });
  const sourceEnabled = readEnabledPluginIds(source);
  const corePlugins = readJson(path.join(sourceConfig, "core-plugins.json"), []);
  const suppressedCore = (Array.isArray(corePlugins) ? corePlugins : []).filter((id) => id === "sync");
  const safeCore = (Array.isArray(corePlugins) ? corePlugins : []).filter((id) => id !== "sync");
  const gestureFixtures = options.gestureFixtures !== false;
  const switcherAdded = gestureFixtures && !safeCore.includes("switcher");
  if (switcherAdded) safeCore.push("switcher");
  const suppressions = {
    corePlugins: suppressedCore,
    communityPlugins: sourceEnabled.filter((id) => AUTO_SYNC_PLUGIN_IDS.includes(id)),
    environment: ["external-network", "external-launches"],
  };
  const fixtureOverrides = gestureFixtures ? {
    corePlugins: {
      switcher: { enabled: true, added: switcherAdded },
    },
    hotkeys: {
      "switcher:open": [{ modifiers: ["Ctrl"], key: "O" }],
      "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }],
      "bob-navigation-hotkeys:delete-current-file": [],
      "bob-navigation-hotkeys:edit-task-dependencies": [{ modifiers: ["Ctrl", "Shift"], key: "D" }],
    },
    bobConfig: { properties: [{ name: "dependsOn", values: "local_task_id" }] },
  } : { corePlugins: {}, hotkeys: {}, bobConfig: {} };
  for (const name of CORE_CONFIG_FILES) {
    const sourceFile = path.join(sourceConfig, name);
    if (!isRegularFileNoFollow(sourceFile) && name !== "hotkeys.json" && name !== "core-plugins.json") continue;
    let value = readJson(sourceFile, name === "hotkeys.json" ? {} : name === "core-plugins.json" ? [] : null);
    if (name === "core-plugins.json") value = safeCore;
    if (name === "community-plugins.json") value = sourceEnabled.filter((id) => !AUTO_SYNC_PLUGIN_IDS.includes(id));
    if (name === "hotkeys.json") {
      value = value && typeof value === "object" && !Array.isArray(value) ? value : {};
      if (gestureFixtures) Object.assign(value, fixtureOverrides.hotkeys);
    }
    if (value == null) continue;
    value = rewritePathValues(value, source, target);
    fs.writeFileSync(path.join(targetConfig, name), JSON.stringify(value, null, 2), { mode: 0o600 });
  }
  const sourcePluginDir = path.join(sourceConfig, "plugins");
  const targetPluginDir = path.join(targetConfig, "plugins");
  const enabledAfterSuppressions = sourceEnabled.filter((id) => !AUTO_SYNC_PLUGIN_IDS.includes(id));
  for (const id of enabledAfterSuppressions) {
    if (!/^[a-z0-9-]+$/iu.test(id)) continue;
    copyPluginDirectory(path.join(sourcePluginDir, id), path.join(targetPluginDir, id), source, target);
  }
  return { sourceEnabled, enabledAfterSuppressions, suppressions, fixtureOverrides };
}

function installManagedPlugins(vaultRoot, pluginRepoRoot, managedPlugins) {
  const destinationRoot = path.join(vaultRoot, ".obsidian", "plugins");
  const installed = [];
  for (const plugin of managedPlugins) {
    if (!plugin || !plugin.id) continue;
    const sourceDir = path.join(pluginRepoRoot, "plugins", plugin.id);
    const targetDir = path.join(destinationRoot, plugin.id);
    try {
      if (fs.lstatSync(targetDir).isSymbolicLink()) throw new Error("managed plugin destination must not be a symlink");
    } catch (error) {
      if (error && error.code !== "ENOENT") throw error;
    }
    fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
    for (const name of ["manifest.json", "main.js", "styles.css"]) {
      const source = path.join(sourceDir, name);
      const target = path.join(targetDir, name);
      if (isRegularFileNoFollow(source)) {
        try {
          if (fs.lstatSync(target).isSymbolicLink()) throw new Error("managed plugin build file must not be a symlink");
        } catch (error) {
          if (error && error.code !== "ENOENT") throw error;
        }
        fs.rmSync(target, { force: true });
        copyFileRegular(source, target);
      } else {
        fs.rmSync(target, { force: true });
      }
    }
    const manifest = readJson(path.join(targetDir, "manifest.json"), null);
    installed.push({ id: plugin.id, version: manifest && manifest.version || plugin.version || null });
  }
  return installed;
}

function configureScenario(vaultRoot, scenario, baselineEnabled, managedIds, retiredIds = RETIRED_BOB_PLUGIN_IDS) {
  const managed = new Set(managedIds || []);
  const retired = new Set(retiredIds || []);
  const excluded = new Set();
  if (scenario === "without-metadata-menu-and-copy-chips") {
    excluded.add("metadata-menu");
    excluded.add("bob-copy-chips");
  } else if (scenario === "third-party-only") {
    for (const id of managed) excluded.add(id);
    for (const id of retired) excluded.add(id);
  } else if (scenario !== "all-enabled") {
    throw new Error("unknown profile scenario");
  }
  const enabled = [...new Set(baselineEnabled || [])].filter((id) => !excluded.has(id)).sort();
  const actualExcluded = [...new Set(baselineEnabled || [])].filter((id) => excluded.has(id)).sort();
  const configPath = path.join(vaultRoot, ".obsidian", "community-plugins.json");
  const pluginRoot = path.join(vaultRoot, ".obsidian", "plugins");
  let installedBefore = [];
  try { installedBefore = fs.readdirSync(pluginRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch {}
  fs.writeFileSync(configPath, JSON.stringify(enabled, null, 2), { mode: 0o600 });
  for (const id of excluded) fs.rmSync(path.join(pluginRoot, id), { recursive: true, force: true });
  return {
    id: scenario,
    enabledPluginIds: enabled,
    excludedPluginIds: actualExcluded,
    absentByDesignIds: [...excluded].filter((id) => !(baselineEnabled || []).includes(id)).sort(),
    retiredInstalledIds: [...retired].filter((id) => installedBefore.includes(id)).sort(),
    supportedOperations: scenario === "third-party-only" ? ["open_today", "type", "switch_note", "save"] : ["open_today", "walk", "close_task", "dependency_edit", "type", "switch_note", "save"],
    unsupportedOperations: scenario === "third-party-only"
      ? [{ id: "walk", reason: "managed Bob plugins are excluded in the third-party-only control" }, { id: "close_task", reason: "managed Bob plugins are excluded in the third-party-only control" }, { id: "dependency_edit", reason: "bob-navigation-hotkeys is excluded in the third-party-only control" }]
      : [],
  };
}

function missingExpectedPlugins(expectedIds, loadedPlugins) {
  const loaded = new Map((loadedPlugins || []).filter((item) => item && typeof item.id === "string").map((item) => [item.id, item]));
  return (expectedIds || []).filter((id) => !loaded.has(id) || loaded.get(id).loaded === false).sort();
}

function nearestRank(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function percentileSummary(samples) {
  const values = (samples || []).filter((sample) => Number.isFinite(sample) && sample >= 0).slice().sort((a, b) => a - b);
  if (!values.length) return { count: 0, minMs: null, medianMs: null, p95Ms: null, definition: "nearest-rank: sorted[ceil(p*n)-1]" };
  const median = values.length % 2 ? values[(values.length - 1) / 2] : (values[values.length / 2 - 1] + values[values.length / 2]) / 2;
  return {
    count: values.length,
    minMs: roundMs(values[0]),
    medianMs: roundMs(median),
    p95Ms: roundMs(nearestRank(values, 0.95)),
    definition: "nearest-rank: sorted[ceil(p*n)-1]",
  };
}

function roundMs(value) {
  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
}

function normalizeScriptUrl(url, knownPluginIds) {
  const text = typeof url === "string" ? url : "";
  let parsed = null;
  try { parsed = new URL(text); } catch {}
  const segments = parsed ? parsed.pathname.split("/").filter(Boolean) : [];
  const plugins = [...(knownPluginIds || [])].sort((a, b) => b.length - a.length);
  for (const id of plugins) {
    const pluginSegment = segments.findIndex((part) => part === "plugins");
    const explicitPluginUrl = text === `plugin:${id}` || text.startsWith(`plugin:${id}/`);
    const appPluginUrl = parsed && parsed.protocol === "app:" && parsed.hostname === "obsidian.md" && pluginSegment === 0 && segments[1] === id;
    const filePluginUrl = parsed && parsed.protocol === "file:" && pluginSegment > 0 && segments[pluginSegment - 1] === ".obsidian" && segments[pluginSegment + 1] === id;
    if (explicitPluginUrl || appPluginUrl || filePluginUrl) return `plugin:${id}`;
  }
  if (!text || text === "native" || text.startsWith("node:internal")) return "unknown";
  if (/\b(?:garbage collector|v8\.collectGarbage)\b/iu.test(text)) return "gc";
  if (/\b(?:idle|v8\.platform\.idle)\b/iu.test(text)) return "idle";
  if (/^(?:app|file):\/\/(?:obsidian\.md\/)?(?:app|main|renderer|preload)(?:\.|\/|$)/iu.test(text) || text.includes("obsidian.md/app")) return "core";
  return "unknown";
}

function scriptOwnersFromParsed(parsedScripts, knownPluginIds) {
  const owners = new Map();
  for (const script of parsedScripts || []) {
    if (!script || script.scriptId == null) continue;
    const bucket = normalizeScriptUrl(script.url, knownPluginIds);
    if (bucket.startsWith("plugin:")) owners.set(String(script.scriptId), bucket.slice("plugin:".length));
  }
  return owners;
}

function attributeCpuProfile(profile, knownPluginIds, scriptOwners = new Map()) {
  const nodes = new Map(((profile && profile.nodes) || []).map((node) => [node.id, node]));
  const samples = Array.isArray(profile && profile.samples) ? profile.samples : [];
  const deltas = Array.isArray(profile && profile.timeDeltas) ? profile.timeDeltas : [];
  const buckets = new Map(["core", "gc", "idle", "unknown"].map((bucket) => [bucket, { selfTimeMs: 0, samples: 0 }]));
  const count = Math.min(samples.length, deltas.length);
  for (let index = 0; index < count; index += 1) {
    const node = nodes.get(samples[index]);
    const frame = node && node.callFrame || {};
    const url = frame.url || "";
    const fn = frame.functionName || "";
    const scriptOwner = scriptOwners instanceof Map ? scriptOwners.get(String(frame.scriptId)) : scriptOwners && scriptOwners[String(frame.scriptId)];
    let bucket = scriptOwner && (knownPluginIds || []).includes(scriptOwner) ? `plugin:${scriptOwner}` : normalizeScriptUrl(url, knownPluginIds);
    if (/garbage collector|collectGarbage/iu.test(fn)) bucket = "gc";
    else if (/^\(idle\)$/u.test(fn)) bucket = "idle";
    const milliseconds = Math.max(0, Number(deltas[index]) || 0) / 1000;
    const row = buckets.get(bucket) || { selfTimeMs: 0, samples: 0 };
    row.selfTimeMs += milliseconds;
    row.samples += 1;
    buckets.set(bucket, row);
  }
  return [...buckets.entries()].map(([bucket, value]) => ({ bucket, selfTimeMs: roundMs(value.selfTimeMs), samples: value.samples })).sort((a, b) => b.selfTimeMs - a.selfTimeMs || a.bucket.localeCompare(b.bucket));
}

function classifyLongTasks(entries, windows) {
  const sortedWindows = (windows || []).filter((window) => window && Number.isFinite(window.startMs) && Number.isFinite(window.endMs))
    .slice().sort((a, b) => a.startMs - b.startMs);
  return (entries || []).filter((entry) => entry && Number(entry.durationMs) > 50).map((entry) => {
    const startMs = Number(entry.startMs);
    // Windows are half-open: a task beginning exactly at a boundary belongs to the later window.
    const window = sortedWindows.find((candidate) => startMs >= candidate.startMs && startMs < candidate.endMs);
    return { window: window ? window.id : "unassigned", durationMs: Number(entry.durationMs), startMs };
  });
}

// --lane-trace: a Long Task belongs to a burst-coordinator lane when a traced
// lane run of at least this many milliseconds overlaps it.
const LANE_TRACE_MIN_RUN_MS = 50;
const LANE_TRACE_UNAVAILABLE_REASONS = Object.freeze(["collect-failed", "coordinator-missing", "install-failed", "not-installed", "plugin-missing"]);
const UNRECOGNIZED_LANE = "unrecognized-lane";
// Lane keys are plugin-internal identifiers ("freshness-status-bar"). Anything
// else could carry private text, so it is reported only as a bucket.
const LANE_KEY_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,79}$/iu;

function laneTraceKey(value) {
  return typeof value === "string" && LANE_KEY_PATTERN.test(value) ? value : UNRECOGNIZED_LANE;
}

// Subsystem buckets attribute each idle Long Task to sanitized CPU work inside
// its interval. Every owner and function name is an identifier, never vault
// text. Owners are a managed bob plugin id, a third-party plugin id,
// `obsidian`, `program`, `gc`, or `unknown`. Functions appear only for managed
// bob-plugins frames; unnamed managed frames use `(anonymous)`.
const SUBSYSTEM_OWNER_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/iu;
const SUBSYSTEM_FUNCTION_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/u;
const SUBSYSTEM_ANONYMOUS = "(anonymous)";
const SUBSYSTEM_MANAGED_EXTRA_IDS = Object.freeze(["block-id-prompt", "task-status-cycler"]);
// Clock alignment tolerance between the renderer's profile-start marker and the
// idle window start marker. A larger gap means the CPU samples cannot be
// trusted inside Long Task intervals.
const PROFILE_CLOCK_ALIGNMENT_TOLERANCE_MS = 2000;
const INDEX_SETTLE_REQUIREMENT_MS = 10_000;

function sanitizeSubsystemOwner(value) {
  return typeof value === "string" && SUBSYSTEM_OWNER_PATTERN.test(value) ? value : null;
}

function sanitizeSubsystemFunction(value) {
  if (value === SUBSYSTEM_ANONYMOUS) return value;
  return typeof value === "string" && SUBSYSTEM_FUNCTION_PATTERN.test(value) ? value : null;
}

function isManagedSubsystemOwner(owner, managedIds) {
  if (typeof owner !== "string" || !owner) return false;
  if (Array.isArray(managedIds) && managedIds.includes(owner)) return true;
  if (owner.startsWith("bob-")) return true;
  return SUBSYSTEM_MANAGED_EXTRA_IDS.includes(owner);
}

function subsystemOwnerForFrame(frame, scriptOwner, knownPluginIds) {
  const fn = frame && typeof frame.functionName === "string" ? frame.functionName : "";
  if (/garbage collector|collectGarbage/iu.test(fn)) return "gc";
  if (/^\(idle\)$/u.test(fn)) return "program";
  if (/^\((program|root)\)$/u.test(fn)) return "program";
  if (typeof scriptOwner === "string" && sanitizeSubsystemOwner(scriptOwner) && (knownPluginIds || []).includes(scriptOwner)) {
    return scriptOwner;
  }
  const url = frame && typeof frame.url === "string" ? frame.url : "";
  const bucket = normalizeScriptUrl(url, knownPluginIds);
  if (bucket.startsWith("plugin:")) {
    const id = bucket.slice("plugin:".length);
    return sanitizeSubsystemOwner(id) || "unknown";
  }
  if (bucket === "core") return "obsidian";
  if (bucket === "gc") return "gc";
  if (bucket === "idle") return "program";
  return "unknown";
}

function subsystemBucketForFrame(frame, scriptOwner, knownPluginIds, managedIds) {
  const owner = subsystemOwnerForFrame(frame, scriptOwner, knownPluginIds);
  if (owner === "unknown" || owner === "gc" || owner === "program" || owner === "obsidian") return owner;
  if (!isManagedSubsystemOwner(owner, managedIds)) return owner;
  const raw = frame && typeof frame.functionName === "string" ? frame.functionName : "";
  if (!raw) return `${owner}:${SUBSYSTEM_ANONYMOUS}`;
  const clean = sanitizeSubsystemFunction(raw);
  if (!clean) return owner;
  return `${owner}:${clean}`;
}

function profileSampleTimes(profile, profileStartPerfMs) {
  if (!profile || profileStartPerfMs == null || !Number.isFinite(Number(profileStartPerfMs))) return null;
  const deltas = Array.isArray(profile.timeDeltas) ? profile.timeDeltas : null;
  if (!deltas) return null;
  const times = [];
  let cumulative = 0;
  for (const delta of deltas) {
    cumulative += Math.max(0, Number(delta) || 0) / 1000;
    times.push(Number(profileStartPerfMs) + cumulative);
  }
  return times;
}

function checkProfileClockAlignment(profileStartPerfMs, windowStartMs, toleranceMs = PROFILE_CLOCK_ALIGNMENT_TOLERANCE_MS) {
  if (profileStartPerfMs == null || windowStartMs == null) {
    return { aligned: false, deltaMs: null };
  }
  const start = Number(profileStartPerfMs);
  const windowStart = Number(windowStartMs);
  if (!Number.isFinite(start) || !Number.isFinite(windowStart)) {
    return { aligned: false, deltaMs: null };
  }
  const deltaMs = roundMs(windowStart - start);
  return { aligned: Math.abs(windowStart - start) <= toleranceMs, deltaMs };
}

// Sums sampled self time inside one Long Task interval by subsystem bucket.
// Sample timestamps use the renderer's profile-start marker plus cumulative
// CDP timeDeltas; a sample belongs to the task when its end time falls in the
// half-open [start, end) interval, matching the Long Task window rule.
function bucketIdleLongTasks(idleTasks, profile, profileStartPerfMs, knownPluginIds, scriptOwners, managedIds) {
  const tasks = Array.isArray(idleTasks) ? idleTasks : [];
  if (!profile || profileStartPerfMs == null || !Number.isFinite(Number(profileStartPerfMs))) {
    return tasks.map((task) => ({
      window: task.window,
      startMs: Number(task.startMs),
      durationMs: Number(task.durationMs),
      lane: task.lane !== undefined ? task.lane : null,
      shortLaneOverlap: Boolean(task.shortLaneOverlap),
      bucket: "unknown",
      bucketMs: 0,
      topBuckets: [],
    }));
  }
  const nodes = new Map(((profile && profile.nodes) || []).map((node) => [node.id, node]));
  const samples = Array.isArray(profile.samples) ? profile.samples : [];
  const times = profileSampleTimes(profile, profileStartPerfMs) || [];
  const count = Math.min(samples.length, times.length);
  return tasks.map((task) => {
    const taskStart = Number(task.startMs);
    const taskEnd = taskStart + Number(task.durationMs);
    const perBucket = new Map();
    for (let index = 0; index < count; index += 1) {
      const sampleTime = times[index];
      if (!(sampleTime >= taskStart && sampleTime < taskEnd)) continue;
      const node = nodes.get(samples[index]);
      const frame = (node && node.callFrame) || {};
      const owner = scriptOwners instanceof Map ? scriptOwners.get(String(frame.scriptId)) : scriptOwners && scriptOwners[String(frame.scriptId)];
      const bucket = subsystemBucketForFrame(frame, owner, knownPluginIds, managedIds);
      const deltaMs = Math.max(0, Number(profile.timeDeltas[index]) || 0) / 1000;
      const row = perBucket.get(bucket) || { ms: 0, samples: 0 };
      row.ms += deltaMs;
      row.samples += 1;
      perBucket.set(bucket, row);
    }
    const ranked = [...perBucket.entries()]
      .map(([bucket, row]) => ({ bucket, ms: roundMs(row.ms), samples: row.samples }))
      .sort((a, b) => b.ms - a.ms || b.samples - a.samples || a.bucket.localeCompare(b.bucket));
    if (!ranked.length) {
      return {
        window: task.window,
        startMs: taskStart,
        durationMs: Number(task.durationMs),
        lane: task.lane !== undefined ? task.lane : null,
        shortLaneOverlap: Boolean(task.shortLaneOverlap),
        bucket: "unknown",
        bucketMs: 0,
        topBuckets: [],
      };
    }
    return {
      window: task.window,
      startMs: taskStart,
      durationMs: Number(task.durationMs),
      lane: task.lane !== undefined ? task.lane : null,
      shortLaneOverlap: Boolean(task.shortLaneOverlap),
      bucket: ranked[0].bucket,
      bucketMs: ranked[0].ms,
      topBuckets: ranked.slice(0, 3),
    };
  });
}

function longTaskStats(tasks) {
  const durations = (tasks || []).map((task) => Number(task.durationMs));
  return {
    count: durations.length,
    totalMs: roundMs(durations.reduce((sum, value) => sum + value, 0)),
    maxMs: durations.length ? roundMs(Math.max(...durations)) : 0,
  };
}

function normalizeLaneRuns(runs) {
  return (Array.isArray(runs) ? runs : [])
    .filter((run) => run && Number.isFinite(Number(run.startMs)) && Number.isFinite(Number(run.durationMs)) && Number(run.durationMs) >= 0)
    .map((run) => ({ lane: laneTraceKey(run.lane), startMs: Number(run.startMs), durationMs: Number(run.durationMs) }))
    .sort((a, b) => a.startMs - b.startMs || a.lane.localeCompare(b.lane));
}

// Intervals are open at both ends: a run that ends exactly when a Long Task
// starts (or starts exactly when it ends) does not overlap it. The owning lane
// is the qualifying run with the largest overlap; the earliest run wins a tie.
function attributeLaneLongTasks(longTasks, runs, minimumRunMs = LANE_TRACE_MIN_RUN_MS) {
  const laneRuns = normalizeLaneRuns(runs);
  return (longTasks || []).map((task) => {
    const taskStart = Number(task.startMs);
    const taskEnd = taskStart + Number(task.durationMs);
    let lane = null;
    let laneOverlapMs = 0;
    let shortRunOverlap = false;
    for (const run of laneRuns) {
      const runEnd = run.startMs + run.durationMs;
      if (!(run.startMs < taskEnd && runEnd > taskStart)) continue;
      if (run.durationMs < minimumRunMs) {
        shortRunOverlap = true;
        continue;
      }
      const overlapMs = Math.min(taskEnd, runEnd) - Math.max(taskStart, run.startMs);
      if (overlapMs > laneOverlapMs) {
        lane = run.lane;
        laneOverlapMs = overlapMs;
      }
    }
    return { window: task.window, startMs: taskStart, durationMs: Number(task.durationMs), lane, shortLaneOverlap: lane === null && shortRunOverlap };
  });
}

function sortedCounts(entries) {
  return Object.fromEntries([...entries].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function laneRunTotals(runs) {
  const lanes = new Map();
  for (const run of runs) {
    const row = lanes.get(run.lane) || { runs: 0, totalMs: 0, maxMs: 0, over50Ms: 0 };
    row.runs += 1;
    row.totalMs += run.durationMs;
    row.maxMs = Math.max(row.maxMs, run.durationMs);
    // Matches the Long Task convention: strictly over 50 ms.
    if (run.durationMs > 50) row.over50Ms += 1;
    lanes.set(run.lane, row);
  }
  return Object.fromEntries([...lanes.entries()]
    .sort((a, b) => b[1].totalMs - a[1].totalMs || a[0].localeCompare(b[0]))
    .map(([lane, row]) => [lane, { runs: row.runs, totalMs: roundMs(row.totalMs), maxMs: roundMs(row.maxMs), over50Ms: row.over50Ms }]));
}

function classifyIndexPhase(tasks, metadataCleanPerfMs) {
  const hasMilestone = metadataCleanPerfMs != null && Number.isFinite(Number(metadataCleanPerfMs));
  return (tasks || []).map((task) => ({
    ...task,
    // Long Tasks exactly at the metadata-clean timestamp are post-index, using
    // the same half-open window boundary as the idle Long Task classifier.
    indexPhase: !hasMilestone ? "unknown" : Number(task.startMs) < Number(metadataCleanPerfMs) ? "pre-index" : "post-index",
  }));
}

function indexPhaseCounts(tasks) {
  const phases = Object.fromEntries(["pre-index", "post-index", "unknown"].map((phase) => [phase, { longTaskCount: 0, byBucket: {} }]));
  for (const task of tasks || []) {
    const phase = phases[task.indexPhase] ? task.indexPhase : "unknown";
    const bucket = typeof task.bucket === "string" && task.bucket ? task.bucket : "unknown";
    phases[phase].longTaskCount += 1;
    phases[phase].byBucket[bucket] = (phases[phase].byBucket[bucket] || 0) + 1;
  }
  return Object.fromEntries(Object.entries(phases).map(([phase, row]) => [phase, { longTaskCount: row.longTaskCount, byBucket: sortedCounts(Object.entries(row.byBucket)) }]));
}

// Summarizes one scenario's lane trace for its idle window. `trace` is the
// renderer's collected state ({ status, reason, runs, windows, droppedRuns,
// coordinatorReplaced }); `longTasks` are the classified Long Tasks.
// `bucketOptions` carries the idle CPU profile for subsystem bucketing:
// { profile, profileStartPerfMs, knownPluginIds, scriptOwners, managedIds }.
function laneTraceSummary(trace, longTasks, windowId, minimumRunMs = LANE_TRACE_MIN_RUN_MS, bucketOptions = null) {
  if (minimumRunMs !== null && typeof minimumRunMs === "object" && bucketOptions === null) {
    bucketOptions = minimumRunMs;
    minimumRunMs = LANE_TRACE_MIN_RUN_MS;
  }
  if (!Number.isFinite(Number(minimumRunMs))) minimumRunMs = LANE_TRACE_MIN_RUN_MS;
  const idleTasks = (longTasks || [])
    .filter((task) => task && task.window === windowId && Number(task.durationMs) > 50 && Number.isFinite(Number(task.startMs)))
    .map((task) => ({ window: task.window, startMs: Number(task.startMs), durationMs: Number(task.durationMs) }));
  const windowBounds = (Array.isArray(trace && trace.windows) ? trace.windows : [])
    .find((window) => window && window.id === windowId && Number.isFinite(Number(window.startMs)));
  const cleanRelativeMs = bucketOptions && bucketOptions.indexMetadataCleanMs;
  const cleanPerfMs = windowBounds && cleanRelativeMs != null && Number.isFinite(Number(cleanRelativeMs))
    ? Number(windowBounds.startMs) + Number(cleanRelativeMs)
    : null;
  const phasedIdleTasks = classifyIndexPhase(idleTasks, cleanPerfMs);
  if (!trace || trace.status !== "active") {
    const reason = trace && LANE_TRACE_UNAVAILABLE_REASONS.includes(trace.reason) ? trace.reason : "not-installed";
    if (!bucketOptions || !bucketOptions.profile) {
      return { status: "unavailable", reason, window: windowId, minimumRunMs, idle: { longTasks: longTaskStats(idleTasks), indexPhases: indexPhaseCounts(phasedIdleTasks) } };
    }
    const bounds = trace && Array.isArray(trace.windows)
      ? trace.windows.find((window) => window && window.id === windowId && Number.isFinite(Number(window.startMs)) && Number.isFinite(Number(window.endMs)))
      : null;
    const unattributed = idleTasks.map((task) => ({ ...task, lane: null, shortLaneOverlap: false }));
    const bucketed = classifyIndexPhase(bucketIdleLongTasks(unattributed, bucketOptions.profile, bucketOptions.profileStartPerfMs, bucketOptions.knownPluginIds, bucketOptions.scriptOwners, bucketOptions.managedIds), cleanPerfMs);
    const byBucket = new Map();
    for (const task of bucketed) {
      const row = byBucket.get(task.bucket) || { longTasks: 0, totalMs: 0, maxMs: 0, sampledMs: 0 };
      row.longTasks += 1;
      row.totalMs += Number(task.durationMs) || 0;
      row.maxMs = Math.max(row.maxMs, Number(task.durationMs) || 0);
      row.sampledMs += Number(task.bucketMs) || 0;
      byBucket.set(task.bucket, row);
    }
    const buckets = Object.fromEntries([...byBucket.entries()]
      .sort((a, b) => b[1].longTasks - a[1].longTasks || b[1].totalMs - a[1].totalMs || a[0].localeCompare(b[0]))
      .map(([bucket, row]) => [bucket, { longTasks: row.longTasks, totalMs: roundMs(row.totalMs), maxMs: roundMs(row.maxMs), sampledMs: roundMs(row.sampledMs) }]));
    const windowStartMs = bounds ? Number(bounds.startMs) : null;
    const start = bucketOptions ? bucketOptions.profileStartPerfMs : null;
    const profileClock = start != null && Number.isFinite(Number(start)) && Number.isFinite(windowStartMs)
      ? { profileStartPerfMs: roundMs(Number(start)), windowStartMs: roundMs(windowStartMs), ...checkProfileClockAlignment(start, windowStartMs) }
      : null;
    return {
      status: "unavailable",
      reason,
      window: windowId,
      minimumRunMs,
      ...(profileClock ? { profileClock } : {}),
      idle: {
        longTasks: longTaskStats(idleTasks),
        indexPhases: indexPhaseCounts(bucketed),
        buckets,
        bucketTasks: bucketed.map((task) => ({
          startMs: roundMs(task.startMs),
          durationMs: roundMs(task.durationMs),
          lane: null,
          indexPhase: task.indexPhase,
          bucket: task.bucket,
          bucketMs: roundMs(task.bucketMs),
          topBuckets: task.topBuckets,
        })),
      },
    };
  }
  const runs = normalizeLaneRuns(trace.runs);
  const bounds = (Array.isArray(trace.windows) ? trace.windows : [])
    .find((window) => window && window.id === windowId && Number.isFinite(Number(window.startMs)) && Number.isFinite(Number(window.endMs)));
  // Lane runs use the same half-open window rule as Long Tasks.
  const idleRuns = bounds ? runs.filter((run) => run.startMs >= Number(bounds.startMs) && run.startMs < Number(bounds.endMs)) : [];
  const attributed = attributeLaneLongTasks(idleTasks, runs, minimumRunMs);
  const laneTasks = attributed.filter((task) => task.lane !== null);
  const otherTasks = attributed.filter((task) => task.lane === null);
  const byLane = new Map();
  for (const task of laneTasks) byLane.set(task.lane, (byLane.get(task.lane) || 0) + 1);
  const bucketProfile = bucketOptions && bucketOptions.profile ? bucketOptions.profile : null;
  const bucketStart = bucketOptions ? bucketOptions.profileStartPerfMs : null;
  const bucketKnown = bucketOptions ? bucketOptions.knownPluginIds : [];
  const bucketOwners = bucketOptions ? bucketOptions.scriptOwners : new Map();
  const bucketManaged = bucketOptions ? bucketOptions.managedIds : [];
  const bucketed = classifyIndexPhase(bucketIdleLongTasks(attributed, bucketProfile, bucketStart, bucketKnown, bucketOwners, bucketManaged), cleanPerfMs);
  const byBucket = new Map();
  for (const task of bucketed) {
    const row = byBucket.get(task.bucket) || { longTasks: 0, totalMs: 0, maxMs: 0, sampledMs: 0 };
    row.longTasks += 1;
    row.totalMs += Number(task.durationMs) || 0;
    row.maxMs = Math.max(row.maxMs, Number(task.durationMs) || 0);
    row.sampledMs += Number(task.bucketMs) || 0;
    byBucket.set(task.bucket, row);
  }
  const buckets = Object.fromEntries([...byBucket.entries()]
    .sort((a, b) => b[1].longTasks - a[1].longTasks || b[1].totalMs - a[1].totalMs || a[0].localeCompare(b[0]))
    .map(([bucket, row]) => [bucket, { longTasks: row.longTasks, totalMs: roundMs(row.totalMs), maxMs: roundMs(row.maxMs), sampledMs: roundMs(row.sampledMs) }]));
  const windowStartMs = bounds ? Number(bounds.startMs) : null;
  const profileClock = bucketStart != null && Number.isFinite(Number(bucketStart)) && Number.isFinite(windowStartMs)
    ? { profileStartPerfMs: roundMs(Number(bucketStart)), windowStartMs: roundMs(windowStartMs), ...checkProfileClockAlignment(bucketStart, windowStartMs) }
    : null;
  return {
    status: "active",
    reason: null,
    window: windowId,
    minimumRunMs,
    coordinatorReplaced: trace.coordinatorReplaced === true,
    droppedRuns: Math.max(0, Math.trunc(Number(trace.droppedRuns) || 0)),
    tracedRuns: runs.length,
    ...(profileClock ? { profileClock } : {}),
    idle: {
      longTasks: longTaskStats(idleTasks),
      indexPhases: indexPhaseCounts(bucketed),
      laneAttributed: { ...longTaskStats(laneTasks), byLane: sortedCounts(byLane.entries()) },
      unattributed: { ...longTaskStats(otherTasks), shortLaneOverlapCount: otherTasks.filter((task) => task.shortLaneOverlap).length },
      laneRunCount: idleRuns.length,
      lanes: laneRunTotals(idleRuns),
      buckets,
      bucketTasks: bucketed.map((task) => ({
        startMs: roundMs(task.startMs),
        durationMs: roundMs(task.durationMs),
        lane: task.lane,
        indexPhase: task.indexPhase,
        bucket: task.bucket,
        bucketMs: roundMs(task.bucketMs),
        topBuckets: task.topBuckets,
      })),
    },
  };
}

function sanitizeReport(value, roots = []) {
  const replacements = (roots || []).filter((root) => typeof root === "string" && root).map((root) => [root, "<private>"]);
  function visit(item) {
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === "object") {
      const out = {};
      for (const [key, child] of Object.entries(item)) {
        const privacyFlag = /(?:Included|Found|Unchanged)$/u.test(key);
        if (!privacyFlag && /(?:noteText|noteName|noteContent|notePath|absolutePath|privatePath|fileName|rawProfile|screenshot|scriptSource|stack|^errors?$|errorMessage|errorStack|^message$)/iu.test(key)) continue;
        out[key] = visit(child);
      }
      return out;
    }
    if (typeof item !== "string") return item;
    let text = item;
    for (const [root] of replacements) {
      if (text === root || text.startsWith(root + path.sep)) return "<private-path>";
    }
    for (const [root, replacement] of replacements) text = text.split(root).join(replacement);
    if (/^(?:\/|[A-Z]:\\|\\\\)/u.test(text)) return "<private-path>";
    return text;
  }
  return visit(value);
}

function hookLifecycleAccounting(events) {
  const records = new Map();
  for (const event of events || []) {
    if (!event || typeof event.id !== "string") continue;
    const current = records.get(event.id) || { owner: event.owner || "unknown", kind: event.kind || "unknown", registrations: 0, active: false };
    if (event.action === "register") {
      current.registrations += 1;
      current.active = true;
    } else if (event.action === "unregister" || event.action === "disconnect" || event.action === "destroy") {
      current.active = false;
    }
    records.set(event.id, current);
  }
  const summary = {};
  for (const record of records.values()) {
    const owner = summary[record.owner] || (summary[record.owner] = {});
    const kind = owner[record.kind] || (owner[record.kind] = { registrations: 0, active: 0 });
    kind.registrations += record.registrations;
    if (record.active) kind.active += 1;
  }
  return summary;
}

function incompleteInstrumentation(coverage) {
  const names = ["domListeners", "obsidianEvents", "observers", "editorExtensions", "viewPluginFactory", "longTasks"];
  return names.filter((name) => !coverage || coverage[name] !== true);
}

// Complete-index eligibility is based on affirmative runtime API evidence.
// A null legacy milestone cannot distinguish readiness before sampling from a
// missing signal, so it never qualifies a sample on its own.
function assessCompleteIndexReadiness(indexSignals, idleWindowActualMs, settleRequirementMs = INDEX_SETTLE_REQUIREMENT_MS) {
  const signals = indexSignals && typeof indexSignals === "object" ? indexSignals : {};
  const required = ["metadataCache", ...(signals.dataviewIndex && signals.dataviewIndex.required === true ? ["dataviewIndex"] : [])];
  const reasons = [];
  if (signals.windowObserved !== true) reasons.push("idle-window-boundaries-unavailable");
  let latestReadyMs = 0;
  for (const name of required) {
    const signal = signals[name];
    if (!signal || (signal.status !== "ready-before-window" && signal.status !== "ready-in-window")) {
      reasons.push(`${name}-not-proven-ready`);
      continue;
    }
    if (signal.status === "ready-in-window") {
      if (!Number.isFinite(signal.readyInWindowMs) || signal.readyInWindowMs < 0) reasons.push(`${name}-transition-time-unavailable`);
      else latestReadyMs = Math.max(latestReadyMs, signal.readyInWindowMs);
    }
  }
  const actual = Number(idleWindowActualMs);
  const settleMs = Number.isFinite(actual) && actual >= 0 && reasons.length === 0
    ? Number(Math.max(0, actual - latestReadyMs).toFixed(3))
    : null;
  if (settleMs === null) reasons.push("settling-interval-unavailable");
  else if (settleMs < settleRequirementMs) reasons.push("insufficient-settling-interval");
  return {
    completeIndexEligible: reasons.length === 0,
    settleMs,
    settleRequirementMs,
    requiredSignals: required,
    reasons,
  };
}

function hashFiles(root, predicate = () => true) {
  const hash = crypto.createHash("sha256");
  const files = walkRegularFiles(root).filter((file) => predicate(file.relative)).sort((a, b) => a.relative.localeCompare(b.relative));
  for (const file of files) {
    hash.update(file.relative.replaceAll(path.sep, "/"));
    hash.update("\0");
    hash.update(fs.readFileSync(file.path));
    hash.update("\0");
  }
  return { sha256: hash.digest("hex"), fileCount: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0) };
}

function fixtureSummary(vaultRoot) {
  const files = walkRegularFiles(vaultRoot).filter((file) => /\.md$/iu.test(file.relative));
  const fingerprint = hashFiles(vaultRoot, (relative) => /\.md$/iu.test(relative));
  let taskRows = 0;
  let ledgerSections = 0;
  for (const file of files) {
    const text = fs.readFileSync(file.path, "utf8");
    taskRows += (text.match(/^\s*- \[[ xX]\]/gmu) || []).length;
    ledgerSections += (text.match(/^##? .*?(?:Ledger|Events|Pomodoros)/gimu) || []).length;
  }
  return { markdownFiles: files.length, taskRows, ledgerSections, markdownBytes: fingerprint.bytes, fingerprint: fingerprint.sha256 };
}

function probeTaskLine(index) {
  return `- [ ] #task #gtd #pre ${PROBE_MARKER} ${index} ^bobperf-probe-${index}`;
}

function closeTaskLine() {
  return `- [ ] #task ${CLOSE_MARKER} ^bobperf-close`;
}

function dependencySourceLine() {
  return `- [ ] #task ${DEPENDENCY_SOURCE_MARKER} ^${DEPENDENCY_SOURCE_BLOCK}`;
}

function dependencyTargetLine() {
  return `- [ ] #task ${DEPENDENCY_TARGET_MARKER} ^${DEPENDENCY_TARGET_BLOCK}`;
}

function findTasksPluginSource(overrideDir) {
  const configured = overrideDir || process.env.BOB_OBSIDIAN_PERF_TASKS_PLUGIN_DIR;
  const candidates = configured
    ? [path.resolve(configured)]
    : [path.join(os.homedir(), "bob", ".obsidian", "plugins", TASKS_PLUGIN_ID)];
  for (const candidate of candidates) {
    if (isRegularFileNoFollow(path.join(candidate, "main.js")) && isRegularFileNoFollow(path.join(candidate, "manifest.json"))) {
      return candidate;
    }
  }
  return null;
}

function installTasksPlugin(vaultRoot, overrideDir) {
  const source = findTasksPluginSource(overrideDir);
  if (!source) return false;
  const targetDir = path.join(vaultRoot, ".obsidian", "plugins", TASKS_PLUGIN_ID);
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    const sourceFile = path.join(source, name);
    if (isRegularFileNoFollow(sourceFile)) copyFileRegular(sourceFile, path.join(targetDir, name));
  }
  fs.writeFileSync(path.join(targetDir, "data.json"), JSON.stringify(TASKS_FIXTURE_DATA, null, 2), { mode: 0o600 });
  return fs.existsSync(path.join(targetDir, "main.js")) && fs.existsSync(path.join(targetDir, "manifest.json"));
}

function findVimrcSupportPluginSource(overrideDir) {
  const configured = overrideDir || process.env.BOB_OBSIDIAN_PERF_VIMRC_PLUGIN_DIR;
  const candidates = configured
    ? [path.resolve(configured)]
    : [path.join(os.homedir(), "bob", ".obsidian", "plugins", VIMRC_SUPPORT_PLUGIN_ID)];
  for (const candidate of candidates) {
    if (isRegularFileNoFollow(path.join(candidate, "main.js")) && isRegularFileNoFollow(path.join(candidate, "manifest.json"))) {
      return candidate;
    }
  }
  return null;
}

function installVimrcSupportPlugin(vaultRoot, overrideDir) {
  const source = findVimrcSupportPluginSource(overrideDir);
  if (!source) return false;
  const targetDir = path.join(vaultRoot, ".obsidian", "plugins", VIMRC_SUPPORT_PLUGIN_ID);
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  let copiedMain = false;
  for (const name of ["manifest.json", "main.js", "styles.css"]) {
    const copied = copyFileRegular(path.join(source, name), path.join(targetDir, name));
    if (name === "main.js") copiedMain = copied;
  }
  if (!copiedMain) return false;
  fs.writeFileSync(path.join(targetDir, "data.json"), JSON.stringify({
    vimrcFileName: "obsidian_vimrc.md",
    displayChord: false,
    displayVimMode: false,
    fixedNormalModeLayout: false,
    capturedKeyboardMap: {},
    supportJsCommands: false,
  }, null, 2), { mode: 0o600 });
  return true;
}

function writeSyntheticVault(vaultRoot, managedPlugins = [], options = {}) {
  fs.mkdirSync(vaultRoot, { recursive: true, mode: 0o700 });
  const date = new Date();
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const dailyPath = `${year}/${year}${month}${day}.md`;
  const tasks = [...Array.from({ length: 6 }, (_, index) => probeTaskLine(index + 1)), closeTaskLine(), dependencySourceLine()];
  const content = ["---", "parent: profiler-other.md", "---", "", `# ${year}-${month}-${day}`, "", "## Tasks", ...tasks, "", "Bob profiler typing anchor.", "", "## Events", "", "## Pomodoros", "", "## Notes", "Synthetic profiler fixture.", ""].join("\n");
  const daily = path.join(vaultRoot, dailyPath);
  fs.mkdirSync(path.dirname(daily), { recursive: true });
  fs.writeFileSync(daily, content, { mode: 0o600 });
  fs.writeFileSync(path.join(vaultRoot, "profiler-other.md"), ["---", "parent: profiler-other.md", "---", "", "# Profiler switch target", "", dependencyTargetLine(), ""].join("\n"), { mode: 0o600 });
  const config = path.join(vaultRoot, ".obsidian");
  fs.mkdirSync(config, { recursive: true, mode: 0o700 });
  const tasksPlugin = installTasksPlugin(vaultRoot, options.tasksPluginDir);
  const vimrcPlugin = installVimrcSupportPlugin(vaultRoot, options.vimrcPluginDir);
  const enabled = [...managedPlugins.map((plugin) => plugin.id), ...(tasksPlugin ? [TASKS_PLUGIN_ID] : []), ...(vimrcPlugin ? [VIMRC_SUPPORT_PLUGIN_ID] : [])].sort();
  if (vimrcPlugin) fs.writeFileSync(path.join(vaultRoot, "obsidian_vimrc.md"), SYNTHETIC_VIMRC, { mode: 0o600 });
  fs.writeFileSync(path.join(config, "community-plugins.json"), JSON.stringify(enabled, null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(config, "core-plugins.json"), JSON.stringify(["command-palette", "daily-notes", "file-explorer", "switcher"], null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(config, "app.json"), JSON.stringify({ livePreview: true, vimMode: true }, null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(config, "hotkeys.json"), JSON.stringify({
    "bob-navigation-hotkeys:jump-to-next-due-task": [{ modifiers: ["Mod", "Alt"], key: "J" }],
    "bob-navigation-hotkeys:edit-task-dependencies": [{ modifiers: ["Ctrl", "Shift"], key: "D" }],
    "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }],
  }, null, 2), { mode: 0o600 });
  return { dailyPath, otherPath: "profiler-other.md", taskCount: tasks.length, tasksPlugin, vimrcPlugin };
}

module.exports = {
  AUTO_SYNC_PLUGIN_IDS,
  CORE_CONFIG_FILES,
  CLOSE_MARKER,
  DEPENDENCY_SOURCE_BLOCK,
  DEPENDENCY_SOURCE_MARKER,
  SCRATCH_BOB_CONFIG,
  SCRATCH_GESTURE_BOB_CONFIG,
  DEPENDENCY_TARGET_BLOCK,
  DEPENDENCY_TARGET_MARKER,
  LANE_TRACE_MIN_RUN_MS,
  LANE_TRACE_UNAVAILABLE_REASONS,
  PROBE_MARKER,
  RETIRED_BOB_PLUGIN_IDS,
  SCENARIO_NAMES,
  TASKS_PLUGIN_ID,
  VIMRC_SUPPORT_PLUGIN_ID,
  assertContained,
  attributeCpuProfile,
  attributeLaneLongTasks,
  bucketIdleLongTasks,
  checkProfileClockAlignment,
  configureScenario,
  classifyLongTasks,
  copyMarkdownTree,
  copyObsidianConfig,
  findTasksPluginSource,
  fixtureSummary,
  hookLifecycleAccounting,
  hashFiles,
  incompleteInstrumentation,
  installManagedPlugins,
  installTasksPlugin,
  findVimrcSupportPluginSource,
  installVimrcSupportPlugin,
  isManagedSubsystemOwner,
  laneTraceKey,
  laneTraceSummary,
  missingExpectedPlugins,
  normalizeScriptUrl,
  percentileSummary,
  profileSampleTimes,
  closeTaskLine,
  dependencySourceLine,
  dependencyTargetLine,
  probeTaskLine,
  readEnabledPluginIds,
  rewritePathValues,
  sanitizeReport,
  sanitizeSubsystemFunction,
  sanitizeSubsystemOwner,
  scriptOwnersFromParsed,
  subsystemBucketForFrame,
  subsystemOwnerForFrame,
  walkRegularFiles,
  writeSyntheticVault,
  PROFILE_CLOCK_ALIGNMENT_TOLERANCE_MS,
  INDEX_SETTLE_REQUIREMENT_MS,
  assessCompleteIndexReadiness,
  SUBSYSTEM_ANONYMOUS,
  SUBSYSTEM_FUNCTION_PATTERN,
  SUBSYSTEM_MANAGED_EXTRA_IDS,
  SUBSYSTEM_OWNER_PATTERN,
};
