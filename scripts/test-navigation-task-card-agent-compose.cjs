// The Agent composer's text rules: one table of common shapes, then
// properties over generated recipes.
const assert = require("node:assert/strict");
const test = require("node:test");
const { composeAgentRecipe, normalizeAgentRecipeCatalog, readAgentRecipe, scanAgentRecipe } =
  require("./navigation-pure-helpers.cjs");
const { createRandom, generateRecipe } = require("./agent-recipe-generator.cjs");

const SWARM = "#research_swarm(lead_model=@big,image=true,plan=true)";
const FIX = "Is this worth fixing? #if_so_plan";
const catalog = normalizeAgentRecipeCatalog({
  recipes: [
    { id: "do", name: "Do", mode: "direct" },
    { id: "plan", name: "Plan", text: "#plan", mode: "plan", default: true },
    { id: "research", name: "Research", text: SWARM, mode: "research", requires_plan: true },
    { id: "fix", name: "Fix", text: FIX, mode: "plan" },
  ],
  extras: [{ key: "b", name: "Beautiful", text: "#beau" }, { key: "g", name: "Grill", text: "#grill" }],
  models: ["opus", "@big"],
});
assert.deepEqual(catalog.issues, []);

const compose = (base, choices, rows = catalog, options) => composeAgentRecipe(base, choices, rows, options);
const applyEdits = (base, edits) => edits.reduceRight(
  (text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), base);

test("a new recipe reads model, extras in config order, workflow", () => {
  for (const [choices, expected] of [
    [{ workflow: "do" }, ""],
    [{ workflow: "plan" }, "#plan"],
    [{ workflow: "plan", extras: ["g", "b"], model: "opus" }, "%m:opus #beau #grill #plan"],
    [{ workflow: "research", extras: ["b"] }, `#beau ${SWARM}`],
    [{ workflow: "do", extras: ["b"] }, "#beau"],
    [{ workflow: "fix" }, FIX],
    [{ workflow: "fix", extras: ["g"], model: "opus" }, `%m:opus #grill\n${FIX}`],
  ]) {
    for (const blank of ["", "  "]) {
      if (expected || !blank) assert.equal(compose(blank, choices).text, expected);
    }
    assert.equal(readAgentRecipe(expected, catalog).plain, true, expected);
  }
  assert.equal(compose("", { workflow: "fix", model: "opus" }, catalog, { eol: "\r\n" }).text, `%m:opus\r\n${FIX}`);
});

