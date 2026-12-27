// What the Agent stage does besides asking for an agent: the block ID, the
// lane, the freshness mark, and the link in today's note.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ARMED, PLAIN, TODAY, agentNote, deferred, fence, find, helpers, linked, notices, openAgent, screen, settle, today,
} = require("./task-card-agent-harness.cjs");

const FIX = today("linked", { pomodoro: "FIX" });
const BARE = "- [ ] #task Fix login redirect";
const press = async (stage, ...keys) => {
  for (const key of keys) stage.key(key);
  await settle();
};
const links = (stage) => stage.log.filter(([name]) => name === "link");
const walks = (stage) => stage.log.filter(([name]) => name === "walk").map(([, kind]) => kind);

test("Writes shows the link, the lane and the new ID before anything is checked", async () => {
  const stage = await openAgent({ contents: BARE, today: FIX, wait: false });
  assert.equal(screen(stage).also, "🍅 FIX · today Ready → Next ^fix-login-redirect");
  assert.equal(screen(stage).state, "◌ Checking…");
  await settle();
  await press(stage, "g", "1");
  assert.equal(screen(stage).also, "🍅 FIX · today Ready → Next ^fix-login-redirect", "choices leave it alone");
  assert.deepEqual([stage.writes, links(stage)], [[], []]);
});

test("Enter makes one edit, saves the note, then asks bob once", async () => {
  const stage = await openAgent({ contents: BARE, today: FIX });
  await press(stage, "Enter");
  const written = `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^fix-login-redirect${fence("#plan")}`;
  assert.deepEqual(stage.writes, [written]);
  assert.deepEqual(links(stage), [["link", "notes/login.md#^fix-login-redirect", written]], "bob reads the saved tag");
  assert.deepEqual(notices, ["Armed for @athena · Plan · 🍅 FIX"]);
  assert.equal(stage.picker.pickerOpen, false);
});

test("a new ID is free in the note, and names the task, not its agents", async () => {
  const taken = `${BARE}\n- [ ] #task Other ^fix-login-redirect`;
  assert.match(screen(await openAgent({ contents: taken, today: FIX })).also, /\^fix-login-redirect-2$/);
  const again = linked(["abc-12"], { status: "/" }).replace(" ^login", "");
  const stage = await openAgent({ contents: again, today: FIX, agents: { notes: { "abc-12": agentNote("accepted") } } });
  await press(stage, "n");
  assert.equal(screen(stage).also, "🍅 FIX · today ^fix-login-redirect");
});

test("a task that was already Next or In Progress keeps its lane and its keeps", async () => {
  for (const mark of ["*", "/"]) {
    const contents = `- [${mark}] #task Fix login redirect [fresh:: 2026-12-01] [keeps:: 2] ^login`;
    const stage = await openAgent({ contents, today: FIX });
    assert.equal(screen(stage).also, "🍅 FIX · today");
    await press(stage, "1", "Enter");
    assert.deepEqual(stage.writes, [
      `- [${mark}] #task Fix login redirect [fresh:: ${TODAY}] [keeps:: 2] #agent ^login`,
    ]);
  }
});

test("each outcome says what happens, and only a possible link asks bob", async () => {
  const cases = [
    [today("linked"), "🍅 Unnamed Pomodoro · today Ready → Next", " · 🍅 Unnamed Pomodoro", 1],
    [today("present", { pomodoro: "FIX" }), "🍅 already under FIX Ready → Next", " · 🍅 already under FIX", 0],
    [today("present", { snoozedUntil: "15:30" }), "⏰ later today · 15:30 Ready → Next", " · ⏰ later today · 15:30", 0],
    [today("deferred", { reason: "note_missing" }), "🍅 links in once today's note is ready Ready → Next",
      " · 🍅 links in once today's note is ready", 1],
    [today("settled"), "Ready → Next", "", 0],
    [today("blocked"), "🍅 links in when the agent starts", " · 🍅 links in when the agent starts", 0],
  ];
  for (const [plan, also, notice, calls] of cases) {
    const stage = await openAgent({ today: plan });
    assert.equal(screen(stage).also, also);
    await press(stage, "1", "Enter");
    assert.equal(notices.at(-1), `Armed for @athena · Do${notice}`);
    assert.equal(links(stage).length, calls, also);
  }
});

test("a task that waits for another agent still joins today, and the notice says both", async () => {
  const agentWaits = { version: 2, forTask: () => ({
    chip: { text: "⧗ after “Fix the parser”", amber: false },
    waits: [{ title: "Fix the parser", reason: "agent_active", state: "waiting", working: "running 12m" }],
  }) };
  const stage = await openAgent({ today: FIX, ledger: { agentWaits } });
  const { also, waits } = screen(stage);
  assert.deepEqual([also, waits], ["🍅 FIX · today Ready → Next", "Starts after “Fix the parser” lands · running 12m"]);
  await press(stage, "1", "Enter");
  assert.deepEqual(notices, ["Armed for @athena · Do · ⧗ after “Fix the parser” · 🍅 FIX"]);
});

test("a held task keeps its lane, its date and its freshness", async () => {
  const contents = "- [?] #task Fix login redirect [dependsOn:: design] ^login";
  const stage = await openAgent({ contents, today: today("blocked") });
  await press(stage, "1", "Enter");
  assert.deepEqual(stage.writes, [contents.replace(" [dep", " #agent [dep")]);
});

