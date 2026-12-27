// The agents of a completion: which tasks are not offered because an agent has
// them, and which tagged tasks start now. The plugin runs the real close over an
// in-memory vault; Bob Ledger Tools' answers are fakes of its public shapes.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin, attachActiveMarkdownView, createInMemoryObsidianApp, createTextEditor, helpers, notices,
} = require("./task-status-cycler-harness.cjs");
const { helpers: navigation } = require("./navigation-hotkeys-harness.cjs");

const TODAY = helpers.formatLocalDate();
const DAILY = helpers.todayDailyPath({}, new Date(`${TODAY}T12:00:00`));
const CLOSED = { path: "done.md", blockId: "finish", taskId: "done__finish", text: "Finish the parser" };
const LINKS = "  - 🪢 **LINKS:** starts after [[done#^finish]]";
const K1 = "[[agents/2026/k1|🤖 k1]]";
let configs = 0;

// `starts` is what `api.agentWaits.startedBy` answers.
function makeClose({ source, starts = [], working = false, waits = 2, notice = 7, labels = ["starts after"] }) {
  const day = [`# ${TODAY}`, "", "## Pomodoros", "- [ ] () — FIX", "\t- [[done#^finish]]", "- [ ] () — WRITE"].join("\n");
  const sources = {
    "done.md": "- [x] #task Finish the parser [id:: done__finish] ^finish", "source.md": `${source}\n${LINKS}`, [DAILY]: day,
  };
  const harness = createInMemoryObsidianApp(sources);
  const editor = createTextEditor(day, { line: 4, ch: 5 });
  const plugin = new TaskStatusCyclerPlugin();
  attachActiveMarkdownView(plugin, harness, editor, DAILY);
  plugin.getScheduleLogDateString = () => TODAY;
  plugin.scheduleCenterEditorLineInView = () => {};
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const shown = [];
  const asked = [];
  const tasks = helpers.tasksFromDocuments(Object.entries(sources).map(([path, text]) => ({ path, text }))).map((task) => ({
    path: task.path, lineNumber: task.line, status: task.status, originalMarkdown: task.lineText,
    description: task.text, blockId: task.blockId, id: task.taskId, dependsOn: task.dependsOn,
  }));
  const plugins = harness.app.plugins && harness.app.plugins.plugins;
  harness.app.plugins = { plugins: {
    ...plugins,
    "obsidian-tasks-plugin": { getTasks: () => tasks, getState: () => "Warm" },
    "bob-navigation-hotkeys": { api: {
      version: 3,
      notice: { version: notice, showUnblocked(model) { shown.push(model); return Boolean(navigation.buildUnblockedNoticeModel(model, {})); } },
      successors: { version: 3, pick: async (model) => ({
        picks: model.groups.flatMap((group) => group.rows).filter((row) => row.selectable && row.key).map((row) => ({ key: String(row.key) })),
      }) },
    } },
    "bob-ledger-tools": { api: {
      relationIndex: { version: 2, ...helpers.buildFakeRelationIndex(sources) },
      taskAgents: { version: 1, forTask: ({ text }) =>
        (text.includes(K1) ? [{ readable: true, state: working ? "running" : "accepted", superseded: false, redoPending: false }] : []) },
      agentWaits: { version: waits, startedBy(closed, options) { asked.push([closed, options]); return starts; } },
    } },
  } };
  configs += 1;
  const yaml = { relations: { successor_labels: ["starts after"], agent_wait_labels: labels } };
  const relationConfig = {
    configPath: `/tmp/bob-cycler-agents-${configs}.yml`, env: { HOME: "/tmp", XDG_CONFIG_HOME: "/tmp" },
    fsModule: { statSync: () => ({ mtimeMs: configs, size: 1 }), readFileSync: () => "" }, parseYaml: () => yaml,
  };
  notices.length = 0;
  return {
    asked, plugin, shown, note: () => harness.getSource("source.md"),
    close: async (options = {}) => (await plugin.finalizeClosedTasks([CLOSED], {
      editor, activePath: DAILY, dailyPath: DAILY, relationConfig, ...options,
    })).successors,
  };
}
const heldOf = (model) => ((model && model.relation_held) || []).map((row) => [row.reason, row.message]);
const start = (blockId, title) => ({ path: "source.md", line: 0, text: "", blockId, title });

