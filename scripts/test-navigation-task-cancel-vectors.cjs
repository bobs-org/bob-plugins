// Shared task-cancel vectors: cancel/prune planners, cancel-label keys,
// config loader, and planRelationCancelEffects (§17).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

// Shared moving-label YAML subset (§23 MD2): block/flow mappings,
// booleans, and sequences the policy rejects must parse to real types.
const { parseRelationConfigYaml: parseConfigYamlWithLists } = require("./relation-config-yaml-test-helper.cjs");

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownView: EmptyClass,
      Modal: class {},
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Plugin: EmptyClass,
      parseYaml: parseConfigYamlWithLists,
    };
  }
  if (request === "@codemirror/view") return { EditorView: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const vectorsPath = path.join(
  __dirname,
  "../plugins/bob-navigation-hotkeys/scripts/fixtures/task_cancel/vectors.json",
);
const vectors = JSON.parse(fs.readFileSync(vectorsPath, "utf8"));

function skipRustOnly(vector) {
  return vector && vector.rust_only === true;
}

test("cancel vectors drive planTaskCancelBatch", () => {
  for (const vector of vectors.cancel || []) {
    if (skipRustOnly(vector)) continue;
    const lines = String(vector.content || "").split(/\n/);
    const session = {
      valid: true,
      targets: [
        {
          line: vector.line,
          rawLine: String(lines[vector.line] || ""),
        },
      ],
    };
    const plan = helpers.planTaskCancelBatch(vector.content, session, {
      date: vector.date,
      stamp: vector.stamp,
      reason: vector.reason,
      fallbackReason: vector.fallbackReason,
    });
    const expected = vector.expected;
    assert.equal(plan.valid, expected.valid, vector.name);
    assert.equal(plan.recurring, expected.recurring, vector.name);
    assert.equal(plan.error, expected.error, vector.name);
    assert.equal(plan.content, expected.content, vector.name);
    assert.equal(plan.cancelledCount, expected.cancelledCount, vector.name);
    assert.equal(plan.skippedClosedCount, expected.skippedClosedCount, vector.name);
    assert.equal(plan.loggedCount, expected.loggedCount, vector.name);
    assert.equal(plan.createdLogCount, expected.createdLogCount, vector.name);
    assert.equal(
      plan.fallbackLoggedCount,
      expected.fallbackLoggedCount,
      vector.name,
    );
  }
});

test("prune vectors drive planDeferredPomodoroLinkCleanup", () => {
  for (const vector of vectors.prune || []) {
    if (skipRustOnly(vector)) continue;
    const noteIndex = helpers.createScheduledRecoveryNoteIndex(
      (vector.notePaths || []).map((entry) => ({ path: entry })),
    );
    const plan = helpers.planDeferredPomodoroLinkCleanup(
      vector.content,
      vector.targets,
      {
        dailyPath: vector.dailyPath,
        noteIndex,
        keepNotes: vector.keepNotes === true,
        cancelKeepsNotes: vector.cancelKeepsNotes === true,
      },
    );
    const expected = vector.expected;
    assert.equal(plan.changed, expected.changed, vector.name);
    assert.equal(plan.content, expected.content, vector.name);
    assert.equal(plan.removedLinkCount, expected.removedLinkCount, vector.name);
    assert.equal(plan.removedBulletCount, expected.removedBulletCount, vector.name);
    assert.equal(plan.removedEntryCount, expected.removedEntryCount, vector.name);
    assert.equal(plan.unresolvedCount, expected.unresolvedCount, vector.name);
  }
});

test("rule vectors drive planRelationCancelEffects", () => {
  for (const vector of vectors.rule || []) {
    if (skipRustOnly(vector)) continue;
    const plan = helpers.planRelationCancelEffectsFromVector(vector);
    const planned = plan.sources[0];
    assert.ok(planned, vector.name);
    assert.equal(planned.verdict, vector.expected.verdict, vector.name);
    assert.equal(planned.cancels, vector.expected.cancels, vector.name);
  }
});

test("key vectors pin relationCancelLabelKey matching", () => {
  for (const vector of vectors.key || []) {
    if (skipRustOnly(vector)) continue;
    const key = helpers.relationCancelLabelKey(vector.input);
    assert.equal(key, vector.expected.key, vector.name);
    const configured = new Set(
      (vector.configured || []).map((entry) => helpers.relationCancelLabelKey(entry)),
    );
    assert.equal(configured.has(key), vector.expected.matches, vector.name);
  }
});

test("config vectors drive loadRelationsCancelLabels", () => {
  for (const vector of vectors.config || []) {
    if (skipRustOnly(vector)) continue;
    helpers.resetRelationsCancelLabelsConfigCache();
    helpers.resetRelationsLinkedFromLinesConfigCache();
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (message) => warnings.push(String(message));
    const fsModule = {
      statSync: () => ({ mtimeMs: 1, size: String(vector.yaml || "").length }),
      readFileSync: () => String(vector.yaml || ""),
    };
    try {
      const loaded = helpers.loadRelationsCancelLabels({
        configPath: "/test/config.yml",
        fsModule,
        parseYaml: parseConfigYamlWithLists,
      });
      helpers.loadRelationsLinkedFromLinesEnabled({
        configPath: "/test/config.yml",
        fsModule,
        parseYaml: parseConfigYamlWithLists,
      });
      assert.deepEqual(loaded.keys, vector.expected.keys, vector.name);
      assert.equal(warnings.length, vector.expected.warning_count, vector.name);
      if (vector.expected.linked_from_lines !== undefined) {
        helpers.resetRelationsLinkedFromLinesConfigCache();
        const enabled = helpers.loadRelationsLinkedFromLinesEnabled({
          configPath: "/test/config.yml",
          fsModule,
          parseYaml: parseConfigYamlWithLists,
        });
        assert.equal(enabled, vector.expected.linked_from_lines, vector.name);
      }
    } finally {
      console.warn = originalWarn;
      helpers.resetRelationsCancelLabelsConfigCache();
      helpers.resetRelationsLinkedFromLinesConfigCache();
    }
  }
});
