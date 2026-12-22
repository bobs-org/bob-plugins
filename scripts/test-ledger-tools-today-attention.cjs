// Today `t` attention: the T vectors from bob-cli's `docs/walks.md`, run
// through the live Today cache. Each step changes a fake vault and fires the
// event Obsidian would, then the real debounces run on a mock clock and the
// real nav `api.walkMode` records the mark. The fixture's `today_walk` object
// is what `bob walks -f json` prints for the same vault.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { parseVectorFrontmatter } = require("./pomodoro-clock-vector-helpers.cjs");

class TestPlugin {
  constructor(app) { this.app = app; }
  addCommand() {}
  addStatusBarItem() { return new Node(); }
  register(callback) { (this.cleanups = this.cleanups || []).push(callback); }
  registerEditorExtension() {}
  registerEvent() {}
  registerInterval(handle) { return handle; }
  registerMarkdownCodeBlockProcessor() {}
}

class Node {
  constructor(cls = "") {
    this.children = [];
    this.attrs = {};
    this.text = "";
    this.classes = new Set(String(cls).split(/\s+/).filter(Boolean));
    this.classList = {
      add: (name) => this.classes.add(name),
      remove: (name) => this.classes.delete(name),
      contains: (name) => this.classes.has(name),
    };
  }
  createEl(_tag, options = {}) { const child = new Node(options.cls); this.children.push(child); return child; }
  addClass(name) { this.classes.add(name); }
  empty() { this.children = []; this.text = ""; }
  setText(value) { this.text = String(value == null ? "" : value); this.children = []; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener() {}
  removeEventListener() {}
}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Modal: class {}, Notice: class {}, Platform: { isDesktopApp: true },
      Plugin: TestPlugin, normalizePath: (value) => value, parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    class TestEditorView {}
    TestEditorView.updateListener = { of: (listener) => ({ listener }) };
    return { EditorView: TestEditorView, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: nav } = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;
const {
  TODAY_RELOAD_EVENT,
  defaultPlanCaps,
  todayBudgetMeterKey,
  walkerFooterPushBankAttention,
  walkerFooterPushLaneAttention,
  walkerFooterPushReviewAttention,
  walkerFooterPushTodayAttention,
  walkerFooterTodayAttentionLabel,
} = LedgerToolsPlugin.helpers;

const FIXTURE = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/walks/today-attention.json");
const fixture = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
const HINT = " — click to show";
const DAILY = "2026/20261117.md";
const NOON = "2026-11-17T12:00:00";
// The Obsidian badge only sees a fence that starts within three columns, while
// Bob also sees one that opens on a list item. `t` follows its own badge, so T5
// moves that fence to the margin; the verbatim text is checked against the
// badge below.
const LIST_FENCE = "  - ```markdown\n    [[tasks#^fenced]]\n    ```\n";
const MARGIN_FENCE = "```markdown\n[[tasks#^fenced]]\n```\n";
const links = (...ids) => ids.map((id) => `  - [[tasks#^${id}]]\n`).join("");
const ledger = (...ids) => `## Pomodoros\n\n- [ ] () — FOCUS\n${links(...ids)}`;

function blocksFor(source) {
  const blocks = {};
  String(source || "").split("\n").forEach((line, index) => {
    const match = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line);
    if (match) blocks[match[1].toLowerCase()] = { position: { start: { line: index } } };
  });
  return blocks;
}

// A nav plugin stand-in behind the real `createWalkModeApi`. `version` lets a
// test present an older API.
function makeNav({ mode = "s", version = null } = {}) {
  const plugin = {
    bracketModeAttention: null,
    mode,
    paints: 0,
    events: 0,
    readBracketRepeatType() { return this.mode; },
    rememberBracketRepeatType(type) { this.mode = type; this.events += 1; },
    refreshBracketModeIndicator() { this.paints += 1; },
  };
  const real = nav.createWalkModeApi(plugin);
  const calls = [];
  const walkMode = {
    ...real,
    version: version === null ? real.version : version,
    setAttention: (type, value) => {
      calls.push({ type, value });
      return real.setAttention(type, value);
    },
  };
  return { plugin, walkMode, calls, api: { version: 3, walkMode } };
}

