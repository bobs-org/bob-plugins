// Tests for bob-ledger-tools date-mark minutes in rendered views
// (bob-cli-y6.8.1.2, minute-rendered-views): companion carriers in reading
// view (exact source line through section info) and Tasks results (a row
// line synthesized from the DOM), the short-mode bucket rule, toggle-off,
// idempotency, midnight rollover of minute marks, and keyboard/touch
// inspection. The bob-cli `docs/date-marks.md` contract is authoritative;
// DT/T/RO/RV/AX vectors below are its conformance vectors (today is
// 2026-10-07, a Wednesday).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _renderedMinuteField: "info" };
const editorLivePreviewField = { _renderedMinuteField: "live" };

class StubWidgetType {}

class StubRangeSetBuilder {
  constructor() {
    this.adds = [];
  }

  add(from, to, value) {
    this.adds.push({ from, to, value });
  }

  finish() {
    return { _decorations: true, adds: this.adds.slice() };
  }
}

const StubDecoration = {
  none: { _decorationNone: true },
  replace: (spec) => ({ _decorationReplace: true, ...spec }),
  line: (spec) => ({ _decorationLine: true, ...spec }),
};

const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};

class TestPlugin {
  constructor(app) {
    this.app = app;
  }
  addCommand() {}
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent(ref) {
    this.registeredEvents = this.registeredEvents || [];
    this.registeredEvents.push(ref);
  }
  registerDomEvent(target, type, handler) {
    this.domEvents = this.domEvents || [];
    this.domEvents.push({ target, type, handler });
  }
  registerMarkdownCodeBlockProcessor() {}
  registerInterval(handle) {
    return handle;
  }
}

function loadPluginModule() {
  const originalLoad = Module._load;
  Module._load = function loadWithRenderedMinuteStubs(request) {
    if (request === "obsidian") {
      return {
        MarkdownView: class {},
        Notice: class {},
        Platform: { isDesktopApp: true },
        Plugin: TestPlugin,
        normalizePath: (value) => value,
        parseYaml: (text) => JSON.parse(text),
        editorInfoField,
        editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return {
        Prec: { highest: (value) => value },
        StateEffect: StubStateEffect,
        RangeSetBuilder: StubRangeSetBuilder,
      };
    }
    if (request === "@codemirror/view") {
      return {
        EditorView: { updateListener: { of: (listener) => ({ listener }) } },
        keymap: { of: (value) => value },
        ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
        Decoration: StubDecoration,
        WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") {
      return { syntaxTree: () => ({ resolveInner: () => null }) };
    }
    return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
  };
  const mainPath = require.resolve("../plugins/bob-ledger-tools/main.js");
  try {
    delete require.cache[mainPath];
    return require(mainPath);
  } finally {
    Module._load = originalLoad;
  }
}

const LedgerToolsPlugin = loadPluginModule();
const { helpers } = LedgerToolsPlugin;
const {
  dateMarkInstantFieldsInText,
  dateMarkInstantResolverCalls,
  dateMarkDayBucket,
  dateMarkBucketAccepts,
  dateMarkInspectTarget,
  tasksDateMarkDescriptionSource,
  tasksDateMarkRowInstants,
} = helpers;

const TODAY = "2026-10-07";

function makeApp(workspaceOn) {
  return {
    vault: { getAbstractFileByPath: () => null, cachedRead: () => Promise.resolve(null) },
    workspace: {
      on: workspaceOn || (() => ({})),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      getLeavesOfType: () => [],
      trigger: () => {},
    },
    metadataCache: { on: () => ({}), getCache: () => ({}), getFirstLinkpathDest: () => null },
    commands: {},
    plugins: { plugins: {} },
  };
}

function pluginWithToday(today = TODAY, workspaceOn) {
  const plugin = new LedgerToolsPlugin(makeApp(workspaceOn), {});
  plugin.dateMarksEnabled = true;
  plugin.dateMarksToday = () => today;
  plugin.dateMarksRequestFrame = () => {};
  return plugin;
}

// --- A small fake DOM ------------------------------------------------------
// Elements keep classes, attributes, ordered children, and parents; text
// nodes keep `nodeValue`. `createTreeWalker` honors `acceptNode` the way a
// SHOW_TEXT walker does. `querySelectorAll` understands `.class` plus an
// optional `[attr="value"]`.

function fakeDom() {
  const doc = {};
  function matches(node, selector) {
    const match = /^\.([\w-]+)(?:\[([\w-]+)="([^"]*)"\])?$/.exec(selector);
    if (!match || node.nodeType !== 1) {
      return false;
    }
    if (!node.classList.contains(match[1])) {
      return false;
    }
    return match[2] ? node.getAttribute(match[2]) === match[3] : true;
  }
  function descendants(root) {
    const out = [];
    const stack = Array.from(root.childNodes).reverse();
    while (stack.length > 0) {
      const node = stack.pop();
      out.push(node);
      if (node.nodeType === 1) {
        for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
          stack.push(node.childNodes[index]);
        }
      }
    }
    return out;
  }
  function detach(child) {
    if (child.parentNode) {
      const siblings = child.parentNode.childNodes;
      const at = siblings.indexOf(child);
      if (at !== -1) {
        siblings.splice(at, 1);
      }
    }
    child.parentNode = null;
  }
  function el(tag, attrs = {}) {
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      nodeName: String(tag).toUpperCase(),
      childNodes: [],
      parentNode: null,
      ownerDocument: doc,
      _attrs: {},
      get className() {
        return node._attrs.class || "";
      },
      set className(value) {
        node._attrs.class = String(value);
      },
      classList: {
        contains: (name) => String(node._attrs.class || "").split(/\s+/).includes(name),
      },
      get firstChild() {
        return node.childNodes[0] || null;
      },
      get textContent() {
        return descendants(node)
          .filter((child) => child.nodeType === 3)
          .map((child) => child.nodeValue)
          .join("");
      },
      getAttribute: (name) => (node._attrs[name] !== undefined ? node._attrs[name] : null),
      hasAttribute: (name) => node._attrs[name] !== undefined,
      setAttribute: (name, value) => {
        node._attrs[name] = String(value);
      },
      removeAttribute: (name) => {
        delete node._attrs[name];
      },
      appendChild(child) {
        detach(child);
        child.parentNode = node;
        node.childNodes.push(child);
        return child;
      },
      insertBefore(child, ref) {
        detach(child);
        child.parentNode = node;
        const at = ref ? node.childNodes.indexOf(ref) : -1;
        if (at === -1) {
          node.childNodes.push(child);
        } else {
          node.childNodes.splice(at, 0, child);
        }
        return child;
      },
      removeChild(child) {
        detach(child);
        return child;
      },
      querySelector: (selector) => descendants(node).find((child) => matches(child, selector)) || null,
      querySelectorAll: (selector) => descendants(node).filter((child) => matches(child, selector)),
    };
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, value);
    }
    return node;
  }
  function text(value) {
    return {
      nodeType: 3,
      nodeValue: String(value),
      get textContent() {
        return this.nodeValue;
      },
      parentNode: null,
      ownerDocument: doc,
    };
  }
  doc.createElement = (tag) => el(tag);
  doc.createElementNS = (ns, tag) => el(tag);
  doc.createTextNode = (value) => text(value);
  doc.createTreeWalker = (root, what, filter) => {
    const nodes = descendants(root).filter(
      (node) => node.nodeType === 3 && (!filter || filter.acceptNode(node) === 1),
    );
    let at = 0;
    return { nextNode: () => (at < nodes.length ? nodes[at++] : null) };
  };
  // `h(tag, attrs, ...children)`: strings become text nodes.
  function h(tag, attrs, ...children) {
    const node = el(tag, attrs || {});
    for (const child of children) {
      node.appendChild(typeof child === "string" ? text(child) : child);
    }
    return node;
  }
  return { doc, el, text, h, descendants };
}

