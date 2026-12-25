// The plan reader (`AgentPlanReader`): the card's row, the page, the decisions
// and answers beside it, the keys, and each loading and failure state. Injected
// transports only; every plan here is synthetic.
const assert = require("node:assert/strict");
const test = require("node:test");
const { fire } = require("./agent-card-dom.cjs");
const {
  h, notices, tick, NOTIFICATION, DECISIONS, TALE_BRANCHES, planText, planFile, option, gateBody, fileReply, errorReply, gateway, openCard, everything,
} = require("./agent-plan-harness.cjs");

const BODY = [
  "# Synthetic plan", "", "Opening words.", "", "## Layout", "",
  "> [!decision] layout = wide", "> One page.", "", "> [!decision] layout = split", "> Two panes.", "",
  "## Log", "", "> [!decision] keep_log", "> Add a line.", "", "```dataviewjs", "alert(1)", "```", "",
].join("\n");
const TEXT = planText(DECISIONS, BODY);
const PLAIN_NOTES = ["Tale ready for review: synthetic.md"];
const plainGate = (extra) => gateBody({ notes: PLAIN_NOTES, ...extra });
const PLAIN_TEXT = planText(null, "# Plan\n\nNo questions.\n");
const plans = (script = {}) => gateway({ plan: [fileReply(TEXT)], ...script });

// An open card with shorthands for its row and its reader.
async function open(server = plans(), plugin = null) {
  const card = await openCard(server, plugin);
  const { modal, doc } = card;
  const find = (selector) => modal.contentEl.querySelectorAll(selector);
  const ui = {
    ...card, server, find,
    row: () => find(".bob-agent-plan-row")[0],
    offers: () => card.buttons("option").map((button) => button.textContent),
    reader: () => modal.planReader,
    page: () => modal.planReader.pageEl,
    side: () => modal.planReader.sideEl,
    status: () => modal.planReader.statusEl.textContent,
    quiet: () => modal.planReader.noticeEl.getAttribute("data-bob-agent-plan-quiet") === "true",
    button: (label) => modal.planReader.el.querySelectorAll("button").find((button) => button.textContent.startsWith(label)),
    async click(label) {
      const button = this.button(label);
      assert.ok(button, `${label} in: ${modal.planReader.el.textContent}`);
      fire(button, "click");
      await tick();
    },
    box: () => modal.planReader.panel.feedbackEl,
    type(text) { this.box().value = text; fire(this.box(), "input"); },
    pick(group, choice) {
      const radios = find("fieldset")[group].querySelectorAll("input");
      radios.forEach((radio, at) => { radio.checked = at === choice; });
      radios[choice].focus();
      fire(radios[choice], "change");
    },
    marks: () => find("[data-decision]").map((box) => [box.getAttribute("data-branch"), box.querySelector(".bob-snapshot-inert-callout-state").textContent]),
    answers: () => server.requests.filter((request) => request.kind === "answer").map((request) => request.body),
    focused: () => doc.activeElement,
  };
  return ui;
}

async function read(server, plugin) {
  const ui = await open(server, plugin);
  ui.press("p");
  assert.ok(ui.reader(), "p opens the reader");
  return ui;
}

// --- The card's row -----------------------------------------------------------

test("AR-row-1: a plan with decisions is read before it is approved; a plan without keeps its button", async () => {
  const ui = await open();
  assert.match(ui.text(), /^GateTale ready for reviewsynthetic\.md2 decisions to review · 400 BpRead plan/, "the row names the file, once");
  assert.deepEqual(ui.offers(), ["Reject", "Send Feedback"]);
  assert.deepEqual(ui.find("button.mod-cta").map((button) => button.textContent), ["pRead plan"], "one highlighted button");
  assert.equal(ui.row().querySelector("button").getAttribute("aria-keyshortcuts"), "P");

  const plain = await open(plans({ gate: [plainGate()], plan: [fileReply(PLAIN_TEXT)] }));
  assert.match(plain.row().textContent, /no decisions · 400 B/);
  assert.deepEqual(plain.offers(), ["Tale", "Reject", "Send Feedback"]);

  // Decisions the gate did not count: no approve button, and the row says why.
  const odd = await open(plans({ gate: [plainGate()] }));
  assert.deepEqual(odd.offers(), ["Reject", "Send Feedback"]);
  assert.match(odd.row().textContent, /approve in SASE/);
});

