// The Answer Card before bob has answered, and closing without a record
// (docs/develop/plugin-apis.md, "Answer Card v3"): what an early key may
// accept, what the note alone can show, and what `api.answers` hands back.
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  BOB, DIGEST, HELD, NO_ANSWER, NO_ROOT, asRoot, dom, fakeBob, helpers, hold, makeApi, open, settle,
} = require("./answer-card-harness.cjs");
const { click } = dom;

const CTRL = { ctrlKey: true };
const LATER = "sha256:" + "5".repeat(64);
const MOVED = "The answer on the task just changed. Read it again.";
const READ = { text: HELD.text, details: HELD.details, stamp: HELD.stamp, signer: HELD.signer };
const NOTHING = { text: "", details: [], stamp: null, signer: null };

// A card that shows what the note says, over a bob that answers on `release`.
async function early(bob, options = {}) {
  const form = hold(bob.ask);
  const plan = hold(bob.askDecline);
  const card = await open(bob, {
    title: "How do I pair the gateway?", note: "sase_bob.md", answer: READ, ask: form, askDecline: plan, ...options,
  });
  const button = card.modal.declineButton;
  return { ...card, form, plan, offered: () => !button.hidden, button };
}

test("the answer is on the card before bob replies, and the root follows", async () => {
  const bob = fakeBob();
  const card = await early(bob);
  assert.equal(card.modal.formEl.hidden, false);
  assert.equal(card.modal.questionEl.textContent, "How do I pair the gateway?");
  assert.equal(card.field("answer").value, HELD.text);
  assert.equal(card.modal.authorEl.textContent, "🤖 athena.k3 · 19:30");
  assert.equal(card.modal.heldEl.children[0].textContent, "+ 2 details go into the record's notes");
  const root = card.field("root");
  assert.deepEqual([root.value, root.readOnly, root.getAttribute("placeholder")], ["", true, "Looking it up…"]);
  assert.equal(card.modal.contentEl.getAttribute("aria-busy"), "true");
  assert.equal(card.focus(), "answer and close");
  await card.form.release();
  assert.deepEqual([root.value, root.readOnly], ["Dev", false]);
  assert.equal(card.modal.contentEl.getAttribute("aria-busy"), "false");
  assert.equal(card.message(), "");
  await card.press("Enter");
  assert.equal(card.results.length, 1);
  assert.equal(bob.calls.length, 1, "an unchanged card asks bob once");
});

test("an early Enter files as soon as the form says what the card shows", async () => {
  const card = await early(fakeBob());
  await card.press("Enter");
  await card.press("Enter");
  assert.equal(card.results.length, 0);
  await card.form.release();
  assert.equal(card.results[0].filing.request.expect, DIGEST);

  // What is missing still comes first.
  const rootless = await early(fakeBob(NO_ROOT));
  await rootless.press("Enter");
  await rootless.form.release();
  assert.deepEqual([rootless.results.length, rootless.focus()], [0, "root"]);
  const empty = await early(fakeBob(NO_ANSWER), { answer: NOTHING });
  assert.equal(empty.focus(), "answer");
  await empty.press("Enter");
  assert.equal(empty.message(), "Write an answer in one line.");
  await empty.form.release();
  assert.equal(empty.results.length, 0);
});

test("an early Enter never accepts an answer the card has not shown", async () => {
  const moved = await early(fakeBob({ answer: { ...HELD, text: "Use the app." } }));
  await moved.press("Enter");
  await moved.form.release();
  assert.deepEqual([moved.results.length, moved.field("answer").value, moved.message()], [0, "Use the app.", MOVED]);
  await moved.press("Enter");
  assert.equal(moved.results.length, 1);

  const details = await early(fakeBob({ answer: { ...HELD, details: [] } }));
  await details.press("Enter");
  await details.form.release();
  assert.deepEqual([details.results.length, details.message()], [0, MOVED]);

  const difference = { task: HELD.text, record: "Use the app." };
  const differs = await early(fakeBob({ difference, action: "update" }));
  await differs.press("Enter");
  await differs.form.release();
  assert.deepEqual([differs.results.length, differs.modal.choiceButtons.length], [0, 2]);

  // An edit after the Enter takes it back.
  const edited = await early(fakeBob());
  await edited.press("Enter");
  edited.field("answer").focus();
  await edited.type("Mine.");
  await edited.form.release();
  assert.equal(edited.results.length, 0);
});

