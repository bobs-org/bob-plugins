// Fake Obsidian and Command Mode for the task-template tests: an index built
// from Markdown, a quiet `read` that answers from a list, and a manual clock.
"use strict";
require("./hermetic-bob-env.cjs");
const { FakeNotice, helpers } = require("./copy-chips-test-helpers.cjs");

const TODAY = new Date(2026, 11, 28, 9, 12);

// What Obsidian's metadata cache says about these lines.
function indexOf(text) {
  const lines = text.split("\n");
  const at = (line) => ({ start: { line, col: 0, offset: 0 }, end: { line, col: 0, offset: 0 } });
  const index = { listItems: [], tags: [], blocks: {} };
  const parent = text.match(/^---\n([\s\S]*?)\n---/);
  if (parent) {
    index.frontmatter = Object.fromEntries(parent[1].split("\n").map((line) => {
      const [key, ...rest] = line.split(": ");
      return [key, rest.join(": ").replace(/^"|"$/g, "")];
    }));
  }
  lines.forEach((line, number) => {
    const id = (line.match(/ \^([A-Za-z0-9-]+)$/) || [])[1];
    const task = (line.match(/^\s*- \[(.)\] /) || [])[1];
    if (/#task\b/.test(line)) index.tags.push({ tag: "#task", position: at(number) });
    if (/^\s*- /.test(line)) index.listItems.push({ id, task, parent: -1, position: at(number) });
    if (id) index.blocks[id.toLowerCase()] = { id, position: at(number) };
  });
  return index;
}

function events() {
  const listeners = [];
  return {
    listeners,
    on(name, listener) {
      const ref = { name, listener };
      listeners.push(ref);
      return ref;
    },
    offref(ref) { listeners.splice(listeners.indexOf(ref), 1); },
    trigger(name, ...args) {
      for (const ref of [...listeners]) if (ref.name === name) ref.listener(...args);
    },
  };
}

function manualClock(start = TODAY) {
  let now = start.getTime();
  let next = 1;
  const waiting = new Map();
  return {
    now: () => new Date(now),
    timers: {
      set(run, ms) {
        waiting.set(next, { run, at: now + ms });
        return next++;
      },
      clear: (id) => waiting.delete(id),
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const [id, timer] = [...waiting].sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!timer || timer.at > end) break;
        waiting.delete(id);
        now = timer.at;
        timer.run();
      }
      now = end;
    },
    pending: () => waiting.size,
  };
}

function task(title, blockId, fields = {}) {
  return {
    title, block_id: blockId, route: "gtd_daily", path: "gtd_daily.md", archive: "done/gtd_daily.md",
    state: blockId ? "missing" : "always", agent: false, waits_for: [], ...fields,
  };
}

function template(id, key, tasks, fields = {}) {
  return {
    id, name: id[0].toUpperCase() + id.slice(1), key, agents: tasks.some((item) => item.agent),
    problems: [], warnings: [], tasks, ...fields,
  };
}

const DAY = task("Summarize 2026-12-27", "day-2026-12-27", { agent: true });
const WEEK = task("Draft the 2026-W52 review", "week-2026-W52", {
  agent: true,
  waits_for: [{ label: "starts after", title: DAY.title, route: "gtd_daily", block_id: DAY.block_id }],
});

function listOf(templates, fields = {}) {
  return { ok: true, schema_version: 1, today: "2026-12-28", warnings: [], templates, ...fields };
}

// `notes` maps paths to Markdown, or to undefined for a note that Obsidian has
// not read yet. `reply` is what the next reads of the list answer.
function makeFixture({ notes = {}, list = listOf([template("week", "w", [DAY, WEEK])]), active = null } = {}) {
  const texts = new Map(Object.entries(notes));
  const clock = manualClock();
  const fixture = {
    clock,
    reads: [],
    runs: [],
    opened: [],
    signature: "1",
    reply: { ok: true, code: null, stdout: JSON.stringify(list), stderr: "" },
    runResult: { ok: true, outcome: "completed" },
    onRun: () => {},
    onConfig: null,
    setList(next) { fixture.reply = { ok: true, code: null, stdout: JSON.stringify(next), stderr: "" }; },
    write(path, text) {
      texts.set(path, text);
      app.metadataCache.trigger("changed", { path });
    },
  };
  const engine = {
    version: 1,
    resolve() {},
    runText() {},
    openText() {},
    read: async (argv) => {
      fixture.reads.push(argv);
      return fixture.reply;
    },
    run: async (argv) => {
      fixture.runs.push(argv);
      await fixture.onRun(argv);
      return fixture.runResult;
    },
  };
  const app = {
    plugins: { enabledPlugins: new Set(["bob-command-mode"]), plugins: { "bob-command-mode": { api: { commandMode: engine } } } },
    workspace: {
      ...events(),
      getActiveFile: () => (active ? { path: active } : null),
      openLinkText: async (...args) => { fixture.opened.push(args); },
    },
    metadataCache: {
      ...events(),
      getFileCache: ({ path }) => (texts.get(path) === undefined ? null : indexOf(texts.get(path))),
    },
    vault: { ...events(), getAbstractFileByPath: (path) => (texts.has(path) ? { path } : null) },
  };
  fixture.app = app;
  fixture.engine = engine;
  fixture.config = {
    path: "/home/me/.config/bob/config.yml",
    signature: () => fixture.signature,
    watch: (listener) => {
      fixture.onConfig = listener;
      return () => { fixture.onConfig = null; };
    },
  };
  fixture.store = new helpers.TaskTemplateStore(app, {
    now: clock.now, timers: clock.timers, config: fixture.config,
  });
  fixture.plan = (id = "week", note = active) => helpers.templatePlan(app, fixture.store.template(id), note);
  return fixture;
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

module.exports = { DAY, FakeNotice, TODAY, WEEK, helpers, listOf, makeFixture, settle, task, template };
