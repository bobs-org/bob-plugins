// The Task Card's two ways to arm a task, Tags and Agent, over the real
// Ledger Tools detector (bob-cli-13p.6): when the TODO card opens, what it
// replaces, and what a note that changed underneath it does.
"use strict";
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub, defer, flushDeferred, pressKey } = require("./modal-harness.cjs");
const { helpers: ledger } = require("./task-todos-harness.cjs");

global.window = { setTimeout: defer, addEventListener() {}, removeEventListener() {} };
const opened = [];
const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithModalHarness(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Modal: class extends ModalStub {
        constructor(app) {
          super(app);
          opened.push(this);
        }
      },
      Notice: class { constructor(message) { notices.push(String(message)); } },
      Plugin: class {},
      parseYaml: () => ({ agent_card: { delegate: true } }),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers } = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;

const HERE = "inbox.md";
const TAGS = { schema_version: 1, tags: [
  { name: "agent", tag: "#agent", group: "agent", accelerator: "a", listed: true, reserved: true },
  { name: "hide", tag: "#hide", group: null, accelerator: "h", listed: true, reserved: false },
] };
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    flushDeferred();
  }
};
const texts = (node) => [node.textContent, ...(node.children || []).flatMap(texts)].filter(Boolean);
const byClass = (node, name) => [
  ...(node.classes?.includes(name) ? [node] : []),
  ...(node.children || []).flatMap((child) => byClass(child, name)),
];
const shown = (node, name) => byClass(node, name).map((el) => texts(el).join(""));

// An editor whose every write is one undo step.
class Editor {
  constructor(text) {
    this.text = text;
    this.undo = [];
    this.cursor = { line: 0, ch: 0 };
  }
  getValue() { return this.text; }
  getLine(line) { return this.text.split("\n")[line] ?? null; }
  lineCount() { return this.text.split("\n").length; }
  getCursor() { return { ...this.cursor }; }
  setCursor(line, ch) { this.cursor = typeof line === "object" ? { ...line } : { line, ch }; }
  focus() {}
  transaction({ changes }) {
    this.undo.push(this.text);
    const at = ({ line, ch }) => this.text.split("\n").slice(0, line).join("\n").length + (line ? 1 : 0) + ch;
    const ordered = changes.map(({ from, to, text }) => [at(from), at(to || from), text]).sort((a, b) => b[0] - a[0]);
    for (const [from, to, text] of ordered) this.text = this.text.slice(0, from) + text + this.text.slice(to);
  }
}

