// Task Status Cycler over one open note, with the real TODO detector, the real
// guard from Bob Navigation Hotkeys, and the real settle and repeat writers.
// Shared by the tests of the gestures that ask about TODOs (bob-cli-13p).
"use strict";
const { Cm6MappingEditor } = require("./cm6-mapping-editor.cjs");
const {
  TaskStatusCyclerPlugin, helpers, notices, Notice, createInMemoryObsidianApp,
  attachActiveMarkdownView, findPromptHeading, acceptPickerDestination, flushAsyncActions,
  ledgerToolsHelpers: ledger,
} = require("./task-status-cycler-harness.cjs");
const nav = require("./navigation-hotkeys-harness.cjs");
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");

const PATH = "work.md";
const DATE = helpers.formatLocalDate();

// Every TODO card is answered by the current reply, after whatever else that
// does to the note meanwhile. Buttons on notices are kept so a test can press
// them.
const cards = [];
// The keys each card waits to see released before it takes them as an answer.
const heldKeys = [];
let answer = () => false;
nav.helpers.AgentTodoCardModal.prototype.open = function open() {
  cards.push(this.review.copy.title);
  heldKeys.push([...this.heldKeys]);
  const reply = answer();
  queueMicrotask(() => {
    const settle = this.onSettle;
    this.onSettle = null;
    settle(reply);
  });
};
const buttons = [];
Notice.prototype.noticeEl = {
  createEl: (_tag, { text }) => {
    const button = { text, addEventListener: (_name, press) => { button.press = press; } };
    buttons.push(button);
    return button;
  },
};

function setup(source, line, {
  reply = false, withNav = true, api = () => ({}), path = PATH, files = {},
} = {}) {
  cards.length = 0;
  heldKeys.length = 0;
  notices.length = 0;
  buttons.length = 0;
  const text = Array.isArray(source) ? source.join("\n") : source;
  const harness = createInMemoryObsidianApp({ [path]: text, "inbox.md": "## Tasks\n", ...files });
  const editor = new Cm6MappingEditor(text, { line, ch: 4 });
  editor.replaceRange = (replacement, from, to = from) =>
    editor.transaction({ changes: [{ from, to, text: replacement }] });
  const plugin = new TaskStatusCyclerPlugin();
  for (const name of ["getCreatedDateString", "getCompletionDateString", "getScheduleLogDateString"]) {
    plugin[name] = () => DATE;
  }
  plugin.centerEditorLineInView = () => true;
  plugin.scheduleCenterEditorLineInView = () => {};
  plugin.retireClosedTaskReferencesNow = async () => ({ retired: 0, failures: [] });
  const { file, view } = attachActiveMarkdownView(plugin, harness, editor, path);
  // Both plugins look for the view, each with its own MarkdownView.
  Object.assign(harness.app.workspace, {
    getActiveViewOfType: () => view,
    iterateAllLeaves: (visit) => visit({ view }),
    getLeavesOfType: (type) => (type === "markdown" ? [{ view }] : []),
  });
  harness.app.commands = { commands: {}, executeCommandById: () => false };
  const plugins = harness.app.plugins.plugins;
  const tools = Object.assign(new LedgerToolsPlugin(harness.app), { app: harness.app });
  Object.assign(plugins["bob-ledger-tools"].api, {
    taskTodos: { version: 1, scan: ledger.taskTodosScan },
    taskSettle: tools.taskSettleApi(),
    taskRecur: ledger.createTaskRecurApi(tools),
  });
  const keys = new nav.NavigationHotkeysPlugin();
  keys.app = harness.app;
  keys.isMarkdownFile = (candidate) => Boolean(candidate);
  keys.getOpenMarkdownEditorForPath = (candidate) => (candidate === path ? editor : null);
  keys.api = {
    agentTodoGuard: nav.helpers.createAgentTodoGuardApi(keys),
    taskSplit: nav.helpers.createTaskSplitApi(keys),
  };
  Object.assign(keys.api, api(keys.api));
  if (withNav) plugins["bob-navigation-hotkeys"] = keys;
  const answerWith = (next) => {
    answer = typeof next === "function" ? () => next(editor) : () => next;
  };
  answerWith(reply);
  return {
    plugin, editor, view, file, plugins, keys, tools, harness, answerWith,
    text: () => editor.getValue(),
    source: (candidate) => harness.getSource(candidate),
    line: (needle) => editor.getValue().split("\n").find((entry) => entry.includes(needle)),
    toggle: (additional = 0) => plugin.toggleActiveObsidianTask(
      editor, plugin.getActiveObsidianTaskToggle(editor, additional), view,
    ),
  };
}

module.exports = {
  setup, cards, heldKeys, buttons, notices, ledger, PATH, DATE,
  flushAsyncActions, findPromptHeading, acceptPickerDestination,
};
