// The Agent composer's configured recipes, extras and models, and the writer
// that puts a composed recipe into a task's `sase` block.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeAgentRecipeCatalog, taskCardAgentRecipeCatalog, taskCardAgentBlockEdit, taskCardAgentBlockWrite,
} = require("./navigation-pure-helpers.cjs");

const PLAN = { id: "plan", name: "Plan", text: "#plan", mode: "plan" };
const recipe = (overrides) => ({ id: "extra-row", name: "Other", text: "#other", mode: "plan", ...overrides });
const issuesFor = (card) => normalizeAgentRecipeCatalog(card).issues;

test("without configured recipes the built-in Do, Plan and Research apply", () => {
  for (const card of [undefined, null, {}, { delegate: true }, { recipes: null }]) {
    const catalog = normalizeAgentRecipeCatalog(card);
    assert.deepEqual(catalog.recipes.map(({ id, name, text, mode }) => [id, name, text, mode]), [
      ["do", "Do", "", "direct"], ["plan", "Plan", "#plan", "plan"], ["research", "Research", "#research_swarm", "research"],
    ]);
    assert.deepEqual([catalog.extras, catalog.models, catalog.issues], [[], [], []]);
    assert.equal(catalog.defaultId, "do");
  }
});

test("configured rows keep their order, default, modes and markers", () => {
  const catalog = normalizeAgentRecipeCatalog({
    recipes: [
      { id: "do", name: "Do", hint: "Work on the task", mode: "direct" },
      { ...PLAN, default: true },
      recipe({ id: "swarm", name: "Swarm", text: "#research_swarm(plan=true)", mode: "research", requires_plan: true }),
      recipe({ id: "fix", name: "Fix", text: "Is this worth it? #if_so_plan" }),
    ],
    extras: [{ key: "B", name: "Beautiful", text: "#beau" }, { key: "g", name: "Grill", text: "#grill(models=x/y)" }],
    models: ["opus", "@big", "claude/opus@high"],
  });
  assert.deepEqual(catalog.issues, []);
  assert.deepEqual(catalog.recipes.map(({ id, marker, requiresPlan, prose }) => [id, marker, requiresPlan, prose]), [
    ["do", "", false, false], ["plan", "plan", false, false],
    ["swarm", "research_swarm", true, false], ["fix", "if_so_plan", false, true],
  ]);
  // Only a workflow outside #plan, #tale, #epic and #if_so_plan can be handed text.
  assert.deepEqual(catalog.recipes.filter(({ takesText }) => takesText).map(({ id }) => id), ["swarm"]);
  const texts = ["#tale", "#epic(size=2)", "#other", "#plan #other"];
  assert.deepEqual(texts.map((text) => normalizeAgentRecipeCatalog({ recipes: [recipe({ text })] }).recipes[0].takesText),
    [false, false, true, true]);
  assert.deepEqual(catalog.extras.map(({ key, marker }) => [key, marker]), [["b", "beau"], ["g", "grill"]]);
  assert.deepEqual(catalog.models, ["opus", "@big", "claude/opus@high"]);
  assert.equal(catalog.defaultId, "plan");
});