test("the common saved shapes keep everything the choices do not own", () => {
  for (const [base, choices, expected] of [
    // Extras: before the marker, or at the end without one.
    ["%m:opus #plan", { extras: ["b", "g"] }, "%m:opus #beau #grill #plan"],
    ["#grill #plan", { extras: ["b", "g"] }, "#grill #beau #plan"],
    ["#beau #grill #plan", { extras: ["g"] }, "#grill #plan"],
    ["#plan #beau #grill", { extras: [] }, "#plan"],
    ["Mulch the beds", { extras: ["g"] }, "Mulch the beds #grill"],
    ["Mulch the beds #if_so_plan", { extras: ["g"] }, "Mulch the beds #grill #if_so_plan"],
    ["#beau\nMulch the beds", { extras: [] }, "Mulch the beds"],
    // Model: behind a leading project, or first.
    ["+garden #plan", { model: "opus" }, "+garden %m:opus #plan"],
    ["+garden\nMulch the beds", { model: "opus" }, "+garden %m:opus\nMulch the beds"],
    ["#plan %m:opus", { model: "@big" }, "#plan %m:@big"],
    ["#plan %m:opus", { model: null }, "#plan"],
    ["%model(opus) #plan", { model: null }, "#plan"],
    [FIX, { model: "opus" }, `%m:opus\n${FIX}`],
    ["```\n#plan\n```", { model: "opus" }, "%m:opus\n```\n#plan\n```"],
    // Workflow: the marker goes with its arguments, and prose stays. `::` stays
    // only for a workflow that takes text.
    ["+garden #beau #plan", { workflow: "research" }, `+garden #beau ${SWARM}`],
    ["#research_swarm(topic=\"beds (all)\",wait='a)b') #beau Mulch", { workflow: "plan" }, "#plan #beau Mulch"],
    ["#research_swarm(topic=[[ a ) b ]]) Mulch", { workflow: "do" }, "Mulch"],
    ["#plan:: Mulch the beds", { workflow: "research" }, `${SWARM}:: Mulch the beds`],
    ["#epic(size=2):: Mulch", { workflow: "plan", extras: ["b"] }, "#beau #plan Mulch"],
    ["#research_swarm(plan=true):: Mulch", { workflow: "plan" }, "#plan Mulch"],
    ["#research_swarm(plan=true):: Mulch", { workflow: "fix" }, `${FIX} Mulch`],
    ["#research_swarm(plan=true):: Mulch", { workflow: "do" }, "Mulch"],
    ["#research_swarm::\nMulch  the beds", { workflow: "plan" }, "#plan\nMulch  the beds"],
    ["#research_swarm::\r\n\r\nMulch", { workflow: "plan" }, "#plan\r\n\r\nMulch"],
    ["#plan: Mulch", { workflow: "do" }, "Mulch"],
    ["#plan:: Mulch", { workflow: "do" }, "Mulch"],
    ["#plan:: Mulch", { workflow: "do", extras: ["g"], model: "opus" }, "%m:opus Mulch #grill"],
    ["#plan: Mulch", { workflow: "research" }, `${SWARM}: Mulch`],
    ["#plan:: Mulch", { workflow: "plan" }, "#plan:: Mulch"],
    // Tokens behind the framing move with it, and may be all there was.
    ["#research_swarm:: %m:opus Mulch #beau it", { workflow: "plan", extras: ["g"], model: "@big" },
      "#grill #plan %m:@big Mulch it"],
    ["#research_swarm:: %m:opus #beau", { workflow: "plan", extras: [], model: null }, "#plan"],
    [`${FIX}: #beau`, { workflow: "plan", extras: [] }, "#plan"],
    // `#for` names the bead the task works on. It is nobody's choice, so it stays.
    ["#for(sase-lk, keep=true)\n#plan", { workflow: "research" }, `#for(sase-lk, keep=true)\n${SWARM}`],
    ["#for(sase-lk, keep=true)\n#plan", { workflow: "do" }, "#for(sase-lk, keep=true)"],
    ["#for(sase-lk, keep=true)\n#plan", { workflow: "fix", extras: ["b"], model: "opus" }, `%m:opus #for(sase-lk, keep=true)\n#beau\n${FIX}`],
    ["#plan #for:sase-lk", { workflow: "do", extras: ["g"] }, "#for:sase-lk #grill"],
    ["#for:sase-lk", { workflow: "plan" }, "#for:sase-lk #plan"],
    // Another macro keeps the text that belongs to it.
    ["#plan:: Mulch #other:: again", { workflow: "do" }, "Mulch #other:: again"],
    ["#tale Mulch", { workflow: "plan" }, "#plan Mulch"],
    // Extras and a model may sit in the workflow's own text.
    ["+garden #research_swarm(plan=true):: #beau Mulch", { extras: [] }, "+garden #research_swarm(plan=true):: Mulch"],
    ["#research_swarm(plan=true)::\n#beau %m:opus Mulch", { extras: [], model: "@big" },
      "#research_swarm(plan=true)::\n%m:@big Mulch"],
    ["#research_swarm(plan=true):: #beau Mulch", { extras: ["b", "g"], model: "opus" },
      "%m:opus #grill #research_swarm(plan=true):: #beau Mulch"],
    ["+garden", { workflow: "plan" }, "+garden #plan"],
    ["Mulch the beds", { workflow: "plan" }, "Mulch the beds #plan"],
    ["Mulch the beds", { workflow: "fix" }, `Mulch the beds\n${FIX}`],
    ["```\n#plan\n```", { workflow: "plan" }, "```\n#plan\n```\n#plan"],
    ["#planning #epic2 `#tale` foo#plan", { workflow: "plan" }, "#planning #epic2 `#tale` foo#plan #plan"],
    ["+garden  %dispatch:remote\r\n#tale\t%m:@big  ", { workflow: "research" }, `+garden  %dispatch:remote\r\n${SWARM}\t%m:@big  `],
    ["%e:local #research_swarm(gemini=true, plan=true):: Mulch", { workflow: "plan" }, "%e:local #plan Mulch"],
    ["+garden #tale\n  Focus {{ bead_id }}  ", { workflow: "plan" }, "+garden #plan\n  Focus {{ bead_id }}  "],
    ["#research_swarm(x=true):: Mulch", { workflow: "research" }, "#research_swarm(x=true):: Mulch"],
    ["##plan `#epic` {{ #tale }}", { workflow: "plan" }, "##plan `#epic` {{ #tale }} #plan"],
    ["Mulch #plan %q(2)", { workflow: "do" }, "Mulch %q(2)"],
    // Configured prose goes when it is there word for word.
    [`%m:opus #beau\n${FIX}`, { workflow: "plan" }, "%m:opus #beau #plan"],
    ["%m:opus #beau #plan", { workflow: "fix", extras: ["b", "g"] }, `%m:opus #beau #grill\n${FIX}`],
    ["Is this worth fixing? #grill #if_so_plan", { workflow: "plan" }, "#grill #plan"],
    ["Is that worth fixing? #if_so_plan", { workflow: "plan" }, "Is that worth fixing? #plan"],
    [`#beau\r\n${FIX}`, { workflow: "plan" }, "#beau #plan"],
  ]) {
    const result = compose(base, choices);
    assert.equal(result.text, expected, JSON.stringify([base, choices, result.message]));
    assert.equal(applyEdits(base, result.edits), expected);
  }
});

