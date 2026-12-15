// Task instant-writer twin (task birth and close minutes, bob-cli-y6). The
// cycler owns `task-instant-writers-twin.js`; nav copies it byte for byte.
// Both bundles sample one clock per gesture through it and reach the
// bob-ledger-tools `taskInstants` resolver through `getTaskInstantsApi()`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: cycler, TaskStatusCyclerPlugin } = require("./task-status-cycler-harness.cjs");
const { helpers: nav, NavigationHotkeysPlugin } = require("./navigation-hotkeys-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const PLUGINS_DIR = path.join(__dirname, "..", "plugins");
const TWIN = "task-instant-writers-twin.js";
const PLUGINS = [
  {
    id: "task-status-cycler",
    users: ["030-task-toggles.js", "199b-open-line-plan.js", "199e-plugin-task-instants.js"],
    helpers: cycler,
    Plugin: TaskStatusCyclerPlugin,
  },
  {
    id: "bob-navigation-hotkeys",
    users: ["100-yank-and-paths.js", "257-task-split-apply.js", "689b-plugin-task-instants.js"],
    helpers: nav,
    Plugin: NavigationHotkeysPlugin,
  },
];
const srcPath = (plugin, file) => path.join(PLUGINS_DIR, plugin, "src", file);
const manifestOf = (plugin) => JSON.parse(fs.readFileSync(srcPath(plugin, "fragments.json"), "utf8"));

function twinFragment(plugin) {
  const matches = manifestOf(plugin).filter((entry) => entry.replace(/^\d+[a-z]?-/, "") === TWIN);
  assert.equal(matches.length, 1, `${plugin} lists exactly one ${TWIN}`);
  return matches[0];
}

function appWith(taskInstants) {
  return { plugins: { plugins: { "bob-ledger-tools": { api: { version: 3, taskInstants } } } } };
}

test("nav's instant-writer twin is a byte-for-byte copy of the cycler's, bundled before its users", () => {
  const canonical = fs.readFileSync(srcPath("task-status-cycler", twinFragment("task-status-cycler")));
  for (const { id, users } of PLUGINS) {
    const fragment = twinFragment(id);
    assert.ok(fs.readFileSync(srcPath(id, fragment)).equals(canonical), `${id} ${fragment} matches the cycler's; recopy it`);
    const manifest = manifestOf(id);
    const at = manifest.indexOf(fragment);
    for (const user of users) {
      assert.ok(manifest.indexOf(user) > at, `${id} defines the twin before ${user}`);
    }
    const bundle = fs.readFileSync(path.join(PLUGINS_DIR, id, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${fragment} ----\n${canonical}`), `${id} main.js carries ${fragment}; run npm run build`);
  }
});

test("both plugins export the same instant-writer helpers", () => {
  const names = (helpers) => Object.keys(helpers).filter((name) => /^taskInstants?[A-Z]/.test(name)).sort();
  assert.deepEqual(names(cycler), [
    "taskInstantMinute",
    "taskInstantMinuteFromStamp",
    "taskInstantPlace",
    "taskInstantPlacer",
    "taskInstantWitness",
    "taskInstantsApiOf",
  ]);
  assert.deepEqual(names(nav), names(cycler));
});

test("taskInstantMinute formats one local Date and refuses anything else", () => {
  for (const { helpers } of PLUGINS) {
    assert.equal(helpers.taskInstantMinute(new Date(2026, 11, 15, 19, 15, 59)), "2026-12-15T19:15");
    assert.equal(helpers.taskInstantMinute(new Date(2026, 0, 1, 0, 0)), "2026-01-01T00:00");
    assert.equal(helpers.taskInstantMinute(new Date(2026, 11, 31, 23, 59)), "2026-12-31T23:59");
    assert.equal(helpers.taskInstantMinute(new Date(Number.NaN)), null);
    assert.equal(helpers.taskInstantMinute("2026-12-15T19:15"), null);
    assert.equal(helpers.taskInstantMinute(null), null);
    // Every minute it writes is one the resolver accepts.
    assert.equal(
      ledger.taskInstantsParseMinute(helpers.taskInstantMinute(new Date(2028, 1, 29, 7, 5))),
      "2028-02-29T07:05",
    );
  }
});

test("taskInstantMinuteFromStamp shares a same-day log stamp and refuses the rest", () => {
  for (const { helpers } of PLUGINS) {
    assert.equal(helpers.taskInstantMinuteFromStamp("2026-12-15 08:03", "2026-12-15"), "2026-12-15T08:03");
    assert.equal(helpers.taskInstantMinuteFromStamp("2026-12-14 23:59", "2026-12-15"), null);
    assert.equal(helpers.taskInstantMinuteFromStamp("2026-12-15 24:00", "2026-12-15"), null);
    assert.equal(helpers.taskInstantMinuteFromStamp("2026-12-15T08:03", "2026-12-15"), null);
    assert.equal(helpers.taskInstantMinuteFromStamp("2026-02-30 08:03", "2026-02-30"), null);
    assert.equal(helpers.taskInstantMinuteFromStamp(" 2026-12-15 08:03", "2026-12-15"), null);
    assert.equal(helpers.taskInstantMinuteFromStamp(null, "2026-12-15"), null);
  }
});

test("taskInstantWitness keeps only a strict minute on the partner's day", () => {
  for (const { helpers } of PLUGINS) {
    assert.equal(helpers.taskInstantWitness("2026-12-15T19:15", "2026-12-15"), "2026-12-15T19:15");
    assert.equal(helpers.taskInstantWitness("2026-12-15T00:00", "2026-12-15"), "2026-12-15T00:00");
    assert.equal(helpers.taskInstantWitness("2026-12-15T19:15", "2026-12-14"), null);
    assert.equal(helpers.taskInstantWitness("2026-12-15T19:15", "2026-12-16"), null);
    assert.equal(helpers.taskInstantWitness("2026-12-15T19:15:00", "2026-12-15"), null);
    assert.equal(helpers.taskInstantWitness("2026-12-15 19:15", "2026-12-15"), null);
    assert.equal(helpers.taskInstantWitness("2026-12-15T24:00", "2026-12-15"), null);
    assert.equal(helpers.taskInstantWitness("2026-02-30T09:00", "2026-02-30"), null);
    assert.equal(helpers.taskInstantWitness(null, "2026-12-15"), null);
    assert.equal(helpers.taskInstantWitness("2026-12-15T19:15", null), null);
  }
});

test("taskInstantPlace writes through the resolver and keeps the line on a refusal", () => {
  const api = ledger.createTaskInstantsApi();
  const open = "- [ ] #task Call [created::2026-12-15] ^dentist";
  const recurring = "- [ ] #task Water [repeat:: every day] [created::2026-12-15]";
  for (const { helpers } of PLUGINS) {
    assert.equal(
      helpers.taskInstantPlace(api, open, "created_at", "2026-12-15T09:30"),
      "- [ ] #task Call [created_at:: 2026-12-15T09:30] [created::2026-12-15] ^dentist",
    );
    assert.equal(helpers.taskInstantPlace(api, recurring, "created_at", "2026-12-15T09:30"), recurring);
    assert.equal(helpers.taskInstantPlace(api, open, "created_at", "2026-12-14T09:30"), open);
    assert.equal(helpers.taskInstantPlace(api, open, "closed_at", "2026-12-15T09:30"), open);
    assert.equal(helpers.taskInstantPlace(api, open, "created_at", null), open);
    assert.equal(helpers.taskInstantPlace(null, open, "created_at", "2026-12-15T09:30"), open);
    assert.equal(helpers.taskInstantPlace({}, open, "created_at", "2026-12-15T09:30"), open);
    const throwing = { place: () => { throw new Error("boom"); } };
    assert.equal(helpers.taskInstantPlace(throwing, open, "created_at", "2026-12-15T09:30"), open);
  }
});

test("taskInstantPlacer wraps the resolver's place for the close twin, or is null", () => {
  const api = ledger.createTaskInstantsApi();
  const done = "- [x] #task Call [created::2026-12-14]  [completion:: 2026-12-15] ^dentist";
  for (const { helpers } of PLUGINS) {
    const placeInstant = helpers.taskInstantPlacer(api);
    assert.equal(typeof placeInstant, "function");
    assert.equal(
      placeInstant(done, "closed_at", "2026-12-15T09:31"),
      "- [x] #task Call [closed_at:: 2026-12-15T09:31] [created::2026-12-14]  [completion:: 2026-12-15] ^dentist",
    );
    assert.equal(placeInstant(done, "closed_at", "2026-12-14T09:31"), done);
    assert.equal(helpers.taskInstantPlacer(null), null);
    assert.equal(helpers.taskInstantPlacer({}), null);
  }
});

test("getTaskInstantsApi requires ledger-tools taskInstants v1 with every member", () => {
  const api = ledger.createTaskInstantsApi();
  for (const { id, helpers, Plugin } of PLUGINS) {
    assert.equal(helpers.taskInstantsApiOf(appWith(api)), api, id);
    const plugin = new Plugin();
    plugin.app = appWith(api);
    assert.equal(plugin.getTaskInstantsApi(), api, `${id} plugin accessor`);
    plugin.app = { plugins: { getPlugin: (pluginId) => (pluginId === "bob-ledger-tools" ? { api: { taskInstants: api } } : null) } };
    assert.equal(plugin.getTaskInstantsApi(), api, `${id} getPlugin fallback`);
    for (const missing of [
      undefined,
      {},
      { plugins: { plugins: {} } },
      appWith(undefined),
      appWith({ ...api, version: 0 }),
      appWith({ version: 1, resolve: api.resolve, parseMinute: api.parseMinute, place: api.place }),
    ]) {
      plugin.app = missing;
      assert.equal(plugin.getTaskInstantsApi(), null, `${id} ${JSON.stringify(missing)}`);
    }
    const hostile = {};
    Object.defineProperty(hostile, "plugins", { get() { throw new Error("boom"); } });
    assert.equal(helpers.taskInstantsApiOf(hostile), null);
  }
});

test("getWitnessClock samples one instant into a date and its minute", () => {
  for (const { id, Plugin } of PLUGINS) {
    const plugin = new Plugin();
    const before = Date.now();
    const clock = plugin.getWitnessClock();
    const after = Date.now();
    assert.match(clock.date, /^\d{4}-\d{2}-\d{2}$/, id);
    assert.match(clock.minute, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, id);
    assert.equal(clock.minute.slice(0, 10), clock.date, `${id} one sample`);
    const floor = (ms) => {
      const date = new Date(ms);
      date.setSeconds(0, 0);
      return date.getTime();
    };
    const [day, time] = clock.minute.split("T");
    const [year, month, date] = day.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    const sampled = new Date(year, month - 1, date, hour, minute).getTime();
    assert.ok(sampled >= floor(before) && sampled <= floor(after), `${id} minute is now`);
  }
});
