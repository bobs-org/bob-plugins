// Shared record-walk vectors are owned by bob-cli at tests/fixtures/record_walk/.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Notice: class {},
      Platform: { isDesktopApp: true },
      Plugin: class {},
      normalizePath: (value) => value,
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const {
  linksWalkerFooterRecordWalk,
  linksWalkerFooterSubscribeAlbum,
  linksWalkerFooterView,
  recordSheetSignature,
  recordWalkClassify,
  recordWalkClearSyncedEpisodes,
  recordWalkGroupProjection,
  recordWalkHasRail,
  recordWalkLabel,
  recordWalkModel,
  recordWalkOrder,
  recordWalkRenderLines,
  recordWalkRequestSync,
  recordLinkIndexCreate,
  recordLinkIndexPinnedSnapshotForTests,
  recordLinkIndexResetForTests,
  recordLinkIndexRead,
  recordLinkIndexSnippet,
  recordLinkIndexCollectMentions,
  recordLinkIndexHiddenRanges,
  recordLinkIndexParentIndex,
  recordLinkIndexStampDate,
  recordLinkIndexStripStampLead,
  recordLinkIndexMentionStamp,
} = helpers;
const vectors = JSON.parse(fs.readFileSync(
  path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/record_walk/vectors.json"),
  "utf8",
));

test("record walk shared vectors match title order, labels, and canonical lines", () => {
  for (const vector of vectors.order) {
    assert.deepEqual(recordWalkOrder(vector.records).map((record) => record.stem), vector.expected, vector.name);
  }
  for (const vector of vectors.labels) {
    assert.equal(recordWalkLabel(vector.title, vector.stem), vector.expected, vector.name);
  }
  for (const vector of vectors.lines) {
    assert.deepEqual(recordWalkRenderLines(vector.album, vector.members), vector.expected, vector.name);
  }
  for (const vector of vectors.grouped) {
    const grouping = { walk_by: vector.walk_by, fields: vector.fields };
    const projection = recordWalkGroupProjection(vector.records, grouping);
    assert.deepEqual(recordWalkOrder(vector.records, grouping).map((record) => record.stem), vector.expected_order, vector.name);
    assert.deepEqual(projection.ordered.map((record) => record.stem), vector.expected_order, vector.name);
    if (vector.expected_groups) {
      assert.deepEqual(projection.groups.map((group) => ({
        value: group.value,
        label: group.label,
        count: group.members.length,
        head: group.head,
      })), vector.expected_groups, vector.name);
    }
    if (vector.expected_membership) {
      assert.deepEqual(projection.ordered.map((record) => ({
        stem: record.stem,
        group: record.group,
        prev_group: record.prevGroup,
        next_group: record.nextGroup,
      })), vector.expected_membership, vector.name);
    }
    if (vector.expected_lines) {
      assert.deepEqual(
        recordWalkRenderLines(vector.expected_lines.album, vector.records, grouping),
        vector.expected_lines.lines,
        vector.name,
      );
    }
  }
});

test("area record walks follow Bob's ordered groups and include Needs area once", () => {
  const album = {
    walk_by_effective: "area",
    fields: [{ key: "area", kind: "area", list: false }],
    walk: { groups: [
      { value: "[[zeta]]", label: "Zeta" },
      { value: "[[alpha]]", label: "Alpha" },
      { value: null, label: "Needs area" },
    ] },
  };
  const records = [
    { path: "eat/a.md", stem: "a", title: "A", frontmatter: { area: "[[alpha]]" } },
    { path: "eat/z.md", stem: "z", title: "Z", frontmatter: { area: "[[zeta]]" } },
    { path: "eat/m.md", stem: "m", title: "M", frontmatter: { area: "" } },
  ];
  const projection = recordWalkGroupProjection(records, album);
  assert.deepEqual(projection.groups.map((group) => group.label), ["Zeta", "Alpha", "Needs area"]);
  assert.deepEqual(projection.ordered.map((record) => record.stem), ["z", "a", "m"]);
  assert.equal(projection.ordered.length, records.length, "each record appears in exactly one area group");
});

test("record walk recognition matches bob-cli states and damage reasons", () => {
  for (const vector of vectors.recognition) {
    const actual = recordWalkClassify(vector.markdown, vector.album, vector.canonical);
    assert.equal(actual.state, vector.state, vector.name);
    assert.equal(actual.reason, vector.reason, vector.name);
  }
});

function recordWalkWorld() {
  const frontmatter = new Map([
    ["eat.md", { type: "[[album]]", title: "Eat", emoji: "🍽️" }],
    ["eat/a.md", { type: "[[record]]", title: "Alpha" }],
    ["eat/b.md", { type: "[[record]]", title: "Bravo" }],
    ["eat/c.md", { type: "[[record]]", title: "Charlie" }],
    ["eat/nested/skip.md", { type: "[[record]]", title: "Nested" }],
  ]);
  const files = [...frontmatter.keys()].map((filePath) => ({ path: filePath, extension: "md" }));
  const vault = {
    getAbstractFileByPath: (filePath) => files.find((file) => file.path === filePath) || null,
    getMarkdownFiles: () => files,
  };
  const metadataCache = { getFileCache: (file) => ({ frontmatter: frontmatter.get(file.path) || {} }) };
  const report = {
    capabilities: ["record_walk_v1"],
    albums: [{ path: "eat.md", stem: "eat", title: "Eat", emoji: "🍽️", walk: { state: "stale" } }],
  };
  const lines = recordWalkRenderLines({ stem: "eat", title: "Eat" }, [
    { path: "eat/a.md", stem: "a", title: "Alpha" },
    { path: "eat/b.md", stem: "b", title: "Bravo" },
    { path: "eat/c.md", stem: "c", title: "Charlie" },
  ]);
  const sourceText = (line) => `---\ntype: "[[record]]"\n---\n\n${line}\n`;
  return { files, frontmatter, vault, metadataCache, report, lines, sourceText };
}

