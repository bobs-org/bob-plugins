// The plan reader's side panel (`AgentPlanPanel`): decision controls, answer
// buttons that say what they send, the feedback box, and the lock around an
// answer. Nothing mounts it yet. Every plan here is synthetic.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { makeDom, fire } = require("./agent-card-dom.cjs");

const originalLoad = Module._load;
Module._load = function loadPlanPanelStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return { MarkdownRenderChild: class {}, Notice: class {}, Plugin: class {}, Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: JSON.parse };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect: { define: () => ({ of: (value) => ({ value }) }) }, RangeSetBuilder: class {} };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls) => ({ cls }) }, Decoration: { none: {}, widget: (spec) => spec, mark: (spec) => spec }, WidgetType: class {},
    };
  }
  if (request === "@codemirror/language") return { syntaxTree: () => ({ resolveInner: () => null }) };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers: h } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const LAYOUT = { ask: "Which layout?", choices: { wide: "One wide page", split: "Two panes" }, default: "wide", why: "Wide pages print better." };
const DRAFTS = { ask: "Keep the drafts?", default: false };
const LOG = { ask: "Update the log note?", memory: ["log.md", "web:release steps"], requested: "please keep the log current", default: true };
const DECISIONS = { layout: LAYOUT, keep_drafts: DRAFTS };

const answer = (id, label, feedbackMode = "none") => ({ id, selectedOptionIds: id.split("+"), label, feedbackMode, kind: "gate" });
const TALE = [answer("approve+commit", "Tale"), answer("reject", "Reject"), answer("feedback", "Send Feedback", "required")];

function planOf(decisions = DECISIONS, extra = {}) {
  const parsed = h.agentPlanDecisions({ decisions });
  assert.ok(parsed, "the fixture follows SASE's rules");
  return {
    state: "ready", isPlan: true, readable: true, decisions: parsed,
    counts: { total: parsed.length, memory: parsed.filter((decision) => decision.memory).length }, ...extra,
  };
}

