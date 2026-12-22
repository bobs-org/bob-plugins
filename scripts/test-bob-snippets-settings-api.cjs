"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  helpers,
  notices,
  makeWordEntry,
  snapshotFromEntries,
} = require("./bob-snippets-test-helpers.cjs");

test("settings defaults honor the accepted plan decisions", () => {
  const defaults = helpers.snippetsDefaultSettings();
  assert.equal(defaults.directTabMode, "follow");
  assert.deepEqual(defaults.directTabDenylist, []);
  assert.deepEqual(defaults.directTabAllowlist, []);
  assert.equal(defaults.enableCtrlGLeader, true);
  assert.equal(defaults.skipTables, true);
  assert.equal(defaults.showTabstopHints, true);
  assert.equal(defaults.showExpansionShimmer, true);
});

test("settings sanitize keeps plan defaults and drops bad shapes", () => {
  const cleaned = helpers.snippetsSanitizeSettings({
    directTabMode: "bogus",
    directTabDenylist: "fe",
    directTabAllowlist: ["--"],
    enableCtrlGLeader: false,
    skipTables: 0,
  });
  assert.equal(cleaned.directTabMode, "follow");
  assert.deepEqual(cleaned.directTabDenylist, []);
  assert.deepEqual(cleaned.directTabAllowlist, ["--"]);
  assert.equal(cleaned.enableCtrlGLeader, false);
  assert.equal(cleaned.skipTables, true);
  assert.equal(helpers.snippetsNormalizeDirectTabMode("picker-only"), "picker-only");
  assert.equal(helpers.snippetsSettingsDirectTabModeLabel("follow"), "Follow snipstop config");
});

test("settings trigger lists round-trip through comma text", () => {
  assert.deepEqual(helpers.snippetsParseTriggerList("fe, -- ,cb"), ["fe", "--", "cb"]);
  assert.deepEqual(helpers.snippetsParseTriggerList(""), []);
  assert.equal(helpers.snippetsFormatTriggerList(["fe", "--"]), "fe, --");
});

test("settings status banner counts and quarantines without bodies", () => {
  const snapshot = snapshotFromEntries(
    [makeWordEntry("fe", "for example"), makeWordEntry("--", "\u2014")],
    { revision: "a1b2c3d4e5", skippedCount: 2 },
  );
  const ok = helpers.snippetsSettingsStatusText(snapshot, { kind: "ok" });
  assert.match(ok, /2 snippets/);
  assert.match(ok, /a1b2c3d4/);
  assert.match(ok, /quarantined/);
  assert.doesNotMatch(ok, /for example/);
  const stale = helpers.snippetsSettingsStatusText(snapshot, { kind: "stale", reason: "x" });
  assert.match(stale, /Stale/);
  assert.doesNotMatch(stale, /for example/);
  const fallback = helpers.snippetsSettingsStatusText(snapshot, { kind: "fallback" });
  assert.match(fallback, /Fallback/);
});

test("committing changed paths restarts the watcher, reloads and refreshes the Settings banner", async () => {
  const plugin = new helpers.BobSnippetsPlugin({});
  plugin.settings = helpers.snippetsDefaultSettings();
  plugin.status = { kind: "fallback" };
  const calls = [];
  plugin.saveData = async () => calls.push("save");
  plugin.store = {
    updateSettings(settings) { this.settings = settings; },
    startWatch() { calls.push("watch"); },
    async reload() {
      calls.push("reload");
      this.status = { kind: "ok" };
      this.snapshot = snapshotFromEntries([makeWordEntry("fe", "private")], { revision: "rev-" + calls.length });
    },
  };
  const tab = new helpers.SnippetsSettingTab({}, plugin);
  const container = { empty() { this.settings = {}; } };
  tab.containerEl = container;
  const banner = () => container.settings["Snippet catalog"];
  tab.display();
  assert.match(banner().desc, /Fallback/);
  for (const [label, key, value] of [
    ["snippets.yml config path", "configPath", "/new/snippets.yml"],
    ["Snipstop executable path", "executablePath", "/new/snipstop"],
  ]) {
    const input = container.settings[label].inputEl;
    input.value = value;
    await input.change();
    assert.equal(plugin.store.settings[key], value);
    assert.deepEqual(calls, ["save", "watch", "reload"]);
    assert.match(banner().desc, /rev-3/);
    calls.length = 0;
    await plugin.updateSnippetSettings({ [key]: value });
    assert.deepEqual(calls, ["save"]);
    calls.length = 0;
  }
  await banner().buttons.Reload();
  assert.match(banner().desc, /rev-1/);
  assert.deepEqual(calls, ["reload"]);
  assert.deepEqual(notices, []);
});

test("only interactive reloads show a redacted status notice", async () => {
  const plugin = new helpers.BobSnippetsPlugin({ workspace: { onLayoutReady() {} } });
  const commands = {};
  plugin.addCommand = cmd => { commands[cmd.id] = cmd.callback; };
  await plugin.onload();
  try {
    const snapshot = snapshotFromEntries([makeWordEntry("fe", "private body")], { revision: "abc123456789" });
    plugin.store.snapshot = snapshot;
    plugin.store.status = { kind: "ok" };
    plugin.store.reload = async () => plugin.store;
    await plugin.api.snippets.reload();
    assert.deepEqual(notices, []);
    await commands["reload-catalog"]();
    plugin.store.status = { kind: "stale", reason: "private diagnostic" };
    plugin.snippetsCtrlGLeader.handleLeaderKey({ key: "R" });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(notices, [
      "1 snippets · obsidian · abc12345",
      "Stale · reload failed (1 snippets · obsidian · abc12345)",
    ]);
  } finally {
    notices.length = 0;
    plugin.onunload();
  }
});

