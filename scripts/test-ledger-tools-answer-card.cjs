// The Answer Card (docs/question-tasks.md, "The Answer Card"): what each key
// does, what it asks bob for, and what survives a failure. bob is a stub here;
// `scripts/obsidian-answer-card-e2e.cjs` runs the card against a real one.
"use strict";
require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const dom = require("./modal-harness.cjs");
const { ElementStub, ModalStub, click, pressKey } = dom;

global.document = {
  createElement: (tag) => new ElementStub({ tag }),
  get activeElement() { return dom.activeElement; },
};
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, MarkdownRenderer: { render: () => Promise.resolve() }, Modal: ModalStub, Notice: class {},
      Platform: { isDesktopApp: true }, Plugin: class {}, normalizePath: (value) => value, parseYaml: JSON.parse,
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (fn) => ({ fn }) } }, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, ...rest);
};
const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const DIGEST = `sha256:${"4".repeat(64)}`;
const DEV = { link: "[[dev]]", note: "dev.md", title: "Dev", kind: "area", area: "Dev", records: 2 };
const BOB = { link: "[[bob]]", note: "bob.md", title: "Bob", kind: "project", area: "Dev", records: 1 };
const HOME = { link: "[[home]]", note: "areas/home.md", title: "🏠 The house", kind: "area", area: "🏠 The house", records: 0 };
const INBOX = "mac_inbox is an inbox note — pick an area or a root project";
const asRoot = ({ link, note, title }, source) => ({ link, note, title, source });
const HELD = {
  text: "Run the pair command.", source: "task", stamp: "2026-12-23 19:30", signer: "athena.k3",
  details: [{ depth: 1, text: "Pairing is per device." }, { depth: 2, text: "Even phones." }],
};

// A bob that answers like `bob questions file -d`, over one question.
function fakeBob(options = {}) {
  const bob = {
    calls: [], answer: HELD, digest: DIGEST, roots: [DEV, BOB, HOME], root: asRoot(DEV, "task"), problem: null,
    difference: null, taken: null, action: "create", failure: null,
    ...options,
  };
  bob.ask = async (request) => {
    bob.calls.push(request);
    if (bob.failure) return { ok: false, ...bob.failure };
    if (request.expect && request.expect !== bob.digest) {
      return { ok: false, code: "digest_mismatch", message: "The answer changed since you read it." };
    }
    const text = request.answer || (bob.difference ? bob.difference.record : bob.answer?.text);
    const named = bob.roots.find((root) => root.link === request.root);
    if (request.root && !named) return { ok: false, code: "record_root_missing", message: "No such root." };
    const root = named ? asRoot(named, "input") : bob.root;
    const missing = [];
    if (!text || (bob.difference && !request.answer)) missing.push("answer");
    if (!root) missing.push("root");
    const taken = bob.taken && (!request.title || bob.taken.titles.includes(request.title)) ? bob.taken.path : null;
    if (taken) missing.push("title");
    return {
      ok: true,
      report: {
        ok: true,
        question: {
          locator: "sase_bob.md#^pair", title: "How do I pair the gateway?", note: "sase_bob.md",
          answer: bob.answer && { text: bob.answer.text, digest: bob.digest },
        },
        form: {
          ready: !missing.length, missing, difference: bob.difference,
          answer: text ? { ...HELD, details: bob.answer?.details || [], text, source: request.answer ? "input" : bob.difference ? "record" : "task" } : null,
          root, root_problem: root ? null : bob.problem, roots: bob.roots,
          record: { action: bob.action, title: "How do I pair the gateway?", path: taken ? null : "question/pair.md", taken_by: taken },
          files: [{ path: "question/pair.md", action: "create" }],
        },
      },
    };
  };
  return bob;
}

