// Pure rules of the Task Card's Agent stage: the row's switch and target, the
// preview process and its report, who may launch, and what a launch writes.
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { ARMED, CONFIG, MACHINES, PLAIN, fence, helpers, previewReport, refuse, row } = require("./task-card-agent-harness.cjs");

const {
  normalizeAgentRecipeCatalog, orderedTaskCardRows, parseTaskCardAgentPreview: parse, planTaskCard,
  resolveTaskCardKey, runTaskCardAgentPreview, taskCardAgentEligibility, taskCardAgentEnabled,
  taskCardAgentFindSaseExecutable, taskCardAgentPreviewArgs, taskCardAgentPreviewIsCurrent, taskCardAgentRefusalRow,
  taskCardAgentRelocate, taskCardAgentRowDetail, taskCardAgentSafeProject, taskCardAgentSession, taskCardAgentTagEdit,
} = helpers;
const catalog = normalizeAgentRecipeCatalog(CONFIG);
const machines = { machines: MACHINES.agents.machines, defaultName: "athena", invalid: false };

function card(lineText, overrides = {}) {
  return planTaskCard({
    config: helpers.validateBulletPropertyConfig({ properties: [{ name: "scheduled", values: "date" }] }),
    content: lineText, cursorLine: 0, lineText, filePath: "inbox.md", agentEnabled: true,
    propertyContext: { isObsidianTask: true }, baseDate: new Date(2026, 11, 17), ...overrides,
  });
}
const agentRow = (model) => model.rows.find(({ id }) => id === "agent");
const session = (contents, line = 0) => taskCardAgentSession({
  contents, catalog, machines,
  target: { path: "notes/login.md", line, rawLine: contents.split(/\r?\n/)[line], blockId: "login" },
});

test("agent_card.delegate is still the switch, off by default, and d is free either way", () => {
  const off = card(PLAIN, { agentEnabled: undefined, agentConfigOptions: { fsModule: null } });
  assert.equal(agentRow(off), undefined);
  for (const key of ["a", "A", "d", "D"]) assert.equal(resolveTaskCardKey(off, { key }), null, key);
  for (const key of ["d", "D"]) assert.equal(resolveTaskCardKey(card(PLAIN), { key }), null, key);
  const read = (value) => {
    const text = JSON.stringify({ agent_card: { delegate: value } });
    return taskCardAgentEnabled({
      configPath: `/config/switch-${text}.yml`,
      fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: text.length }), readFileSync: () => text },
    });
  };
  assert.deepEqual([true, false, "true", undefined].map(read), [true, false, false, false]);
  assert.equal(taskCardAgentEnabled({ fsModule: null }), false);
});

test("the Agent row takes one open task, or a closed one that has an agent", () => {
  const open = card("- [ ] #task Ship ^ship");
  assert.equal(agentRow(open).enabled, true);
  const shown = orderedTaskCardRows(open).find(({ id }) => id === "agent");
  assert.deepEqual([shown.label, shown.shortcut, shown.detail], ["Agent…", "a", "Launch an agent"]);
  assert.deepEqual(resolveTaskCardKey(open, { key: "a" }), {
    type: "open-action", action: "agent", rowId: "agent", propertyName: "", targetCount: 1,
  });
  assert.equal(resolveTaskCardKey(open, { key: "a", repeat: true }).type, "ignored");
  assert.equal(agentRow(card("- [ ] #task Mention `[[agents/2026/doc]]` [[notes/ref]]")).enabled, true);

  for (const [line, reason] of [
    ["- [x] #task Done", /^Reopen the task to launch an agent$/],
    ["- [-] #task Dropped `[[agents/2026/doc]]`", /^Reopen the task/],
    ["- Plain bullet", /needs a task/],
    ["- [ ] Plain checkbox", /needs a task/],
  ]) {
    assert.equal(agentRow(card(line)).enabled, false, line);
    assert.match(agentRow(card(line)).unavailableReason, reason);
    assert.equal(resolveTaskCardKey(card(line), { key: "a" }).type, "unavailable");
  }
  for (const status of [" ", "/", "x", "-"]) {
    const line = `- [${status}] #task Bug [[agents/2026/sase-1|🤖 sase-1]] ^bug`;
    assert.equal(agentRow(card(line)).enabled, true, line);
    assert.equal(agentRow(card(line)).detail, "🤖 sase-1", "without Ledger Tools there is only a name");
  }
  const two = "- [ ] #task One\n- [ ] #task Two";
  const counted = agentRow(card("- [ ] #task One", {
    content: two,
    taskSession: {
      explicit: true, requestedCount: 2,
      targets: two.split("\n").map((rawLine, line) => ({ line, rawLine, path: "inbox.md" })),
    },
  }));
  assert.equal(counted.enabled, false);
  assert.equal(counted.unavailableReason, "Pick one task, or press g to tag them all");
});