// One vault behind a loaded plugin. Vault changes reach the plugin only
// through the metadata/vault handlers it registered.
function makeVault(t, { now = NOON, notes = {}, maxLinks = 10, navOptions = {} } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date(now) });
  const configRoot = fs.mkdtempSync(path.join(os.tmpdir(), "bob-today-attention-"));
  const savedXdg = process.env.XDG_CONFIG_HOME;
  let configs = 0;
  const setPlan = (plan) => {
    const home = path.join(configRoot, String(configs += 1));
    fs.mkdirSync(path.join(home, "bob"), { recursive: true });
    fs.writeFileSync(path.join(home, "bob/config.yml"), JSON.stringify({ plan }));
    process.env.XDG_CONFIG_HOME = home;
  };
  setPlan({ max_links: maxLinks });
  const sources = new Map(Object.entries(notes));
  const handlers = { metadata: {}, vault: {} };
  const on = (bucket) => (event, handler) => {
    (handlers[bucket][event] = handlers[bucket][event] || []).push(handler);
    return {};
  };
  const fire = (bucket, event, ...args) => {
    for (const handler of handlers[bucket][event] || []) handler(...args);
  };
  const file = (notePath) => (sources.has(notePath) ? { path: notePath } : null);
  const triggers = [];
  const reads = [];
  const navSide = makeNav(navOptions);
  const app = {
    internalPlugins: { plugins: {} },
    commands: { commands: {} },
    vault: {
      on: on("vault"),
      getAbstractFileByPath: file,
      cachedRead: (item) => {
        reads.push(item.path);
        return Promise.resolve(sources.has(item.path) ? sources.get(item.path) : null);
      },
    },
    metadataCache: {
      on: on("metadata"),
      getFileCache: (item) => ({
        frontmatter: parseVectorFrontmatter(sources.get(item.path)),
        blocks: blocksFor(sources.get(item.path)),
      }),
      getFirstLinkpathDest: (target) => file(`${String(target).replace(/\.md$/i, "")}.md`),
    },
    workspace: {
      on: () => ({}), offref: () => {}, onLayoutReady: () => {},
      getActiveFile: () => null, getActiveViewOfType: () => null,
      trigger: (event) => { triggers.push(event); },
    },
    plugins: { plugins: { "bob-navigation-hotkeys": { api: navSide.api } } },
  };
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.onload();
  plugin.freshnessStatusEl = plugin.freshnessStatusEl || new Node();
  const settle = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };
  // Long enough for a source read, the badge repaint, the budget reread, and
  // the footer repaint, 150 ms each.
  const flush = async (rounds = 6) => {
    await settle();
    for (let round = 0; round < rounds; round += 1) {
      t.mock.timers.tick(160);
      await settle();
    }
  };
  t.after(() => {
    plugin.onunload();
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
    fs.rmSync(configRoot, { recursive: true, force: true });
  });
  return {
    app, plugin, sources, triggers, reads, flush, setPlan, fire,
    nav: navSide.plugin, calls: navSide.calls,
    attention: () => (navSide.plugin.bracketModeAttention || {}).t || null,
    minute: () => plugin.lifecycleMinuteTick(new Date()),
    write(notePath, text) {
      const existed = sources.has(notePath);
      if (text === null) {
        sources.delete(notePath);
        fire("vault", "delete", { path: notePath });
        fire("metadata", "deleted", { path: notePath });
      } else {
        sources.set(notePath, text);
        if (!existed) fire("vault", "create", { path: notePath });
        fire("metadata", "changed", { path: notePath }, text);
      }
      fire("metadata", "resolved");
    },
  };
}

test("today-attention fixture copy matches bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  assert.ok(fs.readFileSync(FIXTURE).equals(fs.readFileSync(bobCliFixturePath("walks", "today-attention.json"))));
});

