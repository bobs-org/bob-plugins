// The question Bob asks before a gesture arms a task with TODOs
// (bob-cli-13p.6): the shared wording and arming fixtures, what an approval
// covers, the card's keys, and `api.agentTodoGuard` v2.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { ModalStub, click, defer, flushDeferred, pressKey } = require("./modal-harness.cjs");
const { helpers: ledger } = require("./task-todos-harness.cjs");
const { CANONICAL_DIR, isLinkedPluginCheckout, readFixture, sourceOf } = require("./task-todos-vectors.cjs");

const windowListeners = new Map();
global.window = {
  setTimeout: defer,
  addEventListener: (type, run) => windowListeners.set(type, run),
  removeEventListener: (type, run) => {
    if (windowListeners.get(type) === run) windowListeners.delete(type);
  },
};
const release = (key) => windowListeners.get("keyup")?.({ key });

const cards = [];
const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithModalHarness(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Modal: class extends ModalStub {
        constructor(app) {
          super(app);
          cards.push(this);
        }
      },
      Notice: class { constructor(message) { notices.push(String(message)); } },
      Plugin: class {},
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers } = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;

const CARD = path.join(__dirname, "../plugins/bob-navigation-hotkeys/scripts/fixtures/task_todos/card.json");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const appWith = (scan) => ({
  plugins: { plugins: scan ? { "bob-ledger-tools": { api: { taskTodos: { version: 1, scan } } } } : {} },
});
const guardWith = (scan) => helpers.createAgentTodoGuardApi({ app: appWith(scan) });
const counted = guardWith(ledger.taskTodosScan);
const texts = (node) => [node.textContent, ...(node.children || []).flatMap(texts)].filter(Boolean);
const byClass = (node, name) => [
  ...(node.classes?.includes(name) ? [node] : []),
  ...(node.children || []).flatMap((child) => byClass(child, name)),
];

// One existing task that gains the tag.
const TASK = "- [ ] #task Ship it ^ship";
const ARMED = "- [ ] #task Ship it #agent ^ship";
function arming(children, options = {}) {
  const file = options.path || "work.md";
  const at = { path: file, line: options.line || 1 };
  const head = options.head || [];
  return {
    gesture: options.gesture || "arm",
    before: { [file]: [...head, options.before || TASK, ...children, ""].join("\n") },
    after: { [file]: [...head, options.after || ARMED, ...children, ""].join("\n") },
    targets: [{ before: at, after: at }],
  };
}

async function openCard(request, options, guard = counted) {
  cards.length = 0;
  const answer = guard.confirm(request, options);
  await tick();
  flushDeferred();
  return { card: cards[0], answer };
}

test("card.json matches bob-cli byte for byte", (t) => {
  if (!CANONICAL_DIR) {
    assert.equal(isLinkedPluginCheckout(), false, "a linked workspace must expose the fixtures");
    return t.diagnostic("bob-cli is not beside this checkout; skipped the comparison");
  }
  assert.ok(fs.readFileSync(CARD).equals(fs.readFileSync(path.join(CANONICAL_DIR, "card.json"))));
});

const cardCases = JSON.parse(fs.readFileSync(CARD, "utf8")).cases;
test("the card fixture covers every gesture", () => {
  assert.ok(cardCases.length >= 25);
  assert.deepEqual([...new Set(cardCases.map((entry) => entry.gesture))].sort(),
    ["arm", "carry", "promote", "reopen", "split"]);
});
for (const entry of cardCases) {
  test(`${entry.id} prints bob's words`, () => {
    const copy = helpers.agentTodoCardCopy({
      gesture: entry.gesture, armedCount: entry.armed_count, tasks: entry.tasks,
    });
    assert.deepEqual(copy && { ...copy }, entry.expect);
  });
}

// The same cases decide who is newly armed, with Ledger Tools and without.
const armingCases = readFixture("bob-ledger-tools", "arming.json").cases;
for (const [name, guard] of [["counted", counted], ["fallback", guardWith(null)]]) {
  for (const entry of armingCases) {
    test(`${entry.id} ${entry.title} (${name})`, () => {
      const notes = (side) => Object.fromEntries(
        Object.entries(side).map(([file, lines]) => [file, sourceOf(lines)]),
      );
      const review = guard.check({
        gesture: "arm", before: notes(entry.before), after: notes(entry.after), targets: entry.targets,
      });
      assert.equal(review.armedCount, entry.expect.armed_count);
      if (name === "counted") {
        assert.equal(review.ask, entry.expect.ask);
        assert.equal(review.total, entry.expect.total);
        assert.deepEqual(
          review.tasks.map((task) => ({ path: task.path, line: task.line, count: task.count })),
          entry.expect.tasks.filter((task) => task.count > 0),
        );
        return;
      }
      // A guess may warn about a TODO that does not count, never miss one.
      if (entry.expect.ask) assert.equal(review.ask, true);
      if (review.ask) {
        assert.equal(review.total, null);
        assert.doesNotMatch(Object.values(review.copy).join(" "), /\d+ TODO/);
      }
    });
  }
}

