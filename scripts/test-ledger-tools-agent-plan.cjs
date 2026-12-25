// Agent Card plan under review: finding it in the gate reply, downloading it,
// parsing its decisions, sending their values, and the three answer bugs (lost
// feedback, refusals shown as outages, slow approvals shown as outages).
// Injected transports only; every plan here is synthetic. The reader that shows
// the plan has its own tests in test-ledger-tools-agent-plan-reader.cjs.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  h, notices, platform, tick, NOTIFICATION, URL_BASE, BEARER, DECISIONS, TALE_BRANCHES, planText, planFile, option, gateBody, fileReply, errorReply, gateway, makePlugin, viewOf, planOf, choiceOf, openCard, everything,
} = require("./agent-plan-harness.cjs");

// --- Model --------------------------------------------------------------------

test("AP-source-1: a plan gate offers exactly one downloadable plan.md, named by its note", () => {
  const source = h.agentPlanSource(gateBody(), NOTIFICATION);
  assert.deepEqual(
    [source.state, source.isPlan, source.name, source.tier, source.byteSize, source.gateId, source.gateVersion],
    ["ready", true, "synthetic.md", "tale", 400, "req-plan-1", "v1"],
  );
  for (const [note, name, tier] of [
    ["Epic ready for review: big_epic.md", "big_epic.md", "epic"],
    ["Legend ready for review: saga.md", "saga.md", "legend"],
    ["Tale ready for review: /home/me/private/dir/x.md", "x.md", "tale"],
    ["Something else", "plan.md", ""],
  ]) {
    const named = h.agentPlanSource(gateBody({ kind: "epic_approval", notes: [note] }));
    assert.deepEqual([named.name, named.tier], [name, tier], note);
  }

  const others = [planFile({ display_name: "~/notes.md" }), { ...planFile({ display_name: "x/plan.md" }), kind: "json" }];
  assert.equal(h.agentPlanSource(gateBody({ attachments: [planFile(), ...others] })).state, "ready", "other files do not matter");
  for (const [why, attachments] of [
    ["none", []],
    ["another name", [planFile({ display_name: "~/myplan.md" })]],
    ["two", [planFile(), planFile({ display_name: "/other/plan.md" })]],
    ["not downloadable", [planFile({ downloadable: false })]],
    ["no token", [planFile({ token: null })]],
    ["missing list", undefined],
  ]) {
    const body = { ...gateBody(), attachments };
    assert.equal(h.agentPlanSource(body).state, "unavailable", why);
  }
  const limit = h.AGENT_PLAN_MAX_BYTES;
  assert.equal(limit, 1048576);
  assert.equal(h.agentPlanSource(gateBody({ attachments: [planFile({ byte_size: limit })] })).state, "ready");
  assert.equal(h.agentPlanSource(gateBody({ attachments: [planFile({ byte_size: limit + 1 })] })).state, "too_large");

  assert.equal(h.agentPlanSource(gateBody(), "another-notification"), null);
  for (const body of [null, {}, { action: {} }, gateBody({ kind: "user_question" }), gateBody({ kind: "sudo_request" })]) {
    assert.equal(h.agentPlanSource(body), null);
  }
  // A gate that cannot be answered here still offers its plan.
  const locked = gateBody({ branches: [{ options: [{ ...option("approve"), requires_tty: true }] }] });
  assert.equal(viewOf(locked).state, "fallback");
  assert.equal(h.agentPlanSource(locked).state, "ready");
});

test("AP-source-2: another gate offers its one Markdown attachment, without decisions", () => {
  for (const kind of ["hitl", "launch_approval", "custom_gate"]) {
    const file = planFile({ display_name: "/tmp/run/Report of findings.md" });
    const body = gateBody({ kind, attachments: [file, { ...planFile(), kind: "image" }] });
    const source = h.agentPlanSource(body);
    assert.deepEqual([source.state, source.isPlan, source.name, source.counts.total], ["ready", false, "Report of findings.md", 0]);
    assert.equal(h.agentPlanSource(gateBody({ kind, attachments: [file, planFile()] })), null, "two are ambiguous");
    assert.equal(h.agentPlanSource(gateBody({ kind, attachments: [] })), null, "nothing to read");
    const plan = h.agentPlanParse(source, planText(), JSON.parse);
    assert.deepEqual([plan.readable, plan.decisions.length], [true, 0], "its properties are not decisions");
    assert.deepEqual(h.agentPlanOptionInputs(plan, viewOf(body), { selectedOptionIds: ["approve"] }), { inputs: null, problem: "" });
  }
});

