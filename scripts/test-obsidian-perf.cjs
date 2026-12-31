"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const perf = require("./obsidian-perf.cjs");
const support = require("./obsidian-perf-support.cjs");
const smoke = require("./test-obsidian-perf-smoke.cjs");
const { earlyInjectionScript, indexMilestoneCollectScript, indexMilestoneInstallScript } = require("./obsidian-perf-instrumentation.cjs");

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "obsidian-perf-test-"));
}

test("copy filters Markdown, rejects symlinks, and preserves private path containment", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "private", "vault");
  const outside = path.join(root, "outside.md");
  fs.mkdirSync(path.join(source, "notes"), { recursive: true });
  fs.mkdirSync(path.join(source, "old_lib"), { recursive: true });
  fs.mkdirSync(path.join(source, ".git"), { recursive: true });
  fs.mkdirSync(path.join(source, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(source, "notes", "daily.md"), "private sentinel note body\n");
  fs.writeFileSync(path.join(source, "old_lib", "old.md"), "old");
  fs.writeFileSync(path.join(source, ".git", "ignored.md"), "git");
  fs.writeFileSync(path.join(source, "notes", "attachment.pdf"), "%PDF-1.4");
  fs.writeFileSync(path.join(source, ".obsidian", "config.md"), "not a vault note");
  fs.writeFileSync(outside, "outside");
  try { fs.symlinkSync(outside, path.join(source, "notes", "linked.md")); } catch { t.skip("symlinks are unavailable in this test environment"); }

  const copied = support.copyMarkdownTree(source, target);
  assert.deepEqual(copied.map((file) => file.relative), [path.join("notes", "daily.md")]);
  assert.equal(fs.existsSync(path.join(target, "notes", "linked.md")), false);
  assert.equal(fs.existsSync(path.join(target, "notes", "attachment.pdf")), false);
  assert.equal(fs.existsSync(path.join(target, "old_lib", "old.md")), false);
  assert.equal(fs.existsSync(path.join(target, ".git", "ignored.md")), false);
  assert.equal(fs.existsSync(path.join(target, ".obsidian", "config.md")), false);
  assert.equal(fs.statSync(target).mode & 0o777, 0o700);
  assert.notEqual(fs.statSync(path.join(source, "notes", "daily.md")).ino, fs.statSync(path.join(target, "notes", "daily.md")).ino);
  assert.equal(support.assertContained(target, path.join(target, "notes", "daily.md")), path.join(target, "notes", "daily.md"));
  assert.throws(() => support.assertContained(target, path.join(root, "outside.md")), /escapes private root/u);
});

test("Obsidian config copies only enabled plugins and rewrites source vault paths", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  const plugin = path.join(source, ".obsidian", "plugins", "third-party");
  fs.mkdirSync(plugin, { recursive: true });
  fs.mkdirSync(path.join(source, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(source, ".obsidian", "community-plugins.json"), JSON.stringify(["third-party", "obsidian-git"]));
  fs.writeFileSync(path.join(source, ".obsidian", "core-plugins.json"), JSON.stringify(["daily-notes", "sync"]));
  const sourceHotkeys = {
    "switcher:open": [],
    "task-status-cycler:cycle-task-status-forward": [{ modifiers: ["Alt"], key: "]" }],
    "bob-navigation-hotkeys:delete-current-file": [{ modifiers: ["Ctrl", "Shift"], key: "D" }],
  };
  fs.writeFileSync(path.join(source, ".obsidian", "hotkeys.json"), JSON.stringify(sourceHotkeys));
  fs.writeFileSync(path.join(source, ".obsidian", "app.json"), JSON.stringify({ path: `${source}/notes/daily.md` }));
  fs.writeFileSync(path.join(plugin, "manifest.json"), JSON.stringify({ id: "third-party", version: "1.2.3" }));
  fs.writeFileSync(path.join(plugin, "main.js"), "module.exports = true;\n");
  fs.writeFileSync(path.join(plugin, "data.json"), JSON.stringify({ vault: `${source}/notes/daily.md` }));
  fs.writeFileSync(path.join(plugin, "unused.lock"), "lock");

  const result = support.copyObsidianConfig(source, target);
  assert.deepEqual(result.sourceEnabled, ["obsidian-git", "third-party"]);
  assert.deepEqual(result.enabledAfterSuppressions, ["third-party"]);
  assert.deepEqual(result.suppressions.corePlugins, ["sync"]);
  assert.deepEqual(result.suppressions.communityPlugins, ["obsidian-git"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "hotkeys.json"), "utf8")), {
    ...sourceHotkeys,
    "switcher:open": [{ modifiers: ["Ctrl"], key: "O" }],
    "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }],
    "bob-navigation-hotkeys:delete-current-file": [],
    "bob-navigation-hotkeys:edit-task-dependencies": [{ modifiers: ["Ctrl", "Shift"], key: "D" }],
  });
  assert.deepEqual(result.fixtureOverrides, {
    corePlugins: { switcher: { enabled: true, added: true } },
    hotkeys: {
      "switcher:open": [{ modifiers: ["Ctrl"], key: "O" }],
      "task-status-cycler:toggle-task-open-done": [{ modifiers: ["Ctrl"], key: "Enter" }],
      "bob-navigation-hotkeys:delete-current-file": [],
      "bob-navigation-hotkeys:edit-task-dependencies": [{ modifiers: ["Ctrl", "Shift"], key: "D" }],
    },
    bobConfig: { properties: [{ name: "dependsOn", values: "local_task_id" }] },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(source, ".obsidian", "hotkeys.json"), "utf8")), sourceHotkeys);
  const targetCorePlugins = JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "core-plugins.json"), "utf8"));
  assert.equal(targetCorePlugins.includes("sync"), false);
  assert.equal(targetCorePlugins.includes("switcher"), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "community-plugins.json"), "utf8")), ["third-party"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "app.json"), "utf8")).path, `${target}/notes/daily.md`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "plugins", "third-party", "data.json"), "utf8")).vault, `${target}/notes/daily.md`);
  assert.equal(fs.existsSync(path.join(target, ".obsidian", "plugins", "third-party", "unused.lock")), false);
});

test("background snapshots preserve core plugin and hotkey settings without gesture fixtures", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  fs.mkdirSync(path.join(source, ".obsidian"), { recursive: true });
  const corePlugins = ["daily-notes"];
  const hotkeys = { "switcher:open": [{ modifiers: ["Alt"], key: "O" }] };
  fs.writeFileSync(path.join(source, ".obsidian", "core-plugins.json"), JSON.stringify(corePlugins));
  fs.writeFileSync(path.join(source, ".obsidian", "hotkeys.json"), JSON.stringify(hotkeys));

  const copied = support.copyObsidianConfig(source, target, { gestureFixtures: false });

  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "core-plugins.json"), "utf8")), corePlugins);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "hotkeys.json"), "utf8")), hotkeys);
  assert.deepEqual(copied.fixtureOverrides, { corePlugins: {}, hotkeys: {}, bobConfig: {} });
  assert.deepEqual(copied.suppressions.corePlugins, []);
});

test("Obsidian config enables the required Switcher core plugin when its config is absent", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  const target = path.join(root, "target");
  fs.mkdirSync(path.join(source, ".obsidian"), { recursive: true });

  const result = support.copyObsidianConfig(source, target);

  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, ".obsidian", "core-plugins.json"), "utf8")), ["switcher"]);
  assert.deepEqual(result.fixtureOverrides.corePlugins, { switcher: { enabled: true, added: true } });
});

test("managed build installation replaces runtime files and preserves per-vault plugin settings", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = path.join(root, "vault");
  const source = path.join(root, "repo", "plugins", "bob-test");
  const target = path.join(vault, ".obsidian", "plugins", "bob-test");
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(source, "manifest.json"), JSON.stringify({ id: "bob-test", version: "2.0.0" }));
  fs.writeFileSync(path.join(source, "main.js"), "new managed build\n");
  fs.writeFileSync(path.join(target, "manifest.json"), JSON.stringify({ id: "bob-test", version: "1.0.0" }));
  fs.writeFileSync(path.join(target, "main.js"), "old managed build\n");
  fs.writeFileSync(path.join(target, "styles.css"), "old styles\n");
  fs.writeFileSync(path.join(target, "data.json"), JSON.stringify({ userSetting: "keep", enabled: false }));

  const installed = support.installManagedPlugins(vault, path.join(root, "repo"), [{ id: "bob-test", version: "2.0.0" }]);
  assert.deepEqual(installed, [{ id: "bob-test", version: "2.0.0" }]);
  assert.equal(fs.readFileSync(path.join(target, "main.js"), "utf8"), "new managed build\n");
  assert.equal(fs.existsSync(path.join(target, "styles.css")), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, "data.json"), "utf8")), { userSetting: "keep", enabled: false });
});

test("the retired plugin set comes from retired-plugins.json", () => {
  const entries = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "retired-plugins.json"), "utf8"));
  const expected = [...new Set(entries.map((entry) => entry.id))].sort();
  assert.deepEqual(support.RETIRED_BOB_PLUGIN_IDS, expected);
  assert.equal(expected.includes("bob-copy-chips"), true);
});

test("frozen input pins its date and Dataview settings across scenario copies", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  fs.mkdirSync(path.join(source, ".obsidian", "plugins", "third-party"), { recursive: true });
  fs.writeFileSync(path.join(source, ".obsidian", "community-plugins.json"), JSON.stringify(["third-party"]));
  fs.writeFileSync(path.join(source, ".obsidian", "app.json"), JSON.stringify({ prettyRenderInlineFieldsInLivePreview: false, customSetting: "keep" }));
  fs.writeFileSync(path.join(source, ".obsidian", "plugins", "third-party", "data.json"), JSON.stringify({ vault: source, customSetting: "keep" }));
  fs.mkdirSync(path.join(source, "2026"), { recursive: true });
  fs.writeFileSync(path.join(source, "2026", "20261130.md"), "# 2026-11-30\n\n## Tasks\n\n");

  const frozen = perf.prepareFrozenInput(source, path.join(root, "owned"), "2026-11-30");
  assert.equal(frozen.notes.effectiveDay, "2026-11-30");
  assert.equal(frozen.notes.sourceDailyNoteFound, true);
  assert.equal(frozen.notes.rowsAdded, 7);
  assert.equal(frozen.notes.otherNoteAdded, true);
  const config = JSON.parse(fs.readFileSync(path.join(frozen.vault, ".obsidian", "app.json"), "utf8"));
  assert.equal(config.prettyRenderInlineFieldsInLivePreview, true);
  assert.equal(config.livePreview, true);
  assert.equal(config.vimMode, true);
  assert.equal(config.customSetting, "keep");
  const pluginSettings = JSON.parse(fs.readFileSync(path.join(frozen.vault, ".obsidian", "plugins", "third-party", "data.json"), "utf8"));
  assert.equal(pluginSettings.customSetting, "keep");
  assert.equal(pluginSettings.vault, `${frozen.vault}`);

  const scenarios = ["s1", "s2"].map((name) => {
    const vault = path.join(root, name);
    support.copyMarkdownTree(frozen.vault, vault);
    support.copyObsidianConfig(frozen.vault, vault);
    return support.fixtureSummary(vault).fingerprint;
  });
  assert.deepEqual(scenarios, [frozen.fixture.fingerprint, frozen.fixture.fingerprint]);
  assert.equal(perf.assertEffectiveDay("2026-11-30", new Date(2026, 10, 30, 23, 59)), "2026-11-30");
  assert.throws(() => perf.assertEffectiveDay("2026-11-30", new Date(2026, 11, 1, 0, 1)), /effective day changed/u);
});

test("background frozen input does not synthesize gesture notes or hotkeys", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  fs.mkdirSync(path.join(source, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(source, "existing.md"), "existing note\n");
  fs.writeFileSync(path.join(source, ".obsidian", "core-plugins.json"), JSON.stringify(["daily-notes"]));
  fs.writeFileSync(path.join(source, ".obsidian", "hotkeys.json"), JSON.stringify({ "switcher:open": [{ modifiers: ["Alt"], key: "O" }] }));

  const frozen = perf.prepareFrozenInput(source, path.join(root, "private"), "2026-12-01", false);

  assert.equal(frozen.notes.gestureFixturePrepared, false);
  assert.equal(frozen.notes.rowsAdded, 0);
  assert.equal(frozen.notes.otherNoteAdded, false);
  assert.equal(fs.existsSync(path.join(frozen.vault, "2026", "20261201.md")), false);
  assert.equal(fs.existsSync(path.join(frozen.vault, "profiler-other.md")), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(frozen.vault, ".obsidian", "core-plugins.json"), "utf8")), ["daily-notes"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(frozen.vault, ".obsidian", "hotkeys.json"), "utf8")), { "switcher:open": [{ modifiers: ["Alt"], key: "O" }] });
});

