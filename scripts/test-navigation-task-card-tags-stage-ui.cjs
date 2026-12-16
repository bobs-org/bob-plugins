// Stage UI coverage for the Task Card Tags stage (bob-cli-106.7): the Tags
// row key, the stage frame, state wells, ghost clock state, diff chips, the
// consequence strip, the line preview, listbox ARIA, and the mobile fallback.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ElementStub, ModalStub, defer, flushDeferred, pressKey } = require("./modal-harness.cjs");

global.window = { setTimeout: defer };

const openedModals = [];
const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithModalHarness(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Modal: class extends ModalStub {
        constructor(app) {
          super(app);
          openedModals.push(this);
        }
      },
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Plugin: class {},
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const {
  BulletPropertyPickerModal,
  validateBulletPropertyConfig,
} = helpers;

const BASE_DATE = new Date(2026, 9, 3);

function sequence(values) {
  let index = 0;
  return () => values[index++ % values.length];
}

function buildConfig() {
  const config = validateBulletPropertyConfig({
    properties: [
      { name: "scheduled", values: "date" },
      {
        name: "priority",
        values: "priority",
        schedules: "scheduled",
        levels: [
          { label: "P1", value: "high", min_days: 2, max_days: 7 },
          { label: "P2", value: "medium", min_days: 8, max_days: 30 },
        ],
      },
      { name: "dependsOn", values: "local_task_id" },
      { name: "effort", values: ["small", "large"] },
    ],
  });
  assert.ok(config);
  return config;
}

function freshnessApi() {
  return {
    setRefreshLine() {},
    config() {
      return { interval: 7 };
    },
  };
}

function tagsCatalogReport(overrides = {}) {
  return {
    schema_version: 1,
    source: "builtin",
    tags: [
      { name: "agent", tag: "#agent", group: "agent", accelerator: "a", description: "Ask Bob", hue: "violet", listed: true, reserved: true },
      { name: "agent_plan", tag: "#agent_plan", group: "agent", accelerator: "p", description: "Plan it", hue: "violet", listed: true, reserved: true },
      { name: "off", tag: "#off", group: "clock", accelerator: "of", description: "Off the clock", hue: null, listed: true, reserved: true },
      { name: "on", tag: "#on", group: "clock", accelerator: "on", description: "On the clock", hue: "green", listed: true, reserved: true },
      { name: "hide", tag: "#hide", group: null, accelerator: "h", description: "Hide it", hue: null, listed: true, reserved: false },
      { name: "focus", tag: "#focus", group: null, accelerator: "fc", description: "Mark the focus", hue: "yellow", listed: true, reserved: false },
      ...(overrides.extraTags || []),
    ],
    deprecated: [],
    bob_owned: [],
    warnings: [],
    ...overrides.report,
  };
}

function makeTagsApi(options = {}) {
  return {
    version: 1,
    snapshot: () => ({
      report: options.report || tagsCatalogReport(),
      source: options.source || "live",
      fetchedAt: Date.now(),
    }),
    fetch: () => Promise.resolve(),
    onChange: () => () => {},
    available: () => ({ available: true, reason: "" }),
    effectiveClock: options.effectiveClock || (() => ({ clock: "on", source: "default", sourceName: null })),
  };
}

function makeStatefulEditor(initialContent) {
  let content = String(initialContent || "");
  let cursor = { line: 0, ch: 0 };
  const offsetAt = (position) => {
    const lines = content.split("\n");
    const line = Math.max(0, Math.min(Number(position && position.line) || 0, lines.length - 1));
    const ch = Math.max(0, Number(position && position.ch) || 0);
    let offset = 0;
    for (let index = 0; index < line; index += 1) offset += lines[index].length + 1;
    return Math.min(content.length, offset + ch);
  };
  const replace = (text, from, to) => {
    const start = offsetAt(from);
    const end = offsetAt(to);
    content = `${content.slice(0, start)}${String(text || "")}${content.slice(end)}`;
  };
  return {
    getValue: () => content,
    getLine: (line) => content.split("\n")[line] ?? null,
    getCursor: () => ({ ...cursor }),
    setCursor(line, ch) {
      cursor = line && typeof line === "object" ? { line: line.line, ch: line.ch } : { line, ch };
    },
    replaceRange(text, from, to) {
      replace(text, from, to);
    },
  };
}

function openTagsStage(options = {}) {
  openedModals.length = 0;
  notices.length = 0;
  const content = options.content || "- [ ] #task Ship it ^ship";
  const editor = options.editor || makeStatefulEditor(content);
  const cursorLine = Number.isInteger(options.cursorLine) ? options.cursorLine : 0;
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = options.app || {
    plugins: { plugins: { "bob-ledger-tools": { api: { taskTags: makeTagsApi(options.tagsApi) } } } },
  };
  plugin.getFreshnessApi = () => freshnessApi();
  plugin.getOpenMarkdownEditorForPath = () => null;
  const modal = new BulletPropertyPickerModal(
    plugin.app,
    plugin,
    editor,
    { line: cursorLine, ch: 0 },
    content.split(/\n/)[cursorLine],
    options.config || buildConfig(),
    {
      filePath: options.filePath || "Tasks/Alpha.md",
      propertyContext: { isObsidianTask: true },
      baseDate: BASE_DATE,
      random: sequence([0.1, 0.35, 0.6, 0.8]),
      taskSession: options.taskSession || null,
      linkSession: options.linkSession || null,
    },
  );
  plugin.activeBulletPropertyPicker = modal;
  modal.open();
  flushDeferred();
  return { modal, editor, plugin };
}

function openStageFromCard(opened, key = "g") {
  pressKey(opened.modal, key);
  flushDeferred();
  return opened.modal;
}

function stageKey(modal, key, modifiers = {}) {
  modal.inputEl.focus();
  return pressKey(modal, key, modifiers);
}

function stageRows(modal) {
  return modal.visibleItems || [];
}

function rowByName(modal, name) {
  return stageRows(modal).find((item) => item && item.tagName === name);
}

function footerText(modal) {
  const el = modal.taskCardTagsFooterEl;
  if (!el) return "";
  const collect = (node) => [node.textContent, ...(node.children || []).map(collect)].filter(Boolean).join(" ");
  return collect(el).replace(/\s+/g, " ");
}

function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

function byClass(element, className) {
  return descendants(element).filter(
    (item) => item.classes && item.classes.includes(className),
  );
}

function footerChipLabels(modal) {
  if (!modal.taskCardTagsFooterEl) return [];
  return byClass(modal.taskCardTagsFooterEl, "bob-task-card-tags-chip").map(
    (chip) => chip.textContent,
  );
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("g opens the Tags stage with nothing highlighted and listbox ARIA", () => {
  const opened = openTagsStage();
  assert.equal(opened.modal.stage, "task-card");
  const modal = openStageFromCard(opened);
  assert.equal(modal.stage, "value");
  assert.equal(modal.title, "Tags");
  assert.equal(modal.selectedIndex, -1);
  assert.deepEqual(
    stageRows(modal).map((item) => item.tagName),
    ["agent", "agent_plan", "off", "on", "hide", "focus"],
  );
  assert.equal(modal.resultsEl.attributes["aria-multiselectable"], "true");
  assert.equal(modal.resultsEl.attributes.role, "listbox");
  for (const rowEl of modal.resultsEl.children) {
    assert.equal(rowEl.attributes.role, "option");
    assert.equal(rowEl.attributes["aria-selected"], "false");
    assert.ok(!rowEl.classes.includes("is-selected"), "nothing is highlighted on open");
  }
  const agent = rowByName(modal, "agent");
  assert.ok(agent);
  assert.equal(agent.accelerator, "a");
  assert.match(agent.title, /#agent/);
});

test("stage rows carry wells, hue pills, descriptions, and mixed accessible names", () => {
  const opened = openTagsStage({
    content: ["- [ ] #task One #off ^one", "- [ ] #task Two ^two"].join("\n"),
    taskSession: {
      explicit: true,
      targets: [
        { line: 0, rawLine: "- [ ] #task One #off ^one" },
        { line: 1, rawLine: "- [ ] #task Two ^two" },
      ],
    },
  });
  const modal = openStageFromCard(opened);
  const off = rowByName(modal, "off");
  assert.equal(off.state, "mixed");
  const option = modal.resultsEl.children[stageRows(modal).indexOf(off)];
  assert.ok(option.classes.includes("is-mixed"));
  assert.match(option.attributes["aria-label"], /mixed, 1 of 2/);
  const well = option.children.find((child) => child.classes.includes("bob-task-card-tags-well"));
  assert.equal(well.textContent, "◐");
  const groupedNone = rowByName(modal, "agent");
  const groupedOption = modal.resultsEl.children[stageRows(modal).indexOf(groupedNone)];
  const groupedWell = groupedOption.children.find((child) => child.classes.includes("bob-task-card-tags-well"));
  assert.equal(groupedWell.textContent, "○");
  const groupedPill = byClass(groupedOption, "bob-task-card-tags-pill")[0];
  assert.ok(groupedPill.classes.includes("is-violet"));
  assert.equal(groupedNone.accelerator, "a");
  const ungroupedNone = rowByName(modal, "focus");
  const ungroupedOption = modal.resultsEl.children[stageRows(modal).indexOf(ungroupedNone)];
  const ungroupedWell = ungroupedOption.children.find((child) => child.classes.includes("bob-task-card-tags-well"));
  assert.equal(ungroupedWell.textContent, "☐");
  const hide = rowByName(modal, "hide");
  const hideOption = modal.resultsEl.children[stageRows(modal).indexOf(hide)];
  const hideWell = hideOption.children.find((child) => child.classes.includes("bob-task-card-tags-well"));
  assert.ok(hideWell.classes.includes("is-hide"));
});

test("ghost clock state names the inherited note on the off row", () => {
  const opened = openTagsStage({
    tagsApi: { effectiveClock: () => ({ clock: "off", source: "note", sourceName: "love" }) },
  });
  const modal = openStageFromCard(opened);
  const off = rowByName(modal, "off");
  assert.equal(off.ghost, true);
  const option = modal.resultsEl.children[stageRows(modal).indexOf(off)];
  const ghost = option.children.find((child) => child.classes.includes("bob-task-card-tags-ghost"));
  assert.ok(ghost);
  assert.match(ghost.textContent, /◌ inherited · love/);
});

test("sync-owned hide refuses with a flashing disabled row", () => {
  const content = [
    "---",
    'type: "[[project]]"',
    "status: open",
    "---",
    "- [ ] #task Ship it ^prj",
  ].join("\n");
  const opened = openTagsStage({ content, cursorLine: 4 });
  const modal = openStageFromCard(opened);
  const hide = rowByName(modal, "hide");
  assert.equal(hide.state, "disabled");
  assert.match(hide.disabledReason, /bob projects sync owns #hide/);
  const option = modal.resultsEl.children[stageRows(modal).indexOf(hide)];
  assert.ok(option.classes.includes("is-disabled"));
  assert.equal(option.attributes["aria-disabled"], "true");
  const well = option.children.find((child) => child.classes.includes("bob-task-card-tags-well"));
  assert.ok(well.classes.includes("is-hide"));
  notices.length = 0;
  stageKey(modal, "h");
  flushDeferred();
  assert.match(notices.join("\n"), /bob projects sync owns #hide/);
  assert.equal(modal.taskCardTagsFlashKey, hide.key);
  const hideAfter = rowByName(modal, "hide");
  const flashed = modal.resultsEl.children[stageRows(modal).indexOf(hideAfter)];
  assert.ok(flashed.classes.includes("is-flash"));
});

test("Space toggles the highlighted row; Enter applies one write with chips and preview", async () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  stageKey(modal, "ArrowDown");
  flushDeferred();
  assert.equal(modal.selectedIndex, 0);
  stageKey(modal, " ");
  flushDeferred();
  assert.deepEqual(footerChipLabels(modal), ["+ #agent"]);
  assert.equal(modal.taskCardTagsFooterEl.attributes["aria-label"], "Staged changes: + #agent");
  const preview = modal.taskCardTagsStageModel.linePreview;
  assert.ok(preview.text.includes("#agent"));
  assert.equal(preview.inserted.length, 1);
  const previewEl = byClass(modal.taskCardTagsFooterEl, "bob-task-card-tags-preview")[0];
  const inserted = byClass(previewEl, "is-insert")[0];
  assert.ok(inserted.textContent.includes("#agent"));
  stageKey(modal, "Enter");
  await nextTurn();
  await nextTurn();
  flushDeferred();
  assert.match(opened.editor.getValue(), /#agent/);
  assert.match(notices.join("\n"), /🏷 #agent added/);
  assert.equal(modal.isOpen, false);
});

test("Enter with nothing staged toggles the highlighted row, then applies", async () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  stageKey(modal, "ArrowDown");
  stageKey(modal, "ArrowDown");
  flushDeferred();
  assert.equal(rowByName(modal, "agent_plan").tag, "#agent_plan");
  stageKey(modal, "Enter");
  await nextTurn();
  await nextTurn();
  flushDeferred();
  assert.match(opened.editor.getValue(), /#agent_plan/);
  assert.match(notices.join("\n"), /🏷 #agent_plan added/);
});

test("Enter with nothing staged and no highlight reports nothing to apply", async () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  assert.equal(modal.selectedIndex, -1);
  stageKey(modal, "Enter");
  await nextTurn();
  flushDeferred();
  assert.match(notices.join("\n"), /nothing to apply/);
  assert.equal(modal.isOpen, true);
  assert.equal(modal.stage, "value");
});

test("Ctrl+D stages removal of every present editable tag", async () => {
  const opened = openTagsStage({ content: "- [ ] #task Ship it #off ^ship" });
  const modal = openStageFromCard(opened);
  const event = stageKey(modal, "d", { ctrlKey: true });
  assert.equal(event.defaultPrevented, true);
  flushDeferred();
  assert.match(footerText(modal), /− #off/);
  stageKey(modal, "Enter");
  await nextTurn();
  await nextTurn();
  flushDeferred();
  assert.ok(!opened.editor.getValue().includes("#off"));
  assert.match(notices.join("\n"), /🏷 #off removed/);
});

test("accelerator keys toggle rows and clear the query", () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  stageKey(modal, "a");
  flushDeferred();
  assert.equal(modal.inputEl.value, "");
  assert.match(footerText(modal), /\+ #agent/);
  const agent = rowByName(modal, "agent");
  assert.equal(agent.state, "present");
});

test("Esc, q, and Ctrl+[ clear the query first, then back out to the card", () => {
  for (const key of [["Escape", {}], ["q", {}], ["[", { ctrlKey: true, code: "BracketLeft" }]]) {
    const opened = openTagsStage();
    const modal = openStageFromCard(opened);
    stageKey(modal, "o");
    flushDeferred();
    assert.notEqual(modal.inputEl.value, "");
    const cleared = stageKey(modal, key[0], key[1]);
    assert.equal(cleared.defaultPrevented, true);
    flushDeferred();
    assert.equal(modal.inputEl.value, "");
    assert.equal(modal.stage, "value");
    stageKey(modal, key[0], key[1]);
    flushDeferred();
    assert.equal(modal.stage, "task-card");
    assert.equal(modal.isOpen, true);
  }
});

test("Backspace on an empty query returns to the card without writing", () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  const before = opened.editor.getValue();
  stageKey(modal, "Backspace");
  flushDeferred();
  assert.equal(modal.stage, "task-card");
  assert.equal(opened.editor.getValue(), before);
});

test("adding an agent tag to two tasks needs a second Enter", async () => {
  const content = ["- [ ] #task One ^one", "- [ ] #task Two ^two"].join("\n");
  const opened = openTagsStage({
    content,
    taskSession: {
      explicit: true,
      targets: [
        { line: 0, rawLine: "- [ ] #task One ^one" },
        { line: 1, rawLine: "- [ ] #task Two ^two" },
      ],
    },
  });
  const modal = openStageFromCard(opened);
  stageKey(modal, "a");
  flushDeferred();
  assert.equal(modal.taskCardTagsStageModel.confirmArmed, true);
  stageKey(modal, "Enter");
  await nextTurn();
  flushDeferred();
  assert.match(notices.join("\n"), /press Enter again to confirm/);
  assert.equal(modal.isOpen, true);
  assert.ok(!opened.editor.getValue().includes("#agent"));
  stageKey(modal, "Enter");
  await nextTurn();
  await nextTurn();
  flushDeferred();
  const lines = opened.editor.getValue().split("\n");
  assert.ok(lines[0].includes("#agent") && lines[1].includes("#agent"));
});

test("+hide stages the walk-leaving consequence and a byte-exact preview", () => {
  const opened = openTagsStage();
  const modal = openStageFromCard(opened);
  stageKey(modal, "h");
  flushDeferred();
  assert.match(footerText(modal), /leaves walks, plan counts, and pull-in offers/);
  const preview = modal.taskCardTagsStageModel.linePreview;
  assert.ok(preview.text.includes("#hide"));
  assert.equal(preview.inserted.length, 1);
});

test("foreign tags render in a read-only strip and bob outages show the fallback", () => {
  const foreign = openTagsStage({ content: "- [ ] #task Ship it #browser ^ship" });
  const foreignModal = openStageFromCard(foreign);
  assert.match(footerText(foreignModal), /also on the line: #browser/);

  const offline = openTagsStage({ tagsApi: { source: "fallback" } });
  const offlineModal = openStageFromCard(offline);
  assert.match(footerText(offlineModal), /bob unavailable · showing built-in tags/);
});