test("the row's detail says what the task already has", () => {
  const detail = (contents, line = 0) =>
    taskCardAgentRowDetail(contents, { line, rawLine: contents.split("\n")[line] }, machines);
  const warning = (indent) => `\n${indent}- ⚠️ AGENT: unknown machine apolo · use one of: athena`;
  for (const [contents, expected] of [
    [PLAIN, "Launch an agent"],
    [`${PLAIN}\n- [ ] #task Other${fence("#plan")}`, "Launch an agent"],
    [PLAIN + fence("#beau #plan"), "Recipe ready · #beau #plan"],
    [PLAIN + fence("First line\nsecond"), "Recipe ready · First line…"],
    [`${PLAIN}\n\t\`\`\`sase @apollo\n\t\`\`\``, "Recipe ready · @apollo"],
    [ARMED, "◌ Waiting · @athena"],
    [ARMED + fence("#plan", "apollo"), "◌ Waiting · @apollo"],
    [ARMED + fence("#plan", "auto"), "◌ Waiting · @auto"],
    [ARMED + warning("\t"), "⚠ Refused · unknown machine apolo"],
    // Another task's row, and one shown in code, say nothing about this task.
    [`${ARMED}\n\t- [ ] #task Child${warning("\t\t")}`, "◌ Waiting · @athena"],
    [`${ARMED}\n\t\`\`\`text${warning("\t")}\n\t\`\`\``, "◌ Waiting · @athena"],
    [`${PLAIN}\n\t\`\`\`sase\n\t#plan`, "⚠ The sase block needs fixing"],
  ]) assert.equal(detail(contents), expected, contents);
  const renamed = { ...machines, machines: [...machines.machines, { name: "hypnos", hosts: ["mac"], label: "laptop", color: "green" }] };
  for (const [contents, expected] of [
    [`${PLAIN}\n\t\`\`\`sase @mac\n\t\`\`\``, "Recipe ready · @hypnos"],
    [ARMED + fence("#plan", "mac"), "◌ Waiting · @hypnos"],
  ]) assert.equal(taskCardAgentRowDetail(contents, { line: 0, rawLine: contents.split("\n")[0] }, renamed), expected);
  assert.deepEqual(taskCardAgentRefusalRow(`${ARMED}\n\t- ⚠️ AGENT: bad \\[x\\] · fix \\*it\\*`, 0),
    { reason: "bad [x]", fix: "fix *it*" });
});