test("AP-counts-3: the gate's note gives the decision count, or says it is unknown", () => {
  for (const [notes, expected] of [
    [["Tale ready for review: x.md"], { total: 0, memory: 0 }],
    [["t", "1 decision · 🧠 0"], { total: 1, memory: 0 }],
    [["t", "5 decisions · 🧠 2"], { total: 5, memory: 2 }],
    [["t", "Escalated", "2 decisions · 🧠 1"], { total: 2, memory: 1 }],
    [["t", "Escalated"], { total: 0, memory: 0 }],
    [["t", "2 decisions, 1 memory"], null],
    [["2 decisions · 🧠 1"], { total: 0, memory: 0 }],
    [undefined, { total: 0, memory: 0 }],
  ]) assert.deepEqual(h.agentPlanCounts(notes), expected, JSON.stringify(notes));
});

test("AP-split-4: properties open at byte 0 and close on a bare ---", () => {
  for (const [text, properties, body] of [
    ["---\na: 1\n---\nBody", "a: 1", "Body"],
    ["---\r\na: 1\r\n---\r\nBody", "a: 1\r", "Body"],
    ["---\n---\nBody", "", "Body"],
    ["---\na: 1\n---", "a: 1", ""],
    ["---\na: 1\n--- \nb: 2\n---\nBody", "a: 1\n--- \nb: 2", "Body"],
    ["\n---\na: 1\n---\n", null, "\n---\na: 1\n---\n"],
    ["---\na: 1\n", null, "---\na: 1\n"],
  ]) assert.deepEqual(h.agentPlanSplit(text), { properties, body }, JSON.stringify(text));
});

