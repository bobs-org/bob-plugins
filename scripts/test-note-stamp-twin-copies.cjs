// Shared note-stamp twin and contract fixture checks.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: blockId } = require("./block-id-prompt-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const ROOT = path.join(__dirname, "..");
const PLUGINS = path.join(ROOT, "plugins");
const CANONICAL_DIR = path.join(__dirname, "..", "..", "..", "..", "..", "tests", "fixtures", "note_stamp");
const PLUGINS_UNDER_TEST = [
  {
    id: "task-status-cycler",
    fragment: "021-note-stamp-twin.js",
    before: "030-task-toggles.js",
    exports: "210-exports.js",
    helpers: cycler,
  },
  {
    id: "bob-navigation-hotkeys",
    fragment: "014-note-stamp-twin.js",
    before: "015-prompt-block-id-naming.js",
    exports: "700-exports.js",
    helpers: nav,
  },
  {
    id: "block-id-prompt",
    fragment: "014-note-stamp-twin.js",
    before: "015-prompt-block-id-naming.js",
    exports: "170-exports.js",
    helpers: blockId,
  },
  {
    id: "bob-ledger-tools",
    fragment: "136-note-stamp-twin.js",
    before: "136-stamp-marks.js",
    exports: "350a-stamp-mark-exports.js",
    helpers: ledger,
  },
];
const STAMP_FILES = ["README.md", "vectors.json"];
const fragmentPath = (plugin, file) => path.join(PLUGINS, plugin, "src", file);
const manifestOf = (plugin) => JSON.parse(fs.readFileSync(fragmentPath(plugin, "fragments.json"), "utf8"));
const stampFixtureDir = (plugin) => path.join(PLUGINS, plugin, "scripts", "fixtures", "note_stamp");
const CYCLER_STAMP_DIR = stampFixtureDir("task-status-cycler");

test("four source fragments, manifests, bundles, fixtures, and exports stay in sync", () => {
  const canonical = fs.readFileSync(fragmentPath("task-status-cycler", PLUGINS_UNDER_TEST[0].fragment));
  for (const entry of PLUGINS_UNDER_TEST) {
    const manifest = manifestOf(entry.id);
    const twinAt = manifest.indexOf(entry.fragment);
    assert.notEqual(twinAt, -1, `${entry.id} lists its note-stamp twin`);
    assert.ok(twinAt < manifest.indexOf(entry.before), `${entry.id} loads the twin before its readers`);
    assert.ok(manifest.indexOf(entry.exports) > twinAt, `${entry.id} exports the twin after it is defined`);
    assert.ok(
      fs.readFileSync(fragmentPath(entry.id, entry.fragment)).equals(canonical),
      `${entry.id} source matches the cycler byte for byte`,
    );
    const source = fs.readFileSync(fragmentPath(entry.id, entry.fragment), "utf8");
    const bundle = fs.readFileSync(path.join(PLUGINS, entry.id, "main.js"), "utf8");
    assert.match(source, /bob-note-stamp-twin-v1/);
    assert.ok(
      bundle.includes(`// ---- src/${entry.fragment} ----\n${source}`),
      `${entry.id} bundle contains its built twin`,
    );
    for (const helper of [
      "stampNoteText",
      "stripNoteStamp",
      "classifyNoteText",
      "parseNoteStampCalendar",
      "isNoteStampAgentName",
      "stampTaskNoteText",
      "noteStampInBirthMinute",
    ]) {
      assert.equal(typeof entry.helpers[helper], "function", `${entry.id} exports ${helper}`);
    }
    const copiedFixtureDir = stampFixtureDir(entry.id);
    for (const name of STAMP_FILES) {
      assert.ok(
        fs.readFileSync(path.join(copiedFixtureDir, name)).equals(fs.readFileSync(path.join(CYCLER_STAMP_DIR, name))),
        `${entry.id} ${name} matches the cycler's copy`,
      );
    }
  }
});

