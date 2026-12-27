// A vault whose tasks wait for each other's agents: the real relation index,
// note store, agent-note facts and marks over the task TODO harness, with the
// shared config in the hermetic config home. Timers are node's mock timers.
"use strict";
// First: `writeConfig` writes the shared config, and a test run on its own must
// not reach the user's.
const { CONFIG_HOME } = require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { mock } = require("node:test");
const { helpers, makeVaultPlugin, mountExtension } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");
const { vectorNoteFrontmatter } = require("./agent-walk-vector-helpers.cjs");

mock.timers.enable({ apis: ["setTimeout"] });

const CONFIG = path.join(CONFIG_HOME, "bob", "config.yml");
const RELATIONS = Object.freeze({
  cancel_labels: [{ label: "superseded by", dependents: "move" }],
  complete_labels: [{ label: "implemented by", dependents: "move" }],
  merge_labels: ["duplicate of"],
  successor_labels: ["starts after"],
  agent_wait_labels: ["starts after"],
});
const MACHINES = Object.freeze({
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "server", color: "orange" }],
  defaultName: "athena",
  invalid: false,
});

// The harness's `parseYaml` reads JSON. Null removes the file.
function writeConfig(relations) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  if (relations === null) fs.rmSync(CONFIG, { force: true });
  else fs.writeFileSync(CONFIG, typeof relations === "string" ? relations : JSON.stringify({ relations }));
}

// Obsidian's index of a saved note, as far as the plugin reads it.
function indexOf(text) {
  const cache = { blocks: {}, listItems: [], tags: [], links: [], frontmatter: vectorNoteFrontmatter(text) };
  text.split("\n").forEach((line, at) => {
    const position = { start: { line: at, col: 0 } };
    const item = /^\s*[-*+]\s+(?:\[(.)\])?/.exec(line);
    if (item) cache.listItems.push({ position, ...(item[1] ? { task: item[1] } : {}) });
    const id = /\s\^([\w-]+)$/.exec(line);
    if (id) cache.blocks[id[1]] = { id: id[1], position };
    for (const [original, link] of line.matchAll(/\[\[([^\]|]+)[^\]]*\]\]/g)) cache.links.push({ link, original, position });
  });
  return cache;
}

// What the Tasks plugin knows of the saved notes.
function tasksOf(texts) {
  const tasks = new Map();
  for (const [notePath, text] of texts) {
    for (const [line, symbol, description, id] of text.matchAll(/^- \[(.)\] (.*?) \^([\w-]+)$/gm)) {
      tasks.set(`${notePath}\u0000${id}`, {
        path: notePath, taskLocation: { path: notePath }, blockLink: ` ^${id}`, status: { symbol }, statusCharacter: symbol, description, originalMarkdown: line,
      });
    }
  }
  return tasks;
}

const agentNote = (state, extra = {}) => [
  "---", "agent: k1", "run: run-k1", `state: ${state}`, 'state_since: "2026-12-15T08:00:00+00:00"', "evidence: 1",
  "origin: dispatch", ...Object.entries(extra).map(([key, value]) => `${key}: ${value}`), "---", "",
].join("\n");

