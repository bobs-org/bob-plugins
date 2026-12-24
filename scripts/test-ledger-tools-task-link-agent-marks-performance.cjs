// Performance for Live Preview task-link agent marks (dev-1d.1.2).
// 1,000-line note, 2,000 links, 500 targeting agent tasks across 50 notes. The
// machine tags run on the same budgets: on robots here, and for armed tasks over
// the real note store below.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
class StubPlugin { constructor(app) { this.app = app; } }
const StubDecoration = { none: { _none: true }, widget: (spec) => ({ ...spec }) };
const StubEffect = {
  define() {
    const type = {};
    type.of = (value) => {
      const effect = { value, _type: type };
      effect.is = (other) => other === type;
      return effect;
    };
    return type;
  },
};
const editorInfoField = { _f: "info" };
const editorLivePreviewField = { _f: "live" };
const PlatformStub = { isDesktopApp: true, isMacOS: false };

function installStubs() {
  const originalLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "obsidian") {
      return {
        MarkdownView: class {}, Notice: class {}, Platform: PlatformStub,
        Plugin: StubPlugin, normalizeValue: (v) => v, parseYaml: () => ({}),
        editorInfoField, editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (v) => v }, StateEffect: StubEffect, RangeSetBuilder: StubRangeSetBuilder };
    }
    if (request === "@codemirror/view") {
      return {
        EditorView: {}, ViewPlugin: { fromClass: (cls, o) => ({ cls, o }) },
        Decoration: StubDecoration, WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") return { syntaxTree: () => null };
    return originalLoad.call(this, request, ...rest);
  };
  return originalLoad;
}

const MAIN_PATH = require.resolve("../plugins/bob-ledger-tools/main.js");
function loadPlugin() {
  const restore = installStubs();
  try {
    delete require.cache[MAIN_PATH];
    return require(MAIN_PATH);
  } finally {
    Module._load = restore;
  }
}
const LedgerToolsPlugin = loadPlugin();
const NOW = new Date("2026-12-21T18:00:00Z");
const MACHINES = {
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "server", color: "orange" }],
  defaultName: "athena", invalid: false,
};
const BOB = "bob.md";
const SOURCE = "notes/area.md";