// A mounted panel, with what it reported and shorthands for its controls.
function mount(settings = {}) {
  const doc = makeDom();
  doc.body = doc.createElement("body");
  const seen = { changes: [], drafts: [], answers: [] };
  const panel = new h.AgentPlanPanel(doc, {
    plan: planOf(),
    options: TALE,
    onChange: (values, id) => seen.changes.push([values, id]),
    onFeedback: (text) => seen.drafts.push(text),
    onAnswer: (option, feedback, values) => { seen.answers.push([option.id, feedback, values]); return false; },
    ...settings,
  });
  doc.body.appendChild(panel.el);
  const all = (selector) => panel.el.querySelectorAll(selector);
  const texts = (selector) => all(selector).map((node) => node.textContent);
  return {
    doc, panel, seen, all, texts,
    group: (at) => all("fieldset")[at],
    radios: (at) => all("fieldset")[at].querySelectorAll("input"),
    pick(at, choice) {
      const radios = this.radios(at);
      radios.forEach((radio, index) => { radio.checked = index === choice; });
      fire(radios[choice], "change");
    },
    checked(at) { return this.radios(at).map((radio) => radio.checked); },
    button: (label) => all("button").find((button) => button.textContent.startsWith(label)),
    async click(label) { fire(this.button(label), "click"); await settle(); },
    box: () => all("textarea")[0],
    type(text) { this.box().value = text; fire(this.box(), "input"); },
    async key(details) { const event = fire(this.box(), "keydown", { key: "Enter", ...details }); await settle(); return event; },
    controls: () => all("input,textarea,button"),
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const byId = (ui, id) => ui.all(`[id="${id}"]`);

test("PP-decisions-1: a toggle is Yes or No and a choice is a list, with the default marked and chosen", () => {
  const ui = mount();
  assert.deepEqual(ui.texts("legend"), ["Which layout?", "Keep the drafts?"]);
  assert.deepEqual(ui.group(0).querySelectorAll("label").map((row) => row.textContent), ["One wide page, default", "Two panes"]);
  assert.deepEqual(ui.group(1).querySelectorAll("label").map((row) => row.textContent), ["Yes", "No, default"]);
  assert.deepEqual([ui.checked(0), ui.checked(1)], [[true, false], [false, true]]);
  assert.match(ui.group(0).textContent, /Wide pages print better\./);
  assert.equal(ui.group(1).getAttribute("aria-describedby"), null, "nothing to say without a why");

  ui.pick(0, 1);
  ui.pick(1, 0);
  assert.deepEqual(ui.seen.changes, [
    [{ layout: "split", keep_drafts: false }, "layout"],
    [{ layout: "split", keep_drafts: true }, "keep_drafts"],
  ]);
  assert.deepEqual([ui.checked(0), ui.checked(1)], [[false, true], [true, false]]);
  assert.deepEqual(ui.group(0).querySelectorAll("label").map((row) => row.textContent), ["One wide page, default", "Two panes"], "the default stays marked");
  assert.deepEqual(ui.all("fieldset").map((group) => group.getAttribute("data-bob-agent-plan-changed")), ["true", "true"]);
  ui.pick(0, 1);
  assert.equal(ui.seen.changes.length, 2, "picking the same value again is not a change");

  // A reported value is a copy.
  ui.seen.changes[0][0].layout = "wide";
  ui.panel.values.layout = "wide";
  assert.equal(ui.panel.values.layout, "split");
});

test("PP-decisions-2: it starts from given values and drops any the plan does not list", () => {
  const ui = mount({ values: { layout: "split", keep_drafts: "yes", other: true } });
  assert.deepEqual(ui.panel.values, { layout: "split", keep_drafts: false });
  assert.deepEqual([ui.checked(0), ui.checked(1)], [[false, true], [false, true]]);
  assert.ok(ui.button("Tale · 1 of 2 decisions changed"));
});

test("PP-memory-3: a memory decision names its notes and says whose claim the quote is", () => {
  const corrects = { ask: "Fix the port note?", memory: ["ports.md"], corrects: "The port is 8080", default: false };
  const plain = { ask: "Add a style note?", memory: ["style.md"], default: false };
  const ui = mount({ plan: planOf({ log: LOG, fix: corrects, style: plain }) });
  assert.deepEqual(ui.texts("legend"), ["🧠 Update the log note?", "🧠 Fix the port note?", "🧠 Add a style note?"]);
  assert.ok(ui.all("legend").every((legend) => legend.children[0].getAttribute("aria-hidden") === "true"), "the mark is not read out");
  const about = ui.texts(".bob-agent-plan-about");
  assert.match(about[0], /^Changes memory: log\.md, web:release steps/);
  assert.match(about[0], /The agent quotes your request:please keep the log current$/);
  assert.match(about[1], /The agent says this is wrong:The port is 8080$/);
  assert.equal(about[2], "Changes memory: style.md");
  assert.deepEqual(ui.group(0).querySelectorAll("label").map((row) => row.textContent), ["Yes, default", "No"]);
});

test("PP-buttons-4: buttons keep the gate's labels, and only approve is highlighted and says what it sends", () => {
  const ui = mount();
  assert.deepEqual(ui.texts("button"), ["Tale · 2 decisions at their defaults", "Reject", "Send Feedback"]);
  assert.deepEqual(ui.texts("button.mod-cta"), ["Tale · 2 decisions at their defaults"]);
  ui.pick(0, 1);
  assert.deepEqual(ui.texts("button"), ["Tale · 1 of 2 decisions changed", "Reject", "Send Feedback"]);
  ui.pick(1, 0);
  assert.ok(ui.button("Tale · 2 of 2 decisions changed"));
  ui.pick(0, 0);
  ui.pick(1, 1);
  assert.ok(ui.button("Tale · 2 decisions at their defaults"), "back at the defaults");

  const one = mount({ plan: planOf({ layout: LAYOUT }), options: [answer("approve", "Epic"), ...TALE.slice(1)] });
  assert.ok(one.button("Epic · 1 decision at its default"));
  one.pick(0, 1);
  assert.ok(one.button("Epic · 1 decision changed"));

  const none = mount({ plan: planOf({}) });
  assert.deepEqual(none.texts("button"), ["Tale", "Reject", "Send Feedback"]);
  assert.deepEqual([none.panel.decisionsEl, none.texts("h3")], [null, ["Answer"]]);
});

test("PP-buttons-5: approve is missing, with the reason, when the decisions on it are not known", () => {
  const failed = { state: "failed", readable: false, decisions: [] };
  for (const [why, plan, buttons, problem] of [
    ["unreadable", planOf({}, { readable: false }), ["Reject", "Send Feedback"], h.AGENT_PLAN_PROBLEMS.unreadable],
    ["not loaded", { ...planOf(), ...failed }, ["Reject", "Send Feedback"], "This plan's decisions aren't loaded. Approve in SASE."],
    ["count unknown", { ...planOf(), ...failed, counts: null }, ["Reject", "Send Feedback"], "This plan's decisions aren't loaded. Approve in SASE."],
    ["not loaded, but it has none", { ...planOf({}), ...failed }, ["Tale", "Reject", "Send Feedback"], ""],
    ["another kind of gate", { ...planOf({}), ...failed, isPlan: false }, ["Tale", "Reject", "Send Feedback"], ""],
    ["no plan", null, ["Tale", "Reject", "Send Feedback"], ""],
  ]) {
    const ui = mount({ plan });
    assert.deepEqual(ui.texts("button"), buttons, why);
    assert.equal(ui.texts(".bob-agent-plan-problem").join(), problem, why);
    assert.equal(ui.all("fieldset").length, 0, why);
  }
  const rejectOnly = mount({ plan: planOf({}, { readable: false }), options: [TALE[1]] });
  assert.deepEqual(rejectOnly.texts(".bob-agent-plan-problem"), [], "nothing to explain when the gate has no approve");
  const locked = mount({ options: [] });
  assert.deepEqual([locked.panel.answerEl, locked.all("fieldset").length], [null, 2]);
  assert.ok(locked.controls().every((control) => control.disabled), "decisions nobody can send cannot be changed");
});

test("PP-answers-6: each button sends its option, the values on screen, and feedback only where it belongs", async () => {
  const ui = mount();
  ui.pick(0, 1);
  const values = { layout: "split", keep_drafts: false };
  ui.type("Use one pane");
  await ui.click("Tale");
  await ui.click("Reject");
  await ui.click("Send Feedback");
  assert.deepEqual(ui.seen.answers, [["approve+commit", "", values], ["reject", "", values], ["feedback", "Use one pane", values]]);
  assert.equal(ui.texts(".bob-agent-plan-feedback-hint")[0], "Sent only with Send Feedback, along with your decisions.");
  assert.equal(ui.box().value, "Use one pane", "an answer that failed keeps the text");
  assert.equal(await ui.panel.answer(answer("feedback", "Send Feedback", "required")), false, "only the gate's own options");
  assert.equal(ui.seen.answers.length, 3);

  // Another gate: text goes along with every answer that takes it.
  const custom = [answer("archive", "Archive", "optional"), answer("delete", "Delete", "optional")];
  const other = mount({ plan: null, options: custom });
  assert.equal(other.texts(".bob-agent-plan-feedback-hint")[0], "Sent with your answer.");
  await other.click("Archive");
  other.type("These four only");
  await other.click("Delete");
  assert.deepEqual(other.seen.answers, [["archive", "", {}], ["delete", "These four only", {}]]);
  assert.equal(mount({ plan: null, options: [answer("ok", "OK")] }).box(), undefined, "no box when no answer takes text");
});

test("PP-feedback-7: the box counts characters against the limit and never cuts text", async () => {
  const ui = mount({ feedback: "From last time" });
  const count = () => ui.texts(".bob-agent-plan-feedback-count")[0];
  assert.equal(ui.box().value, "From last time");
  assert.equal(count(), "14 / 2,000 characters");
  assert.equal(ui.box().getAttribute("maxlength"), null);
  ui.type("🌱".repeat(2000));
  assert.equal(count(), "2,000 / 2,000 characters", "counted as SASE counts them");
  assert.equal(ui.button("Send Feedback").disabled, false);
  ui.type("🌱".repeat(2001));
  assert.equal(count(), "2,001 / 2,000 characters · too long to send");
  assert.deepEqual([ui.button("Send Feedback").disabled, ui.button("Tale").disabled, ui.box().getAttribute("aria-invalid")], [true, false, "true"]);
  await ui.key({ ctrlKey: true });
  assert.deepEqual(ui.seen.answers, []);
  assert.deepEqual([ui.seen.drafts.length, ui.panel.feedback.length], [2, 4002], "the host hears about every edit");

  ui.type("  \n ");
  await ui.click("Send Feedback");
  assert.deepEqual(ui.seen.answers, []);
  assert.equal(ui.texts(".bob-agent-plan-feedback-hint")[0], "Write your feedback first.");
  assert.deepEqual([ui.doc.activeElement === ui.box(), ui.box().getAttribute("aria-invalid")], [true, "true"]);
  ui.type("Now");
  assert.match(ui.texts(".bob-agent-plan-feedback-hint")[0], /^Sent only with/);
  assert.equal(ui.box().getAttribute("aria-invalid"), "false");
});

test("PP-feedback-8: Ctrl+Enter or Cmd+Enter sends feedback, and no other key does", async () => {
  const ui = mount();
  ui.type("Shorter, please");
  for (const details of [{}, { shiftKey: true }, { key: "s", ctrlKey: true }, { ctrlKey: true, isComposing: true }, { ctrlKey: true, repeat: true }]) {
    const event = await ui.key(details);
    assert.deepEqual([event.defaultPrevented, ui.seen.answers.length], [false, 0], JSON.stringify(details));
  }
  for (const details of [{ ctrlKey: true }, { metaKey: true }]) {
    const event = await ui.key(details);
    assert.deepEqual([event.defaultPrevented, event.stopped], [true, true], "the card never sees it");
  }
  assert.deepEqual(ui.seen.answers.map(([id, text]) => [id, text]), [["feedback", "Shorter, please"], ["feedback", "Shorter, please"]]);
  assert.equal(ui.button("Send Feedback").getAttribute("aria-keyshortcuts"), "Control+Enter Meta+Enter");

  // The key never guesses between answers, and never approves.
  for (const options of [
    [answer("no", "No", "required"), answer("later", "Later", "required")],
    [answer("a", "A", "optional"), answer("b", "B", "optional")],
    [answer("approve", "Approve", "required")],
  ]) {
    const other = mount({ plan: null, options });
    other.type("Text");
    await other.key({ ctrlKey: true });
    assert.deepEqual(other.seen.answers, []);
  }
});

test("PP-feedback-8b: feedback by keyboard shows Sending… only on its button", async () => {
  let finish;
  const ui = mount({ onAnswer: () => new Promise((resolve) => { finish = resolve; }) });
  ui.type("Shorter, please");
  const key = fire(ui.box(), "keydown", { key: "Enter", ctrlKey: true });
  assert.equal(key.defaultPrevented, true);
  await settle();
  assert.ok(ui.button("Sending…"), "the feedback button reads Sending…");
  assert.equal(ui.texts("button").filter((text) => text === "Sending…").length, 1);
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "true");
  finish(false);
  await settle();
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "false");
  assert.ok(ui.button("Send Feedback"), "the label is restored");
  assert.equal(ui.box().value, "Shorter, please", "feedback is kept");
});