test("the form fills only what nobody touched", async () => {
  const card = await early(fakeBob());
  await card.press("Tab");
  assert.equal(card.focus(), "answer", "Tab goes round what is there");
  const answer = card.field("answer");
  await card.type("Mine.");
  await card.press("Enter", { shiftKey: true });
  await card.type("A detail.");
  const [detail] = card.modal.detailInputs;
  await card.form.release();
  assert.deepEqual([answer.value, detail.value, card.field("root").value], ["Mine.", "A detail.", "Dev"]);
  assert.equal(card.modal.detailInputs[0], detail, "the field itself stays, with its caret");
  assert.equal(dom.activeElement, detail);
  assert.equal(card.message(), "");
  await card.press("Enter");
  await card.form.release();
  const { request } = card.results[0].filing;
  assert.deepEqual([request.answer, request.details], ["Mine.", ["A detail."]]);
});

test("typed text over an answer that changed meanwhile keeps both", async () => {
  const card = await early(fakeBob({ answer: { ...HELD, text: "Use the app." } }));
  card.field("answer").focus();
  await card.type("Mine.");
  await card.form.release();
  assert.equal(card.field("answer").value, "Mine.");
  assert.deepEqual(card.modal.choiceButtons.map((button) => button.answerText), ["Use the app."]);
});

test("what was typed outlives a form that never came", async () => {
  const drafts = new Map();
  const bob = fakeBob({ failure: { code: "lock_busy", message: "The vault is busy." } });
  const card = await early(bob, { drafts });
  card.field("answer").focus();
  await card.type("Mine.");
  await card.form.release();
  assert.deepEqual([card.message(), card.field("answer").value, card.focus()], ["The vault is busy.", "Mine.", "answer"]);
  assert.equal(card.field("root").getAttribute("placeholder"), "Not known yet");
  assert.equal(card.modal.confirmButton.labelEl.textContent, "try again");
  await card.press("Escape");
  assert.equal(card.results[0].error.code, "lock_busy");
  bob.failure = null;
  const again = await early(bob, { drafts });
  assert.equal(again.field("answer").value, "Mine.");
  await again.form.release();
  assert.deepEqual([again.field("answer").value, again.modal.choiceButtons.length], ["Mine.", 0]);
  await again.press("Escape");
  assert.deepEqual([...drafts.keys()], ["sase_bob.md#^pair"], "kept under bob's name for the question");
  // Answered by someone else since: the draft stays, and so does the choice.
  bob.answer = { ...HELD, text: "Use the app." };
  bob.digest = LATER;
  const later = await early(bob, { drafts, locator: "sase_bob.md#^pair", answer: { ...READ, text: "Use the app." } });
  assert.equal(later.field("answer").value, "Mine.");
  await later.form.release();
  assert.equal(later.modal.choiceButtons.length, 1);
});

test("an edited card is checked once typing rests, and Enter uses that", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bob = fakeBob();
  const card = await open(bob);
  card.field("answer").focus();
  await card.type("One.");
  await card.type("Two.");
  assert.equal(bob.calls.length, 1);
  t.mock.timers.tick(350);
  await settle();
  assert.deepEqual(bob.calls.map(({ answer }) => answer), [undefined, "Two."]);
  await card.press("Enter");
  assert.equal(bob.calls.length, 2);
  assert.equal(card.results[0].filing.request.answer, "Two.");
});