test("a bad recipe is skipped and named, and the good ones stay", () => {
  const bad = [
    [{ id: "", name: "No id", mode: "plan" }, /No id.*id must be a word/],
    [{ id: "x", mode: "plan" }, /name must be/],
    [recipe({ id: "plan" }), /id plan is already used/],
    [recipe({ mode: "tale" }), /mode must be direct, plan or research/],
    [recipe({ mode: undefined }), /mode must be/],
    [recipe({ text: 5 }), /text must be text/],
    [recipe({ default: "yes" }), /default must be true or false/],
    [recipe({ requires_plan: 1 }), /requires_plan must be true or false/],
    [recipe({ text: "Just words" }), /needs a macro/],
    [recipe({ text: "#plan(deep=true)" }), /Plan already uses #plan/],
    [recipe({ text: "#other #epic" }), /two workflows, #other and #epic/],
    [recipe({ text: "#other then #plan" }), /two workflows, #other and #plan/],
    [recipe({ text: "+garden #other" }), /can't name a project/],
    [recipe({ text: "#git:garden #other" }), /can't name a project/],
    [recipe({ text: "#other\n---\nAgain" }), /can't hold a ---/],
    [recipe({ text: "%m:opus #other" }), /can't set a model/],
    [recipe({ text: "#other:: Read this" }), /can't use ::/],
    [recipe({ text: "#other(never" }), /#other never closes/],
    [recipe({ text: "\"#other\"" }), /too complex/],
    [recipe({ text: "%{a | b} #other" }), /too complex/],
    ["plan", /Recipe 2: must be a mapping/],
  ];
  for (const [row, message] of bad) {
    const catalog = normalizeAgentRecipeCatalog({ recipes: [PLAN, row, recipe({ id: "last", name: "Last", text: "#last" })] });
    assert.deepEqual(catalog.recipes.map(({ id }) => id), ["plan", "last"], JSON.stringify(row));
    assert.equal(catalog.issues.length, 1, JSON.stringify(row));
    assert.match(catalog.issues[0], message);
    assert.match(catalog.issues[0], /^Recipe 2/);
  }
  assert.match(issuesFor({ recipes: [{ id: "a", name: "A", mode: "direct" }, { id: "b", name: "B", mode: "plan" }] })[0],
    /A already has no text/);
});

test("extras and models refuse reserved keys, workflows, and duplicates", () => {
  const extra = (overrides) => ({ key: "b", name: "Extra", text: "#beau", ...overrides });
  for (const key of ["a", "e", "m", "n", "q", "r", "x", "bb", "1", "@", "", undefined]) {
    assert.match(issuesFor({ extras: [extra({ key })] })[0], /key must be one letter other than/, String(key));
  }
  for (const [row, message] of [
    [extra({ text: "#plan" }), /already part of Plan/],
    [extra({ text: "#epic" }), /#epic is a workflow/],
    [extra({ text: "#beau #grill" }), /must be one macro/],
    [extra({ text: "%auto" }), /must be one macro/],
    [extra({ text: "+garden" }), /can't name a project/],
    [extra({ text: "" }), /must be one macro/],
  ]) {
    const catalog = normalizeAgentRecipeCatalog({ extras: [row] });
    assert.equal(catalog.extras.length, 0);
    assert.match(catalog.issues[0], message);
  }
  const repeated = normalizeAgentRecipeCatalog({
    extras: [extra(), extra({ name: "Same key", text: "#grill" }), extra({ key: "c", name: "Same macro" })],
    models: ["opus", "opus", 5, "two words", "a,b", "opus."],
  });
  assert.equal(repeated.extras.length, 1);
  assert.deepEqual(repeated.models, ["opus"]);
  assert.match(repeated.issues[0], /already uses key b/);
  assert.match(repeated.issues[1], /already uses #beau/);
  assert.equal(repeated.issues.length, 7);
});

test("limits, defaults and unusable lists", () => {
  const rows = (count, build) => Array.from({ length: count }, (_item, index) => build(index));
  const many = normalizeAgentRecipeCatalog({
    recipes: rows(10, (i) => recipe({ id: `r${i}`, name: `R${i}`, text: `#r${i}` })),
    extras: rows(7, (i) => ({ key: "bcdfghi"[i], name: `E${i}`, text: `#e${i}` })),
  });
  assert.deepEqual([many.recipes.length, many.extras.length], [9, 6]);
  assert.deepEqual(many.issues, ["Recipe 10 (R9): only 9 fit", "Extra 7 (E6): only 6 fit"]);
  assert.equal(many.defaultId, "r0");

  const twoDefaults = normalizeAgentRecipeCatalog({
    recipes: [recipe({ id: "a", name: "A", text: "#a", default: true }), recipe({ id: "b", name: "B", text: "#b", default: true })],
  });
  assert.equal(twoDefaults.defaultId, "a");
  assert.equal(twoDefaults.recipes.length, 2);
  assert.match(twoDefaults.issues[0], /B can't be one too/);

  for (const recipes of [[], "plan", { plan: true }, [{ id: "x" }]]) {
    const catalog = normalizeAgentRecipeCatalog({ recipes });
    assert.deepEqual([catalog.recipes.length, catalog.defaultId], [0, null]);
  }
});

test("the shared config snapshot supplies the catalog and one copy per file", () => {
  const reader = (card, name) => ({
    configPath: `/tmp/agent-catalog-${name}.yml`,
    fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 9 }), readFileSync: () => "x" },
    parseYaml: () => ({ agent_card: card }),
  });
  const options = reader({ delegate: true, recipes: [PLAN] }, "one");
  const catalog = taskCardAgentRecipeCatalog(options);
  assert.deepEqual(catalog.recipes.map(({ id }) => id), ["plan"]);
  assert.equal(taskCardAgentRecipeCatalog(options), catalog);
  assert.equal(taskCardAgentRecipeCatalog(reader(undefined, "two")).defaultId, "do");
  const broken = { ...reader(null, "three"), parseYaml: () => { throw new Error("bad yaml"); } };
  assert.equal(taskCardAgentRecipeCatalog(broken).recipes.length, 3);
  assert.equal(taskCardAgentRecipeCatalog({ fsModule: null }).recipes.length, 3);
});

const TASK = "- [ ] #task Water the beds ^beds";
const target = { line: 1, rawLine: TASK };
const note = (...lines) => ["# Garden", TASK, ...lines, "- [ ] #task Next one", ""].join("\n");
const block = (opener, ...lines) => [`\t\`\`\`${opener}`, ...lines.map((line) => `\t${line}`), "\t```"];

test("the block writer adds, replaces and clears a fence", () => {
  const plain = note("\t- A note");
  const write = (contents, change) => taskCardAgentBlockWrite(contents, target, change);
  assert.deepEqual(write(plain, { text: "" }), { ok: true, updated: plain });
  assert.equal(write(plain, { text: "#beau #plan" }).updated, note(...block("sase", "#beau #plan"), "\t- A note"));
  assert.equal(write(plain, { text: "", machine: "apollo" }).updated, note(...block("sase @apollo"), "\t- A note"));

  const saved = note(...block("sase @apollo", "#plan"), "\t- A note");
  assert.equal(write(saved, { text: "#plan", machine: "apollo" }).updated, saved);
  assert.equal(write(saved, { text: "#plan", machine: "athena" }).updated, saved.replace("@apollo", "@athena"));
  assert.equal(write(saved, { text: "#plan" }).updated, saved.replace(" @apollo", ""));
  assert.equal(write(saved, { text: "", machine: "apollo" }).updated, note(...block("sase @apollo"), "\t- A note"));
  assert.equal(write(saved, { text: "" }).updated, plain);
  assert.equal(write(saved, { text: "#plan", machine: "not a name" }).ok, false);
});

test("an unchanged hand-typed fence keeps its bytes, and CRLF notes stay CRLF", () => {
  const typed = note("\t- ```sase", "\t  #plan  ", "\t  ```");
  assert.equal(taskCardAgentBlockWrite(typed, target, { text: "#plan  " }).updated, typed);
  const crlf = note("\t- A note").replace(/\n/g, "\r\n");
  const { updated } = taskCardAgentBlockWrite(crlf, target, { text: "#beau\r\nWorth it? #if_so_plan" });
  assert.equal(updated, note(...block("sase", "#beau", "Worth it? #if_so_plan"), "\t- A note").replace(/\n/g, "\r\n"));
});

test("Edit places the caret in the recipe, on a new line when it is empty", () => {
  const edit = (contents, change) => taskCardAgentBlockEdit(contents, target, change);
  const caret = { line: 3, ch: 1 };
  const plain = note();
  const saved = note(...block("sase", "#plan"));
  assert.deepEqual(edit(saved, { text: "#plan" }), { ok: true, updated: saved, cursor: caret });
  assert.deepEqual(edit(plain, { text: "#plan" }), { ok: true, updated: saved, cursor: caret });
  const empty = note(...block("sase @apollo", ""));
  for (const [contents, machine] of [[plain, "apollo"], [saved, "apollo"], [note(...block("sase @apollo")), "apollo"]]) {
    assert.deepEqual(edit(contents, { text: "", machine }), { ok: true, updated: empty, cursor: caret });
  }
  assert.deepEqual(edit(plain, {}), { ok: true, updated: note(...block("sase", "")), cursor: caret });
});

test("duplicate, malformed and stale blocks are refused untouched", () => {
  for (const contents of [
    note(...block("sase", "#plan"), ...block("sase", "#epic")),
    note("\t```sase", "\t#plan"),
    note(...block("sase now", "#plan")),
    note(...block("sase", "#plan")).replace(TASK, `${TASK} changed`),
  ]) {
    for (const run of [taskCardAgentBlockWrite, taskCardAgentBlockEdit]) {
      const result = run(contents, target, { text: "#epic", machine: "apollo" });
      assert.equal(result.ok, false);
      assert.ok(result.message);
      assert.equal(result.updated, undefined);
    }
  }
});