test("PP-lock-9: one lock covers every control while an answer is in flight", async () => {
  let finish;
  const calls = [];
  const ui = mount({ onAnswer: (option) => { calls.push(option.id); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); } });
  assert.equal(ui.controls().length, 8);
  const locked = () => ui.controls().map((control) => Boolean(control.disabled));
  const all = (value) => ui.controls().map(() => value);
  ui.type("Kept");
  ui.pick(0, 1);
  ui.button("Tale").focus();
  fire(ui.button("Tale"), "click");
  assert.deepEqual(locked(), all(true), "locked before the click returns");
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "true");
  assert.ok(ui.button("Sending…"), "only the pressed button reads Sending…");
  assert.equal(ui.texts("button").filter((text) => text === "Sending…").length, 1);

  // Nothing gets through, by any route.
  fire(ui.button("Sending…"), "click");
  await ui.key({ ctrlKey: true });
  assert.equal(await ui.panel.answer(TALE[1]), false);
  const changes = ui.seen.changes.length;
  ui.pick(1, 0);
  assert.deepEqual([calls, ui.seen.changes.length, ui.panel.values.keep_drafts], [["approve+commit"], changes, false]);
  assert.equal(ui.panel.focusFeedback(), false);

  ui.doc.activeElement = ui.doc.body; // What a browser does when a focused button is disabled.
  finish.resolve(false);
  await settle();
  assert.deepEqual(locked(), all(false));
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "false");
  assert.ok(ui.button("Tale · 1 of 2 decisions changed"), "a refusal restores the label with its count");
  assert.deepEqual([ui.box().value, ui.panel.values.layout], ["Kept", "split"], "the text and values are kept");
  assert.equal(ui.doc.activeElement, ui.button("Tale"), "focus comes back");

  // Focus that moved elsewhere stays there, and a thrown error also unlocks.
  fire(ui.button("Reject"), "click");
  assert.ok(ui.button("Sending…"), "a direct choice also reads Sending…");
  const elsewhere = ui.doc.createElement("div");
  elsewhere.focus();
  finish.reject(new Error("down"));
  await settle();
  assert.deepEqual([locked(), ui.doc.activeElement === elsewhere], [all(false), true]);
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "false");

  fire(ui.button("Tale"), "click");
  finish.resolve(true);
  await settle();
  assert.deepEqual(locked(), all(true), "an accepted answer stays locked");
  assert.equal(ui.panel.el.getAttribute("aria-busy"), "false", "no stuck busy state");
  assert.ok(ui.button("Tale · 1 of 2 decisions changed"), "the label is restored, locked separately");
});