for (const vector of fixture.vectors) {
  test(`${vector.id}: ${vector.title}`, async (t) => {
    const vault = makeVault(t, { maxLinks: fixture.defaults.max_links });
    let queues = 0;
    const queue = vault.plugin.apiTodayWalkQueue.bind(vault.plugin);
    vault.plugin.apiTodayWalkQueue = (...args) => { queues += 1; return queue(...args); };
    for (const step of vector.steps) {
      const where = `${vector.id} ${step.name}`;
      const keysBefore = vault.plugin.api.todayKeys();
      vault.triggers.length = 0;
      if (step.now) t.mock.timers.setTime(new Date(step.now).getTime());
      if (step.max_links !== undefined) vault.setPlan({ max_links: step.max_links });
      for (const [notePath, text] of Object.entries(step.notes || {})) {
        vault.write(notePath, text === null ? null : text.replace(LIST_FENCE, MARGIN_FENCE));
      }
      if (step.now || step.max_links !== undefined) vault.minute();
      await vault.flush();

      const expected = step.today_walk;
      const mark = vault.attention();
      assert.equal(mark !== null, expected.attention, `${where}: attention`);
      if (expected.attention) {
        assert.deepEqual(mark, { tier: expected.tier, label: expected.label + HINT }, where);
      }
      if (expected.available) {
        const { count, cap } = vault.plugin.todayCache.budgetSummary.links;
        assert.deepEqual([count, cap], [expected.counts.links, expected.counts.cap], `${where}: meter`);
      }
      if (step.today_tasks !== undefined) {
        const keys = vault.plugin.api.todayKeys();
        if (step !== vector.steps[0] && keys.join() === keysBefore.join()) {
          assert.ok(!vault.triggers.includes(TODAY_RELOAD_EVENT), `${where}: no Tasks reload for a count`);
        }
      }

      // Selecting `t` moves the same fact from dot to ink without the hint,
      // and leaving it restores both.
      vault.nav.mode = "t";
      vault.plugin.updateFreshnessStatusBar();
      const segment = () => nav.buildBracketModeView(vault.nav.mode, vault.nav.bracketModeAttention)
        .segments.find((item) => item.type === "t");
      assert.equal(segment().attentionInk, expected.attention, `${where}: ink`);
      assert.equal(segment().attention, false, `${where}: no dot while selected`);
      assert.equal(segment().attentionLabel, expected.label || "", `${where}: contract label`);
      vault.nav.mode = "s";
      vault.plugin.updateFreshnessStatusBar();
      assert.equal(segment().attention, expected.attention, `${where}: dot`);
      assert.equal(segment().attentionInk, false, `${where}: no ink off t`);
    }
    assert.ok(vault.calls.filter((call) => call.type === "t").length > 0);
    const seen = queues;
    vault.plugin.updateFreshnessStatusBar({ contextOnly: true });
    assert.equal(queues, seen, "an off-t paint builds no Today queue");
  });
}

test("T8: all four families light together and clearing t leaves the rest alone", async (t) => {
  const vault = makeVault(t, {
    maxLinks: 2, navOptions: { mode: "n" },
    notes: { [DAILY]: ledger("a", "b", "c", "d") },
  });
  const { plugin } = vault;
  const route = { legacy: false, mode: "n" };
  await plugin.refreshTodayCacheFromDaily();
  walkerFooterPushReviewAttention(plugin, route, { counts: { byTier: { next: 4 }, walk: 4 }, tasksAvailable: true });
  walkerFooterPushTodayAttention(plugin, route);
  walkerFooterPushLaneAttention(plugin, route, { available: true, counts: { pending: 11, next: 0, ready: 0 } }, defaultPlanCaps());
  walkerFooterPushBankAttention(plugin, route, { available: true, counts: { waiting: 1 }, entries: [] });
  const lit = () => nav.buildBracketModeView("n", vault.nav.bracketModeAttention).segments
    .filter((segment) => segment.attention).map((segment) => segment.type).join(" ");
  assert.equal(lit(), "s t w b");
  assert.deepEqual(vault.attention(), { tier: "over", label: `Today: 4/2 links · 2 over limit${HINT}` });
  const before = { ...vault.nav.bracketModeAttention };

  plugin.rebuildTodayCache(ledger("a", "b"), DAILY);
  walkerFooterPushTodayAttention(plugin, route);
  assert.equal(lit(), "s w b");
  for (const type of ["s", "w", "b"]) assert.equal(vault.nav.bracketModeAttention[type], before[type]);
  assert.equal(vault.nav.mode, "n");
  assert.equal(vault.nav.events, 0, "a mark never fires a selection event");
});