test("three scenario memberships preserve the enabled baseline and explain absent plugins", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vault = path.join(root, "vault");
  const pluginRoot = path.join(vault, ".obsidian", "plugins");
  fs.mkdirSync(pluginRoot, { recursive: true });
  const enabled = ["block-id-prompt", "metadata-menu", "bob-copy-chips", "task-status-cycler", "third-party"];
  fs.writeFileSync(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(enabled));
  for (const id of enabled) fs.mkdirSync(path.join(pluginRoot, id));
  const managed = ["block-id-prompt", "task-status-cycler"];

  const all = support.configureScenario(vault, "all-enabled", enabled, managed);
  assert.deepEqual(all.enabledPluginIds, enabled.slice().sort());
  assert.equal(all.supportedOperations.includes("dependency_edit"), true);
  assert.deepEqual(all.retiredInstalledIds, ["bob-copy-chips"]);
  const ablated = support.configureScenario(vault, "without-metadata-menu-and-copy-chips", enabled, managed);
  assert.deepEqual(ablated.excludedPluginIds, ["bob-copy-chips", "metadata-menu"]);
  assert.deepEqual(ablated.absentByDesignIds, []);
  assert.equal(fs.existsSync(path.join(pluginRoot, "metadata-menu")), false);
  for (const id of enabled) fs.mkdirSync(path.join(pluginRoot, id), { recursive: true });
  const thirdParty = support.configureScenario(vault, "third-party-only", enabled, managed);
  assert.deepEqual(thirdParty.enabledPluginIds, ["metadata-menu", "third-party"]);
  assert.deepEqual(thirdParty.unsupportedOperations.map((item) => item.id), ["walk", "close_task", "dependency_edit"]);
  assert.match(thirdParty.unsupportedOperations[2].reason, /bob-navigation-hotkeys/u);

  const absent = support.configureScenario(vault, "without-metadata-menu-and-copy-chips", ["third-party"], managed);
  assert.deepEqual(absent.absentByDesignIds, ["bob-copy-chips", "metadata-menu"]);
});

test("missing expected plugins fail and unsupported operations are never zero samples", () => {
  const missing = support.missingExpectedPlugins(["loaded", "missing"], [{ id: "loaded", loaded: true }]);
  assert.deepEqual(missing, ["missing"]);
  const root = temporaryDirectory();
  try {
    const vault = path.join(root, "vault");
    fs.mkdirSync(path.join(vault, ".obsidian", "plugins"), { recursive: true });
    const third = support.configureScenario(vault, "third-party-only", ["third-party"], ["bob-navigation-hotkeys"]);
    assert.deepEqual(third.unsupportedOperations.map((entry) => entry.id), ["walk", "close_task", "dependency_edit"]);
    assert.equal(third.supportedOperations.includes("walk"), false);
    assert.equal(third.supportedOperations.includes("dependency_edit"), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("CPU attribution uses leaf samples and converts timeDeltas from microseconds to milliseconds", () => {
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: "root", url: "app://obsidian.md/app.js" } },
      { id: 2, callFrame: { functionName: "render", url: "app://obsidian.md/plugins/bob-navigation-hotkeys/main.js" } },
      { id: 3, callFrame: { functionName: "garbage collector", url: "" } },
      { id: 4, callFrame: { functionName: "(idle)", url: "" } },
    ],
    samples: [2, 2, 3, 4],
    timeDeltas: [1000, 2500, 500, 4000],
  };
  const rows = support.attributeCpuProfile(profile, ["bob-navigation-hotkeys"]);
  assert.deepEqual(rows, [
    { bucket: "idle", selfTimeMs: 4, samples: 1 },
    { bucket: "plugin:bob-navigation-hotkeys", selfTimeMs: 3.5, samples: 2 },
    { bucket: "gc", selfTimeMs: 0.5, samples: 1 },
    { bucket: "core", selfTimeMs: 0, samples: 0 },
    { bucket: "unknown", selfTimeMs: 0, samples: 0 },
  ]);
});

test("parsed script identity attributes bundled plugin frames without guessing external files", () => {
  const owners = support.scriptOwnersFromParsed([
    { scriptId: "41", url: "file:///profile/.obsidian/plugins/bob-ledger-tools/main.js" },
    { scriptId: "42", url: "file:///profile/vendor/plugins/not-a-plugin/main.js" },
    { scriptId: "43", url: "https://cdn.example/plugins/bob-ledger-tools/main.js" },
  ], ["bob-ledger-tools"]);
  assert.deepEqual([...owners.entries()], [["41", "bob-ledger-tools"]]);
  const rows = support.attributeCpuProfile({
    nodes: [
      { id: 1, callFrame: { functionName: "bundle", scriptId: "41", url: "file:///profile/app.bundle.js" } },
      { id: 2, callFrame: { functionName: "external", scriptId: "42", url: "file:///profile/vendor/plugins/not-a-plugin/main.js" } },
    ],
    samples: [1, 2],
    timeDeltas: [2000, 3000],
  }, ["bob-ledger-tools"], owners);
  assert.deepEqual(rows.slice(0, 2), [
    { bucket: "unknown", selfTimeMs: 3, samples: 1 },
    { bucket: "plugin:bob-ledger-tools", selfTimeMs: 2, samples: 1 },
  ]);
});

test("long tasks are assigned by occurrence time to half-open gesture windows", () => {
  const windows = [
    { id: "open:steady-state:1", startMs: 10, endMs: 20 },
    { id: "open:steady-state:2", startMs: 20, endMs: 30 },
  ];
  assert.deepEqual(support.classifyLongTasks([
    { startMs: 9.9, durationMs: 51 },
    { startMs: 10, durationMs: 75 },
    { startMs: 19.999, durationMs: 60 },
    { startMs: 20, durationMs: 90 },
    { startMs: 30, durationMs: 99 },
    { startMs: 21, durationMs: 50 },
  ], windows), [
    { window: "unassigned", durationMs: 51, startMs: 9.9 },
    { window: "open:steady-state:1", durationMs: 75, startMs: 10 },
    { window: "open:steady-state:1", durationMs: 60, startMs: 19.999 },
    { window: "open:steady-state:2", durationMs: 90, startMs: 20 },
    { window: "unassigned", durationMs: 99, startMs: 30 },
  ]);
});

test("source dirtiness probe is read-only, distinguishes dirty state, and reports probe failures", () => {
  const calls = [];
  const clean = perf.sourceDirty((command, args, options) => {
    calls.push({ command, args, options });
    return { status: 0, stdout: "", stderr: "" };
  });
  assert.deepEqual(clean, { ok: true, dirty: false });
  assert.equal(calls[0].command, "git");
  assert.equal(calls[0].args.includes("status"), true);
  assert.equal(calls[0].options.env.GIT_OPTIONAL_LOCKS, "0");
  assert.equal(calls[0].args.includes("--no-optional-locks"), false);
  assert.deepEqual(perf.sourceDirty(() => ({ status: 0, stdout: " M scripts/example.cjs\n" })), { ok: true, dirty: true });
  assert.deepEqual(perf.sourceDirty(() => ({ status: null, error: { code: "EIO" } })), { ok: false, error: "EIO" });
  assert.deepEqual(perf.sourceDirty(() => ({ status: 128, stdout: "" })), { ok: false, error: "git-status-exit-128" });
});

test("source dirtiness is probed with the caller's git configuration and only the verdict enters the sandbox", (t) => {
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = "/tmp/caller-xdg-config";
  t.after(() => {
    if (previous == null) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
  });
  let env;
  perf.sourceDirty((command, args, options) => { env = options.env; return { status: 0, stdout: "" }; });
  assert.equal(env.HOME, process.env.HOME);
  assert.equal(env.XDG_CONFIG_HOME, "/tmp/caller-xdg-config");
  assert.deepEqual(perf.forwardedSourceDirty("0"), { ok: true, dirty: false });
  assert.deepEqual(perf.forwardedSourceDirty("1"), { ok: true, dirty: true });
  for (const value of [undefined, "", "true", "false"]) {
    assert.deepEqual(perf.forwardedSourceDirty(value), { ok: false, error: "source-dirtiness-not-forwarded" });
  }
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const runProfileBody = source.slice(source.indexOf("async function runProfile("), source.indexOf("async function main("));
  assert.match(runProfileBody, /forwardedSourceDirty\(\)/u);
  assert.doesNotMatch(runProfileBody, /\bsourceDirty\(/u, "the sandboxed child must not re-probe under its private HOME");
  const enterStart = source.indexOf("async function enterSandbox(");
  const enterBody = source.slice(enterStart, source.indexOf("\n}\n", enterStart));
  assert.match(enterBody, /sourceDirty\(\)/u);
});

test("source vault must be write-protected and concurrent source edits are recorded, not fatal", () => {
  const denied = (code) => () => { const error = new Error(code); error.code = code; throw error; };
  for (const code of ["EROFS", "EACCES", "EPERM"]) assert.doesNotThrow(() => perf.assertSourceReadOnly("/vault", denied(code)));
  assert.throws(() => perf.assertSourceReadOnly("/vault", () => {}), /source vault is writable inside the profiler sandbox/u);
  assert.throws(() => perf.assertSourceReadOnly("/vault", denied("EIO")), /write protection could not be verified/u);
  const before = { sha256: "a", fileCount: 2, bytes: 10 };
  assert.deepEqual(perf.sourceVaultIntegrity(before, { sha256: "a", fileCount: 2, bytes: 10 }), { sourceUnchanged: true, sourceChangedDuringProfile: false });
  assert.deepEqual(perf.sourceVaultIntegrity(before, { sha256: "b", fileCount: 2, bytes: 11 }), { sourceUnchanged: false, sourceChangedDuringProfile: true });
  assert.deepEqual(perf.sourceVaultIntegrity(before, { sha256: "a", fileCount: 3, bytes: 10 }), { sourceUnchanged: false, sourceChangedDuringProfile: true });
});

test("nearest-rank min, median, and p95 remain distinct for repeated samples", () => {
  assert.deepEqual(support.percentileSummary([10, 1, 9, 2, 8, 3, 7, 4, 6, 5]), {
    count: 10,
    minMs: 1,
    medianMs: 5.5,
    p95Ms: 10,
    definition: "nearest-rank: sorted[ceil(p*n)-1]",
  });
  assert.deepEqual(support.percentileSummary([]).count, 0);
});

test("runtime hook lifecycle separates registration totals from active registrations", () => {
  const result = support.hookLifecycleAccounting([
    { id: "listener-1", owner: "bob-navigation-hotkeys", kind: "dom", action: "register" },
    { id: "listener-1", owner: "bob-navigation-hotkeys", kind: "dom", action: "unregister" },
    { id: "observer-1", owner: "bob-ledger-tools", kind: "observer", action: "register" },
    { id: "view-plugin-1", owner: "unknown", kind: "viewPlugin", action: "register" },
    { id: "view-plugin-1", owner: "unknown", kind: "viewPlugin", action: "destroy" },
  ]);
  assert.deepEqual(result["bob-navigation-hotkeys"].dom, { registrations: 1, active: 0 });
  assert.deepEqual(result["bob-ledger-tools"].observer, { registrations: 1, active: 1 });
  assert.deepEqual(result.unknown.viewPlugin, { registrations: 1, active: 0 });
});

test("sanitizer removes sentinel note text, names, raw profiles, errors, and private paths", () => {
  const report = support.sanitizeReport({
    noteText: "SENTINEL_PRIVATE_NOTE_TEXT",
    noteName: "SENTINEL_PRIVATE_NOTE_NAME",
    rawProfile: { source: "SENTINEL_RAW_PROFILE" },
    errorStack: "SENTINEL_PRIVATE_ERROR /private/vault/secret.md",
    noteNamesIncluded: false,
    safe: "/private/vault/report.json",
  }, ["/private/vault"]);
  const json = JSON.stringify(report);
  for (const sentinel of ["SENTINEL_PRIVATE_NOTE_TEXT", "SENTINEL_PRIVATE_NOTE_NAME", "SENTINEL_RAW_PROFILE", "SENTINEL_PRIVATE_ERROR", "/private/vault"]) assert.equal(json.includes(sentinel), false);
  assert.equal(report.noteNamesIncluded, false);
  assert.equal(report.safe, "<private-path>");
});

test("missing hook support is reported as incomplete instrumentation", () => {
  const source = earlyInjectionScript(["bob-ledger-tools"]);
  assert.match(source, /hookEarly: document\.readyState === "loading"/u);
  assert.match(source, /longTasksSupported/u);
  assert.match(source, /editorExtensions/u);
  assert.doesNotThrow(() => new Function(source));
  assert.deepEqual(support.incompleteInstrumentation({ domListeners: true, obsidianEvents: true, observers: true, editorExtensions: true, viewPluginFactory: false, longTasks: false }), ["viewPluginFactory", "longTasks"]);
});

test("cold startup, instrumented reload, and app-version fallback are separate and exact", (t) => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const launch = source.slice(source.indexOf("async function launchScenario("), source.indexOf("function roundSum("));
  assert.match(launch, /workspace\.layoutReady===true/u);
  assert.match(launch, /phase: "cold-process"/u);
  assert.match(launch, /Page\.addScriptToEvaluateOnNewDocument/u);
  assert.match(launch, /phase: "census-pass"/u);
  assert.match(launch, /rendererReloadToPluginsReadyMs: reloadMs/u);
  assert.match(launch, /coldProcessLaunchMs: coldProcessMs/u);
  assert.match(launch, /scriptOwnersFromParsed/);
  assert.match(source, /Debugger\.scriptParsed/);
  assert.match(source, /phase: details\.phase \|\| window/u);
  assert.match(source, /sampleIndex: Number\.isInteger\(details\.sampleIndex\)/);

  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const executable = path.join(root, "snap", "obsidian", "current", "app", "obsidian");
  const appDirectory = path.dirname(executable);
  fs.mkdirSync(appDirectory, { recursive: true });
  fs.writeFileSync(executable, "");
  fs.writeFileSync(path.join(appDirectory, "package.json"), JSON.stringify({ version: "1.9.12" }));
  assert.equal(perf.readInstalledObsidianVersion(executable), "1.9.12");
});

