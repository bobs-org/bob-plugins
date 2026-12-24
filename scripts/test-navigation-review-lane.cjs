// REVIEW in navigation: the release, start, and pause notices count a returned
// `[/]` task in REVIEW instead of PENDING, and the Task Card's lane chip says
// so. Bob Ledger Tools owns the rule; `scripts/test-ledger-tools-review-lane.cjs`
// checks these helpers against its real API.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  notices,
  helpers,
  runCardAction,
  createLinkPickerHarness,
  createBulletPropertyPickerHarness,
} = require("./navigation-hotkeys-harness.cjs");

const BACK = "[[agents/2026/back|🤖 back]]";
const BUSY = "[[agents/2026/busy|🤖 busy]]";
const DAILY_PATH = "2026/20261007.md";
const tick = () => new Promise((resolve) => setImmediate(resolve));

// Ledger-tools as this lane sees it: `back` waits on Bryan, `busy` does not,
// and only a `[/]` line can be in REVIEW.
function ledger(overrides = {}) {
  const asked = [];
  const api = {
    version: 3,
    nextBudget: () => ({ count: 12, cap: 15, over: false }),
    pendingBudget: () => ({ count: 7, cap: 10, over: false }),
    reviewBudget: () => ({ count: 5, cap: 8, over: false }),
    isInReview: (task) => {
      asked.push(task);
      return /^\s*- \[\/\]/.test(task.originalMarkdown) && task.originalMarkdown.includes("|🤖 back]]");
    },
    ...overrides,
  };
  return { api, asked, plugins: { plugins: { "bob-ledger-tools": { api } } } };
}
// The same plugin before REVIEW existed.
const oldLedger = () => ledger({ isInReview: undefined, reviewBudget: undefined });

// Alt+N on the tasks of one note.
async function release(lines, plugins, options = {}) {
  notices.length = 0;
  const harness = createBulletPropertyPickerHarness({
    content: lines.join("\n"),
    file: { path: "work/Plan.md", basename: "Plan", extension: "md" },
    app: {
      plugins,
      vault: { getMarkdownFiles: () => [] },
      workspace: { getLeavesOfType: () => [] },
    },
  });
  const done = await harness.plugin.toggleTaskLane(harness.editor, {
    countExplicit: lines.length > 1,
    additionalTaskCount: lines.length - 1,
    summary: "",
    ...options,
  });
  assert.equal(done, true);
  return { notice: notices.at(-1), content: harness.editor.content };
}

test("releasing one returned task takes it from REVIEW, not PENDING", async () => {
  const { api, asked, plugins } = ledger();
  const { notice, content } = await release([`- [/] #task Back ${BACK} ^a1`], plugins);
  assert.equal(content, `- [ ] #task Back ${BACK} ^a1`);
  assert.equal(notice, "→ Ready · 1 task · NEXT 12/15 · REVIEW 4/8 · PENDING 7/10");
  assert.deepEqual(asked, [{ originalMarkdown: `- [/] #task Back ${BACK} ^a1`, path: "work/Plan.md" }]);
  assert.equal(api.isInReview({ originalMarkdown: content, path: "work/Plan.md" }), false);
});

test("a mixed release adjusts NEXT, REVIEW, and PENDING separately", async () => {
  const { plugins } = ledger();
  const { notice } = await release([
    `- [/] #task Back ${BACK} ^a1`,
    `- [/] #task Busy ${BUSY} ^b1`,
    "- [/] #task Mine ^c1",
    `- [*] #task Queued ${BACK} ^d1`,
  ], plugins);
  assert.equal(notice, "→ Ready · 4 tasks · NEXT 11/15 · REVIEW 4/8 · PENDING 5/10");
});

test("REVIEW is not mentioned when none of its tasks moved", async () => {
  const { plugins } = ledger();
  const { notice } = await release([`- [/] #task Busy ${BUSY} ^a1`], plugins);
  assert.equal(notice, "→ Ready · 1 task · NEXT 12/15 · PENDING 6/10");
  // A Ready task commits the batch, so the returned task stays where it is.
  const commit = await release(["- [ ] #task Ready ^a1", `- [/] #task Back ${BACK} ^b1`], plugins);
  assert.equal(commit.notice, "→ Next · 1 task · NEXT 13/15 · PENDING 7/10");
});