test("titles drop what Bob stamps and keep what Bryan wrote", () => {
  for (const [line, title] of [
    ["- [ ] #task Pick a `host` #agent [created:: 2026-12-21] (fresh:: 2026-12-22) ^pick", "Pick a `host`"],
    ["\t- [?] #task [[agents/2026/a1|🤖 a1]] Fix [[dev|the bug]] #hide", "Fix [[dev|the bug]]"],
    ["1. [/] #task Issue #12 and C# ^x", "Issue #12 and C#"],
    ["- [ ] #task #agent", "(untitled)"],
  ]) assert.equal(helpers.agentTodoTaskTitle(line), title);
});

test("without Ledger Tools only the word on its own warns, with no number", async () => {
  for (const scan of [null, () => null, () => { throw new Error("broken"); }]) {
    const guard = guardWith(scan);
    for (const quiet of ["\t- TODOs are fine", "\t- MY_TODO and TODO_LIST", "\t- #TODO @TODO", "\t- todo: x"]) {
      assert.equal(guard.check(arming([quiet])).ask, false, quiet);
    }
    const nested = ["\t- [ ] #task Child ^c", "\t\t- TODO: theirs"];
    assert.equal(guard.check(arming(nested)).ask, false);
    const review = guard.check(arming([...nested, "\t- write the TODO text"]));
    assert.equal(review.copy.title, "Arm #agent with possible TODOs?");
    assert.equal(review.copy.consequence, "Arming keeps any TODOs in the task.");
    assert.deepEqual(review.tasks[0].excerpts.map((row) => row.text), ["- write the TODO text"]);
  }
  const { card, answer } = await openCard(arming(["\t- TODO: x"]), {}, guardWith(null));
  assert.match(texts(card.contentEl).join("\n"), /Bob Ledger Tools is unavailable/);
  pressKey(card, "y");
  assert.equal((await answer).confirmed, true);
});

test("an approval covers one set of tasks and markers, in one note at a time", async () => {
  const long = "x".repeat(200);
  const request = arming([`\t- TODO: ${long}a`, "\t- plain"]);
  const { card, answer } = await openCard(request);
  pressKey(card, "y");
  const { approval, asked } = await answer;
  assert.equal(asked, true);
  const holds = (next) => counted.verify(approval, next);
  assert.equal(holds(request), true);
  // Moved, re-stamped, and unrelated edits are the same question.
  assert.equal(holds(arming([`\t- TODO: ${long}a`, "\t- plain", "\t- more"], { head: ["# New", ""], line: 3 })), true);
  assert.equal(holds(arming([`\t- TODO: ${long}a`, "\t- plain"], {
    before: TASK.replace(" ^", " [fresh:: 2026-12-22] ^"), after: ARMED.replace(" ^", " [fresh:: 2026-12-23] ^"),
  })), true);
  // Nothing left to arm needs no approval.
  assert.equal(holds(arming([`\t- TODO: ${long}b`], { before: ARMED })), true);
  for (const [why, next] of [
    ["the same count, changed past the excerpt", arming([`\t- TODO: ${long}b`, "\t- plain"])],
    ["a new marker", arming([`\t- TODO: ${long}a`, "\t- TODO: more"])],
    ["another owner", arming([`\t- TODO(bryan): ${long}a`, "\t- plain"])],
    ["another kind of row", arming([`\t- [ ] TODO: ${long}a`, "\t- plain"])],
    ["another title", arming([`\t- TODO: ${long}a`, "\t- plain"], { after: ARMED.replace("Ship", "Sell") })],
    ["another gesture", arming([`\t- TODO: ${long}a`, "\t- plain"], { gesture: "reopen" })],
    ["another note", arming([`\t- TODO: ${long}a`, "\t- plain"], { path: "job.md" })],
  ]) assert.equal(holds(next), false, why);
});

