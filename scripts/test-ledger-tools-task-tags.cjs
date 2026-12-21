// api.taskTags v1: catalog cache, stale-while-revalidate fetch, persisted
// restore, reserved-three fallback, retired-row filtering, old-bob
// behavior, and the effective-clock resolver. The fallback fixture is
// generated from `bob tags -f json` (see
// scripts/fixtures/task_tags/fallback.config.yml); the bob-cli parity case
// is skipped without a checkout (BOB_CLI_SKIP).
require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const {
  LedgerToolsPlugin,
  makeFreshnessApp,
} = require("./ledger-tools-harness.cjs");
const { BOB_CLI_DIR, BOB_CLI_SKIP } = require("./bob-cli-checkout.cjs");

class TestMarkdownView {}
class TestPlugin {
  constructor(app) {
    this.app = app;
  }
}

const EDITOR_INFO_FIELD = {};
const LIVE_PREVIEW_FIELD = {};

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      MarkdownView: TestMarkdownView,
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField: EDITOR_INFO_FIELD,
      editorLivePreviewField: LIVE_PREVIEW_FIELD,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value },
      StateEffect: { define: () => ({ of: (value) => ({ value }) }) },
      RangeSetBuilder: class {
        constructor() {
          this.adds = [];
        }

        add(from, to, value) {
          this.adds.push({ from, to, value });
        }

        finish() {
          return this.adds;
        }
      },
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: { none: {}, mark: (spec) => spec, widget: (spec) => spec },
      WidgetType: class {},
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: () => null }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let RequiredPlugin;
try {
  RequiredPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}

const {
  taskTagsDecodeReport,
  taskTagsFallbackReport,
  taskTagsMapClockResolution,
} = RequiredPlugin.helpers;

const FIXTURE_PATH = path.join(
  __dirname,
  "../plugins/bob-ledger-tools/scripts/fixtures/task_tags/fallback.json",
);
const FIXTURE_CONFIG_PATH = path.join(
  __dirname,
  "../plugins/bob-ledger-tools/scripts/fixtures/task_tags/fallback.config.yml",
);
const FIXTURE_TEXT = fs.readFileSync(FIXTURE_PATH, "utf8");
const FIXTURE = JSON.parse(FIXTURE_TEXT);
const FAKE_BOB = path.join(__dirname, "fixtures/fake-bob.cjs");

function eventSource() {
  const handlers = new Map();
  return {
    on(event, callback) {
      const ref = { event, callback };
      const list = handlers.get(event) || [];
      list.push(ref);
      handlers.set(event, list);
      return ref;
    },
    offref(ref) {
      const list = handlers.get(ref.event) || [];
      handlers.set(ref.event, list.filter((item) => item !== ref));
    },
  };
}

function makePlugin() {
  const app = makeFreshnessApp({ tasks: [] });
  const vault = eventSource();
  const metadata = eventSource();
  const workspace = eventSource();
  app.vault = { adapter: { basePath: "/fixture-vault" }, on: vault.on.bind(vault), offref: vault.offref.bind(vault) };
  app.metadataCache = { on: metadata.on.bind(metadata), offref: metadata.offref.bind(metadata) };
  app.workspace = { on: workspace.on.bind(workspace), offref: workspace.offref.bind(workspace) };
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.registerEvent = () => {};
  plugin.apiStatsBobPath = () => ({ path: FAKE_BOB, source: "test" });
  plugin.statsVaultBasePath = () => "/fixture-vault";
  const store = {};
  plugin.loadLedgerToolsPluginData = async () => ({ ...store });
  plugin.saveLedgerToolsPluginDataPatch = async (patch) => {
    Object.assign(store, patch);
    return { ...store };
  };
  return { plugin, store };
}

async function flushMicrotasks() {
  for (let index = 0; index < 16; index += 1) await Promise.resolve();
}

