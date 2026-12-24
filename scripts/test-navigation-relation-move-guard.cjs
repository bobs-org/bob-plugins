// Moving-label fail-closed guard (policy phase of
// plan:202612/obsidian_moving_relations.md). Until the moving-close
// delegation (phase commit, 429b) is installed, a configured
// `dependents: move` cancel/complete on an open source must refuse with an
// update notice rather than performing a plain close. Already-closed
// sources keep the link-only path. Covers both selected rows and direct
// typed entries.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");

global.window = global.window || { setTimeout: (callback) => callback() };

const { parseRelationConfigYaml: parseYaml } = require("./relation-config-yaml-test-helper.cjs");

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    class TestModal extends ModalStub {}
    return {
      MarkdownView: EmptyClass,
      Modal: TestModal,
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Platform: { isDesktopApp: true },
      Plugin: EmptyClass,
      normalizePath: (value) => String(value || ""),
      parseYaml,
    };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class EditorView {} };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const MOVING_YAML = `relations:
  cancel_labels:
    - {label: superseded by, dependents: move}
  complete_labels:
    - {label: implemented by, dependents: move}
`;

function closeConfig() {
  helpers.resetRelationsCloseLabelsConfigCache();
  try {
    return helpers.loadRelationsCloseLabels({
      configPath: "/test/config.yml",
      fsModule: {
        statSync: () => ({ mtimeMs: 1, size: MOVING_YAML.length }),
        readFileSync: () => MOVING_YAML,
      },
      parseYaml,
      warn: () => {},
    });
  } finally {
    helpers.resetRelationsCloseLabelsConfigCache();
  }
}

function makePicker(overrides = {}) {
  const calls = { commits: [] };
  const config = overrides.config || closeConfig();
  const base = {
    app: { plugins: { plugins: {} } },
    plugin: {},
    filePath: "inbox.md",
    editor: null,
    relationLabelMode: "add",
    relationLabelTargets: overrides.targets || [],
    stageSources: overrides.sources || [],
    linkedFrom: overrides.linkedFrom === true,
    rawQuery: overrides.rawQuery || "",
    isLinkedFromSession() {
      return this.linkedFrom;
    },
    relationStageSourceRefs() {
      return this.stageSources;
    },
    relationCloseLabelsConfig() {
      return config;
    },
    relationCancelContentForRef(ref) {
      return String((ref && ref.rawLine) || "");
    },
    relationCancelPreviewForLabel() {
      return null;
    },
    relationLabelCloseCounts() {
      return { closeCount: 1 };
    },
    relationLabelCloseNonce() {
      return null;
    },
    getRawQuery() {
      return this.rawQuery;
    },
    async commitRelationEdit(groups) {
      calls.commits.push(groups);
      return true;
    },
    refreshRelationConsequenceStrip() {},
    renderResults() {},
  };
  const picker = Object.create(
    helpers.BulletPropertyPickerRelationStageMixin.prototype,
  );
  picker.relationLabelNaming = helpers.BulletPropertyPickerModal.prototype.relationLabelNaming;
  picker.finishRelationLabelNaming = helpers.BulletPropertyPickerModal.prototype.finishRelationLabelNaming;
  picker.relationLabelsApi = () => null;
  return { picker: Object.assign(picker, base), calls };
}

const OPEN_SOURCE = {
  path: "inbox.md",
  line: 1,
  blockId: "open1",
  rawLine: "- [ ] #task Open source ^open1",
};
const CLOSED_SOURCE = {
  path: "inbox.md",
  line: 2,
  blockId: "closed1",
  rawLine: "- [-] #task Closed source ^closed1",
};
const TARGET = { path: "db.md", line: 3, blockId: "tgt", rawLine: "- [ ] #task Target ^tgt" };

test("moving helpers mark only configured cancel/complete move labels", () => {
  const config = closeConfig();
  assert.deepEqual(config.cancel.moving, ["superseded by"]);
  assert.deepEqual(config.complete.moving, ["implemented by"]);
  assert.equal(helpers.relationCloseMovesDependents("superseded by", config), true);
  assert.equal(helpers.relationCloseMovesDependents("implemented by", config), true);
  assert.equal(helpers.relationCloseMovesDependents("duplicate of", config), false);
  assert.equal(helpers.relationCloseMovesDependents("starts after", config), false);
  assert.equal(helpers.relationCloseMovesDependents("merged into", config), false);
});

test("a selected moving close on an open source refuses with an update notice", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({ sources: [OPEN_SOURCE], targets: [TARGET] });
  const committed = await picker.commitRelationLabel(
    { kind: "relation-label", label: "superseded by", typed: false },
  );
  assert.equal(committed, false);
  assert.equal(calls.commits.length, 0);
  assert.ok(
    notices.some((notice) => /Update Bob Navigation Hotkeys to move dependents/.test(notice)),
    `expected the update notice, saw: ${JSON.stringify(notices)}`,
  );
});

test("a directly typed moving close on an open source also refuses", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({
    sources: [OPEN_SOURCE],
    targets: [TARGET],
    rawQuery: "superseded by",
  });
  const committed = await picker.commitRelationLabel(null);
  assert.equal(committed, false);
  assert.equal(calls.commits.length, 0);
  assert.ok(
    notices.some((notice) => /Update Bob Navigation Hotkeys to move dependents/.test(notice)),
    `expected the update notice, saw: ${JSON.stringify(notices)}`,
  );
});

test("a moving close on already-closed sources keeps the link-only path", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({ sources: [CLOSED_SOURCE], targets: [TARGET] });
  const committed = await picker.commitRelationLabel(
    { kind: "relation-label", label: "superseded by", typed: false },
  );
  assert.equal(committed, true);
  assert.equal(calls.commits.length, 1);
  assert.ok(
    !notices.some((notice) => /Update Bob Navigation Hotkeys to move dependents/.test(notice)),
    `closed sources must not see the update notice: ${JSON.stringify(notices)}`,
  );
});

test("a free label on an open source still commits", async () => {
  notices.length = 0;
  const freeConfig = (() => {
    helpers.resetRelationsCloseLabelsConfigCache();
    try {
      return helpers.loadRelationsCloseLabels({
        configPath: "/test/config.yml",
        fsModule: {
          statSync: () => ({ mtimeMs: 1, size: 10 }),
          readFileSync: () => "relations:\n  cancel_labels:\n    - duplicate of\n",
        },
        parseYaml,
        warn: () => {},
      });
    } finally {
      helpers.resetRelationsCloseLabelsConfigCache();
    }
  })();
  const { picker, calls } = makePicker({
    sources: [OPEN_SOURCE],
    targets: [TARGET],
    config: freeConfig,
  });
  const committed = await picker.commitRelationLabel(
    { kind: "relation-label", label: "duplicate of", typed: false },
  );
  assert.equal(committed, true);
  assert.equal(calls.commits.length, 1);
});