test("PP-lock-10: the host's lock and the answer's lock do not release each other", async () => {
  let finish;
  const ui = mount({ onAnswer: () => new Promise((resolve) => { finish = resolve; }) });
  const locked = () => ui.controls().every((control) => control.disabled);
  fire(ui.button("Reject"), "click");
  ui.panel.setLocked(true); // Such as "This plan changed".
  finish(false);
  await settle();
  assert.equal(locked(), true);
  ui.panel.setLocked(false);
  assert.equal(ui.controls().some((control) => control.disabled), false);
  fire(ui.button("Reject"), "click");
  ui.panel.setLocked(false);
  assert.equal(locked(), true);
  finish(false);
  await settle();
  assert.equal(ui.panel.focusFeedback(), true);
  assert.equal(ui.doc.activeElement, ui.box());
});

test("PP-limits-11: five decisions of five long choices each stay separate and whole", () => {
  const long = (text, length) => (text + " " + "long ".repeat(40)).slice(0, length - 1) + "x";
  const decisions = Object.fromEntries(["a", "b", "c", "d", "e"].map((id) => [id, {
    ask: long("Ask " + id, 120), why: long("Why " + id, 100), default: "k3",
    choices: Object.fromEntries([1, 2, 3, 4, 5].map((n) => ["k" + n, long(`Choice ${id}${n}`, 100)])),
  }]));
  const label = "Approve and " + "commit ".repeat(20).trim();
  const ui = mount({ plan: planOf(decisions), options: [answer("approve+commit", label), ...TALE.slice(1)] });
  assert.deepEqual(ui.texts("legend"), Object.values(decisions).map((decision) => decision.ask));
  assert.equal(ui.all("input").length, 25);
  const names = ui.all("fieldset").map((_group, at) => new Set(ui.radios(at).map((radio) => radio.getAttribute("name"))));
  assert.ok(names.every((set) => set.size === 1), "one name per question");
  assert.equal(new Set(names.flatMap((set) => [...set])).size, 5, "and a different one for each");
  Object.values(decisions).forEach((decision, at) => {
    assert.deepEqual(ui.group(at).querySelectorAll("label").map((row) => row.textContent.replace(/, default$/, "")), Object.values(decision.choices));
  });
  ui.pick(0, 0);
  ui.pick(4, 4);
  assert.equal(ui.button("Approve").textContent, label + " · 2 of 5 decisions changed");
  assert.deepEqual(ui.panel.values, { a: "k1", b: "k3", c: "k3", d: "k3", e: "k5" });
});