async function withFakeBob(env, run) {
  const keys = ["FAKE_BOB_STDOUT", "FAKE_BOB_STDERR", "FAKE_BOB_EXIT", "FAKE_BOB_LOG_FILE", "FAKE_BOB_SLEEP_MS"];
  const prior = {};
  for (const key of keys) prior[key] = process.env[key];
  for (const key of keys) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    return await run();
  } finally {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

function spawnLogCalls(logPath) {
  try {
    const text = fs.readFileSync(logPath, "utf8").trim();
    if (!text) return [];
    return text.split("\n").map((line) => JSON.parse(line));
  } catch (error) {
    return [];
  }
}

test("the shipped fallback equals the checked-in generated fixture", () => {
  assert.deepEqual(taskTagsFallbackReport(), FIXTURE);
  assert.ok(Object.isFrozen(taskTagsFallbackReport()));
});

test("the fallback fixture matches bob-cli output for the three-reserved config", { skip: BOB_CLI_SKIP }, () => {
  const stdout = execFileSync(
    "cargo",
    ["run", "-q", "--", "tags", "-f", "json"],
    {
      cwd: BOB_CLI_DIR,
      env: { ...process.env, BOB_CONFIG_FILE: FIXTURE_CONFIG_PATH },
      encoding: "utf8",
      timeout: 300000,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  assert.deepEqual(JSON.parse(stdout), FIXTURE);
});

test("decode accepts a schema 1 report and rejects the rest", () => {
  const good = taskTagsDecodeReport(FIXTURE_TEXT, "");
  assert.equal(good.ok, true);
  assert.equal(good.report.tags.length, 3);
  assert.deepEqual(good.report.tags.map((entry) => entry.name), ["agent", "off", "on"]);
  assert.equal(good.report.deprecated.length, 3);
  assert.ok(good.report.bob_owned.length > 0);
  assert.ok(Object.isFrozen(good.report));
  assert.ok(Object.isFrozen(good.report.tags));
  assert.deepEqual(taskTagsDecodeReport("not json", "boom").code, "bad-json");
  assert.deepEqual(
    taskTagsDecodeReport(JSON.stringify({ ...FIXTURE, schema_version: 2 }), "").code,
    "schema-mismatch",
  );
  assert.deepEqual(
    taskTagsDecodeReport(JSON.stringify({ ...FIXTURE, tags: null }), "").code,
    "bad-shape",
  );
  assert.deepEqual(
    taskTagsDecodeReport("{}", "error: unrecognized subcommand 'tags'\n  tip: a similar subcommand exists: 'task'\n", 2).code,
    "unknown-command",
  );
  // A nonzero exit without the unrecognized-subcommand marker is not old bob.
  assert.notEqual(taskTagsDecodeReport("{}", "boom", 1).code, "unknown-command");
  assert.notEqual(
    taskTagsDecodeReport("{}", "error: unrecognized subcommand 'tags'", 0).code,
    "unknown-command",
  );
});

test("decode sanitizes rows without rejecting the report", () => {
  const payload = {
    ...FIXTURE,
    source: "mystery",
    tags: [
      ...FIXTURE.tags,
      { name: "", tag: "#empty" },
      { name: "noname" },
      { name: "weird", tag: "#weird", hue: "chartreuse", group: "crew", origin: "config", accelerator: "", listed: true, reserved: false },
    ],
    warnings: [{ message: "kept" }, "plain", 42, {}],
  };
  const decoded = taskTagsDecodeReport(JSON.stringify(payload), "");
  assert.equal(decoded.ok, true);
  assert.equal(decoded.report.tags.length, FIXTURE.tags.length + 1);
  const weird = decoded.report.tags.find((row) => row.name === "weird");
  assert.deepEqual(
    { hue: weird.hue, group: weird.group, origin: weird.origin, accelerator: weird.accelerator },
    { hue: null, group: "crew", origin: "config", accelerator: null },
  );
  assert.equal(decoded.report.source, "builtin");
  assert.deepEqual(decoded.report.warnings, [{ message: "kept" }, { message: "plain" }]);
});

test("the namespace surface is versioned and never throws", () => {
  const { plugin } = makePlugin();
  const api = plugin.taskTagsApi();
  assert.equal(api.version, 1);
  for (const key of ["available", "fetch", "snapshot", "onChange", "effectiveClock"]) {
    assert.equal(typeof api[key], "function", key);
  }
  assert.deepEqual(api.available(), { available: true, reason: "" });
  const snapshot = api.snapshot();
  assert.equal(snapshot.source, "fallback");
  assert.equal(snapshot.fetchedAt, null);
  assert.deepEqual(snapshot.report, FIXTURE);
  assert.deepEqual(api.effectiveClock("note.md", "- [ ] Plain task"), {
    clock: "on",
    source: "default",
    sourceName: null,
  });
  assert.deepEqual(api.effectiveClock("note.md", "- [ ] Off task #off"), {
    clock: "off",
    source: "tag",
    sourceName: null,
  });
});

test("concurrent fetches share one spawn and persist the win", async () => {
  const { plugin, store } = makePlugin();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "task-tags-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  await withFakeBob({ FAKE_BOB_STDOUT: FIXTURE_TEXT, FAKE_BOB_LOG_FILE: logPath }, async () => {
    const [first, second] = await Promise.all([
      plugin.apiTaskTagsFetch(),
      plugin.apiTaskTagsFetch(),
    ]);
    assert.equal(first.error, null);
    assert.equal(first.stale, false);
    assert.deepEqual(first.report, FIXTURE);
    assert.deepEqual(second.report, FIXTURE);
    const calls = spawnLogCalls(logPath);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].argv, ["tags", "-f", "json"]);
  });
  fs.rmSync(tempDir, { recursive: true, force: true });
  assert.deepEqual(store.taskTags.report, FIXTURE);
  assert.ok(Number.isFinite(store.taskTags.fetchedAt));
  const snapshot = plugin.apiTaskTagsSnapshot();
  assert.equal(snapshot.source, "live");
  assert.deepEqual(snapshot.report, FIXTURE);
});

