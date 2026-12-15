// Task birth and close minutes (bob-cli-y6): the bob-ledger-tools
// `taskInstants` twin of bob-cli `src/native/task_instants.rs`. bob-cli
// owns `tests/fixtures/task_instants/vectors.json` (`docs/task-instants.md`);
// this repo copies it byte for byte and runs every TI/TM/TP/TR case.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  helpers,
  LedgerToolsPlugin,
  makeFreshnessApp,
  makeFreshnessTask,
  withMissingConfig,
} = require("./ledger-tools-harness.cjs");

const {
  TASK_INSTANTS_KEYS,
  taskInstants,
  taskInstantsParseMinute,
  taskInstantsPlace,
  taskInstantsRemove,
  taskInstantsMaskInlineCode,
  createTaskInstantsApi,
  freshnessTrailingRun,
} = helpers;

const FIXTURE_DIR = path.join(
  __dirname,
  "..",
  "plugins",
  "bob-ledger-tools",
  "scripts",
  "fixtures",
  "task_instants",
);
// bob-plugins opened as a linked repo sits at `<bob-cli>/sase/repos/linked/`.
const CANONICAL_DIR = path.join(__dirname, "..", "..", "..", "..", "..", "tests", "fixtures", "task_instants");
const FIXTURE_FILES = ["README.md", "vectors.json"];
const vectors = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "vectors.json"), "utf8"));

test("task-instant fixtures match bob-cli when the bob-cli checkout is present", (t) => {
  if (!fs.existsSync(CANONICAL_DIR)) {
    t.diagnostic("bob-cli fixtures are not beside this checkout; only the cross-repository comparison is unavailable");
    return;
  }
  for (const name of FIXTURE_FILES) {
    assert.ok(
      fs.readFileSync(path.join(FIXTURE_DIR, name)).equals(fs.readFileSync(path.join(CANONICAL_DIR, name))),
      `${name} matches bob-cli's canonical fixture`,
    );
  }
});