const NO_ANSWER = { answer: null, digest: "none" };
const NO_ROOT = { root: null, problem: INBOX };
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function open(bob, options = {}) {
  const results = [];
  const modal = new helpers.AnswerCardModal({ plugins: { plugins: options.plugins || {} } }, {
    locator: "sase_bob:pair", drafts: new Map(), today: () => "2026-12-23", ask: bob.ask,
    onSettle: (result) => results.push(result), ...options,
  });
  modal.scope = { register(_modifiers, _key, fn) { this.fn = fn; return this; }, unregister() { this.fn = null; } };
  modal.open();
  await settle();
  const card = {
    modal, results,
    field: (name) => modal.fields.get(name),
    focus: () => modal.focusedField() || [...modal.actions.keys()].find((el) => el === dom.activeElement)?.labelEl?.textContent || null,
    press: async (key, modifiers) => {
      const event = pressKey(modal, key, modifiers);
      await settle();
      return event;
    },
    type: async (text, el = dom.activeElement) => {
      el.value = text;
      for (const listener of el._listeners.input || []) listener({ target: el });
      await settle();
    },
    message: () => (modal.messageEl.hidden ? "" : modal.messageEl.textContent),
    problem: () => (modal.problemEl.hidden ? "" : modal.problemEl.textContent),
    rows: () => (modal.rootListEl.hidden ? [] : modal.rootListEl.children.map((row) =>
      (row.classes.includes("is-selected") ? "> " : "") + (row.textContent || row.children.map((el) => el.textContent).join(" | ")))),
  };
  return card;
}

test("an answered question opens with its root and closes on one Enter", async () => {
  const bob = fakeBob();
  const card = await open(bob);
  assert.equal(card.modal.kickerEl.textContent, "QUESTION · sase_bob.md");
  assert.equal(card.field("answer").value, HELD.text);
  assert.equal(card.modal.authorEl.textContent, "🤖 athena.k3 · 19:30");
  assert.equal(card.modal.heldEl.children[0].textContent, "+ 2 details go into the record's notes");
  assert.equal(card.field("root").value, "Dev");
  assert.equal(card.modal.sourceEl.textContent, "from the task");
  assert.equal(card.problem(), "");
  assert.equal(card.focus(), "answer and close");
  await card.press("Enter");
  const [{ filing }] = card.results;
  assert.deepEqual(filing.request, {
    locator: "sase_bob.md#^pair", expect: DIGEST, answer: "", details: [], root: "", title: "",
  });
  assert.equal(filing.form.ready, true);
  assert.equal(card.results.length, 1);
});

test("Enter walks a question with no answer and no root to both, then the close", async () => {
  const card = await open(fakeBob({ ...NO_ANSWER, ...NO_ROOT }));
  assert.equal(card.focus(), "answer");
  await card.press("Enter");
  assert.equal(card.message(), "Write an answer in one line.");
  assert.equal(card.field("answer").getAttribute("aria-invalid"), "true");
  await card.type("Port 8080.");
  assert.equal(card.message(), "");
  await card.press("Enter");
  assert.equal(card.focus(), "root");
  assert.deepEqual(card.rows(), ["Dev", "Bob | Dev", "🏠 The house | home"], "nothing is preselected");
  await card.press("Enter");
  assert.equal(card.message(), "Pick the area or project this question belongs to.");
  await card.type("hou");
  assert.deepEqual(card.rows(), ["> 🏠 The house | home"]);
  await card.press("Enter");
  assert.equal(card.field("root").value, "🏠 The house", "the first Enter only picks");
  assert.equal(card.modal.sourceEl.textContent, "");
  assert.equal(card.results.length, 0);
  await card.press("Enter");
  const { request } = card.results[0].filing;
  assert.deepEqual([request.answer, request.root, request.expect], ["Port 8080.", "[[home]]", "none"]);
});

test("an answered question without a usable root says why and waits in the root field", async () => {
  const card = await open(fakeBob(NO_ROOT));
  const root = card.field("root");
  assert.equal(card.focus(), "root");
  assert.equal(root.value, "");
  assert.equal(card.problem(), "mac_inbox is an inbox note — pick an area or a root project.");
  assert.equal(root.getAttribute("aria-describedby"), card.modal.problemEl.getAttribute("id"));
  await card.press("Enter");
  assert.equal(root.getAttribute("aria-describedby"), card.modal.messageEl.getAttribute("id"));
  await card.type("bo");
  assert.notEqual(card.problem(), "", "it stays until a root is picked");
  assert.equal(root.getAttribute("aria-describedby"), card.modal.problemEl.getAttribute("id"));
  await card.press("Enter");
  assert.deepEqual([root.value, card.problem(), root.getAttribute("aria-describedby") ?? null], ["Bob", "", null]);
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.root, "[[bob]]");
});