test("a cached report resolves stale while one revalidation refreshes", async () => {
  const { plugin } = makePlugin();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "task-tags-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  const seen = [];
  const unsubscribe = plugin.onTaskTagsChange((snapshot, reason) => {
    seen.push({ source: snapshot.source, reason });
  });
  try {
    await withFakeBob({ FAKE_BOB_STDOUT: FIXTURE_TEXT, FAKE_BOB_LOG_FILE: logPath }, async () => {
      const first = await plugin.apiTaskTagsFetch();
      assert.equal(first.stale, false);
      const second = await plugin.apiTaskTagsFetch();
      assert.equal(second.stale, true);
      assert.deepEqual(second.report, FIXTURE);
      for (let waited = 0; plugin.taskTagsFlight && waited < 200; waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(plugin.taskTagsFlight, null);
      assert.deepEqual(seen, [{ source: "live", reason: "fetch" }]);
      assert.equal(spawnLogCalls(logPath).length, 2);
    });
  } finally {
    unsubscribe();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("a failed spawn falls back to the persisted report", async () => {
  const persisted = {
    report: { ...FIXTURE, source: "builtin" },
    fetchedAt: 1700000000000,
  };
  const { plugin } = makePlugin();
  plugin.loadLedgerToolsPluginData = async () => ({ taskTags: persisted });
  let saved = null;
  plugin.saveLedgerToolsPluginDataPatch = async (patch) => {
    saved = patch;
    return patch;
  };
  await withFakeBob({ FAKE_BOB_STDOUT: "not json", FAKE_BOB_EXIT: 1 }, async () => {
    const result = await plugin.apiTaskTagsFetch();
    assert.equal(result.stale, false);
    assert.deepEqual(result.report, persisted.report);
    assert.equal(result.error.code, "bad-json");
  });
  assert.equal(saved, null, "a failed fetch persists nothing");
  const snapshot = plugin.apiTaskTagsSnapshot();
  assert.equal(snapshot.source, "persisted");
  assert.equal(snapshot.fetchedAt, persisted.fetchedAt);
});

test("stale retired rows are filtered out of decoded desktop reports", () => {
  const staleRow = (name) => ({
    name,
    tag: `#${name}`,
    description: "retired",
    accelerator: null,
    origin: "builtin",
    group: "agent",
    hue: "violet",
    listed: true,
    reserved: true,
  });
  const payload = {
    ...FIXTURE,
    tags: [
      FIXTURE.tags[0],
      staleRow("agent_plan"),
      staleRow("AGENT_RESEARCH"),
      ...FIXTURE.tags.slice(1),
    ],
  };
  const decoded = taskTagsDecodeReport(JSON.stringify(payload), "");
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.report.tags.map((entry) => entry.name), ["agent", "off", "on"]);
});

test("stale retired rows are filtered out of the persisted last-good report", async () => {
  const { plugin } = makePlugin();
  const stale = {
    report: {
      ...FIXTURE,
      tags: [
        ...FIXTURE.tags,
        { name: "agent_plan", tag: "#agent_plan", description: "", accelerator: null, origin: "builtin", group: "agent", hue: "violet", listed: true, reserved: true },
      ],
    },
    fetchedAt: 1700000000000,
  };
  plugin.loadLedgerToolsPluginData = async () => ({ taskTags: stale });
  await withFakeBob({ FAKE_BOB_STDOUT: "not json", FAKE_BOB_EXIT: 1 }, async () => {
    const result = await plugin.apiTaskTagsFetch();
    assert.deepEqual(result.report.tags.map((entry) => entry.name), ["agent", "off", "on"]);
  });
  assert.deepEqual(plugin.apiTaskTagsSnapshot().report.tags.map((entry) => entry.name), ["agent", "off", "on"]);
});

test("a failed spawn with no persisted report falls back to the reserved three", async () => {
  const { plugin } = makePlugin();
  await withFakeBob({ FAKE_BOB_STDOUT: "not json", FAKE_BOB_EXIT: 1 }, async () => {
    const result = await plugin.apiTaskTagsFetch();
    assert.equal(result.stale, false);
    assert.deepEqual(result.report, FIXTURE);
    assert.equal(result.error.code, "bad-json");
  });
  const snapshot = plugin.apiTaskTagsSnapshot();
  assert.equal(snapshot.source, "fallback");
  assert.equal(snapshot.fetchedAt, null);
});

test("an unknown persisted schema is ignored", async () => {
  const { plugin } = makePlugin();
  plugin.loadLedgerToolsPluginData = async () => ({
    taskTags: { report: { schema_version: 999, tags: [] }, fetchedAt: 1 },
  });
  await withFakeBob({ FAKE_BOB_STDOUT: "not json", FAKE_BOB_EXIT: 1 }, async () => {
    const result = await plugin.apiTaskTagsFetch();
    assert.deepEqual(result.report, FIXTURE);
  });
  assert.equal(plugin.apiTaskTagsSnapshot().source, "fallback");
});

test("an old bob without the tags subcommand stays unavailable and quiet", async () => {
  const persisted = { report: FIXTURE, fetchedAt: 1700000000000 };
  const { plugin, store } = makePlugin();
  plugin.loadLedgerToolsPluginData = async () => ({ taskTags: persisted });
  const seen = [];
  const unsubscribe = plugin.onTaskTagsChange((snapshot, reason) => {
    seen.push(reason);
  });
  try {
    await withFakeBob(
      {
        FAKE_BOB_STDOUT: "unexpected arguments",
        FAKE_BOB_STDERR: "error: unrecognized subcommand 'tags'\n",
        FAKE_BOB_EXIT: 2,
      },
      async () => {
        const result = await plugin.apiTaskTagsFetch();
        assert.equal(result.stale, false);
        assert.equal(result.error.code, "unavailable");
        assert.deepEqual(result.report, FIXTURE);
      },
    );
  } finally {
    unsubscribe();
  }
  assert.equal(store.taskTags, undefined, "an old bob persists nothing");
  assert.deepEqual(seen, [], "an old bob notifies nothing");
  assert.equal(plugin.apiTaskTagsSnapshot().source, "persisted");
});

test("off-desktop fetch stays unavailable and never spawns", async () => {
  const { plugin } = makePlugin();
  plugin.taskTagsIsDesktop = () => false;
  assert.deepEqual(plugin.apiTaskTagsAvailable(), { available: false, reason: "mobile" });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "task-tags-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  try {
    await withFakeBob({ FAKE_BOB_STDOUT: FIXTURE_TEXT, FAKE_BOB_LOG_FILE: logPath }, async () => {
      const result = await plugin.apiTaskTagsFetch();
      assert.equal(result.error.code, "unavailable");
      assert.deepEqual(result.report, FIXTURE);
    });
    assert.deepEqual(spawnLogCalls(logPath), [], "no spawn off desktop");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("the background restore publishes the persisted catalog once", async () => {
  const persisted = { report: FIXTURE, fetchedAt: 1700000000000 };
  const { plugin } = makePlugin();
  plugin.loadLedgerToolsPluginData = async () => ({ taskTags: persisted });
  assert.equal(plugin.apiTaskTagsSnapshot().source, "fallback");
  const seen = [];
  const unsubscribe = plugin.onTaskTagsChange((snapshot, reason) => {
    seen.push({ source: snapshot.source, reason });
  });
  try {
    await flushMicrotasks();
    assert.deepEqual(seen, [{ source: "persisted", reason: "persisted" }]);
    const snapshot = plugin.apiTaskTagsSnapshot();
    assert.equal(snapshot.source, "persisted");
    assert.equal(snapshot.fetchedAt, persisted.fetchedAt);
    assert.deepEqual(snapshot.report, FIXTURE);
  } finally {
    unsubscribe();
  }
});

test("change subscriptions unsubscribe cleanly", async () => {
  const { plugin } = makePlugin();
  let calls = 0;
  const unsubscribe = plugin.onTaskTagsChange(() => {
    calls += 1;
  });
  assert.equal(typeof plugin.onTaskTagsChange(null), "function");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "task-tags-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  try {
    await withFakeBob({ FAKE_BOB_STDOUT: FIXTURE_TEXT, FAKE_BOB_LOG_FILE: logPath }, async () => {
      await plugin.apiTaskTagsFetch();
      await plugin.apiTaskTagsFetch();
      for (let waited = 0; plugin.taskTagsFlight && waited < 200; waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  assert.equal(calls, 1);
  unsubscribe();
  plugin.taskTagsNotifyChanged("fetch");
  assert.equal(calls, 1);
});

test("the clock mapper covers every resolver outcome", () => {
  assert.deepEqual(
    taskTagsMapClockResolution({ offClock: false, source: "on_tag", note: null, conflict: true }),
    { clock: "on", source: "tag", sourceName: null },
  );
  assert.deepEqual(
    taskTagsMapClockResolution({ offClock: true, source: "off_tag", note: null, conflict: false }),
    { clock: "off", source: "tag", sourceName: null },
  );
  assert.deepEqual(
    taskTagsMapClockResolution({ offClock: true, source: "note", note: "areas/love.md", conflict: false }),
    { clock: "off", source: "note", sourceName: "areas/love.md" },
  );
  assert.deepEqual(
    taskTagsMapClockResolution({ offClock: false, source: "invalid_note", note: "areas/love.md", key: "offclock", conflict: false }),
    { clock: "on", source: "note", sourceName: "areas/love.md" },
  );
  assert.deepEqual(
    taskTagsMapClockResolution({ offClock: false, source: "default", note: null, conflict: false }),
    { clock: "on", source: "default", sourceName: null },
  );
  assert.deepEqual(taskTagsMapClockResolution(null), {
    clock: "on",
    source: "default",
    sourceName: null,
  });
  assert.deepEqual(taskTagsMapClockResolution({ offClock: "yes", source: "note" }), {
    clock: "on",
    source: "note",
    sourceName: null,
  });
});