test("metadata-cache ring counts immediate members, cross-checks links, and follows sibling changes", () => {
  const world = recordWalkWorld();
  const valid = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[0]), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(valid.state, "ok");
  assert.equal(valid.position, 1);
  assert.equal(valid.total, 3);
  assert.equal(valid.prev.stem, "c");
  assert.equal(valid.next.stem, "b");
  assert.equal(valid.wrapsPrev, true);
  assert.equal(valid.album.emoji, "🍽️");

  const staleNeighbor = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[1]), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(staleNeighbor.state, "syncing");
  assert.equal(staleNeighbor.reason, "neighbors_mismatch");

  const missing = recordWalkModel({
    path: "eat/a.md", sourceText: "---\ntype: \"[[record]]\"\n---\n\nNotes\n",
    report: world.report, metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(missing.state, "absent");

  const added = { path: "eat/0.md", extension: "md" };
  world.files.push(added);
  world.frontmatter.set("eat/0.md", { type: "[[record]]", title: "Aardvark" });
  const refreshed = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[0]), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(refreshed.position, 2);
  assert.equal(refreshed.total, 4);
  assert.equal(recordSheetSignature({ path: "eat/a.md", state: "ready", walk: valid }) ===
    recordSheetSignature({ path: "eat/a.md", state: "ready", walk: refreshed }), false);
});

function recordLinkWorld({ includeQuiet = false } = {}) {
  const files = new Map();
  const caches = new Map();
  const reads = new Map();
  let bodyReads = 0;
  let fileScans = 0;
  const frontmatter = (title, extra = {}) => ({
    type: "[[record]]", parent: "[[eat]]", title, status: "open", created: "2026-12-01", ...extra,
  });
  const link = (target, line, ch = 0, displayText = "", original = "") => {
    const raw = original || "[[" + target + (displayText ? "|" + displayText : "") + "]]";
    const end = { line, col: ch + raw.length };
    return { link: target, displayText, original: raw, position: { start: { line, col: ch }, end } };
  };
  const add = (path, fm, cache = {}) => {
    files.set(path, { path, extension: "md" });
    caches.set(path, { frontmatter: fm, links: [], embeds: [], frontmatterLinks: [], tags: [], listItems: [], ...cache });
  };
  add("eat.md", {
    type: "[[album]]",
    title: "Eat",
    walk_by: "status",
    fields: [{ key: "status", choices: [
      { value: "open", label: "Open", emoji: "🟢" },
      { value: "done", label: "Done", emoji: "🔴" },
    ] }],
  });
  const walkA = [
    link("eat/c", 0, 0, "‹ Charlie"),
    link("eat", 0, 0, "↑ Eat"),
    link("eat/b", 0, 0, "Bravo ›"),
  ];
  walkA[1].position.start.col = walkA[0].position.end.col + 3;
  walkA[1].position.end.col = walkA[1].position.start.col + walkA[1].original.length;
  walkA[2].position.start.col = walkA[1].position.end.col + 3;
  walkA[2].position.end.col = walkA[2].position.start.col + walkA[2].original.length;
  const aCache = {
    links: [
      ...walkA,
      link("eat/b#Notes", 4, 2),
      link("eat/c^block", 18, 3),
      link("eat/missing", 12, 2),
      link("missing", 13, 2),
      link("eat/tracks/t", 14, 2),
      link("eat/nested/n", 15, 2),
      link("eat/a", 16, 2),
      link("eat", 17, 2),
      link("eat/c", 8, 6),
      link("eat/d", 9, 6),
    ],
    embeds: [link("eat/b#Notes", 4, 2)],
    frontmatterLinks: [
      { link: "eat/c", original: "[[eat/c]]", key: "related" },
      { ...link("eat", 0, 6), key: "parent" },
      { ...link("record", 1, 6), key: "type" },
    ],
    frontmatterPosition: { start: { line: 0, col: 0 }, end: { line: 3, col: 0 } },
    tags: [{ tag: "#hide", position: { start: { line: 7, col: 4 }, end: { line: 7, col: 9 } } }],
    listItems: [
      { task: "", parent: -1, position: { start: { line: 7, col: 0 }, end: { line: 9, col: 16 } } },
      { task: "", parent: 7, position: { start: { line: 8, col: 2 }, end: { line: 8, col: 18 } } },
      { task: "", parent: 7, position: { start: { line: 9, col: 2 }, end: { line: 9, col: 18 } } },
    ],
    sections: [{ type: "paragraph", position: { start: { line: 0, col: 0 }, end: { line: 0, col: walkA[2].position.end.col } } }],
  };
  add("eat/a.md", frontmatter("Alpha"), aCache);
  add("eat/b.md", frontmatter("Bravo", { status: "done", created: "2026-11-20" }), {
    links: [link("eat/a", 4, 2)],
  });
  add("eat/c.md", frontmatter("Charlie"), {});
  add("eat/d.md", frontmatter("Delta"), {});
  add("eat/tracks/t.md", frontmatter("Track", { type: "[[track]]" }), {});
  add("eat/nested/n.md", frontmatter("Nested"), {});
  if (includeQuiet) {
    add("quiet.md", { type: "[[album]]", title: "Quiet" });
    add("quiet/only.md", {
      type: "[[record]]", parent: "[[quiet]]", title: "Only",
    });
  }
  const metadataHandlers = new Map();
  const vaultHandlers = new Map();
  const on = (table) => (event, callback) => {
    const rows = table.get(event) || [];
    rows.push(callback);
    table.set(event, rows);
    return { event, callback };
  };
  const fire = (table, event, ...args) => {
    for (const callback of table.get(event) || []) callback(...args);
  };
  const resolve = (raw, sourcePath) => {
    const target = String(raw || "").split("|", 1)[0].split("#", 1)[0].split("^", 1)[0].replace(/\\.md$/i, "");
    const dir = String(sourcePath || "").split("/").slice(0, -1).join("/");
    const candidates = target.includes("/") ? [target, target + ".md"] : [dir + "/" + target + ".md", target + ".md"];
    for (const candidate of candidates) if (files.has(candidate)) return files.get(candidate);
    return null;
  };
  const metadataCache = {
    resolvedLinks: {},
    unresolvedLinks: {},
    getFileCache(file) {
      const path = file?.path || "";
      reads.set(path, (reads.get(path) || 0) + 1);
      return caches.get(path) || null;
    },
    getFirstLinkpathDest: resolve,
    on: on(metadataHandlers),
  };
  const vault = {
    getAbstractFileByPath: (path) => files.get(path) || null,
    getMarkdownFiles: () => { fileScans += 1; return [...files.values()]; },
    read: async () => { bodyReads += 1; throw new Error("index must not read note bodies"); },
    cachedRead: async () => { bodyReads += 1; throw new Error("index must not read note bodies"); },
    on: on(vaultHandlers),
  };
  const app = { vault, metadataCache };
  return {
    app, files, caches, reads,
    get bodyReads() { return bodyReads; },
    get fileScans() { return fileScans; },
    fireMetadata(event, ...args) { fire(metadataHandlers, event, ...args); },
    fireVault(event, file, oldPath) { fire(vaultHandlers, event, file, oldPath); },
    link,
  };
}

