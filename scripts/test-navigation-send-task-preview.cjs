// The strip under the rows of the Send task to… picker (252b): what it says for
// bob's recorded dry runs, when it asks bob, and when Enter can use its answer.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  FILED, bob, helpers, pressKey, scene, settle, tick, vault,
} = require("./send-task-picker-harness.cjs");

const rest = () => tick(helpers.SEND_TASK_PREVIEW_SETTLE_MS + 40).then(settle);
const NOODLE = ["- Try the noodle place", "- 2 notes copied"];
const CANCELLED = "The task here is cancelled and links to the note.";

// The strip for one recorded `bob task merge` run.
function stripFor(name, options = {}) {
  const report = bob.merges[name];
  const view = helpers.describeSendTaskPreview(
    report.ok ? { ok: true, report } : { ok: false, message: report.error.message }, options);
  return view.refusal
    ? [view.refusal]
    : [
      [view.title, view.heading].filter(Boolean).join(" › ") + (view.creates ? " (new)" : ""),
      ...view.bullets.flatMap((bullet) => [bullet.text, bullet.notes && `- ${bullet.notes}`]),
      ...view.effects.map(({ tone, text }) => (tone === "warning" ? `⚠ ${text}` : text)),
    ].filter(Boolean);
}

test("the strip gives the place, the bullets, and what else changes", () => {
  assert.deepEqual(stripFor("heading"), ["## iOS stuff (new)", ...NOODLE, CANCELLED]);
  assert.deepEqual(stripFor("plain"),
    ["📓 Ideas lab", ...NOODLE, CANCELLED, "1 checkbox becomes a plain bullet"]);
  assert.deepEqual(stripFor("prose", { level: 3 }),
    ["On disks › ### Fixes", ...NOODLE, CANCELLED, "1 checkbox becomes a plain bullet"]);
  const [place, bullet] = stripFor("record");
  assert.equal(place, "❓ How long will the disk last? › ## Notes");
  assert.match(bullet, /^- \*\d{4}-\d\d-\d\d \d\d:\d\d\* — Try the noodle place$/);
  assert.deepEqual(stripFor("reading"), ["## Ideas", "- Paper", "The task here stays open."]);
  assert.deepEqual(stripFor("several"), [
    "## Ideas", ...NOODLE, "- Paper",
    "1 task here is cancelled and links to its note.", "1 task here stays open.",
  ]);
});

test("the strip names what Enter will ask about, and why bob refuses", () => {
  assert.match(stripFor("waits").at(-1), /^⚠ “Wait for the disk” waited on “Buy a disk”/);
  assert.equal(stripFor("project").at(-1), "⚠ Cancels the project “Mend the fence”");
  assert.equal(
    stripFor("plain", { stops: [{ name: "sase-249", status: "running 12m" }] }).at(-1),
    "⚠ Stops 🤖 sase-249 · running 12m");
  assert.deepEqual(stripFor("refused"),
    ["“Wait for the disk” waits on ^waiting; merge into a task so it can wait there"]);
});

test("many tasks are cut short, and a task that is already there says so", () => {
  const [merge] = bob.merges.plain.merges;
  const many = helpers.describeSendTaskPreview({
    ok: true, report: { ...bob.merges.plain, merges: Array(6).fill(merge) },
  });
  assert.deepEqual([many.bullets.length, many.more], [4, 2]);
  assert.equal(many.effects[0].text, "6 tasks here are cancelled and link to their notes.");
  const { landing, ...there } = { ...merge, outcome: "unchanged" };
  assert.deepEqual(helpers.describeSendTaskPreview({
    ok: true,
    report: { merges: [there], planned_paths: [], summary: "Already merged into “Ideas”" },
  }).effects, [{ tone: "info", text: "Already merged into “Ideas”" }]);
});