// `links` runs the marks of task links and the LINKS and LINKED FROM rows for
// real: their repaints, a pane's `robots()` and a page's `renderLinks()`.
async function makeWaitsEnv(notes, { relations = RELATIONS, links = false } = {}) {
  writeConfig(relations);
  const env = makeVaultPlugin(notes);
  const { plugin, vault } = env;
  const { metadataCache, workspace } = vault.app;
  const indexed = (file) => (file && vault.texts.has(file.path) ? indexOf(vault.texts.get(file.path)) : null);
  metadataCache.getFileCache = indexed;
  metadataCache.getCache = (notePath) => indexed(vault.files.get(notePath));
  vault.app.vault.getMarkdownFiles = () => [...vault.files.values()];
  const editors = [];
  workspace.getLeavesOfType = () => editors.map((cm) => ({ view: { editor: { cm } } }));
  const ticks = new Map();
  let linkRepaints = 0;
  let capsuleRepaints = 0;
  Object.assign(plugin, {
    agentMachines: () => MACHINES,
    agentChipsNow: () => new Date("2026-12-15T09:00:00Z"),
    taskTagMarksEnabled: true,
    subscribeMinuteTick: (name, run) => { ticks.set(name, run); return () => ticks.delete(name); },
    scheduleFreshnessStatusBar() {},
    scheduleReviewLaneRefresh() {},
    reviewLaneSettle() {},
    relationLabelsNotifyChanged() {},
    taskLinkMarkStatusTypeFor: () => null,
    scheduleTaskLinkAgentMarksRefresh() { linkRepaints += 1; },
    relationIndexActiveEditor: () => (env.active ? { path: env.active.path, content: env.active.view.state.doc.toString() } : null),
  });
  // The base harness stubs this one.
  const refreshCapsules = Object.getPrototypeOf(plugin).refreshTaskTagMarkEditors;
  plugin.refreshTaskTagMarkEditors = function counted() { capsuleRepaints += 1; refreshCapsules.call(this); };
  plugin.initializeRelationIndex();
  plugin.resetAgentWalk();
  plugin.resetTaskAgents();
  plugin.resetAgentWaits();
  plugin.setupRelationIndex();
  plugin.setupAgentWalk();
  plugin.setupAgentWaitMarks();
  const waitExtension = plugin.extensions.at(-1);
  if (links) {
    delete plugin.scheduleTaskLinkAgentMarksRefresh;
    delete plugin.scheduleDependencyChipsRefresh;
    plugin.dependencyTasksIndex = () => tasksOf(vault.texts);
    plugin.dependencyTasksDuplicateKeys = () => new Set();
    plugin.freshnessEnsureMemo = () => ({ tasks: [...tasksOf(vault.texts).values()] });
    plugin.setupRelationChips();
    plugin.setupTaskLinkAgentMarks();
  }
  const linkExtensions = links ? plugin.extensions.slice(-2) : [];

  // Let every read finish and every timer run.
  env.settle = async () => {
    for (let turn = 0; turn < 6; turn += 1) {
      await new Promise(setImmediate);
      for (const read of vault.pending.splice(0)) read.resolve();
      await new Promise(setImmediate);
      mock.timers.tick(150);
    }
  };
  env.tick = (name) => ticks.get(name)();
  env.repaints = () => {
    const seen = { links: linkRepaints, capsules: capsuleRepaints };
    linkRepaints = 0;
    capsuleRepaints = 0;
    return seen;
  };
  // An open Live Preview pane with this family's marks and the capsules.
  env.pane = (notePath) => {
    const { view } = env.open(notePath);
    const marks = mountExtension(waitExtension, view);
    const capsules = mountExtension(plugin.createTaskTagMarkExtension(), { ...view, get state() { return view.state; }, set state(_next) {} });
    const linkMarks = linkExtensions.map((extension) => mountExtension(extension, view));
    const pane = {
      path: notePath,
      view,
      set: () => marks.instance.decorations,
      dispatch(change) {
        const startState = view.state;
        const transaction = startState.update(change);
        view.state = transaction.state;
        const update = {
          view, startState, state: view.state, transactions: [transaction], changes: transaction.changes,
          docChanged: transaction.docChanged, selectionSet: Boolean(transaction.selection), viewportChanged: false,
        };
        marks.instance.update(update);
        capsules.instance.update(update);
        for (const { instance } of linkMarks) instance.update(update);
        if (transaction.docChanged) plugin.scheduleRelationIndexOverlayRefresh();
      },
      edit(needle, insert, remove = needle.length) {
        const from = view.state.doc.toString().indexOf(needle);
        assert.ok(from >= 0, needle);
        pane.dispatch({ changes: { from, to: from + remove, insert } });
      },
      caret(needle) { pane.dispatch({ selection: { anchor: needle ? view.state.doc.toString().indexOf(needle) : 0 } }); },
      // The rows drawn as chips, by line number.
      rows() {
        const found = new Map();
        linkMarks[0].instance.decorations.between(0, view.state.doc.length, (from, to, { spec }) => {
          if (to > from) found.set(view.state.doc.lineAt(from).number, spec.widget.toDOM(view));
        });
        return found;
      },
      // Every robot, top to bottom: `[line, the text before it, element]`. On a
      // row drawn as chips the text is the chip's.
      robots() {
        const found = [];
        for (const [line, row] of pane.rows()) {
          for (const mark of row.querySelectorAll(".bob-task-link-agent")) found.push([line, mark.previousSibling.textContent, mark]);
        }
        for (const { instance } of linkMarks) {
          instance.decorations.between(0, view.state.doc.length, (from, to, { spec }) => {
            if (to > from) return;
            const line = view.state.doc.lineAt(from);
            const text = line.text.slice(0, from - line.from);
            found.push([line.number, text.slice(text.lastIndexOf("[[")), spec.widget.toDOM({ ...view, state: view.state, posAtDOM: () => from })]);
          });
        }
        return found.sort((a, b) => a[0] - b[0]);
      },
      focus() { env.active = pane; plugin.scheduleRelationIndexOverlayRefresh(); return pane; },
      // Every mark, top to bottom, as `[the text before it, its own text, tone]`.
      marks() {
        const found = [];
        marks.instance.decorations.between(0, view.state.doc.length, (at, _to, { spec }) => {
          const { text, tone } = spec.widget.model;
          found.push([view.state.doc.sliceString(Math.max(view.state.doc.lineAt(at).from, at - 7), at), text, tone]);
        });
        return found;
      },
      models() {
        const found = [];
        marks.instance.decorations.between(0, view.state.doc.length, (_at, _to, { spec }) => found.push(spec.widget.model));
        return found;
      },
      // What each `#agent` capsule says about its run.
      sentences() {
        const found = [];
        capsules.instance.decorations.between(0, view.state.doc.length, (_from, _to, { spec }) => {
          if (spec.widget && "tag" in spec.widget) found.push(spec.widget.tag && spec.widget.tag.sentence);
        });
        return found;
      },
      // What each one says about its link in today's note.
      todays() {
        const found = [];
        capsules.instance.decorations.between(0, view.state.doc.length, (_from, _to, { spec }) => {
          if (spec.widget && "tag" in spec.widget) found.push(spec.widget.link);
        });
        return found;
      },
    };
    editors.push(pane);
    return pane;
  };
  // One rendered note, a list item per task line, as Reading view builds it.
  env.page = (notePath, { links: withRows = false } = {}) => {
    const { doc, h } = dom();
    const root = doc.body.appendChild(h("div"));
    plugin.documents.push(doc);
    const children = [];
    const info = () => {
      const text = vault.texts.get(notePath);
      return { text, lineStart: 0, lineEnd: text.split("\n").length - 1 };
    };
    const inline = (text) => text.split(/(`[^`]*`|#[a-z]+|\[\[[^\]]+\]\]|\*\*[^*]+\*\*)/).filter(Boolean).map((part) => {
      const link = /^\[\[([^|\]]+)\|?([^\]]*)\]\]$/.exec(part);
      if (link) return h("a", { class: "internal-link", "data-href": link[1] }, link[2] || link[1]);
      if (part[0] === "`") return h("code", {}, part.slice(1, -1));
      if (part.startsWith("**")) return h("strong", {}, part.slice(2, -2));
      return part[0] === "#" ? h("a", { class: "tag", href: part }, part) : part;
    });
    info().text.split("\n").forEach((line, at) => {
      const child = withRows && /^\t- (.*)$/.exec(line);
      if (child) {
        const owner = root.children.at(-1);
        const list = owner.children.at(-1).tagName === "UL" ? owner.children.at(-1) : owner.appendChild(h("ul"));
        list.appendChild(h("li", { "data-line": at }, ...inline(child[1])));
      }
      const task = /^- \[(.)\] (.*?)(?: \^[\w-]+)?$/.exec(line);
      if (!task) return;
      const parts = inline(task[2]);
      root.appendChild(h("li", { class: "task-list-item", "data-line": at, "data-task": task[1] }, h("input"), ...parts));
    });
    const ctx = { sourcePath: notePath, getSectionInfo: info, addChild: (child) => children.push(child) };
    const page = {
      doc, root, ctx, h,
      render() {
        plugin.renderTaskTagMarksIn(root, ctx);
        plugin.renderAgentChipsIn(root, ctx);
        plugin.renderAgentWaitMarksIn(root, ctx);
        return page;
      },
      // Obsidian runs both and waits for neither.
      async renderLinks() {
        plugin.renderRelationChipsIn(root, ctx);
        plugin.renderTaskLinkAgentMarksIn(root, ctx);
        await env.settle();
        return page;
      },
      // Every robot, top to bottom: `[the link before it, element]`.
      robots: () => root.querySelectorAll(".bob-task-link-agent").map((mark) => [mark.previousSibling.textContent, mark]),
      unload() { for (const child of children) for (const run of child.cleanups || []) run(); },
      marks: () => root.querySelectorAll(".bob-agent-wait, .bob-agent-next"),
      texts: () => root.querySelectorAll("li").map((li) => li.textContent),
    };
    return page;
  };
  await env.settle();
  plugin.startRelationIndexScan();
  await env.settle();
  env.repaints();
  return env;
}

module.exports = { MACHINES, RELATIONS, agentNote, helpers, makeWaitsEnv, writeConfig };