test("Record Link index counts same-album authored links and keeps hidden and broken rows", () => {
  const world = recordLinkWorld();
  const index = recordLinkIndexCreate({ app: world.app });
  const a = recordLinkIndexRead(index, "eat/a.md");
  assert.equal(a.state, "warm");
  const out = new Map(a.out.map((row) => [row.path, row]));
  assert.deepEqual([...out.keys()], ["eat/c.md", "eat/d.md", "eat/b.md"], "walk groups follow declared group order");
  assert.equal(out.get("eat/b.md").visibleCount, 1, "the walk line is excluded, the authored body link counts, and an embed duplicate counts once");
  assert.equal(out.get("eat/b.md").mutual, true);
  assert.equal(out.get("eat/b.md").statusEmoji, "🔴");
  assert.deepEqual(out.get("eat/b.md").group, { key: "done", label: "Done" });
  assert.equal(out.get("eat/c.md").visibleCount, 2, "body and frontmatter links count");
  assert.equal(out.get("eat/c.md").hiddenCount, 1);
  assert.equal(out.get("eat/c.md").newestDate, null, "albums without mention stamps carry no row date");
  assert.equal(out.get("eat/d.md").visibleCount, 0, "hidden-only neighbours remain in output");
  assert.equal(out.get("eat/d.md").hiddenCount, 1);
  assert.deepEqual(a.broken.map((row) => row.path), ["eat/missing.md"]);
  assert.equal(a.out.some((row) => ["eat.md", "eat/tracks/t.md", "eat/nested/n.md", "eat/a.md"].includes(row.path)), false);
  assert.equal(a.hiddenCount, 2);
  const incoming = recordLinkIndexRead(index, "eat/b.md").in[0];
  assert.equal(incoming.path, "eat/a.md");
  assert.equal(incoming.mutual, true);
  assert.deepEqual(incoming.positions, [{ line: 4, ch: 2 }]);
  const hiddenOnly = recordLinkIndexRead(index, "eat/d.md");
  assert.equal(hiddenOnly.in[0].visibleCount, 0);
  assert.equal(hiddenOnly.in[0].hiddenCount, 1);
  assert.equal(world.bodyReads, 0);
  delete world.caches.get("eat.md").frontmatter.walk_by;
  const ungrouped = recordLinkIndexRead(recordLinkIndexCreate({ app: world.app }), "eat/a.md");
  assert.deepEqual(ungrouped.out.map((row) => row.path), ["eat/b.md", "eat/c.md", "eat/d.md"]);
  assert.deepEqual(ungrouped.out[0].group, { key: "", label: "" });
});

test("Record Link index content changes update both lanes without rebuilding membership", () => {
  const world = recordLinkWorld();
  const index = recordLinkIndexCreate({ app: world.app });
  recordLinkIndexRead(index, "eat/a.md");
  assert.equal(world.fileScans, 1);
  const unchangedReads = ["eat/b.md", "eat/c.md", "eat/d.md"].map((path) => world.reads.get(path));
  const aCache = world.caches.get("eat/a.md");
  aCache.links.push(world.link("eat/c", 22, 3));
  let notices = 0;
  const release = index.subscribe("eat/c.md", (snapshot) => {
    notices += 1;
    assert.equal(snapshot.state, "warm");
  });
  world.fireMetadata("changed", world.files.get("eat/a.md"));
  assert.equal(recordLinkIndexRead(index, "eat/a.md").out.find((row) => row.path === "eat/c.md").visibleCount, 3);
  assert.equal(recordLinkIndexRead(index, "eat/c.md").in.find((row) => row.path === "eat/a.md").visibleCount, 3);
  assert.deepEqual(["eat/b.md", "eat/c.md", "eat/d.md"].map((path) => world.reads.get(path)), unchangedReads);
  assert.equal(world.fileScans, 1, "a body edit replaces one source edge set without a membership scan");
  assert.ok(notices > 0);
  assert.equal(release(), true);
  assert.equal(world.bodyReads, 0);
});

