"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fixtureLib = require("./obsidian-editor-viewport-e2e-lib.cjs");
const viewportProbe = require("./obsidian-editor-viewport-e2e.cjs");

test("viewport fixture uses canonical daily and bank notes and carries each probe surface", () => {
  const fixture = fixtureLib.buildFixture("2026-12-02");
  const lines = fixture.main.split("\n");
  assert.equal(fixture.mainPath, "2026/20261202.md");
  assert.equal(fixture.bankPath, "bank/2026-12.md");
  assert.equal(fixture.bankHubPath, "bank.md");
  assert.match(fixture.bankHub, /bank:\n  accounts:\n    checking:/);
  assert.match(fixture.bankHub, /start: 2026-12-02/);
  assert.equal(fixture.targetPath, "viewport-target.md");
  assert.ok(lines.length >= 2000);
  assert.ok(lines.some((line) => line.includes("[scheduled:: 2026-12-02]")), "fixture is missing the Dataview inline-field visibility probe");
  for (const token of [
    "[priority:: high]",
    "[scheduled:: 2026-12-02]",
    "[theme:: WRITE]",
    "#off",
    "[type:: BUILD]",
    "**DEPENDS ON:**",
    "**BLOCKS:**",
    "**LINKS:**",
    "**LINKED FROM:**",
    "Required child task",
    "**NOTES**",
    "**WORK LOG**",
    "[[viewport-target#^viewport-target|target task]]",
    "copy: viewport synthetic payload",
    "run: bob version",
    "## Events",
    "## Gaps",
    "Synthetic gap anchor",
    "## Pomodoros",
  ]) assert.ok(fixture.main.includes(token), "fixture is missing " + token);
  assert.match(fixture.bank, /\$12\.00 Synthetic bank row/);
  assert.match(fixture.main, /\*\*1400-1430\*\* Synthetic event/);
  assert.match(fixture.main, /\*\*1410-1420\*\* \[t:: 10m\]/);
  assert.match(fixture.target, /probe_state: before/);
  assert.match(fixture.target, /\[id:: viewport-target\]/);
  assert.equal(fixtureLib.bankDayHeading("2026-12-02"), "## Wed Dec 2");
});

test("visible provider assertions require an active-editor element intersecting the viewport", () => {
  const expression = viewportProbe.visibleInEditorExpression('.dataview.inline-field-key[data-dv-key="dependsOn"]');
  assert.match(expression, /activeLeaf\?\.view\?\.containerEl/);
  assert.match(expression, /getClientRects\(\)/);
  assert.match(expression, /getBoundingClientRect\(\)/);
  assert.match(expression, /rect\.left<innerWidth/);
  assert.match(expression, /rect\.top<innerHeight/);
  assert.match(expression, /dataview\.inline-field-key/);
});

test("canonical snapshots preserve order and compare data and widget labels without exposing them", () => {
  const before = fixtureLib.canonicalSnapshot([
    { tag: "SPAN", classes: ["bob-mark", "is-ready"], data: { "data-state": "ready" }, label: "Synthetic private task label" },
    { tag: "A", classes: ["bob-chip"], data: { "data-target": "Target#task" }, label: "Target" },
  ]);
  const same = fixtureLib.canonicalSnapshot([
    { tag: "span", classes: ["is-ready", "bob-mark", "bob-mark"], data: { "data-state": "ready" }, label: "Synthetic private task label" },
    { tag: "a", classes: ["bob-chip"], data: { "data-target": "Target#task" }, label: "Target" },
  ]);
  const changed = fixtureLib.canonicalSnapshot([
    { tag: "span", classes: ["is-ready", "bob-mark"], data: { "data-state": "done" }, label: "Synthetic private task label" },
    { tag: "a", classes: ["bob-chip"], data: { "data-target": "Target#task" }, label: "Target" },
  ]);
  assert.equal(fixtureLib.snapshotEqual(before, same), true);
  assert.equal(fixtureLib.snapshotEqual(before, changed), false);
  assert.equal(fixtureLib.snapshotEqual(before, before.slice().reverse()), false);
  const report = JSON.stringify({ summary: fixtureLib.snapshotSummary(before), mismatch: fixtureLib.safeSnapshotMismatch(before, changed) });
  assert.ok(!report.includes("Synthetic private task label"));
  assert.ok(!report.includes("Target#task"));
  assert.match(report, /bob-mark/);
  assert.equal(fixtureLib.snapshotSummary(before).entries, 2);
});

