// The marks of a task whose agent waits for another task: the chip and the
// capsule's sentence on the waiting task, the count on the other one, in both
// views, plus `api.agentWaits`. The verdicts themselves are pinned by
// `test-ledger-tools-agent-waits-vectors.cjs`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { RELATIONS, agentNote, helpers: h, makeWaitsEnv, writeConfig } = require("./agent-waits-harness.cjs");

const K1 = "agents/2026/k1.md";
const LINKS = "\t- 🪢 **LINKS:** starts after ";
const WAITING = `- [ ] #task Write the docs #agent ^b\n${LINKS}[[plan#^a]]\n`;
const TARGET = "- [/] #task Fix the parser [[agents/2026/k1|🤖 k1]] ^a\n";
const pair = (state = "running", extra = {}) => ({
  "work.md": WAITING, "plan.md": TARGET, [K1]: agentNote(state, extra),
});
const texts = (marks) => marks.map(([, text, tone]) => [text, tone]);
const shown = (page) => page.marks().map((mark) => [
  mark.previousSibling && mark.previousSibling.textContent, mark.textContent, mark.getAttribute("data-bob-agent-wait-tone"),
]);

test("each end of a wait says so, right after the capsule and right after the agent's chip", async () => {
  const env = await makeWaitsEnv(pair());
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  assert.deepEqual(work.marks(), [[" #agent", "⧗ after “Fix the parser”", "pending"]]);
  assert.deepEqual(plan.marks(), [["🤖 k1]]", "↳ 1 agent next", "pending"]]);
  assert.deepEqual(work.sentences(), ["Will run on athena (default machine) after “Fix the parser” lands"]);
  const [chip] = work.models();
  const [mark] = plan.models();
  assert.equal(
    chip.tooltip,
    "Waits for “Fix the parser”\nIts agent is still working\nStarts when its agent is done, or when you check it off\nClick to open it",
  );
  assert.equal(mark.tooltip, "1 agent starts after this lands\nWrite the docs\nClick to open it");
  // The count stands behind the TODO pill and the agent's own chip.
  const sides = [];
  for (const pane of [work, plan]) {
    pane.set().between(0, pane.view.state.doc.length, (_from, _to, value) => { sides.push(value.spec.side); });
  }
  assert.ok(sides[1] > h.AGENT_CHIP_SIDE, String(sides));
});

test("without an agent link the count stands where the title ends", async () => {
  const env = await makeWaitsEnv({ "work.md": WAITING, "plan.md": "- [ ] #task Fix the parser #chore [p::1] ^a\n" });
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  assert.deepEqual(plan.marks(), [[" parser", "↳ 1 agent next", "pending"]]);
  assert.deepEqual(texts(work.marks()), [["⧗ after “Fix the parser” · not started", "pending"]]);
});

test("a run that stops short turns both amber, a redo waits again, and landed work clears both", async () => {
  const env = await makeWaitsEnv(pair());
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  const pages = [env.page("work.md").render(), env.page("plan.md").render()];
  const both = () => [work, plan].map((pane) => pane.marks().map(([, text, tone]) => `${text} (${tone})`)[0] || null);
  const reading = () => pages.map((page) => page.marks().map((mark) => mark.textContent)[0] || null);
  const chip = "after “Fix the parser”";
  for (const [state, extra, wait, next, tone] of [
    ["needs_you", {}, `⧗ ${chip} · needs you`, "↳ 1 agent waits", "amber"],
    ["running", {}, `⧗ ${chip}`, "↳ 1 agent next", "pending"],
    ["failed", {}, `⧗ ${chip} · needs you`, "↳ 1 agent waits", "amber"],
    ["failed", { change_request: "r2" }, `⧗ ${chip}`, "↳ 1 agent next", "pending"],
    ["review", { outcome: "partial" }, `⧗ ${chip} · needs you`, "↳ 1 agent waits", "amber"],
    ["dropped", {}, `⧗ ${chip} · not started`, "↳ 1 agent next", "pending"],
    ["review_thin", { outcome: "done" }, null, null, ""],
  ]) {
    env.vault.save(K1, agentNote(state, extra));
    await env.settle();
    assert.deepEqual(both(), wait ? [`${wait} (${tone})`, `${next} (${tone})`] : [null, null], state);
    assert.deepEqual(reading(), wait ? [wait.slice(2), next] : [null, null], `${state} in Reading view`);
    assert.deepEqual(work.sentences(), [
      `Will run on athena (default machine)${wait ? " after “Fix the parser” lands" : ""}`,
    ], state);
    assert.deepEqual(env.repaints(), { links: 1, capsules: 1 }, state);
  }
});