function byClass(root, fx, name) {
  return fx.descendants(root).filter((node) => node.nodeType === 1 && node.classList.contains(name));
}

function carriersIn(root, fx) {
  return byClass(root, fx, "bob-date-instant");
}

function marksIn(root, fx, field) {
  return byClass(root, fx, "bob-date-mark").filter(
    (mark) => field === undefined || mark.getAttribute("data-field") === field,
  );
}

// The `innerHTML` Dataview re-scans for `[k:: v]` fields.
function htmlOf(node) {
  if (node.nodeType === 3) {
    return node.nodeValue;
  }
  const attrs = Object.entries(node._attrs)
    .map(([name, value]) => " " + name + '="' + value + '"')
    .join("");
  const tag = node.tagName.toLowerCase();
  return "<" + tag + attrs + ">" + node.childNodes.map(htmlOf).join("") + "</" + tag + ">";
}

function labelOf(mark) {
  return mark.querySelector(".bob-date-mark-label").textContent;
}

// --- Reading view ----------------------------------------------------------

// A reading-view section: `div > ul > li.task-list-item[data-task][data-line]`
// with a checkbox, a `#task` tag, and the body text. `ctx.getSectionInfo`
// maps every node to `info` (null models embeds without section info).
function readingRow(fx, { status = "", dataLine = 0, body }) {
  const li = fx.h(
    "li",
    { class: "task-list-item", "data-task": status, "data-line": String(dataLine) },
    fx.h("input", { class: "task-list-item-checkbox", type: "checkbox" }),
    fx.h("a", { class: "tag", href: "#task" }, "#task"),
    body,
  );
  const root = fx.h("div", {}, fx.h("ul", {}, li));
  return { root, li };
}

function sectionCtx(info) {
  return { sourcePath: "a.md", getSectionInfo: () => info };
}