test("reading a recipe finds its workflow, extras, model and the rest", () => {
  const summary = (text, rows = catalog) => {
    const { choices, plain, locked } = readAgentRecipe(text, rows);
    return [choices.workflow, choices.extras.join(""), choices.model, plain, locked];
  };
  assert.deepEqual(summary(""), ["do", "", null, true, ""]);
  assert.deepEqual(summary("%m:opus #grill #beau #plan"), ["plan", "bg", "opus", true, ""]);
  assert.deepEqual(summary(`#beau\n${FIX}`), ["fix", "b", null, true, ""]);
  // Not plain: prose, a project, other arguments, or a model off the list.
  assert.deepEqual(summary("Mulch #plan"), ["plan", "", null, false, ""]);
  assert.deepEqual(summary("+garden #plan"), ["plan", "", null, false, ""]);
  assert.deepEqual(summary("#research_swarm Mulch"), ["research", "", null, false, ""]);
  assert.deepEqual(summary("#grill(models=x) #plan"), ["plan", "g", null, false, ""]);
  assert.deepEqual(summary("#research_swarm(plan=true):: #beau Mulch"), ["research", "b", null, false, ""]);
  assert.deepEqual(summary("%m:other #plan"), ["plan", "", "other", false, ""]);
  // Workflows outside the config are recognized, and absent Do means As written.
  assert.deepEqual(summary("#epic"), [null, "", null, false, ""]);
  assert.equal(readAgentRecipe("#epic", catalog).workflow.name, "epic");
  const noDo = normalizeAgentRecipeCatalog({ recipes: [{ id: "plan", name: "Plan", text: "#plan", mode: "plan" }] });
  assert.deepEqual(summary("", noDo), [null, "", null, false, ""]);
});