test("the vector file has the shape this runner understands", () => {
  assert.equal(vectors.schema_version, 1);
  const ops = new Set(vectors.cases.map((vector) => vector.op));
  assert.deepEqual([...ops].sort(), ["minute", "place", "remove", "resolve"]);
  const ids = vectors.cases.map((vector) => vector.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
});

test("TI resolve vectors", () => {
  for (const vector of vectors.cases.filter((entry) => entry.op === "resolve")) {
    assert.deepEqual(taskInstants(vector.input), vector.expect, vector.id);
  }
});

test("TM minute vectors", () => {
  for (const vector of vectors.cases.filter((entry) => entry.op === "minute")) {
    assert.equal(taskInstantsParseMinute(vector.input), vector.expect, vector.id);
  }
});

test("TP place vectors, with changed and idempotence", () => {
  for (const vector of vectors.cases.filter((entry) => entry.op === "place")) {
    const placed = taskInstantsPlace(vector.input, vector.key, vector.minute);
    assert.equal(placed.line, vector.expect.line, `${vector.id}: line`);
    assert.equal(placed.refused, vector.expect.refused, `${vector.id}: refused`);
    assert.equal(placed.changed, vector.expect.line !== vector.input, `${vector.id}: changed`);
    if (placed.refused === null) {
      const again = taskInstantsPlace(placed.line, vector.key, vector.minute);
      assert.equal(again.line, placed.line, `${vector.id}: placing again is stable`);
      assert.equal(again.changed, false, `${vector.id}: placing again is a no-op`);
      const resolved = taskInstants(placed.line);
      const minute =
        vector.key === "created_at"
          ? resolved.created && resolved.created.minute
          : resolved.closed && resolved.closed.minute;
      assert.equal(minute, vector.minute, `${vector.id}: the resolver reads the placed minute`);
    }
  }
});

test("TR remove vectors", () => {
  for (const vector of vectors.cases.filter((entry) => entry.op === "remove")) {
    assert.equal(taskInstantsRemove(vector.input, vector.key), vector.expect, vector.id);
  }
});

test("placing then removing a companion restores a canonical companion-free line", () => {
  for (const vector of vectors.cases.filter((entry) => entry.op === "place")) {
    if (vector.expect.refused !== null || /_at::/.test(vector.input)) {
      continue;
    }
    const placed = taskInstantsPlace(vector.input, vector.key, vector.minute);
    assert.equal(taskInstantsRemove(placed.line, vector.key), vector.input, vector.id);
  }
});

test("place refuses a non-strict minute or an unknown key without touching the line", () => {
  const line = "- [ ] #task Call [created::2026-12-14]";
  for (const minute of ["2026-12-14 19:15", "2026-12-14T19:15:00", null, undefined, 42]) {
    assert.deepEqual(taskInstantsPlace(line, "created_at", minute), {
      line,
      changed: false,
      refused: "task_time_malformed",
    });
  }
  assert.deepEqual(taskInstantsPlace(line, "completed_at", "2026-12-14T19:15"), {
    line,
    changed: false,
    refused: "task_time_misplaced",
  });
});

test("masking keeps offsets and leaves unmatched backtick runs literal", () => {
  const line = "a `[x:: 1]` b ``c`d`` e `open";
  const masked = taskInstantsMaskInlineCode(line);
  assert.equal(masked.length, line.length);
  assert.equal(
    masked,
    "a " + "\0".repeat("`[x:: 1]`".length) + " b " + "\0".repeat("``c`d``".length) + " e `open",
  );
});

test("the trailing run lists companions in the run and in the suffix", () => {
  const run = freshnessTrailingRun(
    "- [ ] #task Call [fresh:: 2026-12-14] [created_at:: 2026-12-14T19:15] [created::2026-12-14] [closed_at:: 2026-12-14T19:42] ^c",
  );
  assert.deepEqual(
    run.fields.map((field) => field.key),
    ["fresh", "created_at", "closed_at"],
  );
  assert.equal(run.runStart, "- [ ] #task Call ".length);
  assert.equal(run.suffixStart, "- [ ] #task Call [fresh:: 2026-12-14] [created_at:: 2026-12-14T19:15] ".length);
  assert.equal(freshnessTrailingRun("not a list item"), null);
});

test("api.taskInstants v1 wraps the twin and never throws", () => {
  const api = createTaskInstantsApi();
  assert.equal(api.version, 1);
  assert.ok(Object.isFrozen(api));
  assert.deepEqual([...api.keys], ["closed_at", "created_at"]);
  assert.equal(api.keys, TASK_INSTANTS_KEYS);
  const line = "- [ ] #task Call [created_at:: 2026-12-14T19:15] [created::2026-12-14]";
  assert.deepEqual(api.resolve(line), taskInstants(line));
  assert.equal(api.parseMinute("2026-12-14T19:15"), "2026-12-14T19:15");
  assert.equal(api.parseMinute({}), null);
  assert.deepEqual(
    api.place("- [ ] #task Call [created::2026-12-14]", "created_at", "2026-12-14T19:15"),
    { line, changed: true, refused: null },
  );
  assert.equal(api.remove(line, "created_at"), "- [ ] #task Call [created::2026-12-14]");
  const hostile = { toString() { throw new Error("boom"); } };
  assert.equal(api.resolve(hostile), null);
  assert.equal(api.remove(hostile, "created_at"), "");
  assert.equal(api.place(hostile, "created_at", "2026-12-14T19:15").changed, false);
  for (const value of [null, undefined, "", 7]) {
    const resolved = api.resolve(value);
    assert.deepEqual(resolved, { created: null, closed: null, issues: [] });
  }
});

test("the plugin publishes api.taskInstants v1 beside the frozen v3 api", () => {
  withMissingConfig(() => {
    const plugin = new LedgerToolsPlugin(makeFreshnessApp({ tasks: [makeFreshnessTask()] }), {});
    plugin.onload();
    try {
      assert.equal(plugin.api.version, 3);
      const api = plugin.api.taskInstants;
      assert.equal(api.version, 1);
      for (const member of ["resolve", "parseMinute", "place", "remove"]) {
        assert.equal(typeof api[member], "function", member);
      }
      assert.deepEqual(api.resolve("- [x] #task Done [closed_at:: 2026-12-14T19:42] [completion:: 2026-12-14]"), {
        created: null,
        closed: { status: "done", date: "2026-12-14", minute: "2026-12-14T19:42" },
        issues: [],
      });
    } finally {
      plugin.onunload();
    }
  });
});

test("bob-ledger-tools publishes api.reqInstants v1 beside api.taskInstants", () => {
  withMissingConfig(() => {
    const plugin = new LedgerToolsPlugin(makeFreshnessApp({ tasks: [makeFreshnessTask()] }), {});
    plugin.onload();
    try {
      assert.equal(plugin.api.version, 3);
      const api = plugin.api.reqInstants;
      assert.equal(api.version, 1);
      for (const member of ["resolve", "peel", "place", "remove", "stamp", "context", "gate"]) {
        assert.equal(typeof api[member], "function", member);
      }
      assert.deepEqual(api.resolve("\t- [ ] Added later [created_at:: 2026-12-15T12:24]"), {
        minute: "2026-12-15T12:24",
        issue: null,
      });
    } finally {
      plugin.onunload();
    }
  });
});

// Key-list audit: a companion never reaches a title, an owner name, a
// chip, or a snippet.
const COMPANION_LINE =
  "- [x] #task Call the dentist [fresh:: 2026-12-14] [closed_at:: 2026-12-14T19:42] [created_at:: 2026-12-14T19:15] [created::2026-12-14] [completion:: 2026-12-14] ^dentist";

test("chip and tooltip titles drop the companions", () => {
  const body = COMPANION_LINE.replace(/^- \[x\] /, "");
  assert.equal(helpers.dependencyCleanTaskText(body), "Call the dentist");
  assert.equal(
    helpers.dependencyCleanTaskText("Plan trip [h_1:: e629] [type:: WRITE] [dependsOn:: abc]"),
    "Plan trip",
  );
});

test("requirement owner names drop the companions", () => {
  assert.equal(helpers.taskReqOwnerName(COMPANION_LINE), "Call the dentist");
});

test("record-link snippets drop the companions", () => {
  const text = [
    "# Notes",
    "- Call back [created_at:: 2026-12-14T19:15] [closed_at:: 2026-12-14T19:42] about [[Bravo]]",
  ].join("\n");
  assert.equal(helpers.recordLinkIndexSnippet(text, { line: 1 }), "Call back about Bravo");
});
