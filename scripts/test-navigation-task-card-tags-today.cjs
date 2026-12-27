// What a new `#agent` from the Tags stage does besides the tag: the block ID,
// the lane, the freshness mark, and the link in today's note.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ARMED, PLAIN, TODAY, deferred, find, helpers, notices, openCard, settle, text, today,
} = require("./task-card-agent-harness.cjs");

const FIX = today("linked", { pomodoro: "FIX" });
const BARE = "- [ ] #task Fix login redirect";
const HINT = "Give it a home first · Ctrl+Shift+M";
const press = async (stage, ...keys) => {
  for (const key of keys) {
    stage.key(key);
    await settle();
  }
};
const links = (stage) => stage.log.filter(([name]) => name === "link").map(([, task]) => task);
const walks = (stage) => stage.log.filter(([name]) => name === "walk").map(([, kind]) => kind);
const footer = ({ picker }) => find(picker.taskCardTagsFooterEl, "bob-task-card-tags-consequence").map(text);
const batch = (lines) => ({
  contents: lines.join("\n"),
  context: { taskSession: { explicit: true, targets: lines.map((rawLine, line) => ({ line, rawLine })) } },
});

test("the footer names the link, the lane and the new ID", async () => {
  const stage = openCard({ contents: BARE, today: FIX });
  await press(stage, "g", "g");
  assert.deepEqual(footer(stage), [
    "🤖 shows in bob agents requests", "🍅 FIX · today · Ready → Next · adds ^fix-login-redirect",
  ]);
  assert.deepEqual([stage.writes, links(stage)], [[], []]);
});

test("the line preview marks every place that changes, and is the line that lands", async () => {
  const stage = openCard({ contents: BARE, today: FIX });
  await press(stage, "g", "g");
  const { segments, text: line } = stage.picker.taskCardTagsStageModel.linePreview;
  assert.deepEqual(segments, [
    { kind: "same", text: "- " }, { kind: "removed", text: "[ ]" }, { kind: "inserted", text: "[*]" },
    { kind: "same", text: " #task Fix login redirect" },
    { kind: "inserted", text: ` [fresh:: ${TODAY}] #agent ^fix-login-redirect` },
  ]);
  const [previewEl] = find(stage.picker.taskCardTagsFooterEl, "bob-task-card-tags-preview");
  assert.equal(find(previewEl, "is-insert").length, 2);
  await press(stage, "Enter");
  assert.deepEqual(stage.writes, [line]);
});

test("Enter makes one edit, saves the note, then asks bob once", async () => {
  const stage = openCard({ contents: BARE, today: FIX });
  await press(stage, "g", "g", "Enter");
  const written = `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^fix-login-redirect`;
  assert.deepEqual(stage.writes, [written]);
  assert.deepEqual(stage.log.find(([name]) => name === "link"), ["link", "notes/login.md#^fix-login-redirect", written]);
  assert.deepEqual(notices, ["🏷 #agent added · 🍅 FIX"]);
  assert.equal(stage.picker.pickerOpen, false);
});

test("a bob that can't run leaves the tag and says when the link comes", async () => {
  const stage = openCard({ today: FIX, bob: null });
  await press(stage, "g", "g", "Enter");
  assert.equal(stage.writes.length, 1);
  assert.deepEqual(notices, [`🏷 #agent added · ${helpers.TASK_CARD_AGENT_LINKS_LATER}`]);
});

test("a held task keeps its lane, and every other tag changes nothing but itself", async () => {
  const held = "- [?] #task Fix login redirect ^login";
  const blocked = openCard({ contents: held, today: today("blocked") });
  await press(blocked, "g", "g");
  assert.deepEqual(footer(blocked), [
    "🤖 request waits · Blocked tasks are not dispatched", helpers.TASK_CARD_AGENT_LINKS_LATER,
  ]);
  await press(blocked, "Enter");
  assert.deepEqual(blocked.writes, [held.replace(" ^", " #agent ^")]);
  assert.deepEqual(links(blocked), []);
  const off = openCard({ contents: BARE, today: FIX });
  await press(off, "g", "o", "f", "f", "Enter");
  assert.equal(off.picker.pickerOpen, true, "typing only filters");
  await press(off, "ArrowDown", "Enter");
  assert.deepEqual(off.writes, [`${BARE} #off`]);
  const remove = openCard({ contents: ARMED, today: FIX });
  await press(remove, "g", "g", "Enter");
  assert.deepEqual([remove.writes, links(remove), notices], [[PLAIN], [], ["🏷 #agent removed"]]);
});