test("the root can be changed, and changed back", async () => {
  const card = await open(fakeBob());
  card.field("root").focus();
  await card.type("dev");
  assert.deepEqual(card.rows(), ["> Dev", "Bob | Dev"], "an area's projects follow it");
  await card.type("Phones");
  assert.deepEqual(card.rows(), ["No open area or root project has this name."]);
  await card.press("Enter");
  assert.equal(card.results.length, 0);
  assert.equal(card.message(), "Pick the area or project this question belongs to.");
  await card.type("HOME");
  await card.press("Enter");
  assert.equal(card.field("root").value, "🏠 The house", "a note's name finds it too");
  await card.type("dev");
  await card.press("Enter");
  assert.equal(card.modal.sourceEl.textContent, "from the task");
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.root, "", "bob's own choice is not sent back");
});

test("a root bob no longer offers is shown, and stays on the list", async () => {
  const attic = { link: "[[attic]]", note: "attic.md", title: "Attic", source: "record" };
  const card = await open(fakeBob({ root: attic, action: "update" }));
  assert.equal(card.field("root").value, "Attic");
  assert.equal(card.modal.sourceEl.textContent, "from the record");
  card.field("root").focus();
  await card.press("ArrowDown");
  assert.equal(card.rows()[0], "> Attic");
  await card.press("ArrowDown");
  await card.press("Enter");
  assert.equal(card.field("root").value, "Dev");
  await card.type("attic");
  await card.press("Enter");
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.root, "");
});

test("a root that changes while the card is open is shown, never filed unseen", async () => {
  const bob = fakeBob();
  const card = await open(bob);
  bob.root = asRoot(BOB, "task");
  card.field("answer").focus();
  await card.type("Use the app.");
  await card.press("Enter");
  assert.equal(card.results.length, 0);
  assert.equal(card.message(), "The question's root just changed. Check it again.");
  assert.deepEqual([card.field("root").value, card.field("answer").value], ["Bob", "Use the app."]);
  await card.press("Enter");
  assert.equal(card.results[0].filing.form.root.link, "[[bob]]");

  // A picked root that bob now refuses is picked again from a fresh list.
  const picking = await open(bob);
  picking.field("root").focus();
  await picking.type("home");
  await picking.press("Enter");
  bob.roots = [DEV, BOB];
  await picking.press("Enter");
  assert.equal(picking.results.length, 0);
  assert.deepEqual([picking.message(), picking.focus()], ["No such root.", "root"]);
  await picking.type("");
  assert.deepEqual(picking.rows(), ["Dev", "Bob | Dev"]);
});

test("two roots with one title are told apart by their notes", () => {
  const twins = [DEV, { ...BOB, title: "Dev", note: "tools/dev_tools.md" }];
  assert.equal(helpers.answerCardRootPreferred(twins, "dev tools"), 1);
  assert.equal(helpers.answerCardRootPreferred(twins, "dev"), 0, "the note's own name wins");
  assert.equal(helpers.answerCardRootPreferred(twins, ""), -1);
  assert.equal(helpers.answerCardRootPreferred([], "x"), -1);
  assert.deepEqual(helpers.answerCardRootRows({ root: null, roots: twins }, "tools"), [twins[1]]);
});

test("Esc, Ctrl+[ and q keep the question open, one layer at a time", async () => {
  for (const [key, modifiers] of [["Escape"], ["[", { ctrlKey: true, code: "BracketLeft" }], ["q"]]) {
    const card = await open(fakeBob());
    await card.press(key, modifiers);
    assert.deepEqual(card.results, [{ cancel: true, error: null }], key);
  }
  const card = await open(fakeBob());
  card.field("answer").focus();
  assert.equal((await card.press("q")).defaultPrevented, false, "q types in a field");
  card.field("root").focus();
  await card.type("hou");
  await card.press("Escape");
  assert.deepEqual([card.field("root").value, card.rows()], ["Dev", []], "Esc first gives the root back");
  await card.press("Escape");
  assert.equal(card.results.length, 1);
  // Focus can stay in the editor behind the dialog: q still means Esc there.
  const behind = await open(fakeBob());
  await behind.press("q", { target: new ElementStub({ tag: "textarea" }) });
  assert.equal(behind.results.length, 1);
});