const DT1_LINE = "- [ ] #task Buy milk [created_at:: 2026-10-07T19:15] [created:: 2026-10-07]";
const DT3_LINE =
  "- [x] #task Call the dentist [closed_at:: 2026-10-07T19:42] [created_at:: 2026-10-07T19:15] [created::2026-10-07] [completion:: 2026-10-07]";
const DT6_LINE =
  "- [ ] #task Call [created_at:: 2026-10-07T09:30] [fresh:: 2026-10-07] [created::2026-10-07]";

function bodyOf(line) {
  return line.slice(line.indexOf("#task") + "#task".length);
}

test("RV1 reading view DT1: confirmed carrier with exact bytes and a 19:15 mark", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { body: bodyOf(DT1_LINE) });
  const info = { text: "# Day\n\n" + DT1_LINE + "\n", lineStart: 2, lineEnd: 2 };
  plugin.renderDateMarksIn(root, sectionCtx(info));
  const carriers = carriersIn(li, fx);
  assert.equal(carriers.length, 1);
  const carrier = carriers[0];
  assert.equal(carrier.getAttribute("data-key"), "created_at");
  assert.equal(carrier.getAttribute("data-minute"), "2026-10-07T19:15");
  assert.equal(carrier.getAttribute("data-valid"), "true");
  assert.equal(carrier.getAttribute("aria-hidden"), "true");
  // The carrier keeps the companion's exact bytes plus its leading space.
  assert.equal(carrier.textContent, " [created_at:: 2026-10-07T19:15]");
  // Dataview re-scans the row's HTML: neither an attribute nor the
  // carrier's split text may hold `::`, so the carrier is never pilled.
  assert.ok(!htmlOf(li).includes("::"), htmlOf(li));
  assert.equal(carrier.querySelectorAll(".bob-date-instant-sep").length, 1);
  const [mark] = marksIn(li, fx, "created");
  assert.equal(labelOf(mark), "19:15");
  assert.equal(mark.getAttribute("data-time"), "19:15");
  assert.equal(mark.getAttribute("data-rendered"), "true");
  assert.equal(mark.getAttribute("tabindex"), "0");
  assert.equal(mark.getAttribute("aria-label"), "Created Wed, Oct 7 at 19:15 · today");
  // One gap stays between the text and the mark once the carrier hides.
  const pieces = li.childNodes.slice(2).map((node) =>
    node.nodeType === 3 ? node.nodeValue : node.classList.contains("bob-date-instant") ? "<carrier>" : "<mark>",
  );
  assert.deepEqual(pieces, [" Buy milk", "<carrier>", " ", "<mark>"]);
});

test("RV1 a second pass adds nothing", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { body: bodyOf(DT1_LINE) });
  const ctx = sectionCtx({ text: DT1_LINE, lineStart: 0, lineEnd: 0 });
  plugin.renderDateMarksIn(root, ctx);
  const before = fx.descendants(li).length;
  plugin.renderDateMarksIn(root, ctx);
  assert.equal(fx.descendants(li).length, before);
  assert.equal(carriersIn(li, fx).length, 1);
  assert.equal(marksIn(li, fx).length, 1);
});

test("RV3 reading view DT3: both carriers hide; completion carries the lead", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { status: "x", body: bodyOf(DT3_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT3_LINE, lineStart: 0, lineEnd: 0 }));
  const carriers = carriersIn(li, fx);
  assert.deepEqual(
    carriers.map((node) => [node.getAttribute("data-key"), node.getAttribute("data-valid")]),
    [
      ["closed_at", "true"],
      ["created_at", "true"],
    ],
  );
  const [created] = marksIn(li, fx, "created");
  assert.equal(labelOf(created), "19:15");
  const [done] = marksIn(li, fx, "completion");
  assert.equal(labelOf(done), "19:42");
  assert.equal(done.getAttribute("data-lead"), "27m");
  assert.equal(
    done.getAttribute("aria-label"),
    "Done Wed, Oct 7 at 19:42 · today\n27m after it was created",
  );
});

test("RV1 reading view DT6 stale-host order: separated companion still folds", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { body: bodyOf(DT6_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT6_LINE, lineStart: 0, lineEnd: 0 }));
  const [carrier] = carriersIn(li, fx);
  assert.equal(carrier.getAttribute("data-valid"), "true");
  assert.equal(carrier.textContent, " [created_at:: 2026-10-07T09:30]");
  assert.equal(labelOf(marksIn(li, fx, "created")[0]), "09:30");
  // The fresh field is untouched by the date-mark pass.
  assert.ok(li.textContent.includes("[fresh:: 2026-10-07]"));
});

