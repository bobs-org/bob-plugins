// JS readers for the frozen MOVED line share bob-cli's moved_line vectors.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const { helpers: blockId } = require("./block-id-prompt-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");
const { parseRelationConfigYaml } = require("./relation-config-yaml-test-helper.cjs");

const ROOT = path.join(__dirname, "..");
const PLUGINS = path.join(ROOT, "plugins");
const CANONICAL_DIR = path.join(__dirname, "..", "..", "..", "..", "..", "tests", "fixtures", "dependent_moves");
const PLUGIN_IDS = ["bob-navigation-hotkeys", "task-status-cycler", "block-id-prompt", "bob-ledger-tools"];
const FIXTURE_FILES = ["README.md", "vectors.json"];
const vectorsPath = (plugin) => path.join(PLUGINS, plugin, "scripts", "fixtures", "dependent_moves", "vectors.json");
const vectors = JSON.parse(fs.readFileSync(vectorsPath("task-status-cycler"), "utf8"));

test("dependent-move fixture copies match each other and bob-cli", (t) => {
  for (const plugin of PLUGIN_IDS) {
    for (const file of FIXTURE_FILES) {
      const copied = fs.readFileSync(path.join(PLUGINS, plugin, "scripts", "fixtures", "dependent_moves", file));
      const cycler = fs.readFileSync(path.join(PLUGINS, "task-status-cycler", "scripts", "fixtures", "dependent_moves", file));
      assert.ok(copied.equals(cycler), `${plugin} ${file} matches the cycler copy`);
      if (fs.existsSync(path.join(CANONICAL_DIR, file))) {
        assert.ok(copied.equals(fs.readFileSync(path.join(CANONICAL_DIR, file))), `${plugin} ${file} matches bob-cli`);
      } else {
        t.diagnostic("bob-cli dependent-move vectors are not beside this checkout; skipped canonical comparison");
      }
    }
  }
});

test("ledger MOVED parser follows every shared parse verdict", () => {
  for (const vector of vectors.moved_line.filter((row) => row.kind === "parse")) {
    const options = {
      inCode: vector.context === "fenced code",
      isDirectChild: vector.context !== "grandchild of a #task",
    };
    const parsed = ledger.parseMovedLine(vector.line, options);
    assert.equal(parsed.verdict, vector.verdict, vector.id);
  }
});

test("MOVED rows are excluded from Task Link, relation mention, and dependency input", () => {
  const accepted = "  - 🧱 **MOVED:** [[#^d]] → [[#^t]]";
  const malformed = "  - 🧱 **MOVED:** [[#^d]] →";
  for (const reader of [nav, cycler, blockId, ledger]) {
    assert.equal(reader.isManagedMovedLine(accepted), true);
    assert.equal(reader.isManagedMovedLine(malformed), true, "malformed MOVED shapes remain managed for exclusions");
  }
  for (const reader of [nav, cycler, blockId]) {
    assert.equal(reader.taskReqIsMovedLine(accepted), true, "the requirement twin recognizes MOVED as a managed child");
    assert.equal(reader.taskReqIsManagedLinkLine(accepted), true, "MOVED belongs to the managed-links zone");
  }
  assert.equal(nav.isManagedDependencyLine(accepted), true);
  assert.equal(nav.isManagedDependencyLine(malformed), true);
  assert.equal(cycler.isTaskLinkExclusionLine(accepted), true);
  assert.equal(cycler.isTaskLinkExclusionLine(malformed), true);
  assert.equal(cycler.parseSuccessorLiveLink(accepted), null);
  assert.equal(cycler.taskMovedLineNoticeParts(accepted).dependents, 1);
  assert.equal(blockId.isManagedDependencyLine(accepted), true);
  assert.equal(blockId.TASK_MOVED_LINE_NOTICE, "🧱 MOVED is a record of a closing label · it changes no dependencies");
  assert.equal(ledger.mentionIsEdgeLine(accepted), true);
  assert.equal(ledger.mentionIsEdgeLine(malformed), true);
  assert.equal(ledger.taskLinkMarkIsManagedRowText(accepted), true);
  assert.equal(ledger.taskLinkMarkDocContext([accepted], "n.md").eligible(0), false);
  assert.deepEqual(ledger.planBlockLinks(accepted), []);
  assert.deepEqual(ledger.planBlockLinks(malformed), []);
  assert.equal(ledger.parseMovedLine("  - 🧱 **BLOCKS:** [[#^d]]").verdict, "not-a-line");
  assert.equal(ledger.parseMovedLine("  - ⛓️ **DEPENDS ON:** [[#^d]]").verdict, "not-a-line");
});