test("held keys and the opening chord never confirm", async () => {
  const card = await open(fakeBob(), { openingKeys: ["Control", "Enter"] });
  await card.press("Enter", { ctrlKey: true, repeat: true });
  await card.press("Enter", { repeat: true });
  await card.press("Enter", { ctrlKey: true });
  assert.equal(card.results.length, 0);
  await card.press("Enter");
  assert.equal(card.results.length, 1);
  // A letter that opened the card does not type itself into it.
  const typed = await open(fakeBob(NO_ANSWER), { openingKeys: ["x"] });
  assert.equal((await typed.press("x", { repeat: true })).defaultPrevented, true);
  assert.equal((await typed.press("x")).defaultPrevented, false);
  assert.equal((await typed.press("x", { repeat: true })).defaultPrevented, false, "a later hold types");
});

test("Shift+Enter adds detail lines and Backspace takes an empty one away", async () => {
  const card = await open(fakeBob());
  await card.press("Enter", { shiftKey: true });
  assert.equal(card.focus(), "detail");
  await card.press("Enter", { shiftKey: true });
  assert.equal(card.modal.detailInputs.length, 1, "one empty line at a time");
  await card.type("Only on the tailnet.");
  assert.equal(card.modal.heldEl.children[0].textContent, "+ 3 details go into the record's notes");
  await card.press("Enter", { shiftKey: true });
  assert.equal(card.modal.detailInputs.length, 2);
  await card.press("Backspace");
  assert.equal(card.modal.detailInputs.length, 1);
  assert.equal(card.focus(), "detail");
  assert.equal((await card.press("Backspace")).defaultPrevented, false, "text is edited, not dropped");
  await card.press("Enter");
  assert.deepEqual(card.results[0].filing.request.details, ["Only on the tailnet."]);
});

test("Tab goes round the visible fields and takes the highlighted root", async () => {
  const card = await open(fakeBob());
  const round = [];
  for (let step = 0; step < 4; step += 1) {
    await card.press("Tab");
    round.push(card.focus());
  }
  assert.deepEqual(round, ["answer", "root", "keep open", "answer and close"]);
  await card.press("Tab", { shiftKey: true });
  await card.press("Tab", { shiftKey: true });
  assert.equal(card.focus(), "root");
  await card.type("hou");
  await card.press("Tab");
  assert.equal(card.field("root").value, "🏠 The house");
  assert.equal(card.focus(), "keep open");
  await card.press("Enter");
  assert.deepEqual(card.results, [{ cancel: true, error: null }]);
});

test("arrows and Ctrl+N/P move through the roots", async () => {
  const card = await open(fakeBob());
  card.field("root").focus();
  await card.press("ArrowDown");
  assert.deepEqual(card.rows(), ["> Dev", "Bob | Dev", "🏠 The house | home"]);
  await card.press("n", { ctrlKey: true });
  assert.deepEqual(card.rows(), ["Dev", "> Bob | Dev", "🏠 The house | home"]);
  assert.match(card.field("root").getAttribute("aria-activedescendant"), /-root-1$/);
  await card.press("p", { ctrlKey: true });
  await card.press("ArrowUp");
  await card.press("Enter");
  assert.equal(card.field("root").value, "🏠 The house");
  assert.equal(card.field("root").getAttribute("aria-expanded"), "false");
});

test("a taken title shows the title field, and only then", async () => {
  const free = await open(fakeBob());
  assert.equal(free.modal.titleRow.hidden, true);
  const card = await open(fakeBob({ taken: { path: "question/pair.md", titles: ["Again"] } }));
  assert.equal(card.modal.titleRow.hidden, false);
  assert.match(card.modal.takenEl.textContent, /^question\/pair\.md is another note/);
  assert.equal(card.focus(), "title");
  await card.type("Again");
  await card.press("Enter");
  assert.equal(card.focus(), "title");
  assert.equal(card.message(), "question/pair.md is another note too. Try a different title.");
  await card.type("Pairing the gateway");
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.title, "Pairing the gateway");
});