test("AR-row-2: sizes and states read plainly", () => {
  const plan = (extra) => ({ isPlan: true, counts: { total: 1, memory: 0 }, byteSize: 1300, state: "ready", readable: true, ...extra });
  for (const [facts, draft, expected] of [
    [{}, false, "1 decision to review · 1.3 KB"],
    [{ state: "loading", readable: false }, false, "1 decision to review · 1.3 KB"],
    [{ byteSize: 900 }, true, "1 decision to review · 900 B · unsent feedback"],
    [{ state: "failed", readable: false }, false, "1 decision to review · 1.3 KB · Couldn't load the plan"],
    [{ state: "too_large", readable: false, byteSize: 1.5 * 1024 * 1024 }, false, "1 decision to review · 1.5 MB · Read this plan in SASE"],
    [{ state: "unavailable", readable: false, byteSize: null, counts: null }, false, "Read this plan in SASE"],
    [{ isPlan: false, counts: { total: 0, memory: 0 } }, false, "1.3 KB"],
  ]) assert.equal(h.agentPlanRowFacts(plan(facts), draft), expected);
});

test("AR-row-3: a plan too large or missing is read in SASE, and its feedback stays on the card", async () => {
  for (const attachments of [[planFile({ byte_size: h.AGENT_PLAN_MAX_BYTES + 1 })], []]) {
    const server = plans({ gate: [gateBody({ attachments })] });
    const ui = await open(server);
    assert.deepEqual(server.kinds(), ["gate"], "nothing is downloaded");
    assert.match(ui.row().textContent, /Read this plan in SASE/);
    assert.equal(ui.row().querySelector("button"), null);
    assert.deepEqual(ui.offers(), ["Reject", "Send Feedback"], "its decisions cannot be seen, so it cannot be approved");
    ui.press("p");
    assert.equal(ui.reader(), null);
    fire(ui.buttons("option")[1], "click");
    await tick();
    assert.ok(ui.modal.gateFeedbackEl, "the form opens on the card");
  }
});

test("AR-row-4: another gate's one Markdown file opens too, beside the buttons it always had", async () => {
  const notes = "---\n{\"title\":\"Not a plan\"}\n---\nPick a color.\n";
  const body = gateBody({
    kind: "hitl", notes: ["Pick a color"], attachments: [planFile({ display_name: "/tmp/run/colors.md", byte_size: 40 })],
    branches: [{ options: [option("blue", "Blue")] }, { options: [option("other", "Other", "required")] }],
  });
  const ui = await open(plans({ gate: [body], plan: [fileReply(notes)] }));
  assert.match(ui.text(), /^GatePick a colorcolors\.md40 BpRead fileBlueOther/);
  assert.deepEqual(ui.buttons("option").map((button) => button.className.includes("mod-cta")), [true, true]);
  assert.equal(ui.row().querySelector("button").className.includes("mod-cta"), false);

  // Text typed on the card moves to the reader and back.
  fire(ui.buttons("option")[1], "click");
  ui.modal.gateFeedbackEl.value = "Teal";
  ui.press("p", { target: ui.modal.gateFeedbackEl });
  assert.equal(ui.reader(), null, "p types in the box");
  fire(ui.row().querySelector("button"), "click");
  assert.equal(ui.page().querySelector("h2").textContent, "colors.md");
  assert.equal(ui.box().value, "Teal");
  assert.equal(ui.find("fieldset").length, 0, "no decisions");
  ui.type("Dark teal");
  ui.press("Escape");
  assert.equal(ui.modal.gateFeedbackEl.value, "Dark teal");

  const without = await open(plans({ gate: [gateBody({ kind: "hitl", notes: ["Pick"], attachments: [] })] }));
  assert.equal(without.row(), undefined, "a gate with nothing to read looks as it did");
  assert.deepEqual(without.offers(), ["Tale", "Reject", "Send Feedback"]);
});

