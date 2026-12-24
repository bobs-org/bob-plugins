// Relation-label sentences: the shared bob-cli vectors for listing, standing
// and closest label, the api.relationLabels additions, and how the journal
// under `.bob/relations/` is read again.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vectors = require("../plugins/bob-ledger-tools/scripts/fixtures/relation_labels/vectors.json");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEvent() {}
  registerDomEvent(target, name, handler) { (this.domEvents ||= []).push({ target, name, handler }); }
}
const platform = { isDesktopApp: true };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Notice: class {}, Platform: platform, Plugin: TestPlugin,
      normalizePath: (value) => value, parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (value) => value } }, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const helpers = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

const SENTENCE = "The same work written down twice; the other task is the one to keep.";

function foldOf(events) {
  return helpers.relationLabelFoldEvents(
    events
      .map((event) => helpers.relationLabelParseJournalLine(event.body, event.path, event.line))
      .filter(Boolean),
  ).byKey;
}

function edgesOf(labels) {
  return labels.flatMap(({ name, count }) =>
    Array.from({ length: count }, (_unused, index) => ({
      source: { path: "tasks.md" }, relationLine: index + 1, label: name,
    })));
}

function describeLine(key, description, ts = "2026-12-23T10:00:00-05:00") {
  return JSON.stringify({
    v: 1, ts, host: "athena", kind: "relation_label.describe", key, name: key, description, via: "bob-cli",
  });
}

// A vault whose journal files are `files`: name -> text, or an Error to throw.
// `null` means the journal directory does not exist.
function journalAdapter(state) {
  return {
    exists: async () => state.files !== null,
    list: async (dir) => {
      if (state.files === null || state.listFails) throw new Error("ENOENT");
      return { files: Object.keys(state.files).map((name) => `${dir}/${name}`), folders: [] };
    },
    read: async (file) => {
      const text = state.files[path.basename(file)];
      if (text instanceof Error) throw text;
      return text;
    },
  };
}

function makePlugin({ labels = [], files = {}, ready = true } = {}) {
  const state = { files };
  const app = { vault: { on: () => ({}), adapter: journalAdapter(state) }, workspace: { on: () => ({}) } };
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.initializeRelationIndex();
  plugin.relationIndexState = { edges: edgesOf(labels) };
  plugin.relationIndexReadyFlag = ready;
  return { plugin, state, api: plugin.relationLabelsApi() };
}

test("journal folds keep the same sentences as bob", () => {
  for (const vector of vectors.fold) {
    const prefs = foldOf(vector.events);
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(prefs).filter(([, pref]) => pref.description).map(([key, pref]) => [key, pref.description]),
      ),
      vector.expected_descriptions || {},
      vector.name,
    );
  }
});

test("unused labels are listed exactly when bob lists them", () => {
  assert.ok(vectors.listing.length > 0);
  for (const vector of vectors.listing) {
    const rows = helpers.relationLabelCatalogRows(edgesOf(vector.labels), foldOf(vector.events));
    assert.deepEqual(
      rows.map(({ key, name, count, hidden, description }) => ({
        key, name, count, hidden, ...(description ? { description } : {}),
      })),
      vector.expected,
      vector.name,
    );
  }
});

test("standing matches bob, and only a new label needs the link count", () => {
  assert.ok(vectors.standing.length > 0);
  for (const vector of vectors.standing) {
    const prefs = foldOf(vector.events);
    const key = helpers.relationLabelKey(vector.label);
    const rows = helpers.relationLabelCatalogRows(edgesOf(vector.labels));
    const standing = helpers.relationLabelStanding(vector.label, {
      prefs,
      effects: vector.effects,
      links: () => rows.find((row) => row.key === key)?.count || 0,
    });
    assert.equal(standing, vector.expected, vector.name);
    const hidden = Boolean(prefs[key] && prefs[key].hidden);
    assert.equal(standing === "known" && !hidden, vector.undescribed, vector.name);
  }

  const links = () => assert.fail("the link count ran");
  const prefs = foldOf([{ path: "a.jsonl", line: 1, body: describeLine("see", "Worth a look.") }]);
  assert.equal(helpers.relationLabelStanding("see", { prefs, links }), "described");
  assert.equal(helpers.relationLabelStanding("recurred from", { prefs, links }), "fixed");
  assert.equal(helpers.relationLabelStanding("Obsoleted  By", { prefs, links, effects: ["obsoleted by"] }), "known");
});