test("a clean check still catches the first TODO that arrives later", async () => {
  cards.length = 0;
  const clean = await counted.confirm(arming(["\t- plain"]));
  assert.deepEqual([clean.confirmed, clean.asked, cards.length], [true, false, 0]);
  assert.equal(counted.verify(clean.approval, arming(["\t- plain"])), true);
  assert.equal(counted.verify(clean.approval, arming(["\t- TODO: late"])), false);
});

test("only confirm can make an approval", async () => {
  const request = arming(["\t- TODO: x"]);
  const { card, answer } = await openCard(request);
  pressKey(card, "Escape");
  const declined = await answer;
  assert.deepEqual(declined, { confirmed: false, asked: true, approval: null });
  for (const forged of [declined.approval, undefined, {}, counted.check(request)]) {
    assert.equal(counted.verify(forged, request), false);
  }
});

test("tasks without a block ID are told apart by title and occurrence", async () => {
  const twin = "- [ ] #task Same";
  const notes = (first, second) => [first, "\t- TODO: a", second, "\t- TODO: a", ""].join("\n");
  const request = (line) => ({
    gesture: "arm",
    before: { "w.md": notes(twin, twin) },
    after: { "w.md": line === 1 ? notes(`${twin} #agent`, twin) : notes(twin, `${twin} #agent`) },
    targets: [{ before: { path: "w.md", line }, after: { path: "w.md", line } }],
  });
  const { card, answer } = await openCard(request(1));
  pressKey(card, "y");
  const { approval } = await answer;
  assert.equal(counted.verify(approval, request(1)), true);
  assert.equal(counted.verify(approval, request(3)), false);
});

test("a gesture that writes its tasks one at a time checks each against the whole answer", async () => {
  const notes = (first, second, todo = "b") => [
    `- [${first}] #task One #agent ^one`, "\t- TODO: a",
    `- [${second}] #task Two #agent ^two`, `\t- TODO: ${todo}`, "",
  ].join("\n");
  const target = (line) => ({ before: { path: "w.md", line }, after: { path: "w.md", line } });
  const reopen = (before, after, ...lines) => ({
    gesture: "reopen", before: { "w.md": before }, after: { "w.md": after }, targets: lines.map(target),
  });
  const { card, answer } = await openCard(reopen(notes("x", "x"), notes(" ", " "), 1, 3));
  pressKey(card, "y");
  const { approval } = await answer;
  const first = reopen(notes("x", "x"), notes(" ", "x"), 1);
  assert.equal(counted.verify(approval, first), false, "one task is not the approved set");
  assert.equal(counted.verify(approval, first, { partial: true }), true);
  assert.equal(counted.verify(approval, reopen(notes(" ", "x"), notes(" ", " "), 3), { partial: true }), true);
  assert.equal(
    counted.verify(approval, reopen(notes(" ", "x", "c"), notes(" ", " ", "c"), 3), { partial: true }), false,
  );
  const single = await openCard(first);
  pressKey(single.card, "y");
  const { approval: one } = await single.answer;
  for (const more of [reopen(notes("x", "x"), notes(" ", " "), 1, 3), reopen(notes("x", "x"), notes("x", " "), 3)]) {
    assert.equal(counted.verify(one, more, { partial: true }), false, "a task nobody saw");
  }
  assert.equal(counted.version, 2);
});

test("only a plain y or a click on the affirmative button approves", async () => {
  const request = arming(["\t- TODO: x"]);
  const answerTo = async (act) => {
    const { card, answer } = await openCard(request);
    act(card);
    const { confirmed } = await answer;
    assert.equal(card.isOpen, false);
    return confirmed;
  };
  assert.equal(await answerTo((card) => pressKey(card, "y")), true);
  assert.equal(await answerTo((card) => pressKey(card, "Y", { shiftKey: true })), true);
  assert.equal(await answerTo((card) => click(card.confirmButton)), true);
  assert.equal(await answerTo((card) => click(card.keepButton)), false);
  assert.equal(await answerTo((card) => card.close()), false, "a click outside");
  for (const [key, modifiers] of [
    ["Enter"], ["Enter", { ctrlKey: true }], ["Enter", { metaKey: true }], [" "], ["Escape"], ["q"],
    ["[", { ctrlKey: true, code: "BracketLeft" }], ["n"], ["y", { ctrlKey: true }], ["y", { altKey: true }],
    ["y", { metaKey: true }],
  ]) {
    assert.equal(await answerTo((card) => pressKey(card, key, modifiers)), false, key);
    // The same key with the affirmative button focused.
    assert.equal(await answerTo((card) => {
      card.confirmButton.focus();
      pressKey(card, key, modifiers);
    }), false, `${key} on the button`);
  }
});