test("a record that disagrees shows both texts and names the one that stays", async () => {
  const difference = { task: HELD.text, record: "Use the app." };
  const card = await open(fakeBob({ difference, action: "update", root: asRoot(HOME, "record") }));
  assert.equal(card.field("answer").value, "Use the app.");
  assert.equal(card.modal.authorEl.textContent, "from the record");
  assert.equal(card.modal.updateEl.textContent, "Updates its record, question/pair.md");
  const pressed = () => card.modal.choiceButtons.map((button) => button.getAttribute("aria-pressed"));
  assert.deepEqual(pressed(), ["true", "false"]);
  click(card.modal.choiceButtons[1]);
  assert.equal(card.field("answer").value, HELD.text);
  assert.deepEqual(pressed(), ["false", "true"]);
  await card.modal.advance();
  const { request } = card.results[0].filing;
  assert.equal(request.answer, HELD.text, "bob is told, even when the text is the task's");
  assert.equal(request.root, "", "the record keeps its root");
  const agree = await open(fakeBob());
  assert.equal(agree.modal.choicesEl.hidden, true);
});

test("a cleared answer is missing, not the one on the task", async () => {
  const bob = fakeBob();
  const card = await open(bob);
  card.field("answer").focus();
  await card.type(" ");
  const asked = bob.calls.length;
  await card.press("Enter");
  assert.equal(card.message(), "Write an answer in one line.");
  assert.equal(bob.calls.length, asked);
  await card.type("Use the app.");
  assert.equal(card.modal.authorEl.textContent, "edited by you");
});

test("an answer that changes while the card is open is shown, never filed unseen", async () => {
  const bob = fakeBob();
  const card = await open(bob);
  bob.answer = { ...HELD, text: "Use the new command." };
  bob.digest = `sha256:${"5".repeat(64)}`;
  card.modal.checked = null;
  await card.press("Enter");
  assert.equal(card.results.length, 0);
  assert.equal(card.field("answer").value, "Use the new command.");
  assert.equal(card.message(), "The answer on the task just changed. Read it again.");
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.expect, bob.digest);

  // Typed text stays, next to the newer answer.
  const typing = await open(bob);
  typing.field("answer").focus();
  await typing.type("My own words.");
  bob.answer = HELD;
  bob.digest = DIGEST;
  await typing.press("Enter");
  assert.equal(typing.field("answer").value, "My own words.");
  assert.deepEqual(typing.modal.choiceButtons.map((button) => button.children[1].textContent), [HELD.text]);
});

test("what was typed comes back, and typed text outlives a failure", async () => {
  const drafts = new Map();
  const bob = fakeBob();
  let card = await open(bob, { drafts });
  await card.press("Escape");
  assert.equal(drafts.size, 0, "an untouched card leaves no draft");
  card = await open(bob, { drafts });
  card.field("answer").focus();
  await card.type("My own words.");
  await card.press("Enter", { shiftKey: true });
  await card.type("A detail.");
  card.field("root").focus();
  await card.type("bob");
  await card.press("Enter");
  bob.failure = { code: "timeout", message: "bob questions file timed out after 20 s." };
  await card.press("Enter");
  assert.equal(card.message(), "bob questions file timed out after 20 s.");
  assert.equal(card.field("answer").value, "My own words.");
  await card.press("Escape");
  bob.failure = null;
  card = await open(bob, { drafts });
  assert.equal(card.field("answer").value, "My own words.");
  assert.equal(card.modal.detailInputs[0].value, "A detail.");
  assert.equal(card.field("root").value, "Bob");
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.root, "[[bob]]");
  assert.equal(drafts.size, 1, "kept until bob has filed it");
  // The project is closed by now, so its name waits for another pick.
  bob.roots = [DEV, HOME];
  card = await open(bob, { drafts });
  assert.deepEqual([card.focus(), card.field("root").value, card.modal.values.root.link], ["root", "Bob", null]);
});