test("the closest label matches bob", () => {
  assert.ok(vectors.closest.length > 0);
  for (const vector of vectors.closest) {
    const rows = helpers.relationLabelCatalogRows(edgesOf(vector.labels), foldOf(vector.events));
    assert.deepEqual(
      helpers.relationLabelClosest(vector.typed, rows),
      vector.expected && { flips_direction: false, ...vector.expected },
      vector.name,
    );
  }
});

test("a label named like an object property is an ordinary label", () => {
  for (const key of ["constructor", "__proto__"]) {
    const prefs = foldOf([{ path: "a.jsonl", line: 1, body: describeLine(key, "Odd, but allowed.") }]);
    assert.equal(helpers.relationLabelDescription(prefs, key), "Odd, but allowed.", key);
    assert.equal(helpers.relationLabelDescription({}, key), null, key);
  }
});

test("api rows carry the sentence and flag the visible labels without one", async () => {
  const { plugin, api } = makePlugin({
    labels: [{ name: "see", count: 3 }, { name: "duplicate of", count: 2 }, { name: "retired", count: 1 }],
    files: {
      "athena.jsonl": [
        describeLine("duplicate of", SENTENCE),
        describeLine("builds on", "It starts from the other task's result."),
        '{"v":1,"ts":"2026-12-23T10:00:00-05:00","host":"athena","kind":"relation_label.hide","key":"retired","name":"retired"}',
      ].join("\n"),
    },
  });
  await plugin.refreshRelationLabelsJournal("test");
  assert.equal(api.version, 1);
  assert.deepEqual(
    api.rows("", { hidden: "include" }).map((row) => [row.name, row.count, row.description, row.undescribed]),
    [
      ["see", 3, null, true],
      ["duplicate of", 2, SENTENCE, false],
      ["retired", 1, null, false],
      ["builds on", 0, "It starts from the other task's result.", false],
    ],
  );
  assert.equal(api.standing("Duplicate of:"), "described");
  assert.equal(api.standing("see"), "known");
  assert.equal(api.standing("obsoleted by"), "new");
  assert.equal(api.standing("obsoleted by", { effects: new Set(["Obsoleted by"]) }), "known");
  assert.equal(api.standing("  "), null);
  assert.deepEqual(api.closest("duplicate"), {
    label: "duplicate of", key: "duplicate of", reason: "start", flips_direction: false,
  });
  assert.equal(api.closest("duplicated by").flips_direction, true);
  assert.equal(api.closest("nothing like it"), null);
});

test("a label is never called new on evidence that was not read", async () => {
  const loading = makePlugin({ files: {}, ready: false });
  await loading.plugin.refreshRelationLabelsJournal("test");
  assert.equal(loading.api.standing("builds on"), null, "the label index is still loading");
  assert.equal(loading.api.standing("recurred to"), "fixed", "cheaper facts still settle it");

  const { plugin, state, api } = makePlugin({ files: null });
  assert.equal(api.standing("builds on"), null, "the journal was not read yet");
  await plugin.refreshRelationLabelsJournal("test");
  assert.equal(api.standing("builds on"), "new", "no journal directory is an empty journal");

  state.files = { "athena.jsonl": describeLine("see", "Worth a look."), "mac.jsonl": new Error("EIO") };
  await plugin.refreshRelationLabelsJournal("test");
  assert.equal(api.standing("see"), "described");
  assert.equal(api.standing("builds on"), null, "one journal file failed");

  state.files = { "athena.jsonl": describeLine("see", "Worth a look.") };
  await plugin.refreshRelationLabelsJournal("test");
  assert.equal(api.standing("builds on"), "new");
  state.listFails = true;
  await plugin.refreshRelationLabelsJournal("test");
  assert.equal(api.standing("see"), "described", "a failed read keeps the last sentences");
  assert.equal(api.standing("builds on"), null);
});