test("cleanup only removes marked private roots and stops an owned process tree", async (t) => {
  const root = path.join(os.tmpdir(), `bob-obsidian-perf-${process.pid}-${Date.now()}`);
  fs.mkdirSync(root, { mode: 0o700 });
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-owned"), "1\n");
  fs.writeFileSync(path.join(root, "private-profile.json"), "private");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  await new Promise((resolve) => child.once("spawn", resolve));
  assert.equal(await perf.stopOwnedProcess(child), null);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
  assert.equal(perf.cleanupOwnedRoot(root), null);
  assert.equal(fs.existsSync(root), false);

  const unmarked = path.join(os.tmpdir(), `bob-obsidian-perf-${process.pid}-unmarked-${Date.now()}`);
  fs.mkdirSync(unmarked);
  assert.equal(perf.cleanupOwnedRoot(unmarked), "private-root ownership marker is missing");
  assert.equal(fs.existsSync(unmarked), true);
  fs.rmSync(unmarked, { recursive: true, force: true });
});

test("smoke process driver reaps successful, failed, and timed-out process groups", async () => {
  const successful = spawn(process.execPath, ["-e", "process.exit(0)"], { detached: true, stdio: "ignore" });
  await new Promise((resolve) => successful.once("spawn", resolve));
  assert.equal(await smoke.stopProcess(successful), null);
  assert.equal(smoke.processGroupAlive(successful.pid), false);

  await assert.rejects(smoke.runOwnedProcess(process.execPath, ["-e", "process.exit(7)"], { stdio: "ignore" }, 2000), /failed \(exit=7/u);
  await assert.rejects(smoke.runOwnedProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }, 100), /exceeded its 0 minute bound/u);
  await assert.rejects(smoke.runOwnedProcess(path.join(os.tmpdir(), "missing-perf-smoke-child"), [], { stdio: "ignore" }, 100), /could not be started/u);
});

test("smoke always deletes its private root after success and failure", async () => {
  let successfulRoot = null;
  const result = await smoke.withPrivateRoot(async (root) => {
    successfulRoot = root;
    return "complete";
  });
  assert.equal(result, "complete");
  assert.equal(fs.existsSync(successfulRoot), false);

  let failedRoot = null;
  await assert.rejects(smoke.withPrivateRoot(async (root) => {
    failedRoot = root;
    throw new Error("synthetic failure");
  }), /synthetic failure/u);
  assert.equal(fs.existsSync(failedRoot), false);
});

test("Obsidian spawn errors are reported without an unhandled child-process error", async () => {
  const missingExecutable = path.join(os.tmpdir(), `bob-missing-obsidian-${process.pid}-${Date.now()}`);
  await assert.rejects(perf.startObsidian({
    executable: missingExecutable,
    vault: os.tmpdir(),
    profile: os.tmpdir(),
    env: process.env,
  }), /Obsidian process could not be launched \(ENOENT\)/u);
});

test("editor click points land below property-card overlays and prefer the caret", () => {
  const overlay = { overlayBottom: 220, contentRect: { x: 40, y: 40, width: 800, height: 700 } };
  const below = perf.pickEditorClickPoint({
    ...overlay,
    lines: [
      { x: 48, y: 80, width: 400, height: 18, bottom: 98, preferred: false },
      { x: 48, y: 260, width: 400, height: 18, bottom: 278, preferred: true },
      { x: 48, y: 280, width: 400, height: 18, bottom: 298, preferred: false },
    ],
  });
  assert.equal(below.y >= 260 && below.y <= 278, true);
  const caret = perf.pickEditorClickPoint({
    ...overlay,
    cursor: { x: 90, y: 300, height: 16 },
    lines: [{ x: 48, y: 260, width: 400, height: 18, bottom: 278, preferred: true }],
  });
  assert.deepEqual(caret, { x: 90, y: 300 });
  const fallback = perf.pickEditorClickPoint({
    overlayBottom: 900,
    lines: [{ x: 48, y: 80, width: 400, height: 18, bottom: 98, preferred: true }],
    contentRect: { x: 40, y: 40, width: 800, height: 700 },
  });
  assert.equal(fallback.y > 700, true);
  assert.equal(perf.pickEditorClickPoint(null), null);
});

test("walk landing treats a path change as movement even when the line number is unchanged", () => {
  const origin = { path: "2026/20261130.md", line: 12, head: 80, focused: true };
  const otherFile = { path: "prj/other.md", line: 12, head: 40, focused: true };
  assert.equal(perf.selectionChanged(origin, otherFile), true);
  assert.equal(perf.selectionMoved(origin, otherFile), true);
  assert.equal(perf.selectionChanged(origin, { path: "prj/other.md", line: 12, head: 40, focused: false }), true);
  assert.equal(perf.selectionMoved(origin, { path: "prj/other.md", line: 12, head: 40, focused: false }), false);
  assert.equal(perf.selectionMoved(origin, { path: "2026/20261130.md", line: 40, head: 200, focused: true }), true);
  assert.equal(perf.selectionMoved(origin, { path: "2026/20261130.md", line: 12, head: 81, focused: true }), true);
  assert.equal(perf.selectionMoved(origin, { path: "2026/20261130.md", line: 12, head: 80, focused: true }), false);
  assert.equal(perf.selectionChanged(origin, { path: "prj/other.md", line: null, head: null, focused: true }), false);
  assert.deepEqual(perf.selectionIdentity({ path: "note.md", line: 3, head: 9, focused: true, vim: true, text: "secret" }), {
    path: "note.md",
    line: 3,
    head: 9,
    focused: true,
    vim: true,
  });
  assert.deepEqual(perf.publicSelectionIdentity(otherFile, origin), {
    hasPath: true,
    pathChanged: true,
    line: 12,
    head: 40,
    focused: true,
    vim: false,
  });
});

