const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { helpers } = require("./bob-snippets-test-helpers.cjs");

const vectors = JSON.parse(fs.readFileSync(
  path.join(__dirname, "fixtures", "snipstop-golden-vectors.json"),
  "utf8",
));

function replayAdvance(session, action) {
  if (action === "advance") return helpers.snippetsAdvance(session);
  if (action === "exit") {
    const cursor = helpers.snippetsAdvance(session);
    assert.equal(cursor, null);
    return cursor;
  }
  if (action === "retreat") return helpers.snippetsRetreat(session);
  if (action === "cancel") {
    helpers.snippetsClear(session);
    return null;
  }
  throw new Error("unknown action " + action);
}

test("golden vectors file is the vendored snipstop digest", () => {
  const crypto = require("node:crypto");
  const bytes = fs.readFileSync(path.join(__dirname, "fixtures", "snipstop-golden-vectors.json"));
  assert.equal(
    crypto.createHash("sha256").update(bytes).digest("hex"),
    "53274ffaad6297a3373d1986508f5316b9ee18eab893f40da930fc1d6d730d50",
  );
  assert.equal(vectors.schema_version, 1);
  assert.equal(vectors.expansion.length, 13);
  assert.equal(vectors.session_traces.length, 3);
});

test("every expansion vector matches the UTF-16 planner and other encodings", () => {
  for (const vector of vectors.expansion) {
    const actual = helpers.snippetsPlanRich(vector.template, vector.encoding);
    assert.equal(actual.text, vector.text, vector.name);
    assert.deepEqual(actual.stops, vector.stops, vector.name);
    assert.equal(actual.exit, vector.exit, vector.name);
    assert.equal(actual.encoding, vector.encoding, vector.name);
  }
});

test("every session_traces vector replays", () => {
  assert.deepEqual(vectors.session_traces.map((trace) => trace.name), [
    "nested_push_sticky_edit_retreat_advance_utf16",
    "out_of_order_reaches_exit_utf16",
    "zwj_utf16_edit_exit_and_cancel",
  ]);
  for (const trace of vectors.session_traces) {
    const session = helpers.snippetsSessionEmpty();
    for (let stepIndex = 0; stepIndex < trace.steps.length; stepIndex += 1) {
      const step = trace.steps[stepIndex];
      const context = `${trace.name} step ${stepIndex} (${step.action})`;
      let cursor = null;
      if (step.action === "expand_rich") {
        const plan = helpers.snippetsPlanRich(step.template, step.encoding || "utf16");
        helpers.snippetsExpandRich(session, step.range_start, step.range_end, plan.stops);
        cursor = helpers.snippetsSessionCurrentStop(session)?.offset ?? null;
      } else if (step.action === "apply_edit") {
        helpers.snippetsApplyEdit(session, step.edit_start, step.edit_end, step.inserted_len);
        cursor = null;
      } else {
        cursor = replayAdvance(session, step.action);
      }
      assert.equal(cursor, step.expect.cursor, context + ": cursor");
      assert.equal(helpers.snippetsSessionIsActive(session), step.expect.active, context + ": active");
      assert.equal(session.stops.length, step.expect.stop_count, context + ": stop count");
      if (step.expect.active) {
        assert.equal(session.index, step.expect.index, context + ": index");
        const current = helpers.snippetsSessionCurrentStop(session);
        assert.ok(current, context);
        assert.equal(current.offset, step.expect.current_offset, context + ": current offset");
        assert.equal(current.length, step.expect.current_length, context + ": current length");
      } else {
        assert.equal(session.stops.length, 0, context + ": final empty");
        assert.equal(step.expect.current_offset, null, context + ": current offset");
        assert.equal(step.expect.current_length, null, context + ": current length");
      }
    }
    assert.equal(helpers.snippetsSessionIsActive(session), false, trace.name + ": trace must end empty");
  }
});