test("the preview asks about the saved task and finds the sase command", async () => {
  assert.deepEqual(taskCardAgentPreviewArgs({ path: "notes/inbox.md", line: 4, blockId: "ship-it" }),
    ["bob", "preview", "--task", "notes/inbox.md#^ship-it", "-f", "json"]);
  assert.deepEqual(taskCardAgentPreviewArgs({ path: "notes/inbox.md", line: 4, rawLine: "- [ ] Plain" }),
    ["bob", "preview", "--note", "notes/inbox.md", "--line", "5", "-f", "json"]);
  assert.equal(taskCardAgentPreviewArgs({}), null);
  assert.equal(taskCardAgentFindSaseExecutable({
    home: "/home/tester", env: { PATH: "/custom/bin" }, platform: "linux", pathModule: path,
    fsModule: {
      constants: { X_OK: 1 }, accessSync: () => {}, realpathSync: (file) => file,
      statSync: (file) => ({ isFile: () => file === "/home/tester/.local/bin/sase" }),
    },
  }), "/home/tester/.local/bin/sase");

  const target = { path: "inbox.md", line: 2, rawLine: "- [ ] Ship ^ship", blockId: "ship" };
  let seen;
  const run = (reply, options = {}) => runTaskCardAgentPreview(target, {
    saseBin: "/usr/local/bin/sase", vaultBasePath: "/vault", env: { DATE: "date", KEEP: "yes" }, isMobile: false,
    execFile(command, args, settings, done) {
      seen = { command, args, settings };
      done(...reply);
    },
    ...options,
  });
  assert.equal((await run([null, JSON.stringify(previewReport(PLAIN, 0)), ""])).ok, true);
  assert.equal(seen.command, "/usr/local/bin/sase");
  assert.deepEqual(seen.args, ["bob", "preview", "--task", "inbox.md#^ship", "-f", "json"]);
  assert.deepEqual(seen.settings.env, { KEEP: "yes", NO_COLOR: "1", BOB_DIR: "/vault" });
  assert.ok(seen.settings.timeout > 0);

  const never = () => { throw new Error("must not start"); };
  for (const [reply, options, code, message] of [
    [[], { isMobile: true, execFile: never }, "desktop_required", /desktop app.*Tags \(g\)/],
    [[], { execFile: null }, "desktop_required", /desktop/],
    [[], { execFile: never }, "preview_unavailable", /start/],
    [[null, "not json", ""], {}, "preview_unavailable", /check this task/],
    [[{ code: "ENOENT" }, "", ""], {}, "sase_not_found", /find the sase command/],
    [[{ killed: true }, "", ""], {}, "preview_timeout", /too long/],
    [[{ code: 1 }, "", "boom\ntrace"], {}, "preview_unavailable", /^boom$/],
    [[{ code: 1 }, JSON.stringify({ schema_version: 1, ok: false, error: { code: "no_vault", message: "No vault" } }), ""],
      {}, "no_vault", /^No vault$/],
  ]) {
    const result = await run(reply, options);
    assert.deepEqual([result.ok, result.code], [false, code]);
    assert.match(result.message, message);
  }
});

const PLAN = { recipe: catalog.recipes[1], keepsWorkflow: false, changed: true, machineKnown: true };
const RESEARCH = { ...PLAN, recipe: catalog.recipes[2] };
const judge = (overrides, draft = PLAN, contents = PLAIN) => taskCardAgentEligibility(parse(previewReport(contents, 0, overrides)), draft);

test("a project key is never shown, and anything unknown refuses", () => {
  assert.equal(taskCardAgentSafeProject("gh_sase-org__sase"), "");
  assert.equal(taskCardAgentSafeProject("SASE"), "SASE");
  const hidden = judge({ route: { project: "gh_bobs-org__bob-cli" } });
  assert.deepEqual([hidden.ok, hidden.code, hidden.project], [false, "no_project", ""]);
  assert.doesNotMatch(hidden.message, /gh_/);
  assert.equal(judge({ route: null }).ok, false);
  assert.equal(judge({ modes: { plan: row({ visibility: "unknown" }) } }).code, "visibility_unknown");
  assert.equal(judge({ modes: { plan: null } }).code, "mode_unavailable");
  assert.equal(judge({ modes: { plan: { ...row(), allowed: undefined } } }).ok, false);
  const blocked = judge({ modes: { plan: refuse("public_store", "Needs a public tag") } });
  assert.deepEqual([blocked.ok, blocked.message], [false, "Needs a public tag"]);
});