test("note-open treats a markdown leaf with the target file as open and omits paths from snapshots", () => {
  const target = "profiler-other.md";
  const matching = { view: { file: { path: target }, getViewType: () => "markdown" } };
  const daily = { view: { file: { path: "2026/20261130.md" }, getViewType: () => "markdown" } };
  const empty = { view: { file: null, getViewType: () => "empty" } };
  assert.equal(perf.pickMarkdownLeaf([daily, matching], target), matching);
  assert.equal(perf.pickMarkdownLeaf([empty, daily], target), daily);
  assert.equal(perf.pickMarkdownLeaf([empty], target), empty);
  assert.equal(perf.pickMarkdownLeaf([], target), null);
  assert.equal(perf.noteIsOpenFromState({ activePath: target }, target), true);
  assert.equal(perf.noteIsOpenFromState({ viewPath: target }, target), true);
  assert.equal(perf.noteIsOpenFromState({ markdownHasTarget: true, activePath: "2026/20261130.md" }, target), true);
  assert.equal(perf.noteIsOpenFromState({ activePath: "2026/20261130.md", viewPath: "2026/20261130.md" }, target), false);
  const snapshot = perf.publicNoteOpenSnapshot({
    exists: true,
    isFolder: false,
    layoutReady: true,
    hasActiveFile: true,
    activeMatches: false,
    viewMatches: false,
    markdownHasTarget: true,
    viewType: "markdown",
    markdownLeafCount: 2,
    modals: 0,
    via: "api",
    activePath: "/home/bryan/secret.md",
    viewPath: "inbox/private.md",
    text: "Bob profiler close target",
  });
  assert.deepEqual(snapshot, {
    exists: true,
    isFolder: false,
    layoutReady: true,
    hasActiveFile: true,
    activeMatches: false,
    viewMatches: false,
    markdownHasTarget: true,
    viewType: "markdown",
    markdownLeafCount: 2,
    modals: 0,
    via: "api",
  });
  const encoded = JSON.stringify(snapshot);
  assert.equal(encoded.includes("/home/bryan"), false);
  assert.equal(encoded.includes("secret.md"), false);
  assert.equal(encoded.includes("Bob profiler"), false);
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  assert.match(source, /getLeavesOfType\("markdown"\)/);
  assert.match(source, /openFile\(file,\{active:true\}\)/);
  assert.match(source, /openLinkText\(target,""/);
  assert.match(source, /getLeaf\("tab"\)/);
  assert.match(source, /note-open diagnostics/);
  assert.match(source, /sendKeyBestEffort/);
  assert.equal(/QUICK_SWITCHER_INPUT_TIMEOUT_MS|GESTURE_INPUT_TIMEOUT_MS/u.test(source), false);
  assert.match(source, /removeOverlayDom/);
  assert.match(source, /tryCreateLeafOpen/);
  const openNote = source.slice(source.indexOf("async function openNote("), source.indexOf("async function quickSwitcherGesture("));
  assert.match(openNote, /await removeOverlayDom\(client\)/);
  assert.equal(/await sendKey\(client/.test(openNote), false);
  assert.equal(/await typeText\(client/.test(openNote), false);
  const quickSwitcher = source.slice(source.indexOf("async function quickSwitcherGesture("), source.indexOf("async function clickMarker("));
  assert.match(quickSwitcher, /chord\(client, "o", "KeyO", \{ ctrl: true \}, remainingMs\(openDeadline\)\)/);
  assert.match(quickSwitcher, /"quick-switcher-input", remainingMs\(openDeadline\)/);
  assert.match(quickSwitcher, /await typeText\(client, query, remainingMs\(queryDeadline\)\)/);
  assert.match(quickSwitcher, /await waitForQuickSwitcherQuery\(client, query, remainingMs\(queryDeadline\)\)/);
  assert.match(quickSwitcher, /await waitForQuickSwitcherSelection\(client, notePath, remainingMs\(queryDeadline\)\)/);
  assert.match(quickSwitcher, /quickSwitcherSelectionMatches\(notePath, selected\)/);
  assert.match(quickSwitcher, /quick-switcher-target-and-focus/u);
  assert.match(quickSwitcher, /quickSwitcherRuntimeDiagnosticsExpression\(\)/u);
  assert.equal(/executeCommandById/.test(quickSwitcher), false);
});

test("quick-switcher postcondition requires the exact target note", () => {
  assert.equal(perf.quickSwitcherSelectionMatches("2026/20261130.md", { path: "2026/20261130.md", text: "Nov 30" }), true);
  assert.equal(perf.quickSwitcherSelectionMatches("2026/20261130.md", { text: "20261130" }), true);
  assert.equal(perf.quickSwitcherSelectionMatches("2026/20261130.md", { path: "2026/20261129.md", text: "20261130" }), false);
  assert.equal(perf.quickSwitcherSelectionMatches("2026/20261130.md", { text: "Other note" }), false);
});

test("quick switcher waits past a stale selected row until the requested target settles", async () => {
  const wrong = { path: "2026/20261129.md", text: "20261129" };
  const target = { path: "2026/20261130.md", text: "20261130" };
  let reads = 0;
  const client = { evaluate: async () => (++reads === 1 ? wrong : target) };
  assert.deepEqual(await perf.waitForQuickSwitcherSelection(client, "2026/20261130.md", 500), target);
  assert.equal(reads, 2);

  const staleClient = { evaluate: async () => wrong };
  await assert.rejects(perf.waitForQuickSwitcherSelection(staleClient, "2026/20261130.md", 50), /selectable result/u);
});

test("quick switcher accepts a pathless visible title and verifies the exact note after Enter", async () => {
  const selected = { path: null, text: "December 1, 2026" };
  const client = { evaluate: async () => selected };
  assert.deepEqual(await perf.waitForQuickSwitcherSelection(client, "2026/20261201.md", 50), selected);

  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const gesture = source.slice(source.indexOf("async function quickSwitcherGesture("), source.indexOf("async function waitForQuickSwitcherQuery("));
  assert.match(gesture, /await sendKey\(client, "Enter", "Enter", 0, undefined, remainingMs\(enterDeadline\)\)/u);
  assert.match(gesture, /quick-switcher-target-and-focus/u);
  assert.match(gesture, /after\.path !== notePath/u);
});

test("quick switcher waits for the typed query to reach the focused input", async () => {
  let reads = 0;
  const client = { evaluate: async () => ++reads > 1 };
  await perf.waitForQuickSwitcherQuery(client, "20261201", 500);
  assert.equal(reads, 2);

  const stalled = { evaluate: async (expression) => expression.includes("return {")
    ? { dialog: true, inputFocused: true, inputMatches: false, inputLength: 0, rowCount: 1, selectedIndex: 0, selectedHasPath: false, selectedMatchesTarget: false, matchingRows: 0 }
    : false };
  await assert.rejects(perf.waitForQuickSwitcherQuery(stalled, "20261201", 5), /requested query.*inputMatches.*false/u);
});

test("walk samples send three real ]s gestures and await the settled product landing", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const gesture = source.slice(source.indexOf("async function walkGesture("), source.indexOf("async function closeFailureSnapshot("));
  assert.match(source, /const WALK_PRESSES = 3/u);
  assert.match(gesture, /sendKey\(client, "\]", "BracketRight"/);
  assert.match(gesture, /sendKey\(client, "s", "KeyS"/);
  assert.match(gesture, /review-walk-settled/u);
  assert.match(gesture, /reviewWalkLandingValid\(origin, settled, priorEpoch\)/);
  assert.equal(/executeCommandById|dispatchReviewWalkCommand/.test(gesture), false);
  assert.equal(perf.reviewWalkLandingValid(
    { path: "2026/20261130.md", line: 3, head: 10, focused: true },
    { path: "2026/20261130.md", line: 20, head: 90, focused: true, lineText: "landed", landingPath: "2026/20261130.md", landingText: "landed", epoch: 5, busy: false },
    4,
  ), true);
  assert.equal(perf.reviewWalkLandingValid(
    { path: "2026/20261130.md", line: 3, head: 10, focused: true },
    { path: "2026/20261130.md", line: 20, head: 90, focused: true, lineText: "landed", landingPath: "2026/20261130.md", landingText: "landed", epoch: 5, busy: true },
    4,
  ), false);
});

test("setup overlay dismiss does not fail the profile on CDP input timeout", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  assert.match(source, /const SETUP_INPUT_TIMEOUT_MS = 2_000/);
  assert.match(source, /async function sendKeyBestEffort/);
  assert.match(source, /if \(!isCdpTimeout\(error\)\) throw error/);
  const dismiss = source.slice(source.indexOf("async function dismissOverlays("), source.indexOf("async function focusEditor("));
  assert.match(dismiss, /await removeOverlayDom\(client\)/);
  assert.match(dismiss, /await sendKeyBestEffort\(client, "Escape", "Escape"\)/);
  assert.equal(/await sendKey\(client/.test(dismiss), false);
});

test("task-closed postcondition accepts Tasks dataview rewrites without #task", () => {
  const open = support.closeTaskLine();
  const closed = "- [x] Bob profiler close target [completion:: 2026-11-30] ^bobperf-close";
  const reopened = "- [ ] Bob profiler close target [completion:: 2026-11-30] ^bobperf-close";
  const note = `# day\n\n${open}\n`;
  assert.equal(perf.closeTargetIsOpen(open), true);
  assert.equal(perf.closeTargetIsClosed(open), false);
  assert.equal(perf.closeTargetIsClosed(closed), true);
  assert.equal(perf.closeTargetIsOpen(closed), false);
  assert.equal(perf.closeTargetIsOpen(reopened), true);
  assert.equal(perf.closeTargetIsClosed(reopened), false);
  const canceled = "- [-] Bob profiler close target ^bobperf-close";
  assert.equal(perf.closeTargetIsClosed(canceled), false);
  assert.equal(perf.closeTargetIsOpen(canceled), false);
  assert.equal(perf.closeTargetIsClosed(`# heading\n${closed}\n`), true);
  const rewritten = perf.rewriteCloseTargetDone(note);
  assert.equal(rewritten.changed, true);
  assert.equal(perf.closeTargetIsClosed(rewritten.text), true);
  assert.equal(rewritten.text.includes("#task"), true);
  assert.equal(perf.rewriteCloseTargetDone(`# heading\n${closed}\n`).changed, false);
  const fromReopened = perf.rewriteCloseTargetDone(reopened);
  assert.equal(fromReopened.changed, true);
  assert.equal(perf.closeTargetIsClosed(fromReopened.text), true);
  assert.equal(fromReopened.text.includes("#task"), false);
  const restored = perf.rewriteCloseTargetOpen(closed);
  assert.equal(restored.changed, true);
  assert.equal(perf.closeTargetIsOpen(restored.text), true);
  assert.deepEqual(perf.closeLineSnapshot(reopened), {
    hasMarker: true,
    hasTaskTag: false,
    checkbox: " ",
    hasCompletion: true,
    open: true,
    closed: false,
  });
  assert.deepEqual(perf.closeLineSnapshot(closed).hasTaskTag, false);
  assert.equal("line" in perf.closeLineSnapshot(closed), false);
});

test("close gesture uses Ctrl+Enter and waits for the persisted target in the intended note", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const gesture = source.slice(source.indexOf("async function closeGesture("), source.indexOf("async function typeGesture("));
  assert.match(gesture, /chord\(client, "Enter", "Enter", \{ ctrl: true \}, remainingMs\(deadline\)\)/);
  assert.match(gesture, /closeTargetClosedExpression\(dailyNote\)/);
  assert.match(gesture, /waitFor\(client, closed, "task-closed", remainingMs\(deadline\)\)/);
  assert.equal(/setValue|closeTargetRewriteExpression/.test(gesture), false);
  assert.match(source, /adapter\.read\(\$\{JSON\.stringify\(notePath\)\}\)/);
});

test("each step's input acknowledgement shares the step's postcondition budget", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  assert.match(source, /function stepDeadline\(\) \{ return Date\.now\(\) \+ GESTURE_TIMEOUT_MS; \}/u);
  const walk = source.slice(source.indexOf("async function walkGesture("), source.indexOf("async function closeFailureSnapshot("));
  assert.match(walk, /const pressDeadline = stepDeadline\(\);/u);
  assert.match(walk, /sendKey\(client, "\]", "BracketRight", 0, "\]", remainingMs\(pressDeadline\)\)/u);
  assert.match(walk, /sendKey\(client, "s", "KeyS", 0, "s", remainingMs\(pressDeadline\)\)/u);
  assert.match(walk, /"review-walk-settled", remainingMs\(pressDeadline\)/u);
  const type = source.slice(source.indexOf("async function typeGesture("), source.indexOf("function adapterContainsExpression("));
  assert.match(type, /typeText\(client, FIXED_SENTENCE, remainingMs\(deadline\)\)/u);
  assert.match(type, /"fixed-sentence-typed", remainingMs\(deadline\)/u);
  const reset = source.slice(source.indexOf("async function resetBetweenSamples("), source.indexOf("function supportedOperationIds("));
  assert.equal((reset.match(/chord\(client, "s", "KeyS", \{ ctrl: true \}, remainingMs\(deadline\)\)/gu) || []).length, 3);
  const normal = source.slice(source.indexOf("async function explicitNormal("), source.indexOf("async function reviewQueueSnapshot("));
  assert.match(normal, /"vim-normal-mode", remainingMs\(deadline\)/u);
});

test("an input acknowledgement timeout names the key and the renderer stall that blocked it", async () => {
  const client = {
    async call(method, params, timeoutMs) {
      if (params.type === "keyUp") throw new Error(`${method} timed out`);
      assert.equal(timeoutMs, 1234);
    },
    async evaluate(expression) {
      assert.match(expression, /__bobPerfLongTasks/u);
      return { longTasksNearDispatch: 1, longTaskMsNearDispatch: 4022, longest: [{ durationMs: 4022, window: "all-enabled:walk:warmup:3", startOffsetMs: 0 }] };
    },
  };
  await assert.rejects(
    perf.sendKey(client, "s", "KeyS", 0, "s", 1234),
    (error) => {
      assert.match(error.message, /Input\.dispatchKeyEvent keyUp s timed out after 1234 ms/u);
      assert.match(error.message, /renderer answered \d+ ms after dispatch/u);
      assert.match(error.message, /"durationMs":4022,"window":"all-enabled:walk:warmup:3"/u);
      return true;
    },
  );
  const unresponsive = {
    async call() { throw new Error("Input.dispatchKeyEvent timed out"); },
    async evaluate() { throw new Error("Runtime.evaluate timed out"); },
  };
  assert.match(await perf.rendererStallSnapshot(unresponsive, Date.now(), 20), /renderer still unresponsive/u);
});

test("setup Escape timeouts stay best-effort without waiting on a stall probe", async () => {
  let evaluated = false;
  const client = {
    async call() { throw new Error("Input.dispatchKeyEvent timed out"); },
    async evaluate() { evaluated = true; return null; },
  };
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  assert.match(source, /SETUP_INPUT_TIMEOUT_MS, \{ diagnose: false \}/u);
  await assert.rejects(perf.sendKey(client, "Escape", "Escape", 0, undefined, 5, { diagnose: false }), /^Error: Input\.dispatchKeyEvent rawKeyDown Escape timed out after 5 ms$/u);
  assert.equal(evaluated, false);
});

test("profiler failures name the scenario, operation, phase, sample, and stage once", async () => {
  await assert.rejects(
    perf.inStep("all-enabled:walk:warmup:3 gesture", () => perf.inStep("inner", async () => { throw new Error("boom"); })),
    (error) => {
      assert.equal(error.message, "inner: boom");
      return true;
    },
  );
  await assert.rejects(
    perf.inStep("all-enabled:walk:warmup:3 gesture", async () => { throw new Error("Input.dispatchKeyEvent keyUp s timed out after 4000 ms"); }),
    /^Error: all-enabled:walk:warmup:3 gesture: Input\.dispatchKeyEvent keyUp s timed out/u,
  );
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const sample = source.slice(source.indexOf("async function runOperationSample("), source.indexOf("async function prepareOperationSample("));
  assert.match(sample, /inStep\(`\$\{label\} setup`/u);
  assert.match(sample, /inStep\(`\$\{label\} gesture`/u);
  const measured = source.slice(source.indexOf("async function runMeasuredOperations("), source.indexOf("function makeMarkdown("));
  assert.match(measured, /\$\{phase\}:\$\{index\} reset`/u);
});

test("dependency baseline times the registered hotkey through persisted managed bytes", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const gesture = source.slice(source.indexOf("async function dependencyEditGesture("), source.indexOf("function supportedOperationIds("));
  assert.match(gesture, /chord\(client, "D", "KeyD", \{ ctrl: true, shift: true \}/u);
  assert.match(gesture, /typeText\(client, notes\.dependencyTargetMarker/u);
  assert.match(gesture, /dependency-target-selected/u);
  assert.match(gesture, /sendKey\(client, "Enter", "Enter"/u);
  assert.doesNotMatch(gesture, /"Tab"/u);
  assert.match(gesture, /dependsOn::/u);
  assert.match(gesture, /profiler-other#\^/u);
  assert.match(gesture, /dependency-edit-projection-persisted/u);
  assert.match(gesture, /dependencyTargetPersistedExpression\(notes, true\)/u);
  // Diagnostics install during untimed setup; a passing gesture adds no extra round trip.
  assert.doesNotMatch(gesture, /installDependencyKeyDiagnostic|__bobPerfDependencyKeys/u);
  const prepare = source.slice(source.indexOf("async function prepareOperationSample("), source.indexOf("async function resetBetweenSamples("));
  assert.match(prepare, /clickMarker\(client, notes\.dependencySourceMarker\);\n\s+await installDependencyKeyDiagnostic\(client\);/u);
  const reset = source.slice(source.indexOf("async function resetDependencyProbe("), source.indexOf("const BLOCKS_MIRROR_PATTERN"));
  assert.match(reset, /vault\.process\(file/u);
  assert.match(reset, /dependencyTargetPersistedExpression\(notes, false\)/u);
  const support = fs.readFileSync(path.join(__dirname, "obsidian-perf-support.cjs"), "utf8");
  assert.match(support, /bob-navigation-hotkeys:edit-task-dependencies/u);
});

test("dependency target bytes require the identity projection and BLOCKS mirror, and reset to the canonical row", async () => {
  const notes = {
    otherNote: "profiler-other.md",
    dependencySourceBlock: support.DEPENDENCY_SOURCE_BLOCK,
    dependencyTargetBlock: support.DEPENDENCY_TARGET_BLOCK,
    dependencyTargetMarker: support.DEPENDENCY_TARGET_MARKER,
  };
  const canonical = `# Target\n\n${support.dependencyTargetLine()}\n`;
  const projected = [
    "# Target",
    "",
    `- [ ] #task ${support.DEPENDENCY_TARGET_MARKER} [id:: profiler-other__${support.DEPENDENCY_TARGET_BLOCK}] ^${support.DEPENDENCY_TARGET_BLOCK}`,
    `\t- 🧱 **BLOCKS:** [[20261201#^${support.DEPENDENCY_SOURCE_BLOCK}]]`,
    "",
  ].join("\n");
  const unmirrored = projected.split("\n").filter((row) => !row.includes("BLOCKS")).join("\n");
  const staleMirror = `# Target\n\n${support.dependencyTargetLine()}\n\t- 🧱 **BLOCKS:** [[20261201#^${support.DEPENDENCY_SOURCE_BLOCK}]]\n`;
  const check = async (text, wantProjected) => {
    const window = { app: { vault: { adapter: { read: async (notePath) => { assert.equal(notePath, notes.otherNote); return text; } } } } };
    return new Function("window", `return ${perf.dependencyTargetPersistedExpression(notes, wantProjected)};`)(window);
  };
  assert.equal(await check(projected, true), true);
  assert.equal(await check(unmirrored, true), false);
  assert.equal(await check(canonical, true), false);
  assert.equal(await check(canonical, false), true);
  assert.equal(await check(staleMirror, false), false);
  assert.equal(await check(projected, false), false);
});

test("gestures wait for a clean metadata index outside every measured window", () => {
  const evaluateClean = (metadataCache) => new Function("window", `return ${perf.metadataIndexCleanExpression()};`)({ app: { metadataCache } });
  assert.equal(evaluateClean({ isCacheClean: () => true, inProgressTaskCount: 9 }), true);
  assert.equal(evaluateClean({ isCacheClean: () => false, inProgressTaskCount: 0 }), false);
  assert.equal(evaluateClean({ inProgressTaskCount: 0 }), true);
  assert.equal(evaluateClean({ inProgressTaskCount: 2316 }), false);
  assert.equal(new Function("window", `return ${perf.metadataIndexCleanExpression()};`)({ app: {} }), false);
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  // The wait runs inside the gesture callback (background-only skips it), before the
  // first measured window, and its duration is reported for disclosure.
  assert.match(source, /runGesturePhase\(backgroundOnly, async \(\) => \{\n\s+metadataIndexWaitMs = await waitForMetadataIndex\(client\);\n\s+await markWindow\(client, "between-gestures"\);/u);
  assert.match(source, /metadataIndexWaitMs,/u);
  const markdown = perf.makeMarkdown({
    schemaVersion: 1,
    profileMode: "gestures",
    provenance: { host: "athena", pluginSourceSha: "source-sha" },
    scenarios: [{
      id: "all-enabled",
      enablement: { enabledPluginIds: ["ledger-tools"], loadedPluginIds: ["ledger-tools"] },
      operations: { requested: true, status: "completed", unsupported: [] },
      measurements: { steadyState: { type: { summary: { count: 1, minMs: 5, medianMs: 5, p95Ms: 5 } } } },
      startup: { coldProcessLaunchMs: 100, rendererReloadToPluginsReadyMs: 200, idleWindowRequestedMs: 1000, idleWindowActualMs: 1001, metadataIndexWaitMs: 98902 },
      instrumentation: { incomplete: [] },
    }],
  });
  assert.match(markdown, /Untimed metadata-index wait before the first gesture: 98902\.00 ms\./u);
  assert.doesNotMatch(markdown, /Index milestones/u, "gesture profile output is unchanged when background milestone collection is off");
  // The table header, separator, and rows stay contiguous so the table renders.
  assert.match(markdown, /\| --- \| ---: \| ---: \| ---: \| ---: \|\n\| type \| 1 \| 5\.00 \| 5\.00 \| 5\.00 \|/u);
});

test("background readiness distinguishes pre-window, in-window, absent, unavailable, and unsettled signals", () => {
  const windowId = "all-enabled:idle:idle:0";
  const expected = ["dataview", "obsidian-tasks-plugin"];
  const createPage = ({ clean = false, dataviewReady = false, tasksState = "Cold", expectedPluginIds = expected, dataviewPlugin = true } = {}) => {
    let now = 0;
    let nextTimer = 1;
    const timers = new Map();
    const listeners = new Map();
    const metadataCache = {
      isCacheClean: () => clean,
      on: (name, callback) => { const ref = { name, callback }; listeners.set(name, ref); return ref; },
      offref: (ref) => { if (listeners.get(ref.name) === ref) listeners.delete(ref.name); },
    };
    const dataview = { index: { get initialized() { return dataviewReady; } } };
    const tasks = { getState: () => tasksState };
    const window = {
      app: { metadataCache, plugins: { plugins: { ...(dataviewPlugin ? { dataview } : {}), "obsidian-tasks-plugin": tasks } } },
      __bobPerf: { windows: [] },
      setInterval: (callback, delay) => { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
      clearInterval: (id) => timers.delete(id),
    };
    const context = vm.createContext({ window, performance: { now: () => now } });
    return {
      window,
      setTime: (value) => { now = value; },
      setClean: (value) => { clean = value; },
      setDataviewReady: (value) => { dataviewReady = value; },
      setTasksState: (value) => { tasksState = value; },
      setDataviewPlugin: (value) => { if (value === null) delete window.app.plugins.plugins.dataview; else window.app.plugins.plugins.dataview = value; },
      tick: () => { for (const timer of timers.values()) timer.callback(); },
      event: (name) => { const listener = listeners.get(name); if (listener) listener.callback(); },
      start: () => window.__bobPerf.windows.push({ id: windowId, startMs: now, endMs: null }),
      end: () => { const row = window.__bobPerf.windows.find((item) => item.id === windowId); if (row) row.endMs = now; },
      install: (idleMs = 500) => JSON.parse(JSON.stringify(vm.runInContext(indexMilestoneInstallScript(idleMs, windowId, expectedPluginIds), context))),
      collect: () => JSON.parse(JSON.stringify(vm.runInContext(indexMilestoneCollectScript(), context))),
    };
  };

  const page = createPage();
  assert.deepEqual(page.install(), { status: "active", reason: null });
  page.setTime(100);
  page.start();
  page.setTime(150);
  page.setClean(true);
  page.event("resolved");
  page.setTime(180);
  page.setDataviewReady(true);
  page.tick();
  page.setTime(300);
  page.setTasksState("Warm");
  page.tick();
  page.setTime(600);
  page.end();
  const inside = page.collect();
  assert.deepEqual(inside.indexMilestones, { metadataCacheCleanMs: 50, dataviewIndexReadyMs: 80, tasksWarmMs: 200 });
  assert.equal(inside.indexSignals.metadataCache.status, "ready-in-window");
  assert.equal(inside.indexSignals.dataviewIndex.status, "ready-in-window");

  const readyBeforeWindow = createPage({ clean: true, dataviewReady: true, tasksState: "Warm" });
  readyBeforeWindow.install();
  readyBeforeWindow.setTime(100);
  readyBeforeWindow.start();
  readyBeforeWindow.setTime(600);
  readyBeforeWindow.end();
  readyBeforeWindow.tick();
  const before = readyBeforeWindow.collect();
  assert.deepEqual(before.indexMilestones, { metadataCacheCleanMs: null, dataviewIndexReadyMs: null, tasksWarmMs: null });
  assert.equal(before.indexSignals.metadataCache.status, "ready-before-window");
  assert.equal(before.indexSignals.dataviewIndex.status, "ready-before-window");

  const betweenInstallAndWindow = createPage();
  betweenInstallAndWindow.install();
  betweenInstallAndWindow.setTime(50);
  betweenInstallAndWindow.setClean(true);
  betweenInstallAndWindow.setDataviewReady(true);
  betweenInstallAndWindow.tick();
  betweenInstallAndWindow.setTime(100);
  betweenInstallAndWindow.start();
  betweenInstallAndWindow.setTime(600);
  betweenInstallAndWindow.end();
  const between = betweenInstallAndWindow.collect();
  assert.equal(between.indexSignals.metadataCache.status, "ready-before-window");
  assert.equal(between.indexSignals.dataviewIndex.status, "ready-before-window");

  const atBoundary = createPage();
  atBoundary.install(500);
  atBoundary.setTime(100);
  atBoundary.start();
  atBoundary.setTime(600);
  atBoundary.setClean(true);
  atBoundary.tick();
  atBoundary.end();
  const boundary = atBoundary.collect();
  assert.equal(boundary.indexMilestones.metadataCacheCleanMs, null, "a milestone exactly at the window end is outside the half-open interval");
  assert.equal(boundary.indexSignals.metadataCache.status, "not-observed-ready");
  assert.equal(boundary.indexSignals.metadataCache.observedReadyAfterWindow, true);

  const missingEnd = createPage();
  missingEnd.install();
  missingEnd.setTime(100);
  missingEnd.start();
  missingEnd.setTime(300);
  missingEnd.setClean(true);
  missingEnd.event("resolved");
  const incompleteWindow = missingEnd.collect();
  assert.equal(incompleteWindow.indexSignals.windowObserved, false);
  assert.equal(incompleteWindow.indexMilestones.metadataCacheCleanMs, null, "a missing end marker cannot turn collection time into a window boundary");

  const neverReady = createPage();
  neverReady.install();
  neverReady.setTime(100);
  neverReady.start();
  neverReady.setTime(600);
  neverReady.end();
  assert.equal(neverReady.collect().indexSignals.dataviewIndex.status, "not-observed-ready");

  const absent = createPage({ expectedPluginIds: [], dataviewPlugin: false });
  absent.install();
  absent.setTime(100);
  absent.start();
  absent.setTime(600);
  absent.end();
  const absentEvidence = absent.collect().indexSignals.dataviewIndex;
  assert.equal(absentEvidence.availability, "absent");
  assert.equal(absentEvidence.status, "absent");
  assert.equal(absentEvidence.required, false);

  const missingExpected = createPage({ dataviewPlugin: false });
  missingExpected.install();
  missingExpected.setTime(100);
  missingExpected.start();
  missingExpected.setTime(600);
  missingExpected.end();
  const missingEvidence = missingExpected.collect().indexSignals.dataviewIndex;
  assert.equal(missingEvidence.availability, "unavailable");
  assert.equal(missingEvidence.status, "unavailable");
  assert.equal(missingEvidence.required, true);

  const throwingApi = createPage();
  throwingApi.setDataviewPlugin({ get index() { throw new Error("API fault"); } });
  throwingApi.install();
  throwingApi.setTime(100);
  throwingApi.start();
  throwingApi.setTime(600);
  throwingApi.end();
  assert.equal(throwingApi.collect().indexSignals.dataviewIndex.status, "unavailable");

  const insufficientSettle = support.assessCompleteIndexReadiness({
    windowObserved: true,
    metadataCache: { status: "ready-in-window", readyInWindowMs: 591, required: true },
    dataviewIndex: { status: "ready-before-window", required: true },
  }, 600);
  assert.equal(insufficientSettle.completeIndexEligible, false);
  assert.equal(insufficientSettle.settleMs, 9);
  assert.deepEqual(insufficientSettle.reasons, ["insufficient-settling-interval"]);
});

test("dependency setup waits until the Tasks cache holds the canonical target row", () => {
  const notes = { otherNote: "profiler-other.md", dependencyTargetMarker: support.DEPENDENCY_TARGET_MARKER };
  const cached = (plugins) => new Function("window", `return ${perf.dependencyTargetCachedExpression(notes)};`)({ app: { plugins: { plugins } } });
  const canonical = { path: "profiler-other.md", originalMarkdown: support.dependencyTargetLine() };
  const projected = { path: "profiler-other.md", originalMarkdown: `- [ ] #task ${support.DEPENDENCY_TARGET_MARKER} [id:: profiler-other__${support.DEPENDENCY_TARGET_BLOCK}] ^${support.DEPENDENCY_TARGET_BLOCK}` };
  const warm = (tasks) => ({ "obsidian-tasks-plugin": { getState: () => "Warm", getTasks: () => tasks } });
  // Without a Tasks API or a Warm cache, the picker scans the vault itself.
  assert.equal(cached({}), true);
  assert.equal(cached({ "obsidian-tasks-plugin": { getState: () => "Cold", getTasks: () => [] } }), true);
  assert.equal(cached(warm([])), false);
  assert.equal(cached(warm([{ path: "elsewhere.md", originalMarkdown: support.dependencyTargetLine() }])), false);
  assert.equal(cached(warm([projected])), false);
  assert.equal(cached(warm([canonical])), true);
  assert.equal(cached({ "obsidian-tasks-plugin": { apiV1: { getState: () => "Warm", getTasks: () => [{ taskLocation: { path: "profiler-other.md" }, originalMarkdown: support.dependencyTargetLine() }] } } }), true);
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const prepare = source.slice(source.indexOf("async function prepareOperationSample("), source.indexOf("async function resetBetweenSamples("));
  assert.match(prepare, /await resetDependencyProbe\(client, notes\);\n\s+await waitFor\(client, dependencyTargetCachedExpression\(notes\), "dependency-target-cached"/u);
});

test("dependency stage diagnostics report counts and flags, never row text", () => {
  const notes = { otherNote: "profiler-other.md", dailyNote: "2026/20261202.md", dependencyTargetMarker: support.DEPENDENCY_TARGET_MARKER, dependencyTargetBlock: support.DEPENDENCY_TARGET_BLOCK };
  const expression = perf.dependencyStageDiagnosticsExpression(notes);
  assert.doesNotMatch(expression, /textContent\.slice|innerText|getValue\(\)|originalMarkdown\)\.slice/u);
  const row = { className: "bob-cnp-row is-selected bob-cnp-dep-row private-class", classList: { contains: (name) => name === "is-selected" }, textContent: "Private vault task" };
  const document = { querySelectorAll: () => [row], querySelector: () => ({ value: support.DEPENDENCY_TARGET_MARKER }) };
  const picker = { stage: "value", vaultStage: { cacheReady: true, poolSize: 1, candidates: [{ displayText: "Private vault task", path: "x.md" }] }, visibleItems: [{ displayText: "Private vault task", path: "x.md", blockId: "abc" }] };
  const window = {
    app: {
      plugins: { plugins: { "bob-navigation-hotkeys": { activeBulletPropertyPicker: picker }, "obsidian-tasks-plugin": { getState: () => "Warm", getTasks: () => [] } } },
      vault: { getAbstractFileByPath: () => ({ stat: { size: 10, mtime: 1 } }) },
      metadataCache: { getFileCache: () => null, fileCache: {}, metadataCache: {}, inProgressTaskCount: 3 },
      workspace: { getLeavesOfType: () => [] },
    },
  };
  const result = new Function("window", "document", `return ${expression};`)(window, document);
  assert.equal(result.queryIsMarker, true);
  assert.equal(result.candidateHasTarget, false);
  assert.equal(result.tasksState, "Warm");
  assert.equal(result.otherCache.inProgress, 3);
  assert.deepEqual(result.rowClasses, ["bob-cnp-row is-selected bob-cnp-dep-row"]);
  assert.doesNotMatch(JSON.stringify(result), /Private vault task|private-class|x\.md|abc/u);
});

test("gesture profiles define only the Depends-On bullet property in the private Bob config", () => {
  assert.equal(support.SCRATCH_BOB_CONFIG, "{}\n");
  assert.equal(support.SCRATCH_GESTURE_BOB_CONFIG, "properties:\n  - name: dependsOn\n    values: local_task_id\n");
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  assert.match(source, /safeChildEnvironment\(scenarioRoot, vault, landings \|\| bigNote \? landingMode\.LANDING_BOB_CONFIG : backgroundOnly \? support\.SCRATCH_BOB_CONFIG : support\.SCRATCH_GESTURE_BOB_CONFIG\)/u);
  assert.match(source, /fs\.writeFileSync\(bobConfig, bobConfigText/u);
});

test("dependency picker diagnostics stay sanitized", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const diagnostics = source.slice(source.indexOf("function dependencyPickerDiagnosticsExpression("), source.indexOf("async function dependencyEditGesture("));
  assert.doesNotMatch(diagnostics, /getValue\(\)/u);
  assert.doesNotMatch(diagnostics, /noticeText/u);
  assert.match(diagnostics, /noticeKnown/u);
  assert.match(diagnostics, /DEPENDENCY_KNOWN_NOTICES\)\}\.find\(\(known\)=>text\.startsWith\(known\)\)/u);
});

test("CDP sends virtual key codes for named keys used in Obsidian chords", async () => {
  const events = [];
  const client = {
    async call(method, params) {
      events.push({ method, params });
    },
  };

  await perf.sendKey(client, "Enter", "Enter", 2);
  await perf.sendKey(client, "End", "End", 2);

  assert.deepEqual(events.map(({ method, params }) => [
    method,
    params.type,
    params.key,
    params.code,
    params.modifiers,
    params.windowsVirtualKeyCode,
    params.nativeVirtualKeyCode,
  ]), [
    ["Input.dispatchKeyEvent", "rawKeyDown", "Enter", "Enter", 2, 13, 13],
    ["Input.dispatchKeyEvent", "keyUp", "Enter", "Enter", 2, 13, 13],
    ["Input.dispatchKeyEvent", "rawKeyDown", "End", "End", 2, 35, 35],
    ["Input.dispatchKeyEvent", "keyUp", "End", "End", 2, 35, 35],
  ]);
});

test("close-key diagnostics expose only the effective task Ctrl+Enter binding", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const diagnostic = source.slice(source.indexOf("async function installCloseKeyDiagnostic("), source.indexOf("async function closeGesture("));
  assert.match(diagnostic, /hotkeyManagerApiAvailable/);
  assert.match(diagnostic, /hasCtrlEnter/);
  assert.match(diagnostic, /getHotkeys\(commandId\)/);
  assert.match(diagnostic, /task-status-cycler:toggle-task-open-done/);
});

test("save gesture isolates a fresh edit and verifies adapter persistence after Ctrl+S", () => {
  assert.throws(() => perf.assertFreshSaveBoundary({ readable: false, contains: false }, "before the gesture"), /could not read/u);
  assert.throws(() => perf.assertFreshSaveBoundary({ readable: true, contains: true }, "before Ctrl+S"), /autosaved/u);
  assert.doesNotThrow(() => perf.assertFreshSaveBoundary({ readable: true, contains: false }, "before Ctrl+S"));
  const source = fs.readFileSync(path.join(__dirname, "obsidian-perf.cjs"), "utf8");
  const preparation = source.slice(source.indexOf("async function prepareSaveGesture("), source.indexOf("async function saveGesture("));
  const gesture = source.slice(source.indexOf("async function saveGesture("), source.indexOf("async function runOperationSample("));
  assert.match(preparation, /state\.path !== dailyNote/);
  assert.match(preparation, /e\.offsetToPos\(e\.getValue\(\)\.length\)/);
  assert.match(gesture, /adapterContainsExpression\(dailyNote, token\)/);
  assert.match(gesture, /chord\(client, "s", "KeyS", \{ ctrl: true \}, remainingMs\(saveDeadline\)\)/);
  assert.match(gesture, /"fresh-save-persisted", remainingMs\(saveDeadline\)/u);
  assert.equal(/setValue/.test(gesture), false);
});

test("CLI options have aliases, sorted help, and the full scenario matrix is default", () => {
  const parsed = perf.parseArgs(["-v", "/vault", "-r", "10", "-w", "3", "--fixture-date", "2026-11-30"]);
  assert.equal(parsed.scenario, null);
  assert.equal(parsed.idleMs, 1000);
  assert.equal(parsed.backgroundOnly, false);
  assert.equal(parsed.runs, 10);
  assert.equal(parsed.warmups, 3);
  assert.equal(parsed.fixtureDate, "2026-11-30");
  assert.equal(perf.parseArgs(["--help"]).help, true);
  assert.throws(() => perf.parseArgs(["-v", "/vault", "-s", "bad"]), /scenario/u);
  assert.throws(() => perf.parseArgs(["-v", "/vault", "--fixture-date", "2026-02-30"]), /real date/u);
  assert.equal(perf.parseArgs(["-v", "/vault", "-g", "-i", "70000"]).backgroundOnly, true);
  assert.equal(perf.parseArgs(["-v", "/vault", "-g", "-i", "70000"]).idleMs, 70000);
  assert.equal(perf.parseArgs(["-v", "/vault", "-p", "/tmp/plugins"]).pluginRoot, "/tmp/plugins");
  assert.equal(perf.parseArgs(["-v", "/vault", "--plugin-root", "/tmp/plugins"]).pluginRoot, "/tmp/plugins");
  assert.equal(perf.parseArgs(["-v", "/vault", "-i", ".5"]).idleMs, 0.5);
  assert.equal(perf.parseArgs(["-v", "/vault", "-g", "-i", "300000"]).idleMs, 300000);
  for (const value of ["0", "-1", "300001", "Infinity", "NaN", "1e3"]) {
    assert.throws(() => perf.parseArgs(["-v", "/vault", "-i", value]), /finite positive duration/u);
  }
  assert.throws(() => perf.parseArgs(["-v", "/vault", "-g", "-s", "third-party-only"]), /all-enabled scenario/u);
  const optionNames = [...perf.HELP_TEXT.matchAll(/^  -[a-z], --([a-z-]+)/gmu)].map((match) => match[1]);
  assert.deepEqual(optionNames, optionNames.slice().sort());
  assert.match(perf.HELP_TEXT, /--fixture-date DATE/u);
  assert.match(perf.HELP_TEXT, /--background-only/u);
  assert.match(perf.HELP_TEXT, /--idle-ms MS/u);
  assert.match(perf.HELP_TEXT, /--plugin-root PATH/u);
  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
  assert.match(packageJson.scripts["profile:obsidian"], /--experimental-websocket/u);
});

test("background-only control flow skips the gesture callback and renders explicit coverage", async () => {
  let gesturesCalled = false;
  const focused = await perf.runGesturePhase(true, async () => { gesturesCalled = true; return { steadyState: { walk: {} } }; });
  assert.deepEqual(focused, { requested: false, status: "not-requested", measurements: { status: "not-requested", steadyState: {} } });
  assert.equal(gesturesCalled, false);

  const full = await perf.runGesturePhase(false, async () => { gesturesCalled = true; return { steadyState: { walk: {} } }; });
  assert.equal(full.requested, true);
  assert.equal(full.status, "completed");
  assert.equal(gesturesCalled, true);

  const markdown = perf.makeMarkdown({
    schemaVersion: 1,
    profileMode: "background-only",
    provenance: { host: "athena", pluginSourceSha: "source-sha" },
    scenarios: [{
      id: "all-enabled",
      enablement: { enabledPluginIds: ["ledger-tools"], loadedPluginIds: ["ledger-tools"] },
      operations: { requested: false, status: "not-requested", unsupported: [] },
      measurements: focused.measurements,
      startup: { coldProcessLaunchMs: 100, rendererReloadToPluginsReadyMs: 200, idleWindowRequestedMs: 70000, idleWindowActualMs: 70012 },
      instrumentation: { incomplete: ["viewPluginFactory"] },
    }],
  });
  assert.match(markdown, /background profile/u);
  assert.match(markdown, /Gesture coverage: not requested/u);
  assert.match(markdown, /not a gesture matrix/u);
  assert.match(markdown, /Gesture measurements were not requested/u);
  assert.match(markdown, /70000\.00 ms requested, 70012\.00 ms actual/u);
  assert.doesNotMatch(markdown, /\| Operation \|/u);
});

test("maximum focused idle window stays within the bounded profiler timeout", () => {
  assert.equal(perf.MAX_IDLE_WINDOW_MS, 300_000);
  assert.ok(perf.MAX_IDLE_WINDOW_MS < perf.OVERALL_TIMEOUT_MS);
});

test("overall timeout covers the default three-scenario 10-run live-vault matrix", () => {
  assert.ok(perf.OVERALL_TIMEOUT_MS >= 180 * 60_000);
  assert.ok(perf.STARTUP_TIMEOUT_MS >= 300_000);
  assert.ok(perf.PLUGIN_TIMEOUT_MS >= 180_000);
  assert.match(perf.HELP_TEXT, /bounded to 180 minutes/u);
});

test("private scratch lives under a short temp parent so Chromium's singleton socket fits", () => {
  const parent = perf.privateTempParent();
  const root = path.join(parent, "bob-obsidian-perf-XXXXXX");
  for (const scenario of ["all-enabled", "without-metadata-menu-and-copy-chips", "third-party-only"]) {
    const socket = perf.chromeProfileSocketPath(root, scenario);
    assert.ok(socket.length <= 107, `Chrome singleton path is ${socket.length} bytes: ${socket}`);
    assert.match(socket, /\/s[123]\//u);
  }
  assert.match(parent, /(?:^|\/)tmp$/u);
});

test("sandbox arguments provide a writable /dev and keep the private network namespace", () => {
  const inputs = ["/tmp/bob-obsidian-perf-root", "/tmp/source-vault", [
    { temp: "/tmp/report.json.tmp" },
    { temp: "/tmp/report.md.tmp" },
  ], "/tmp/bob-obsidian-perf-root/home/.cargo/bin/bob", "/tmp/bob-obsidian-perf-root/xdg/runtime/Xauthority"];
  const args = perf.sandboxArguments(...inputs, false, false);
  assert.equal(args.includes("--unshare-net"), true);
  assert.equal(args.includes("--dev"), true);
  assert.equal(args[args.indexOf("--dev") + 1], "/dev");
  assert.equal(args.includes("/dev/shm"), true);
  assert.equal(args.includes("/tmp/bob-obsidian-perf-root/xdg/runtime/Xauthority"), true);
  assert.equal(args.includes("BOB_OBSIDIAN_PERF_KEY_DIAG"), false);
  const sourceBind = args.findIndex((value, index) => value === "/tmp/source-vault" && args[index - 1] === "--ro-bind");
  assert.ok(sourceBind > 0, "source vault must be read-only bound into the sandbox");
  assert.equal(args.some((value, index) => value === "/tmp/source-vault" && args[index - 1] === "--bind"), false);
  const diagnosticArgs = perf.sandboxArguments(...inputs, false, true);
  assert.equal(diagnosticArgs[diagnosticArgs.indexOf("BOB_OBSIDIAN_PERF_KEY_DIAG") + 1], "1");
  assert.equal(args[args.indexOf("BOB_OBSIDIAN_PERF_SOURCE_DIRTY") + 1], "0");
  const dirtyArgs = perf.sandboxArguments(...inputs, true, false);
  assert.equal(dirtyArgs[dirtyArgs.indexOf("BOB_OBSIDIAN_PERF_SOURCE_DIRTY") + 1], "1");
  const unprobedArgs = perf.sandboxArguments(...inputs, undefined, false);
  assert.equal(unprobedArgs.includes("BOB_OBSIDIAN_PERF_SOURCE_DIRTY"), false, "an unprobed parent must leave the child to fail closed");
});

test("cleanup allows /tmp roots and the configured sandbox root even when TMPDIR is nested", (t) => {
  const root = fs.mkdtempSync(path.join("/tmp", "bob-obsidian-perf-"));
  fs.writeFileSync(path.join(root, ".bob-obsidian-perf-owned"), "1\n");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const previous = process.env.BOB_OBSIDIAN_PERF_ROOT;
  process.env.BOB_OBSIDIAN_PERF_ROOT = root;
  t.after(() => {
    if (previous == null) delete process.env.BOB_OBSIDIAN_PERF_ROOT;
    else process.env.BOB_OBSIDIAN_PERF_ROOT = previous;
  });
  assert.equal(perf.cleanupOwnedRoot(root), null);
  assert.equal(fs.existsSync(root), false);
});

test("stopOwnedProcess reaps a non-detached child", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  await new Promise((resolve) => child.once("spawn", resolve));
  assert.equal(await perf.stopOwnedProcess(child), null);
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});

test("synthetic vault seeds Tasks and PRE probe rows for the review walk", (t) => {
  const root = temporaryDirectory();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tasksSource = path.join(root, "obsidian-tasks-plugin");
  fs.mkdirSync(tasksSource, { recursive: true });
  fs.writeFileSync(path.join(tasksSource, "manifest.json"), JSON.stringify({ id: "obsidian-tasks-plugin", version: "7.0.0" }));
  fs.writeFileSync(path.join(tasksSource, "main.js"), "module.exports = {};\n");
  const vimrcSource = path.join(root, "obsidian-vimrc-support");
  fs.mkdirSync(vimrcSource, { recursive: true });
  fs.writeFileSync(path.join(vimrcSource, "manifest.json"), JSON.stringify({ id: support.VIMRC_SUPPORT_PLUGIN_ID, version: "1.0.0" }));
  fs.writeFileSync(path.join(vimrcSource, "main.js"), "module.exports = {};\n");
  const vault = path.join(root, "vault");
  const fixture = support.writeSyntheticVault(vault, [{ id: "bob-ledger-tools" }], { tasksPluginDir: tasksSource, vimrcPluginDir: vimrcSource });
  assert.equal(fixture.tasksPlugin, true);
  assert.equal(fixture.vimrcPlugin, true);
  assert.equal(fixture.taskCount, 8);
  const daily = fs.readFileSync(path.join(vault, fixture.dailyPath), "utf8");
  assert.equal(daily.includes(support.probeTaskLine(1)), true);
  assert.equal(daily.includes(support.closeTaskLine()), true);
  assert.equal(daily.includes(support.dependencySourceLine()), true);
  assert.equal(fs.readFileSync(path.join(vault, fixture.otherPath), "utf8").includes(support.dependencyTargetLine()), true);
  assert.equal(daily.includes("Bob profiler typing anchor."), true);
  const enabled = JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
  assert.equal(enabled.includes(support.TASKS_PLUGIN_ID), true);
  assert.equal(enabled.includes(support.VIMRC_SUPPORT_PLUGIN_ID), true);
  const hotkeys = JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "hotkeys.json"), "utf8"));
  assert.deepEqual(hotkeys["task-status-cycler:toggle-task-open-done"], [{ modifiers: ["Ctrl"], key: "Enter" }]);
  assert.deepEqual(hotkeys["bob-navigation-hotkeys:edit-task-dependencies"], [{ modifiers: ["Ctrl", "Shift"], key: "D" }]);
  assert.match(fs.readFileSync(path.join(vault, "obsidian_vimrc.md"), "utf8"), /nnoremap \]s :bob_next_due<CR>/u);
  assert.equal(JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "plugins", support.VIMRC_SUPPORT_PLUGIN_ID, "data.json"), "utf8")).vimrcFileName, "obsidian_vimrc.md");
  assert.equal(JSON.parse(fs.readFileSync(path.join(vault, ".obsidian", "plugins", support.TASKS_PLUGIN_ID, "data.json"), "utf8")).globalFilter, "#task");
  assert.equal(perf.ensureProbeContent(vault).rowsAdded, 0);
  const missing = support.writeSyntheticVault(path.join(root, "empty"), [], { tasksPluginDir: path.join(root, "missing-tasks"), vimrcPluginDir: path.join(root, "missing-vimrc") });
  assert.equal(missing.tasksPlugin, false);
  assert.equal(missing.vimrcPlugin, false);
});

