// Task close-field twin (task birth and close minutes, bob-cli-y6). The cycler
// owns `task-close-fields-twin.js`; nav copies it byte for byte. Both bundles
// run the shared vectors, which were recorded from the pre-twin writers, and
// the real callers (cycler dispatcher, nav cancel batch) keep those bytes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");

const PLUGINS_DIR = path.join(__dirname, "..", "plugins");
const TWIN = "task-close-fields-twin.js";
const PLUGINS = [
  { id: "task-status-cycler", exports: "210-exports.js", users: ["050-picker-and-links.js"], helpers: cycler },
  { id: "bob-navigation-hotkeys", exports: "700-exports.js", users: ["240-cancel-and-lanes.js"], helpers: nav },
];
const srcPath = (plugin, file) => path.join(PLUGINS_DIR, plugin, "src", file);
const manifestOf = (plugin) => JSON.parse(fs.readFileSync(srcPath(plugin, "fragments.json"), "utf8"));
const vectors = JSON.parse(
  fs.readFileSync(
    path.join(PLUGINS_DIR, "task-status-cycler", "scripts", "fixtures", "task_close_fields", "vectors.json"),
    "utf8",
  ),
);

function twinFragment(plugin) {
  const matches = manifestOf(plugin).filter((entry) => entry.replace(/^\d+[a-z]?-/, "") === TWIN);
  assert.equal(matches.length, 1, `${plugin} lists exactly one ${TWIN}`);
  return matches[0];
}

test("nav's close-field twin is a byte-for-byte copy of the cycler's, bundled before its users", () => {
  const canonical = fs.readFileSync(srcPath("task-status-cycler", twinFragment("task-status-cycler")));
  for (const { id, exports, users } of PLUGINS) {
    const fragment = twinFragment(id);
    assert.ok(fs.readFileSync(srcPath(id, fragment)).equals(canonical), `${id} ${fragment} matches the cycler's; recopy it`);
    const manifest = manifestOf(id);
    const at = manifest.indexOf(fragment);
    for (const user of [...users, exports]) {
      assert.ok(manifest.indexOf(user) > at, `${id} defines the twin before ${user}`);
    }
    const bundle = fs.readFileSync(path.join(PLUGINS_DIR, id, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${fragment} ----\n${canonical}`), `${id} main.js carries ${fragment}; run npm run build`);
  }
});

test("both plugins export the same close-field helpers", () => {
  const names = (helpers) => Object.keys(helpers).filter((name) => /^taskClose[A-Z]/.test(name)).sort();
  assert.deepEqual(names(cycler), ["taskCloseClear", "taskCloseDateKey", "taskCloseSet"]);
  assert.deepEqual(names(nav), names(cycler));
});

test("both twins reproduce the recorded set and clear bytes", () => {
  for (const { id, helpers } of PLUGINS) {
    for (const { line, set_reappend: reappend, set_upsert: upsert, clear } of vectors.cases) {
      const label = `${id} ${JSON.stringify(line)}`;
      for (const status of ["x", "-"]) {
        assert.equal(helpers.taskCloseSet(line, status, vectors.date, null), reappend[status], `${label} reappend ${status}`);
      }
      assert.equal(
        helpers.taskCloseSet(line, "-", vectors.date, null, { placement: "upsert" }),
        upsert["-"],
        `${label} upsert -`,
      );
      assert.equal(helpers.taskCloseClear(line), clear["x-"], `${label} clear x-`);
      assert.equal(helpers.taskCloseClear(line, ["-"]), clear["-"], `${label} clear -`);
    }
  }
});

test("the cycler dispatcher and the nav cancel batch keep their recorded bytes", () => {
  let batched = 0;
  for (const testCase of vectors.cases) {
    const { line } = testCase;
    for (const [symbol, expected] of Object.entries(testCase.dispatcher)) {
      assert.equal(
        cycler.rewriteTaskLineForLocalFallback(line, symbol, vectors.date),
        expected,
        `dispatcher ${JSON.stringify(symbol)} ${JSON.stringify(line)}`,
      );
    }
    const plan = nav.planTaskCancelBatch(
      line,
      { valid: true, targets: [{ line: 0, rawLine: line }] },
      { date: vectors.date, stamp: vectors.stamp, reason: "" },
    );
    if (testCase.cancel_batch === undefined) {
      assert.notEqual(plan.valid && plan.cancelledCount, 1, `batch skips ${JSON.stringify(line)}`);
      continue;
    }
    batched += 1;
    assert.equal(plan.content, testCase.cancel_batch, `batch ${JSON.stringify(line)}`);
  }
  assert.ok(batched > 0, "the vectors exercise the cancel batch");
});

test("minute is reserved: null and omitted write the same date-only bytes", () => {
  for (const { helpers } of PLUGINS) {
    for (const { line } of vectors.cases) {
      for (const status of ["x", "-"]) {
        assert.equal(helpers.taskCloseSet(line, status, vectors.date), helpers.taskCloseSet(line, status, vectors.date, null));
      }
    }
  }
});

test("only close statuses and known placements are accepted", () => {
  for (const { helpers } of PLUGINS) {
    assert.equal(helpers.taskCloseDateKey("x"), "completion");
    assert.equal(helpers.taskCloseDateKey("-"), "cancelled");
    assert.equal(helpers.taskCloseDateKey(" "), null);
    assert.equal(helpers.taskCloseDateKey("toString"), null);
    assert.throws(() => helpers.taskCloseSet("- [ ] #task A", " ", vectors.date), /not a close status/);
    assert.throws(() => helpers.taskCloseClear("- [ ] #task A", ["/"]), /not a close status/);
    assert.throws(
      () => helpers.taskCloseSet("- [ ] #task A", "x", vectors.date, null, { placement: "middle" }),
      /unknown placement/,
    );
  }
});