test("Record Link index distinguishes cold from warm-empty and serves bounded last-warm values", () => {
  const world = recordLinkWorld({ includeQuiet: true });
  const index = recordLinkIndexCreate({ app: world.app });
  const empty = recordLinkIndexRead(index, "quiet/only.md");
  assert.deepEqual(empty, { state: "warm", out: [], in: [], broken: [], hiddenCount: 0, hostGroup: { key: "", label: "" } });
  recordLinkIndexRead(index, "eat/a.md");
  world.caches.set("eat/a.md", null);
  world.fireMetadata("changed", world.files.get("eat/a.md"));
  const cold = recordLinkIndexRead(index, "eat/a.md");
  assert.equal(cold.state, "cold");
  assert.equal(cold.out.some((row) => row.path === "eat/b.md"), true);
  assert.equal(world.bodyReads, 0);
});

test("Record Link snippet is pure, strips a record stamp and Markdown, and clamps", () => {
  const text = "## Notes\n- **2026-12-01 08:30** See **[[eat/b|Bravo]]** and keep snake_case.";
  assert.equal(recordLinkIndexSnippet(text, { line: 1, ch: 37 }), "See Bravo and keep snake_case.");
  assert.equal(recordLinkIndexSnippet(text, { line: 1 }, { limit: 12 }), "See Bravo a…");
  assert.equal(recordLinkIndexSnippet(text, { line: 9 }), "");
  const italic = "## Notes\n- *2026-12-08 09:15* — Complements **[[eat/b|Bravo]]**.";
  assert.equal(recordLinkIndexSnippet(italic, { line: 1, ch: 28 }), "Complements Bravo.");
  const hidden = [
    "## Notes",
    "- *2026-12-08 09:15* — Visible [[eat/b|Bravo]]",
    "  - nested visible line",
    "- hidden root #hide",
    "  - hidden [[eat/c|Charlie]] mention",
    "  - hidden child continues",
  ].join("\n");
  assert.equal(recordLinkIndexSnippet(hidden, { line: 1 }), "Visible Bravo nested visible line");
  assert.equal(recordLinkIndexSnippet(hidden, { line: 4 }), "", "hidden subtree text is never a snippet");
  assert.equal(recordLinkIndexStampDate("*2026-12-08 09:15* — body"), "2026-12-08");
  assert.equal(recordLinkIndexMentionStamp(italic, { line: 1 }), "2026-12-08");
});

test("Record Link italic stamp reader accepts signed leads and rejects malformed interiors", () => {
  const unsigned = "*2026-12-08 09:15* — Complements Bravo.";
  const signed = "*2026-12-08 09:15 · 🤖 research.91.grk* — Complements Bravo.";
  const signedTSeconds = "*2026-12-08T09:15:30 · 🤖 research.91.grk* — Complements Bravo.";
  const missingGlyph = "*2026-12-08 09:15 · research.91.grk* — Complements Bravo.";
  const starInName = "*2026-12-08 09:15 · 🤖 foo*bar* — Complements Bravo.";
  const emptyName = "*2026-12-08 09:15 · 🤖 * — Complements Bravo.";

  assert.equal(recordLinkIndexStampDate(unsigned), "2026-12-08");
  assert.equal(recordLinkIndexStampDate(signed), "2026-12-08");
  assert.equal(recordLinkIndexStampDate(signedTSeconds), "2026-12-08");
  assert.equal(recordLinkIndexStampDate(missingGlyph), null, "missing glyph is not a lead");
  assert.equal(recordLinkIndexStampDate(starInName), null, "star in the name is not a lead");
  assert.equal(recordLinkIndexStampDate(emptyName), null, "empty name is not a lead");

  assert.equal(recordLinkIndexStripStampLead(unsigned), "Complements Bravo.");
  assert.equal(recordLinkIndexStripStampLead(signed), "Complements Bravo.");
  assert.equal(recordLinkIndexStripStampLead(signedTSeconds), "Complements Bravo.");
  assert.equal(recordLinkIndexStripStampLead(missingGlyph), missingGlyph);
  assert.equal(recordLinkIndexStripStampLead(starInName), starInName);
  assert.equal(recordLinkIndexStripStampLead(emptyName), emptyName);

  const signedNote = "## Notes\n- *2026-12-08 09:15 · 🤖 research.91.grk* — Complements **[[eat/b|Bravo]]**.";
  assert.equal(recordLinkIndexSnippet(signedNote, { line: 1, ch: 40 }), "Complements Bravo.");
  assert.equal(recordLinkIndexMentionStamp(signedNote, { line: 1 }), "2026-12-08");
  const malformedNote = "## Notes\n- *2026-12-08 09:15 · research.91.grk* — Complements **[[eat/b|Bravo]]**.";
  assert.equal(recordLinkIndexMentionStamp(malformedNote, { line: 1 }), null);
});

test("Record Link stamp ownership skips sibling subtrees and stops at section boundaries", () => {
  const source = [
    "- *2026-12-09 10:00* — root",
    "  - first child",
    "  - second sibling [[eat/b|Bravo]]",
    "  - sibling subtree",
    "    - nested child",
    "      - grandchild [[eat/b|Bravo]]",
    "  - later sibling",
    "    - child",
    "      - later grandchild [[eat/b|Bravo]]",
    "## Separate section",
    "- unstamped root",
    "  - mention [[eat/b|Bravo]]",
    "top-level prose closes the list",
    "  - orphan mention [[eat/b|Bravo]]",
    "- *2026-12-08 10:00* — fenced section root",
    "  - before fence",
    "```md",
    "  - fenced content",
    "```",
    "  - after fence [[eat/b|Bravo]]",
  ].join("\n");

  assert.equal(recordLinkIndexMentionStamp(source, { line: 2 }), "2026-12-09",
    "a second first-level child inherits the root stamp");
  assert.equal(recordLinkIndexMentionStamp(source, { line: 5 }), "2026-12-09",
    "a grandchild after its sibling subtree inherits the first-level stamp");
  assert.equal(recordLinkIndexMentionStamp(source, { line: 8 }), "2026-12-09",
    "later descendants still resolve through preceding siblings");
  assert.equal(recordLinkIndexMentionStamp(source, { line: 11 }), null,
    "a later section does not inherit an earlier stamp");
  assert.equal(recordLinkIndexMentionStamp(source, { line: 13 }), null,
    "unrelated top-level prose stops the ancestry walk");
  assert.equal(recordLinkIndexMentionStamp(source, { line: 19 }), null,
    "fences stop the ancestry walk");
});