test("--lane-trace parses with and without background-only and is documented in help", () => {
  assert.equal(perf.parseArgs(["-v", "/vault"]).laneTrace, false);
  assert.equal(perf.parseArgs(["-v", "/vault", "-l"]).laneTrace, true);
  const focused = perf.parseArgs(["-v", "/vault", "--background-only", "--lane-trace", "-i", "70000"]);
  assert.equal(focused.laneTrace, true);
  assert.equal(focused.backgroundOnly, true);
  assert.equal(perf.parseArgs(["-v", "/vault", "-s", "all-enabled", "--lane-trace"]).laneTrace, true);
  assert.match(perf.HELP_TEXT, /^  -l, --lane-trace {12}Time every bob-ledger-tools burst lane run/mu);
  assert.match(perf.HELP_TEXT, /at least 50 ms overlaps it/u);
  assert.match(perf.HELP_TEXT, /reports the trace unavailable/u);
});

function laneTask(startMs, durationMs, window = "all-enabled:idle:idle:0") {
  return { window, startMs, durationMs };
}

test("index phase labels use the metadata-clean boundary and bucket every idle Long Task", () => {
  const idle = "all-enabled:idle:idle:0";
  const trace = {
    status: "active",
    reason: null,
    windows: [{ id: idle, startMs: 1000, endMs: 1500 }],
    runs: [],
    droppedRuns: 0,
    coordinatorReplaced: false,
  };
  const summary = support.laneTraceSummary(trace, [laneTask(1050, 80, idle), laneTask(1100, 90, idle), laneTask(1200, 70, idle)], idle, 50, { indexMetadataCleanMs: 100 });
  assert.deepEqual(summary.idle.indexPhases, {
    "pre-index": { longTaskCount: 1, byBucket: { unknown: 1 } },
    "post-index": { longTaskCount: 2, byBucket: { unknown: 2 } },
    unknown: { longTaskCount: 0, byBucket: {} },
  });
  assert.deepEqual(summary.idle.bucketTasks.map((task) => task.indexPhase), ["pre-index", "post-index", "post-index"]);
  const missingMarker = support.laneTraceSummary(trace, [laneTask(1050, 80, idle)], idle, 50, { indexMetadataCleanMs: null });
  assert.deepEqual(missingMarker.idle.indexPhases.unknown, { longTaskCount: 1, byBucket: { unknown: 1 } });
});