test("repeats, composition, bare modifiers and the opening chord do nothing", async () => {
  const { card, answer } = await openCard(arming(["\t- TODO: x"]), { openingKeys: ["Enter", "y"] });
  assert.equal(card.keepButton.focused, true);
  pressKey(card, "Enter");
  pressKey(card, "y");
  release("y");
  pressKey(card, "y", { repeat: true });
  pressKey(card, "y", { isComposing: true });
  pressKey(card, "y", { keyCode: 229 });
  pressKey(card, "Dead");
  pressKey(card, "Shift", { shiftKey: true });
  pressKey(card, "ArrowDown");
  assert.equal(card.isOpen, true);
  pressKey(card, "Tab");
  assert.equal(card.confirmButton.focused, true);
  pressKey(card, "Tab");
  assert.equal(card.keepButton.focused, true);
  release("Enter");
  pressKey(card, "Enter");
  assert.equal((await answer).confirmed, false);
  assert.equal(windowListeners.has("keyup"), false, "the listener is gone");
});

test("the card names every affected task, its place, count and TODOs", async () => {
  const lines = (armed) => ["One", "Two", "Three"].flatMap((name, index) => [
    `- [ ] #task ${name}${armed ? " #agent" : ""} ^t${index}`,
    ...(index ? [`\t- TODO(bryan): name ${index}`, "\t- [ ] TODO"].slice(0, index) : []),
  ]).join("\n");
  const at = (line) => ({ path: "w.md", line });
  const { card, answer } = await openCard({
    gesture: "arm", before: { "w.md": lines(false) }, after: { "w.md": lines(true) },
    targets: [1, 2, 4].map((line) => ({ before: at(line), after: at(line) })),
  });
  const text = (name) => byClass(card.contentEl, name).map((el) => texts(el).join(""));
  assert.deepEqual(text("bob-agent-todo-title"), ["Arm #agent on 3 tasks with 3 TODOs?"]);
  assert.deepEqual(text("bob-agent-todo-subtitle"), ["2 of 3 tasks have TODOs"]);
  assert.deepEqual(text("bob-agent-todo-task-head"), ["Twow.md:2TODO 1", "Threew.md:4TODO 2"]);
  assert.deepEqual(text("bob-agent-todo-row"), ["TODO(bryan): name 1", "TODO(bryan): name 2", "TODO"]);
  assert.equal(card.modalEl.getAttribute("role"), "alertdialog");
  assert.equal(card.confirmButton.getAttribute("aria-keyshortcuts"), "y");
  pressKey(card, "q");
  assert.equal((await answer).confirmed, false);
});

test("a bob report shows bob's words and hands back its digest", async () => {
  const report = {
    digest: "3f0c5a9be1d7", total: 2, armed_count: 1, title: "Arm #agent with 2 TODOs?",
    subtitle: "work.md · Ship it", consequence: "Arming keeps the TODOs in the task.",
    tasks: [{ path: "work.md", line: 12, block_id: "ship", title: "Ship it", count: 2,
      excerpts: ["TODO: pick a host", "TODO(bryan): name it"] }],
  };
  for (const [key, expected] of [["y", report.digest], ["Enter", null]]) {
    cards.length = 0;
    const answer = counted.confirmReport(report, { gesture: "reopen" });
    await tick();
    const [card] = cards;
    assert.equal(byClass(card.contentEl, "bob-agent-todo-title")[0].textContent, report.title);
    assert.deepEqual(byClass(card.contentEl, "bob-agent-todo-marker").map((el) => el.textContent),
      ["TODO:", "TODO(bryan):"]);
    assert.equal(card.keepButton.textContent, "Keep closed");
    pressKey(card, key);
    assert.deepEqual(await answer, { confirmed: Boolean(expected), asked: true, digest: expected });
  }
  for (const bad of [null, {}, { ...report, digest: "" }, { ...report, title: 3 }]) {
    assert.deepEqual(await counted.confirmReport(bad), { confirmed: false, asked: false, digest: null });
  }
});

test("a broken request or card refuses without throwing", async () => {
  assert.equal(counted.check(null).ask, false);
  assert.equal(counted.check({ get targets() { throw new Error("no"); } }), null);
  notices.length = 0;
  assert.equal((await counted.confirm({ get targets() { throw new Error("no"); } })).confirmed, false);
  assert.match(notices.at(-1), /Nothing was written/);
  assert.equal(counted.verify(null, null), false);
});