// --- The page -----------------------------------------------------------------

test("AR-page-5: the page shows the plan as text, once, and nothing of it enters an attribute", async () => {
  const ui = await read();
  assert.ok(ui.modal.modalEl.classList.contains("is-reading"), "the same window grows");
  assert.equal(ui.focused(), ui.page());
  const [head] = ui.page().children;
  assert.equal(head.textContent, "Synthetic planTestTale · synthetic.md");
  assert.equal(ui.page().textContent.split("Synthetic plan").length, 3, "the repeated title is dropped from the body, not from Properties");
  assert.match(ui.page().textContent, /Opening words\..*alert\(1\)/s);
  const properties = ui.page().querySelector("details");
  assert.deepEqual([properties.getAttribute("open"), properties.textContent.startsWith("Properties{")], [null, true]);
  assert.deepEqual(ui.side().querySelectorAll("button.bob-agent-plan-outline-item").map((button) => button.textContent), ["Layout", "Log"]);
  assert.equal(ui.page().querySelectorAll("a,iframe,img,script").length, 0);

  const attributes = (node) => [Object.values(node.attrs || {}).join("\n"), ...(node.childNodes || []).map(attributes)].join("\n");
  assert.doesNotMatch(attributes(ui.modal.modalEl), /Synthetic plan|Opening|alert|One wide page|keep the log/);
  assert.doesNotMatch(everything(ui.modal.modalEl), /att_plan_token|token-bearer/);
});

test("AR-page-6: an epic lists its phases, and a plan with one heading has no outline", async () => {
  const data = { tier: "epic", title: "Move the `importer`", goal: "Safer", phases: [{ id: "a", title: "Stage rows", size: "small", description: "Hidden" }, { id: "b", title: "Swap" }, "odd"] };
  const text = "---\n" + JSON.stringify(data) + "\n---\nJust one line.\n\n## One\n";
  const ui = await read(plans({ gate: [plainGate({ kind: "epic_approval", notes: ["Epic ready for review: importer.md"] })], plan: [fileReply(text)] }));
  assert.equal(ui.find(".bob-agent-plan-title")[0].textContent, "Move the importer");
  assert.equal(ui.find(".bob-agent-plan-phases")[0].textContent, "2 phasesStage rows · smallSwap");
  assert.equal(ui.find("nav")[0].childNodes.length, 0);
});

test("AR-page-7: the outline follows the page and moves it", async () => {
  const ui = await read();
  const [first, second] = ui.reader().headings;
  const current = () => ui.find('button[aria-current="true"]').map((button) => button.textContent);
  assert.deepEqual(ui.reader().headings.map(({ button }) => button.getAttribute("data-depth")), ["0", "0"]);
  Object.assign(ui.page(), { scrollHeight: 3000, clientHeight: 600 });
  first.el.top = -400;
  second.el.top = 20;
  fire(ui.page(), "scroll");
  assert.deepEqual(current(), ["Log"]);
  second.el.top = 900;
  fire(ui.page(), "scroll");
  assert.deepEqual(current(), ["Layout"]);
  fire(second.button, "click");
  assert.equal(ui.page().scrollTop, 884);
});

// --- Decisions and answers ------------------------------------------------------