test("Record Link #hide subtrees use Obsidian parent line numbers and terminate cycles", () => {
  const listItem = (line, parent, end = line) => ({
    task: "", parent, position: { start: { line, col: 0 }, end: { line: end, col: 16 } },
  });
  const hideOnLine8 = {
    tags: [{ tag: "#hide", position: { start: { line: 8, col: 4 }, end: { line: 8, col: 9 } } }],
    listItems: [
      listItem(1, -1), listItem(2, 1), listItem(3, 1), listItem(4, -1),
      listItem(5, 4), listItem(6, 4), listItem(7, -1),
      listItem(8, -1, 12), listItem(9, 8), listItem(10, 9), listItem(11, 9), listItem(12, 8),
    ],
  };
  const ranges = recordLinkIndexHiddenRanges(hideOnLine8);
  assert.deepEqual(ranges, [{ start: 8, end: 12 }]);
  const items = hideOnLine8.listItems;
  assert.equal(recordLinkIndexParentIndex(items[8], items), 7,
    "parent 8 is the start line of the #hide item, not array index 8");
  const nested = {
    tags: [{ tag: "#hide", position: { start: { line: 6, col: 2 }, end: { line: 6, col: 7 } } }],
    listItems: [
      listItem(0, -1), listItem(1, 0), listItem(2, 1), listItem(3, 2),
      listItem(4, 2), listItem(5, 1), listItem(6, 5), listItem(7, 6), listItem(8, 6),
    ],
  };
  assert.deepEqual(recordLinkIndexHiddenRanges(nested), [{ start: 6, end: 8 }]);
  const cyclic = {
    tags: [{ tag: "#hide", position: { start: { line: 0, col: 0 }, end: { line: 0, col: 5 } } }],
    listItems: [
      listItem(0, 2),
      listItem(1, 0),
      listItem(2, 1),
    ],
  };
  const cyclicRanges = recordLinkIndexHiddenRanges(cyclic);
  assert.deepEqual(cyclicRanges, [{ start: 0, end: 2 }], "a cyclic parent chain hides the tagged root and its reachable children");
  const outOfRange = {
    tags: [{ tag: "#hide", position: { start: { line: 0, col: 0 }, end: { line: 0, col: 5 } } }],
    listItems: [listItem(0, 99), listItem(1, 0)],
  };
  assert.doesNotThrow(() => recordLinkIndexHiddenRanges(outOfRange));
});

test("Record Link frontmatter links without a position still count", () => {
  const world = recordLinkWorld();
  const cache = world.caches.get("eat/a.md");
  const mentions = recordLinkIndexCollectMentions("eat/a.md", cache, "eat.md");
  const related = mentions.filter((mention) => mention.frontmatter);
  assert.equal(related.length, 1);
  assert.equal(related[0].target, "eat/c");
  assert.equal(related[0].hidden, false);
  assert.deepEqual(related[0].position.line, 0);
  assert.equal(related[0].position.key, "related");
  assert.ok(!Object.prototype.hasOwnProperty.call(cache.frontmatterLinks[0], "position"));
});

test("Record Link row dates come from mention stamps, not created or date", () => {
  const world = recordLinkWorld();
  const cache = world.caches.get("eat/a.md");
  cache.listItems.push(
    {
      task: "", parent: -1,
      position: { start: { line: 4, col: 0 }, end: { line: 4, col: 40 } },
    },
    {
      task: "", parent: -1,
      position: { start: { line: 18, col: 0 }, end: { line: 18, col: 40 } },
    },
  );
  const index = recordLinkIndexCreate({ app: world.app });
  const beforeText = recordLinkIndexRead(index, "eat/a.md");
  assert.equal(beforeText.out.find((row) => row.path === "eat/b.md").newestDate, null,
    "ListItemCache has no original text to supply a date");
  const sourceText = Array.from({ length: 19 }, (_, line) => line === 4
    ? "- *2026-12-08 09:15* — See [[eat/b#Notes]]"
    : line === 18 ? "- *2026-12-07 07:00* — Also [[eat/c^block]]" : "plain text").join("\n");
  world.fireMetadata("changed", world.files.get("eat/a.md"), sourceText);
  const a = recordLinkIndexRead(index, "eat/a.md");
  const out = new Map(a.out.map((row) => [row.path, row]));
  assert.equal(out.get("eat/b.md").newestDate, "2026-12-08");
  assert.equal(out.get("eat/c.md").newestDate, "2026-12-07");
  assert.equal(out.get("eat/b.md").positions.some((position) => position.date === "2026-12-08"), true);
  assert.equal(out.get("eat/d.md").newestDate, null, "hidden mentions without stamps carry no date");
  assert.notEqual(out.get("eat/b.md").newestDate, world.caches.get("eat/a.md").frontmatter.created);
});