test("the guard of the form that was read goes along with the filing", async () => {
  const card = await open(fakeBob({ guard: "g1" }));
  await card.press("Enter");
  assert.equal(card.results[0].filing.request.guard, "g1");
});

test("Ctrl+D closes without a record, before and after the form", async () => {
  for (const released of [false, true]) {
    const bob = fakeBob();
    const card = await early(bob);
    if (released) await card.form.release();
    assert.equal(card.offered(), true);
    assert.equal((await card.press("d", CTRL)).defaultPrevented, true);
    assert.equal(card.results.length, 0);
    await card.plan.release();
    const [{ filing }] = card.results;
    assert.deepEqual([filing.declined, filing.noteEdit.after, filing.form], [true, ["b"], undefined]);
    assert.equal(filing.locator, "sase_bob.md#^pair");
    assert.equal(filing.request.expect, DIGEST, "a later plan names the answer that was read");
    assert.deepEqual([bob.declines[0].answer, bob.declines[0].details], ["", []]);
    assert.equal(bob.declines[0].expect, released ? DIGEST : "");
  }
  const clicked = await early(fakeBob());
  click(clicked.button);
  await clicked.plan.release();
  assert.equal(clicked.results.length, 1);
});

test("Ctrl+D takes what was typed, and needs no answer", async () => {
  const bob = fakeBob(NO_ANSWER);
  const card = await early(bob, { answer: NOTHING });
  await card.press("d", CTRL);
  await card.plan.release();
  assert.equal(card.results[0].filing.request.expect, "none");
  const typed = await early(bob, { answer: NOTHING });
  await typed.type("Port 8080.");
  await typed.press("Enter", { shiftKey: true });
  await typed.type("On the tailnet.");
  await typed.press("d", CTRL);
  await typed.plan.release();
  assert.deepEqual([bob.declines[1].answer, bob.declines[1].details], ["Port 8080.", ["On the tailnet."]]);
  assert.equal(typed.results.length, 1);
  // An answer on the task can be changed, not cleared.
  const cleared = await early(fakeBob());
  cleared.field("answer").focus();
  await cleared.type("");
  await cleared.press("d", CTRL);
  assert.match(cleared.message(), /^Bob can't clear an answer/);
  assert.equal(cleared.focus(), "answer");
});

test("Ctrl+D works when bob gave no form", async () => {
  const card = await early(fakeBob({ failure: { code: "album_invalid", message: "The album is broken." } }));
  await card.form.release();
  assert.equal(card.offered(), true);
  await card.press("d", CTRL);
  await card.plan.release();
  assert.equal(card.results[0].filing.declined, true);
});

test("Ctrl+D never accepts an answer the card has not shown", async () => {
  const bob = fakeBob({ answer: { ...HELD, text: "Use the app." } });
  const card = await early(bob);
  await card.press("d", CTRL);
  await card.plan.release();
  assert.deepEqual([card.results.length, card.field("answer").value, card.message()], [0, "Use the app.", MOVED]);
  await card.press("d", CTRL);
  await card.plan.release();
  assert.equal(card.results.length, 1);

  // A caller that gave no text gets the answer shown first.
  const blank = await early(bob, { answer: null });
  await blank.press("d", CTRL);
  await blank.plan.release();
  assert.deepEqual([blank.results.length, blank.field("answer").value], [0, "Use the app."]);

  // It changed after the form was read.
  const late = await early(bob);
  await late.form.release();
  bob.answer = HELD;
  bob.digest = LATER;
  await late.press("d", CTRL);
  await late.plan.release();
  await late.form.release();
  assert.deepEqual([late.results.length, late.field("answer").value, late.message()], [0, HELD.text, MOVED]);
});

test("held keys never decline, and the last key pressed counts", async () => {
  const bob = fakeBob();
  const card = await early(bob, { openingKeys: ["Control", "Enter"] });
  await card.press("d", { ...CTRL, repeat: true });
  await card.press("d", { ctrlKey: true, shiftKey: true });
  assert.equal(bob.declines.length, 0);
  await card.press("d", CTRL);
  await card.press("d", CTRL);
  await card.press("Enter");
  await card.plan.release();
  assert.equal(card.results.length, 0, "Enter came last");
  await card.form.release();
  assert.equal(card.results[0].filing.declined, undefined);
  const back = await early(bob);
  await back.press("Enter");
  await back.press("d", CTRL);
  await back.form.release();
  assert.equal(back.results.length, 0);
  await back.plan.release();
  assert.equal(back.results[0].filing.declined, true);
});

test("a question with a record is closed with Enter", async () => {
  const filed = await early(fakeBob({ action: "update" }), { filed: true });
  assert.equal(filed.offered(), false);
  await filed.press("d", CTRL);
  assert.equal(filed.message(), "This question already has a record. Press Enter to close it.");
  const bob = fakeBob({ declineFailure: { code: "answer_filed", message: "It has a record." } });
  const card = await early(bob);
  await card.press("d", CTRL);
  await card.plan.release();
  assert.deepEqual([card.message(), card.offered(), card.results.length], ["It has a record.", false, 0]);
  await card.press("Tab");
  await card.press("Tab");
  assert.equal(bob.declines.length, 1);
});

test("nothing is offered to a caller that did not ask for it", async () => {
  const bob = fakeBob();
  const card = await open(bob);
  assert.equal(card.modal.declineButton.hidden, true);
  assert.equal((await card.press("d", CTRL)).defaultPrevented, false);
  assert.equal(bob.declines.length, 0);
});

test("a bob that cannot decline says so and changes nothing", async () => {
  const reply = helpers.answerCardDecodeDecline("", "error: unrecognized subcommand 'decline'\n\nUsage: bob questions [COMMAND]");
  assert.equal(reply.code, "unsupported");
  const card = await early(fakeBob({ declineFailure: { code: reply.code, message: reply.message } }));
  await card.form.release();
  await card.press("d", CTRL);
  await card.plan.release();
  assert.match(card.message(), /Update bob, or press Enter to file the answer\.$/);
  await card.press("Enter");
  assert.equal(card.results[0].filing.form.ready, true, "Enter still files");
  const decode = (value) => helpers.answerCardDecodeDecline(JSON.stringify(value), "");
  assert.equal(decode({ ok: true, question: { locator: "a" }, note_edit: null }).ok, true);
  assert.equal(decode({ ok: true, question: { locator: "a" } }).code, "bad-shape");
});

test("the arguments of a decline and of a filing that leaves the note", () => {
  const request = { locator: "a.md#^b", expect: "none", answer: "-d", details: ["-n"], guard: "g", leaveNote: true };
  assert.deepEqual(helpers.answerCardArgs({ ...request, guard: "", leaveNote: false }, true, "decline"), [
    "questions", "decline", "--format=json", "--dry-run", "--expect=none", "--answer=-d", "--note=-n", "--", "a.md#^b",
  ]);
  assert.deepEqual(helpers.answerCardArgs(request, false), [
    "questions", "file", "--format=json", "--leave-note", "--expect=none", "--guard=g", "--answer=-d", "--note=-n", "--", "a.md#^b",
  ]);
});

const EDIT = { path: "a/sase_bob.md", line: 1, before: ["a"], after: ["b"] };
const QUESTION = { locator: "a/sase_bob.md#^pair", note: "a/sase_bob.md", title: "Pair?" };

test("finish hands back a planned decline, and plans again when asked to", async () => {
  let reply = { ok: true, question: QUESTION, note_edit: { ...EDIT, line: 9 } };
  const { plugin, api, runs } = makeApi(() => reply);
  const filing = {
    locator: QUESTION.locator, question: QUESTION, declined: true, noteEdit: EDIT, opened: { decline: true, leaveNote: false },
    request: { locator: QUESTION.locator, expect: DIGEST, answer: "", details: [] },
  };
  const drafts = plugin.answerCardDrafts();
  drafts.set(filing.locator, {});
  assert.deepEqual(await api.finish(filing), { ok: true, action: "declined", changed: true, question: QUESTION, noteEdit: EDIT });
  assert.equal(runs.length, 0);
  assert.equal((await api.finish(filing, { fresh: true })).noteEdit.line, 9);
  assert.ok(runs[0].args.includes("decline") && runs[0].args.includes("--dry-run") && runs[0].args.includes(`--expect=${DIGEST}`));
  assert.equal(drafts.size, 1, "kept until the note has it");
  api.applied(filing);
  assert.equal(drafts.size, 0);

  // The answer changed: the card comes back with the reason and both choices.
  const asked = [];
  plugin.answerCardOpen = async (request) => { asked.push(request); return { cancel: true, error: null }; };
  reply = { ok: false, error: { code: "digest_mismatch", message: "the answer changed" } };
  assert.equal((await api.finish(filing, { fresh: true })).cancel, true);
  assert.deepEqual(asked, [{
    locator: QUESTION.locator, title: "Pair?", note: "a/sase_bob.md", error: "The answer changed.", decline: true, leaveNote: false,
  }]);
});

test("a filing that leaves the note returns its change and keeps the draft", async () => {
  const { report } = await fakeBob().ask({});
  let edit = EDIT;
  const { plugin, api, runs } = makeApi(() => ({ ...report, action: "filed", changed: true, note_edit: edit }));
  const old = "a/sase_bob.md@0123abcd";
  const filing = {
    locator: old, question: { ...QUESTION, locator: old }, form: report.form, opened: { decline: true, leaveNote: true },
    idEdit: { ...EDIT, after: ["- [ ] #task Pair? ^pair"] },
    request: { locator: old, expect: DIGEST, guard: "g" },
  };
  const drafts = plugin.answerCardDrafts();
  drafts.set(old, {});
  assert.deepEqual((await api.file(filing)).noteEdit, EDIT);
  assert.deepEqual(runs[0].args.slice(-1), ["a/sase_bob.md#^pair"], "by the block ID that the caller has saved");
  assert.ok(runs[0].args.includes("--leave-note") && runs[0].args.includes("--guard=g"));
  assert.equal(drafts.size, 1);
  edit = null;
  assert.equal((await api.file(filing)).noteEdit, null);
  assert.equal(drafts.size, 0, "nothing is left to apply");
});

test("a changed root or record is worded for a reader", async () => {
  const { api } = makeApi(() => ({ ok: false, error: { code: "form_changed", message: "read it again with --dry-run" } }));
  const { report } = await fakeBob().ask({});
  const reply = await api.file({ locator: "a:b", request: { locator: "a:b" }, question: QUESTION, form: report.form });
  assert.equal(reply.message, "The question's root or its record just changed. Check it again.");
});

// ---------------------------------------------------------------- the note

const TASK = "- [/] #task Pair? [type:: QUESTION] ^pair";
const under = (...rows) => helpers.taskAnswerRead([TASK, ...rows].join("\n"), 1);
const bullet = (text) => `\t- 🅰️ **ANSWER:**${text}`;

test("an answer reads from its note as bob reads it", () => {
  assert.deepEqual(under(bullet(" *2026-12-22 19:30 · 🤖 athena.k3* — Run `pair`. · [[question/pair|❓ record]]"), "\t\t- One.", "\t\t\t- Two."), {
    text: "Run `pair`.", details: [{ depth: 1, text: "One." }, { depth: 2, text: "Two." }],
    stamp: "2026-12-22 19:30", signer: "athena.k3",
  });
  for (const [body, text, stamp = null] of [
    [" Yes.", "Yes."],
    [" 2027-01-05: the release", "2027-01-05: the release"],
    [" *2026-12-22 19:30* — ", "", "2026-12-22 19:30"],
    [" *2026-12-22 19:30*", "", "2026-12-22 19:30"],
    [" *2026-12-22 19:30* · ❓ no record", "", "2026-12-22 19:30"],
    [" Yes. · ❓ no record", "Yes."],
    [" Yes. · [[a|❓ record]] · ❓ no record", "Yes."],
    [" Yes. · ❓ no record · [[a|❓ record]]", "Yes."],
    [" There is ❓ no record", "There is ❓ no record"],
    [" See [[pair|the note]]", "See [[pair|the note]]"],
    [" See ![[pair|❓ record]]", "See ![[pair|❓ record]]"],
    ["", ""],
  ]) {
    const read = under(bullet(body));
    assert.deepEqual([read.text, read.stamp, read.signer], [text, stamp, null], body);
  }
  assert.deepEqual(under(), { text: "", details: [], stamp: null, signer: null });
  assert.equal(under(bullet(" A."), bullet(" B.")), null, "bob refuses two answers");
  assert.equal(helpers.taskAnswerRead(TASK, 2), null);
  assert.equal(helpers.taskAnswerRead([TASK, "\t- Note", `\t${bullet(" No.")}`].join("\n"), 1).text, "");
});

test("code and wrapped lines stay with their detail, and a nested task is left out", () => {
  assert.deepEqual(under(
    bullet(" Like this."), "\t\t- First:", "\t\t  more of it.", "", "\t\t```sh", "\t\tif x; then", "\t\t  bob pair", "", "\t\tfi", "\t\t```",
    "\t- A later note.",
  ).details, [{ depth: 1, text: "First:\n  more of it." }, { depth: 1, text: "```sh\nif x; then\n  bob pair\n\nfi\n```" }]);
  assert.deepEqual(under(bullet(" A."), "\t\t- B.", "\t\t- [ ] #task C ^c", "\t\t\t- D."), {
    text: "A.", details: [{ depth: 1, text: "B." }], stamp: null, signer: null,
  });
});

test("only the mark itself is muted, in both views", () => {
  const at = (body) => {
    const line = bullet(body);
    const range = helpers.taskAnswerNoRecordRange(line);
    return range && [line.slice(0, range.from).at(-2), line.slice(range.from, range.to)];
  };
  assert.deepEqual(at(" Yes. · ❓ no record"), ["·", "❓ no record"]);
  assert.deepEqual(at(" *2026-12-30 14:05* · ❓ no record  "), ["·", "❓ no record"]);
  for (const body of [" There is ❓ no record", " Yes.", " Yes. · [[a|❓ record]]"]) assert.equal(at(body), null, body);
  assert.equal(helpers.taskAnswerNoRecordRange("\t- Yes. · ❓ no record"), null, "a note is a note");

  const { h } = require("./task-todos-dom.cjs").dom();
  const row = h("li", {}, "🅰️ ", h("strong", {}, "ANSWER:"), " Yes. · ❓ no record\n", h("ul", {}, h("li", {}, "x · ❓ no record")));
  helpers.taskAnswerWrapNoRecord(row);
  const marks = row.querySelectorAll(".bob-answer-no-record");
  assert.deepEqual(marks.map((mark) => [mark.textContent, mark.parentNode === row]), [["❓ no record", true]]);
  assert.equal(row.textContent, "🅰️ ANSWER: Yes. · ❓ no record\nx · ❓ no record");
  helpers.taskAnswerWrapNoRecord(h("li", {}, "Yes."));
});

test("a card with another root than the task's keeps it out of a decline", async () => {
  const bob = fakeBob();
  const card = await early(bob);
  await card.form.release();
  card.field("root").focus();
  await card.type("bob");
  await card.press("Enter");
  assert.equal(card.modal.values.root.link, asRoot(BOB).link);
  await card.press("d", CTRL);
  assert.deepEqual(Object.keys(bob.declines[0] || {}), [], "held until released");
  await card.plan.release();
  assert.deepEqual(Object.keys(bob.declines[0]), ["locator", "expect", "answer", "details"]);
  assert.equal(card.results.length, 1);
});