test("RV2 no section info or a status mismatch writes no minute", () => {
  for (const scenario of ["no-info", "mismatch", "no-line"]) {
    const fx = fakeDom();
    const plugin = pluginWithToday();
    const { root, li } = readingRow(fx, {
      status: scenario === "mismatch" ? "x" : "",
      dataLine: scenario === "no-line" ? 5 : 0,
      body: bodyOf(DT1_LINE),
    });
    const info = scenario === "no-info" ? null : { text: DT1_LINE, lineStart: 0, lineEnd: 0 };
    plugin.renderDateMarksIn(root, sectionCtx(info));
    assert.equal(carriersIn(li, fx).length, 0, scenario);
    const [mark] = marksIn(li, fx, "created");
    assert.equal(labelOf(mark), "today", scenario);
    assert.equal(mark.getAttribute("data-time"), null, scenario);
    assert.equal(mark.getAttribute("tabindex"), null, scenario);
    assert.ok(li.textContent.includes("[created_at:: 2026-10-07T19:15]"), scenario);
  }
});

test("RV2 an invalid companion (DN10 mismatch) stays as written", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const line = "- [ ] #task A [created_at:: 2026-10-06T19:15] [created::2026-10-07]";
  const { root, li } = readingRow(fx, { body: bodyOf(line) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: line, lineStart: 0, lineEnd: 0 }));
  assert.equal(carriersIn(li, fx).length, 0);
  assert.equal(labelOf(marksIn(li, fx, "created")[0]), "today");
});

test("RV2 a plain bullet and connected text outside a list are untouched", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const bullet = fx.h("li", {}, "Idea [created_at:: 2026-10-07T19:15] [created:: 2026-10-07]");
  const para = fx.h("p", {}, "Note [created_at:: 2026-10-07T19:15]");
  const root = fx.h("div", {}, fx.h("ul", {}, bullet), para);
  root.isConnected = true;
  plugin.renderDateMarksIn(root, sectionCtx({ text: "x", lineStart: 0, lineEnd: 0 }));
  assert.equal(carriersIn(bullet, fx).length, 0);
  assert.equal(labelOf(marksIn(bullet, fx, "created")[0]), "today");
  assert.equal(carriersIn(para, fx).length, 0);
  assert.equal(para.textContent, "Note [created_at:: 2026-10-07T19:15]");
});

test("a detached render outside any list (a Tasks description) gets an unconfirmed carrier", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const root = fx.h("div", {}, fx.h("p", {}, "#task Note [created_at:: 2026-10-07T19:15]"));
  root.isConnected = false;
  plugin.renderDateMarksIn(root, { sourcePath: "dash.md", getSectionInfo: () => null });
  const [carrier] = carriersIn(root, fx);
  assert.equal(carrier.getAttribute("data-valid"), null);
  assert.equal(carrier.textContent, " [created_at:: 2026-10-07T19:15]");
});

test("RV toggle off: no carriers and no marks", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  plugin.dateMarksEnabled = false;
  const { root, li } = readingRow(fx, { body: bodyOf(DT1_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT1_LINE, lineStart: 0, lineEnd: 0 }));
  assert.equal(carriersIn(li, fx).length, 0);
  assert.equal(marksIn(li, fx).length, 0);
});

test("legacy rows never reach the resolver and render as before", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const line = "- [x] #task Report [created::2026-10-05] [completion:: 2026-10-07]";
  const { root, li } = readingRow(fx, { status: "x", body: bodyOf(line) });
  const calls = dateMarkInstantResolverCalls();
  plugin.renderDateMarksIn(root, sectionCtx({ text: line, lineStart: 0, lineEnd: 0 }));
  assert.equal(dateMarkInstantResolverCalls(), calls);
  const marks = marksIn(li, fx);
  assert.deepEqual(marks.map(labelOf), ["Oct 5", "today"]);
  for (const mark of marks) {
    assert.equal(mark.getAttribute("data-time"), null);
    assert.equal(mark.getAttribute("tabindex"), null);
  }
});

// --- Tasks results ---------------------------------------------------------

// One Tasks row: li.plugin-tasks-list-item > span.tasks-list-text >
// span.task-description > span (the description render root), then one
// span per component (`[cls, innerText, attrs]`). The description is
// rendered through `renderDateMarksIn` (order 50), then the row completes.
function tasksRow(fx, plugin, { status = "", description, components = [], descriptionNodes }) {
  const root = fx.h("span", {});
  if (descriptionNodes) {
    for (const node of descriptionNodes) {
      root.appendChild(node);
    }
  } else {
    root.appendChild(fx.h("a", { class: "tag", href: "#task" }, "#task"));
    root.appendChild(fx.text(description));
  }
  const body = fx.h("span", { class: "tasks-list-text" }, fx.h("span", { class: "task-description" }, root));
  for (const [cls, inner, attrs] of components) {
    body.appendChild(fx.h("span", Object.assign({ class: cls }, attrs || {}), fx.h("span", {}, inner)));
  }
  const li = fx.h("li", { class: "task-list-item plugin-tasks-list-item" }, body);
  plugin.renderDateMarksIn(root, { sourcePath: "dash.md", getSectionInfo: () => null });
  li.setAttribute("data-task", status);
  return { li, root, body };
}