test("the target's line, the waiting task's link and its tag each repaint both ends", async () => {
  const env = await makeWaitsEnv(pair("failed"));
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  const pages = [env.page("work.md").render(), env.page("plan.md").render()];
  const count = () => [work.marks().length, plan.marks().length, ...pages.map((page) => page.marks().length)];
  assert.deepEqual(count(), [1, 1, 1, 1]);
  env.vault.save("plan.md", TARGET.replace("[/]", "[x]"));
  await env.settle();
  assert.deepEqual(count().filter(Boolean), [], "checked off");
  env.vault.save("plan.md", TARGET.replace("[/]", "[-]"));
  await env.settle();
  assert.deepEqual(texts(work.marks()), [["⧗ after “Fix the parser” · can't start", "amber"]]);
  assert.deepEqual(plan.marks(), [["🤖 k1]]", "↳ 1 agent waits", "amber"]]);
  assert.equal(work.models()[0].tooltip, "Waits for “Fix the parser”\nIt was canceled\nClick to open it");
  env.vault.save("plan.md", TARGET.replace("Fix the parser", "Fix the lexer"));
  await env.settle();
  assert.deepEqual(texts(work.marks()), [["⧗ after “Fix the lexer” · needs you", "amber"]]);

  // The other end: the row that holds the task, then its tag.
  for (const [name, text] of [["link", WAITING.replace("starts after", "relates to")], ["tag", WAITING.replace(" #agent", "")]]) {
    env.vault.save("work.md", WAITING);
    await env.settle();
    assert.equal(plan.marks().length, 1, name);
    assert.equal(pages[1].marks().length, 1, name);
    env.vault.save("work.md", text);
    await env.settle();
    assert.equal(plan.marks().length, 0, name);
    assert.equal(pages[1].marks().length, 0, name);
  }
});

test("unsaved edits show at once on the chip and after a moment on the count", async () => {
  const both = `${TARGET}${WAITING.replace("[[plan#^a]]", "[[#^a]]")}`;
  const env = await makeWaitsEnv({ "note.md": both, [K1]: agentNote("failed") });
  const pane = env.pane("note.md").focus();
  await env.settle();
  assert.deepEqual(texts(pane.marks()), [["↳ 1 agent waits", "amber"], ["⧗ after “Fix the parser” · needs you", "amber"]]);
  pane.edit("[/]", "[x]");
  assert.deepEqual(texts(pane.marks()), [["↳ 1 agent waits", "amber"]], "the chip reads the editor");
  assert.deepEqual(pane.sentences(), ["Will run on athena (default machine)"]);
  await env.settle();
  assert.deepEqual(pane.marks(), []);
  pane.edit("[x]", "[/]");
  pane.edit("starts after", "Starts  After:");
  await env.settle();
  assert.equal(pane.marks().length, 2, "a label is read as bob reads it");
  pane.edit("\n- [ ] #task Write", "\nA new line above\n- [ ] #task Write");
  await env.settle();
  assert.equal(pane.marks().length, 2);
});

