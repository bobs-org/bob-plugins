// A question keeps its type in every link picker gesture (bob-cli-13r.1.8;
// bob-cli `docs/questions.md`): Enter, Alt+Enter, a new Pomodoro, MEET, and a
// routed inbox task. Runs against the real ledger-tools type API.
const assert = require("node:assert/strict");
const test = require("node:test");
const { themesWith } = require("./question-tasks-harness.cjs");
const {
  helpers, lastNotice, sourceForPomodoroLink, createTaskModeHarness, installMockInboxRoute,
} = require("./block-id-prompt-harness.cjs");

const NOTES = {
  "Tasks.md": { type: "[[area]]", task_type: "WRITE" },
  "asks.md": { type: "[[area]]", task_type: "QUESTION" },
  "Health.md": { type: "[[area]]", task_type: "BUILD" },
};
const QUESTION = "- [*] #task Pair it [type:: QUESTION] ^pair";

// Link the one task of `path` through the picker's commit, with the picker's
// own footer line for that row.
async function link({ line = QUESTION, path = "Tasks.md", entry = "BUILD", target = "existing", retype = false, tabPick, config, gate } = {}) {
  const themes = themesWith(NOTES, config);
  const h = createTaskModeHarness({
    taskContent: line,
    dailyContent: ["## Pomodoros", `- [ ] () — ${target === "new" ? "WRITE" : entry}`].join("\n"),
    taskPath: path,
  });
  h.plugin.app.plugins = { plugins: { "bob-ledger-tools": { api: { version: 3, caps: () => ({ exempt: ["PLAN"] }), planBudget: () => null, themes } } } };
  const source = sourceForPomodoroLink(h.editor, path, 0);
  if (gate) {
    installMockInboxRoute(h.plugin, [], {
      inboxPaths: [path],
      promptOutcome: gate,
      commitResult: { ok: true, name: gate.name, count: 1, notice: "", handledRefs: [], reason: null },
    });
    source.inboxRouteGate = gate;
  }
  const context = helpers.pomodoroLinkThemeTaskContext(source, line, themes);
  const shown = themes.suggestFor(context);
  const footer = helpers.describePomodoroThemeFooterPreview({
    rowName: entry, shown, tabPick, exemptKeys: ["PLAN"], themesApi: themes, planLanding: themes.planLanding,
  });
  source.pomodoroTarget = {
    ...(target === "new"
      ? { kind: "new", name: entry }
      : { kind: "existing", entryLine: 1, entryText: `- [ ] () — ${entry}`, title: entry }),
    themeIntent: { deliberate: true, retype, shown, ...(tabPick ? { tabPick } : {}) },
  };
  assert.equal(await h.plugin.applyPomodoroTaskLink(source, "pair", false), true);
  const day = h.writes.findLast((write) => write.path === "Daily.md").content;
  assert.match(day, /#\^pair\]\]/);
  return {
    footer,
    task: h.editor.getValue(),
    entry: day.split("\n").filter((row) => / — /.test(row)).map((row) => row.split(" — ")[1]),
    notice: lastNotice(),
  };
}

test("every way to link a question grows the name", async () => {
  for (const [why, options] of [
    ["Enter", {}],
    ["Alt+Enter", { retype: true }],
    ["Alt+Enter after Tab", { retype: true, tabPick: "build" }],
    ["a new Pomodoro", { target: "new" }],
    ["a new Pomodoro, Alt+Enter", { target: "new", retype: true }],
  ]) {
    const { footer, task, entry, notice } = await link(options);
    assert.equal(footer, "→ BUILD + QUESTION · keeps QUESTION", why);
    assert.equal(task, QUESTION, why);
    assert.ok(entry.includes("BUILD + QUESTION"), `${why}: ${entry}`);
    assert.match(notice, /merged QUESTION/, why);
  }
});

test("a composite entry offers a question no other type", async () => {
  const { footer, task, entry } = await link({ entry: "BUILD + FIX", retype: true, tabPick: "fix" });
  assert.equal(footer, "→ BUILD + FIX + QUESTION · keeps QUESTION");
  assert.equal(task, QUESTION);
  assert.deepEqual(entry, ["BUILD + FIX + QUESTION"]);
});

test("a question stays itself under MEET", async () => {
  for (const options of [{}, { retype: true }, { target: "new" }]) {
    const { footer, task, entry, notice } = await link({ entry: "MEET", ...options });
    assert.equal(footer, "→ MEET · stays QUESTION");
    assert.equal(task, QUESTION);
    assert.ok(entry.includes("MEET"));
    assert.match(notice, /stays QUESTION under MEET/);
  }
});

test("a routed question links under the type its move writes", async () => {
  const gate = { kind: "move", path: "Health.md", name: "Health" };
  const line = "- [*] #task Pair it ^pair";
  const question = await link({ line, path: "asks.md", retype: true, gate });
  assert.equal(question.footer, "→ BUILD + QUESTION · keeps QUESTION");
  assert.equal(question.task, line, "the move writes the type, not the link");
  assert.deepEqual(question.entry, ["BUILD + QUESTION"]);
  // An ordinary task takes the destination's type, which agrees with BUILD.
  const ordinary = await link({ line, path: "Tasks.md", retype: true, gate });
  assert.equal(ordinary.footer, "→ BUILD · keeps BUILD");
  assert.deepEqual(ordinary.entry, ["BUILD"]);
});

test("without a questions block Alt+Enter and a new Pomodoro retype as before", async () => {
  for (const options of [{ retype: true }, { target: "new" }]) {
    const { footer, task, entry } = await link({ ...options, config: {} });
    assert.match(footer, /⌥↵ retype to BUILD/);
    assert.equal(task, "- [*] #task Pair it [type:: BUILD] ^pair");
    assert.ok(entry.includes("BUILD"));
  }
});
