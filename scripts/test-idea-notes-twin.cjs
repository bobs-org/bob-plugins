// The idea note owner lookup: one source, verbatim in each plugin that plans
// project work, tested against bob-cli's vectors.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");

const plugins = path.join(__dirname, "..", "plugins");
const fixture = path.join(__dirname, "fixtures", "idea_notes", "vectors.json");
const vectors = JSON.parse(fs.readFileSync(fixture, "utf8"));
const readers = new Map([
  ["block-id-prompt", require("./block-id-prompt-harness.cjs").helpers],
  ["bob-ledger-tools", require("./ledger-tools-harness.cjs").helpers],
  ["bob-navigation-hotkeys", require("./navigation-hotkeys-harness.cjs").helpers],
  ["task-status-cycler", require("./task-status-cycler-harness.cjs").helpers],
]);

test("the idea note vectors match bob-cli byte for byte", { skip: BOB_CLI_SKIP }, () => {
  assert.equal(
    fs.readFileSync(fixture, "utf8"),
    fs.readFileSync(bobCliFixturePath("idea_notes", "vectors.json"), "utf8"),
  );
});

test("the idea note fragments are one source, in every plugin that has a copy", () => {
  let source = null;
  const owners = [];
  for (const name of fs.readdirSync(plugins)) {
    const src = path.join(plugins, name, "src");
    if (!fs.existsSync(src)) continue;
    const copies = fs.readdirSync(src).filter((file) => file.endsWith("-idea-notes-twin.js"));
    if (copies.length === 0) continue;
    assert.equal(copies.length, 1, name);
    const text = fs.readFileSync(path.join(src, copies[0]), "utf8");
    source ??= text;
    assert.equal(text, source, name);
    const bundle = fs.readFileSync(path.join(plugins, name, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${copies[0]} ----\n${source}`), name);
    owners.push(name);
  }
  assert.deepEqual(owners.sort(), [...readers.keys()].sort());
});

for (const [name, h] of readers) {
  for (const { id, name: title, notes, owners, idea_notes: ideaNotes } of vectors.cases) {
    test(`${name} ${id}: ${title}`, () => {
      const paths = new h.IdeaNotePaths(Object.keys(notes));
      const factsOf = (note) => h.ideaNoteFacts(notes[note]);
      for (const note of Object.keys(notes)) {
        assert.equal(h.ideaNoteOwnerOf(note, factsOf, paths), owners[note] ?? null, `owner of ${note}`);
        assert.equal(h.ideaNoteNamedBy(note, factsOf, paths), ideaNotes[note] ?? null, `idea note of ${note}`);
        assert.equal(h.ideaNotePartner(note, factsOf, paths), owners[note] ?? ideaNotes[note] ?? null);
      }
      assert.deepEqual(Object.fromEntries(h.ideaNoteOwnersAmong(notes)), owners);
      assert.deepEqual(Object.fromEntries(h.ideaNoteOwnersAmong(new Map(Object.entries(notes)))), owners);
    });
  }

  test(`${name} loads the missing note of a pair, and only when there is one`, async () => {
    const vault = {
      "sase.md": "---\ntype: \"[[project]]\"\nidea_note: \"[[sase_ideas]]\"\n---\n",
      "sase_ideas.md": "---\nparent: \"[[sase]]\"\ntype: \"[[idea_note]]\"\n---\n",
      "plain.md": "---\ntype: \"[[project]]\"\n---\nidea_note\n",
    };
    const load = async (held) => {
      const calls = [];
      const notes = await h.loadIdeaNotePartners(
        new Map(held.map((note) => [note, vault[note]])),
        () => { calls.push("list"); return Object.keys(vault); },
        async (note) => { calls.push(note); return vault[note]; },
      );
      return { calls, notes: [...notes.keys()] };
    };
    assert.deepEqual(await load(["sase.md"]), { calls: ["list", "sase_ideas.md"], notes: ["sase.md", "sase_ideas.md"] });
    assert.deepEqual(await load(["sase_ideas.md"]), { calls: ["list", "sase.md"], notes: ["sase_ideas.md", "sase.md"] });
    assert.deepEqual(await load(["plain.md"]), { calls: [], notes: ["plain.md"] });
  });

  test(`${name} reads the same facts from Obsidian's parsed frontmatter`, () => {
    for (const [frontmatter, text] of [
      [{ type: "[[idea_note]]", parent: "[[a|b]]" }, 'type: "[[idea_note]]"\nparent: "[[a|b]]"'],
      [{ type: [["idea_note"]], parent: [["a"]] }, "type: [[idea_note]]\nparent: [[a]]"],
      [{ type: ["[[idea_note]]"], parent: ["[[a]]"] }, 'type: ["[[idea_note]]"]\nparent: ["[[a]]"]'],
      [{ type: ["[[idea_note]]", "[[notebook]]"] }, 'type: ["[[idea_note]]", "[[notebook]]"]'],
      [{ type: [[["project"]], "x"], idea_note: "[[a#b]]" }, 'type:\n  - [[project]]\n  - x\nidea_note: "[[a#b]]"'],
      [{ type: "[[area]]", idea_note: null }, 'type: "[[area]]"\nidea_note:'],
      [undefined, "x: y"],
    ]) {
      assert.deepEqual(h.ideaNoteFactsOfFrontmatter(frontmatter), h.ideaNoteFacts(`---\n${text}\n---\n`), text);
    }
  });

  test(`${name} finds the IDs of the partner note in Obsidian's index`, () => {
    const caches = {
      "sase.md": { frontmatter: { type: "[[project]]", idea_note: "[[sase_ideas]]" }, blocks: { prj: {}, qa: {} } },
      "sase_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[sase]]" }, blocks: { "wash-car": {} } },
      "lone.md": { frontmatter: { type: "[[project]]" }, blocks: { x: {} } },
      "lone_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[lone]]" }, blocks: { y: {} } },
    };
    h.setIdeaNoteApp({
      vault: {
        getAbstractFileByPath: (note) => caches[note] ? { path: note } : null,
        getMarkdownFiles: () => Object.keys(caches).map((note) => ({ path: note })),
      },
      metadataCache: { getFileCache: (file) => caches[file.path] },
    });
    try {
      assert.deepEqual(h.ideaNoteReservedIds("sase.md"), ["wash-car"]);
      assert.deepEqual(h.ideaNoteReservedIds("sase_ideas.md"), ["prj", "qa"]);
      assert.equal(h.ideaNoteIdClash("sase_ideas.md", "QA"), "sase.md");
      assert.equal(h.ideaNoteIdClash("sase_ideas.md", "free"), null);
      assert.equal(h.ideaNoteHome("sase_ideas.md"), "sase.md");
      assert.equal(h.ideaNoteHome("sase.md"), "sase.md");
      assert.deepEqual(h.ideaNoteReservedIds("lone.md"), [], "an owner without the key knows no idea note");
      assert.deepEqual(h.ideaNoteReservedIds("lone_ideas.md"), ["x"]);
      assert.deepEqual(h.ideaNoteReservedIds("missing.md"), []);
    } finally {
      h.setIdeaNoteApp(null);
    }
    assert.deepEqual(h.ideaNoteReservedIds("sase.md"), []);
  });

  test(`${name} names an idea note after its owner, and lists the vault only when it must`, () => {
    let listed = 0;
    const caches = {
      "work/sase.md": { frontmatter: { type: "[[project]]", idea_note: "[[work/sase_parked]]" } },
      "work/sase_parked.md": { frontmatter: { type: "[[idea_note]]", parent: "[[work/sase|S]]" } },
      "bob.md": { frontmatter: { type: "[[area]]" } },
      "later/bob_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[BOB]]" } },
      "lost_ideas.md": { frontmatter: { type: "[[idea_note]]", parent: "[[gone]]" } },
      "sase_ideas.md": { frontmatter: { type: "[[notebook]]", parent: "[[bob]]" } },
    };
    h.setIdeaNoteApp({
      vault: {
        getAbstractFileByPath: (note) => caches[note] ? { path: note } : null,
        getMarkdownFiles: () => { listed += 1; return Object.keys(caches).map((note) => ({ path: note })); },
      },
      metadataCache: { getFileCache: (file) => caches[file.path] },
    });
    try {
      assert.equal(h.ideaNoteLabel("work/sase_parked.md"), "sase › ideas");
      assert.equal(h.ideaNotePartnerPath("work/sase.md"), "work/sase_parked.md");
      assert.equal(h.ideaNotePartnerPath("work/sase_parked.md"), "work/sase.md");
      for (const note of ["work/sase.md", "bob.md", "sase_ideas.md", "missing.md", "", null]) {
        assert.equal(h.ideaNoteLabel(note), null, String(note));
      }
      assert.equal(listed, 0);
      assert.equal(h.ideaNoteLabel("later/bob_ideas.md"), "bob › ideas");
      assert.equal(h.ideaNoteLabel("lost_ideas.md"), null);
      assert.equal(h.ideaNoteHome("lost_ideas.md"), "lost_ideas.md");
      assert.equal(h.ideaNotePartnerPath("bob.md"), null, "no key, so the owner knows no idea note");
    } finally {
      h.setIdeaNoteApp(null);
    }
    assert.equal(h.ideaNoteLabel("work/sase_parked.md"), null);
  });

  test(`${name} resolves a link against notes it does not hold`, () => {
    const notes = { "a/sase.md": "---\ntype: \"[[project]]\"\n---\n", "sase_ideas.md": "---\nparent: \"[[sase]]\"\ntype: \"[[idea_note]]\"\n---\n" };
    assert.equal(h.ideaNoteOwnersAmong(notes).get("sase_ideas.md"), "a/sase.md");
    assert.equal(h.ideaNoteOwnersAmong(notes, ["b/sase.md"]).size, 0);
    assert.equal(h.ideaNoteOwnersAmong(notes, ["a/b.md", "a/tracks/sase.md", "a.md"]).size, 1);
  });
}