test("a tagged task that starts now is not offered, held or marked", async () => {
  const env = makeClose({ source: "- [ ] #task Write the docs #agent ^docs", starts: [start("docs", "Write the docs")] });
  const model = await env.close();
  assert.deepEqual(model.agent_starts.map(({ blockId }) => blockId), ["docs"]);
  assert.deepEqual(heldOf(model), []);
  assert.deepEqual(model.predecessors.map(({ text }) => text), ["Finish the parser"]);
  assert.match(env.note(), /^- \[ \] #task Write the docs #agent \^docs/, "bob starts it, not this gesture");
  assert.deepEqual(env.asked[0][0].map(({ blockId }) => blockId), ["finish"]);
  assert.deepEqual(notices, ["✓ Finish the parser · starts 1 agent"], "no card, so one plain line");
});

test("a tagged task that waits for more stays held, and says so", async () => {
  const model = await makeClose({ source: "- [ ] #task Write the docs #agent ^docs" }).close();
  assert.equal("agent_starts" in (model || {}), false);
  const env = makeClose({ source: "- [ ] #task Write the docs #agent ^docs", starts: [start("other", "Something else")] });
  assert.deepEqual(heldOf(await env.close()), [["has_agent", "“Write the docs” has an agent · it starts when “Finish the parser” lands"]]);
});

test("a task whose agent still works is held, and one whose agent is over is offered", async () => {
  const source = `- [ ] #task Write the docs ${K1} ^docs`;
  const over = await makeClose({ source }).close();
  assert.deepEqual(over.relation_successors.map((row) => row.block_id), ["docs"]);
  const working = await makeClose({ source, working: true }).close();
  assert.equal(Boolean(working && (working.relation_successors || []).length), false);
});

test("the card counts the agents, and older parts say nothing wrong", async () => {
  const source = "- [ ] #task Write the docs ^docs";
  const starts = [start("a", "A"), start("b", "B")];
  const card = makeClose({ source, starts });
  await card.close();
  assert.equal(card.shown.length, 1);
  const view = navigation.buildUnblockedNoticeModel(card.shown[0], {});
  assert.equal(view.receipt, "✓ Finish the parser · starts 2 agents");
  assert.match(view.text, /^✓ Finish the parser · starts 2 agents\n/);
  assert.deepEqual(notices, []);
  // An older card would drop the count, so the plain notice says it all.
  const older = makeClose({ source, starts, notice: 3 });
  await older.close();
  assert.equal(older.shown.length, 0);
  assert.match(notices[0], /^✓ Finish the parser · starts 2 agents\n/);
  const ledger = makeClose({ source, starts, waits: 1 });
  assert.equal("agent_starts" in await ledger.close(), false);
});

test("a cancel starts nothing, and the review walk's toast gets the short line", async () => {
  const source = "- [ ] #task Write the docs #agent ^docs";
  const starts = [start("docs", "Write the docs")];
  const canceled = makeClose({ source, starts });
  const model = await canceled.close({ closeKind: "cancelled" });
  assert.equal(Boolean(model && model.agent_starts), false);
  assert.deepEqual(canceled.asked, []);
  const done = { predecessors: [{ text: "Finish the parser #agent" }], unblocked: [], agent_starts: starts };
  assert.equal(helpers.successorNoticeText(done), "✓ Finish the parser · starts 1 agent");
  assert.equal(helpers.successorNoticeText(done, { composed: true }), "⧗ starts 1 agent");
  assert.equal(helpers.successorNoticeText({ ...done, agent_starts: undefined }), "");
});