test("fixture dates reject impossible dates and report mismatch details stay structural", () => {
  assert.throws(() => fixtureLib.buildFixture("2026-02-30"), /real calendar date/);
  const left = fixtureLib.canonicalSnapshot([{ tag: "span", classes: ["bob-a"], data: {}, label: "private text" }]);
  const right = fixtureLib.canonicalSnapshot([{ tag: "span", classes: ["bob-b"], data: {}, label: "other private text" }]);
  const mismatch = fixtureLib.safeSnapshotMismatch(left, right);
  assert.deepEqual(mismatch.leftClasses, ["bob-a"]);
  assert.deepEqual(mismatch.rightClasses, ["bob-b"]);
  assert.ok(!JSON.stringify(mismatch).includes("private text"));
});

test("snapshot mismatch reports capped row, class, data-hash, and label changes without values", () => {
  const left = fixtureLib.canonicalSnapshot([
    { tag: "span", classes: ["bob-before"], data: { "data-private": "private-left" }, label: "private label left" },
    ...Array.from({ length: 14 }, (_, index) => ({ tag: "i", classes: ["before-" + index], data: {}, label: "left" })),
  ]);
  const right = fixtureLib.canonicalSnapshot([
    { tag: "a", classes: ["bob-after"], data: { "data-private": "private-right" }, label: "private label right" },
    ...Array.from({ length: 14 }, (_, index) => ({ tag: "b", classes: ["after-" + index], data: {}, label: "right" })),
  ]);
  const mismatch = fixtureLib.safeSnapshotMismatch(left, right);
  const report = JSON.stringify(mismatch);

  assert.equal(mismatch.firstDifferentIndex, 0);
  assert.equal(mismatch.differenceCount, 15);
  assert.equal(mismatch.differences.length, 12);
  assert.equal(mismatch.truncated, true);
  assert.deepEqual(mismatch.differences[0], {
    index: 0,
    leftTag: "span",
    rightTag: "a",
    addedClasses: ["bob-after"],
    removedClasses: ["bob-before"],
    changedData: [{
      key: "data-private",
      leftSha256: require("node:crypto").createHash("sha256").update("private-left").digest("hex"),
      rightSha256: require("node:crypto").createHash("sha256").update("private-right").digest("hex"),
    }],
    labelDigestChanged: true,
  });
  assert.ok(!report.includes("private-left"));
  assert.ok(!report.includes("private-right"));
  assert.ok(!report.includes("private label"));
});

test("editor-container rows compare classes and data but never label the whole rendered document", () => {
  assert.equal(fixtureLib.snapshotRowLabel("  Copy   chip\nface ", false), "Copy chip face");
  assert.equal(fixtureLib.snapshotRowLabel("x".repeat(300), false).length, 240);
  assert.equal(fixtureLib.snapshotRowLabel("# Title line\nOff-screen render margin", true), "");
  assert.ok(viewportProbe.SNAPSHOT_EXPRESSION.includes("const snapshotRowLabel=function snapshotRowLabel("));
  assert.ok(viewportProbe.SNAPSHOT_EXPRESSION.includes(
    'snapshotRowLabel(el.textContent,el.matches(".cm-content")||Boolean(el.querySelector(".cm-content")))',
  ));
  const [root] = fixtureLib.canonicalSnapshot([{
    tag: "DIV",
    classes: ["cm-editor", "bob-property-card-owns-title"],
    data: {},
    label: fixtureLib.snapshotRowLabel("rendered document text", true),
  }]);
  assert.deepEqual(root, { tag: "div", classes: ["bob-property-card-owns-title", "cm-editor"], data: {}, label: "" });
});