function cacheFromText(text) {
  const blocks = {}; const listItems = []; const tags = [];
  text.split("\n").forEach((line, index) => {
    const item = line.match(/^\s*[-*+]\s+\[(.)\]/);
    if (/^\s*[-*+]\s/.test(line)) listItems.push({ position: { start: { line: index } }, ...(item ? { task: item[1] } : {}) });
    const id = line.match(/\s\^([A-Za-z0-9-]+)\s*$/);
    if (id) blocks[id[1]] = { id: id[1], position: { start: { line: index } } };
    if (/(^|\s)#task(?![\w/-])/.test(line.replace(/`[^`]*`/g, ""))) tags.push({ tag: "#task", position: { start: { line: index } } });
  });
  return { blocks, listItems, tags };
}

test("agent-mark viewport and full-note performance budgets", () => {
  const agentPaths = [];
  for (let i = 0; i < 50; i += 1) agentPaths.push(`agents/2026/agent-${i}.md`);
  const bobLines = [];
  const tasks = [];
  for (let i = 0; i < 500; i += 1) {
    const stem = `agent-${i % 50}`;
    bobLines.push(`- [ ] #task Task ${i} [[agents/2026/${stem}|🤖 ${stem}]] ^t${i}`);
    tasks.push({
      path: BOB, blockLink: ` ^t${i}`,
      status: { symbol: " ", type: "TODO" }, description: `Task ${i}`,
      originalMarkdown: `- [ ] #task Task ${i} [[agents/2026/${stem}|🤖 ${stem}]] ^t${i}`,
    });
  }
  const notes = { [BOB]: bobLines.join("\n"), [SOURCE]: "" };
  let destCalls = 0;
  const app = {
    vault: { on: () => ({}) },
    workspace: { on: () => ({}), getLeavesOfType: () => [], openLinkText: () => Promise.resolve() },
    metadataCache: {
      on: () => ({}),
      getFirstLinkpathDest: (linkpath, sourcePath) => {
        destCalls += 1;
        const want = String(linkpath || "").replace(/\.md$/i, "");
        if (want === "") return { path: sourcePath, extension: "md" };
        if (want === "bob") return { path: BOB, extension: "md" };
        if (want.startsWith("agents/2026/agent-")) return { path: `${want}.md`, extension: "md" };
        return null;
      },
      getCache: (p) => (notes[p] === undefined ? null : cacheFromText(notes[p])),
      getFileCache: (file) => {
        const p = typeof file === "string" ? file : (file && file.path);
        if (p && p.startsWith("agents/2026/agent-")) {
          return { frontmatter: { agent: "x", run: "run-1", state: "running", evidence: 0, state_since: "2026-12-21T17:48:00Z", origin: "bind", host: "apollo" } };
        }
        return null;
      },
    },
    plugins: { plugins: { "obsidian-tasks-plugin": { getTasks: () => tasks } } },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = app;
  plugin.agentChipsNow = () => NOW;
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.addCommand = function (c) { (this.commands = this.commands || []).push(c); };
  plugin.registerEditorExtension = function () {};
  plugin.registerEvent = (r) => r;
  plugin.register = () => {};
  plugin.burstRefreshScheduleLane = () => null;
  plugin.burstRefreshRunLane = (n, fn) => fn();
  plugin.subscribeMinuteTick = () => {};
  const index = new Map(tasks.map((t) => [`${t.path}\u0000${t.blockLink.trim().slice(1)}`, t]));
  plugin.dependencyTasksIndex = () => index;
  plugin.dependencyTasksDuplicateKeys = () => new Set();
  plugin.freshnessEnsureMemo = () => ({ tasks });
  plugin.setupTaskLinkAgentMarks();
  plugin.agentChipsEnabled = true;
  plugin.agentMachines = () => MACHINES;

  const lines = [];
  for (let i = 0; i < 1000; i += 1) {
    lines.push(`Line ${i} links [[bob#^t${i % 500}]] and [[bob#^t${(i * 7) % 500}]]`);
  }
  const text = lines.join("\n");
  const starts = []; let offset = 0;
  for (const line of lines) { starts.push(offset); offset += line.length + 1; }
  const makeView = (ranges, body = text) => ({
    state: {
      doc: { toString: () => body, length: body.length, lineAt: (pos) => {
        let idx = 0;
        for (let i = 0; i < starts.length; i += 1) if (starts[i] <= pos) idx = i;
        return { text: lines[idx], from: starts[idx], to: starts[idx] + lines[idx].length, number: idx + 1 };
      } },
      field: (f) => {
        if (f === editorLivePreviewField) return true;
        if (f === editorInfoField) return { file: { path: SOURCE } };
        throw new Error("unknown");
      },
    },
    visibleRanges: ranges,
  });
  const marksOf = (view, reason = "init") => {
    const set = plugin.buildTaskLinkAgentMarkDecorations(view, reason);
    return (set && set.adds) || [];
  };
  const cpuMs = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
  const bestOf = (n, run) => {
    let best = Infinity;
    for (let i = 0; i < n; i += 1) { const s = cpuMs(); run(i); best = Math.min(best, cpuMs() - s); }
    return best;
  };
  const viewport = makeView([{ from: starts[400], to: starts[460] }]);
  const cold = marksOf(viewport);
  assert.equal(cold.length, 122, "two agent marks on each of 61 visible lines");
  assert.ok(cold.every(({ value }) => value.widget.model.machine.name === "apollo"), "each names its machine");
  const coldMs = bestOf(3, (sample) => {
    const fresh = makeView([{ from: starts[400], to: starts[460] }], `${text}${" ".repeat(sample + 1)}`);
    assert.equal(marksOf(fresh).length, 122);
  });
  assert.ok(coldMs < 100, `cold viewport build took ${coldMs.toFixed(1)}ms`);
  const scrolled = makeView([{ from: starts[500], to: starts[560] }]);
  scrolled.state.doc = viewport.state.doc;
  const warmMs = bestOf(5, (sample) => {
    const v = makeView([{ from: starts[500 + sample], to: starts[560 + sample] }]);
    v.state.doc = viewport.state.doc;
    assert.equal(marksOf(v).length, 122);
  });
  assert.ok(warmMs < 25, `warm viewport build took ${warmMs.toFixed(1)}ms`);
  const keystrokeMs = bestOf(5, (sample) => {
    const typed = makeView([{ from: starts[500], to: starts[560] }], `${text} ${"x".repeat(sample + 2)}`);
    assert.equal(marksOf(typed, "doc").length, 122);
  });
  assert.ok(keystrokeMs < 25, `keystroke rebuild took ${keystrokeMs.toFixed(1)}ms`);
  const beforeFull = destCalls;
  const fullStarted = cpuMs();
  const all = marksOf(makeView([{ from: 0, to: text.length }]));
  const fullMs = cpuMs() - fullStarted;
  assert.equal(all.length, 2000);
  assert.ok(fullMs < 500, `full build took ${fullMs.toFixed(1)}ms`);
  const fullLookups = destCalls - beforeFull;
  assert.ok(fullLookups > 0 && fullLookups <= 600, `lookup counts bounded, got ${fullLookups}`);
});

test("armed targets without an agent hold the budgets over the real store", async () => {
  // That harness loads the plugin over the real CodeMirror, not these stubs.
  delete require.cache[MAIN_PATH];
  const { makeVaultPlugin, makeView } = require("./task-todos-harness.cjs");
  const NOTES = 10;
  const notes = {};
  for (let i = 0; i < 500; i += 1) {
    const path = `area/n${i % NOTES}.md`;
    const block = ["\t```sase" + (i % 2 ? " @apollo" : ""), "\t#plan", "\t```"].join("\n");
    notes[path] = `${notes[path] ? `${notes[path]}\n` : ""}- [ ] #task Task ${i} #agent ^t${i}\n${block}`;
  }
  const link = (i) => `[[n${i % NOTES}#^t${i}]]`;
  const source = Array.from({ length: 1000 }, (_, i) => `Line ${i} links ${link(i % 500)} and ${link((i * 7) % 500)}`).join("\n");
  const { plugin, vault } = makeVaultPlugin({ ...notes, "note.md": source });
  const caches = new Map(Object.entries(notes).map(([path, text]) => [path, cacheFromText(text)]));
  vault.app.metadataCache.getCache = (path) => caches.get(path) || null;
  let repaints = 0;
  Object.assign(plugin, {
    agentMachines: () => MACHINES, agentChipsNow: () => NOW, scheduleTaskLinkAgentMarksRefresh: () => { repaints += 1; },
  });
  const machines = (text, from, to) => {
    const view = makeView(text, undefined, vault.files.get("note.md"));
    const { doc } = view.state;
    Object.defineProperty(view, "visibleRanges", { value: [{ from: doc.line(from).from, to: doc.line(to).to }] });
    const names = [];
    plugin.buildTaskLinkAgentMarkDecorations(view, "doc")
      .between(0, doc.length, (_from, _to, { spec }) => { names.push(spec.widget.model.machine.name); });
    return names;
  };
  const cpuMs = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };
  const bestOf = (times, run) => Math.min(...Array.from({ length: times }, (_, i) => {
    const started = cpuMs();
    run(i);
    return cpuMs() - started;
  }));

  assert.deepEqual(machines(source, 1, 1000), [], "an unread note has no request yet");
  assert.deepEqual(vault.reads, [], "rendering never reads");
  await vault.settle();
  assert.deepEqual([...vault.reads].sort(), Object.keys(notes).sort(), "one read per cold target note");
  assert.equal(repaints, 1, "one repaint for ten answers");

  const coldMs = bestOf(3, (i) => assert.equal(machines(`${source}${" ".repeat(i + 1)}`, 401, 461).length, 122));
  assert.ok(coldMs < 100, `cold viewport build took ${coldMs.toFixed(1)}ms`);
  const fullMs = bestOf(1, () => {
    const names = machines(source, 1, 1000);
    assert.equal(names.length, 2000);
    assert.deepEqual([...new Set(names)].sort(), ["apollo", "athena"]);
  });
  assert.ok(fullMs < 500, `full build took ${fullMs.toFixed(1)}ms`);
  assert.equal(vault.reads.length, NOTES, "nothing is read twice");
});