test("coming back to the window reads the journal, and only news is announced", async () => {
  const { plugin, state, api } = makePlugin({ labels: [{ name: "see", count: 1 }], files: {} });
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const savedWindow = globalThis.window;
  const timers = [];
  globalThis.window = { setTimeout: (run) => timers.push(run) };
  const changes = [];
  api.onChange((rows, reason) => changes.push([reason, rows[0].description]));
  try {
    plugin.scheduleDependencyChipsRefresh = () => {};
    plugin.setupRelationLabelsJournal();
    await plugin.refreshRelationLabelsJournal("settle startup");
    changes.length = 0;

    const focus = plugin.domEvents.find((event) => event.target === globalThis.window && event.name === "focus");
    const comeBack = async () => {
      focus.handler();
      assert.equal(timers.length, 1);
      timers.pop()();
      await new Promise((resolve) => setImmediate(resolve));
    };
    await comeBack();
    assert.deepEqual(changes, [], "nothing new, nothing announced");
    state.files = { "athena.jsonl": describeLine("see", "Worth a look.") };
    await comeBack();
    assert.deepEqual(changes, [["journal", "Worth a look."]]);
  } finally {
    if (hadWindow) globalThis.window = savedWindow;
    else delete globalThis.window;
  }
});

test("describe passes flags, then --, then the label and the sentence", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-describe-"));
  const script = (name, body) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
    return file;
  };
  // Echoes its arguments and appends the event, as bob would.
  const bob = script("bob", `
    const args = process.argv.slice(2);
    console.log(JSON.stringify({ ok: true, args, vault: process.env.BOB_DIR }));
  `);
  const olderBob = script("older-bob", `
    console.error("error: unrecognized subcommand 'describe'");
    process.exit(2);
  `);
  const refusingBob = script("refusing-bob", `
    console.log(JSON.stringify({ ok: false, code: "unchanged", message: "see already has that description" }));
    process.exit(1);
  `);
  const { plugin, state, api } = makePlugin({ labels: [{ name: "see", count: 1 }], files: {} });
  let current = bob;
  plugin.apiStatsBobPath = () => ({ path: current, source: "test" });
  plugin.statsVaultBasePath = () => dir;
  plugin.scheduleDependencyChipsRefresh = () => {};
  const changes = [];
  api.onChange((_rows, reason) => changes.push(reason));
  try {
    state.files = { "athena.jsonl": describeLine("see", "- worth a look") };
    const result = await api.describe(" see ", " - worth a look ", { via: "bob-navigation-hotkeys" });
    assert.equal(result.ok, true);
    assert.deepEqual(result.report.args, [
      "relations", "describe", "--via", "bob-navigation-hotkeys", "-f", "json", "--", "see", "- worth a look",
    ]);
    assert.equal(result.report.vault, dir);
    assert.deepEqual(changes, ["journal", "write"]);
    assert.equal(api.rows("see")[0].description, "- worth a look", "the new sentence is readable at once");

    current = olderBob;
    assert.equal((await api.describe("see", "Worth a look.")).code, "unsupported");
    current = refusingBob;
    assert.deepEqual(
      (({ ok, code, message }) => ({ ok, code, message }))(await api.describe("see", "- worth a look")),
      { ok: false, code: "unchanged", message: "see already has that description" },
    );
    current = path.join(dir, "missing");
    assert.equal((await api.describe("see", "Worth a look.")).ok, false);
    assert.deepEqual(changes, ["journal", "write"], "a failed write announces nothing");

    current = bob;
    assert.equal((await api.describe("  ", "Worth a look.")).code, "invalid_label");
    assert.equal((await api.describe("see", " \n ")).code, "invalid_description");
    platform.isDesktopApp = false;
    assert.equal((await api.describe("see", "Worth a look.")).code, "desktop_only");
  } finally {
    platform.isDesktopApp = true;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