test("AP-decisions-5: decisions follow each of SASE's rules", () => {
  const [layout, log] = h.agentPlanDecisions({ decisions: DECISIONS });
  assert.deepEqual(JSON.parse(JSON.stringify(layout)), {
    id: "layout", kind: "choice", ask: "Which layout?", why: "Wide pages print better.",
    choices: [{ key: "wide", label: "One wide page" }, { key: "split", label: "Two panes" }],
    defaultValue: "wide", memory: null, quote: null,
  });
  assert.deepEqual([log.kind, log.defaultValue, log.memory, log.quote], ["toggle", true, ["log.md"], { kind: "requested", text: "please keep the log current" }]);
  assert.deepEqual(h.agentPlanDecisions({ title: "x" }), []);
  assert.deepEqual(h.agentPlanDecisions({ decisions: {} }), []);
  for (const data of [null, [], "x", { decisions: null }, { decisions: [] }, { decisions: "x" }]) assert.equal(h.agentPlanDecisions(data), null);

  const toggle = { ask: "Do it?", default: false };
  const choice = { ask: "Which?", choices: { a1: "First", b1: "Second" }, default: "a1" };
  const memory = { ask: "Update?", memory: ["log.md"], default: false };
  const many = (count) => Object.fromEntries(Array.from({ length: count }, (_value, index) => ["k" + index, index < 99 ? "Label" : ""]));
  const ok = (id, entry, why) => assert.ok(h.agentPlanDecisions({ decisions: { [id]: entry } }), why || id);
  const bad = (id, entry, why) => assert.equal(h.agentPlanDecisions({ decisions: { [id]: entry } }), null, why || id);

  // IDs
  ok("a".repeat(32), toggle);
  ok("a_1", toggle);
  for (const id of ["a".repeat(33), "Upper", "1a", "_a", "a-b", "a b", "yes", "on", "null", "true", "approve", "commit", "reject", "feedback", "coder_prompt", "coder_model", "wait", "epic_launch_mode", "capacity"]) bad(id, toggle);
  // Count
  const five = Object.fromEntries(["a", "b", "c", "d", "e"].map((id) => [id, toggle]));
  assert.equal(h.agentPlanDecisions({ decisions: five }).length, 5);
  assert.equal(h.agentPlanDecisions({ decisions: { ...five, f: toggle } }), null);
  // Shape and ask
  for (const entry of [null, "x", [], {}]) bad("a", entry);
  bad("a", { ...toggle, note: "x" }, "unknown field");
  ok("a", { ...toggle, ask: "é".repeat(120) });
  for (const ask of [undefined, 5, "", "  ", "two\nlines", "x".repeat(121)]) bad("a", { ...toggle, ask }, "ask " + ask);
  // Toggle default
  for (const value of [undefined, null, "yes", "true", 1]) bad("a", { ...toggle, default: value }, "toggle default " + value);
  // Choices
  for (const count of [2, 5]) ok("a", { ...choice, choices: many(count), default: "k1" });
  for (const choices of [many(1), many(6), null, ["a", "b"], { a1: "First", yes: "Second" }, { a1: "First", B: "Second" },
    { a1: "First", ["b".repeat(25)]: "x" }, { a1: "First", b1: 5 }, { a1: "First", b1: " " }, { a1: "First", b1: "x".repeat(101) }, { a1: "First", b1: "a\nb" }]) {
    bad("a", { ...choice, choices }, JSON.stringify(choices));
  }
  for (const value of [undefined, true, "c1", "A1"]) bad("a", { ...choice, default: value }, "choice default " + value);
  // Why
  ok("a", { ...toggle, why: "x".repeat(100) });
  for (const why of ["", 5, "x".repeat(101), "a\nb"]) bad("a", { ...toggle, why }, "why");
  // Memory
  for (const selector of ["log.md", "web", "web:key word", "dir/note.md"]) ok("a", { ...memory, memory: [selector] });
  for (const value of ["log.md", [], [5], [""], ["a:"], [":b"], ["/a"], ["a/"], ["a//b"]]) bad("a", { ...memory, memory: value }, JSON.stringify(value));
  bad("a", { ...choice, memory: ["log.md"] }, "memory is true/false only");
  bad("a", { ...memory, why: "x" }, "memory carries a quote, not why");
  // Quotes
  bad("a", { ...memory, default: true }, "on by default needs a quote");
  for (const field of ["requested", "corrects"]) {
    const decision = h.agentPlanDecisions({ decisions: { a: { ...memory, default: true, [field]: " quoted " } } })[0];
    assert.deepEqual(decision.quote, { kind: field, text: "quoted" });
    ok("a", { ...memory, [field]: "x".repeat(300) });
    for (const quote of ["ab", "x".repeat(301), "a\nbc", 5]) bad("a", { ...memory, [field]: quote }, field);
    bad("a", { ...toggle, [field]: "quoted" }, "a quote needs memory");
  }
  bad("a", { ...memory, requested: "quoted", corrects: "quoted" }, "one quote only");
  // An already answered plan
  ok("a", { ...toggle, answer: true });
  bad("a", { ...toggle, answer: "yes" });
  bad("a", { ...choice, answer: "c1" });
});

test("AP-parse-6: decisions that do not parse or match the gate's count are unreadable", () => {
  const plan = planOf();
  assert.deepEqual([plan.state, plan.readable, plan.decisions.length, plan.data.title], ["ready", true, 2, "Synthetic plan"]);
  assert.equal(plan.body, "# Plan\n\nSecret plan body · ✅\n");
  assert.equal(JSON.stringify(plan).includes("att_plan_token_1"), false, "the download token stops at the download");
  assert.deepEqual(h.agentPlanDefaultValues(plan), { layout: "wide", keep_log: true });

  const plain = gateBody({ notes: ["Tale ready for review: x.md"] });
  assert.deepEqual([planOf(planText(null), plain).readable, planOf(planText(null), plain).decisions.length], [true, 0]);
  for (const [why, text, body] of [
    ["fewer than the note", planText({ layout: DECISIONS.layout }), gateBody()],
    ["more than the note", planText(), plain],
    ["other memory count", planText(), gateBody({ notes: ["t", "2 decisions · 🧠 2"] })],
    ["a note written another way", planText(), gateBody({ notes: ["t", "2 decisions, 1 memory"] })],
    ["one bad decision", planText({ ...DECISIONS, keep_log: { ask: "?" } }), gateBody()],
    ["not YAML", "---\n{\n---\nBody", plain],
    ["no properties", "Body only", plain],
    ["properties are a list", "---\n[]\n---\n", plain],
  ]) {
    const unreadable = planOf(text, body);
    assert.deepEqual([unreadable.state, unreadable.readable, unreadable.decisions.length], ["ready", false, 0], why);
    assert.equal(unreadable.text, text, "the plan can still be read");
  }
});