test("several targets name the most urgent one, and several agents count", async () => {
  const env = await makeWaitsEnv({
    "work.md": [
      `- [?] #task One #agent ^one\n${LINKS}[[plan#^a]] • starts after [[plan#^c]] • starts after [[plan#^d]]`,
      `- [ ] #task Two #agent\n${LINKS}[[plan#^c]]`,
      `- [ ] #task Three #agent\n${LINKS}[[plan#^c]]`,
      `- [x] #task Four #agent\n${LINKS}[[plan#^c]]`,
      `- [ ] #task Five\n${LINKS}[[plan#^c]]`,
      `- [ ] #task Six #agent ^six\n${LINKS}[[plan#^c]]`,
      `- [ ] #task Seven #agent ^seven\n${LINKS}[[gone#^z]]`,
    ].join("\n"),
    "plan.md": [TARGET.trimEnd(), "- [ ] #task Build it ^c", "\t- 🪢 **LINKED FROM:** [[work#^one]] (starts after)", "- [x] #task Done ^d", ""].join("\n"),
    [K1]: agentNote("running"),
  });
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  const tail = ["⧗ after “Build it” · not started", "pending"];
  assert.deepEqual(texts(work.marks()), [
    ["⧗ after “Build it” +1 · not started", "pending"], tail, tail, tail, ["⧗ after “gone#^z” · can't start", "amber"],
  ]);
  assert.equal(work.sentences()[0], "Will run on athena (default machine) once unblocked and “Build it” and 1 more land");
  assert.deepEqual(texts(plan.marks()), [["↳ 1 agent next", "pending"], ["↳ 4 agents next", "pending"]]);
  const [first] = work.models();
  assert.equal(first.tooltip, [
    "Waits for 2 tasks", "“Build it”: no agent works on it", "“Fix the parser”: its agent is still working",
    "Starts once each is done or checked off", "Click to open “Build it”",
  ].join("\n"));
  const lost = work.models().at(-1);
  assert.deepEqual([lost.tooltip, lost.opens], ["Waits for “gone#^z”\nIt can't be found", null]);
  assert.equal(plan.models()[1].tooltip, "4 agents start after this lands\nOne\nTwo\nThree\n+1 more\nClick to show the links");

  // Reading view tells two tasks without an ID apart by their text.
  const pages = [env.page("work.md").render(), env.page("plan.md").render()];
  assert.equal(pages[0].marks().length, 5);
  assert.deepEqual(pages[1].marks().map((mark) => mark.textContent), ["↳ 1 agent next", "↳ 4 agents next"]);
});

test("the waiting chip tooltip says what will start the agent, unless a wait is refused", () => {
  const wait = (reason, title = "Fix the parser", locator = "plan.md#^a") => ({
    label: "starts after", state: h.AGENT_WAIT_REASONS[reason][0], reason, locator, title, through: [],
  });
  assert.equal(h.agentWaitChipModel([wait("no_agent")]).tooltip, [
    "Waits for “Fix the parser”",
    "No agent works on it",
    "Starts when you check it off, or when an agent finishes it",
    "Click to open it",
  ].join("\n"));
  assert.equal(h.agentWaitChipModel([wait("agent_failed")]).tooltip, [
    "Waits for “Fix the parser”",
    "Its agent failed",
    "Check it off to start this agent anyway",
    "Click to open it",
  ].join("\n"));
  assert.equal(h.agentWaitChipModel([wait("agent_partial")]).tooltip, [
    "Waits for “Fix the parser”",
    "Its agent did only part of it",
    "Check it off to start this agent anyway",
    "Click to open it",
  ].join("\n"));
  // One unfinished plus one finished still uses the single unfinished reason's line.
  assert.equal(h.agentWaitChipModel([wait("task_done", "Done", "plan.md#^d"), wait("agent_asks")]).tooltip, [
    "Waits for “Fix the parser”",
    "Its agent has a question",
    "Starts when its agent is done, or when you check it off",
    "Click to open it",
  ].join("\n"));
  // Several unfinished waits omit the starts line when any one of them is refused.
  assert.equal(h.agentWaitChipModel([wait("agent_active"), wait("target_canceled", "Old way", "plan.md#^old")]).tooltip, [
    "Waits for 2 tasks",
    "“Old way”: it was canceled",
    "“Fix the parser”: its agent is still working",
    "Click to open “Old way”",
  ].join("\n"));
  // More than three unfinished waits still show the starts line after `+N more` and before Click.
  assert.equal(h.agentWaitChipModel([
    wait("agent_failed", "One", "plan.md#^1"),
    wait("no_agent", "Two", "plan.md#^2"),
    wait("agent_active", "Three", "plan.md#^3"),
    wait("agent_requested", "Four", "plan.md#^4"),
  ]).tooltip, [
    "Waits for 4 tasks",
    "“One”: its agent failed",
    "“Two”: no agent works on it",
    "“Three”: its agent is still working",
    "+1 more",
    "Starts once each is done or checked off",
    "Click to open “One”",
  ].join("\n"));
});