test("Record Link resolved with no queued album paths does no work", () => {
  const world = recordLinkWorld();
  const index = recordLinkIndexCreate({ app: world.app });
  recordLinkIndexRead(index, "eat/a.md");
  let notices = 0;
  const release = index.subscribe("eat/a.md", () => { notices += 1; });
  notices = 0;
  const readsAfterWarm = new Map(world.reads);
  world.fireMetadata("resolved");
  assert.equal(notices, 0, "an empty resolved flush notifies nobody");
  assert.deepEqual([...world.reads.entries()].sort(), [...readsAfterWarm.entries()].sort(),
    "an empty resolved flush reads no caches");
  world.files.set("2026-12-09.md", { path: "2026-12-09.md", extension: "md" });
  world.caches.set("2026-12-09.md", { frontmatter: { title: "Tuesday" } });
  world.fireMetadata("changed", world.files.get("2026-12-09.md"));
  world.fireMetadata("resolved");
  assert.equal(notices, 0, "a daily-note edit does not notify a record subscriber");
  assert.equal(release(), true);
});

test("Record Link pin keeps a subscribed snapshot through LRU eviction", () => {
  recordLinkIndexResetForTests();
  const world = recordLinkWorld();
  const index = recordLinkIndexCreate({ app: world.app });
  recordLinkIndexRead(index, "eat/a.md");
  const release = index.subscribe("eat/a.md", () => {});
  world.files.set("scale.md", { path: "scale.md", extension: "md" });
  world.caches.set("scale.md", { frontmatter: { type: "[[album]]", title: "Scale" } });
  for (let n = 0; n < 600; n += 1) {
    const path = "scale/r" + n + ".md";
    world.files.set(path, { path, extension: "md" });
    world.caches.set(path, {
      frontmatter: { type: "[[record]]", parent: "[[scale]]", title: "Record " + n },
      links: [], embeds: [], frontmatterLinks: [], tags: [], listItems: [], sections: [],
    });
  }
  assert.equal(recordLinkIndexRead(index, "scale/r0.md").state, "warm");
  world.caches.set("eat/a.md", null);
  world.fireMetadata("changed", world.files.get("eat/a.md"));
  const cold = recordLinkIndexRead(index, "eat/a.md");
  assert.equal(cold.state, "cold");
  assert.equal(cold.out.some((row) => row.path === "eat/b.md"), true,
    "a subscribed path keeps its last warm snapshot after the global LRU fills");
  assert.equal(recordLinkIndexPinnedSnapshotForTests("eat/a.md"), true,
    "the live subscription owns a pinned snapshot");
  assert.equal(release(), true);
  assert.equal(recordLinkIndexPinnedSnapshotForTests("eat/a.md"), false,
    "unsubscribing drops the pinned snapshot");
});

test("Record Link album indexing scales by one metadata pass per member and never reads bodies", () => {
  function measure(size) {
    const world = recordLinkWorld();
    world.files.set("scale.md", { path: "scale.md", extension: "md" });
    world.caches.set("scale.md", { frontmatter: { type: "[[album]]", title: "Scale" } });
    for (let index = 0; index < size; index += 1) {
      const path = "scale/r" + index + ".md";
      world.files.set(path, { path, extension: "md" });
      world.caches.set(path, {
        frontmatter: { type: "[[record]]", parent: "[[scale]]", title: "Record " + index },
        links: [], embeds: [], frontmatterLinks: [], tags: [], listItems: [], sections: [],
      });
    }
    world.reads.clear();
    const index = recordLinkIndexCreate({ app: world.app });
    assert.equal(recordLinkIndexRead(index, "scale/r0.md").state, "warm");
    const reads = [...world.reads.entries()]
      .filter(([path]) => path === "scale.md" || path.startsWith("scale/"))
      .reduce((sum, [, count]) => sum + count, 0);
    assert.equal(world.fileScans, 1);
    assert.equal(world.bodyReads, 0);
    return reads;
  }
  const n = measure(32);
  const fourN = measure(128);
  assert.ok(fourN <= n * 4 + 24, "metadata-cache work should stay roughly linear from N to 4N");
});

test("Obsidian-rewritten arms keep the rail and request one sync despite matching stems", () => {
  const world = recordWalkWorld();
  let schedules = 0;
  const plugin = {
    albumReportState: () => ({ report: world.report, reportGeneration: 4, stale: false }),
    albumScheduleSync: () => { schedules += 1; return true; },
  };
  for (const [from, target, arm] of [
    ["eat/c", "c", "writtenNext"],
    ["eat/a", "a", "writtenPrev"],
    ["eat/c", "drinks/c.md#Notes", "writtenNext"],
  ]) {
    const model = recordWalkModel({
      path: "eat/b.md", sourceText: world.sourceText(world.lines[1].replace(from, target)),
      report: world.report, metadataCache: world.metadataCache, vault: world.vault,
    });
    assert.equal(model.lineState, "stale");
    assert.equal(model.state, "syncing");
    assert.equal(model.reason, "neighbors_mismatch");
    assert.equal(model[arm].target, target);
    assert.equal(model[arm].stem, arm === "writtenNext" ? "c" : "a");
    assert.equal(recordWalkHasRail(model), true);
    recordWalkRequestSync(plugin, model);
    assert.equal(recordWalkRequestSync(plugin, model), false);
  }
  assert.equal(schedules, 1);
});