test("hint toggles refresh each open Markdown editor once and resync the active pill", async () => {
  const active = { editor: { cm: {} } };
  const other = { editor: { cm: {} } };
  const workspace = {
    getActiveViewOfType: () => active,
    getLeavesOfType: type => type === "markdown" ? [{ view: active }, { view: other }, { view: {} }] : [],
  };
  const plugin = new helpers.BobSnippetsPlugin({ workspace });
  plugin.settings = helpers.snippetsDefaultSettings();
  const calls = [];
  plugin.cm6Extension = { refreshView(view) { calls.push(view); } };
  plugin.statusPill = { syncFromView(view) { calls.push(["pill", view]); } };
  await plugin.updateSnippetSettings({ showTabstopHints: false });
  await plugin.updateSnippetSettings({ showTabstopHints: false });
  assert.deepEqual(calls, [active.editor.cm, other.editor.cm, ["pill", active.editor.cm]]);
});

test("api.snippets v1 is frozen and serves live snapshot and status", () => {
  const BobSnippetsPlugin = helpers.BobSnippetsPlugin;
  const plugin = Object.create(BobSnippetsPlugin.prototype);
  const snapshot = snapshotFromEntries([makeWordEntry("fe", "for example")], { revision: "rev-9" });
  plugin.settings = helpers.snippetsDefaultSettings();
  plugin.snapshot = snapshot;
  plugin.status = { kind: "ok", reason: "cli" };
  plugin.store = {
    snapshot,
    status: plugin.status,
    reload: async () => plugin.store,
  };
  const api = plugin.snippetsBuildApi();
  assert.ok(Object.isFrozen(api));
  assert.ok(Object.isFrozen(api.snippets));
  assert.equal(api.snippets.version, 1);
  assert.equal(api.snippets.snapshot.revision, "rev-9");
  assert.equal(api.snippets.status.kind, "ok");
  for (const method of ["resolveAt", "rankPicker", "isSessionActive", "openPicker", "reload", "onChange"]) {
    assert.equal(typeof api.snippets[method], "function");
  }
  const match = api.snippets.resolveAt("fe", 2, {});
  assert.ok(match && match.entry && match.entry.trigger === "fe");
  assert.ok(Array.isArray(api.snippets.rankPicker("fe")));
  const next = snapshotFromEntries([makeWordEntry("ta", "thanks")], { revision: "rev-10" });
  plugin.store.snapshot = next;
  assert.equal(api.snippets.snapshot.revision, "rev-10");
  assert.throws(() => {
    api.snippets.version = 2;
  });
});

test("api onChange subscribes and unsubscribes without throwing listeners", () => {
  const BobSnippetsPlugin = helpers.BobSnippetsPlugin;
  const plugin = Object.create(BobSnippetsPlugin.prototype);
  plugin.settings = helpers.snippetsDefaultSettings();
  plugin.snapshot = snapshotFromEntries([makeWordEntry("fe", "for example")]);
  plugin.status = { kind: "ok" };
  plugin.store = { snapshot: plugin.snapshot, status: plugin.status, reload: async () => plugin.store };
  const api = plugin.snippetsBuildApi();
  let calls = 0;
  const off = api.snippets.onChange(() => {
    calls += 1;
  });
  plugin.snippetsNotifyApiListeners();
  assert.equal(calls, 1);
  off();
  plugin.snippetsNotifyApiListeners();
  assert.equal(calls, 1);
  const badOff = api.snippets.onChange(null);
  assert.equal(typeof badOff, "function");
  badOff();
});

test("api resolveAt and rankPicker never throw on bad input", () => {
  const BobSnippetsPlugin = helpers.BobSnippetsPlugin;
  const plugin = Object.create(BobSnippetsPlugin.prototype);
  plugin.settings = helpers.snippetsDefaultSettings();
  plugin.snapshot = snapshotFromEntries([makeWordEntry("fe", "for example")]);
  plugin.status = { kind: "ok" };
  plugin.store = { snapshot: plugin.snapshot, status: plugin.status, reload: async () => plugin.store };
  const api = plugin.snippetsBuildApi();
  assert.doesNotThrow(() => api.snippets.resolveAt(null, -1, null));
  assert.doesNotThrow(() => api.snippets.rankPicker(null));
  for (const view of [undefined, null, {}, { state: {} }]) assert.equal(api.snippets.isSessionActive(view), false);
  assert.doesNotThrow(() => api.snippets.openPicker());
});

test("api-changed emission targets the frozen event name", () => {
  const BobSnippetsPlugin = helpers.BobSnippetsPlugin;
  const plugin = Object.create(BobSnippetsPlugin.prototype);
  const seen = [];
  plugin.app = {
    workspace: {
      trigger: (name) => {
        seen.push(name);
      },
    },
  };
  plugin.snippetsEmitApiChanged();
  assert.deepEqual(seen, ["bob-snippets:api-changed"]);
});

test("built plugin registers the four literal palette commands", () => {
  const mainPath = path.join(__dirname, "..", "plugins", "bob-snippets", "main.js");
  const source = fs.readFileSync(mainPath, "utf8");
  for (const id of ["insert-snippet", "expand-at-cursor", "reload-catalog", "open-config"]) {
    assert.match(source, new RegExp("id: \"" + id + "\""));
  }
  assert.match(source, /Insert snippet/);
  assert.match(source, /name: "Expand snippet at cursor"/);
  assert.match(source, /name: "Reload snippet catalog"/);
  assert.match(source, /name: "Open snippets\.yml"/);
  assert.match(source, /bob-snippets:api-changed/);
});