test("lane attribution needs an overlapping run of at least 50 ms; touching edges do not overlap", () => {
  const task = laneTask(100, 80); // 100..180
  const attribute = (runs) => support.attributeLaneLongTasks([task], runs)[0];
  assert.equal(attribute([{ lane: "a", startMs: 40, durationMs: 60 }]).lane, null, "a run ending exactly at the task start does not overlap");
  assert.equal(attribute([{ lane: "a", startMs: 180, durationMs: 60 }]).lane, null, "a run starting exactly at the task end does not overlap");
  assert.equal(attribute([{ lane: "a", startMs: 40, durationMs: 60.001 }]).lane, "a", "a sliver of overlap is enough");
  assert.equal(attribute([{ lane: "a", startMs: 179.999, durationMs: 50 }]).lane, "a");
  assert.equal(attribute([{ lane: "a", startMs: 110, durationMs: 50 }]).lane, "a", "exactly 50 ms qualifies");
  const short = attribute([{ lane: "a", startMs: 110, durationMs: 49.999 }]);
  assert.equal(short.lane, null, "runs under 50 ms never own a Long Task");
  assert.equal(short.shortLaneOverlap, true);
  assert.equal(attribute([]).shortLaneOverlap, false);
  const nested = attribute([
    { lane: "outer", startMs: 101, durationMs: 70 },
    { lane: "inner", startMs: 110, durationMs: 55 },
    { lane: "tiny", startMs: 120, durationMs: 2 },
  ]);
  assert.equal(nested.lane, "outer", "the qualifying run with the largest overlap owns the task");
  assert.equal(nested.shortLaneOverlap, false, "a short overlap is reported only for unattributed tasks");
  assert.equal(attribute([{ lane: "b", startMs: 120, durationMs: 50 }, { lane: "a", startMs: 110, durationMs: 50 }]).lane, "a", "the earliest run wins a tie");
});