test("the strip waits for the highlight to rest, and never saves a note", async () => {
  const world = scene({ preview: async () => ({ ok: true, report: bob.merges.plain }) });
  const ui = await world.open();
  // A move is done by the plugin, so there is nothing to ask bob.
  await rest();
  assert.deepEqual([ui.strip(), world.calls], [[], []]);
  for (const text of ["dev_i", "dev_id", "dev_ideas"]) await ui.type(text);
  assert.deepEqual(ui.strip(), ["Checking with bob…"]);
  assert.equal(ui.status(), "");
  assert.deepEqual(world.ran("preview"), []);
  await rest();
  assert.deepEqual(ui.strip(),
    ["📓 Ideas lab", ...NOODLE, CANCELLED, "1 checkbox becomes a plain bullet"]);
  assert.deepEqual(world.ran("preview").map((call) => call[2]), [{ note: "dev_ideas.md" }]);
  assert.deepEqual(world.ran("save"), []);
  // A row that opens a note files nothing yet.
  await ui.type("essay");
  assert.deepEqual(ui.strip(), []);
  // Bob's answer is kept while no note changes.
  await ui.type("dev_ideas");
  assert.equal(ui.strip()[0], "📓 Ideas lab");
  await rest();
  assert.equal(world.ran("preview").length, 1);
});

test("one dry run at a time: the last strip stays dimmed, and the newest row goes next", async () => {
  const waiting = [];
  const world = scene({ preview: () => new Promise((resolve) => waiting.push(resolve)) });
  const ui = await world.open();
  const answer = async (name) => {
    waiting.shift()({ ok: true, report: bob.merges[name] });
    await settle();
  };
  await ui.type("dev_ideas");
  await rest();
  await answer("plain");
  await ui.type("dev#");
  const first = "📓 Ideas lab";
  assert.deepEqual([ui.strip()[0], ui.dimmed()], [first, true]);
  await rest();
  assert.equal(waiting.length, 1);
  for (let step = 0; step < 3; step += 1) {
    await ui.key("ArrowDown");
    await rest();
  }
  // Three more rows, and still only the one run.
  assert.equal(waiting.length, 1);
  assert.deepEqual([ui.strip()[0], ui.dimmed()], [first, true]);
  // An answer for a row that is no longer highlighted is not shown.
  await answer("reading");
  assert.deepEqual([ui.strip()[0], ui.dimmed()], [first, true]);
  assert.equal(waiting.length, 1);
  await answer("heading");
  assert.deepEqual([ui.strip()[0], ui.dimmed()], ["## iOS stuff", false]);
  assert.deepEqual(world.ran("preview").map((call) => call[2].section),
    [undefined, '"Future Work"', '"API Design"']);
});

test("with an unsaved note the strip waits, and does not save it", async () => {
  const world = scene();
  const ui = await world.open();
  world.editor.content += "\nJust typed";
  await ui.type("dev_ideas");
  await rest();
  assert.deepEqual(ui.strip(), ["Waiting for your open notes to be saved…"]);
  assert.deepEqual(world.calls, []);
  // Obsidian's own save.
  world.change("dev.md", world.editor.getValue());
  await rest();
  assert.equal(world.ran("preview").length, 1);
  assert.equal(ui.strip()[0], "- Try the noodle place");
  assert.deepEqual(world.ran("save"), []);
});

test("Enter files from the strip's result without another check", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("travel#ideas");
  await rest();
  await ui.key("Enter");
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [1, 1]);
  assert.equal(world.disk.get("travel.md"), FILED["travel.md"]);
  assert.equal(world.listeners.size, 0);
});

test("a question comes at once from the strip's result", async () => {
  const world = scene({ agents: [{ task: "noodle", name: "sase-249", status: "running 12m" }] });
  const ui = await world.open();
  await ui.type("travel#ideas");
  await rest();
  assert.equal(ui.strip().at(-1), "⚠ Stops 🤖 sase-249 · running 12m");
  await ui.key("Enter");
  assert.equal(ui.status(), "Enter again to file: stops 🤖 sase-249 · running 12m");
  assert.equal(world.ran("preview").length, 1);
  await ui.key("Enter");
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [1, 1]);
});

test("after any note changes, the strip and Enter both check again", async () => {
  const world = scene({ report: { warnings: [{ message: "look" }] } });
  const ui = await world.open();
  await ui.type("travel#ideas");
  await rest();
  assert.equal(ui.dimmed(), false);
  world.change("sase.md", `${vault["sase.md"]}\nFrom the phone\n`);
  assert.equal(ui.dimmed(), true);
  await rest();
  assert.deepEqual([world.ran("preview").length, ui.dimmed()], [2, false]);
  world.change("sase.md", vault["sase.md"]);
  await ui.key("Enter");
  assert.equal(ui.status(), "Enter again to file: look");
  assert.equal(world.ran("preview").length, 3);
  // Unsaved text is not what the strip showed either.
  await ui.key("Escape");
  world.editor.content += "\nJust typed";
  await ui.key("Enter");
  assert.equal(ui.status(), "Enter again to file: look");
  assert.deepEqual([world.ran("preview").length, world.ran("save").length > 0], [4, true]);
});