test("AR-decide-8: a decision marks its passage, and approve sends what is on screen", async () => {
  const ui = await read();
  assert.deepEqual(ui.marks(), [["wide", "selected"], ["split", "not selected"], ["yes", "selected"]]);
  assert.ok(ui.button("Tale · 2 decisions at their defaults"));
  ui.pick(0, 1);
  ui.pick(1, 1);
  assert.deepEqual(ui.marks(), [["wide", "not selected"], ["split", "selected"], ["yes", "not selected"]]);

  // The card and back: the choices are still there.
  await ui.click("pBack to card");
  assert.equal(ui.reader(), null);
  assert.equal(ui.modal.modalEl.classList.contains("is-reading"), false);
  assert.equal(ui.focused(), ui.row().querySelector("button"), "focus returns to Read plan");
  ui.press("p");
  assert.ok(ui.button("Tale · 2 of 2 decisions changed"));
  ui.pick(1, 0);
  notices.length = 0;
  await ui.click("Tale · 1 of 2 decisions changed");
  const values = { decision_layout: "split", decision_keep_log: true };
  assert.deepEqual(ui.answers().map((body) => [body.selected_option_ids, body.option_inputs, body.expected_version]), [
    [["approve", "commit"], { approve: values, commit: values }, "v1"],
  ]);
  assert.equal(ui.modal.closed, true, "a confirmed answer closes the card");
  assert.equal(ui.modal.cardEl, null, "the modal and reader are gone");
  assert.equal(notices.length, 1, "one notice on confirmation");
  assert.match(notices[0], /Its task updates in a few minutes\./);
});

test("AR-decide-9: Reject sends no decision", async () => {
  const ui = await read();
  ui.pick(0, 1);
  await ui.click("Reject");
  assert.deepEqual(ui.answers().map((body) => [body.selected_option_ids, body.option_inputs, body.feedback]), [[["reject"], undefined, null]]);
});

test("AR-feedback-10: Send Feedback opens the reader at the box, and the text survives leaving and refusals", async () => {
  const server = plans({ answer: [errorReply(400, { message: "invalid action request: say which pane" }), errorReply(500), { status: 200, json: {} }] });
  const ui = await open(server);
  fire(ui.buttons("option")[1], "click");
  await tick();
  assert.equal(ui.focused(), ui.box());
  ui.type("Two panes");
  ui.press("Escape");
  assert.deepEqual([ui.focused() === ui.page(), Boolean(ui.reader())], [true, true], "one layer: the box");
  ui.press("Escape");
  assert.match(ui.row().textContent, /unsent feedback/);
  assert.equal(ui.modal.gateFeedbackEl, null, "the card opens no second form");
  fire(ui.buttons("option")[1], "click");
  await tick();
  assert.equal(ui.box().value, "Two panes");
  ui.pick(0, 1);

  ui.box().focus();
  fire(ui.box(), "keydown", { key: "Enter", ctrlKey: true });
  await tick();
  assert.equal(ui.status(), "say which pane", "SASE's reason");
  assert.deepEqual([ui.box().value, ui.button("Reject").disabled, ui.focused() === ui.box()], ["Two panes", false, true]);

  await ui.click("Send Feedback");
  assert.match(ui.status(), /^Gateway had a problem\. Retry checks the gate first/);
  assert.ok(ui.button("Reject").disabled);
  await ui.click("Retry");
  assert.deepEqual([ui.quiet(), ui.box().value, ui.button("Reject").disabled], [true, "Two panes", false]);
  assert.ok(ui.button("Tale · 1 of 2 decisions changed"), "the same version keeps its choices");
  await ui.click("Send Feedback");
  assert.deepEqual(ui.answers().map((body) => [body.feedback, body.option_inputs.feedback.decision_layout]), Array(3).fill(["Two panes", "split"]));
  assert.equal(ui.modal.gateDraft, null);
});

