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
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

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

test("a null or omitted minute, or no placer, writes the same date-only bytes", () => {
  const placeInstant = cycler.taskInstantPlacer(ledger.createTaskInstantsApi());
  for (const { helpers } of PLUGINS) {
    for (const { line } of vectors.cases) {
      for (const status of ["x", "-"]) {
        const dateOnly = helpers.taskCloseSet(line, status, vectors.date, null);
        assert.equal(helpers.taskCloseSet(line, status, vectors.date), dateOnly);
        assert.equal(helpers.taskCloseSet(line, status, vectors.date, vectors.minute), dateOnly);
        assert.equal(helpers.taskCloseSet(line, status, vectors.date, null, { placeInstant }), dateOnly);
      }
    }
  }
});

test("both twins place a witnessed closed_at through the resolver and strip stale ones", () => {
  const api = ledger.createTaskInstantsApi();
  assert.ok(vectors.minute_cases.length > 0 && vectors.minute_clears.length > 0);
  for (const { id, helpers } of PLUGINS) {
    const placeInstant = helpers.taskInstantPlacer(api);
    for (const { line, status, placement, minute, set, date_only: dateOnly } of vectors.minute_cases) {
      const label = `${id} ${status} ${JSON.stringify(line)} @ ${minute}`;
      assert.equal(helpers.taskCloseSet(line, status, vectors.date, minute, { placement, placeInstant }), set, label);
      assert.equal(helpers.taskCloseSet(line, status, vectors.date, null, { placement }), dateOnly, `${label} date-only`);
      // Without the placer the line is the date-only line, byte for byte.
      assert.equal(helpers.taskCloseSet(line, status, vectors.date, minute, { placement }), dateOnly, `${label} no placer`);
      const resolved = api.resolve(set);
      assert.deepEqual(resolved.issues, [], `${label} resolves cleanly`);
      if (set === dateOnly) {
        assert.doesNotMatch(set, /closed_at/, `${label} stays date-only`);
      } else {
        assert.equal(resolved.closed && resolved.closed.minute, minute, `${label} carries the minute`);
        assert.equal(resolved.closed.date, vectors.date, `${label} beside the close date`);
      }
    }
    for (const { line, clear } of vectors.minute_clears) {
      assert.equal(helpers.taskCloseClear(line), clear["x-"], `${id} clear x- ${JSON.stringify(line)}`);
      assert.equal(helpers.taskCloseClear(line, ["-"]), clear["-"], `${id} clear - ${JSON.stringify(line)}`);
    }
    // A refusing or throwing placer keeps the date-only line.
    const line = "- [x] #task Plain ^p";
    const dateOnly = helpers.taskCloseSet(line, "x", vectors.date, null);
    assert.equal(helpers.taskCloseSet(line, "x", vectors.date, vectors.minute, { placeInstant: () => { throw new Error("boom"); } }), dateOnly);
    assert.equal(helpers.taskCloseSet(line, "x", vectors.date, vectors.minute, { placeInstant: () => null }), dateOnly);
  }
});

test("the dispatcher and the cancel batch write closed_at only with the injected placer", () => {
  const api = ledger.createTaskInstantsApi();
  const placeInstant = cycler.taskInstantPlacer(api);
  const line = "- [ ] #task Ship it [created::2026-12-01] ^ship";
  const done = cycler.rewriteTaskLineForLocalFallback(line, "x", vectors.date, { closeMinute: vectors.minute, placeInstant });
  assert.equal(done, "- [x] #task Ship it [closed_at:: 2026-12-14T19:42] [created::2026-12-01]  [completion:: 2026-12-14] ^ship");
  const cancelled = cycler.rewriteTaskLineForLocalFallback(line, "-", vectors.date, { closeMinute: vectors.minute, placeInstant });
  assert.equal(api.resolve(cancelled).closed.minute, vectors.minute);
  assert.equal(cycler.rewriteTaskLineAsDone(line, vectors.date, { closeMinute: vectors.minute, placeInstant }), done);
  assert.equal(cycler.rewriteTaskLineAsDone(line, vectors.date), cycler.rewriteTaskLineForLocalFallback(line, "x", vectors.date));
  // Every move to an open status strips the companion with the dates.
  for (const symbol of [" ", "/", "!", "*", "?"]) {
    assert.doesNotMatch(cycler.rewriteTaskLineForLocalFallback(done, symbol, vectors.date), /closed_at/, symbol);
  }

  const batch = (content, details) => nav.planTaskCancelBatch(
    content,
    { valid: true, targets: [{ line: 0, rawLine: content.split("\n")[0] }] },
    { date: vectors.date, stamp: vectors.stamp, reason: "", ...details },
  );
  const withPlacer = batch(line, { placeInstant: nav.taskInstantPlacer(api) });
  assert.equal(withPlacer.content, "- [-] #task Ship it [closed_at:: 2026-12-14T19:42] [created::2026-12-01] [cancelled:: 2026-12-14] ^ship");
  assert.equal(batch(line, {}).content, "- [-] #task Ship it [created::2026-12-01] [cancelled:: 2026-12-14] ^ship");
  // The minute comes from the batch's own stamp; another day stays date-only.
  assert.equal(batch(line, { placeInstant: nav.taskInstantPlacer(api), stamp: "2026-12-15 00:01" }).content, batch(line, {}).content);
  assert.equal(batch(line, { placeInstant: nav.taskInstantPlacer(api), date: "2026-12-13" }).content, batch(line, { date: "2026-12-13" }).content);
  // A stale companion on the line goes even without a placer.
  const stale = "- [ ] #task Reopened [closed_at:: 2026-12-01T08:00] ^r";
  assert.equal(batch(stale, {}).content, "- [-] #task Reopened [cancelled:: 2026-12-14] ^r");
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