test("a REVIEW lane still over its limit points at the agent walk", async () => {
  const full = { reviewBudget: () => ({ count: 41, cap: 8, over: true }) };
  const line = [`- [/] #task Back ${BACK} ^a1`];
  assert.equal(
    (await release(line, ledger(full).plugins)).notice,
    "→ Ready · 1 task · NEXT 12/15 · REVIEW 40/8 · 🔴 · walk them with ]a · PENDING 7/10",
  );
  assert.equal(
    (await release(line, ledger({
      ...full,
      pendingBudget: () => ({ count: 18, cap: 13, over: true }),
    }).plugins)).notice,
    "→ Ready · 1 task · NEXT 12/15 · REVIEW 40/8 · 🔴 · walk them with ]a"
      + " · PENDING 18/13 · 🔴 · prune at the weekly review",
  );
});

test("an older or failing ledger-tools API leaves the notice as it was", async () => {
  const lines = [`- [/] #task Back ${BACK} ^a1`, "- [*] #task Queued ^b1"];
  const before = "→ Ready · 2 tasks · NEXT 11/15 · PENDING 6/10";
  assert.equal((await release(lines, oldLedger().plugins)).notice, before);
  const throws = () => { throw new Error("boom"); };
  assert.equal((await release(lines, ledger({ isInReview: throws }).plugins)).notice, before);
  assert.equal((await release(lines, { plugins: {} })).notice, "→ Ready · 2 tasks");
});

test("an unavailable REVIEW count is left out, never shown as 0", async () => {
  for (const reviewBudget of [() => ({ count: null, cap: 8, over: false }), () => null, undefined]) {
    const { plugins } = ledger({ reviewBudget });
    const { notice } = await release([`- [/] #task Back ${BACK} ^a1`], plugins);
    assert.equal(notice, "→ Ready · 1 task · NEXT 12/15 · PENDING 7/10");
  }
});

test("the lane is read with the counts, before the summary prompt and the write", async () => {
  let back = true;
  const { asked, plugins } = ledger();
  const { api } = plugins.plugins["bob-ledger-tools"];
  const isInReview = api.isInReview;
  api.isInReview = (task) => back && isInReview(task);
  const harness = createLinkPickerHarness({
    linkContent: `- [/] #task Back ${BACK} ^a1`,
    notes: {},
  });
  Object.assign(harness.plugin.app, { plugins });
  harness.plugin.requestLaneReleaseSummary = async () => {
    assert.equal(asked.length, 1);
    back = false;
    return { cancelled: false, summary: "" };
  };
  notices.length = 0;
  assert.equal(await harness.plugin.toggleTaskLane(harness.linkEditor), true);
  assert.equal(notices.at(-1), "→ Ready · 1 task · NEXT 12/15 · REVIEW 4/8 · PENDING 7/10");
});

function linkHarness(notes, linkContent, options = {}) {
  const harness = createLinkPickerHarness({ notes, linkContent, ...options });
  const side = ledger();
  harness.plugin.app.plugins = side.plugins;
  return { ...harness, asked: side.asked };
}

test("Task Links split a release across notes by each task's own note", async () => {
  notices.length = 0;
  const harness = linkHarness(
    { "Tasks.md": `- [/] #task Back ${BACK} ^a1`, "Other.md": `Intro\n- [/] #task Busy ${BUSY} ^b1` },
    "- [[Tasks#^a1]]\n- [[Other#^b1]]",
  );
  assert.equal(await harness.plugin.toggleTaskLane(harness.linkEditor, {
    countExplicit: true, additionalTaskCount: 1, summary: "",
  }), true);
  assert.equal(notices.at(-1), "→ Ready · 2 tasks · NEXT 12/15 · REVIEW 4/8 · PENDING 6/10");
  assert.deepEqual(harness.asked.map((task) => task.path), ["Tasks.md", "Other.md"]);
});