test("sync repair requests are capability-gated and occur once per fresh-report episode", () => {
  const world = recordWalkWorld();
  let schedules = 0;
  const plugin = {
    albumReportState: () => ({ report: world.report, reportGeneration: 4, stale: false }),
    albumScheduleSync: () => { schedules += 1; return true; },
  };
  const syncing = { state: "syncing", reason: "neighbors_mismatch", albumPath: "eat.md" };
  assert.equal(recordWalkRequestSync(plugin, syncing), true);
  assert.equal(recordWalkRequestSync(plugin, syncing), false);
  assert.equal(schedules, 1);

  const nextReport = {
    ...world.report,
    albums: [{ path: "eat.md", stem: "eat", title: "Eat", walk: { state: "current" } }],
  };
  recordWalkClearSyncedEpisodes(plugin, { report: nextReport, reportGeneration: 5, stale: false });
  assert.equal(plugin.recordWalkSyncEpisodes.size, 0);
  assert.equal(recordWalkRequestSync(plugin, syncing), true);
  assert.equal(schedules, 2);

  const unsupported = {
    albumReportState: () => ({ report: { capabilities: [] }, reportGeneration: 1 }),
    albumScheduleSync: () => { schedules += 1; },
  };
  assert.equal(recordWalkRequestSync(unsupported, syncing), false);
  assert.equal(schedules, 2);

  const groupedUnsupported = {
    albumReportState: () => ({
      report: { capabilities: ["record_walk_v1"] }, reportGeneration: 2,
    }),
    albumScheduleSync: () => { schedules += 1; },
  };
  assert.equal(recordWalkRequestSync(groupedUnsupported, {
    ...syncing, walkBy: "section",
  }), false);
  assert.equal(schedules, 2);
});

function recordWalkGroupedWorld(capabilities = ["record_walk_v1", "record_walk_groups_v1"]) {
  const rows = [
    { path: "z/b.md", stem: "b", title: "Beta", section: "body" },
    { path: "z/a.md", stem: "a", title: "Alpha", section: "intro" },
    { path: "z/c.md", stem: "c", title: "Gamma", section: "body" },
    { path: "z/needs.md", stem: "needs", title: "Needs" },
    { path: "z/outro.md", stem: "outro", title: "Omega", section: "outro" },
  ];
  const frontmatter = new Map([
    ["z.md", { type: "[[album]]", title: "SASE Blog Zettel", walk_by: "section" }],
    ...rows.map((row) => [row.path, {
      type: "[[record]]", title: row.title,
      ...(row.section ? { section: row.section } : {}),
    }]),
  ]);
  const files = [...frontmatter.keys()].map((path) => ({ path, extension: "md" }));
  const vault = {
    getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null,
    getMarkdownFiles: () => files,
  };
  const metadataCache = { getFileCache: (file) => ({ frontmatter: frontmatter.get(file.path) || {} }) };
  const album = {
    path: "z.md", stem: "z", title: "SASE Blog Zettel", walk_by: "section",
    fields: [{
      key: "section", label: "Section", kind: "choices", list: false,
      choices: [
        { value: "intro", label: "Intro" },
        { value: "empty", label: "Empty" },
        { value: "body", label: "Body" },
        { value: "outro", label: "Outro" },
      ],
    }],
    walk: { state: "current" },
  };
  const report = { capabilities, albums: [album] };
  const lines = recordWalkRenderLines(album, rows.map((row) => ({
    path: row.path, stem: row.stem, title: row.title,
    frontmatter: frontmatter.get(row.path),
  })), album);
  const orderedPaths = recordWalkGroupProjection(rows.map((row) => ({
    path: row.path, stem: row.stem, title: row.title,
    frontmatter: frontmatter.get(row.path),
  })), album).ordered.map((row) => row.path);
  const linesByPath = new Map(orderedPaths.map((path, index) => [path, lines[index]]));
  const sourceText = (path) => {
    return `---\ntype: "[[record]]"\n---\n\n${linesByPath.get(path)}\n`;
  };
  return { rows, frontmatter, files, vault, metadataCache, report, album, lines, sourceText };
}

test("area-walked root-album records take the area note hue and keep walk line bytes", () => {
  const frontmatter = new Map([
    ["root.md", { title: "Root" }],
    ["dev.md", { type: "[[area]]", color: "blue", parent: "[[root]]" }],
    ["podcasts.md", { type: "[[album]]", title: "Podcasts", parent: "[[root]]", walk_by: "area" }],
    ["podcasts/alpha.md", { type: "[[record]]", parent: "[[podcasts]]", title: "Alpha", area: "[[dev]]" }],
    ["podcasts/bravo.md", { type: "[[record]]", parent: "[[podcasts]]", title: "Bravo", area: "[[dev]]" }],
    ["podcasts/needs.md", { type: "[[record]]", parent: "[[podcasts]]", title: "Needs" }],
  ]);
  const files = [...frontmatter.keys()].map((path) => ({ path, extension: "md" }));
  const vault = {
    getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null,
    getMarkdownFiles: () => files,
  };
  const metadataCache = {
    getFileCache: (file) => ({ frontmatter: frontmatter.get(file.path) || {} }),
    getFirstLinkpathDest: (target) => files.find((file) => file.path === `${String(target).replace(/\.md$/i, "")}.md`) || null,
  };
  const album = {
    path: "podcasts.md", stem: "podcasts", title: "Podcasts",
    walk_by: "area", walk_by_effective: "area",
    fields: [{ key: "area", kind: "area", list: false, label: "Area" }],
    walk: { state: "current", groups: [
      { value: "[[dev]]", label: "Dev" },
      { value: null, label: "Needs area" },
    ] },
  };
  const report = { capabilities: ["record_walk_v1", "record_walk_groups_v1"], albums: [album] };
  const members = ["podcasts/alpha.md", "podcasts/bravo.md", "podcasts/needs.md"].map((path) => ({
    path, stem: path.slice("podcasts/".length, -3), title: frontmatter.get(path).title,
    frontmatter: frontmatter.get(path),
  }));
  const lines = recordWalkRenderLines(album, members, album);
  const ordered = recordWalkGroupProjection(members, album).ordered;
  const sourceText = (path) => {
    const index = ordered.findIndex((row) => row.path === path);
    return `---\ntype: "[[record]]"\nparent: "[[podcasts]]"\narea: "[[dev]]"\n---\n\n${lines[index]}\n`;
  };
  const tinted = recordWalkModel({
    path: "podcasts/alpha.md", sourceText: sourceText("podcasts/alpha.md"),
    report, metadataCache, vault,
  });
  assert.equal(tinted.state, "ok");
  assert.equal(tinted.album.hue, "blue");
  assert.equal(tinted.group.hue, "blue");
  assert.equal(tinted.group.value, "[[dev]]");
  assert.deepEqual(recordWalkRenderLines(album, members, album), lines);
  const missing = recordWalkModel({
    path: "podcasts/needs.md",
    sourceText: `---\ntype: "[[record]]"\nparent: "[[podcasts]]"\n---\n\n${lines[ordered.findIndex((row) => row.path === "podcasts/needs.md")]}\n`,
    report, metadataCache, vault,
  });
  assert.equal(missing.state, "ok");
  assert.equal(missing.album.hue, "");
  assert.equal(missing.group.hue, undefined);
});