test("AR-changed-11: a plan edited during review locks, and Reload keeps the text and resets the decisions", async () => {
  const edited = planText({ ...DECISIONS, layout: { ...DECISIONS.layout, default: "split" } }, BODY + "\nNew ending.\n");
  const ui = await read(plans({
    gate: [gateBody(), gateBody({ gate_version: "v2" })],
    plan: [fileReply(TEXT), fileReply(edited)],
    answer: [errorReply(410, { code: "gone_stale" }), { status: 200, json: {} }],
  }));
  ui.type("Keep me");
  ui.pick(1, 1);
  Object.assign(ui.page(), { scrollHeight: 3000, clientHeight: 600, scrollTop: 700 });
  await ui.click("Tale");
  assert.equal(ui.status(), "This plan changed.");
  assert.ok(ui.button("Tale").disabled && ui.box().disabled);
  assert.match(ui.page().textContent, /Opening words/);
  await ui.click("Reload");
  assert.equal(ui.status(), "This is the new version. Its decisions are back at their defaults.");
  assert.match(ui.page().textContent, /New ending/);
  assert.equal(ui.page().scrollTop, 700, "the place is kept");
  assert.equal(ui.box().value, "Keep me");
  assert.deepEqual(ui.marks(), [["wide", "not selected"], ["split", "selected"], ["yes", "selected"]]);
  await ui.click("Tale · 2 decisions at their defaults");
  assert.deepEqual([ui.answers()[1].expected_version, ui.answers()[1].option_inputs.approve.decision_layout], ["v2", "split"]);
});

test("AR-slow-12: a slow approval leaves the plan readable, and Space never presses the button again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release;
  const slow = () => new Promise((resolve) => { release = resolve; });
  const ui = await read(plans({ answer: [slow] }));
  ui.button("Tale").focus();
  await ui.click("Tale");
  assert.equal(ui.status(), "Answering…");
  assert.equal(ui.focused(), ui.page(), "the keys still scroll");
  assert.ok(ui.button("Sending…"), "only the pressed button reads Sending…");
  t.mock.timers.tick(10000);
  assert.equal(ui.status(), "SASE is still working. You can close this card.");
  assert.ok(ui.button("Sending…").disabled);

  // The card and back while it runs.
  ui.press("p");
  assert.match(ui.text(), /still working/);
  ui.press("p");
  assert.equal(ui.status(), "SASE is still working. You can close this card.");
  release(errorReply(400, { message: "invalid action request: no capacity" }));
  await tick();
  assert.equal(ui.status(), "no capacity");
  assert.equal(ui.focused(), ui.page());
  assert.ok(ui.button("Tale · 2 decisions at their defaults"), "a refusal restores the label");
  assert.equal(ui.button("Tale · 2 decisions at their defaults").disabled, false);
  assert.equal(ui.answers().length, 1);
});

// --- Keys -----------------------------------------------------------------------

test("AR-keys-13: j, k, and Space scroll, and the card's own keys are off", async () => {
  const ui = await read();
  Object.assign(ui.page(), { scrollHeight: 3000, clientHeight: 500 });
  const steps = [["j", {}, 80], ["j", { repeat: true }, 160], ["k", {}, 80], [" ", {}, 530], [" ", { shiftKey: true }, 80]];
  for (const [key, details, expected] of steps) {
    assert.equal(ui.press(key, details).defaultPrevented, true);
    assert.equal(ui.page().scrollTop, expected, JSON.stringify(key));
  }
  // One column scrolls as a whole.
  Object.assign(ui.page(), { scrollHeight: 0, clientHeight: 0, scrollTop: 0 });
  ui.press("j");
  assert.deepEqual([ui.page().scrollTop, ui.reader().el.scrollTop], [0, 80]);

  const before = ui.server.requests.length;
  ui.modal.agentCardAction = () => assert.fail("a card key worked while reading");
  for (const key of ["d", "r", "o", "h", "a", "t", "Enter"]) ui.press(key);
  ui.press("j", { ctrlKey: true });
  ui.press("p", { repeat: true });
  await tick();
  assert.equal(ui.server.requests.length, before, "no single key answers");
  assert.ok(ui.reader());

  const radio = ui.find("input")[0];
  radio.focus();
  assert.equal(ui.press(" ").defaultPrevented, false, "Space works the control");
  ui.box().focus();
  for (const key of ["j", "p", "q", "y", " "]) assert.equal(ui.press(key).defaultPrevented, false, `${key} is typed`);
  assert.ok(ui.reader());
});