test("lane trace summary reports idle, lane-attributed, and per-lane values for the idle window only", () => {
  const idle = "all-enabled:idle:idle:0";
  const trace = {
    status: "active",
    droppedRuns: 0,
    coordinatorReplaced: false,
    windows: [{ id: "startup", startMs: 0, endMs: 100 }, { id: idle, startMs: 100, endMs: 1000 }, { id: "between-gestures", startMs: 1000, endMs: 2000 }],
    runs: [
      { lane: "freshness-status-bar", startMs: 90, durationMs: 9 },
      { lane: "freshness-status-bar", startMs: 200, durationMs: 120 },
      { lane: "freshness-status-bar", startMs: 500, durationMs: 50 },
      { lane: "freshness-marks", startMs: 700, durationMs: 60 },
      { lane: "today-marks", startMs: 805, durationMs: 10 },
      { lane: "Daily/2026-12-04.md", startMs: 900, durationMs: 1 },
      { lane: "today-marks", startMs: 1500, durationMs: 300 },
      { lane: "bad", startMs: "x", durationMs: 1 },
    ],
  };
  const longTasks = [
    laneTask(50, 90, "startup"),
    laneTask(195, 130),
    laneTask(495, 60),
    laneTask(690, 75),
    laneTask(800, 55),
    laneTask(950, 51),
    laneTask(1490, 320, "between-gestures"),
  ];
  const summary = support.laneTraceSummary(trace, longTasks, idle);
  assert.equal(summary.status, "active");
  assert.equal(summary.reason, null);
  assert.equal(summary.minimumRunMs, 50);
  assert.equal(summary.tracedRuns, 7, "malformed runs are ignored");
  assert.deepEqual(summary.idle.longTasks, { count: 5, totalMs: 371, maxMs: 130 });
  assert.deepEqual(summary.idle.laneAttributed, { count: 3, totalMs: 265, maxMs: 130, byLane: { "freshness-status-bar": 2, "freshness-marks": 1 } });
  assert.deepEqual(summary.idle.unattributed, { count: 2, totalMs: 106, maxMs: 55, shortLaneOverlapCount: 1 });
  assert.equal(summary.idle.laneRunCount, 5, "runs outside the idle window do not count toward per-lane totals");
  assert.deepEqual(summary.idle.lanes, {
    "freshness-status-bar": { runs: 2, totalMs: 170, maxMs: 120, over50Ms: 1 },
    "freshness-marks": { runs: 1, totalMs: 60, maxMs: 60, over50Ms: 1 },
    "today-marks": { runs: 1, totalMs: 10, maxMs: 10, over50Ms: 0 },
    "unrecognized-lane": { runs: 1, totalMs: 1, maxMs: 1, over50Ms: 0 },
  });
  assert.equal(support.laneTraceKey("freshness-status-bar"), "freshness-status-bar");
  for (const unsafe of ["Daily/2026-12-04.md", "/home/user/bob", "", " lane", "x".repeat(81), null]) {
    assert.equal(support.laneTraceKey(unsafe), "unrecognized-lane");
  }
  assert.deepEqual(support.sanitizeReport({ laneTrace: summary }, ["/home/user"]), { laneTrace: summary }, "the sanitizer keeps every lane-trace field");
});

test("an unavailable lane trace still reports idle Long Tasks and never attributes them", () => {
  const idle = "all-enabled:idle:idle:0";
  const longTasks = [laneTask(150, 120), laneTask(400, 60), laneTask(20, 90, "startup")];
  for (const [trace, reason] of [[null, "not-installed"], [{ status: "unavailable", reason: "coordinator-missing" }, "coordinator-missing"], [{ status: "unavailable", reason: "/private/path" }, "not-installed"], [{ status: "unavailable", reason: "collect-failed" }, "collect-failed"]]) {
    assert.deepEqual(support.laneTraceSummary(trace, longTasks, idle), {
      status: "unavailable",
      reason,
      window: idle,
      minimumRunMs: 50,
      idle: {
        longTasks: { count: 2, totalMs: 180, maxMs: 120 },
        indexPhases: {
          "pre-index": { longTaskCount: 0, byBucket: {} },
          "post-index": { longTaskCount: 0, byBucket: {} },
          unknown: { longTaskCount: 2, byBucket: { unknown: 2 } },
        },
      },
    });
  }
  const markdown = perf.laneTraceMarkdown(support.laneTraceSummary({ status: "unavailable", reason: "coordinator-missing" }, longTasks, idle));
  assert.match(markdown.join("\n"), /Lane trace unavailable \(coordinator-missing\)\. Idle Long Tasks: 2/u);
});

