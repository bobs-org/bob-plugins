// The Ideas row on Area and Project Cards, and the idea note's own card
// (docs/area-and-project-cards.md).
const test = require("node:test");
const assert = require("node:assert/strict");
const { LedgerToolsPlugin, helpers: h } = require("./ledger-tools-harness.cjs");
const { makeDom, fire } = require("./agent-card-dom.cjs");

const NOW = new Date(2026, 10, 24, 12);
const TODAY = "2026-11-24";

// A row of the Tasks plugin: its priorities are numbers, and 3 is none.
const task = (path, symbol, priority, scheduled, extra = "") => ({
  path,
  priority,
  status: { symbol, type: { x: "DONE", "-": "CANCELLED" }[symbol] || "TODO" },
  scheduledDate: scheduled || null,
  originalMarkdown: `- [${symbol}] #task Row ${extra}`,
});

test("counts cover open tasks of this note, by level, due today, and next", () => {
  const note = "sase_ideas.md";
  const tasks = [
    task(note, " ", "1", TODAY),
    task(note, " ", "4", TODAY, `[fresh:: ${TODAY}]`),
    task(note, " ", "4", TODAY, "[fresh:: 2026-11-20]"),
    task(note, "?", "4", TODAY),
    task(note, "?", "1", "2026-11-01"),
    task(note, "?", "5", "2027-01-12"),
    task(note, "?", "5", "2026-12-02"),
    task(note, "?", "3", null),
    task(note, "x", "2", "2026-11-25"),
    task(note, "-", "2", "2026-11-25"),
    task("sase.md", "?", "2", "2026-11-25"),
  ];
  const { counts, name } = h.ideaNoteReadout(note, tasks, NOW);
  assert.equal(name, "sase ideas");
  assert.deepEqual(counts, {
    total: 8,
    levels: [
      { label: "P1", value: "high", count: 2 },
      { label: "P3", value: "low", count: 3 },
      { label: "P4", value: "lowest", count: 2 },
    ],
    due: 2,
    next: "2026-12-02",
  });
  assert.equal(h.ideaNoteReadout(note, tasks, NOW).counts, counts, "one array and day are counted once");
  const tomorrow = h.ideaNoteReadout(note, tasks, new Date(2026, 10, 25, 12)).counts;
  assert.equal(tomorrow.due, 0, "a new day counts again");
  assert.equal(h.ideaNoteReadout(note, null, NOW).counts, null);
});