test("the Task Card's release row counts REVIEW for a task and for a Task Link", async () => {
  notices.length = 0;
  const single = linkHarness({}, `- [/] #task Back ${BACK} ^a1`);
  assert.equal(single.plugin.openBulletPropertyPicker(single.linkEditor, { config: single.config }), true);
  const card = single.plugin.activeBulletPropertyPicker;
  assert.equal(card.taskCardModel.header.lane, "REVIEW");
  assert.equal(await single.plugin.applyLaneToggleFromPicker(card), true);
  assert.equal(notices.at(-1), "→ Ready · 1 task · NEXT 12/15 · REVIEW 4/8 · PENDING 7/10");
  card.close();

  const linked = linkHarness({ "Tasks.md": `- [/] #task Back ${BACK} ^a1` }, "- [[Tasks#^a1]]");
  assert.equal(await linked.open(), true);
  const picker = linked.plugin.activeBulletPropertyPicker;
  assert.equal(picker.taskCardModel.header.lane, "REVIEW");
  await runCardAction(picker, "lane");
  assert.equal(picker.stage, "lane-release-reason");
  assert.equal(await linked.plugin.applyLaneToggleFromPicker(picker), true);
  assert.equal(notices.at(-1), "→ Ready · 1 task · NEXT 12/15 · REVIEW 4/8 · PENDING 7/10");
  picker.close();
});

// Alt+[ / Alt+] on Pomodoro Task Links.
function pomodoroLinks(tasks) {
  const lines = tasks.split("\n").map((line) => `\t- [[Tasks#${line.match(/\^\w+$/)[0]}]]`);
  const harness = linkHarness(
    { "Tasks.md": tasks },
    ["## Pomodoros", "- [ ] (**0940-1010**)", ...lines].join("\n"),
    { linkPath: DAILY_PATH, cursor: { line: 2, ch: 3 } },
  );
  notices.length = 0;
  const toggle = () => harness.plugin.toggleTaskLinkLane({
    editor: harness.linkEditor,
    view: { editor: harness.linkEditor, file: harness.files.get(DAILY_PATH) },
    countExplicit: lines.length > 1,
    additionalTaskCount: lines.length - 1,
  });
  return { ...harness, toggle };
}

test("starting a returned task counts it back into REVIEW", async () => {
  const one = pomodoroLinks(`- [*] #task Back ${BACK} ^a1`);
  assert.deepEqual(await one.toggle(), { ok: true, mode: "start", changed: 1 });
  assert.match(one.notes["Tasks.md"], /^- \[\/\]/);
  assert.ok(notices.at(-1).endsWith(" · REVIEW 6/8 · PENDING 7/10 · NEXT 11/15"), notices.at(-1));

  const mixed = pomodoroLinks([
    `- [*] #task Back ${BACK} ^a1`,
    `- [*] #task Busy ${BUSY} ^b1`,
    `- [/] #task Already ${BACK} ^c1`,
  ].join("\n"));
  assert.deepEqual(await mixed.toggle(), { ok: true, mode: "start", changed: 2 });
  assert.equal(notices.at(-1), "◐ In Progress · 2 tasks · REVIEW 6/8 · PENDING 8/10 · NEXT 10/15");
});

test("pausing a returned task takes it from REVIEW", async () => {
  const harness = pomodoroLinks([
    `- [/] #task Back ${BACK} ^a1`,
    "- [/] #task Mine ^b1",
    "- [/] #task Yours ^c1",
  ].join("\n"));
  const pending = harness.toggle();
  await tick();
  await tick();
  harness.plugin.taskLinkLanePrompt.submit();
  assert.deepEqual(await pending, { ok: true, mode: "pause", changed: 3 });
  assert.equal(notices.at(-1), "→ Next · 3 tasks · REVIEW 4/8 · PENDING 5/10 · NEXT 15/15");
});

test("start and pause without REVIEW keep counting PENDING", async () => {
  const harness = pomodoroLinks(`- [*] #task Back ${BACK} ^a1`);
  harness.plugin.app.plugins = oldLedger().plugins;
  assert.deepEqual(await harness.toggle(), { ok: true, mode: "start", changed: 1 });
  assert.ok(notices.at(-1).endsWith(" · PENDING 8/10 · NEXT 11/15"), notices.at(-1));
  assert.doesNotMatch(notices.at(-1), /REVIEW/);
});