test("PP-names-12: every control has a name, and descriptions point at real text", () => {
  const plan = planOf({ ...DECISIONS, log: LOG });
  const ui = mount({ plan });
  // Two panels on one page, such as during a reload, must not share radio groups.
  const second = new h.AgentPlanPanel(ui.doc, { plan, options: TALE });
  ui.doc.body.appendChild(second.el);
  const ids = ui.doc.body.querySelectorAll("[id]").map((node) => node.getAttribute("id"));
  assert.equal(new Set(ids).size, ids.length);
  assert.notEqual(second.el.querySelector("input").getAttribute("name"), ui.radios(0)[0].getAttribute("name"));

  for (const group of ui.all("fieldset")) {
    assert.equal(group.children[0].tagName, "LEGEND", "a legend names its group only as the first child");
    for (const radio of group.querySelectorAll("input")) {
      assert.equal(radio.getAttribute("type"), "radio");
      assert.match(radio.closest("label").textContent, /\S/);
    }
  }
  const [label] = ui.all(`label[for="${ui.box().getAttribute("id")}"]`);
  assert.equal(label.textContent, "Feedback");
  assert.ok(ui.all("button").every((button) => /\S/.test(button.textContent) && button.getAttribute("type") === "button"));
  assert.ok(ui.all("section").every((section) => /^(Decisions|Answer)$/.test(byId(ui, section.getAttribute("aria-labelledby"))[0].textContent)));
  const described = ui.all("[aria-describedby]");
  assert.equal(described.length, 3, "two decisions with something to say, and the box");
  for (const node of described) {
    for (const id of node.getAttribute("aria-describedby").split(" ")) assert.match(byId(ui, id)[0].textContent, /\S/, id);
  }
  assert.equal(ui.all("[aria-live]").length, 0, "the reader announces; the panel does not");
});

test("PP-private-13: plan text and typed feedback never reach an attribute", () => {
  const ui = mount({ plan: planOf({ ...DECISIONS, log: LOG }) });
  ui.type("Private feedback");
  ui.pick(0, 1);
  const attributes = ui.all("[class],[id],[name],[type],[for]").flatMap((node) => Object.values(node.attrs)).join("\n");
  for (const text of ["layout", "keep_drafts", "wide", "split", "Which", "Wide pages", "Two panes", "log.md", "release", "please keep", "Private"]) {
    assert.equal(attributes.includes(text), false, text);
  }
});