test("a new workflow uses its configured rows, and a swarm that plans needs both", () => {
  const plan = judge({});
  assert.deepEqual([plan.ok, plan.size, plan.visibility, plan.estimate, plan.swarm], [true, "large", "private", true, false]);
  const swarm = judge({ modes: { plan: row({ size: "large", visibility: "public" }) } }, RESEARCH);
  assert.deepEqual([swarm.ok, swarm.size, swarm.visibility, swarm.swarm], [true, "large", "public", true]);
  assert.equal(judge({ modes: { plan: refuse("mode_disabled", "Plans are off") } }, RESEARCH).message, "Plans are off");
  assert.equal(judge({ modes: { research: refuse("blocked", "Blocked") } }, RESEARCH).message, "Blocked");
  // The saved workflow has the mode that the preview worked out.
  const kept = { recipe: null, keepsWorkflow: true, changed: false, machineKnown: true };
  const saved = PLAIN + fence("#tale the thing");
  assert.equal(judge({ modes: { plan: refuse("blocked", "Blocked") } }, kept, saved).message, "Blocked");
  assert.deepEqual([judge({}, kept, saved).ok, judge({}, kept, saved).estimate], [true, false]);
});

test("another machine's task arms only when its owner is known and nothing else is wrong", () => {
  const moved = (arming) => row({ allowed: false, refusal: { code: "wrong_machine", message: "belongs to apollo" }, arming });
  const owner = { name: "apollo", source: "default", known: true, owner: "apollo", owned: false };
  const ask = (arming, machine = owner, draft = PLAN) => judge({ machine, modes: { plan: moved(arming) } }, draft);
  assert.equal(ask({ allowed: true, refusal: null }).ok, true);
  const behind = ask({ allowed: false, refusal: { code: "blocked", message: "Task is blocked" } });
  assert.deepEqual([behind.ok, behind.message], [false, "Task is blocked"]);
  assert.match(ask(undefined).message, /runs on apollo.*Update sase-bob/);
  for (const machine of [{ ...owner, known: false }, { ...owner, owner: null }, null]) {
    assert.equal(ask({ allowed: true, refusal: null }, machine).ok, false);
  }
  assert.equal(ask({ allowed: true, refusal: null }, owner, { ...PLAN, machineKnown: false }).ok, false);
});

test("a preview counts only for the recipe and machine it read", () => {
  const current = (contents, saved, overrides) => taskCardAgentPreviewIsCurrent(parse(previewReport(contents, 0, overrides)), saved);
  const planned = PLAIN + fence("#plan\nmore");
  assert.equal(current(PLAIN, { payload: "", machine: null }), true);
  assert.equal(current(planned, { payload: "#plan\nmore", machine: null }), true);
  assert.equal(current(planned, { payload: "#plan", machine: null }), false);
  assert.equal(current(planned, { payload: "", machine: null }), false);
  assert.equal(current(PLAIN, { payload: "#plan", machine: null }), false);
  assert.equal(current(PLAIN + fence("#plan", "apollo"), { payload: "#plan", machine: null }), false);
  assert.equal(current(PLAIN + fence("#plan", "apollo"), { payload: "#plan", machine: "apollo" }), true);
  assert.equal(current(PLAIN, { payload: "", machine: null }, { sase_block: null }), false);
  // Bob hashes the file's CRLF, and the editor hands out LF.
  const { sase_block: crlf } = previewReport(PLAIN + fence("#plan\r\nmore"), 0);
  assert.equal(current(planned, { payload: "#plan\nmore", machine: null }, { sase_block: crlf }), true);
});