test("advanceForEditor completes a trailing $0 and skips nested inner exits", () => {
  const plan = helpers.snippetsPlanRich("$1x$0y", "utf16");
  const session = helpers.snippetsSessionEmpty();
  helpers.snippetsExpandRich(session, 0, plan.text.length, plan.stops);
  assert.equal(helpers.snippetsAdvanceForEditor(session), 1);
  assert.equal(helpers.snippetsSessionIsActive(session), false);

  const nestedOuter = helpers.snippetsPlanRich("${1:outer}${2:end}", "utf16");
  const nestedInner = helpers.snippetsPlanRich("x${1:in}$0", "utf16");
  const nested = helpers.snippetsSessionEmpty();
  helpers.snippetsExpandRich(nested, 0, nestedOuter.text.length, nestedOuter.stops);
  helpers.snippetsExpandRich(nested, 0, 5, nestedInner.stops);
  assert.equal(helpers.snippetsFieldIndicator(nested).current, 1);
  helpers.snippetsAdvanceForEditor(nested);
  assert.equal(helpers.snippetsSessionCurrentStop(nested).stopIndex, 2);
  assert.equal(helpers.snippetsSessionIsActive(nested), true);
});

test("indented multiline cb/cbb shifts UTF-16 stops by the line indent", () => {
  const entry = {
    trigger: "cb",
    canonical: "cb",
    match: "word",
    text: "```$1\n$2\n```",
    stops_utf16: [
      { index: 1, location: 3, length: 2 },
      { index: 2, location: 6, length: 2 },
    ],
    exit_utf16: 11,
    direct_tab: true,
  };
  const planned = helpers.snippetsPlanRich("```${1:js}\n${2:body}\n```", "utf16", {
    lineIndent: "    ",
    indentContinuationLines: true,
  });
  assert.equal(planned.text, "```js\n    body\n    ```");
  const indented = helpers.snippetsApplyContinuationIndent(entry, "    ");
  assert.equal(indented.text, "```$1\n    $2\n    ```");
  assert.equal(indented.stops_utf16[0].location, 3);
  assert.equal(indented.stops_utf16[1].location, 10);
  assert.equal(indented.exit_utf16, 19);
});

test("a 9th nested expansion is refused and the 8 outer sessions stay intact", () => {
  const session = helpers.snippetsSessionEmpty();
  let lo = 0;
  let hi = 1000;
  const stop = [{ index: 1, location: 0, length: 1 }];
  for (let i = 0; i < 8; i += 1) {
    helpers.snippetsExpandRich(session, lo, hi, stop, { trigger: "n" + i });
    lo += 1;
    hi -= 1;
  }
  const before = helpers.snippetsSessionClone(session);
  helpers.snippetsExpandRich(session, lo, hi, stop, { trigger: "overflow" });
  assert.equal(session.sessions.length, helpers.SNIPPETS_MAX_SESSION_DEPTH);
  assert.equal(session.stops.length, helpers.SNIPPETS_MAX_SESSION_DEPTH);
  assert.deepEqual(session.sessions.map((span) => span.id), before.sessions.map((span) => span.id));
  assert.equal(helpers.snippetsSessionCurrentStop(session).session, before.stops[before.index].session);
  const crumb = helpers.snippetsSessionBreadcrumb(session);
  assert.equal(crumb.length, 8);
});

test("the undo checkpoint ring keeps 16 entries and restores the parent session", () => {
  const ring = helpers.snippetsCheckpointRing();
  for (let i = 0; i < 20; i += 1) {
    const session = helpers.snippetsSessionEmpty();
    helpers.snippetsExpandRich(session, 0, 4, [{ index: 1, location: 0, length: 1 }]);
    helpers.snippetsCheckpointPush(ring, { key: "r" + i, revision: i, session, trigger: "x" });
  }
  assert.equal(ring.items.length, 16);
  assert.equal(ring.items[0].key, "r4");
  const restored = helpers.snippetsCheckpointRestore(ring, (item) => item.revision === 18);
  assert.equal(restored.key, "r18");
  assert.equal(helpers.snippetsSessionIsActive(restored.session), true);
  assert.equal(ring.items.length, 14);
});