test("AR-keys-14: Esc, q, and Ctrl+[ leave one layer at a time", async () => {
  const bracket = ["[", { code: "BracketLeft", ctrlKey: true }];
  for (const [inBox, out] of [[["Escape"], ["Escape"]], [bracket, bracket], [["Escape"], ["q"]]]) {
    const ui = await read();
    ui.box().focus();
    ui.press(...inBox);
    assert.deepEqual([ui.focused() === ui.page(), Boolean(ui.reader())], [true, true]);
    ui.press(...out);
    assert.deepEqual([ui.reader(), ui.modal.closed], [null, false]);
    ui.press(...out);
    assert.equal(ui.modal.closed, true);
  }
  const ui = await read();
  ui.find("input")[0].focus();
  ui.press("q");
  assert.deepEqual([ui.reader(), ui.modal.closed], [null, false], "q also leaves from a decision");
  ui.press("Escape", { isComposing: true });
  assert.equal(ui.modal.closed, false);
});

test("AR-keys-15: y copies the Markdown as it was sent, and says so", async () => {
  const ui = await read();
  const copied = [];
  ui.doc.defaultView = { navigator: { clipboard: { writeText: async (text) => { copied.push(text); } } } };
  notices.length = 0;
  ui.press("y");
  await tick();
  assert.deepEqual([copied, ui.status(), notices], [[TEXT], "Markdown copied.", []]);
  ui.doc.defaultView = null;
  await ui.click("yCopy");
  assert.equal(ui.status(), "Could not copy the Markdown.");
});

// --- Loading and failures ---------------------------------------------------------

test("AR-load-16: the reader opens before the plan arrives, and Send Feedback waits for its box", async () => {
  let release;
  const ui = await open(plans({ plan: [() => new Promise((resolve) => { release = resolve; })] }));
  fire(ui.buttons("option")[1], "click");
  await tick();
  assert.equal(ui.page().textContent, "Loading the plan…");
  assert.deepEqual([ui.status(), ui.quiet(), ui.reader().panel], ["Loading the plan…", true, null], "said once on screen, and read out");
  release(fileReply(TEXT));
  await tick();
  assert.match(ui.page().textContent, /Opening words/);
  assert.equal(ui.focused(), ui.box());
});