test("a bob that can't run leaves the tag and says when the link comes", async () => {
  const later = `Armed for @athena · Plan · ${helpers.TASK_CARD_AGENT_LINKS_LATER}`;
  for (const bob of [null, () => { throw new Error("gone"); }]) {
    const stage = await openAgent({ today: FIX, bob });
    await press(stage, "Enter");
    assert.equal(stage.writes.length, 1);
    assert.deepEqual(notices, [later]);
  }
  // Unsaved, so bob could not read the tag.
  const unsaved = await openAgent({ today: FIX, save: () => {} });
  await press(unsaved, "Enter");
  assert.deepEqual([links(unsaved), notices.at(-1)], [[], later]);
});

test("today's note not read yet changes no lane, and bob still decides", async () => {
  const stage = await openAgent({ contents: BARE, today: null, bob: FIX });
  assert.equal(screen(stage).also, "^fix-login-redirect");
  await press(stage, "1", "Enter");
  assert.deepEqual(stage.writes, [`${BARE} #agent ^fix-login-redirect`]);
  assert.equal(notices.at(-1), "Armed for @athena · Do · 🍅 FIX");
});

test("the card closes before bob answers, and the walk moves on once", async () => {
  const reply = deferred();
  const context = { reviewOrigin: { tier: "today" }, reviewLineIndex: 0, reviewBeforeLine: PLAIN };
  const stage = await openAgent({ context, today: FIX, bob: () => reply.promise });
  await press(stage, "Enter");
  assert.deepEqual([stage.picker.pickerOpen, walks(stage), notices], [false, ["link-today"], []]);
  reply.resolve(FIX);
  await settle();
  assert.deepEqual([walks(stage), notices], [["link-today"], ["Armed for @athena · Plan · 🍅 FIX"]]);
  // Nothing pulled this one into today, so its row stays.
  const held = await openAgent({ context, today: today("blocked") });
  await press(held, "Enter");
  assert.deepEqual(walks(held), ["tags"]);
});

test("Update and Edit in note leave the lane, the ID and today alone", async () => {
  const bareArmed = `${BARE} #agent${fence("#plan")}`;
  const update = await openAgent({ contents: bareArmed, today: FIX });
  assert.equal(screen(update).also, undefined);
  await press(update, "g", "Enter");
  assert.deepEqual(update.writes, [`${BARE} #agent${fence("#grill #plan")}`]);
  assert.equal(notices.at(-1), "Updated for @athena · Plan · Grill");
  const edit = await openAgent({ contents: BARE, today: FIX });
  await press(edit, "e");
  assert.deepEqual(edit.writes, [BARE + fence("#plan")]);
  assert.deepEqual([links(update), links(edit)], [[], []]);
});

test("Take back keeps the link and says where it is", async () => {
  const stage = await openAgent({ contents: ARMED, today: today("present", { pomodoro: "FIX" }) });
  await press(stage, "x");
  assert.deepEqual(stage.writes, [PLAIN]);
  assert.equal(notices.at(-1),
    "Request taken back · still linked under FIX · An agent that already picked it up keeps running");
  assert.deepEqual(links(stage), []);
  const none = await openAgent({ contents: ARMED, today: FIX });
  await press(none, "x");
  assert.equal(notices.at(-1), "Request taken back · An agent that already picked it up keeps running");
});

test("an inbox task has a dim tag, and Enter only repeats the hint", async () => {
  const hint = "Give it a home first · Ctrl+Shift+M";
  const stage = await openAgent({ contents: BARE, inbox: true, today: FIX });
  const { message, state, also, footer } = screen(stage);
  assert.deepEqual([message, state, also, footer[0]], [hint, "⚠ Blocked", undefined, "⏎ Launch (off)"]);
  const [tag] = find(stage.picker.contentEl, "bob-task-card-agent-tag");
  assert.ok(tag.classes.includes("is-dimmed"));
  let routed = 0;
  stage.picker.runInboxRoutedCommit = async () => { routed += 1; return false; };
  await press(stage, "Enter");
  await press(stage, "g");
  await press(stage, "Enter");
  assert.deepEqual(notices, [hint, hint]);
  assert.deepEqual([stage.writes, routed, stage.previews(), links(stage)], [[], 0, 0, []]);
  // Taking back a request that is already there still works.
  const armed = await openAgent({ contents: ARMED, inbox: true });
  assert.ok(!find(armed.picker.contentEl, "bob-task-card-agent-tag")[0].classes.includes("is-dimmed"));
  await press(armed, "x");
  assert.deepEqual(armed.writes, [PLAIN]);
});

test("a Task Link arms the linked task in its own note, open or not", async () => {
  for (const open of [true, false]) {
    const stage = await openAgent({ contents: PLAIN, link: { open }, today: FIX });
    assert.equal(screen(stage).also, "🍅 FIX · today Ready → Next");
    await press(stage, "Enter");
    const written = `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^login${fence("#plan")}`;
    assert.deepEqual(stage.writes, [written]);
    assert.deepEqual(links(stage), [["link", "notes/login.md#^login", written]]);
    assert.equal(notices.at(-1), "Armed for @athena · Plan · 🍅 FIX");
  }
});

test("a task in a daily note takes no freshness mark", () => {
  const plugin = { getFreshnessDateText: () => TODAY, getFreshnessStampLine: () => () => "stamped", getFreshnessApi: () => null };
  const stamps = (path) => helpers.BulletPropertyPickerModal.prototype.taskCardAgentStampsFor.call({ plugin }, path);
  assert.equal(stamps("2026/20261217.md"), null);
  assert.equal(stamps("notes/login.md").date, TODAY);
});