function hostOf(row, cls) {
  return row.body.childNodes.find((node) => node.classList.contains(cls));
}

test("T10 a valid created_at hides and the .task-created mark reads 19:15", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕ 2026-10-07", { "data-task-created": "today" }]],
  });
  const [carrier] = carriersIn(row.root, fx);
  assert.equal(carrier.getAttribute("data-valid"), null, "unconfirmed before the frame pass");
  assert.equal(carrier.textContent, " [created_at:: 2026-10-07T19:15]");
  assert.ok(!htmlOf(row.root).includes("::"), "Dataview never pills the carrier");
  assert.equal(plugin.decorateTasksResultDates(row.li, TODAY), 1);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), "true");
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("aria-hidden"), "true");
  const host = hostOf(row, "task-created");
  const [mark] = marksIn(host, fx);
  assert.equal(mark.parentNode, host, "the click still bubbles to Tasks' span");
  assert.equal(labelOf(mark), "19:15");
  assert.equal(mark.getAttribute("data-time"), "19:15");
  assert.equal(mark.getAttribute("data-host"), "tasks");
  assert.equal(mark.getAttribute("tabindex"), "0");
  assert.equal(mark.getAttribute("aria-label"), "Created Wed, Oct 7 at 19:15 · today");
  // A second pass adds nothing.
  const count = fx.descendants(row.li).length;
  assert.equal(plugin.decorateTasksResultDates(row.li, TODAY), 0);
  assert.equal(fx.descendants(row.li).length, count);
});

test("T10 through the frame scheduler", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const frames = [];
  plugin.dateMarksRequestFrame = (cb) => frames.push(cb);
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  while (frames.length > 0) {
    frames.shift()();
  }
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), "true");
  assert.equal(labelOf(marksIn(hostOf(row, "task-created"), fx)[0]), "19:15");
});

test("T11 short mode: the carrier hides and the glyph never shows a minute", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕", { "data-task-created": "today" }]],
  });
  assert.equal(plugin.decorateTasksResultDates(row.li, TODAY), 0);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), "true");
  const host = hostOf(row, "task-created");
  assert.equal(marksIn(host, fx).length, 0);
  assert.equal(host.getAttribute("data-bob-date-mark"), null);
  assert.equal(host.textContent, " ➕");
});

test("T13 short mode: a bucket mismatch keeps the carrier visible", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-06T19:15]",
    components: [["task-created", " ➕", { "data-task-created": "today" }]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), null);
  // `past-far` accepts any date beyond seven days back.
  const far = tasksRow(fx, plugin, {
    description: " Old [created_at:: 2026-09-01T08:00]",
    components: [["task-created", " ➕", { "data-task-created": "past-far" }]],
  });
  plugin.decorateTasksResultDates(far.li, TODAY);
  assert.equal(carriersIn(far.root, fx)[0].getAttribute("data-valid"), "true");
});

test("T12 a mismatch keeps the carrier visible and the mark reads today", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-06T19:15]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  const [carrier] = carriersIn(row.root, fx);
  assert.equal(carrier.getAttribute("data-valid"), null);
  assert.equal(carrier.getAttribute("aria-hidden"), null);
  const [mark] = marksIn(hostOf(row, "task-created"), fx);
  assert.equal(labelOf(mark), "today");
  assert.equal(mark.getAttribute("data-time"), null);
});

test("T14 a hidden partner component leaves the carrier visible", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-scheduled", " ⏳ 2026-10-09"]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), null);
});

test("T15 a done row: closed_at and created_at hide; done reads 19:42 with the lead", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    status: "x",
    description:
      " Call the dentist [closed_at:: 2026-10-07T19:42] [created_at:: 2026-10-07T19:15]",
    components: [
      ["task-created", " ➕ 2026-10-07"],
      ["task-done", " ✅ 2026-10-07"],
    ],
  });
  assert.equal(plugin.decorateTasksResultDates(row.li, TODAY), 2);
  assert.deepEqual(
    carriersIn(row.root, fx).map((node) => node.getAttribute("data-valid")),
    ["true", "true"],
  );
  assert.equal(labelOf(marksIn(hostOf(row, "task-created"), fx)[0]), "19:15");
  const [done] = marksIn(hostOf(row, "task-done"), fx);
  assert.equal(labelOf(done), "19:42");
  assert.equal(done.getAttribute("data-lead"), "27m");
  assert.equal(
    done.getAttribute("aria-label"),
    "Done Wed, Oct 7 at 19:42 · today\n27m after it was created",
  );
});

test("T16 a stale-host row (companion before a fresh mark) still confirms", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const fresh = fx.h("span", { class: "bob-fresh-mark", role: "img" }, "today");
  const row = tasksRow(fx, plugin, {
    descriptionNodes: [
      fx.h("a", { class: "tag", href: "#task" }, "#task"),
      fx.text(" Call [created_at:: 2026-10-07T09:30] "),
      fresh,
    ],
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), "true");
  assert.equal(labelOf(marksIn(hostOf(row, "task-created"), fx)[0]), "09:30");
});