test("cycler note-stamp fixtures match bob-cli when the bob-cli checkout is present", (t) => {
  if (!fs.existsSync(CANONICAL_DIR)) {
    t.diagnostic("bob-cli fixtures are not beside this checkout; only the cross-repository comparison is unavailable");
    return;
  }
  for (const name of STAMP_FILES) {
    assert.ok(
      fs.readFileSync(path.join(CYCLER_STAMP_DIR, name)).equals(fs.readFileSync(path.join(CANONICAL_DIR, name))),
      `${name} matches bob-cli's canonical fixture`,
    );
  }
});

const vectors = JSON.parse(fs.readFileSync(path.join(CYCLER_STAMP_DIR, "vectors.json"), "utf8"));
// A gate case's owning task line resolves through the ledger-tools
// `taskInstants` twin, as `api.taskInstants.resolve` does in Obsidian.
const birthMinuteOf = (taskLine) => {
  if (typeof taskLine !== "string") return null;
  const instants = ledger.taskInstants(taskLine);
  return instants.created ? instants.created.minute : null;
};
for (const entry of PLUGINS_UNDER_TEST) {
  test(`${entry.id} bundle runs NS stamp, strip, and gate vectors`, () => {
    const defaultMinute = vectors.minute;
    let gates = 0;
    for (const vector of vectors.cases) {
      if (vector.op === "stamp") {
        assert.equal(
          entry.helpers.stampNoteText(vector.input, vector.minute || defaultMinute, vector.signer || null),
          vector.expect,
          vector.id,
        );
      } else if (vector.op === "strip") {
        assert.equal(entry.helpers.stripNoteStamp(vector.input), vector.expect, vector.id);
      } else if (vector.op === "gate") {
        gates += 1;
        assert.equal(
          entry.helpers.stampTaskNoteText(
            vector.input,
            vector.minute || defaultMinute,
            vector.signer || null,
            birthMinuteOf(vector.task),
          ),
          vector.expect,
          vector.id,
        );
      } else if (vector.op !== "owner") {
        assert.fail(`${vector.id}: unknown op ${vector.op}`);
      }
    }
    assert.ok(gates > 0, "the fixture carries gate vectors");
    assert.equal(entry.helpers.noteStampInBirthMinute("2026-12-14T19:15", "2026-12-14 19:15"), true);
    assert.equal(entry.helpers.noteStampInBirthMinute("2026-12-14T19:15", "2026-12-14 19:16"), false);
    assert.equal(entry.helpers.noteStampInBirthMinute(null, "2026-12-14 19:15"), false);
    assert.equal(entry.helpers.noteStampInBirthMinute("2026-12-14 19:15", "2026-12-14 19:15"), false);
    assert.equal(entry.helpers.noteStampInBirthMinute("2026-02-30T19:15", "2026-02-30 19:15"), false);
    assert.deepEqual(entry.helpers.parseNoteStampCalendar("2024-02-29"), {
      date: "2024-02-29",
      time: null,
    });
    assert.deepEqual(entry.helpers.parseNoteStampCalendar("2024-02-29 12:00"), {
      date: "2024-02-29",
      time: "12:00",
    });
    assert.equal(entry.helpers.parseNoteStampCalendar("2025-02-29"), null);
    assert.equal(entry.helpers.parseNoteStampCalendar("2025-02-29 12:00"), null);
    assert.equal(entry.helpers.parseNoteStampCalendar("2025-02-30 18:30"), null);
    assert.equal(entry.helpers.isNoteStampAgentName("research.91.grk"), true);
    assert.equal(entry.helpers.isNoteStampAgentName("1"), false);
    assert.equal(entry.helpers.isNoteStampAgentName("a".repeat(65)), false);
  });
}

test("cycler open-line owner resolution runs the NS owner vectors", () => {
  const owners = vectors.cases.filter((vector) => vector.op === "owner");
  assert.ok(owners.length > 0, "the fixture carries owner vectors");
  for (const vector of owners) {
    assert.equal(
      cycler.openLineNoteOwnerLine(vector.doc.join("\n"), vector.line),
      vector.expect,
      vector.id,
    );
  }
});