function cardModel(lines, plugins, extra = {}) {
  return helpers.planTaskCard({
    config: helpers.validateBulletPropertyConfig({ properties: [{ name: "p", values: ["high"] }] }),
    content: lines.join("\n"),
    lineText: lines[0],
    cursorLine: 0,
    filePath: "work/Plan.md",
    propertyContext: { isObsidianTask: true },
    baseDate: new Date(2026, 9, 7),
    isInReview: helpers.getLedgerIsInReview({ plugins }),
    ...(lines.length > 1
      ? {
          taskSession: {
            valid: true,
            explicit: true,
            targets: lines.map((rawLine, line) => ({ line, rawLine })),
          },
        }
      : {}),
    ...extra,
  });
}

test("the Task Card's lane chip says REVIEW only for returned In Progress tasks", () => {
  const { asked, plugins } = ledger();
  const lane = (lines, side = plugins) => cardModel(lines, side).header.lane;
  const back = `- [/] #task Back ${BACK} ^a1`;
  assert.equal(lane([back]), "REVIEW");
  assert.deepEqual(asked, [{ originalMarkdown: back, path: "work/Plan.md" }]);
  assert.equal(lane([`- [/] #task Busy ${BUSY} ^a1`]), "PENDING");
  assert.equal(lane([`- [*] #task Back ${BACK} ^a1`]), "NEXT");
  assert.equal(lane([`- [ ] #task Back ${BACK} ^a1`]), "READY");
  assert.equal(lane([`- [?] #task Back ${BACK} ^a1`]), "BLOCKED");
  assert.equal(lane([back, `- [/] #task Too ${BACK} ^b1`]), "REVIEW");
  assert.equal(lane([back, "- [/] #task Mine ^b1"]), "mixed");
  assert.equal(lane([back], oldLedger().plugins), "PENDING");
  assert.equal(lane([back], { plugins: {} }), "PENDING");
});

test("the REVIEW chip has its own class, styled in the lane's blue", () => {
  const model = cardModel([`- [/] #task Back ${BACK} ^a1`], ledger().plugins);
  const spans = [];
  const element = () => ({
    createSpan(options = {}) { spans.push(options); return element(); },
    createDiv: element,
    createEl: element,
    addEventListener() {},
    setAttribute() {},
    addClass() {},
    appendChild() {},
    empty() {},
  });
  helpers.renderTaskCardView(element(), model, {});
  const chip = spans.find((options) => options.text === "REVIEW");
  assert.equal(chip.cls, "bob-task-card-chip is-lane-review");
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-navigation-hotkeys/styles.css"), "utf8");
  assert.match(css, /\.bob-task-card-chip\.is-lane-review \{[^}]*color: var\(--color-blue\);/);
});

test("a move counts for REVIEW only in the note and on the line that was asked about", () => {
  const { plugins } = ledger();
  const budgets = helpers.readLaneBudgets({ plugins }, [
    { path: "a.md", line: 1, rawLine: `- [/] #task Back ${BACK}` },
    { path: "b.md", line: 1, rawLine: `- [/] #task Busy ${BUSY}` },
  ]);
  const moves = [{ line: 1, fromStatus: "/", toStatus: " " }];
  assert.equal(helpers.countReviewLaneMoves(budgets, "a.md", moves), 1);
  assert.equal(helpers.countReviewLaneMoves(budgets, "b.md", moves), 0);
  assert.equal(helpers.countReviewLaneMoves(budgets, "a.md", [{ line: 2, fromStatus: "/" }]), 0);
  assert.equal(helpers.countReviewLaneMoves(null, "a.md", moves), 0);
  assert.deepEqual(helpers.readLaneBudgets({ plugins: oldLedger().plugins }, []), {
    next: { count: 12, cap: 15, over: false },
    pending: { count: 7, cap: 10, over: false },
  });
});