test("a card bob cannot fill says why and tries again on Enter", async () => {
  const bob = fakeBob({ failure: { code: "lock_busy", message: "The vault is busy." } });
  const card = await open(bob);
  assert.equal(card.message(), "The vault is busy.");
  assert.equal(card.modal.formEl.hidden, true);
  assert.equal(card.focus(), "try again");
  bob.failure = null;
  await card.press("Enter");
  assert.equal(card.message(), "");
  assert.equal(card.focus(), "answer and close");
  bob.failure = { code: "unsupported", message: "Update bob." };
  const old = await open(bob);
  await old.press("Escape");
  assert.equal(old.results[0].cancel, true);
  assert.equal(old.results[0].error.code, "unsupported");
  const again = await open(fakeBob(), { error: "The vault is busy." });
  assert.equal(again.message(), "The vault is busy.", "the caller can say why it is back");
});

test("typing while bob thinks withdraws the Enter", async () => {
  const card = await open(fakeBob());
  card.field("answer").focus();
  await card.type("One.");
  const event = pressKey(card.modal, "Enter");
  assert.equal(event.defaultPrevented, true);
  card.modal.values.answer = "Two.";
  await settle();
  assert.equal(card.results.length, 0);
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.answer, "Two.");
});

test("an open link list owns Enter and Esc, and tasks are never named", async () => {
  const attached = [];
  let linkOpen = true;
  const attach = (options) => {
    attached.push(options);
    return {
      isLinkOpen: () => linkOpen, handleKeydown: () => false, detach() {},
      backOut: () => { const was = linkOpen; linkOpen = false; return was; },
    };
  };
  const plugins = { "bob-navigation-hotkeys": { api: { proseField: { version: 2, attach } } } };
  const card = await open(fakeBob(NO_ANSWER), { plugins });
  assert.equal(attached[0].tasks, false);
  assert.equal(attached[0].sourcePath(), "sase_bob.md");
  await card.type("See [[ga");
  await card.press("Enter");
  assert.equal(card.focus(), "answer");
  await card.press("Escape");
  assert.equal(card.results.length, 0);
  await card.press("Escape");
  assert.equal(card.results.length, 1);
});

test("the dialog has a name, labelled fields and a tied error", async () => {
  const card = await open(fakeBob());
  const { modal } = card;
  assert.equal(modal.modalEl.getAttribute("role"), "dialog");
  assert.equal(modal.modalEl.getAttribute("aria-labelledby"), `${modal.kickerEl.getAttribute("id")} ${modal.questionEl.getAttribute("id")}`);
  const labels = [];
  const ids = [];
  const walk = (el) => {
    if (el.getAttribute("id")) ids.push(el.getAttribute("id"));
    if (el.tagName === "LABEL") labels.push(el.getAttribute("for"));
    el.children.forEach(walk);
  };
  walk(modal.contentEl);
  assert.deepEqual(labels, ["answer", "root", "title"].map((name) => card.field(name).getAttribute("id")));
  assert.equal(new Set(ids).size, ids.length, "every id is used once");
  assert.equal(modal.messageEl.getAttribute("role"), "alert");
});

test("arguments cannot be read as options, and empty ones are left out", () => {
  assert.deepEqual(helpers.answerCardArgs({
    locator: "sase_bob.md#^pair", expect: DIGEST, answer: "-d is a flag", details: ["--root", "b"],
    root: "[[bob]]", title: "",
  }, false), [
    "questions", "file", "--format=json", `--expect=${DIGEST}`, "--answer=-d is a flag", "--note=--root", "--note=b",
    "--root=[[bob]]", "--", "sase_bob.md#^pair",
  ]);
  assert.deepEqual(helpers.answerCardArgs({ locator: "a:b" }, true), ["questions", "file", "--format=json", "--dry-run", "--", "a:b"]);
});

test("bob's replies decode, an old bob's too", () => {
  const { answerCardDecode } = helpers;
  assert.deepEqual(answerCardDecode("", "error: unrecognized subcommand 'questions'\n\nUsage: bob <COMMAND>").code, "unsupported");
  assert.equal(answerCardDecode("", "thread panicked").code, "bad-json");
  assert.deepEqual(answerCardDecode('{"ok":false,"error":{"code":"agent_refused","message":"agents cannot file"}}', ""), {
    ok: false, code: "agent_refused", message: "Agents cannot file.",
  });
  // The form of a bob that still files by topic.
  const topics = { ok: true, question: { locator: "a" }, form: { missing: [], topic: null, topics: [], new_topic: {}, record: {} } };
  const old = answerCardDecode(JSON.stringify(topics), "");
  assert.deepEqual([old.code, old.message], ["unsupported", "This bob is too old to file answers. Update bob, then close the question again."]);
  assert.equal(answerCardDecode(JSON.stringify({ ...topics, form: { ...topics.form, roots: [] } }), "").ok, true);
  assert.equal(answerCardDecode('{"ok":true,"question":{"locator":"a"},"form":{"roots":[]}}', "").code, "bad-shape");
});