test("nothing is drawn or read while no label holds an agent, and a new setting shows within a minute", async () => {
  const none = { ...RELATIONS, agent_wait_labels: [] };
  for (const relations of [none, null, { ...RELATIONS, agent_wait_labels: "starts after" }, "{ broken"]) {
    const env = await makeWaitsEnv(pair(), { relations });
    let looked = 0;
    const { agentWaitsNote } = env.plugin;
    env.plugin.agentWaitsNote = function counted(...args) { looked += 1; return agentWaitsNote.apply(this, args); };
    const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
    const pages = [env.page("work.md").render(), env.page("plan.md").render()];
    env.vault.save(K1, agentNote("failed"));
    work.edit("docs", "guide");
    await env.settle();
    assert.deepEqual([work, plan].flatMap((pane) => pane.marks()), []);
    assert.deepEqual(pages.flatMap((page) => page.marks()), []);
    assert.deepEqual(work.sentences(), ["Will run on athena (default machine)"]);
    assert.equal(looked, 0);
    assert.deepEqual(env.repaints(), { links: 0, capsules: 0 });

    writeConfig({ ...RELATIONS, merge_labels: ["duplicate of", "same as"] });
    env.tick("agent-waits");
    assert.equal(work.marks().length + plan.marks().length, 2);
    assert.deepEqual(pages.map((page) => page.marks().length), [1, 1]);
    assert.match(work.sentences()[0], /lands$/);
    writeConfig(none);
    env.tick("agent-waits");
    assert.equal(work.marks().length + plan.marks().length, 0);
    assert.deepEqual(pages.map((page) => page.marks().length), [0, 0]);
    assert.deepEqual(work.sentences(), ["Will run on athena (default machine)"]);
  }
});

test("an answer that needs an unread note shows once the note is read", async () => {
  const env = await makeWaitsEnv({
    "work.md": WAITING, "plan.md": "- [ ] #task Fix the parser ^a\n\t- ⛓️ **DEPENDS ON:** [[deep#^d]]\n", "deep.md": "- [ ] #task Deep ^d\n",
  });
  assert.ok(env.vault.reads.includes("deep.md"), "a loop could run through it");
  assert.equal(env.pane("work.md").marks().length, 1);
});

test("the rendered marks stand after the tag and after the agent's chip, once", async () => {
  const env = await makeWaitsEnv({ ...pair(), "plan.md": TARGET + "- [ ] #task Plain ^p\n" });
  const work = env.page("work.md").render();
  const plan = env.page("plan.md").render();
  assert.deepEqual(shown(work), [["#agent", "after “Fix the parser”", "pending"]]);
  assert.deepEqual(shown(plan), [["● Running on athena · 1h", "↳ 1 agent next", "pending"]]);
  const capsule = work.root.querySelectorAll("a.tag").find((tag) => tag.textContent === "#agent");
  assert.match(capsule.getAttribute("title"), /after “Fix the parser” lands/);
  const [chip] = work.marks();
  assert.equal(chip.childNodes[0].getAttribute("aria-hidden"), "true", "the hourglass is a picture");
  assert.equal(chip.getAttribute("contenteditable"), "false");
  work.render();
  plan.render();
  env.plugin.refreshAgentWaitMarks();
  env.plugin.refreshAgentChips();
  assert.deepEqual([work.marks().length, plan.marks().length], [1, 1]);
  assert.equal(plan.root.querySelectorAll(".bob-agent-chip").length, 1, "the chip is found again beside its link");
  assert.equal(work.marks()[0], chip, "an unchanged mark stays where it is");
});