test("T17 recurring rows: created_at stays visible; closed_at on a closed occurrence hides", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const open = tasksRow(fx, plugin, {
    description: " Water [created_at:: 2026-10-07T09:00]",
    components: [
      ["task-recurring", " 🔁 every day"],
      ["task-created", " ➕ 2026-10-07"],
    ],
  });
  plugin.decorateTasksResultDates(open.li, TODAY);
  assert.equal(carriersIn(open.root, fx)[0].getAttribute("data-valid"), null);
  assert.equal(labelOf(marksIn(hostOf(open, "task-created"), fx)[0]), "today");
  const closed = tasksRow(fx, plugin, {
    status: "x",
    description: " Water [closed_at:: 2026-10-07T10:00]",
    components: [
      ["task-recurring", " 🔁 every day"],
      ["task-created", " ➕ 2026-10-01"],
      ["task-done", " ✅ 2026-10-07"],
    ],
  });
  plugin.decorateTasksResultDates(closed.li, TODAY);
  assert.equal(carriersIn(closed.root, fx)[0].getAttribute("data-valid"), "true");
  assert.equal(labelOf(marksIn(hostOf(closed, "task-done"), fx)[0]), "10:00");
  assert.equal(labelOf(marksIn(hostOf(closed, "task-created"), fx)[0]), "Oct 1");
});

test("T18 a closed_at on an open row stays visible", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " A [closed_at:: 2026-10-07T10:00]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  assert.equal(carriersIn(row.root, fx)[0].getAttribute("data-valid"), null);
});

test("Tasks rows: a child row never borrows its parent's minute", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const parent = tasksRow(fx, plugin, {
    description: " Parent [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  const childHost = fx.h("span", { class: "task-created" }, fx.h("span", {}, " ➕ 2026-10-07"));
  const child = fx.h(
    "li",
    { class: "task-list-item plugin-tasks-list-item", "data-task": "" },
    fx.h("span", { class: "tasks-list-text" }, fx.h("span", { class: "task-description" }, "Child"), childHost),
  );
  parent.li.appendChild(fx.h("ul", {}, child));
  plugin.decorateTasksResultDates(parent.li, TODAY);
  assert.equal(labelOf(marksIn(hostOf(parent, "task-created"), fx)[0]), "19:15");
  assert.equal(labelOf(marksIn(childHost, fx)[0]), "today");
});

test("Tasks rows: a Dataview-pilled carrier and a repeat pill read from the DOM", () => {
  const fx = fakeDom();
  // Dataview rebuilt the carrier from innerHTML and pilled its content.
  const carrier = fx.h(
    "span",
    { class: "bob-date-instant", "data-key": "created_at", "data-minute": "2026-10-07T19:15" },
    " ",
    fx.h(
      "span",
      { class: "dataview inline-field" },
      fx.h("span", { class: "dataview inline-field-key", "data-dv-key": "created_at" }, "created_at"),
      fx.h("span", { class: "dataview inline-field-value" }, "2026-10-07T19:15"),
    ),
  );
  const repeatPill = fx.h(
    "span",
    { class: "dataview inline-field" },
    fx.h("span", { class: "dataview inline-field-standalone-value", "data-dv-key": "repeat" }, "every day"),
  );
  const description = fx.h(
    "span",
    { class: "task-description" },
    fx.h("span", {}, fx.h("a", { class: "tag" }, "#task"), " A ", fx.h("code", {}, "[created:: 2026-10-01]"), " B", carrier),
  );
  assert.equal(
    tasksDateMarkDescriptionSource(description),
    "#task A `[created:: 2026-10-01]` B [created_at:: 2026-10-07T19:15]",
  );
  const body = fx.h("span", { class: "tasks-list-text" }, description, fx.h("span", { class: "task-created" }, fx.h("span", {}, " ➕ 2026-10-07")));
  const li = fx.h("li", { class: "plugin-tasks-list-item", "data-task": "" }, body);
  // Inline code is masked, so the code `created` is no duplicate.
  const options = tasksDateMarkRowInstants(li, TODAY);
  assert.equal(options.size, 1);
  assert.equal(carrier.getAttribute("data-valid"), "true");
  // A repeat pill makes the line recurring: created_at is rejected.
  description.firstChild.appendChild(repeatPill);
  carrier.removeAttribute("data-valid");
  assert.equal(tasksDateMarkRowInstants(li, TODAY).size, 0);
  assert.equal(carrier.getAttribute("data-valid"), null);
});

test("Tasks rows without carriers never reach the resolver", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [fresh:: 2026-10-07]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  const calls = dateMarkInstantResolverCalls();
  assert.equal(tasksDateMarkRowInstants(row.li, TODAY), null);
  assert.equal(plugin.decorateTasksResultDates(row.li, TODAY), 1);
  assert.equal(dateMarkInstantResolverCalls(), calls);
  assert.equal(labelOf(marksIn(hostOf(row, "task-created"), fx)[0]), "today");
});