test("the author line gives today's time, an older date, or Bryan", () => {
  const author = (over) => helpers.answerCardAuthor({ ...HELD, ...over }, "2026-12-23").text;
  assert.equal(author({}), "🤖 athena.k3 · 19:30");
  assert.equal(author({ stamp: "2026-12-21 08:00", signer: null }), "you · 2026-12-21 08:00");
  assert.equal(author({ stamp: null, signer: null }), "you");
});

// The API: which editors are saved, what bob is run with, and when a draft goes.
function makeApi(reply) {
  const saved = [];
  const runs = [];
  const plugin = Object.create(helpers.BobLedgerToolsAnswerCardMixin.prototype);
  const leaf = (path) => ({ view: { file: { path }, save: async () => saved.push(path) } });
  Object.assign(plugin, {
    app: { workspace: { getLeavesOfType: () => ["a/sase_bob.md", "sase_bob_2.md", "question.md"].map(leaf) } },
    apiStatsBobPath: () => ({ path: "/bin/bob", source: "test" }),
    statsVaultBasePath: () => "/vault",
    answerCardExecFile: (file, args, options, done) => {
      runs.push({ file, args, vault: options.env.BOB_DIR });
      done(null, JSON.stringify(reply()), "");
    },
  });
  return { plugin, api: plugin.answerCardApi(), saved, runs };
}

test("file runs bob on the confirmed form and drops the draft only when it landed", async () => {
  let ok = false;
  const { report } = await fakeBob().ask({ root: "[[bob]]" });
  const { plugin, api, saved, runs } = makeApi(() => (ok
    ? { ...report, action: "filed", changed: true }
    : { ok: false, error: { code: "digest_mismatch", message: "the answer changed" } }));
  assert.equal(api.version, 2);
  const request = { locator: "a/sase_bob.md#^pair", expect: DIGEST, root: "[[bob]]" };
  const filing = {
    locator: request.locator, request, question: { note: "a/sase_bob.md" },
    form: { files: [{ path: "question/pair.md" }, { path: "question.md" }] },
  };
  plugin.answerCardDrafts().set(filing.locator, {});
  const refused = await api.file(filing);
  assert.deepEqual([refused.ok, refused.code, refused.message], [false, "digest_mismatch", "The answer changed."]);
  assert.equal(plugin.answerCardDrafts().size, 1);
  assert.deepEqual(saved, ["a/sase_bob.md", "question.md"], "only the notes bob reads or writes");
  ok = true;
  const filed = await api.file(filing);
  assert.deepEqual([filed.ok, filed.action, filed.changed], [true, "filed", true]);
  assert.equal(plugin.answerCardDrafts().size, 0);
  assert.equal(filed.form.root.link, "[[bob]]");
  assert.equal(runs[1].vault, "/vault");
  assert.ok(!runs[1].args.includes("--dry-run"));
});

test("open refuses a missing locator and finds a locator's note", async () => {
  const { api } = makeApi(() => ({}));
  assert.equal((await api.open({})).error.code, "invalid_locator");
  for (const [locator, note] of [
    ["sase_bob:pair", "sase_bob"], ["[[a/b#^pair]]", "a/b"], ["a/b.md#^pair", "a/b.md"], ["a/b.md@0123abcd~2", "a/b.md"],
  ]) assert.equal(helpers.answerCardNote(locator), note);
});

test("the bundle says it files by root, for bob-host-currency", () => {
  const bundle = require("node:fs").readFileSync(require.resolve("../plugins/bob-ledger-tools/main.js"), "utf8");
  assert.match(bundle, /bob-question-root-v1/);
});
