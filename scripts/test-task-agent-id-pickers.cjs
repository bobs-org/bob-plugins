// "Find a task by its agent" in all ten Obsidian task searches: each row of
// `SEARCHES` runs the real matcher and draws its real rows over one vault.
"use strict";
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");
const { agentIdVault } = require("./task-agent-ids-harness.cjs");

global.window = global.window || { setTimeout: (callback) => callback(), clearTimeout() {} };

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Modal: class extends ModalStub {}, Notice: class {}, Plugin: class {},
      Setting: class {}, TFile: class {}, Platform: { isDesktopApp: true }, setIcon() {},
      normalizePath: (value) => String(value || ""),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    class EditorView {}
    EditorView.updateListener = { of: (listener) => ({ listener }) };
    return { EditorView, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const PromptPlugin = require("../plugins/block-id-prompt/main.js");
const NavPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
Module._load = originalLoad;
const prompt = PromptPlugin.helpers;
const nav = NavPlugin.helpers;

const LONG = `Work through ${"every remaining capacity question ".repeat(12)}`.slice(0, 399) + ".";
const CAP = `- [/] #task ${LONG} [[agents/2026/sase-281|🤖 sase-281]] ^cap`;
const LINES = [
  "- [ ] #task Owner of the search ^owner",
  "- [ ] #task The sase-281 follow-up ^title",
  CAP,
  "- [ ] #task Review the parser ^logged",
  "- [ ] #task Water the garden ^miss",
];
const AT = { path: "sase.md", owner: 0 };
const agentNote = (id, task, since = "2026-12-01T10:00:00-05:00") =>
  `---\ntype: agent\nagent: ${id}\nbead: ${id}\nstate: done\nstate_since: "${since}"\ntask: "[[sase#^${task}]]"\n---\n`;
const NOTES = {
  "sase.md": `${LINES.join("\n")}\n`,
  "agents/2026/sase-281.md": agentNote("sase-281", "cap"),
  // The run that `^logged` had. Its link is in the Agent Log, not on the line.
  "agents/2026/sase-150.md": agentNote("sase-150", "logged"),
};
const closed = (id, status = "x") => `${LINES.map((line) => line.endsWith(`^${id}`)
  ? line.replace(/^- \[.\]/, `- [${status}]`).replace(` ^${id}`, ` [completion:: 2026-12-20] ^${id}`)
  : line).join("\n")}\n`;

const textOf = (el) => (el.textContent || "") + el.children.map(textOf).join("");
const byClass = (el, name) => [
  ...(el.classes.includes(name) ? [el] : []),
  ...el.children.flatMap((child) => byClass(child, name)),
];
// What a drawn row says about its agent: the ID, its highlight, what a screen
// reader hears, and whether it directly follows the title.
function drawnAgent(rowEl, titleClass) {
  const [el] = [...byClass(rowEl, "bid-tlp-agent"), ...byClass(rowEl, "bob-picker-agent")];
  if (!el) return null;
  const siblings = el.parent.children;
  assert.ok(siblings[siblings.indexOf(el) - 1].classes.includes(titleClass), "the ID follows the title");
  const marks = [...byClass(el, "bid-tlp-hl"), ...byClass(el, "bob-cnp-hl"), ...byClass(el, "bob-link-band-match")];
  return { id: textOf(el), match: marks.map(textOf).join(""), label: el.getAttribute("aria-label") };
}
const AGENT = (id, match = id) => ({ id, match, label: `agent ${id}` });

// ---- One adapter per search ----
// Each returns `{ rows: [{ id, agent }], other }` for a query. `other` is the
// count of the scope that is not shown, where the search has two.

function promptPlugin(vault) {
  const plugin = new PromptPlugin();
  Object.assign(plugin, { app: vault.app, registerEvent: vault.registerEvent, now: () => new Date(2026, 11, 30) });
  vault.app.workspace = { getLeavesOfType: () => [] };
  const index = plugin.ensureTaskWikilinkIndex();
  index.emitThrottleMs = 0;
  for (const file of vault.app.vault.getMarkdownFiles()) {
    index.ingestNote(file.path, vault.text(file.path), file.stat);
  }
  index.attachLiveUpdates(plugin, vault.app);
  return plugin;
}

const listRows = (el, cls, titleClass, idOf) =>
  byClass(el, cls).map((rowEl, at) => ({ id: idOf(rowEl, at), agent: drawnAgent(rowEl, titleClass) }));

function openLinkPicker(vault, scope = "open") {
  const plugin = promptPlugin(vault);
  const source = { sourcePath: "daily.md" };
  plugin.ensureTaskWikilinkIndex().setAgentIds(prompt.openTaskAgentIdIndex(plugin));
  const modal = new prompt.TaskWikilinkPickerModal(vault.app, plugin, source, plugin.taskWikilinkSnapshot(source));
  modal.showClosed = scope === "closed";
  modal.onOpen();
  return {
    modal,
    type(query) {
      modal.query = query;
      modal.renderAll();
    },
    read: () => ({
      rows: listRows(modal.resultsEl, "bid-twl-row", "bid-twl-row-title",
        (_el, at) => modal.plan.items.filter((item) => item.kind === "row")[at].row.blockId),
      other: Number((/shows (\d+)/.exec(modal.plan.empty?.toggleScope?.label || "") || [])[1] || 0),
    }),
  };
}

function searchPomodoro(vault, query) {
  const plugin = promptPlugin(vault);
  plugin.ensureTaskWikilinkIndex().setAgentIds(prompt.openTaskAgentIdIndex(plugin));
  const plan = prompt.buildTaskWikilinkPickerPlan({
    rows: plugin.taskWikilinkSnapshot({}).rows, query, pomodoroContext: { title: "SASE" },
  });
  return {
    rows: plan.items.filter((item) => item.kind === "row").map((item) => {
      const host = new ModalStub().contentEl;
      return { id: item.row.blockId, agent: drawnAgent(prompt.renderTaskWikilinkRow(host, item, {}), "bid-twl-row-title") };
    }),
  };
}

function openProse(vault) {
  const session = prompt.createTaskLinksApi(promptPlugin(vault)).open({ sourcePath: "daily.md" });
  return {
    session,
    read(query, scope = "open") {
      const result = session.rank(query, { scope });
      const host = new ModalStub().contentEl;
      nav.renderProseTaskBand(host, { open: true, stage: "list", view: result.rows, rows: result.rows, total: result.total });
      const drawn = byClass(host, "bob-task-band-row");
      return {
        rows: result.rows.map((row, at) => ({
          id: row.blockId, agent: at < drawn.length ? drawnAgent(drawn[at], "bob-task-band-text") : undefined,
        })),
        other: scope === "open" ? result.closedCount : result.openCount,
      };
    },
  };
}

function openNotePicker(vault) {
  const plugin = promptPlugin(vault);
  plugin.cancelTaskLinkPicker = () => {};
  const tasks = prompt.collectTaskPickerItems(vault.text(AT.path));
  const modal = new prompt.TaskLinkPickerModal(vault.app, plugin, {}, tasks, { path: AT.path, basename: "sase" });
  modal.onOpen();
  return {
    modal,
    type(query) {
      modal.inputEl.value = query;
      modal.renderResults();
    },
    read: () => ({
      rows: listRows(modal.resultsEl, "bid-tlp-row", "bid-tlp-row-title", (_el, at) => modal.visibleTasks[at].existingId),
    }),
  };
}

// A Task Card stage. With `noteOpen` its rows come from the open editor, else
// from the Tasks plugin's cache, whose description keeps the agent link.
function openStage(vault, stage, { scope = "open", noteOpen = true } = {}) {
  const plugin = new NavPlugin();
  Object.assign(plugin, { app: vault.app, registerEvent: vault.registerEvent });
  const text = vault.text(AT.path);
  const view = { file: { path: AT.path }, editor: { getValue: () => text } };
  vault.app.workspace = { getLeavesOfType: () => (noteOpen ? [{ view }] : []) };
  const cached = text.split("\n").map((line, lineNumber) => ({ line, lineNumber }))
    .filter(({ line }) => line.includes("#task")).map(({ line, lineNumber }) => ({
      path: AT.path, lineNumber, originalMarkdown: line, status: { symbol: line[3] },
      description: line.slice(6).replace(/ \^\S+$/, ""), blockLink: "",
    }));
  vault.app.plugins = { plugins: { "obsidian-tasks-plugin": { getState: () => "Warm", getTasks: () => cached } } };
  const modal = Object.create(nav.BulletPropertyPickerModal.prototype);
  const owner = noteOpen ? { filePath: AT.path, content: text } : { filePath: "other.md", content: "- [ ] #task Other ^other\n" };
  Object.assign(modal, {
    app: vault.app, plugin, filePath: owner.filePath, stage: "value", markedLines: new Set(), selectedIndex: 0,
    selectedPropertyItem: { property: { name: "x", values: "local_task_id" } },
    blocksStage: stage === "blocks", relationStage: stage === "to" || stage === "from",
    relationStageDirection: stage, relationStageScope: scope, taskItemsByLine: new Map(), visibleItems: [], items: [],
    inputEl: { value: "" }, resultsEl: null,
  });
  // The part of opening a stage that reads the vault.
  nav.openTaskStageAgentIds(modal);
  if (stage === "local") {
    modal.vaultStage = null;
    modal.items = nav.createBulletPropertyLocalTaskItems(text, { excludeLine: AT.owner, filePath: AT.path });
  } else if (modal.relationStage) {
    modal.vaultStage = plugin.buildVaultRelationStage({ ...owner, parentLines: [0], direction: stage });
  } else {
    const built = plugin.buildVaultDependencyStage({ ...owner, parentLines: [0] });
    modal.vaultStage = stage === "blocks" ? modal.decorateOpenBlocksStage(built) : built;
  }
  let repaints = 0;
  modal.renderResults = () => {
    repaints += 1;
    modal.visibleItems = modal.getFilteredItems();
  };
  modal.resultsEl = {};
  return {
    modal,
    get repaints() { return repaints; },
    type(query) {
      modal.inputEl.value = query;
      modal.renderResults();
    },
    read() {
      const empty = modal.visibleItems.find((item) => item.kind === "relation-scope-empty");
      return {
        rows: modal.visibleItems.filter((item) => item.kind === "local-task").map((item) => {
          const rowEl = new ModalStub().contentEl.createDiv();
          modal.renderTaskValueItem(item, rowEl, modal.getQuery());
          return { id: item.blockId || item.existingBlockId, agent: drawnAgent(rowEl, "bob-cnp-row-title") };
        }),
        other: Number((/shows (\d+)/.exec((empty && empty.toggleLabel) || "") || [])[1] || 0),
      };
    },
  };
}

// Bob's reply for the tasks of `sase.md`, with the `agent_ids` it would send.
function searchSendTask(vault, query) {
  const index = new nav.TaskAgentIdIndex(vault.app).refresh();
  const candidates = vault.text(AT.path).split("\n").map((rawLine, line) => ({ rawLine, line }))
    .filter(({ rawLine }) => /^- \[[ /*?]\] #task/.test(rawLine)).map(({ rawLine, line }) => {
      const blockId = /\^(\S+)$/.exec(rawLine)[1];
      const ids = index.agentIdsForTask({ path: AT.path, blockId, rawLine });
      return {
        ref: `${line + 1}:0`, block_id: blockId, text: rawLine.replace(/^- \[.\] #task /, "").replace(/ \^\S+$/, ""),
        ...(ids.length > 0 ? { agent_ids: ids } : {}),
      };
    });
  const screen = nav.buildSendTaskTaskRows({ note: { kind: "note", name: "sase" }, reply: { candidates }, query });
  return {
    rows: screen.rows.map((row) => {
      const rowEl = new ModalStub().contentEl.createDiv();
      nav.renderSendTaskRow(row, rowEl, query);
      return { id: row.blockId, agent: drawnAgent(rowEl, "bob-cnp-row-title") };
    }),
  };
}

function openSuccessors(vault, producer = "task") {
  const text = vault.text(AT.path);
  const rows = text.split("\n").map((rawLine, line) => ({ rawLine, line }))
    .filter(({ rawLine }) => /^- \[[ /*?]\] #task/.test(rawLine)).map(({ rawLine, line }) => {
      const id = /\^(\S+)$/.exec(rawLine)[1];
      const title = rawLine.replace(/^- \[.\] #task /, "").replace(/ \[\[.*$| \^\S+$/, "");
      return {
        key: `offer:${id}`, text: title, notePath: AT.path, status: " ", selectable: true,
        // The Task Status Cycler sends the task's context; this plugin's own
        // offers send the line and its block ID.
        ...(producer === "task"
          ? { task: { path: AT.path, line: line + 1, text, preimage: rawLine } }
          : { blockId: id, rawLine }),
      };
    });
  const plugin = Object.assign(new NavPlugin(), { app: vault.app, registerEvent: vault.registerEvent });
  const half = Math.ceil(rows.length / 2);
  const modal = new nav.SuccessorOfferPickerModal(vault.app, {
    groups: [
      { group: "hand_off", header: "Hand-offs", rows: rows.slice(half) },
      { group: "keep_moving", header: "", project: "work", rows: rows.slice(0, half) },
    ],
  }, () => {}, { plugin });
  modal.onOpen();
  return {
    modal,
    type(query) {
      modal.inputEl.value = query;
      modal.renderResults();
    },
    read: () => ({
      rows: listRows(modal.resultsEl, "bob-successor-row", "bob-successor-row-text",
        (el) => el.getAttribute("data-successor-key").replace("offer:", "")),
    }),
  };
}

const typed = (open) => (vault, query, options) => {
  const picker = open(vault, options);
  picker.type(query);
  return picker.read();
};
const stage = (name) => typed((vault, options) => openStage(vault, name, options));
const SEARCHES = [
  { name: "((", search: typed((vault, { scope } = {}) => openLinkPicker(vault, scope)), closes: true },
  { name: "(( for a Pomodoro", search: searchPomodoro },
  { name: "(( in a prose prompt", search: (vault, query, { scope } = {}) => openProse(vault).read(query, scope), closes: true },
  { name: "[[note#^^", search: typed(openNotePicker) },
  { name: "Depends on", search: stage("depends"), stage: true },
  { name: "Blocks", search: stage("blocks"), stage: true },
  { name: "Links to", search: stage("to"), stage: true, closes: true },
  { name: "Linked from", search: stage("from"), stage: true, closes: true },
  { name: "the local task list", search: stage("local") },
  { name: "Send task", search: searchSendTask },
  { name: "successor offers", search: typed(openSuccessors) },
  { name: "successor offers of this plugin", search: typed((vault) => openSuccessors(vault, "line")) },
];

for (const { name, search, closes, stage: isStage } of SEARCHES) {
  const ids = (result) => result.rows.map((row) => row.id);
  const agentOf = (result, id) => result.rows.find((row) => row.id === id).agent;

  test(`${name}: an agent's task comes first and shows the ID`, () => {
    const result = search(agentIdVault(NOTES), "sase-281");
    assert.deepEqual(ids(result), ["cap", "title"]);
    assert.deepEqual(result.rows[0].agent, AGENT("sase-281"));
    assert.equal(result.rows[1].agent, null, "a title match shows no ID");
  });

  test(`${name}: partial, suffixed, and mixed terms`, () => {
    const vault = () => agentIdVault(NOTES);
    assert.deepEqual(agentOf(search(vault(), "sase-28"), "cap"), AGENT("sase-281", "sase-28"));
    assert.deepEqual(agentOf(search(vault(), "281"), "cap"), AGENT("sase-281", "281"));
    const child = search(vault(), "SASE-281--review");
    assert.deepEqual(ids(child).filter((id) => id !== "title"), ["cap"]);
    assert.deepEqual(agentOf(child, "cap"), AGENT("sase-281"));
    assert.deepEqual(agentOf(search(vault(), "capacity sase-281"), "cap"), AGENT("sase-281"));
    assert.deepEqual(agentOf(search(vault(), "🤖 sase-281"), "cap"), AGENT("sase-281"));
    assert.deepEqual(ids(search(vault(), "sase-281 zebra")), []);
  });

  test(`${name}: a logged run finds its task, and no query shows no ID`, () => {
    const result = search(agentIdVault(NOTES), "sase-150");
    assert.deepEqual(result.rows, [{ id: "logged", agent: AGENT("sase-150") }]);
    assert.ok(search(agentIdVault(NOTES), "").rows.every((row) => row.agent === null));
  });

  if (isStage) {
    test(`${name}: a closed note answers like an open one`, () => {
      for (const query of ["sase-281", "281", "sase-150", "robot", "agents", "capacity"]) {
        assert.deepEqual(
          search(agentIdVault(NOTES), query, { noteOpen: false }).rows,
          search(agentIdVault(NOTES), query).rows,
          query,
        );
      }
    });
  }

  test(`${name}: closed tasks`, () => {
    const vault = () => agentIdVault({ ...NOTES, "sase.md": closed("logged") });
    const open = search(vault(), "sase-150");
    assert.deepEqual(ids(open), [], "a miss never changes the scope");
    if (!closes) return;
    assert.equal(open.other, 1);
    const found = search(vault(), "sase-150", { scope: "closed" });
    assert.deepEqual(found.rows, [{ id: "logged", agent: AGENT("sase-150") }]);
    assert.deepEqual(ids(search(vault(), "sase-281", { scope: "closed" })), []);
  });
}

test("a change to an agent note alone repaints every open picker", () => {
  const given = agentNote("sase-300", "miss");
  const found = [{ id: "miss", agent: AGENT("sase-300") }];
  for (const open of [
    openLinkPicker, openNotePicker, openSuccessors,
    ...["depends", "blocks", "to", "from", "local"].map((name) => (vault) => openStage(vault, name)),
  ]) {
    const vault = agentIdVault(NOTES);
    const picker = open(vault);
    picker.type("sase-300");
    assert.deepEqual(picker.read().rows, []);
    vault.write("agents/2026/sase-300.md", given);
    assert.deepEqual(picker.read().rows, found);
    vault.rename("agents/2026/sase-300.md", "agents/2026/other.md");
    assert.deepEqual(picker.read().rows, found, "the note still names its agent");
    vault.remove("agents/2026/other.md");
    assert.deepEqual(picker.read().rows, []);
  }
});

test("the prose session hears an agent note change mid-query", () => {
  const vault = agentIdVault(NOTES);
  const prose = openProse(vault);
  let heard = 0;
  prose.session.onChange(() => { heard += 1; });
  assert.deepEqual(prose.read("sase-300").rows, []);
  vault.write("agents/2026/sase-300.md", agentNote("sase-300", "miss"));
  assert.ok(heard > 0);
  assert.deepEqual(prose.read("sase-300").rows, [{ id: "miss", agent: AGENT("sase-300") }]);
  prose.session.close();
  const before = heard;
  vault.remove("agents/2026/sase-300.md");
  assert.equal(heard, before);
});

test("a closed picker stops listening", () => {
  for (const open of [openLinkPicker, openNotePicker, openSuccessors]) {
    const vault = agentIdVault(NOTES);
    const { modal } = open(vault);
    modal.onClose();
    modal.renderResults = modal.renderAll = () => assert.fail("repainted after closing");
    vault.write("agents/2026/sase-300.md", agentNote("sase-300", "miss"));
  }
});

test("the highlight stays on its task when an agent change reorders the rows", () => {
  const vault = agentIdVault(NOTES);
  const picker = openNotePicker(vault);
  picker.type("sase-281");
  picker.modal.moveSelection(1);
  assert.equal(picker.modal.visibleTasks[picker.modal.selectedIndex].existingId, "title");
  vault.write("agents/2026/k3.md", agentNote("sase-281", "miss"));
  assert.equal(picker.modal.visibleTasks[picker.modal.selectedIndex].existingId, "title");
  assert.deepEqual(picker.read().rows.map((row) => row.id), ["cap", "miss", "title"]);
});

test("Send task keeps an exact block ID ahead of an agent", () => {
  const vault = agentIdVault({
    ...NOTES,
    "sase.md": "- [ ] #task One [[agents/2026/sase-281|🤖 sase-281]] ^one\n- [ ] #task Two ^sase-281\n",
  });
  assert.deepEqual(searchSendTask(vault, "sase-281").rows.map((row) => row.id), ["sase-281", "one"]);
});

test("a custom agent folder is found and kept out of the title", () => {
  const line = "- [ ] #task Cap the queue [[runs/2026/k3|🤖 k3]] ^cap";
  const files = { "sase.md": `${LINES[0]}\n${line}\n`, "runs/2026/k3.md": agentNote("sase-281", "cap") };
  const vault = agentIdVault(files);
  const picker = openStage(vault, "to");
  picker.modal.agentIds.readFolder = () => "runs";
  picker.modal.agentIds.refresh();
  picker.type("sase-281");
  assert.deepEqual(picker.read().rows, [{ id: "cap", agent: AGENT("sase-281") }]);
  picker.type("runs/2026");
  assert.deepEqual(picker.read().rows, [], "the link is not part of the title");
});

test("shared order vectors, through the `((` ranker and the Task Card stages", () => {
  const { orders } = require("./fixtures/task_agent_ids/vectors.json");
  for (const { name, query, rows, expected } of orders) {
    const picker = rows.map((row, line) => ({
      key: row.key, searchText: row.title, locator: row.locator, notePath: row.locator, agentIds: row.agent_ids,
      open: true, status: " ", line,
    }));
    assert.deepEqual(prompt.orderForWikilinkPicker(picker, query, null).map((row) => row.key), expected, name);
    const index = { searchText: nav.stripAgentLinks, agentIdsForTask: (row) => row.agentIds };
    const stageRows = rows.map((row) => ({ key: row.key, text: row.title, route: row.locator, agentIds: row.agent_ids }));
    assert.deepEqual(nav.dependencyStageRank(stageRows, query, index).map((row) => row.key), expected, name);
  }
});
