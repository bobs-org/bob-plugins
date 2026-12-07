"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const runner = require("./obsidian-ref-reparent-acceptance-e2e.cjs");
const flows = require("./obsidian-ref-reparent-acceptance-e2e-flows.cjs");

test("reparent flows cover every required gesture without stubbing the move", () => {
  assert.deepEqual([...flows.FLOW_NAMES].sort(), [
    "delayed-apply-dismissal-and-save-conflicts",
    "hotkey-moves-reference-task-embed-parent-together",
    "lives-under-picker-layout-and-consequence",
    "managed-embed-keeps-pane-and-cursor",
    "old-binary-and-missing-ledger-never-write",
    "yaml-offer-enter-moves-each-dismissal-restores",
  ].sort());
  const source = fs.readFileSync(path.join(__dirname, "obsidian-ref-reparent-acceptance-e2e-flows.cjs"), "utf8");
  assert.match(source, /sendKey\(client, ["']-["'], \{ ctrl: true, shift: true \}\)/);
  assert.match(source, /managed-embed/);
  assert.match(source, /Lives under/);
  assert.match(source, /yaml-offer/i);
  const yamlStart = source.indexOf('"yaml-offer-enter-moves-each-dismissal-restores": async');
  const oldBinaryStart = source.indexOf('"old-binary-and-missing-ledger-never-write": async');
  const yamlFlow = source.slice(yamlStart, oldBinaryStart);
  assert.ok(yamlStart >= 0 && oldBinaryStart > yamlStart, "YAML offer flow exists");
  assert.ok(
    yamlFlow.indexOf("const beforeLine = disk(ctx, ref)") < yamlFlow.indexOf("const current = await startYamlChange(ctx, ref, \"bob\", marker)"),
    "dismissal captures the original parent span before editing it",
  );
  assert.match(source, /old-binary|missing-ledger/i);
  assert.match(source, /delayed-apply/i);
  assert.match(source, /async function closePropertyEditor\(client, label\)/);
  assert.match(source, /await closePropertyEditor\(client, `previous Ref Card closes before/);
  assert.match(source, /Ref Card reopens after accepted YAML move/);
  assert.match(source, /Ref Card reopens after \$\{gesture\} put-back/);
  assert.match(yamlFlow, /modalOpen: modal\?\.isOpen === true/);
  assert.match(yamlFlow, /modalPath: modal\?\.filePath \|\| ""/);
  assert.doesNotMatch(yamlFlow, /modal:\s*plugin\?\.propertyEditorModal/);
  assert.match(source, /function liveReparentCalls\(ctx, rows = startedCalls\(ctx\)\) \{[\s\S]*?filter\(\(row\) => !row\.args\.includes\("-d"\)\)/);
  const delayedStart = source.indexOf('"delayed-apply-dismissal-and-save-conflicts": async');
  const delayedFlow = source.slice(delayedStart);
  assert.ok(delayedStart >= 0, "delayed apply flow exists");
  assert.match(delayedFlow, /liveReparentCalls\(ctx\)\.length > beforeCalls/);
  assert.match(delayedFlow, /const delayed = liveReparentCalls\(ctx\)\.slice\(beforeCalls\)/);
  assert.match(source, /landOnReviewTask\(client, "\^reparent-ordinary"\)/);
  assert.match(source, /containsTask: ranges\.some/);
  assert.match(source, /did not park the active review walk/);
  assert.match(source, /data-property-row="setting::\$\{settingId\}"/);
  assert.match(source, /if \(clicked\) await sendKey\(client, "Enter"\)/);
  assert.match(source, /bob ref rename live_sase <NEW>/);
  assert.match(source, /routes\.picker \|\| !routes\.editor \|\| routes\.clipboard !== renameCommand/);
  assert.match(source, /File name route editor closes after dismissal/);
  assert.match(source, /path: "ref\/papers\/live_sase\.md", target: "bob", label: "task-owned"/);
  assert.match(source, /visibleItems/);
  assert.doesNotMatch(source, /stubExecFile|__seedController/i);
  assert.match(source, /app\.workspace\.iterateAllLeaves/);
  assert.doesNotMatch(source, /getLeafById/);
  assert.equal(
    flows.FLOW_NAMES.indexOf("hotkey-moves-reference-task-embed-parent-together"),
    flows.FLOW_NAMES.length - 1,
    "the fixture-mutating reference move runs last",
  );
});

test("reparent runner reuses the Ref Card harness and records live evidence", () => {
  const source = fs.readFileSync(path.join(__dirname, "obsidian-ref-reparent-acceptance-e2e.cjs"), "utf8");
  assert.match(source, /obsidian-record-card-e2e\.cjs/);
  assert.match(source, /writeReparentBobShim/);
  assert.match(source, /isolated profile\/vault/);
  assert.match(source, /no-console-exceptions/);
  assert.match(source, /cli-invocations-recorded/);
  assert.match(source, /BOB_BIN/);
  assert.match(source, /BOB_CLI_DIR/);
  assert.match(source, /findTasksPluginSource/);
  assert.match(source, /obsidian-tasks-plugin/);
  assert.match(source, /xvfb-run/);
  assert.match(source, /visualVerdict: "pending"/);
});

test("offline self-test runs without launching Obsidian", () => {
  runner.selfTest();
  const result = spawnSync(process.execPath, [path.join(__dirname, "obsidian-ref-reparent-acceptance-e2e.cjs"), "--self-test"], {
    encoding: "utf8", timeout: 10000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no Obsidian launched/);
});

test("runner arguments reject missing values and unknown options", () => {
  assert.equal(runner.parseArgs(["--self-test", "--out", "/tmp/reparent"]).selfTest, true);
  assert.throws(() => runner.parseArgs(["--out"]), /requires/);
  assert.throws(() => runner.parseArgs(["--unknown"]), /Unknown argument/);
});
