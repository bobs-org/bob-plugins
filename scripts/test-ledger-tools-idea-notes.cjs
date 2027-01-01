// Ledger Tools reads an idea note's settings from its owner, and reads Bob's
// settings report with and without the `idea_note` row (bob-cli
// docs/idea-notes.md).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { LedgerToolsPlugin, helpers: h } = require("./ledger-tools-harness.cjs");

// `bob props show -f json` from a bob without the `idea_note` row. Its notes
// have the key, so the row can be built from the property.
const today = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "idea_notes", "props-show.json"), "utf8"));

const ideaNoteRow = (report) => {
  const { value } = report.properties.find((row) => row.key === "idea_note");
  return {
    id: "idea_note", label: "Idea note", keys: ["idea_note"], stage: "command", declared: true, value,
    effective: { value: "sase_ideas", source: "self", from: "sase_ideas.md", label: "sase_ideas" },
    choices: [], issues: [], help: "Holds parked tasks.", disabled: false, action: "ideas_disable",
  };
};

const withRows = (report, change) => {
  const copy = structuredClone(report);
  copy.contract.settings = change(copy.contract.settings, ideaNoteRow(report));
  return copy;
};

for (const kind of ["area", "project"]) {
  test(`the ${kind} settings reader takes none, some, or all of the added rows, in order`, () => {
    const report = today[kind];
    assert.equal(report.contract.settings.at(-1).id, "agent_instructions");
    const supported = (change) => h.propertyEditorSettingsSupported(withRows(report, change));
    assert.equal(supported((rows) => rows), true, "today's bob");
    assert.equal(supported((rows, row) => [...rows, row]), true, "bob with the new row");
    assert.equal(supported((rows) => rows.slice(0, -1)), true, "bob with neither row");
    assert.equal(supported((rows, row) => [...rows.slice(0, -1), row]), true, "only the new row");

    assert.equal(supported((rows, row) => [...rows.slice(0, -1), row, rows.at(-1)]), false, "out of order");
    assert.equal(supported((rows, row) => [...rows, row, row]), false, "twice");
    assert.equal(supported((rows, row) => [row, ...rows]), false, "before the base rows");
    assert.equal(supported((rows, row) => [...rows.slice(1), row]), false, "a missing base row");
    assert.equal(supported((rows, row) => [...rows, { ...row, id: "other" }]), false, "a row nobody knows");
    assert.equal(supported((rows, row) => [...rows, null, row]), false);
    assert.equal(supported((rows, row) => [...rows, { ...row, value: "[[x]]" }]), false, "not the note's value");
  });

  test(`the ${kind} settings show the new row once, in place of the property`, () => {
    const report = withRows(today[kind], (rows, row) => [...rows, row]);
    const entries = h.propertyEditorSettingsAllEntries({ report, filePath: report.path });
    assert.deepEqual(entries.filter((entry) => entry.row.key === "idea_note" || entry.row.settingId === "idea_note")
      .map((entry) => entry.id), ["setting::idea_note"]);
    const before = h.propertyEditorSettingsAllEntries({ report: today[kind], filePath: report.path });
    assert.equal(before.filter((entry) => entry.row.key === "idea_note").length, 1, "an ordinary property until then");
  });
}

function vault(caches) {
  const files = Object.keys(caches).map((note) => ({ path: note }));
  const app = {
    vault: {
      getAbstractFileByPath: (note) => files.find((file) => file.path === note) || null,
      getMarkdownFiles: () => files,
    },
    metadataCache: { getFileCache: (file) => caches[file.path] },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const invalidated = [];
  Object.assign(plugin, {
    app, freshnessFrontValues: new Map(), freshnessFrontGen: 0,
    freshnessInvalidateNotePath: (note) => invalidated.push(note),
    freshnessEnsureMemo() {}, scheduleLiveWidgetRefresh() {},
  });
  h.setIdeaNoteApp(app);
  return { plugin, invalidated };
}

test("parked tasks use the owner's task_refresh, and follow a change to it", () => {
  const caches = {
    "sase.md": { frontmatter: { type: "[[project]]", task_refresh: 30 } },
    "sase_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[sase]]", task_refresh: 2 } },
    "lost_ideas.md": { frontmatter: { type: "[[idea_note]]", task_refresh: 4 } },
  };
  const { plugin, invalidated } = vault(caches);
  const changed = (note) => plugin.refreshFreshnessForChangedFile({ path: note });
  try {
    assert.equal(plugin.noteFreshnessRawFor("sase_ideas.md"), 30);
    assert.equal(plugin.noteFreshnessRawFor("lost_ideas.md"), 4, "without an owner a note keeps its own, as in bob");

    caches["sase_ideas.md"].frontmatter.task_refresh = 5;
    assert.equal(changed("sase_ideas.md"), false, "its own setting means nothing");

    delete caches["sase.md"].frontmatter.task_refresh;
    assert.equal(changed("sase.md"), true);
    assert.deepEqual(invalidated, ["sase.md", "sase_ideas.md"]);
    assert.equal(plugin.noteFreshnessRawFor("sase_ideas.md"), undefined);

    caches["sase_ideas.md"].frontmatter.parent = "[[other]]";
    assert.equal(changed("sase_ideas.md"), true, "it has no owner now");
    assert.equal(plugin.noteFreshnessRawFor("sase_ideas.md"), 5);
  } finally {
    h.setIdeaNoteApp(null);
  }
});

test("an idea note is not a record", () => {
  assert.equal(h.albumSchemaEntryKindOf({ type: "[[idea_note]]" }), "other");
});