test("AR-load-17: a failed download offers Retry, on the card and in the reader", async () => {
  const ui = await open(plans({ plan: [new Error("down"), errorReply(500), new Error("down"), fileReply(TEXT)] }));
  assert.match(ui.row().textContent, /Couldn't load the planpRetry$/);
  assert.deepEqual(ui.offers(), ["Reject", "Send Feedback"]);
  ui.press("p");
  await tick();
  assert.deepEqual(ui.server.kinds(), ["gate", "plan", "gate", "plan"], "p presses Retry");
  fire(ui.buttons("option")[1], "click");
  await tick();
  assert.match(ui.page().textContent, /^Couldn't load the planRetry$/);
  assert.match(ui.side().textContent, /decisions aren't loaded\. Approve in SASE/);
  assert.equal(ui.button("Tale"), undefined);
  ui.type("Kept");
  await ui.click("Retry");
  await ui.click("Retry");
  assert.match(ui.page().textContent, /Opening words/);
  assert.ok(ui.button("Tale · 2 decisions at their defaults"));
  assert.equal(ui.box().value, "Kept");

  // Without decisions there is nothing to miss.
  const plain = await open(plans({ gate: [plainGate()], plan: [new Error("down")] }));
  assert.deepEqual(plain.offers(), ["Tale", "Reject", "Send Feedback"]);
});

test("AR-load-18: decisions that cannot be read leave the text, Reject, and Send Feedback", async () => {
  const ui = await read(plans({ gate: [gateBody({ notes: [PLAIN_NOTES[0], "3 decisions · 🧠 1"] })] }));
  assert.match(ui.page().textContent, /Opening words/);
  assert.equal(ui.find("fieldset").length, 0);
  assert.match(ui.side().textContent, /Approve in SASE/);
  assert.deepEqual([ui.button("Tale"), Boolean(ui.button("Reject")), Boolean(ui.button("Send Feedback"))], [undefined, true, true]);
  assert.deepEqual(ui.marks().map(([, mark]) => mark), ["", "", ""], "nothing claims to be selected");
});

test("AR-gone-19: answered elsewhere, and a run that moved on, lock the answers and keep the text", async () => {
  const handled = gateBody({ notification: { dismissed: true }, attachments: [] });
  const ui = await read(plans({ gate: [gateBody(), handled], answer: [errorReply(409, { code: "conflict_already_handled" })] }));
  await ui.click("Tale");
  assert.equal(ui.status(), "Already handled. Its task updates in a few minutes.");
  assert.ok(ui.button("Reject").disabled);
  await ui.modal.agentGatewayRefresh();
  await tick();
  assert.match(ui.page().textContent, /Opening words/);
  ui.press("p");
  assert.match(ui.row().textContent, /Read plan/, "still readable from the card");
  ui.press("p");
  assert.match(ui.page().textContent, /Opening words/);

  const expired = await read(plans({ gate: [gateBody(), errorReply(404)] }));
  await expired.modal.agentGatewayRefresh();
  assert.equal(expired.status(), "Gate changed or expired.", "not called an edit when no answer was sent");
  assert.match(expired.page().textContent, /Opening words/);
});

test("AR-gone-20: a gate that cannot be answered here can still be read", async () => {
  const tty = TALE_BRANCHES.map((branch) => ({ ...branch, options: branch.options.map((entry) => ({ ...entry, requires_tty: true })) }));
  const ui = await read(plans({ gate: [gateBody({ branches: tty })] }));
  assert.match(ui.status(), /^This gate needs a terminal\. Answer in SASE/);
  assert.equal(ui.find("fieldset").length, 2);
  assert.ok(ui.find("input").every((radio) => radio.disabled));
  assert.equal(ui.reader().panel.answerEl, null);
});

test("AR-gone-21: with the gateway down the card's own message shows, and Retry brings the answers back", async () => {
  const ui = await read(plans({ gate: [gateBody(), new Error("down"), gateBody()] }));
  await ui.modal.agentGatewayRefresh();
  assert.match(ui.status(), /disconnected\. Answer in SASE/);
  assert.ok(ui.button("Tale").disabled);
  await ui.click("Retry");
  assert.deepEqual([ui.status(), ui.button("Tale").disabled], ["", false]);
});

test("AR-repaint-22: a card repaint leaves an open reader alone", async () => {
  const ui = await read();
  Object.assign(ui.page(), { scrollHeight: 3000, clientHeight: 500, scrollTop: 640 });
  ui.type("Still here");
  ui.pick(0, 1);
  const { el, pageEl } = ui.reader();
  const text = pageEl.childNodes[1];
  const frontmatter = {
    parent: "[[work]]", agent: "x", run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19", task: "[[work#^x]]", project: "P", mode: "direct",
    origin: "dispatch", state: "needs_you", state_since: "2026-12-23T09:00:00-05:00", host: "athena", gate_id: NOTIFICATION, content: "agent-authored",
  };
  ui.modal.app.metadataCache.getFileCache = () => ({ frontmatter });
  assert.equal(ui.modal.agentCardRefreshFromCache(), true);
  await tick();
  assert.deepEqual([ui.reader().el === el, el.parentNode === ui.modal.contentEl, ui.page().childNodes[1] === text, ui.page().scrollTop], [true, true, true, 640]);
  assert.equal(ui.find("div.bob-agent-card").length, 1);
  assert.deepEqual([ui.box().value, Boolean(ui.button("Tale · 1 of 2 decisions changed"))], ["Still here", true]);

  frontmatter.state = "dropped";
  ui.modal.agentCardRefreshFromCache();
  await tick();
  assert.equal(ui.status(), "This run no longer waits for an answer.");
  assert.ok(ui.button("Tale").disabled);
  assert.match(ui.page().textContent, /Opening words/);
  ui.press("p");
  assert.deepEqual([ui.reader(), ui.row(), ui.focused() === ui.modal.cardEl], [null, undefined, true]);
});