test("a recipe the composer cannot place safely is as written only", () => {
  for (const [base, reason] of [
    ["#plan then #epic", "Two workflows, #plan and #epic"],
    ["#plan and #plan", "#plan appears twice"],
    ["#beau #plan #beau", "#beau appears twice"],
    ["%m:opus %model:big #plan", "The model is set twice"],
    ["%m #plan", "The model has no name"],
    ["#plan\n---\n#plan", "Several prompts, split by ---"],
    ["#other(never #plan", "#other never closes"],
    ["Mulch\n```\n#plan", "A code block never closes"],
    ["{{ never #plan", "{{ never closes"],
    ["#other(\"use #plan\")", "#plan is inside other syntax"],
    ["%{a | %m:opus}", "%m is inside other syntax"],
    ["(#plan)", "#plan is tied to the text around it"],
    ["#plan.", "#plan is tied to the text around it"],
    ["#beau:: Mulch", "#beau is tied to the text around it"],
    ["#other:: Mulch #beau", "#beau is tied to the text around it"],
    ["#plan:: Mulch #other:: again #beau", "#beau is tied to the text around it"],
    ["#other:: Mulch #plan", "#plan is tied to the text around it"],
    ["{% if x %} #plan {% endif %}", "#plan is tied to the text around it"],
  ]) {
    const read = readAgentRecipe(base, catalog);
    assert.equal(read.locked, reason, base);
    assert.equal(read.plain, false);
    assert.deepEqual(compose(base, read.choices), { ok: true, text: base, edits: [], changed: false, message: "" });
    for (const choices of [{ workflow: "research" }, { model: "@big" }, { extras: read.choices.extras.length ? [] : ["g"] }]) {
      assert.deepEqual(compose(base, choices), { ok: false, text: base, edits: [], changed: false, message: reason });
    }
  }
  // A workflow that takes text needs a macro at its end to hold on to it.
  const tail = normalizeAgentRecipeCatalog({ recipes: [{ id: "tail", name: "Tail", text: "#other for the team", mode: "plan" }] });
  assert.match(compose("#plan:: Mulch", { workflow: "tail" }, tail).message, /text after #plan:: belongs to it/);
  assert.match(compose("#other:: Mulch", { workflow: "plan" }).message, /text after #other:: belongs to it/);
  for (const [base, choices] of [
    ["#plan:: #beau", { extras: [] }], ["#plan: #beau", { workflow: "research", extras: ["g"] }], ["#plan:: %m:opus", { model: null }],
  ]) assert.match(compose(base, choices).message, /#plan:: would have no text left/);
  for (const choices of [{ workflow: "nope" }, { extras: ["z"] }, { model: "two words" }]) {
    assert.equal(compose("#plan", choices).message, "That choice is not configured");
  }
});

// Tokens and words the choices do not own, in order. Framing goes with its
// token, because a new workflow may not take text.
function keptWords(text, owned) {
  const { tokens } = scanAgentRecipe(text);
  let rest = "";
  let at = 0;
  for (const token of tokens.filter(owned)) {
    rest += `${text.slice(at, token.start)} `;
    at = token.end + (token.framed ? /^::?/.exec(text.slice(token.end))[0].length : 0);
  }
  return (rest + text.slice(at)).split(/\s+/).filter(Boolean).join(" ");
}
const isOwned = (token) => (token.kind === "macro" && [...catalog.workflows, "beau", "grill"].includes(token.name)) ||
  (token.kind === "directive" && /^m(?:odel)?$/.test(token.name));

function checkCompose(base, choices) {
  const read = readAgentRecipe(base, catalog);
  const result = compose(base, choices);
  const context = JSON.stringify({ base, choices, text: result.text, message: result.message });
  assert.equal(applyEdits(base, result.edits), result.text, context);
  result.edits.forEach(({ from, to, insert }, index) => {
    assert.ok(from <= to && from >= (index ? result.edits[index - 1].to : 0), context);
    assert.notEqual(base.slice(from, to), insert, context);
  });
  if (!result.ok) {
    assert.deepEqual([result.text, result.edits], [base, []], context);
    assert.ok(result.message, context);
    return false;
  }
  const after = readAgentRecipe(result.text, catalog);
  const wanted = { ...read.choices, ...choices, workflow: choices.workflow || read.choices.workflow };
  assert.deepEqual({ ...after.choices, extras: [...after.choices.extras].sort() },
    { ...wanted, extras: [...wanted.extras].sort() }, context);
  if (!result.changed) return true;
  assert.equal(after.locked, "", context);
  assert.ok(after.scan.tokens.filter(({ kind, name }) => kind === "macro" && catalog.workflows.includes(name)).length <= 1);
  const isFramed = ({ workflow }) => Boolean(workflow && workflow.framed);
  const kept = after.choices.workflow === read.choices.workflow;
  const next = catalog.recipes.find(({ id }) => id === after.choices.workflow);
  assert.equal(isFramed(after), isFramed(read) && (kept || next.takesText), context);
  const projects = (scan) => scan.tokens.filter(({ kind }) => kind === "project").map(({ name }) => name).join();
  assert.equal(projects(after.scan), projects(read.scan), context);
  const own = "Is this worth fixing?";
  assert.equal(keptWords(result.text, isOwned).replace(own, "").replace(/\s+/g, " ").trim(),
    keptWords(base, isOwned).replace(own, "").replace(/\s+/g, " ").trim(), context);
  return true;
}

function randomChoices(random) {
  const choices = {};
  if (random.chance(0.7)) choices.workflow = random.pick(["do", "plan", "research", "fix", null]);
  if (random.chance(0.6)) choices.extras = random.pick([[], ["b"], ["g"], ["b", "g"], ["g", "b"]]);
  if (random.chance(0.5)) choices.model = random.pick([null, "opus", "@big"]);
  return choices;
}

test("generated recipes: unchanged choices return the same bytes, and changes say exactly what was chosen", () => {
  const random = createRandom(20261226);
  let composed = 0;
  let refused = 0;
  for (let round = 0; round < 4000; round += 1) {
    const base = generateRecipe(random);
    const read = readAgentRecipe(base, catalog);
    assert.equal(read.locked, "", base);
    assert.deepEqual(compose(base, read.choices), { ok: true, text: base, edits: [], changed: false, message: "" });
    assert.deepEqual(compose(base, {}), { ok: true, text: base, edits: [], changed: false, message: "" });
    if (checkCompose(base, randomChoices(random))) composed += 1;
    else refused += 1;
  }
  // Ordinary syntax is never refused.
  assert.deepEqual([composed, refused], [4000, 0]);
});

test("generated hard recipes: a change is either right or refused with a reason", () => {
  const random = createRandom(17);
  let composed = 0;
  for (let round = 0; round < 4000; round += 1) {
    const base = generateRecipe(random, { hard: true });
    const { choices } = readAgentRecipe(base, catalog);
    assert.equal(compose(base, choices).text, base);
    if (checkCompose(base, randomChoices(random))) composed += 1;
  }
  assert.ok(composed > 400, String(composed));
});

test("generated recipes: toggling away and back restores the saved text", () => {
  const random = createRandom(5);
  for (let round = 0; round < 1500; round += 1) {
    const base = generateRecipe(random, { hard: round % 3 === 0 });
    const { choices } = readAgentRecipe(base, catalog);
    compose(base, randomChoices(random));
    assert.equal(compose(base, { ...choices, extras: [...choices.extras].reverse() }).text, base);
  }
});
