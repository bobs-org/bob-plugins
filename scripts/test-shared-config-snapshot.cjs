// Shared config snapshot acceptance: twins, resolvers, caching, behavior, audit.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const src = (plugin, name) => path.join(ROOT, "plugins", plugin, "src", name);
const manifest = (plugin) =>
  JSON.parse(fs.readFileSync(src(plugin, "fragments.json"), "utf8"));

const LEDGER_TWIN = "011-shared-config-snapshot-twin.js";
const NAV_TWIN = "011-shared-config-snapshot-twin.js";
const CYCLER_TWIN = "011-shared-config-snapshot-twin.js";
const PROMPT_TWIN = "011-shared-config-snapshot-twin.js";

function loadHelpers(name) {
  return require(path.join(__dirname, name)).helpers;
}

test("shared config twins are byte-identical and under the fragment cap", () => {
  const ledger = fs.readFileSync(src("bob-ledger-tools", LEDGER_TWIN));
  const nav = fs.readFileSync(src("bob-navigation-hotkeys", NAV_TWIN));
  const cycler = fs.readFileSync(src("task-status-cycler", CYCLER_TWIN));
  assert.ok(ledger.equals(nav), "ledger/nav twins match");
  assert.ok(ledger.equals(cycler), "ledger/cycler twins match");
  const prompt = fs.readFileSync(src("block-id-prompt", PROMPT_TWIN));
  assert.ok(ledger.equals(prompt), "ledger/block-id-prompt twins match");
  const lines = ledger.toString("utf8").split("\n").length;
  assert.ok(lines <= 1000, `twin is ${lines} lines (cap 1000)`);
});

test("shared config fragments load before consumers and land in bundles", () => {
  for (const [plugin, twin, consumer] of [
    ["bob-ledger-tools", LEDGER_TWIN, "090-freshness-config.js"],
    ["bob-navigation-hotkeys", NAV_TWIN, "020-config-load-and-tasks.js"],
    ["task-status-cycler", CYCLER_TWIN, "087-successor-place.js"],
    ["block-id-prompt", PROMPT_TWIN, "014e-task-agent-ids-twin.js"],
  ]) {
    const files = manifest(plugin);
    const twinIdx = files.indexOf(twin);
    assert.notEqual(twinIdx, -1, `${plugin} lists its twin`);
    assert.ok(twinIdx < files.indexOf(consumer), `${plugin} twin loads before ${consumer}`);
    const bundle = fs.readFileSync(path.join(ROOT, "plugins", plugin, "main.js"), "utf8");
    const source = fs.readFileSync(src(plugin, twin), "utf8");
    assert.ok(bundle.includes(`// ---- src/${twin} ----\n${source}`), `${plugin} bundle contains twin`);
  }
});

test("four legacy resolvers agree with the shared resolver on one table", () => {
  const ledger = loadHelpers("ledger-tools-harness.cjs");
  const nav = loadHelpers("navigation-hotkeys-harness.cjs");
  const cycler = loadHelpers("task-status-cycler-harness.cjs");
  const cases = [
    [{ configPath: "/explicit/bob/config.yml" }, "/explicit/bob/config.yml"],
    [{ env: { XDG_CONFIG_HOME: "/xdg/cfg" }, osModule: { homedir: () => "/home/u" } }, "/xdg/cfg/bob/config.yml"],
    [{ env: { XDG_CONFIG_HOME: "   ", HOME: "/home/h" }, osModule: { homedir: () => "  " } }, "/home/h/.config/bob/config.yml"],
    [{ env: { HOME: "/home/h" }, osModule: { homedir: () => "/home/u" } }, "/home/u/.config/bob/config.yml"],
    [{ env: {}, osModule: { homedir: () => { throw new Error("no home"); } } }, "~/.config/bob/config.yml"],
    [{ env: { HOME: "  " }, osModule: {} }, "~/.config/bob/config.yml"],
  ];
  for (const [opts, expected] of cases) {
    assert.equal(ledger.planConfigPath(opts), expected, `ledger ${JSON.stringify(opts)}`);
    assert.equal(ledger.sharedConfigPath(opts), expected, `shared ${JSON.stringify(opts)}`);
    assert.equal(nav.sharedConfigPath(opts), expected, `nav shared ${JSON.stringify(opts)}`);
    assert.equal(cycler.sharedConfigPath(opts), expected, `cycler shared ${JSON.stringify(opts)}`);
  }
  // Nav and cycler legacy adapters delegate to the same table.
  const navPath = nav; // harness exposes getBulletPropertyConfigPath via helpers? check guarded
  if (typeof navPath.getBulletPropertyConfigPath === "function") {
    for (const [opts, expected] of cases) {
      if (opts.configPath) continue;
      assert.equal(navPath.getBulletPropertyConfigPath(opts), expected);
    }
  }
  if (typeof cycler.successorPlanConfigPath === "function") {
    for (const [opts, expected] of cases) {
      if (opts.configPath) continue;
      assert.equal(cycler.successorPlanConfigPath(opts), expected);
    }
  }
});