test("Tasks toggle off: no carriers and nothing scheduled", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  plugin.dateMarksEnabled = false;
  const frames = [];
  plugin.dateMarksRequestFrame = (cb) => frames.push(cb);
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  assert.equal(carriersIn(row.root, fx).length, 0);
  assert.equal(frames.length, 0);
});

// --- Grammar and buckets ---------------------------------------------------

test("carrier grammar: canonical companions with strict minutes only", () => {
  const fields = dateMarkInstantFieldsInText(
    "a   [created_at:: 2026-10-07T19:15] (closed_at::2026-10-07T20:00 ) [created_at:: 2026-10-07 19:15] [closed_at:: 2026-10-07T20:00) [Created_at:: 2026-10-07T19:15]",
  );
  assert.deepEqual(
    fields.map((field) => [field.key, field.minute, field.runStart, field.fieldStart]),
    [
      ["created_at", "2026-10-07T19:15", 1, 4],
      ["closed_at", "2026-10-07T20:00", 35, 36],
    ],
  );
  const calls = dateMarkInstantResolverCalls();
  assert.deepEqual(dateMarkInstantFieldsInText("no companion [created:: 2026-10-07]"), []);
  assert.equal(dateMarkInstantResolverCalls(), calls);
});

test("Tasks relative buckets match Tasks' own attribute values", () => {
  const cases = [
    ["2026-10-07", "today"],
    ["2026-10-06", "past-1d"],
    ["2026-09-30", "past-7d"],
    ["2026-09-29", "past-far"],
    ["2026-10-10", "future-3d"],
    ["2026-10-15", "future-far"],
  ];
  for (const [date, bucket] of cases) {
    assert.equal(dateMarkDayBucket(date, TODAY), bucket, date);
    assert.equal(dateMarkBucketAccepts(bucket, date, TODAY), true, date);
  }
  assert.equal(dateMarkBucketAccepts("today", "2026-10-06", TODAY), false);
  assert.equal(dateMarkBucketAccepts(null, "2026-10-07", TODAY), false);
});

// --- Rollover --------------------------------------------------------------

function withDocument(nodes, fx, fn) {
  const saved = global.document;
  global.document = {
    querySelectorAll: (selector) =>
      selector === '.bob-date-mark[data-rendered="true"]' ? nodes : [],
    createTextNode: (value) => fx.doc.createTextNode(value),
  };
  try {
    return fn();
  } finally {
    if (saved === undefined) {
      delete global.document;
    } else {
      global.document = saved;
    }
  }
}

test("RO3 a rendered DT1 minute mark relabels to yesterday and keeps data-time", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { body: bodyOf(DT1_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT1_LINE, lineStart: 0, lineEnd: 0 }));
  const [mark] = marksIn(li, fx, "created");
  withDocument([mark], fx, () => {
    assert.equal(plugin.relabelRenderedDateMarks("2026-10-08"), 1);
  });
  assert.equal(labelOf(mark), "yesterday");
  assert.equal(mark.getAttribute("aria-label"), "Created Wed, Oct 7 at 19:15 · yesterday");
  assert.equal(mark.getAttribute("data-time"), "19:15");
  assert.equal(mark.getAttribute("data-when"), "past");
});

test("RO4 a close mark keeps its lead line across midnight", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { status: "x", body: bodyOf(DT3_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT3_LINE, lineStart: 0, lineEnd: 0 }));
  const [done] = marksIn(li, fx, "completion");
  withDocument([done], fx, () => plugin.relabelRenderedDateMarks("2026-10-08"));
  assert.equal(labelOf(done), "yesterday");
  assert.equal(
    done.getAttribute("aria-label"),
    "Done Wed, Oct 7 at 19:42 · yesterday\n27m after it was created",
  );
  assert.equal(done.getAttribute("data-lead"), "27m");
});

test("RO5 a Tasks-host minute mark relabels the same way", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const row = tasksRow(fx, plugin, {
    description: " Buy milk [created_at:: 2026-10-07T19:15]",
    components: [["task-created", " ➕ 2026-10-07"]],
  });
  plugin.decorateTasksResultDates(row.li, TODAY);
  const [mark] = marksIn(hostOf(row, "task-created"), fx);
  withDocument([mark], fx, () => plugin.relabelRenderedDateMarks("2026-10-08"));
  assert.equal(labelOf(mark), "yesterday");
  assert.equal(mark.getAttribute("aria-label"), "Created Wed, Oct 7 at 19:15 \u00b7 yesterday");
  assert.equal(mark.getAttribute("data-time"), "19:15");
  assert.equal(mark.getAttribute("data-host"), "tasks");
});

// --- Keyboard and touch inspection ------------------------------------------

