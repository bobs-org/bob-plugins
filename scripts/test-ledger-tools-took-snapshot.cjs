// Took snapshot (plan:202612/took_ctrl_enter.md, phase eligibility):
// `api.took.snapshot(now?)` is a synchronous lossless Today ledger copy.
// Eligibility scans this text; todayKeys / todayLinkDetails /
// todayRunningEntryLine omit duplicates and childless timers.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestMarkdownView {}

class TestPlugin {
  constructor(app) {
    this.app = app;
  }

  addCommand(command) {
    this.commands = this.commands || [];
    this.commands.push(command);
  }

  registerEditorExtension(extension) {
    this.editorExtensions = this.editorExtensions || [];
    this.editorExtensions.push(extension);
  }

  registerEvent(ref) {
    this.registeredEvents = this.registeredEvents || [];
    this.registeredEvents.push(ref);
  }

  registerMarkdownCodeBlockProcessor(language, handler) {
    this.codeBlocks = this.codeBlocks || {};
    this.codeBlocks[language] = handler;
  }

  registerInterval(handle) {
    this.intervals = this.intervals || [];
    this.intervals.push(handle);
    return handle;
  }
}

class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Notice: TestNotice,
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const NOW = new Date(2026, 11, 16, 14, 53);
const NEXT_DAY = new Date(2026, 11, 17, 0, 5);

function makeTodayApp({ files, targets, triggers } = {}) {
  const metadataHandlers = {};
  return {
    metadataHandlers,
    internalPlugins: { plugins: {} },
    vault: {
      getAbstractFileByPath: (path) =>
        files && files[path] ? { path } : null,
      cachedRead: (file) =>
        Promise.resolve(files && files[file.path] ? files[file.path] : null),
      on: () => ({}),
    },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      trigger: (event) => {
        triggers.push(event);
      },
      getLeavesOfType: () => [],
    },
    metadataCache: {
      on: (event, handler) => {
        metadataHandlers[event] = handler;
        return {};
      },
      getFirstLinkpathDest: (target) =>
        targets && Object.hasOwn(targets, target)
          ? { path: targets[target] }
          : null,
    },
    plugins: { plugins: {} },
  };
}

function withMissingConfig(run) {
  const savedXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = "/definitely/missing/ledger-tools-took-snapshot-test";
  try {
    return run();
  } finally {
    if (savedXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = savedXdg;
    }
  }
}

function withPlugin(files, targets, run) {
  withMissingConfig(() => {
    const triggers = [];
    const app = makeTodayApp({ files, targets, triggers });
    const plugin = new LedgerToolsPlugin(app, {});
    plugin.onload();
    try {
      run(plugin);
    } finally {
      plugin.onunload();
    }
  });
}

test("api.took.snapshot returns the rebuilt ledger bytes when Today is ready", () => {
  const content =
    "## Pomodoros\n- [ ] () — DEV\n\t- [[tasks#^target]]\n";
  withPlugin({ "2026/20261216.md": content }, { tasks: "tasks.md" }, (plugin) => {
    assert.equal(typeof plugin.api.took.open, "function");
    assert.equal(typeof plugin.api.took.snapshot, "function");
    assert.equal(plugin.api.took.snapshot(NOW), null, "unready cache is null");
    const dailyPath = plugin.currentTodayDailyPath(NOW);
    assert.equal(dailyPath, "2026/20261216.md");
    plugin.rebuildTodayCache(content, dailyPath, NOW);
    const snapshot = plugin.api.took.snapshot(NOW);
    assert.ok(snapshot);
    assert.equal(Object.isFrozen(snapshot), true);
    assert.equal(snapshot.path, dailyPath);
    assert.equal(snapshot.day, "2026-12-16");
    assert.equal(snapshot.text, content);
  });
});

test("snapshot keeps duplicate links that todayKeys collapse", () => {
  const content =
    "## Pomodoros\n- [ ] () — DEV\n\t- [[tasks#^target]]\n\t- ![[tasks#^target|again]]\n";
  withPlugin({ "2026/20261216.md": content }, { tasks: "tasks.md" }, (plugin) => {
    const dailyPath = plugin.currentTodayDailyPath(NOW);
    plugin.rebuildTodayCache(content, dailyPath, NOW);
    assert.deepEqual(plugin.api.todayKeys(), ["tasks.md#target"]);
    const snapshot = plugin.api.took.snapshot(NOW);
    assert.equal(snapshot.text, content);
    assert.match(snapshot.text, /\[\[tasks#\^target\]\]/);
    assert.match(snapshot.text, /!\[\[tasks#\^target\|again\]\]/);
  });
});

test("snapshot keeps a childless open timer that todayKeys omit", () => {
  const content = "## Pomodoros\n- [ ] (1400-1410) — DEV\n";
  withPlugin({ "2026/20261216.md": content }, {}, (plugin) => {
    const dailyPath = plugin.currentTodayDailyPath(NOW);
    plugin.rebuildTodayCache(content, dailyPath, NOW);
    assert.deepEqual(plugin.api.todayKeys(), []);
    const snapshot = plugin.api.took.snapshot(NOW);
    assert.equal(snapshot.text, content);
    assert.match(snapshot.text, /\(1400-1410\)/);
  });
});

test("snapshot is null after rollover until Today rebuilds for the new day", () => {
  const content =
    "## Pomodoros\n- [ ] () — DEV\n\t- [[tasks#^target]]\n";
  withPlugin({ "2026/20261216.md": content }, { tasks: "tasks.md" }, (plugin) => {
    const dailyPath = plugin.currentTodayDailyPath(NOW);
    plugin.rebuildTodayCache(content, dailyPath, NOW);
    assert.equal(plugin.api.took.snapshot(NOW).text, content);
    assert.equal(plugin.api.took.snapshot(NEXT_DAY), null);
    const nextPath = plugin.currentTodayDailyPath(NEXT_DAY);
    assert.equal(nextPath, "2026/20261217.md");
    plugin.rebuildTodayCache("## Pomodoros\n", nextPath, NEXT_DAY);
    const rolled = plugin.api.took.snapshot(NEXT_DAY);
    assert.equal(rolled.path, nextPath);
    assert.equal(rolled.day, "2026-12-17");
    assert.equal(rolled.text, "## Pomodoros\n");
    assert.equal(plugin.api.took.snapshot(NOW), null);
  });
});
