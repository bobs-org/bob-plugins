// `values: root` in the album report and the record walk, over the report a
// real bob writes. The cards have their own files.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Notice: class {}, Platform: { isDesktopApp: true }, Plugin: class {},
      normalizePath: (value) => value,
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const ROOTS = [
  { link: "[[dev]]", note: "dev.md", title: "Dev", kind: "area", area: "Dev" },
  { link: "[[bob]]", note: "bob.md", title: "Bob", kind: "project", area: "Dev" },
  { link: "[[gtd]]", note: "gtd.md", title: "GTD", kind: "area", area: "GTD" },
  { link: "[[orphan]]", note: "orphan.md", title: "Orphan", kind: "project", area: null },
];
// `old` is a closed project, `bob_goals` moved under Bob, `deleted` is gone.
const RECORDS = [
  ["dev_one", "Dev one", "[[dev]]"],
  ["attic_one", "Attic one", "[[old]]"],
  ["bob_one", "Bob one", "[[bob]]"],
  ["bob_two", "Bob two", "[[bob]]"],
  ["moved_one", "Moved one", "[[bob_goals]]"],
  ["orphan_one", "Orphan one", "[[orphan]]"],
  ["gone_one", "Gone one", "[[deleted]]"],
];
const GROUPS = [
  ["[[dev]]", "Dev", 1], ["[[old]]", "Attic", 1], ["[[bob]]", "Bob", 3], ["[[orphan]]", "Orphan", 1],
  [null, "⚠️ Needs root", 1],
];
const CAPABILITIES = ["record_walk_v1", "record_walk_groups_v1", "root_albums_v1", "album_root_field_v1"];

function rawReport({ capabilities = CAPABILITIES, ...extra } = {}) {
  return {
    schema_version: 1, ok: true, catalogs: [], counts: {}, capabilities, roots: ROOTS,
    albums: [{
      path: "topics.md", stem: "topics", title: "Topics", noun: "topic", root_album: true, issues: [],
      walk_by: null, walk_by_effective: "root", walk_by_origin: "root_default", index_by: null,
      fields: [{ key: "root", label: "Root", kind: "root", required: true, list: false, choices: [] }],
      walk: {
        state: "current", total: RECORDS.length,
        groups: GROUPS.map(([value, label, count]) => ({ value, label, count })),
        order: RECORDS.map(([stem]) => stem),
      },
    }],
    ...extra,
  };
}

function world(options = {}) {
  const report = helpers.albumIndexReport(rawReport(options));
  const frontmatter = new Map([
    ["root.md", { title: "Root" }],
    ["dev.md", { type: "[[area]]", color: "blue", parent: "[[root]]" }],
    ["gtd.md", { type: "[[area]]", color: "green", parent: "[[root]]" }],
    ["bob.md", { type: "[[project]]", parent: "[[dev]]" }],
    ["old.md", { type: "[[project]]", parent: "[[dev]]", status: "done" }],
    ["bob_goals.md", { type: "[[project]]", parent: "[[bob]]" }],
    ["orphan.md", { type: "[[project]]" }],
    ["topics.md", { type: "[[album]]", title: "Topics", parent: "[[root]]" }],
    ...RECORDS.map(([stem, title, root]) => [`topics/${stem}.md`, { type: "[[record]]", parent: "[[topics]]", title, root }]),
  ]);
  const files = [...frontmatter.keys()].map((path) => ({ path, extension: "md" }));
  const find = (path) => files.find((file) => file.path === path) || null;
  const vault = { getAbstractFileByPath: find, getMarkdownFiles: () => files };
  const metadataCache = {
    getFileCache: (file) => ({ frontmatter: frontmatter.get(file.path) || {} }),
    getFirstLinkpathDest: (target) => find(`${String(target).replace(/\.md$/i, "")}.md`),
  };
  const members = () => RECORDS.map(([stem, title]) => ({
    path: `topics/${stem}.md`, stem, title, frontmatter: frontmatter.get(`topics/${stem}.md`),
  }));
  const album = report.albums[0];
  const grouping = () => helpers.recordWalkGroupProjection(members(), album, helpers.recordWalkGroupingOptions(report));
  const model = (stem) => {
    const rows = members();
    const walkOptions = helpers.recordWalkGroupingOptions(report);
    const lines = helpers.recordWalkRenderLines(album, rows, album, walkOptions);
    const at = helpers.recordWalkOrder(rows, album, walkOptions).findIndex((row) => row.stem === stem);
    return helpers.recordWalkModel({
      path: `topics/${stem}.md`, report, metadataCache, vault,
      sourceText: `---\ntype: "[[record]]"\n---\n\n${lines[at]}\n`,
    });
  };
  return { album, frontmatter, grouping, metadataCache, model, report, vault };
}

const shape = (projection) => projection.groups.map((group) => [group.label, group.members.map((member) => member.stem)]);