test("AP-inputs-7: every selected option that takes decisions gets every value", () => {
  const plan = planOf();
  const view = viewOf();
  const inputs = (id, values, using = plan, on = view) => h.agentPlanOptionInputs(using, on, choiceOf(on, id), values);
  const defaults = { decision_layout: "wide", decision_keep_log: true };
  assert.deepEqual(inputs("approve"), { inputs: { approve: defaults, commit: defaults }, problem: "" }, "tale, all defaults");
  const changed = { decision_layout: "split", decision_keep_log: false };
  assert.deepEqual(inputs("approve", { layout: "split", keep_log: false }).inputs, { approve: changed, commit: changed });
  assert.deepEqual(inputs("feedback", { keep_log: false }).inputs, { feedback: { ...defaults, decision_keep_log: false } });
  assert.deepEqual(inputs("reject", { layout: "split" }), { inputs: null, problem: "" });

  const epicBody = gateBody({ kind: "epic_approval", branches: [{ options: [option("approve", "Epic")] }, ...TALE_BRANCHES.slice(1)] });
  assert.deepEqual(inputs("approve", {}, planOf(planText(), epicBody), viewOf(epicBody)).inputs, { approve: defaults });

  for (const values of [{ layout: "tall" }, { layout: true }, { keep_log: "true" }, { keep_log: undefined }]) {
    assert.deepEqual(inputs("approve", values), { inputs: null, problem: h.AGENT_PLAN_PROBLEMS.invalid }, JSON.stringify(values));
  }
  const unreadable = planOf(planText({ layout: DECISIONS.layout }));
  assert.equal(inputs("approve", {}, unreadable).problem, h.AGENT_PLAN_PROBLEMS.unreadable);
  for (const id of ["feedback", "reject"]) assert.deepEqual(inputs(id, {}, unreadable), { inputs: null, problem: "" });

  for (const state of ["loading", "failed", "too_large"]) {
    const missing = { ...plan, state, readable: false, decisions: [] };
    assert.match(inputs("approve", {}, missing).problem, /decisions aren't loaded/, state);
    assert.deepEqual(inputs("reject", {}, missing), { inputs: null, problem: "" });
    assert.deepEqual(inputs("approve", {}, { ...missing, counts: { total: 0, memory: 0 } }), { inputs: null, problem: "" }, "nothing to miss");
  }

  const newer = viewOf(gateBody({ gate_version: "v2" }));
  assert.equal(inputs("approve", {}, plan, newer).problem, h.AGENT_PLAN_PROBLEMS.changed, "never answers a version that was not read");
  assert.deepEqual(inputs("approve", {}, null), { inputs: null, problem: "" });
});

// --- Download -----------------------------------------------------------------

test("AP-load-8: the gate is fetched first, then its plan, with the bearer token", async () => {
  const text = planText(DECISIONS, "Zażółć 🧠 plan\n");
  const server = gateway({ plan: [fileReply(text)] });
  const plugin = makePlugin({}, server);
  const { response, plan } = await plugin.agentPlanLoad(NOTIFICATION);
  assert.deepEqual(server.kinds(), ["gate", "plan"]);
  assert.equal(server.requests[1].url, URL_BASE + "/api/v1/attachments/att_plan_token_1");
  assert.ok(server.requests.every((request) => request.auth === "Bearer " + BEARER));
  assert.equal(response.body.action.gate_version, "v1");
  assert.deepEqual([plan.text, plan.readable, plan.gateVersion], [text, true, "v1"]);

  // A reply the card already has is not fetched again.
  const known = await plugin.agentPlanLoad(NOTIFICATION, { response });
  assert.equal(known.response, response);
  assert.deepEqual(server.kinds(), ["gate", "plan", "plan"]);
});

test("AP-load-9: a changed file or expired token fetches both once more, and no other failure does", async () => {
  const second = gateBody({ gate_version: "v2", attachments: [planFile({ token: "att_plan_token_2" })] });
  const sized = errorReply(400, { code: "invalid_request", message: "attachment size changed since token mint" });
  const expired = errorReply(410, { code: "attachment_expired" });
  for (const refusal of [sized, expired]) {
    const server = gateway({ gate: [gateBody(), second], plan: [refusal, fileReply(planText())] });
    const { response, plan } = await makePlugin({}, server).agentPlanLoad(NOTIFICATION);
    assert.deepEqual(server.kinds(), ["gate", "plan", "gate", "plan"]);
    assert.ok(server.requests[3].url.endsWith("/att_plan_token_2"));
    assert.deepEqual([plan.state, plan.gateVersion, response.body.action.gate_version], ["ready", "v2", "v2"]);
  }
  const stuck = gateway({ plan: [expired] });
  const failed = await makePlugin({}, stuck).agentPlanLoad(NOTIFICATION);
  assert.deepEqual(stuck.kinds(), ["gate", "plan", "gate", "plan"], "only once more");
  assert.deepEqual([failed.plan.state, failed.plan.reason, failed.plan.name], ["failed", "changed", "synthetic.md"]);

  for (const [why, reply, state, reason] of [
    ["missing", errorReply(404, { code: "not_found" }), "failed", "failed"],
    ["server error", errorReply(500, {}), "failed", "failed"],
    ["not JSON", { status: 502, text: "<html>" }, "failed", "failed"],
    ["offline", new Error("down " + BEARER), "failed", "offline"],
    ["no bytes", { status: 200, text: "x" }, "failed", "failed"],
    ["not UTF-8", { status: 200, arrayBuffer: new Uint8Array([0x23, 0xc3, 0x28]).buffer }, "failed", "not_text"],
    ["over 1 MiB on arrival", { status: 200, arrayBuffer: new ArrayBuffer(h.AGENT_PLAN_MAX_BYTES + 1) }, "too_large", "too_large"],
  ]) {
    const server = gateway({ plan: [reply] });
    const { plan } = await makePlugin({}, server).agentPlanLoad(NOTIFICATION);
    assert.deepEqual(server.kinds(), ["gate", "plan"], why);
    assert.deepEqual([plan.state, plan.reason, plan.text], [state, reason, ""], why);
    assert.equal(JSON.stringify(plan).includes(BEARER), false);
  }

  const large = gateway({ gate: [gateBody({ attachments: [planFile({ byte_size: h.AGENT_PLAN_MAX_BYTES + 1 })] })] });
  assert.equal((await makePlugin({}, large).agentPlanLoad(NOTIFICATION)).plan.state, "too_large");
  assert.deepEqual(large.kinds(), ["gate"], "a plan known to be too large is not downloaded");
  const question = gateway({ gate: [gateBody({ kind: "user_question" })] });
  assert.equal((await makePlugin({}, question).agentPlanLoad(NOTIFICATION)).plan, null);
  assert.deepEqual(question.kinds(), ["gate"]);
});

// --- Answers ------------------------------------------------------------------

test("AP-submit-10: an answer pins the version read and carries option_inputs only when it has any", async () => {
  const server = gateway();
  const plugin = makePlugin({}, server);
  const view = viewOf();
  const plan = planOf();
  const send = async (id, feedback, values, using = plan) => {
    const result = await plugin.agentGatewaySubmitAnswer(view, choiceOf(view, id), feedback, { plan: using, values });
    return { result, body: server.requests.at(-1) && server.requests.at(-1).body };
  };
  const approved = await send("approve", "", { layout: "split" });
  assert.equal(approved.result.ok, true);
  assert.equal(approved.body.expected_version, "v1");
  assert.deepEqual(approved.body.selected_option_ids, ["approve", "commit"]);
  const values = { decision_layout: "split", decision_keep_log: true };
  assert.deepEqual(approved.body.option_inputs, { approve: values, commit: values });
  const feedback = await send("feedback", "Shorter, please");
  assert.equal(feedback.body.feedback, "Shorter, please");
  assert.deepEqual(feedback.body.option_inputs, { feedback: { decision_layout: "wide", decision_keep_log: true } });
  assert.equal("option_inputs" in (await send("reject", "")).body, false);
  assert.equal("option_inputs" in (await send("approve", "", undefined, null)).body, false, "a gate without a plan sends none");

  const sent = server.requests.length;
  const refused = await send("approve", "", { layout: "tall" });
  assert.deepEqual([refused.result.ok, refused.result.view, refused.result.problem], [false, view, h.AGENT_PLAN_PROBLEMS.invalid]);
  assert.equal((await send("approve", "", {}, planOf("no properties"))).result.problem, h.AGENT_PLAN_PROBLEMS.unreadable);
  assert.equal(server.requests.length, sent, "a refused answer is never sent");
});

test("AP-submit-11: each error status says what happened, and only no reply reads as an outage", async () => {
  const view = viewOf();
  const answer = async (reply, script = {}) => {
    const server = gateway({ answer: [reply], ...script });
    const result = await makePlugin({}, server).agentGatewaySubmitAnswer(view, choiceOf(view, "approve"), "", {});
    assert.equal(JSON.stringify(result).includes(BEARER), false);
    return { ...result, kinds: server.kinds() };
  };
  const refused = await answer(errorReply(400, { code: "invalid_request", message: "invalid action request: decision layout must be one of wide, split" }));
  assert.equal(refused.view, view, "the gate stays answerable");
  assert.equal(refused.problem, "decision layout must be one of wide, split");
  assert.equal((await answer(errorReply(400, {}))).problem, "SASE refused this answer.");
  assert.equal((await answer(errorReply(400, { message: "bad " + BEARER + " for gh_org__repo" }))).problem, "bad ‹redacted› for");

  for (const [status, body, state] of [
    [400, { code: "unsupported_action" }, "fallback"],
    [401, {}, "unauthorized"],
    [404, { code: "not_found" }, "stale"],
    [409, { code: "conflict_already_handled" }, "already_answered"],
    [410, { code: "gone_stale" }, "stale"],
    [418, {}, "problem"],
    [500, { code: "internal" }, "problem"],
    [502, { code: "launch_failed" }, "problem"],
    [503, { code: "bridge_unavailable" }, "problem"],
  ]) {
    const result = await answer(errorReply(status, body));
    assert.deepEqual([result.ok, result.view.state, result.kinds], [false, state, ["answer"]], String(status));
    if (state === "problem") assert.deepEqual([result.view.headline, result.view.retry], ["Gateway had a problem", true]);
  }

  // No reply: ask the gate once. A handled or dismissed gate never counts as
  // success: the reply was lost, so the card stays open with the locked view.
  const down = new Error("down " + BEARER);
  const dismissed = await answer(down, { gate: [gateBody({ notification: { dismissed: true } })] });
  assert.deepEqual([dismissed.ok, dismissed.view.state, dismissed.kinds], [false, "already_answered", ["answer", "gate"]]);
  assert.match(dismissed.problem, /didn't confirm your answer/);
  assert.equal(dismissed.view.headline, "Already handled");
  const handled = await answer(down, { gate: [gateBody({ state: "already_handled" })] });
  assert.deepEqual([handled.ok, handled.view.state, handled.kinds], [false, "already_answered", ["answer", "gate"]]);
  assert.match(handled.problem, /didn't confirm your answer/);
  const open = await answer(down);
  assert.deepEqual([open.ok, open.view === view, open.kinds], [false, true, ["answer", "gate"]]);
  assert.match(open.problem, /no reply, and the gate is still open/);
  assert.equal((await answer(down, { gate: [gateBody({ gate_version: "v2" })] })).view.state, "stale", "a changed plan is reloaded first");
  assert.equal((await answer(down, { gate: [errorReply(503)] })).view.state, "problem");
  const outage = await answer(down, { gate: [down] });
  assert.deepEqual([outage.view.state, outage.view.retry], ["disconnected", true]);
});

// --- Card ---------------------------------------------------------------------


// A gate with nothing to read: its feedback form is on the card itself.
const formBody = (extra) => gateBody({ kind: "hitl", notes: ["Pick a layout"], attachments: [], ...extra });
const formGate = (script = {}) => gateway({ gate: [formBody()], ...script });

async function typeFeedback(card, text) {
  await card.click("option", "Send Feedback");
  card.modal.gateFeedbackEl.value = text;
}

test("AP-card-12: opening the card loads the plan and keeps its text and tokens out of the card", async () => {
  const server = gateway();
  const card = await openCard(server);
  assert.deepEqual(server.kinds(), ["gate", "plan"]);
  assert.equal(card.modal.gatePlan.readable, true);
  assert.doesNotMatch(everything(card.modal.contentEl), /Secret plan body|att_plan_token|token-bearer/);
  card.modal.close();

  // A plan with no decisions is approved from the card, at the version that
  // was read even when it changed while it loaded.
  const plain = (extra) => gateBody({ notes: ["Tale ready for review: synthetic.md"], ...extra });
  const moved = gateway({
    gate: [plain(), plain({ gate_version: "v2" })],
    plan: [errorReply(410, { code: "attachment_expired" }), fileReply(planText(null))],
  });
  const later = await openCard(moved);
  notices.length = 0;
  await later.click("option", "Tale");
  const { body } = moved.requests.at(-1);
  assert.deepEqual([moved.kinds(), body.expected_version, body.option_inputs], [["gate", "plan", "gate", "plan", "answer"], "v2", undefined]);
  assert.equal(later.modal.closed, true, "a confirmed answer closes the card");
  assert.equal(later.modal.cardEl, null, "the modal and reader are gone");
  assert.equal(notices.length, 1, "one notice on confirmation");
  assert.match(notices[0], /Answered.*Its task updates in a few minutes\./);
  assert.equal(later.modal.gateDraft, null, "no draft on reopen");
  assert.equal(later.modal.gateSubmitInFlight, false, "no stuck busy state");
});

test("AP-card-13: typed feedback survives a refusal, an error, and a reload, until it is sent", async () => {
  const server = formGate({
    gate: [formBody(), formBody({ gate_version: "v2" })],
    answer: [
      errorReply(400, { code: "invalid_request", message: "invalid action request: feedback is too vague" }),
      errorReply(500),
      errorReply(410, { code: "gone_stale" }),
      { status: 200, json: {} },
    ],
  });
  const card = await openCard(server);
  await typeFeedback(card, "Use two panes");
  await card.click("confirm");
  assert.match(card.text(), /feedback is too vague/, "SASE's reason, without its prefix");
  assert.equal(card.buttons("option").length, 3, "the buttons still work");
  assert.equal(card.modal.gateFeedbackEl.value, "Use two panes");

  await card.click("confirm");
  assert.match(card.text(), /Gateway had a problem/);
  await card.click("retry");
  assert.equal(server.kinds().at(-1), "gate", "Retry checks the gate first");
  assert.equal(card.modal.gateFeedbackEl.value, "Use two panes");

  await card.click("confirm");
  assert.match(card.text(), /Gate changed or expired/);
  await card.click("retry");
  assert.equal(card.modal.gateFeedbackEl.value, "Use two panes");
  notices.length = 0;
  await card.click("confirm");
  assert.deepEqual(server.requests.filter((request) => request.kind === "answer").map((request) => [request.body.feedback, request.body.expected_version]), [
    ["Use two panes", "v1"], ["Use two panes", "v1"], ["Use two panes", "v2"], ["Use two panes", "v2"],
  ]);
  assert.equal(card.modal.closed, true, "a confirmed answer closes the card");
  assert.equal(card.modal.cardEl, null);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Its task updates in a few minutes\./);
  assert.equal(card.modal.gateDraft, null);
  assert.equal(card.modal.gateSubmitInFlight, false);

  // Another gate's draft never appears, and a refused answer keeps the text.
  const other = await openCard(formGate({ gate: [formBody(), formBody({ gate_id: "req-plan-2" })], answer: [errorReply(400)] }));
  await typeFeedback(other, "Kept");
  await other.click("option", "Tale");
  assert.equal(other.modal.gateFeedbackEl.value, "Kept");
  await other.modal.agentGatewayRefresh();
  assert.ok(other.modal.gateFeedbackEl === null);
  other.modal.close();
});

test("AP-card-14: a slow approval says so after ten seconds and never reads as an outage", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release;
  const slow = () => new Promise((resolve) => { release = resolve; });
  const slowServer = formGate({ answer: [slow] });
  const card = await openCard(slowServer);
  await card.click("option", "Tale");
  assert.match(card.text(), /Answering…/);
  t.mock.timers.tick(9999);
  assert.doesNotMatch(card.text(), /still working/);
  t.mock.timers.tick(1);
  assert.match(card.text(), /SASE is still working\. You can close this card\./);
  assert.equal(card.buttons("option").length, 0, "still locked");
  t.mock.timers.tick(133000);
  await tick();
  notices.length = 0;
  release({ status: 200, json: {} });
  await tick();
  assert.deepEqual(slowServer.kinds().filter((kind) => kind === "answer"), ["answer"], "a slow answer sends once");
  assert.equal(card.modal.closed, true, "a confirmed answer closes the card");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Its task updates in a few minutes\./);

  // After 180 seconds without a reply, the gate itself says what happened.
  // A handled gate never counts as success and never closes.
  const handled = formGate({ gate: [formBody(), formBody({ notification: { dismissed: true } })], answer: [slow] });
  const done = await openCard(handled);
  await done.click("option", "Tale");
  t.mock.timers.tick(179999);
  await tick();
  assert.deepEqual(handled.kinds(), ["gate", "answer"]);
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(handled.kinds(), ["gate", "answer", "gate"], "one check");
  assert.equal(done.modal.closed, false, "a handled 409 never closes the card");
  assert.match(done.text(), /Already handled/);
  assert.match(done.text(), /didn't confirm your answer/);
  done.modal.close();

  const open = formGate({ answer: [slow] });
  const waiting = await openCard(open);
  await typeFeedback(waiting, "Still here");
  await waiting.click("confirm");
  // A card rebuilt while the answer is in flight does not start over.
  const before = open.requests.length;
  assert.equal(await waiting.modal.agentGatewayRefresh(), false);
  assert.equal(open.requests.length, before);
  t.mock.timers.tick(h.AGENT_GATEWAY_ANSWER_TIMEOUT_MS);
  await tick();
  assert.match(waiting.text(), /the gate is still open/);
  assert.equal(waiting.buttons("option").length, 3);
  assert.equal(waiting.modal.gateFeedbackEl.value, "Still here");
  waiting.modal.close();
});

test("AP-card-15: closing the card keeps the answer going, reports it, and keeps feedback that failed", async () => {
  let release;
  const slow = () => new Promise((resolve) => { release = resolve; });
  const server = formGate({ answer: [slow] });
  const card = await openCard(server);
  await typeFeedback(card, "Do not lose this");
  await card.click("confirm");
  card.modal.close();
  notices.length = 0;
  release(errorReply(400, { message: "invalid action request: too short" }));
  await tick();
  assert.equal(notices.length, 1);
  assert.match(notices[0], /did not go through\. too short/);
  assert.doesNotMatch(notices[0], /Do not lose this/);

  const again = await openCard(server, card.plugin);
  assert.equal(again.modal.gateFeedbackEl.value, "Do not lose this");
  await again.click("confirm");
  again.modal.close();
  notices.length = 0;
  release({ status: 200, json: {} });
  await tick();
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Answered.*Its task updates in a few minutes\./);
  assert.doesNotMatch(notices[0], /Do not lose this/);
  const clean = await openCard(server, card.plugin);
  assert.ok(clean.modal.gateFeedbackEl === null, "sent feedback does not come back");
  clean.modal.close();
});