// The cursor's task by default. `linked` names tasks in closed notes instead,
// as a counted Task Link session does.
function openCard({ text, files = {}, linked = null, ledgerApi, preview = null, count = 1, review = false }) {
  opened.length = 0;
  notices.length = 0;
  const editor = new Editor(text);
  const vault = new Map(Object.entries(files));
  const log = [];
  const app = {
    vault: {
      adapter: { getBasePath: () => "/vault" },
      getAbstractFileByPath: (path) => (vault.has(path) || path === HERE ? { path } : null),
      read: async ({ path }) => {
        if (vault.get(path) === null) throw new Error("unreadable");
        return path === HERE ? editor.text : vault.get(path);
      },
      process: async ({ path }, change) => {
        log.push(path);
        vault.set(path, change(String(vault.get(path))));
      },
    },
    metadataCache: { getFileCache: () => null },
    plugins: { plugins: { "bob-ledger-tools": { api: ledgerApi === undefined
      ? { taskTodos: { version: 1, scan: ledger.taskTodosScan } }
      : ledgerApi } } },
  };
  const plugin = {
    app,
    getFreshnessApi: () => ({ setRefreshLine() {}, config: () => ({ interval: 7 }) }),
    getVaultBasePath: () => "/vault",
    getOpenMarkdownEditorForPath: (path) => (path === HERE ? editor : null),
    continueReviewWalkAfter: async (_origin, outcome) => { log.push(["walk", outcome]); return { ok: true }; },
    taskCardAgentTestOptions: {
      configPath: "/tmp/agent-todo-card.yml",
      fsModule: { statSync: () => ({ mtimeMs: 1, size: 10 }), readFileSync: () => "agent_card:\n  delegate: true\n" },
    },
  };
  const lines = text.split("\n");
  const taskSession = count > 1
    ? { explicit: true, targets: lines.flatMap((rawLine, line) =>
      /^- \[.\] #task/.test(rawLine) ? [{ line, rawLine }] : []).slice(0, count) }
    : null;
  const linkSession = linked && { kind: "task-link", valid: true, targets: [], resolved: linked.map((path) => ({
    path, line: 0, rawLine: files[path].split(/\r?\n/)[0], content: files[path],
  })) };
  const picker = new helpers.BulletPropertyPickerModal(app, plugin, editor, { line: 0, ch: 0 }, lines[0],
    helpers.validateBulletPropertyConfig({ properties: [
      { name: "scheduled", values: "date" }, { name: "dependsOn", values: "local_task_id" },
    ] }),
    { filePath: HERE, propertyContext: { isObsidianTask: true }, baseDate: new Date(2026, 11, 22), taskSession, linkSession });
  picker.taskCardTagsReport = TAGS;
  picker.taskCardAgentPreviewRunner = async (target) => {
    const allowed = { allowed: true, visibility: "private", refusal: null };
    const { payload } = helpers.taskCardAgentSavedRecipe(editor.text, target);
    const digest = payload ? `sha256:${crypto.createHash("sha256").update(payload).digest("hex")}` : null;
    return helpers.parseTaskCardAgentPreview({
      schema_version: 1, ok: true, route: { project: "dev" }, visibility: "private",
      modes: { direct: allowed, plan: allowed, research: allowed },
      sase_block: { present: Boolean(payload), digest, mode: preview || "direct" },
      machine: { name: null, source: "default", known: true, owner: null, owned: true },
    });
  };
  if (review) picker.reviewOrigin = { tier: "ready" };
  picker.runInboxRoutedCommit = async (action, write) => {
    log.push(["route", action.label]);
    return await write();
  };
  // Closing the card settles too, without an answer. Only answers count here.
  picker.settleReviewOrigin = async (kind) => { if (kind) log.push(["review", kind]); };
  picker.open();
  flushDeferred();
  opened.length = 0;
  const key = async (name, modifiers) => {
    const target = opened.find((modal) => modal.isOpen) || picker;
    if (target === picker && picker.inputEl) picker.inputEl.focus();
    pressKey(target, name, modifiers);
    await settle();
  };
  return { picker, editor, vault, log, key, card: () => opened.find((modal) => modal.isOpen) || null };
}

const TASK = "- [ ] #task Ship it ^ship";
const ARMED = "- [ ] #task Ship it #agent ^ship";
const TODO = "\n\t- TODO: pick a host";
const footer = (picker) => texts(picker.taskCardTagsFooterEl).join(" ");
// Tags: `g` opens the stage, `a` stages the tag, Enter applies.
async function tagStage(options) {
  const opened = openCard(options);
  await opened.key("g");
  await opened.key("a");
  return opened;
}

test("Tags asks once before the first tag, and y writes it in one undo", async () => {
  const { picker, editor, log, key, card } = await tagStage({ text: TASK + TODO, review: true });
  assert.match(footer(picker), /⚠ 1 TODO in this task · Bob asks before arming/);
  await key("Enter");
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-title"), ["Arm #agent with 1 TODO?"]);
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-subtitle"), ["inbox.md · Ship it"]);
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-row"), ["TODO: pick a host"]);
  assert.equal(editor.text, TASK + TODO);
  // The opening Enter has not come back up in this harness, so it is inert.
  await key("Enter");
  assert.ok(card());
  await key("y");
  assert.equal(card(), null);
  assert.equal(editor.text, ARMED + TODO);
  assert.deepEqual(editor.undo, [TASK + TODO]);
  assert.deepEqual(log, [["route", "apply tags"], ["review", "tags"]]);
  assert.equal(picker.pickerOpen, false);
});

test("a declined card writes, routes and advances nothing, and keeps the draft", async () => {
  for (const no of ["Escape", "q", "x"]) {
    const { picker, editor, log, key, card } = await tagStage({ text: TASK + TODO, review: true });
    await key("Enter");
    await key(no);
    assert.equal(card(), null);
    assert.equal(editor.text, TASK + TODO);
    assert.deepEqual(log, []);
    assert.equal(picker.pickerOpen, true);
    assert.equal(picker.taskCardTagsStageModel.changeCount, 1, "the tag is still staged");
    assert.equal(picker.inputEl.focused, true);
    // Asking again is a new question.
    await key("Enter");
    await key("y");
    assert.equal(editor.text, ARMED + TODO);
  }
});

test("Tags stays quiet without a TODO, on an armed task, and when removing the tag", async () => {
  for (const [text, keys, after] of [
    [TASK, ["a"], ARMED],
    [`${TASK}\n\t- [x] TODO: done\n\t- \`TODO: code\``, ["a"], `${ARMED}\n\t- [x] TODO: done\n\t- \`TODO: code\``],
    [ARMED + TODO, ["h"], ARMED.replace(" ^", " #hide ^") + TODO],
    [`- [ ] #task Ship it #AGENT ^ship${TODO}`, ["h"], `- [ ] #task Ship it #AGENT #hide ^ship${TODO}`],
    [ARMED + TODO, ["a"], TASK + TODO],
    [TASK + TODO, ["h"], TASK.replace(" ^", " #hide ^") + TODO],
  ]) {
    const { picker, editor, key, card } = openCard({ text });
    await key("g");
    for (const name of keys) await key(name);
    assert.doesNotMatch(footer(picker), /TODO/);
    await key("Enter");
    assert.equal(card(), null);
    assert.equal(editor.text, after);
  }
});

const BATCH = [TASK, "\t- TODO: pick a host", "- [ ] #task Name it ^name", "- [ ] #task Old #agent ^old", "\t- TODO: theirs"];
test("one approval stands in for a batch's second Enter", async () => {
  const { picker, editor, key, card } = await tagStage({ text: BATCH.join("\n"), count: 3 });
  // The armed task is not part of the question.
  assert.match(footer(picker), /⚠ 1 of 2 tasks has a TODO/);
  await key("Enter");
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-title"), ["Arm #agent on 2 tasks with 1 TODO?"]);
  await key("y");
  assert.equal(editor.text.match(/#agent/g).length, 3);
  assert.equal(editor.undo.length, 1);
  assert.doesNotMatch(notices.join("\n"), /press Enter again/);
});

test("a batch without TODOs keeps its second Enter", async () => {
  const text = [TASK, "- [ ] #task Name it ^name"].join("\n");
  const { editor, key, card } = await tagStage({ text, count: 2 });
  await key("Enter");
  assert.match(notices.join("\n"), /press Enter again/);
  assert.equal(editor.text, text);
  // A TODO that turns up between the two is asked about.
  editor.text += "\n\t- TODO: new";
  await key("Enter");
  assert.ok(card());
  await key("y");
  assert.equal(editor.text.match(/#agent/g).length, 2);
});

test("a child edited while the card is open leaves the task untagged", async () => {
  for (const [before, after] of [
    ["\n\t- TODO: pick a host", "\n\t- TODO: pick a name"],
    ["\n\t- TODO: pick a host", "\n\t- TODO: pick a host\n\t- TODO: and a name"],
  ]) {
    const { picker, editor, key } = await tagStage({ text: TASK + before });
    await key("Enter");
    editor.text = TASK + after;
    await key("y");
    assert.equal(editor.text, TASK + after);
    assert.equal(notices.at(-1), "Task changed; reopen the card");
    assert.equal(picker.pickerOpen, true);
  }
});

test("the first TODO to arrive after a clean check stops the write", async () => {
  const { picker, editor, key, card } = await tagStage({ text: `${TASK}\n\t- plain` });
  picker.runInboxRoutedCommit = async (_action, write) => {
    editor.text = `${TASK}\n\t- plain\n\t- TODO: late`;
    return await write();
  };
  await key("Enter");
  assert.equal(card(), null);
  assert.equal(editor.text, `${TASK}\n\t- plain\n\t- TODO: late`);
  assert.equal(notices.at(-1), "Task changed; reopen the card");
});

test("a batch across notes writes the notes that still match and reports the rest", async () => {
  const files = {
    "a.md": `- [ ] #task One ^one\r\n\t- TODO: a\r\n`,
    "b.md": `- [ ] #task Two ^two\n\t- plain\n`,
    "c.md": `- [ ] #task Three ^three\n\t- TODO: c\n`,
  };
  const { vault, log, key, card } = await tagStage({ text: "- [[a#^one]]", files, linked: Object.keys(files) });
  await key("Enter");
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-subtitle"), ["2 of 3 tasks have TODOs"]);
  // The clean note gains its first TODO: it had none to approve.
  vault.set("b.md", files["b.md"].replace("plain", "TODO: b"));
  await key("y");
  assert.equal(vault.get("a.md"), files["a.md"].replace(" ^one", " #agent ^one"), "CRLF survives");
  assert.equal(vault.get("b.md"), files["b.md"].replace("plain", "TODO: b"));
  assert.equal(vault.get("c.md"), files["c.md"].replace(" ^three", " #agent ^three"));
  assert.deepEqual(log.slice(1), ["a.md", "b.md", "c.md"]);
  assert.match(notices.at(-1), /#agent added · skipped Task changed; reopen the card/);
});

test("a note that cannot be read is reported as changed, never armed unseen", async () => {
  const files = { "a.md": `- [ ] #task One ^one\n\t- TODO: a\n` };
  const { picker, vault, key, card } = await tagStage({ text: "- [[a#^one]]", files, linked: ["a.md"] });
  const { vault: api } = picker.app;
  api.read = async () => { throw new Error("unreadable"); };
  await key("Enter");
  assert.equal(card(), null);
  assert.equal(vault.get("a.md"), files["a.md"]);
  assert.equal(notices.at(-1), "Task changed; reopen the card");
});

test("without Ledger Tools the card warns about possible TODOs", async () => {
  const { picker, editor, key, card } = await tagStage({ text: TASK + TODO, ledgerApi: null });
  assert.match(footer(picker), /⚠ This task may have TODOs/);
  await key("Enter");
  assert.deepEqual(shown(card().contentEl, "bob-agent-todo-title"), ["Arm #agent with possible TODOs?"]);
  await key("y");
  assert.equal(editor.text, ARMED + TODO);
});

const block = (body) => `\n\t\`\`\`sase\n\t${body}\n\t\`\`\``;
const stageText = (picker) => texts(picker.contentEl).join("\n");
async function agentStage(options) {
  const opened = openCard(options);
  await opened.key("a");
  return opened;
}

test("the Enter that opened the TODO card counts as still held", async () => {
  const { picker, editor, key, card } = await agentStage({ text: TASK + TODO });
  await key("Enter");
  await key("Enter");
  assert.ok(card(), "Enter is still down");
  await key("1");
  assert.equal(card(), null, "any other key keeps the task untagged at once");
  assert.equal(editor.text, TASK + TODO);
  assert.equal(picker.pickerOpen, true);
});

test("Agent shows the count and asks before it arms", async () => {
  const { picker, editor, log, key, card } = await agentStage({ text: TASK + TODO, review: true });
  assert.match(stageText(picker), /⚠ 1 TODO in this task/);
  await key("1");
  assert.equal(card(), null, "a digit only selects");
  await key("Enter");
  assert.ok(card());
  await key("Escape");
  assert.equal(editor.text, TASK + TODO);
  assert.deepEqual(log, []);
  assert.equal(picker.stage, "task-card-agent", "back on the Agent stage");
  assert.equal(picker.taskCardAgent.els.listEl.focused, true, "its keys work again");
  await key("Enter");
  await key("y");
  assert.equal(editor.text, ARMED + TODO);
  assert.equal(editor.undo.length, 1);
  assert.deepEqual(log, [["route", "launch agent"], ["review", "tags"]]);
});

test("Agent counts the recipe it is about to write", async () => {
  // Switching the workflow keeps the prose, so its TODO goes live with the tag.
  const kept = await agentStage({ text: TASK + block("TODO: say which parser") });
  await kept.key("2");
  assert.match(stageText(kept.picker), /⚠ 1 TODO in this task/);
  await kept.key("Enter");
  assert.deepEqual(shown(kept.card().contentEl, "bob-agent-todo-row"), ["TODO: say which parser #plan"]);
  await kept.key("y");
  assert.equal(kept.editor.text, ARMED + block("TODO: say which parser #plan"));
  // A TODO inside the arguments a swap drops is not in the final recipe.
  const dropped = await agentStage({ text: TASK + block("#research_swarm(TODO: how many) go"), preview: "research" });
  assert.match(stageText(dropped.picker), /⚠ 1 TODO in this task/);
  await dropped.key("2");
  assert.doesNotMatch(stageText(dropped.picker), /TODO in this task/);
  await dropped.key("Enter");
  assert.equal(dropped.card(), null);
  assert.equal(dropped.editor.text, ARMED + block("#plan go"));
});

test("one answer covers a launch that is queued, cancelled and pressed again", async () => {
  const { picker, editor, key, card } = await agentStage({ text: TASK + TODO });
  const run = picker.taskCardAgentPreviewRunner;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  picker.taskCardAgentPreviewRunner = (target) => held.then(() => run(target));
  await key("r");
  await key("Enter");
  await key("y");
  assert.match(stageText(picker), /Launches when the check passes/);
  await key("Escape");
  await key("Enter");
  assert.equal(card(), null, "the same TODOs are not asked about twice");
  assert.match(stageText(picker), /Launches when the check passes/);
  assert.equal(editor.text, TASK + TODO);
  release();
  await settle();
  assert.equal(editor.text, ARMED + TODO);
  assert.equal(editor.undo.length, 1);
});

test("an armed task's Update is not a new arm, so nothing is asked", async () => {
  const text = ARMED + TODO + block("#research_swarm(image=true) compare");
  const { picker, editor, key, card } = await agentStage({ text, preview: "research" });
  assert.match(stageText(picker), /⚠ 1 TODO in this task/);
  await key("2");
  await key("Enter");
  assert.equal(card(), null);
  assert.equal(editor.text, ARMED + TODO + block("#plan compare"));
});

test("any edit while Agent's TODO card is open stops the write", async () => {
  const { picker, editor, key } = await agentStage({ text: TASK + TODO });
  await key("Enter");
  editor.text += " or two";
  await key("y");
  assert.equal(editor.text, `${TASK + TODO} or two`);
  assert.match(stageText(picker), /This note changed\. Check and press Enter again\./);
});