test("roots become choices only with album_root_field_v1", () => {
  const { report } = world();
  assert.deepEqual(helpers.albumRootChoices(report), [
    { value: "[[dev]]", label: "Dev", note: "dev.md", ancestorLabels: [] },
    { value: "[[bob]]", label: "Bob", note: "bob.md", ancestorLabels: ["Dev"] },
    { value: "[[gtd]]", label: "GTD", note: "gtd.md", ancestorLabels: [] },
    { value: "[[orphan]]", label: "Orphan", note: "orphan.md", ancestorLabels: [] },
  ]);
  const older = world({ capabilities: CAPABILITIES.slice(0, -1) }).report;
  assert.equal(helpers.albumRootChoices(older), null, "roots without the capability are not used");
  assert.equal(helpers.albumRootChoices(null), null);
});

test("a missing roots list is empty, and a malformed row never hides the others", () => {
  assert.deepEqual(helpers.albumRootChoices(world({ roots: undefined }).report), []);
  const { report } = world({ roots: [null, { link: "[[x]]" }, { ...ROOTS[2], area: 4 }, ROOTS[1], { ...ROOTS[0], title: "" }] });
  assert.deepEqual(helpers.albumRootChoices(report).map((root) => root.label), ["Bob", "dev"]);
  assert.equal(report.albums.length, 1);
});

test("a root walk files every record where bob files it", () => {
  const { grouping } = world();
  assert.deepEqual(shape(grouping()), [
    ["Dev", ["dev_one"]],
    ["Attic", ["attic_one"]],
    ["Bob", ["bob_one", "bob_two", "moved_one"]],
    ["Orphan", ["orphan_one"]],
    ["⚠️ Needs root", ["gone_one"]],
  ]);
  assert.deepEqual(grouping().ordered.map((member) => member.stem), RECORDS.map(([stem]) => stem));
});

test("a record moved to an unused root joins it, in root order, before bob reports again", () => {
  const { frontmatter, grouping, model } = world();
  frontmatter.get("topics/bob_one.md").root = "[[gtd|GTD]]";
  assert.deepEqual(shape(grouping()).map(([label]) => label), ["Dev", "Attic", "Bob", "GTD", "Orphan", "⚠️ Needs root"]);
  const moved = model("bob_one");
  assert.deepEqual([moved.group.label, moved.group.hue, moved.group.position, moved.group.size], ["GTD", "green", 1, 1]);
  delete frontmatter.get("topics/bob_one.md").root;
  assert.deepEqual(shape(grouping()).at(-1), ["⚠️ Needs root", ["bob_one", "gone_one"]]);
});

test("root groups are named and tinted by their root", () => {
  const { model } = world();
  const look = (stem) => { const { state, group, album } = model(stem); return [state, group.label, group.hue || "", album.hue]; };
  assert.deepEqual(look("dev_one"), ["ok", "Dev", "blue", "blue"]);
  assert.deepEqual(look("bob_two"), ["ok", "Bob", "blue", "blue"]);
  assert.deepEqual(look("moved_one"), ["ok", "Bob", "blue", "blue"], "a moved project shows the root above it");
  assert.deepEqual(look("attic_one"), ["ok", "Attic", "blue", "blue"], "a closed root keeps its own group");
  assert.deepEqual(look("gone_one"), ["ok", "⚠️ Needs root", "", ""], "a deleted root has no tint");
  const walk = model("bob_two");
  assert.deepEqual([walk.prevGroup.label, walk.nextGroup.label], ["Attic", "Orphan"]);
  assert.match(helpers.linksWalkerFooterRecordWalk(walk).tooltip, /^Bob two is 4 of 7 in Topics · by root, then title/);
});

test("without the capability a root walk stays unavailable and untinted", () => {
  const { grouping, model } = world({ capabilities: CAPABILITIES.slice(0, -1) });
  assert.equal(grouping().unavailable, true);
  assert.deepEqual(grouping().groups, []);
  const walk = model("bob_two");
  assert.equal(walk.group ?? null, null);
  assert.equal(walk.album.hue, "");
});

test("the picker's counts come from the walk or the index, whichever groups by root", () => {
  const { report } = world();
  const counts = (album) => helpers.recordCardRootChoices(report, album).map((root) => root.count);
  const groups = [{ value: "[[dev]]", count: 1 }, { value: "[[bob]]", count: 3 }];
  assert.deepEqual(counts({ walk: { groups } }), [1, 3, null, null]);
  assert.deepEqual(counts({ groups, walk: { groups: [] } }), [1, 3, null, null], "a flat walk");
  assert.deepEqual(counts({ groups: [{ value: "seed", count: 9 }] }), [null, null, null, null]);
});

test("an area walk ignores the root options", () => {
  const { report } = world();
  const album = {
    walk_by_effective: "area", fields: [{ key: "area", kind: "area", list: false }],
    walk: { groups: [{ value: "[[dev]]", label: "Dev" }] },
  };
  const records = [{ path: "p/a.md", stem: "a", title: "A", frontmatter: { area: "[[dev]]" } }];
  assert.deepEqual(
    helpers.recordWalkGroupProjection(records, album, helpers.recordWalkGroupingOptions(report)),
    helpers.recordWalkGroupProjection(records, album),
  );
});