test("a batch gets one ID and one link for each task, and one notice", async () => {
  const stage = openCard({
    ...batch([BARE, BARE, "- [ ] #task Read the paper ^paper"]),
    today: ({ line }) => (line < 3 ? FIX : today("linked", { pomodoro: "RSCH" })),
    bob: ({ blockId }) => (blockId === "paper" ? today("linked", { pomodoro: "RSCH" }) : FIX),
  });
  await press(stage, "g", "g");
  assert.equal(footer(stage)[1], "🍅 FIX, RSCH · today · Ready → Next · adds 2 block IDs");
  await press(stage, "Enter", "Enter");
  assert.deepEqual(stage.writes, [[
    `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^fix-login-redirect`,
    `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^fix-login-redirect-2`,
    `- [*] #task Read the paper [fresh:: ${TODAY}] #agent ^paper`,
  ].join("\n")]);
  assert.deepEqual(links(stage), [
    "notes/login.md#^fix-login-redirect", "notes/login.md#^fix-login-redirect-2", "notes/login.md#^paper",
  ]);
  assert.equal(notices.at(-1), "🏷 #agent added · 🍅 linked 3 under FIX, RSCH");
});

test("an ID that was taken since the draft writes nothing", async () => {
  const stage = openCard({ contents: BARE, today: FIX });
  await press(stage, "g", "g");
  stage.drift(`${BARE}\n- [ ] #task Other ^fix-login-redirect`);
  await press(stage, "Enter");
  assert.deepEqual([stage.writes, links(stage)], [[], []]);
  assert.equal(notices.at(-1), "Task changed; reopen the card");
});

test("an inbox task has a dim #agent that only repeats the hint", async () => {
  const stage = openCard({ contents: BARE, inbox: true, today: FIX });
  let routed = 0;
  stage.picker.runInboxRoutedCommit = async (_action, write) => { routed += 1; return write(); };
  await press(stage, "g");
  const row = () => stage.picker.items.find((item) => item.tagName === "agent");
  assert.deepEqual([row().state, row().disabledReason], ["disabled", HINT]);
  await press(stage, "g");
  assert.deepEqual(notices, [HINT]);
  await press(stage, "Enter");
  await press(stage, " ");
  assert.deepEqual(notices, [HINT, HINT, HINT]);
  assert.deepEqual([stage.writes, routed, links(stage), stage.picker.pickerOpen], [[], 0, [], true]);
  // The request can still be taken back there.
  const armed = openCard({ contents: ARMED, inbox: true, today: FIX });
  await press(armed, "g", "g", "Enter");
  assert.deepEqual(armed.writes, [PLAIN]);
});

test("the walk moves on once after a pull into today, before bob answers", async () => {
  const reply = deferred();
  const context = { reviewOrigin: { tier: "today" }, reviewLineIndex: 0, reviewBeforeLine: PLAIN };
  const stage = openCard({ context, today: FIX, bob: () => reply.promise });
  await press(stage, "g", "g", "Enter");
  assert.deepEqual([stage.picker.pickerOpen, walks(stage), notices], [false, ["link-today"], []]);
  reply.resolve(FIX);
  await settle();
  assert.deepEqual([walks(stage), notices], [["link-today"], ["🏷 #agent added · 🍅 FIX"]]);
  const held = openCard({ context, today: today("blocked") });
  await press(held, "g", "g", "Enter");
  assert.deepEqual(walks(held), ["tags"]);
});

test("several Task Links tag each task in its own note", async () => {
  const contents = `${PLAIN}\n- [/] #task Rotate the keys ^keys`;
  const stage = openCard({ contents, link: { ids: ["login", "keys"], open: false }, today: FIX });
  await press(stage, "g", "g", "Enter", "Enter");
  assert.deepEqual(stage.writes, [[
    `- [*] #task Fix login redirect [fresh:: ${TODAY}] #agent ^login`,
    `- [/] #task Rotate the keys [fresh:: ${TODAY}] #agent ^keys`,
  ].join("\n")]);
  assert.deepEqual(links(stage), ["notes/login.md#^login", "notes/login.md#^keys"]);
  assert.equal(notices.at(-1), "🏷 #agent added · 🍅 linked 2 under FIX");
});

test("a batch notice names each other outcome once", () => {
  const summary = helpers.taskCardAgentTodaySummary;
  assert.equal(summary([FIX, null, null, today("settled")]),
    `🍅 linked 1 under FIX · ${helpers.TASK_CARD_AGENT_LINKS_LATER}`);
  assert.equal(summary([today("present", { pomodoro: "FIX" }), today("settled")]), "🍅 already under FIX");
  assert.equal(summary([]), "");
});