test("Enter waits for the dry run that is under way instead of starting another", async () => {
  const waiting = [];
  const world = scene({ preview: (report) => new Promise((resolve) => {
    waiting.push(() => resolve({ ok: true, report }));
  }) });
  const ui = await world.open();
  await ui.type("travel#ideas");
  await rest();
  await ui.key("Enter");
  assert.equal(ui.status(), "Checking…");
  assert.deepEqual([waiting.length, ui.strip()], [1, []]);
  waiting.shift()();
  await settle();
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [1, 1]);
});

test("Esc while Enter checks brings the strip back", async () => {
  const waiting = [];
  const world = scene({ preview: (report) => new Promise((resolve) => {
    waiting.push(() => resolve({ ok: true, report }));
  }) });
  const ui = await world.open();
  await ui.type("travel#ideas");
  await ui.key("Enter");
  await ui.key("Escape");
  await rest();
  assert.deepEqual([waiting.length, ui.strip()], [1, ["Checking with bob…"]]);
  waiting.shift()();
  await settle();
  assert.equal(ui.strip()[0], "- Try the noodle place");
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [1, 0]);
});

test("another row after that Esc gets its strip once the check is over", async () => {
  const waiting = [];
  const world = scene({ preview: () => new Promise((resolve) => waiting.push(resolve)) });
  const ui = await world.open();
  await ui.type("dev_ideas");
  await ui.key("Enter");
  await ui.key("Escape");
  await ui.type("travel#ideas");
  await rest();
  assert.equal(waiting.length, 1);
  waiting.shift()({ ok: true, report: bob.merges.plain });
  await settle();
  assert.deepEqual([waiting.length, ui.strip()], [1, ["Checking with bob…"]]);
  waiting.shift()({ ok: true, report: bob.merges.reading });
  await settle();
  assert.equal(ui.strip()[0], "## Ideas");
});

test("a dry run that a changed note overtook is not shown", async () => {
  const waiting = [];
  const world = scene({ preview: () => new Promise((resolve) => waiting.push(resolve)) });
  const ui = await world.open();
  await ui.type("dev_ideas");
  await rest();
  world.change("sase.md", `${vault["sase.md"]}\nFrom the phone\n`);
  waiting.shift()({ ok: true, report: bob.merges.reading });
  await rest();
  assert.deepEqual([waiting.length, ui.strip()], [1, ["Checking with bob…"]]);
  waiting.shift()({ ok: true, report: bob.merges.plain });
  await settle();
  assert.equal(ui.strip()[0], "📓 Ideas lab");
});

test("a refusal shows before Enter, and Enter asks bob again", async () => {
  const world = scene({
    preview: async () => ({ ok: false, code: "merge_source_closed", message: "`dev:noodle` is closed" }),
  });
  const ui = await world.open();
  await ui.type("dev_ideas");
  await rest();
  assert.deepEqual(ui.strip(), ["dev:noodle is closed"]);
  await ui.key("Enter");
  // Said once, in the status line.
  assert.deepEqual([ui.status(), ui.strip()], ["dev:noodle is closed", []]);
  assert.deepEqual([world.ran("preview").length, world.ran("apply").length], [2, 0]);
});

test("closing the picker ends the wait, and an old bob is never asked", async () => {
  const world = scene();
  const ui = await world.open();
  await ui.type("dev_ideas");
  pressKey(ui.picker, "Escape", { target: ui.picker.inputEl });
  await rest();
  assert.deepEqual([world.calls, world.listeners.size], [[], 0]);
  const old = scene({ capability: { ok: false, message: "Update bob to file tasks as notes" } });
  const other = await old.open();
  await other.type("dev_ideas");
  await rest();
  assert.deepEqual([old.calls, other.strip()], [[], []]);
});