test("arming cleans up retired tags and leaves protected text alone", () => {
  for (const tags of ["", " #agent_plan", " #agent_research", " #agent #agent_plan #agent_research"]) {
    const line = `- [ ] #task Fix \`#agent_plan\` [fresh:: 2026-12-17]${tags} ^fix`;
    const armed = "- [ ] #task Fix `#agent_plan` [fresh:: 2026-12-17] #agent ^fix";
    assert.deepEqual(taskCardAgentTagEdit(line, true), { ok: true, line: armed });
    assert.deepEqual(taskCardAgentTagEdit(armed, true), { ok: true, line: armed });
    assert.deepEqual(taskCardAgentTagEdit(line, false), { ok: true, line: armed.replace(" #agent ^", " ^") });
  }
});

test("a session starts from the task and only a fresh one takes the default", () => {
  const start = (contents) => {
    const { choices, fresh, asWritten, armed } = session(contents);
    return [choices.workflow, choices.machine, fresh, asWritten, armed];
  };
  assert.deepEqual(start(PLAIN), ["plan", null, true, false, false]);
  assert.deepEqual(start(ARMED), ["do", null, false, false, true]);
  assert.deepEqual(start(`${PLAIN}\n\t\`\`\`sase @apollo\n\t\`\`\``), ["do", "apollo", false, false, false]);
  assert.deepEqual(start(PLAIN + fence("#research_swarm(plan=true)")), ["research", null, false, false, false]);
  assert.deepEqual(start(PLAIN + fence("Read this first #plan")), [null, null, false, true, false]);
  assert.deepEqual(start(PLAIN + fence("#epic #plan")), [null, null, false, true, false]);
});

test("Edit in note handles spaces, CRLF, empty interiors, nested decoys and bad blocks", () => {
  const prefix = "🐈\r\n" + PLAIN + "\r\n";
  const edit = (contents, choices) => {
    const state = session(contents, 1);
    assert.equal(state.ok, true);
    return helpers.taskCardAgentEditPlan(state, { text: "", machine: null, ...choices });
  };
  const link = "  - 🪢 **LINKS:** [[#^b]]\r\n";
  const req = "  - [ ] req\r\n    ```sase\r\n    nested\r\n    ```\r\n";
  const result = edit(prefix + link + req);
  assert.equal(result.updated, prefix + link + "  ```sase\r\n  \r\n  ```\r\n" + req);
  assert.deepEqual(result.cursor, { line: 4, ch: 2 });
  const adjacent = edit(prefix + "  - ~~~sase\r\n    ~~~\r\n");
  assert.equal(adjacent.updated, prefix + "  - ~~~sase\r\n    \r\n    ~~~\r\n");
  assert.deepEqual(adjacent.cursor, { line: 3, ch: 4 });
  // A block nobody can read keeps its bytes, and the caret goes to it.
  for (const bad of ["  ~~~sase\r\n", " ~~~sase\r\n ~~~", "  ~~~sase\r\n  ~~~" + fence("other")]) {
    const contents = prefix + bad;
    assert.ok(session(contents, 1).broken);
    assert.equal(edit(contents).updated, contents);
    assert.equal(edit(contents).cursor.line, 2);
  }
});

test("a changed note gives up the task unless its block ID or exact line finds it", () => {
  const target = (rawLine, blockId = null) => ({ path: "n.md", line: 0, rawLine, blockId });
  const found = (contents, wanted) => (taskCardAgentRelocate(contents, wanted) || {}).line;
  assert.equal(found(`- new\n${ARMED}`, target(PLAIN, "login")), 1);
  assert.equal(found(`${PLAIN}\n${PLAIN}`, target(PLAIN, "login")), undefined);
  assert.equal(found("- [ ] #task Other", target(PLAIN, "login")), undefined);
  const bare = "- [ ] #task Same words";
  assert.equal(found(`- new\n${bare}`, target(bare)), 1);
  assert.equal(found(`${bare}\n${bare}`, target(bare)), undefined);
  assert.equal(found(`${bare} now`, target(bare)), undefined);
  assert.equal(found(`\`\`\`text\n${bare}\n\`\`\``, target(bare)), undefined);
});