function renderedMinuteMark(fx) {
  const plugin = pluginWithToday();
  const { root, li } = readingRow(fx, { body: bodyOf(DT1_LINE) });
  plugin.renderDateMarksIn(root, sectionCtx({ text: DT1_LINE, lineStart: 0, lineEnd: 0 }));
  return { plugin, mark: marksIn(li, fx, "created")[0] };
}

function fakeEvent(type, target, pointerType) {
  const event = { type, target, pointerType, prevented: false };
  event.preventDefault = () => {
    event.prevented = true;
  };
  return event;
}

test("AX1 focus or a touch tap shows the minute mark's tooltip", () => {
  const fx = fakeDom();
  const { plugin, mark } = renderedMinuteMark(fx);
  const shown = [];
  plugin.dateMarkTooltipApi = () => ({
    display: (el, text, options) => shown.push({ el, text, options }),
  });
  const focus = fakeEvent("focusin", mark);
  assert.equal(plugin.dateMarkInspect(focus), true);
  const tap = fakeEvent("pointerup", mark.querySelector(".bob-date-mark-label"), "touch");
  assert.equal(plugin.dateMarkInspect(tap), true);
  assert.equal(shown.length, 2);
  for (const call of shown) {
    assert.equal(call.el, mark);
    assert.equal(call.text, "Created Wed, Oct 7 at 19:15 · today");
    assert.deepEqual(call.options, { placement: "top" });
  }
  // Never prevents default, so Tasks' click still opens its date editor.
  assert.equal(focus.prevented, false);
  assert.equal(tap.prevented, false);
  // A mouse pointerup, a mark without a minute, and marks off show nothing.
  assert.equal(plugin.dateMarkInspect(fakeEvent("pointerup", mark, "mouse")), false);
  const plain = fx.h("span", { class: "bob-date-mark", "data-rendered": "true", "aria-label": "x" });
  assert.equal(plugin.dateMarkInspect(fakeEvent("focusin", plain)), false);
  const live = fx.h("span", { class: "bob-date-mark", "data-time": "19:15", "aria-label": "x" });
  assert.equal(dateMarkInspectTarget(live), null, "Live Preview widgets keep the caret reveal");
  plugin.dateMarksEnabled = false;
  assert.equal(plugin.dateMarkInspect(fakeEvent("focusin", mark)), false);
  assert.equal(shown.length, 2);
});

test("AX1 falls back to setTooltip, then to focusable named marks", () => {
  const fx = fakeDom();
  const { plugin, mark } = renderedMinuteMark(fx);
  const set = [];
  plugin.dateMarkTooltipApi = () => ({ display: null, set: (el, text) => set.push(text) });
  assert.equal(plugin.dateMarkInspect(fakeEvent("focusin", mark)), true);
  assert.deepEqual(set, ["Created Wed, Oct 7 at 19:15 · today"]);
  plugin.dateMarkTooltipApi = () => ({ display: null, set: null });
  assert.equal(plugin.dateMarkInspect(fakeEvent("focusin", mark)), false);
  assert.equal(mark.getAttribute("tabindex"), "0");
  assert.ok(mark.getAttribute("aria-label"));
});

test("AX1 one delegated listener pair per document, popouts included", () => {
  const listeners = [];
  const plugin = pluginWithToday(TODAY, (name, handler) => {
    listeners.push({ name, handler });
    return { name };
  });
  const popoutDoc = { body: { classList: { add() {}, remove() {} } } };
  plugin.markGatePopoutDocument = () => popoutDoc;
  const saved = global.document;
  const mainDoc = { body: {} };
  global.document = mainDoc;
  try {
    plugin.setupDateMarkInspection();
    plugin.setupDateMarkInspection();
  } finally {
    if (saved === undefined) {
      delete global.document;
    } else {
      global.document = saved;
    }
  }
  const types = (target) =>
    (plugin.domEvents || []).filter((entry) => entry.target === target).map((entry) => entry.type);
  assert.deepEqual(types(mainDoc), ["focusin", "pointerup"]);
  const windowOpen = listeners.find((entry) => entry.name === "window-open");
  assert.ok(windowOpen, "popouts register as they open");
  windowOpen.handler({}, {});
  windowOpen.handler({}, {});
  assert.deepEqual(types(popoutDoc), ["focusin", "pointerup"]);
});

// --- styles.css contract -----------------------------------------------------

test("styles.css hides only confirmed carriers, only while marks are on", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const rule = /body\.bob-date-marks \.bob-date-instant\[data-valid="true"\] \{([^}]*)\}/.exec(css);
  assert.ok(rule, "confirmed-carrier rule exists");
  assert.match(rule[1], /clip-path: inset\(50%\)/);
  assert.doesNotMatch(rule[1], /display:\s*none/);
  assert.doesNotMatch(css, /(^|[^:])\.bob-date-instant(?!\[data-valid="true"\])[^{]*\{[^}]*display:\s*none/m);
  assert.match(css, /\.bob-date-mark\[data-time\]\[tabindex\]:focus-visible/);
});