test("traced profile Markdown renders the idle lane attribution and per-lane table", () => {
  const idle = "all-enabled:idle:idle:0";
  const laneTrace = support.laneTraceSummary({
    status: "active",
    windows: [{ id: idle, startMs: 0, endMs: 1000 }],
    runs: [{ lane: "freshness-status-bar", startMs: 100, durationMs: 130 }, { lane: "today-marks", startMs: 400, durationMs: 5 }],
  }, [laneTask(99, 140), laneTask(398, 60), laneTask(700, 70)], idle);
  const scenario = {
    id: "all-enabled",
    enablement: { enabledPluginIds: ["bob-ledger-tools"], loadedPluginIds: ["bob-ledger-tools"] },
    operations: { requested: false, status: "not-requested", unsupported: [] },
    measurements: { status: "not-requested", steadyState: {} },
    startup: { coldProcessLaunchMs: 100, rendererReloadToPluginsReadyMs: 200, idleWindowRequestedMs: 70000, idleWindowActualMs: 70012 },
    instrumentation: { incomplete: [] },
  };
  const report = { schemaVersion: 1, profileMode: "background-only", provenance: { host: "athena", pluginSourceSha: "source-sha" }, scenarios: [{ ...scenario, laneTrace }] };
  const markdown = perf.makeMarkdown(report);
  assert.match(markdown, /### Lane trace \(idle window\)/u);
  assert.match(markdown, /Idle Long Tasks: 3 \(270\.00 ms total, 140\.00 ms max\)\. Lane-attributed: 1 \(freshness-status-bar 1\)\. Not attributed: 2, of which 1 overlap only lane runs under 50 ms\./u);
  assert.match(markdown, /\| freshness-status-bar \| 1 \| 130\.00 \| 130\.00 \| 1 \| 1 \|/u);
  assert.match(markdown, /\| today-marks \| 1 \| 5\.00 \| 5\.00 \| 0 \| 0 \|/u);
  assert.doesNotMatch(perf.makeMarkdown({ ...report, scenarios: [scenario] }), /Lane trace/u, "untraced reports are unchanged");
});

test("subsystem buckets sanitize owners and functions, keeping freshness work identifiable", () => {
  assert.equal(support.sanitizeSubsystemOwner("bob-ledger-tools"), "bob-ledger-tools");
  assert.equal(support.sanitizeSubsystemOwner("obsidian-tasks-plugin"), "obsidian-tasks-plugin");
  assert.equal(support.sanitizeSubsystemOwner("obsidian"), "obsidian");
  for (const unsafe of ["Daily/2026-12-04.md", "/home/user/bob", "", " lane", "x".repeat(81), "../escape", "has space", null, 42]) {
    assert.equal(support.sanitizeSubsystemOwner(unsafe), null);
  }
  assert.equal(support.sanitizeSubsystemFunction("buildFreshnessMemo"), "buildFreshnessMemo");
  assert.equal(support.sanitizeSubsystemFunction("(anonymous)"), "(anonymous)");
  for (const unsafe of ["evil/path", "has space", "note name", "/abs/path", "", null, "x".repeat(200)]) {
    if (unsafe === "(anonymous)") continue;
    assert.equal(support.sanitizeSubsystemFunction(unsafe), null);
  }
  const managed = ["bob-ledger-tools", "bob-navigation-hotkeys"];
  const frame = (functionName, url, scriptId = "1") => ({ functionName, url, scriptId });
  assert.equal(
    support.subsystemBucketForFrame(frame("buildFreshnessMemo", "app://obsidian.md/plugins/bob-ledger-tools/main.js"), "bob-ledger-tools", managed, managed),
    "bob-ledger-tools:buildFreshnessMemo",
    "freshness memo work lands in an identifiable bob-ledger-tools bucket",
  );
  assert.equal(
    support.subsystemBucketForFrame(frame("", "app://obsidian.md/plugins/bob-ledger-tools/main.js"), "bob-ledger-tools", managed, managed),
    "bob-ledger-tools:(anonymous)",
  );
  assert.equal(
    support.subsystemBucketForFrame(frame("evil/path", "app://obsidian.md/plugins/bob-ledger-tools/main.js"), "bob-ledger-tools", managed, managed),
    "bob-ledger-tools",
    "an injected function name is dropped to owner-only",
  );
  assert.equal(
    support.subsystemBucketForFrame(frame("render", "app://obsidian.md/plugins/dataview/main.js"), "dataview", ["dataview"], managed),
    "dataview",
    "third-party frames carry no function name",
  );
  assert.equal(
    support.subsystemBucketForFrame(frame("render", "app://obsidian.md/app.js"), null, managed, managed),
    "obsidian",
    "Obsidian frames carry no function name",
  );
  assert.equal(support.subsystemBucketForFrame(frame("garbage collector", ""), null, [], []), "gc");
  assert.equal(support.subsystemBucketForFrame(frame("(idle)", ""), null, [], []), "program");
  assert.equal(support.subsystemBucketForFrame(frame("", ""), null, [], []), "unknown");
  assert.equal(
    support.subsystemBucketForFrame(frame("x", "app://obsidian.md/plugins/Daily/2026-12-04.md/main.js"), "Daily/2026-12-04.md", managed, managed),
    "unknown",
    "an injected owner never reaches a report",
  );
  assert.equal(support.isManagedSubsystemOwner("bob-ledger-tools", []), true);
  assert.equal(support.isManagedSubsystemOwner("dataview", []), false);
  assert.equal(support.isManagedSubsystemOwner("task-status-cycler", []), true);
});

test("profile clock alignment is explicit and interval edges align once", () => {
  assert.deepEqual(support.checkProfileClockAlignment(1000, 1005), { aligned: true, deltaMs: 5 });
  assert.deepEqual(support.checkProfileClockAlignment(1000, 5000).aligned, false);
  assert.deepEqual(support.checkProfileClockAlignment(null, 1000), { aligned: false, deltaMs: null });
  assert.deepEqual(support.profileSampleTimes({ timeDeltas: [10000, 20000] }, 1000), [1010, 1030]);
  assert.equal(support.profileSampleTimes(null, 1000), null);
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: "memo", url: "app://obsidian.md/plugins/bob-ledger-tools/main.js", scriptId: "10" } },
      { id: 2, callFrame: { functionName: "paint", url: "app://obsidian.md/app.js", scriptId: "20" } },
    ],
    samples: [1, 2],
    timeDeltas: [10000, 10000],
  };
  const owners = new Map([["10", "bob-ledger-tools"]]);
  const managed = ["bob-ledger-tools"];
  const tasks = [{ window: "w", startMs: 1010, durationMs: 20, lane: null, shortLaneOverlap: false }];
  const ranked = support.bucketIdleLongTasks(tasks, profile, 1000, ["bob-ledger-tools"], owners, managed);
  assert.equal(ranked[0].bucket, "bob-ledger-tools:memo");
  assert.deepEqual(ranked[0].topBuckets.map((row) => row.bucket), ["bob-ledger-tools:memo", "obsidian"]);
  const atStart = support.bucketIdleLongTasks([{ window: "w", startMs: 1010, durationMs: 60 }], profile, 1000, ["bob-ledger-tools"], owners, managed);
  assert.equal(atStart[0].topBuckets.length, 2, "a sample at the task start is included");
  const atEnd = support.bucketIdleLongTasks([{ window: "w", startMs: 900, durationMs: 120 }], profile, 1000, ["bob-ledger-tools"], owners, managed);
  assert.deepEqual(atEnd[0].topBuckets.map((row) => row.bucket), ["bob-ledger-tools:memo"], "a sample exactly at the task end is excluded");
  const summary = support.laneTraceSummary(
    { status: "active", windows: [{ id: "w", startMs: 1002, endMs: 2000 }], runs: [] },
    [{ window: "w", startMs: 1010, durationMs: 80 }],
    "w",
    50,
    { profile, profileStartPerfMs: 1000, knownPluginIds: ["bob-ledger-tools"], scriptOwners: owners, managedIds: managed },
  );
  assert.equal(summary.profileClock.aligned, true);
  assert.equal(summary.idle.buckets["bob-ledger-tools:memo"].longTasks, 1);
  const misaligned = support.laneTraceSummary(
    { status: "active", windows: [{ id: "w", startMs: 9000, endMs: 9999 }], runs: [] },
    [{ window: "w", startMs: 9010, durationMs: 80 }],
    "w",
    50,
    { profile, profileStartPerfMs: 1000, knownPluginIds: ["bob-ledger-tools"], scriptOwners: owners, managedIds: managed },
  );
  assert.equal(misaligned.profileClock.aligned, false);
});

test("bucket ranking keeps the top bucket and top three with milliseconds", () => {
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: "a", url: "app://obsidian.md/plugins/bob-ledger-tools/main.js", scriptId: "1" } },
      { id: 2, callFrame: { functionName: "b", url: "app://obsidian.md/plugins/dataview/main.js", scriptId: "2" } },
      { id: 3, callFrame: { functionName: "c", url: "app://obsidian.md/app.js", scriptId: "3" } },
      { id: 4, callFrame: { functionName: "d", url: "", scriptId: "4" } },
    ],
    samples: [1, 1, 2, 3, 4],
    timeDeltas: [20000, 20000, 10000, 10000, 10000],
  };
  const owners = new Map([["1", "bob-ledger-tools"], ["2", "dataview"]]);
  const ranked = support.bucketIdleLongTasks(
    [{ window: "w", startMs: 1000, durationMs: 100 }],
    profile,
    1000,
    ["bob-ledger-tools", "dataview"],
    owners,
    ["bob-ledger-tools"],
  );
  assert.equal(ranked[0].bucket, "bob-ledger-tools:a");
  assert.equal(ranked[0].bucketMs, 40);
  assert.deepEqual(ranked[0].topBuckets.map((row) => [row.bucket, row.ms]), [
    ["bob-ledger-tools:a", 40],
    ["dataview", 10],
    ["obsidian", 10],
  ]);
  const summary = support.laneTraceSummary(
    { status: "active", windows: [{ id: "w", startMs: 0, endMs: 5000 }], runs: [] },
    [{ window: "w", startMs: 1000, durationMs: 100 }],
    "w",
    50,
    { profile, profileStartPerfMs: 1000, knownPluginIds: ["bob-ledger-tools", "dataview"], scriptOwners: owners, managedIds: ["bob-ledger-tools"] },
  );
  assert.equal(summary.idle.buckets["bob-ledger-tools:a"].longTasks, 1);
  assert.equal(summary.idle.buckets["bob-ledger-tools:a"].sampledMs, 40);
});

test("untraced reports stay unchanged while traced reports carry buckets", () => {
  const idle = "all-enabled:idle:idle:0";
  const scenario = {
    id: "all-enabled",
    enablement: { enabledPluginIds: ["bob-ledger-tools"], loadedPluginIds: ["bob-ledger-tools"] },
    operations: { requested: false, status: "not-requested", unsupported: [] },
    measurements: { status: "not-requested", steadyState: {} },
    startup: { coldProcessLaunchMs: 100, rendererReloadToPluginsReadyMs: 200, idleWindowRequestedMs: 70000, idleWindowActualMs: 70012 },
    instrumentation: { incomplete: [] },
  };
  const untraced = perf.makeMarkdown({ schemaVersion: 1, profileMode: "background-only", provenance: { host: "athena", pluginSourceSha: "s" }, scenarios: [scenario] });
  assert.doesNotMatch(untraced, /Lane trace/u);
  assert.doesNotMatch(untraced, /Subsystem bucket/u);
  const trace = support.laneTraceSummary(
    { status: "active", windows: [{ id: idle, startMs: 0, endMs: 1000 }], runs: [{ lane: "freshness-status-bar", startMs: 100, durationMs: 130 }] },
    [{ window: idle, startMs: 99, durationMs: 140 }],
    idle,
    50,
    {
      profile: {
        nodes: [{ id: 1, callFrame: { functionName: "memo", url: "app://obsidian.md/plugins/bob-ledger-tools/main.js", scriptId: "1" } }],
        samples: [1],
        timeDeltas: [60000],
      },
      profileStartPerfMs: 90,
      knownPluginIds: ["bob-ledger-tools"],
      scriptOwners: new Map([["1", "bob-ledger-tools"]]),
      managedIds: ["bob-ledger-tools"],
    },
  );
  const markdown = perf.makeMarkdown({ schemaVersion: 1, profileMode: "background-only", provenance: { host: "athena", pluginSourceSha: "s" }, scenarios: [{ ...scenario, laneTrace: trace }] });
  assert.match(markdown, /Subsystem bucket/u);
  assert.match(markdown, /bob-ledger-tools:memo/u);
  const json = JSON.stringify(support.sanitizeReport({ laneTrace: trace, noteText: "SENTINEL_PRIVATE", notePath: "/vault/secret.md" }, ["/vault"]));
  assert.equal(json.includes("SENTINEL_PRIVATE"), false);
  assert.equal(json.includes("/vault/secret.md"), false);
  assert.equal(json.includes("bob-ledger-tools:memo"), true);
});

test("a coordinator-free control still buckets idle Long Tasks from its CPU profile", () => {
  const idle = "all-enabled:idle:idle:0";
  const profile = {
    nodes: [{ id: 1, callFrame: { functionName: "memo", url: "app://obsidian.md/plugins/bob-ledger-tools/main.js", scriptId: "1" } }],
    samples: [1],
    timeDeltas: [60000],
  };
  const options = {
    profile,
    profileStartPerfMs: 90,
    knownPluginIds: ["bob-ledger-tools"],
    scriptOwners: new Map([["1", "bob-ledger-tools"]]),
    managedIds: ["bob-ledger-tools"],
  };
  const trace = support.laneTraceSummary(
    { status: "unavailable", reason: "coordinator-missing", windows: [{ id: idle, startMs: 0, endMs: 1000 }] },
    [{ window: idle, startMs: 99, durationMs: 140 }],
    idle,
    50,
    options,
  );
  assert.equal(trace.status, "unavailable");
  assert.equal(trace.idle.buckets["bob-ledger-tools:memo"].longTasks, 1);
  const markdown = perf.laneTraceMarkdown(trace).join("\n");
  assert.match(markdown, /Lane trace unavailable \(coordinator-missing\)/u);
  assert.match(markdown, /bob-ledger-tools:memo/u);
});