test("the label exists only while the TODAY badge is red", () => {
  const budget = (count, cap, extra = {}) => ({ hasSection: true, links: { count, cap }, ...extra });
  assert.equal(walkerFooterTodayAttentionLabel(budget(12, 10)), "Today: 12/10 links · 2 over limit");
  assert.equal(walkerFooterTodayAttentionLabel(budget(11, 10)), "Today: 11/10 links · 1 over limit");
  for (const calm of [
    budget(10, 10), budget(9, 10), budget(0, 10), budget(12, 10, { hasSection: false }), budget(12, 0),
    budget(-1, 10), budget(1.5, 1), budget("12", 10), { hasSection: true }, null, undefined, [],
  ]) {
    assert.equal(walkerFooterTodayAttentionLabel(calm), "", JSON.stringify(calm));
  }
  assert.equal(todayBudgetMeterKey(budget(12, 10)), "12/10");
  assert.equal(todayBudgetMeterKey(budget(12, 10, { hasSection: false })), "");
  assert.equal(todayBudgetMeterKey(null), "");
});

test("the push clears for a legacy route or another day's cache and skips older nav", () => {
  const plugin = (navSide, ready = true) => ({
    dependencyNavApi: () => navSide.api,
    isTodayCacheReady: () => ready,
    todayCache: { budgetSummary: { hasSection: true, links: { count: 12, cap: 10 } } },
  });
  const lit = makeNav();
  walkerFooterPushTodayAttention(plugin(lit), { legacy: false, mode: null });
  assert.equal(lit.plugin.bracketModeAttention.t.label, `Today: 12/10 links · 2 over limit${HINT}`);
  walkerFooterPushTodayAttention(plugin(lit), { legacy: true, mode: null });
  assert.equal(lit.plugin.bracketModeAttention.t, undefined);
  walkerFooterPushTodayAttention(plugin(lit), { legacy: false, mode: "s" });
  walkerFooterPushTodayAttention(plugin(lit, false), { legacy: false, mode: "s" });
  assert.equal(lit.plugin.bracketModeAttention.t, undefined);

  const old = makeNav({ version: 8 });
  walkerFooterPushTodayAttention(plugin(old), { legacy: false, mode: "s" });
  assert.deepEqual(old.calls, [], "v8 refuses t, so it gets no call");
  for (const api of [null, {}, { walkMode: { version: 9 } }]) {
    assert.doesNotThrow(() => walkerFooterPushTodayAttention({ ...plugin(lit), dependencyNavApi: () => api }, { legacy: false, mode: "s" }));
  }
  const throwing = { version: 9, setAttention: () => { throw new Error("nav down"); } };
  assert.doesNotThrow(() => walkerFooterPushTodayAttention(
    { ...plugin(lit), dependencyNavApi: () => ({ walkMode: throwing }) }, { legacy: false, mode: "s" },
  ));
});

test("every paint route pushes t from memory, before its early returns", async (t) => {
  const vault = makeVault(t, { maxLinks: 2, notes: { [DAILY]: ledger("a", "b", "c") } });
  const { plugin } = vault;
  await plugin.refreshTodayCacheFromDaily();
  await vault.flush();
  plugin.linksWalkerFooterRequest = () => {};
  for (const mode of ["s", "w", "n", "b", null]) {
    vault.nav.mode = mode;
    for (const options of [{}, { contextOnly: true }]) {
      vault.nav.bracketModeAttention = null;
      const reads = vault.reads.filter((item) => item === DAILY).length;
      plugin.updateFreshnessStatusBar(options);
      assert.equal(vault.attention()?.label, `Today: 3/2 links · 1 over limit${HINT}`, `mode ${mode}`);
      assert.equal(vault.reads.filter((item) => item === DAILY).length, reads, `mode ${mode}: no daily read`);
    }
  }
  // A review write in flight keeps the painted footer and returns early.
  vault.nav.mode = "s";
  plugin.freshnessFooterLastView = { visible: true };
  const navApi = vault.app.plugins.plugins["bob-navigation-hotkeys"].api;
  navApi.reviewWalk = { version: 3, answers: () => ({ inFlight: true, refs: [] }) };
  vault.nav.bracketModeAttention = null;
  plugin.updateFreshnessStatusBar();
  assert.equal(vault.attention()?.tier, "over");
});