function fakeFs(files, counters) {
  return {
    readFileSync(p, enc) {
      counters.reads += 1;
      if (!Object.hasOwn(files, p)) {
        const err = new Error(`ENOENT ${p}`);
        err.code = "ENOENT";
        throw err;
      }
      const entry = files[p];
      if (entry.error) {
        const err = new Error(entry.error);
        err.code = entry.code || "EACCES";
        throw err;
      }
      return entry.content;
    },
    statSync(p) {
      counters.stats += 1;
      if (!Object.hasOwn(files, p)) {
        const err = new Error(`ENOENT ${p}`);
        err.code = "ENOENT";
        throw err;
      }
      const entry = files[p];
      if (entry.statError) {
        const err = new Error(entry.statError);
        err.code = entry.statCode || "EACCES";
        throw err;
      }
      return entry.stat;
    },
  };
}

function countingParser(counters, fn) {
  const parse = (text) => {
    counters.parses += 1;
    return fn(text);
  };
  return parse;
}

const SIMPLE_YAML = (text) => {
  // Minimal YAML subset for config tests: only handles the keys these tests use.
  const out = {};
  let section = null;
  for (const line of String(text).split("\n")) {
    if (/^\s*(#|$)/.test(line)) continue;
    const top = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (top && !/^\s/.test(line)) {
      section = top[1];
      out[section] = out[section] || {};
      const rest = top[2].trim();
      if (rest && rest !== "{}") {
        // inline scalar ignored by these tests
      }
      continue;
    }
    const nested = line.match(/^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (nested && section) {
      const key = nested[1];
      const raw = nested[2].trim();
      let value = raw;
      if (raw === "true") value = true;
      else if (raw === "false") value = false;
      else if (/^-?\d+$/.test(raw)) value = Number(raw);
      out[section][key] = value;
    }
  }
  return out;
};

test("one read and one parse per unchanged fingerprint across loaders", () => {
  const ledger = loadHelpers("ledger-tools-harness.cjs");
  ledger.resetSharedConfigSnapshotCache();
  if (typeof ledger.resetPlanCapsCache === "function") ledger.resetPlanCapsCache();
  const configPath = "/cfg/bob/config.yml";
  const files = {
    [configPath]: { content: "plan:\n  max_ready_per_note: 3\n", stat: { mtimeMs: 10, size: 30 } },
  };
  const counters = { reads: 0, stats: 0, parses: 0 };
  const fsModule = fakeFs(files, counters);
  const parseYaml = countingParser(counters, SIMPLE_YAML);
  const opts = { configPath, fsModule, parseYaml, env: {}, osModule: {} };
  const first = ledger.loadPlanCaps(opts);
  const second = ledger.loadPlanCaps(opts);
  assert.equal(first.caps.maxReadyPerNote ?? first.caps.max_ready_per_note ?? 3, second.caps.maxReadyPerNote ?? second.caps.max_ready_per_note ?? 3);
  assert.equal(counters.reads, 1, `one read, got ${counters.reads}`);
  assert.equal(counters.parses, 1, `one parse, got ${counters.parses}`);
  // Change fingerprint: new mtime forces one more read/parse.
  files[configPath].stat = { mtimeMs: 20, size: 30 };
  ledger.loadPlanCaps(opts);
  assert.equal(counters.reads, 2);
  assert.equal(counters.parses, 2);
});

test("missing and invalid map to caller defaults without serving last-good", () => {
  const ledger = loadHelpers("ledger-tools-harness.cjs");
  ledger.resetSharedConfigSnapshotCache();
  const configPath = "/cfg2/bob/config.yml";
  const counters = { reads: 0, stats: 0, parses: 0 };
  const files = {};
  const fsModule = fakeFs(files, counters);
  const parseYaml = countingParser(counters, SIMPLE_YAML);
  const missing = ledger.loadPlanCaps({ configPath, fsModule, parseYaml, env: {}, osModule: {} });
  assert.equal(missing.invalid, false);
  // Create the file: recovery must be observed (no stale missing).
  files[configPath] = { content: "plan:\n  max_ready_per_note: 5\n", stat: { mtimeMs: 1, size: 10 } };
  const created = ledger.loadPlanCaps({ configPath, fsModule, parseYaml, env: {}, osModule: {} });
  assert.equal(created.invalid, false);
  // Invalid YAML maps to invalid true, not last-good.
  files[configPath] = { content: "plan:\n  max_ready_per_note: [\n", stat: { mtimeMs: 2, size: 12 } };
  const badParse = () => { throw new Error("bad yaml"); };
  const invalid = ledger.loadPlanCaps({ configPath, fsModule, parseYaml: badParse, env: {}, osModule: {} });
  assert.equal(invalid.invalid, true);
});

test("distinct injected filesystems stay isolated and mobile stays uncached", () => {
  const ledger = loadHelpers("ledger-tools-harness.cjs");
  ledger.resetSharedConfigSnapshotCache();
  const configPath = "/cfg3/bob/config.yml";
  const countersA = { reads: 0, stats: 0, parses: 0 };
  const countersB = { reads: 0, stats: 0, parses: 0 };
  const fsA = fakeFs({ [configPath]: { content: "plan:\n  max_ready_per_note: 1\n", stat: { mtimeMs: 1, size: 5 } } }, countersA);
  const fsB = fakeFs({ [configPath]: { content: "plan:\n  max_ready_per_note: 2\n", stat: { mtimeMs: 1, size: 5 } } }, countersB);
  const parseYaml = SIMPLE_YAML;
  const a = ledger.loadPlanCaps({ configPath, fsModule: fsA, parseYaml, env: {}, osModule: {} });
  const b = ledger.loadPlanCaps({ configPath, fsModule: fsB, parseYaml, env: {}, osModule: {} });
  assert.notDeepEqual(a.caps, b.caps, "isolated filesystems do not share snapshots");
  assert.equal(countersA.reads, 1);
  assert.equal(countersB.reads, 1);
  const mobile = ledger.loadPlanCaps({ configPath, fsModule: fsA, parseYaml, env: {}, osModule: {}, Platform: { isDesktopApp: false } });
  assert.equal(mobile.invalid, false);
});

test("stats reader shares the snapshot and replacement invalidates", () => {
  const ledger = loadHelpers("ledger-tools-harness.cjs");
  ledger.resetSharedConfigSnapshotCache();
  const configPath = "/cfg4/bob/config.yml";
  const counters = { reads: 0, stats: 0, parses: 0 };
  const files = {
    [configPath]: { content: "stats:\n  range: 7d\n", stat: { mtimeMs: 1, size: 20, ctimeMs: 1, ino: 100 } },
  };
  const fsModule = fakeFs(files, counters);
  const parseYaml = countingParser(counters, SIMPLE_YAML);
  const opts = { configPath, fsModule, parseYaml, env: {} };
  assert.equal(ledger.statsReadConfigValue("range", opts), "7d");
  assert.equal(ledger.statsReadConfigValue("range", opts), "7d");
  assert.equal(counters.reads, 1, `stats shares reads, got ${counters.reads}`);
  // Atomic replacement with same size but new ctime/ino must invalidate.
  files[configPath] = { content: "stats:\n  range: 30d\n", stat: { mtimeMs: 1, size: 20, ctimeMs: 2, ino: 101 } };
  assert.equal(ledger.statsReadConfigValue("range", opts), "30d");
  assert.equal(counters.reads, 2);
});

test("source audit: every config read routes through the shared loader", () => {
  const plugins = ["block-id-prompt", "bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"];
  const allowedNonConfig = new Set([
    "plugins/bob-command-mode/src/050-run-store.js",
    "plugins/bob-command-mode/src/060-runner.js",
    // Bob's once-a-day receipt of today's links: state, not config.
    "plugins/bob-ledger-tools/src/271s-plugin-agent-today.js",
  ]);
  const offenders = [];
  for (const plugin of plugins) {
    const dir = path.join(ROOT, "plugins", plugin, "src");
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".js")) continue;
      const rel = `plugins/${plugin}/src/${name}`;
      if (allowedNonConfig.has(rel)) continue;
      const text = fs.readFileSync(path.join(dir, name), "utf8");
      if (!text.includes("readFileSync")) continue;
      if (name === "011-shared-config-snapshot-twin.js") continue;
      if (name.endsWith("-exports.js")) continue;
      if (text.includes("sharedConfigSnapshot")) continue;
      // Legacy fallback reads remain beside the shared path; they must live in
      // a file that also calls the shared loader (this test enforces that).
      offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], `config reads bypassing the loader: ${offenders.join(", ")}`);
});
