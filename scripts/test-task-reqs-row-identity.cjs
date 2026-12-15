// Req row identity (bob-cli-z1.1): the close card, its writes, and carry key
// a req by one semantic text (`taskReqKeyText`, bob-cli
// `task_reqs::req_key_text`). Every RQ case that pins `row_keys` (a req
// converted from a stamped note, plain and anchored reqs, duplicate titles)
// keys identically in every twin copy and round-trips close card → carry
// with no `split_stale_ref`; a one-minute owner edit still refuses as
// `req_close_stale`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers: cyclerHelpers } = require("./task-status-cycler-harness.cjs");
const { helpers: navHelpers } = require("./navigation-hotkeys-harness.cjs");
const { helpers: blockIdHelpers } = require("./block-id-prompt-harness.cjs");
const { readFixture, sourceOf, digest8 } = require("./task-reqs-vectors.cjs");
const { sha256Hex } = require("./req-close-vectors.cjs");

const vectors = readFixture("task-status-cycler", "vectors.json");
const keyed = vectors.cases.filter((testCase) => testCase.expect.row_keys);

const noteOf = (testCase) => testCase.expect.owner_key.split("#")[0];
const suffix = (key) => String(key).slice(String(key).indexOf("/req/"));

function cardOwners(testCase, sourceLines) {
  const blockId = testCase.expect.owner_key.split("#^")[1];
  return cyclerHelpers.reqCloseCollectOwners(
    [{ path: noteOf(testCase), source_lines: sourceLines || testCase.source_lines, closing: [{ block_id: blockId }] }],
    sha256Hex,
  );
}

function cardKey(testCase, owner, line) {
  const node = owner.nodes.find((entry) => entry.line === line);
  assert.ok(node, `${testCase.id} card lists the req at line ${line}`);
  return node.key;
}

test("stamped, plain, and duplicate-titled reqs pin row keys", () => {
  assert.ok(keyed.length >= 3, "RQ row_keys cases are present");
});

for (const [plugin, helpers] of [["task-status-cycler", cyclerHelpers], ["bob-navigation-hotkeys", navHelpers], ["block-id-prompt", blockIdHelpers]]) {
  test(`${plugin} keys every RQ row by its semantic text`, () => {
    for (const testCase of keyed) {
      const forest = helpers.taskReqForest(sourceOf(testCase));
      for (const row of testCase.expect.row_keys) {
        const node = forest.find((entry) => entry.line === row.line);
        assert.ok(node, `${plugin} ${testCase.id} req at line ${row.line}`);
        assert.equal(helpers.taskReqKeyText(node.text), row.key_text, `${plugin} ${testCase.id} key text`);
        assert.equal(helpers.taskReqRowKey(testCase.expect.owner_key, node, digest8), row.key, `${plugin} ${testCase.id} key`);
      }
    }
  });
}

test("close-card keys match the shared row keys", () => {
  for (const testCase of keyed) {
    const [owner] = cardOwners(testCase);
    assert.ok(owner, `${testCase.id} has a card owner`);
    for (const row of testCase.expect.row_keys) {
      assert.equal(suffix(cardKey(testCase, owner, row.line)), suffix(row.key), `${testCase.id} line ${row.line}`);
    }
  }
});

test("every keyed req round-trips close card → carry", () => {
  for (const testCase of keyed) {
    const owners = cardOwners(testCase);
    for (const row of testCase.expect.row_keys) {
      const key = cardKey(testCase, owners[0], row.line);
      const planned = cyclerHelpers.planReqCloseWrites({
        notes: { [noteOf(testCase)]: sourceOf(testCase) },
        owners,
        requests: [{ selector: key, verdict: "carry", reason: null }],
        today: "2026-12-15",
        date: "2026-12-15",
        stamp: "2026-12-15 12:30",
        sha256Hex,
        planCarryReq: (files, args) => navHelpers.taskSplitPlanCarryReq(files, args),
        inboxRoute: "inbox.md",
      });
      assert.equal(planned.ok, true, `${testCase.id} line ${row.line}: ${planned.code} ${planned.message}`);
      assert.equal(planned.outcomes.length, 1, `${testCase.id} line ${row.line}`);
      assert.equal(planned.outcomes[0].row_key, key, `${testCase.id} line ${row.line}`);
      assert.equal(planned.outcomes[0].verdict, "carry", `${testCase.id} line ${row.line}`);
      assert.ok(planned.outcomes[0].carried, `${testCase.id} line ${row.line} carried`);
    }
  }
});

test("a one-minute owner edit still refuses as stale", () => {
  for (const testCase of keyed) {
    const owners = cardOwners(testCase);
    const key = cardKey(testCase, owners[0], testCase.expect.row_keys[0].line);
    const selected = cyclerHelpers.reqCloseResolveVerdicts(
      owners, [], [{ selector: key, verdict: "carry", reason: null }], null, sha256Hex,
    );
    assert.equal(selected.ok, true, `${testCase.id} resolves`);
    const edited = testCase.source_lines.map((line, index) => (
      index === 0 ? line.replace("[created_at:: 2026-12-15T12:12]", "[created_at:: 2026-12-15T12:13]") : line
    ));
    assert.notDeepEqual(edited, testCase.source_lines, `${testCase.id} owner carries a birth minute`);
    const revalidated = cyclerHelpers.reqCloseRevalidatePreimages(selected, cardOwners(testCase, edited), [], sha256Hex);
    assert.equal(revalidated.ok, false, `${testCase.id}`);
    assert.equal(revalidated.code, "req_close_stale", `${testCase.id}`);
  }
});