test("a late off-clock note corrects the cached budget, then the refresh settles", async (t) => {
  const vault = makeVault(t, {
    maxLinks: 1,
    notes: { [DAILY]: ledger("on", "nap"), "tasks.md": "- [*] #task On ^on\n- [*] #task Nap #off ^nap\n" },
  });
  const { plugin } = vault;
  // The first build cannot read `tasks.md` yet, so both links look on-clock.
  await plugin.refreshTodayCacheFromDaily();
  assert.equal(plugin.todayCache.budgetSummary.links.count, 2);
  await vault.flush();
  assert.equal(plugin.todayCache.budgetSummary.links.count, 1);
  assert.equal(vault.attention(), null);
  const reads = vault.reads.length;
  await vault.flush(12);
  assert.equal(vault.reads.length, reads, "no refresh loop once the notes are loaded");
});

test("t reads the same meter as the bob-plan badge on the verbatim T5 ledger", async (t) => {
  const step = fixture.vectors.find((vector) => vector.id === "T5").steps[0];
  assert.ok(step.notes[DAILY].includes(LIST_FENCE), "T5 still carries the list-item fence");
  for (const maxLinks of [1, 2, 3, 4]) {
    await t.test(`max_links ${maxLinks}`, async (sub) => {
      const vault = makeVault(sub, { maxLinks });
      for (const [notePath, text] of Object.entries(step.notes)) vault.write(notePath, text);
      await vault.flush();
      const badge = vault.plugin.api.planBudget({ content: step.notes[DAILY], dailyPath: DAILY });
      assert.equal(vault.attention() !== null, badge.links.count > badge.links.cap);
      assert.equal(todayBudgetMeterKey(badge), todayBudgetMeterKey(vault.plugin.todayCache.budgetSummary));
    });
  }
});

test("a removed daily note clears t and a replacement lights it again", async (t) => {
  const vault = makeVault(t, { maxLinks: 2 });
  vault.write(DAILY, ledger("a", "b", "c"));
  await vault.flush();
  assert.equal(vault.attention()?.tier, "over");
  vault.write(DAILY, null);
  await vault.flush();
  assert.equal(vault.attention(), null);
  vault.write(DAILY, ledger("a", "b", "c", "d"));
  await vault.flush();
  assert.equal(vault.attention()?.label, `Today: 4/2 links · 2 over limit${HINT}`);
});

test("an exemption-only change retires and restores t", async (t) => {
  const vault = makeVault(t, { maxLinks: 2 });
  vault.write(DAILY, ledger("a", "b", "c"));
  await vault.flush();
  vault.minute();
  await vault.flush();
  assert.equal(vault.attention()?.tier, "over");
  const keys = vault.plugin.api.todayKeys();
  vault.setPlan({ max_links: 2, exempt: ["FOCUS"] });
  vault.minute();
  await vault.flush();
  assert.equal(vault.attention(), null);
  vault.setPlan({ max_links: 2 });
  vault.minute();
  await vault.flush();
  assert.equal(vault.attention()?.tier, "over");
  assert.deepEqual(vault.plugin.api.todayKeys(), keys);
});

test("unload clears t on v9 and leaves v8 alone", (t) => {
  for (const version of [9, 8]) {
    const navSide = makeNav({ version });
    const plugin = Object.create(LedgerToolsPlugin.prototype);
    plugin.app = {
      workspace: { on: () => ({}), onLayoutReady: () => {} }, commands: { commands: {} },
      plugins: { plugins: { "bob-navigation-hotkeys": { api: navSide.api } } },
    };
    plugin.setupFreshnessStatusBar();
    navSide.calls.length = 0;
    for (const cleanup of plugin.cleanups) assert.doesNotThrow(cleanup);
    const cleared = navSide.calls.filter((call) => call.value === null).map((call) => call.type).sort().join("");
    assert.equal(cleared, version === 9 ? "bstw" : "bsw", `v${version}`);
  }
});