test("MOVED remains a managed link child without reserving a user drawer title", () => {
  const moved = "  - 🧱 **MOVED:** [[#^d]] → [[#^t]]";
  for (const reader of [nav, cycler]) {
    assert.deepEqual(reader.taskBlockClassifyChild(moved, true), { type: "managed-link", link: "moved" });
    const content = [
      "- [ ] #task Source ^s",
      moved,
      "  - 🧱 **BLOCKS:** [[#^z]]",
      "  - [ ] requirement",
    ].join("\n");
    const task = reader.taskBlockFindTask(content, 0);
    assert.ok(task);
    assert.equal(reader.taskBlockPlanTidy(content, task), null, "MOVED already has its canonical managed-link position");
  }
  assert.equal(nav.relationInsertSlot(["- [ ] #task Source ^s", moved], 0, "links").lineIndex, 2,
    "new LINKS entries follow the managed MOVED child");
  assert.deepEqual(cycler.drawer_body_title("**Moved**"), { title: "Moved", marker: "bold" });
  assert.deepEqual(cycler.can_create_drawer("Moved", true), { ok: true });
});

test("MOVED shape stays closed to lowercase, marker-less, and plain user labels", () => {
  const cases = [
    ["- 🧱 **moved:** [[#^d]] → [[#^t]]", false],
    ["🧱 **MOVED:** [[#^d]] → [[#^t]]", false],
    ["  - **Moved**", false],
    ["  - 🧱 **MOVED:** prose without an arrow", true],
  ];
  for (const [line, expected] of cases) {
    assert.equal(nav.isManagedMovedLine(line), expected, line);
    assert.equal(cycler.isManagedMovedLine(line), expected, line);
    assert.equal(blockId.isManagedMovedLine(line), expected, line);
    assert.equal(ledger.isManagedMovedLine(line), expected, line);
  }
});

function dependentMoveConfigActual(loaded) {
  const listActual = (list, withDependents) => {
    const keys = Array.isArray(list.keys) ? list.keys : [];
    const labels = list.labels && typeof list.labels === "object" ? list.labels : {};
    return keys.map((key) => {
      const row = { label: String(labels[key] || key) };
      if (withDependents) {
        const moving = Array.isArray(list.moving) ? list.moving : [];
        row.dependents = moving.includes(key) ? "move" : "free";
      }
      return row;
    });
  };
  return {
    cancel: listActual(loaded.cancel, true),
    complete: listActual(loaded.complete, true),
    successor: listActual(loaded.successor, false),
    merge: listActual(loaded.merge, false),
    warning_count: Array.isArray(loaded.warnings) ? loaded.warnings.length : 0,
  };
}

function loadNavConfig(yaml, warnings) {
  nav.resetRelationsCloseLabelsConfigCache();
  try {
    return nav.loadRelationsCloseLabels({
      configPath: "/test/config.yml",
      fsModule: {
        statSync: () => ({ mtimeMs: 1, size: yaml.length }),
        readFileSync: () => yaml,
      },
      parseYaml: parseRelationConfigYaml,
      warn: (message) => warnings.push(String(message)),
    });
  } finally {
    nav.resetRelationsCloseLabelsConfigCache();
  }
}

function loadCyclerConfig(yaml, warnings) {
  cycler.resetRelationSuccessorLabelsCache();
  try {
    return cycler.loadRelationSuccessorLabels({
      configPath: "/test/config.yml",
      fsModule: {
        statSync: () => ({ mtimeMs: 1, size: yaml.length }),
        readFileSync: () => yaml,
      },
      parseYaml: parseRelationConfigYaml,
      warn: (message) => warnings.push(String(message)),
    });
  } finally {
    cycler.resetRelationSuccessorLabelsCache();
  }
}

test("moving config vectors pass through the navigation consumer", () => {
  for (const vector of vectors.config || []) {
    const warnings = [];
    const loaded = loadNavConfig(String(vector.yaml || ""), warnings);
    assert.deepEqual(dependentMoveConfigActual(loaded), vector.expected, `${vector.id} ${vector.name}`);
    assert.equal(warnings.length, vector.expected.warning_count, `${vector.id} warning count`);
    for (const row of [...loaded.cancel.keys, ...loaded.complete.keys]) {
      const inCancelMoving = Array.isArray(loaded.cancel.moving) && loaded.cancel.moving.includes(row);
      const inCompleteMoving = Array.isArray(loaded.complete.moving) && loaded.complete.moving.includes(row);
      assert.equal(
        nav.relationCloseMovesDependents(row, loaded),
        inCancelMoving || inCompleteMoving,
        `${vector.id} moving helper for ${row}`,
      );
    }
  }
});

test("moving config vectors pass through the cycler consumer with merge overlap", () => {
  for (const vector of vectors.config || []) {
    const warnings = [];
    const loaded = loadCyclerConfig(String(vector.yaml || ""), warnings);
    assert.deepEqual(dependentMoveConfigActual(loaded), vector.expected, `${vector.id} ${vector.name}`);
    assert.equal(warnings.length, vector.expected.warning_count, `${vector.id} warning count`);
  }
});