function vault(notes, tasks, state = "Warm") {
  const files = Object.keys(notes).map((path) => ({ path }));
  const file = (path) => files.find((row) => row.path === path) || null;
  const app = {
    vault: { getAbstractFileByPath: file, getMarkdownFiles: () => files },
    metadataCache: {
      getFileCache: (row) => ({ frontmatter: notes[row.path] }),
      getFirstLinkpathDest: (link) => file(`${link}.md`),
    },
    plugins: { plugins: { "obsidian-tasks-plugin": { getTasks: () => tasks, getState: () => state } } },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  Object.assign(plugin, { app, homeCardFrontmatter: (path) => notes[path] || {} });
  h.setIdeaNoteApp(app);
  return plugin;
}

const PAIR = {
  "dev.md": { type: "[[area]]", parent: "[[area]]" },
  "sase.md": { type: "[[project]]", parent: "[[dev]]", idea_note: "[[sase_ideas]]" },
  "sase_ideas.md": { type: "[[idea_note]]", parent: "[[sase]]" },
  "other.md": { type: "[[area]]", parent: "[[area]]", idea_note: "[[sase_ideas]]" },
  "lost.md": { type: "[[idea_note]]" },
};
const ROWS = [task("sase_ideas.md", "?", "1", "2026-12-02"), task("sase_ideas.md", "?", "2", null)];

test("the owner's card has the row, and only the owner's", (t) => {
  t.after(() => h.setIdeaNoteApp(null));
  const plugin = vault(PAIR, ROWS);
  const model = plugin.homeCardModelFor("sase.md", "---\ntype: x\n---\n- [ ] #task #prj Ship ^prj\n");
  assert.equal(model.ideas.path, "sase_ideas.md");
  assert.deepEqual(model.ideas.counts.levels.map((level) => level.label), ["P1", "P2"]);
  assert.equal(model.where.idea_note, "row");
  for (const path of ["dev.md", "other.md"]) {
    const without = plugin.homeCardModelFor(path, "# Title\n");
    assert.ok(without, path);
    assert.equal(without.ideas, undefined, path);
    assert.equal("idea_note" in without.where, false, path);
  }
});

test("the row links the note, each level, and the due group", (t) => {
  t.after(() => h.setIdeaNoteApp(null));
  const doc = makeDom();
  const ideas = { path: "notes/sase_ideas.md", name: "sase ideas", counts: { total: 9, levels: [{ label: "P1", value: "high", count: 1 }, { label: "P3", value: "low", count: 7 }], due: 5, next: "2026-12-02" } };
  const opened = [];
  const build = (model) => h.ideaNoteRowDom(doc, model, { onLink: (target) => opened.push(target) });

  const row = build({ kind: "area", ideas });
  assert.equal(row.textContent, "💡sase ideasP1 1P3 75 due");
  const links = row.querySelectorAll("a");
  for (const link of links) fire(link, "click");
  assert.deepEqual(opened, ["notes/sase_ideas", "notes/sase_ideas#P1", "notes/sase_ideas#P3", "notes/sase_ideas#Due today"]);
  assert.deepEqual(links.map((link) => link.getAttribute("aria-label")), [
    "Open sase ideas", "1 task at P1 in sase ideas", "7 tasks at P3 in sase ideas", "5 tasks due today in sase ideas",
  ]);

  assert.equal(build({ kind: "area", ideas: { ...ideas, counts: null } }).textContent, "💡sase ideas", "no data, no zeros");
  assert.equal(build({ kind: "area" }), null);
  assert.match(build({ kind: "idea_note", ideas }).textContent, /^9 tasksP1 1P3 75 duenext Dec 2/);
  assert.equal(build({ kind: "idea_note", ideas: { ...ideas, counts: null } }), null);
});

test("an idea note has its own card, which links its owner", (t) => {
  t.after(() => h.setIdeaNoteApp(null));
  const plugin = vault(PAIR, ROWS);
  const model = plugin.homeCardModelFor("sase_ideas.md", "---\ntype: x\n---\n## Tasks\n");
  assert.equal(model.kind, "idea_note");
  assert.equal(model.title.text, "sase ideas");
  assert.deepEqual(model.crumbs.map((crumb) => crumb.target), ["dev.md", "sase.md"]);
  assert.equal(model.subtitle, null);
  assert.equal(model.ideas.counts.total, 2);

  const card = h.homeCardBuildEl(makeDom(), model, { onOpenEditor() {} });
  assert.equal(card.getAttribute("data-card-kind"), "idea_note");
  assert.equal(card.getAttribute("aria-label"), "Ideas: sase ideas");
  assert.equal(card.querySelectorAll(".bob-home-card-settings").length, 0, "it has no settings of its own");
  assert.equal(card.querySelectorAll(".bob-home-card-ideas").length, 1);

  const lost = plugin.homeCardModelFor("lost.md", "## Tasks\n");
  assert.equal(lost.subtitle.word, "NO OWNER");
  assert.equal(plugin.homeCardModelFor("_templates/x.md", ""), null);
});

test("without Tasks data the row is only a link", (t) => {
  t.after(() => h.setIdeaNoteApp(null));
  for (const plugin of [vault(PAIR, ROWS, "Initializing"), vault(PAIR, null)]) {
    assert.equal(plugin.homeCardModelFor("sase.md", "# Sase\n").ideas.counts, null);
  }
});

test("only a note typed exactly [[idea_note]] gets the species", () => {
  const species = (type) => h.propertyCardNoteSpecies({ path: "x.md", frontmatter: { type } });
  assert.equal(species("[[idea_note]]"), "idea_note");
  assert.equal(species(["[[idea_note]]", "[[area]]"]), "area");
  assert.equal(species(["[[idea_note]]", "[[notebook]]"]), null);
});