test("grouped record model exposes bob-parity membership and neighboring group heads", () => {
  const world = recordWalkGroupedWorld();
  const middle = recordWalkModel({
    path: "z/c.md", sourceText: world.sourceText("z/c.md"), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(middle.state, "ok");
  assert.equal(middle.walkBy, "section");
  assert.deepEqual(middle.group, {
    field: "section", value: "body", label: "Body", index: 2, count: 4,
    position: 2, size: 2,
  });
  assert.deepEqual(middle.prevGroup, {
    value: "intro", label: "Intro",
    head: { stem: "a", path: "z/a.md", title: "Alpha" }, wraps: false,
  });
  assert.deepEqual(middle.nextGroup, {
    value: "outro", label: "Outro",
    head: { stem: "outro", path: "z/outro.md", title: "Omega" }, wraps: false,
  });
  assert.deepEqual(middle.groupMembers.map((member) => member.stem), ["b", "c"]);
});

test("a configured walk on old bob stays syncing and never schedules a flattening repair", () => {
  const world = recordWalkGroupedWorld(["record_walk_v1"]);
  const model = recordWalkModel({
    path: "z/a.md", sourceText: world.sourceText("z/a.md"), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(model.state, "syncing");
  assert.equal(model.reason, "grouping_unavailable");
  assert.equal(model.group, null);
  let schedules = 0;
  const plugin = {
    albumReportState: () => ({ report: world.report, reportGeneration: 1, stale: false }),
    albumScheduleSync: () => { schedules += 1; },
  };
  assert.equal(recordWalkRequestSync(plugin, model), false);
  assert.equal(schedules, 0);
});

test("walk album title uses the report, then the notebook header, then frontmatter", () => {
  const world = recordWalkWorld();
  world.frontmatter.set("eat.md", { type: "[[album]]", emoji: "🍽️" });
  world.metadataCache.getFileCache = (file) => {
    if (file.path === "eat.md") {
      return { frontmatter: world.frontmatter.get("eat.md"), headings: [{ level: 1, heading: "Restaurants" }] };
    }
    return { frontmatter: world.frontmatter.get(file.path) || {} };
  };
  const withReport = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[0]), report: world.report,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(withReport.album.title, "Eat");
  const noReport = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[0]), report: null,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(noReport.album.title, "Restaurants");
  world.frontmatter.set("eat.md", { type: "[[album]]", title: "Eat Here", emoji: "🍽️" });
  const titled = recordWalkModel({
    path: "eat/a.md", sourceText: world.sourceText(world.lines[0]), report: null,
    metadataCache: world.metadataCache, vault: world.vault,
  });
  assert.equal(titled.album.title, "Eat Here");
});

test("links footer paints bare position, spinner, and singleton counts with tooltip context", () => {
  const ok = linksWalkerFooterRecordWalk({
    state: "ok", title: "Ramen Nagi", position: 3, total: 104,
    album: { title: "Eat", emoji: "🍽️" },
  });
  assert.equal(ok.dueText, "Walk 3/104");
  assert.match(ok.tooltip, /3 of 104 in 🍽️ Eat/);

  const view = linksWalkerFooterView({
    ok: true, prev: null, next: null,
    recordWalk: { state: "ok", title: "Only", position: 1, total: 1, album: { title: "Eat", emoji: "🍽️" } },
  });
  assert.equal(view.dueText, "Walk 1/1");
  assert.equal(view.linkState, "empty");
  assert.match(view.tooltip, /Only is 1 of 1 in 🍽️ Eat/);

  const syncing = linksWalkerFooterView({
    ok: true, prev: null, next: null,
    recordWalk: { state: "syncing", title: "Ramen Nagi", album: { title: "Eat" } },
  });
  assert.equal(syncing.dueText, "Walk ⟳");
  assert.match(syncing.tooltip, /Record walk is syncing/);
});

test("album report invalidation immediately refreshes the links footer", () => {
  let onAlbumChange = null;
  let scheduled = 0;
  let unsubscribed = false;
  const plugin = {
    apiAlbumSubscribe(callback) { onAlbumChange = callback; return () => { unsubscribed = true; }; },
    dependencyNavApi: () => ({ walkMode: { version: 2, current: () => "w" } }),
    scheduleFreshnessStatusBar() { scheduled += 1; },
  };
  const unsubscribe = linksWalkerFooterSubscribeAlbum(plugin);
  assert.equal(typeof onAlbumChange, "function");
  onAlbumChange({ report: null });
  assert.equal(scheduled, 1);
  unsubscribe();
  assert.equal(unsubscribed, true);
});
