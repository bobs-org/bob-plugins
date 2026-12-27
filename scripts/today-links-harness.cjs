// One small vault for the Today-link confirmation tests (bob-cli
// `docs/freshness.md` §2a). Every plugin runs against bob-ledger-tools' real
// freshness helpers, and the clock is pinned to the fixture's day.
"use strict";
const { helpers: ledger } = require("./ledger-tools-harness.cjs");
const blockIdPrompt = require("./block-id-prompt-harness.cjs");
const cycler = require("./task-status-cycler-harness.cjs");

const DAILY_FORMAT = "YYYY/YYYYMMDD";
const dailyPath = (date) => {
  const two = (number) => String(number).padStart(2, "0");
  const year = date.getFullYear();
  return `${year}/${year}${two(date.getMonth() + 1)}${two(date.getDate())}.md`;
};

// `freshness` replaces members of the real api; `undefined` removes one, as an
// older bob-ledger-tools build would.
function freshnessApi(overrides = {}) {
  const api = {
    version: 12,
    stampLine: (line, date) => ledger.freshnessStampLine(line, date).line,
    keepLine: (line, date, options) => ledger.freshnessKeepLine(line, date, options).line,
    ...overrides,
  };
  for (const [name, value] of Object.entries(api)) if (value === undefined) delete api[name];
  return api;
}

// `notes` is `path → text`. `writes` lists every path written, in order, so a
// test can tell an untouched note from one rewritten with the same bytes.
function todayVault({ notes, freshness, themes }) {
  const store = new Map(Object.entries(notes));
  const files = new Map([...store.keys()].map((path) => [path, blockIdPrompt.createTFile(path)]));
  const writes = [];
  const write = (file, text) => {
    if (store.get(file.path) !== text) writes.push(file.path);
    store.set(file.path, text);
  };
  const find = (link, from) => {
    const name = String(link || "").replace(/\.md$/, "");
    if (!name) return files.get(from) || null;
    return files.get(`${name}.md`) ||
      [...files.values()].find((file) => file.path.split("/").pop() === `${name}.md`) || null;
  };
  const app = {
    internalPlugins: {
      plugins: { "daily-notes": { instance: { options: { format: DAILY_FORMAT } } } },
    },
    plugins: {
      plugins: {
        "bob-ledger-tools": {
          currentTodayDailyPath: (date) => dailyPath(date),
          api: { version: 3, freshness: freshnessApi(freshness), ...(themes ? { themes } : {}) },
        },
      },
    },
    workspace: { getLeavesOfType: () => [] },
    vault: {
      getAbstractFileByPath: (path) => files.get(path) || null,
      getMarkdownFiles: () => [...files.values()],
      read: async (file) => store.get(file.path) ?? null,
      cachedRead: async (file) => store.get(file.path) ?? null,
      modify: async (file, text) => write(file, text),
      process: async (file, transform) => write(file, transform(store.get(file.path))),
    },
    metadataCache: {
      getFileCache: () => null,
      getFirstLinkpathDest: find,
      fileToLinktext: (file) => file.path.replace(/\.md$/, ""),
    },
  };
  return { app, store, files, writes, find };
}

// Runs `body` with `Date` pinned to a local wall-clock minute.
async function atLocalTime(mock, date, now, body) {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = now.split(":").map(Number);
  mock.timers.enable({ apis: ["Date"], now: new Date(year, month - 1, day, hour, minute) });
  try {
    return await body();
  } finally {
    mock.timers.reset();
  }
}

// One open note: an editor over `path`, saved back by `save()`.
function openNote(vault, path, createEditor, cursor) {
  const before = vault.store.get(path);
  const editor = createEditor(before, cursor);
  return {
    editor,
    save() {
      if (editor.getValue() !== before) vault.writes.push(path);
      vault.store.set(path, editor.getValue());
    },
  };
}

// block-id-prompt over `vault`, with `path` in the active editor.
function openBlockIdPrompt(vault, path, line) {
  const note = openNote(vault, path, blockIdPrompt.createEditor);
  note.editor.setCursor({ line, ch: 4 });
  const view = blockIdPrompt.createMarkdownView(vault.files.get(path));
  vault.app.workspace.getActiveViewOfType = () => view;
  vault.app.workspace.getActiveFile = () => view.file;
  const plugin = new blockIdPrompt.Plugin();
  plugin.app = vault.app;
  plugin.suppressEditorScans = () => {};
  // The vault-wide task index needs Obsidian's events; read the notes directly.
  plugin.taskWikilinkPomodoroDocuments = async () => ({
    documents: [...vault.store].map(([path, text]) => ({ path, text })),
    failures: [],
  });
  return { ...note, plugin, view };
}

// Ctrl+Shift+Enter on the task at `line`, taking the picker's default
// Pomodoro. `newId` answers the block-ID prompt; `retype` sets the task to the
// Pomodoro's own type.
async function toggleTodayLink(vault, path, { line = 0, newId, retype = false } = {}) {
  const { plugin, editor, view, save } = openBlockIdPrompt(vault, path, line);
  const text = editor.getLine(line);
  plugin.promptPomodoroLinkTarget = async ({ model }) => {
    const choice = blockIdPrompt.helpers.defaultPomodoroLinkChoice(model);
    if (!retype) return choice;
    const { themes } = vault.app.plugins.plugins["bob-ledger-tools"].api;
    const shown = themes.suggestFor({ path, line: line + 1, text });
    return { ...choice, themeIntent: { deliberate: true, retype: true, shown } };
  };
  if (newId) {
    await plugin.applyPomodoroTaskLink(blockIdPrompt.sourceForPomodoroLink(editor, path, line), newId, true);
  } else {
    await plugin.openPomodoroTaskLink(editor, view);
  }
  save();
}

// Ctrl+Enter on the Pomodoro at `line`.
async function closePomodoro(vault, path, line) {
  const { editor, save } = openNote(vault, path, cycler.createTextEditor, { line, ch: 4 });
  const plugin = new cycler.TaskStatusCyclerPlugin();
  plugin.scheduleCenterEditorLineInView = () => {};
  cycler.attachActiveMarkdownView(plugin, vault, editor, path);
  cycler.registerTaskToggleVimAction(plugin)({});
  for (let turn = 0; turn < 20; turn += 1) await cycler.flushAsyncActions();
  save();
}

module.exports = {
  atLocalTime, closePomodoro, freshnessApi, openBlockIdPrompt, openNote, todayVault, toggleTodayLink,
};