test("AP-card-15b: a late answer never closes a newer card and keeps only unsent feedback", async () => {
  let release;
  const slow = () => new Promise((resolve) => { release = resolve; });
  const server = formGate({ answer: [slow] });
  const first = await openCard(server);
  await typeFeedback(first, "First feedback");
  await first.click("confirm");
  first.modal.close();
  const second = await openCard(server, first.plugin);
  assert.equal(second.modal.closed, false, "the newer card stays open");
  notices.length = 0;
  release({ status: 200, json: {} });
  await tick();
  assert.equal(notices.length, 1, "one notice for the late success");
  assert.match(notices[0], /Its task updates in a few minutes\./);
  assert.equal(second.modal.closed, false, "the newer card is left alone");
  assert.ok(second.modal.gateFeedbackEl === null, "only unsent feedback is retained");
  second.modal.close();
});

test("AP-mobile-16: mobile sends nothing", async () => {
  platform.isMobile = true;
  try {
    const server = gateway();
    const card = await openCard(server);
    assert.match(card.text(), /Answer in Telegram or SASE on desktop/);
    assert.equal(await card.plugin.agentPlanLoad(NOTIFICATION), null);
    assert.deepEqual(server.requests, []);
    card.modal.close();
  } finally {
    platform.isMobile = false;
  }
});