test("a rendered row keeps its marks right when Obsidian no longer knows its place", async () => {
  const env = await makeWaitsEnv(pair());
  const plan = env.page("plan.md").render();
  plan.ctx.getSectionInfo = () => null;
  env.vault.save(K1, agentNote("failed"));
  await env.settle();
  assert.deepEqual(plan.marks().map((mark) => mark.textContent), ["↳ 1 agent waits"]);
  plan.unload();
  env.vault.save(K1, agentNote("running"));
  await env.settle();
  assert.deepEqual(plan.marks().map((mark) => mark.textContent), ["↳ 1 agent waits"], "a closed page is left alone");
});

test("a click opens the other task, or the row that lists several", async () => {
  const env = await makeWaitsEnv({
    "work.md": `${WAITING}- [ ] #task Release it #agent\n${LINKS}[[plan#^c]]\n${WAITING.replace("^b", "^e").replace("#^a", "#^c")}`,
    "plan.md": `${TARGET}- [ ] #task Build it ^c\n\t- 🪢 **LINKED FROM:** [[work#^e]] (starts after)\n`,
    [K1]: agentNote("running"),
  });
  const { opened } = env.vault;
  const page = env.page("work.md").render();
  const [chip] = page.marks();
  assert.deepEqual([chip.getAttribute("role"), chip.getAttribute("tabindex")], ["link", "0"]);
  let stopped = 0;
  chip.fire("mousedown", { preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1, "a press keeps the caret");
  chip.click({ type: "click", button: 0 });
  chip.click({ type: "click", button: 0, ctrlKey: true });
  chip.fire("keydown", { type: "keydown", key: "Enter" });
  chip.fire("keydown", { type: "keydown", key: " " });
  chip.fire("keydown", { type: "keydown", key: "a" });
  chip.click({ type: "click", button: 2 });
  assert.deepEqual(opened.splice(0), [
    ["plan#^a", "work.md", false, undefined], ["plan#^a", "work.md", "tab", undefined],
    ["plan#^a", "work.md", false, undefined], ["plan#^a", "work.md", false, undefined],
  ]);
  const [one, two] = env.page("plan.md").render().marks();
  one.click({ type: "click", button: 0 });
  two.click({ type: "click", button: 0 });
  assert.deepEqual(opened.splice(0), [
    ["work#^b", "plan.md", false, undefined], ["plan", "plan.md", false, { eState: { line: 2 } }],
  ]);

  // One waiting task without an ID opens by line; without a LINKED FROM row,
  // several lead back to the task itself.
  env.vault.save("plan.md", `${TARGET}- [ ] #task Build it ^c\n`);
  await env.settle();
  env.page("plan.md").render().marks()[1].click({ type: "click", button: 0 });
  env.vault.save("work.md", `- [ ] #task Release it #agent\n${LINKS}[[plan#^c]]\n`);
  await env.settle();
  env.page("plan.md").render().marks()[0].click({ type: "click", button: 0 });
  assert.deepEqual(opened.splice(0), [
    ["plan#^c", "plan.md", false, undefined], ["work", "plan.md", false, { eState: { line: 0 } }],
  ]);

  env.vault.save("work.md", WAITING.replace("plan#^a", "gone#^a"));
  await env.settle();
  const lost = env.page("work.md").render().marks()[0];
  assert.deepEqual([lost.getAttribute("role"), lost.getAttribute("tabindex")], ["img", null]);
  lost.click({ type: "click", button: 0 });
  assert.deepEqual(opened, []);
});

test("Toggle agent chips hides and brings back both marks", async () => {
  const env = await makeWaitsEnv(pair());
  const [work, plan] = [env.pane("work.md"), env.pane("plan.md")];
  const pages = [env.page("work.md").render(), env.page("plan.md").render()];
  const count = () => [work.marks().length, plan.marks().length, ...pages.map((page) => page.marks().length)];
  env.plugin.toggleAgentChips();
  assert.deepEqual(count(), [0, 0, 0, 0]);
  assert.match(work.sentences()[0], /lands$/, "the capsule keeps its sentence");
  env.plugin.toggleAgentChips();
  assert.deepEqual(count(), [1, 1, 1, 1]);
  env.plugin.teardownAgentWaitMarks();
  assert.deepEqual(count().slice(2), [0, 0], "an unloaded plugin leaves no mark in Reading view");
});

test("a waiting task never counts as needing Bryan, but the task it waits for does", async () => {
  const env = await makeWaitsEnv(pair("failed"));
  const rows = [WAITING, TARGET].map((text, at) => ({
    path: ["work.md", "plan.md"][at], lineNumber: 0, originalMarkdown: text.split("\n")[0], tags: ["#task"],
    status: { symbol: text[3], type: text[3] === "/" ? "IN_PROGRESS" : "TODO" }, description: "", isBlocked: () => false,
  }));
  const queue = h.agentWalkQueueFromTasks(rows, (linkPath) => env.plugin.agentWalkFacts(linkPath, null), {
    folder: "agents", hasRootNote: () => false, now: new Date("2026-12-15T09:00:00Z"),
  });
  assert.deepEqual(queue.entries.map((entry) => entry.path), ["plan.md"]);
});

// --- api.agentWaits v2 -------------------------------------------------------------

test("the API answers for a task before and after it is tagged", async () => {
  const env = await makeWaitsEnv({ ...pair(), "work.md": WAITING.replace(" #agent", "") });
  const api = env.plugin.agentWaitsApi();
  assert.equal(api.version, 2);
  assert.deepEqual([...api.labels()], ["starts after"]);
  const task = { path: "work.md", text: "- [ ] #task Write the docs ^b" };
  const answer = api.forTask(task);
  assert.deepEqual([answer.ready, answer.chip.text], [false, "⧗ after “Fix the parser”"]);
  assert.deepEqual({ ...answer.waits[0], through: [] }, {
    label: "starts after", state: "waiting", reason: "agent_active", words: "Its agent is still working", working: "running 1h",
    locator: "plan.md#^a", title: "Fix the parser", through: [], path: "plan.md", blockId: "a", text: TARGET.trimEnd(),
  });
  assert.deepEqual(api.waitingOn({ path: "plan.md", blockId: "a" }), [], "an untagged task has no agent to hold");
  let heard = 0;
  const stop = api.subscribe(() => { heard += 1; });
  env.vault.save(K1, agentNote("review", { outcome: "done" }));
  await env.settle();
  assert.deepEqual([api.forTask(task).ready, api.forTask(task).chip], [true, null]);
  env.vault.save("work.md", WAITING);
  env.vault.save(K1, agentNote("running"));
  await env.settle();
  assert.ok(heard > 0);
  stop();
  const before = heard;
  env.vault.save(K1, agentNote("failed"));
  await env.settle();
  assert.equal(heard, before);
  assert.equal(api.forTask({ path: "work.md", text: "- [ ] #task Nobody" }), null);
  assert.equal(api.forTask(null), null);
  assert.deepEqual(api.forTask({ path: "plan.md", blockId: "a" }), { ready: true, chip: null, waits: [] });
});

test("the API names the agents that checking a task off would start", async () => {
  const env = await makeWaitsEnv({
    ...pair("failed"),
    "work.md": [
      WAITING.trimEnd(), WAITING.replace("[ ]", "[?]").replace("docs", "guide").replace("^b", "^q").trimEnd(),
      `- [ ] #task Ship #agent\n${LINKS}[[plan#^a]] • starts after [[plan#^c]]`, "",
    ].join("\n"),
    "plan.md": `${TARGET}- [ ] #task Build it ^c\n`,
  });
  const api = env.plugin.agentWaitsApi();
  const on = (blockId) => api.waitingOn({ path: "plan.md", blockId }).map(({ title, blockId: id, line, state, startsNext }) =>
    [title, id, line, state, startsNext]);
  assert.deepEqual(on("a"), [
    ["Write the docs", "b", 0, "needs_you", true], ["Write the guide", "q", 2, "needs_you", false], ["Ship", "", 4, "needs_you", false],
  ]);
  assert.deepEqual(on("c"), [["Ship", "", 4, "not_started", false]]);
  assert.deepEqual(on("nope"), []);

  const none = await makeWaitsEnv(pair(), { relations: null });
  const quiet = none.plugin.agentWaitsApi();
  assert.deepEqual([[...quiet.labels()], quiet.forTask({ path: "work.md", blockId: "b" }), quiet.waitingOn({ path: "plan.md", blockId: "a" })], [[], null, []]);
});

test("the API says what a link would do before it is written", async () => {
  const env = await makeWaitsEnv({
    ...pair(),
    "work.md": "- [ ] #task Write the docs #agent ^b\n- [?] #task Write the guide #agent ^q\n- [ ] #task Sweep ^s\n",
    "more.md": "- [ ] #task Ship it\n- [x] #task Set up ^d\n- [ ] #task Loop #agent ^l\n" +
      `${LINKS}[[work#^b]]\n`,
  });
  const api = env.plugin.agentWaitsApi();
  const task = (path, blockId) => ({ path, blockId });
  const link = (source, target, label = "Starts After:") => api.forLink({ label, source, target });
  const seen = (answer) => answer && [
    answer.tagged, answer.blocked, answer.wait.reason, answer.wait.working, answer.wait.title, [...answer.others],
  ];
  assert.equal(link(task("work.md", "b"), task("plan.md", "a")), null, "no link has led to that note yet");
  await env.settle();
  assert.deepEqual(seen(link(task("work.md", "b"), task("plan.md", "a"))),
    [true, false, "agent_active", "running 1h", "Fix the parser", []]);
  assert.deepEqual(seen(link(task("work.md", "q"), task("more.md", "d"))), [true, true, "task_done", "", "Set up", []]);
  assert.deepEqual(seen(link(task("work.md", "s"), { path: "more.md", text: "- [ ] #task Ship it" })),
    [false, false, "no_agent", "", "Ship it", []], "a target may lack a block ID");
  assert.equal(seen(link(task("work.md", "b"), task("more.md", "l")))[2], "loop");
  assert.deepEqual(seen(link(task("more.md", "l"), task("plan.md", "a"))),
    [true, false, "agent_active", "running 1h", "Fix the parser", ["Write the docs"]]);
  assert.equal(link(task("work.md", "b"), task("plan.md", "a"), "related to"), null);
  assert.equal(link(task("work.md", "b"), task("plan.md", "nope")), null);
  assert.equal(api.forLink(), null);
  for (const [extra, words] of [
    [{ state_since: '"2026-12-15T06:55:00+00:00"' }, "running 2h 5m"], [{ state_since: '"2026-12-15T08:48:00+00:00"' }, "running 12m"],
    [{ state_since: '"soon"' }, "running"],
  ]) {
    env.vault.save(K1, agentNote("running", extra));
    await env.settle();
    assert.equal(link(task("work.md", "b"), task("plan.md", "a")).wait.working, words);
  }
  env.vault.save(K1, agentNote("queued"));
  await env.settle();
  assert.equal(link(task("work.md", "b"), task("plan.md", "a")).wait.working, "queued");
});

test("the API names the agents that a completion starts, before the notes say so", async () => {
  const waiting = (id, title, targets, mark = " ") =>
    `- [${mark}] #task ${title} #agent ^${id}\n${LINKS}${targets.map((target) => `[[plan#^${target}]]`).join(" • starts after ")}\n`;
  const env = await makeWaitsEnv({
    ...pair(),
    "work.md": [
      waiting("b", "Write the docs", ["a"]), waiting("both", "Ship", ["a", "c"]), waiting("landed", "Tell", ["a", "d"]),
      waiting("stuck", "Paint", ["a"], "?"), waiting("other", "Sweep", ["d"]),
      waiting("todo", "Plan", ["a"]), "  - TODO: pick a color\n",
      waiting("plan", "Think #agent_plan", ["a"]),
      waiting("moved", "Follow", ["r"]),
    ].join(""),
    "plan.md": `${TARGET}- [ ] #task Build it ^c\n- [x] #task Set up ^d\n- [ ] #task Old way ^r\n  - 🪢 **LINKS:** implemented by [[#^c]]\n`,
  });
  const api = env.plugin.agentWaitsApi();
  const starts = (blockIds, options) => api.startedBy(blockIds.map((blockId) => ({ path: "plan.md", blockId })), options)
    .map(({ blockId }) => blockId);
  assert.deepEqual(starts(["a"]), ["b", "landed", "todo"], "an open TODO holds no agent");
  assert.deepEqual(starts(["a", "c"]), ["b", "both", "landed", "todo"]);
  assert.deepEqual(starts(["a"], { unblocked: [{ path: "work.md", blockId: "stuck" }] }), ["b", "landed", "stuck", "todo"]);
  assert.deepEqual([starts(["d"]), starts(["nope"]), starts([]), starts(["r"])], [["other"], [], [], []]);
  env.vault.save("plan.md", env.vault.texts.get("plan.md").replace("- [ ] #task Fix", "- [x] #task Fix"));
  await env.settle();
  assert.deepEqual(starts(["a"]), ["b", "landed", "todo"], "the note has the close by now");
});

test("the API names the agents that a cancel leaves behind", async () => {
  const waiting = (id, title, targets, tag = " #agent") =>
    `- [ ] #task ${title}${tag} ^${id}\n${LINKS}${targets.map((target) => `[[${target}]]`).join(" • starts after ")}\n`;
  const env = await makeWaitsEnv({
    ...pair(),
    "work.md": [
      waiting("b", "Write the docs", ["plan#^a"]), waiting("both", "Ship", ["plan#^a", "plan#^c"]),
      waiting("untagged", "Tell", ["plan#^a"], ""), waiting("chain", "Sweep", ["#^b"]),
      waiting("moved", "Follow", ["plan#^r"]),
    ].join(""),
    "plan.md": `${TARGET}- [ ] #task Build it ^c\n- [ ] #task Old way ^r\n  - 🪢 **LINKS:** superseded by [[#^c]]\n`,
  });
  const api = env.plugin.agentWaitsApi();
  const left = (...tasks) => api.strandedBy(tasks.map((each) => {
    const [note, blockId] = each.split("#");
    return { path: `${note}.md`, blockId };
  })).map(({ blockId }) => blockId);
  assert.deepEqual(left("plan#a"), ["b", "both"]);
  assert.deepEqual(left("plan#a", "plan#c"), ["b", "both"], "a task that waits for both counts once");
  assert.deepEqual(left("plan#r", "plan#c"), ["both", "moved"], "the replacement is canceled too");
  assert.deepEqual(left("plan#a", "work#b"), ["both", "chain"], "a waiting task that is canceled too is not left behind");
  assert.deepEqual(left("plan#r"), [], "its replacement takes over");
  assert.deepEqual([left("plan#nope"), left(), left("work#both")], [[], [], []]);
});
