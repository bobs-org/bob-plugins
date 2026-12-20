// Tests for bob-ledger-tools task tag marks (task-tag-marks).
// Covers the boundary token parser, the task-line gate, the tooltip,
// the element builder, the Live Preview decoration (inclusive reveal,
// code exclusion), the rendered-view post-processor (TR vectors), the
// session toggle, onload wiring, and the styles.css contract. The
// `docs/task-tag-marks.md` display contract in bob-cli is
// authoritative; TT/TR vectors below are that contract's conformance
// vectors verbatim (tasks_results = hide).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _taskTagField: "info" };
const editorLivePreviewField = { _taskTagField: "live" };

let capturedMarkClass = null;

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
  none: { _decorationNone: true, adds: [] },
  replace: (spec) => ({ _decorationReplace: true, ...spec }),
  line: (spec) => ({ _decorationLine: true, ...spec }),
};

const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => {
      const effect = { value, _effectType: type };
      effect.is = (other) => other === type;
      return effect;
    };
    return type;
  },
};

const StubViewPlugin = {
  fromClass(cls, options) {
    capturedMarkClass = cls;
    return { _viewPlugin: true, cls, options };
  },
};

function stubSyntaxTree(state) {
  const tag = state && state._treeTag;
  if (tag === "codeblock") {
    return {
      resolveInner: () => ({ name: "HyperMD-codeblock", parent: null }),
    };
  }
  if (tag === "inline") {
    return {
      resolveInner: () => ({
        name: "inline-code",
        parent: { name: "Document", parent: null },
      }),
    };
  }
  return { resolveInner: () => null };
}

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

  registerMarkdownPostProcessor(handler, sortOrder) {
    this.postProcessors = this.postProcessors || [];
    this.postProcessors.push({ handler, sortOrder });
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

function installStubs(isDesktopApp = true) {
  const originalLoad = Module._load;
  Module._load = function loadWithTaskTagStubs(request) {
    if (request === "obsidian") {
      return {
        MarkdownView: TestMarkdownView,
        Notice: TestNotice,
        Platform: { isDesktopApp },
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
        ViewPlugin: StubViewPlugin,
        Decoration: StubDecoration,
        WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") {
      return { syntaxTree: stubSyntaxTree };
    }
    return originalLoad.call(this, request, ...Array.prototype.slice.call(arguments, 1));
  };
  return originalLoad;
}

const MAIN_PATH = require.resolve("../plugins/bob-ledger-tools/main.js");

function loadPluginModule(isDesktopApp = true) {
  const originalLoad = installStubs(isDesktopApp);
  try {
    delete require.cache[MAIN_PATH];
    return require(MAIN_PATH);
  } finally {
    Module._load = originalLoad;
  }
}

const LedgerToolsPlugin = loadPluginModule(true);
const { helpers } = LedgerToolsPlugin;

const {
  TASK_TAG_MARK_TEXT,
  TASK_TAG_MARK_TOOLTIP,
  REF_TASK_TAG_TEXT,
  REF_TASK_MARK_TOOLTIP,
  REF_TASK_MARK_LABEL,
  REF_TASK_MARK_CLASS,
  REF_TASK_HIDDEN_CLASS,
  PRJ_TASK_TAG_TEXT,
  PRJ_TASK_MARK_TOOLTIP,
  PRJ_TASK_MARK_LABEL,
  PRJ_TASK_MARK_CLASS,
  PRJ_TASK_HIDDEN_CLASS,
  HIDE_TAG_TEXT,
  HIDE_TAG_MARK_TOOLTIP,
  HIDE_TAG_MARK_LABEL,
  HIDE_TAG_MARK_CLASS,
  prjTaskPairEnd,
  hideTagTokenRanges,
  isPrjTagAnchor,
  isHideTagAnchor,
  prjTaskPairAnchor,
  hideTagMarkElementEligible,
  annotatePrjTaskMark,
  annotateHideTagMark,
  stripPrjTaskHidden,
  CHECKLIST_TASK_MARK_CLASSES,
  CHECKLIST_TASK_MARK_LABELS,
  CHECKLIST_TASK_MARK_TOOLTIPS,
  CHECKLIST_TASK_HIDDEN_CLASS,
  CHECKLIST_STAGE_LABEL_CLASS,
  checklistStageLabelForLine,
  checklistStageLabelTooltip,
  checklistStageLabelAria,
  checklistStageOrderLine,
  checklistStageAnchorForRun,
  checklistStageLabelElement,
  refTaskPairEnd,
  taskTagMarkTokenRanges,
  taskTagMarkRanges,
  TASK_REQ_MAX_DEPTH,
  TASK_REQ_TEACHING_COPY,
  taskReqForest,
  taskDrawerForest,
  taskDrawerForestForDoc,
  taskDrawerFencedLines,
  TASK_DRAWER_MARK_ATTRS,
  checklistTagTokens,
  checklistKindForText,
  checklistTagConflict,
  checklistTaskRunEnd,
  checklistTaskRunAnchors,
  annotateChecklistTaskMark,
  stripChecklistTaskHidden,
  taskTagMarkElementEligible,
  isRefTaskTagAnchor,
  refTaskPairAnchor,
  annotateTaskTagMark,
  annotateRefTaskMark,
  stripTaskTagMark,
  stripRefTaskHidden,
  buildTaskTagMarkElement,
  ensureTaskTagMarksRefresh,
  todayMarkInsertOffset,
  priorityMarkSource,
  dateMarkSources,
} = helpers;

const TOOLTIP = "#task \u00b7 tracked task\nCtrl+Shift+] to demote to a bullet";
const REF_TOOLTIP =
  "#task #ref \u00b7 reference reading task \u00b7 \u2318\u21b5 Highlights";
const REF_LABEL = "Reference reading task";

function rangeList(ranges) {
  return ranges.map((range) => [range.from, range.to]);
}

test("TT vectors verbatim: task-line gate plus boundary tokens", () => {
  assert.equal(TASK_TAG_MARK_TEXT, "#task");
  assert.equal(TASK_TAG_MARK_TOOLTIP, TOOLTIP);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task Buy milk")), [[6, 11]]);
  assert.deepEqual(
    rangeList(taskTagMarkRanges("- [x] #task Report [completion:: 2026-10-05]")),
    [[6, 11]],
  );
  assert.deepEqual(
    rangeList(taskTagMarkRanges("- [?] #task #gtd #context/home Check weather")),
    [[6, 11]],
  );
  assert.deepEqual(rangeList(taskTagMarkRanges("> - [ ] #task Quoted")), [[8, 13]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("1. [ ] #task Numbered")), [[7, 12]]);
  assert.deepEqual(
    rangeList(taskTagMarkRanges("- [x] (1645-1710) #task #sase Research")),
    [[18, 23]],
  );
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] Pack charger")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- #task Launch epic!")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #tasks a")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task/sub a")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #Task a")), []);
  assert.deepEqual(
    rangeList(taskTagMarkRanges("- [ ] Note `the #task tag` here")),
    [[16, 21]],
  );
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] foo#task")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task! Ship it")), [[6, 11]]);
  assert.deepEqual(
    rangeList(taskTagMarkRanges("- [ ] #task  [created::2026-10-07]")),
    [[6, 11]],
  );
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task A #task B")), [
    [6, 11],
    [14, 19],
  ]);
  assert.deepEqual(
    rangeList(
      taskTagMarkRanges("- [ ] #task A [priority:: high] [created:: 2026-10-07]"),
    ),
    [[6, 11]],
  );
  assert.deepEqual(rangeList(taskTagMarkRanges("Paragraph #task text")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task")), [[6, 11]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] (#task) parens")), []);
});

test("TT13-TT14 cursor reveal is inclusive", () => {
  const line = "- [ ] #task  [created::2026-10-07]";
  assert.deepEqual(rangeList(taskTagMarkRanges(line)), [[6, 11]]);
  const plugin = pluginWithTaskTag();
  const at = (from, to) => makeView({ lines: [line], selection: [{ from, to }] });
  assert.equal(plugin.buildTaskTagMarkDecorations(at(12, 12)).adds.length, 1);
  const milk = "- [ ] #task Buy milk";
  assert.equal(
    plugin.buildTaskTagMarkDecorations(
      makeView({ lines: [milk], selection: [{ from: 5, to: 5 }] }),
    ).adds.length,
    1,
  );
  for (const sel of [
    { from: 6, to: 6 },
    { from: 11, to: 11 },
    { from: 0, to: 20 },
  ]) {
    assert.equal(
      plugin.buildTaskTagMarkDecorations(makeView({ lines: [milk], selection: [sel] }))
        .adds.length,
      0,
      JSON.stringify(sel),
    );
  }
});

test("TT16 coexistence: task tag range is disjoint from priority and date marks", () => {
  const line = "- [ ] #task A [priority:: high] [created:: 2026-10-07]";
  const taskRanges = taskTagMarkRanges(line);
  assert.deepEqual(rangeList(taskRanges), [[6, 11]]);
  const priority = priorityMarkSource(line);
  assert.ok(priority);
  assert.ok(priority.fieldStart >= 11);
  const dates = dateMarkSources(line);
  assert.ok(dates.length >= 1);
  for (const date of dates) {
    assert.ok(date.fieldStart >= 11);
    assert.ok(taskRanges[0].to <= date.fieldStart);
  }
  assert.ok(taskRanges[0].to <= priority.fieldStart);
});

test("tooltip is exact and never contains a double colon", () => {
  assert.equal(TASK_TAG_MARK_TOOLTIP, TOOLTIP);
  assert.ok(TOOLTIP.indexOf("::") === -1);
  assert.ok(TOOLTIP.indexOf("#task") !== -1);
  assert.ok(TOOLTIP.indexOf("Ctrl+Shift+]") !== -1);
  assert.equal(taskTagMarkTokenRanges(null).length, 0);
  assert.equal(taskTagMarkRanges(null).length, 0);
  assert.equal(taskTagMarkRanges("").length, 0);
});

function fakeElementDoc() {
  function el(tag) {
    return {
      tagName: tag,
      attrs: {},
      children: [],
      handlers: {},
      setAttribute(name, value) {
        this.attrs[name] = String(value);
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      addEventListener(name, handler) {
        this.handlers[name] = handler;
      },
    };
  }
  return {
    createElement: (tag) => el(tag),
    createElementNS: (ns, tag) => el(tag),
    createTextNode: (value) => ({ text: String(value) }),
  };
}

test("element structure: empty widget span with tooltip attributes", () => {
  const doc = fakeElementDoc();
  const span = buildTaskTagMarkElement(doc);
  assert.ok(span);
  assert.equal(span.attrs.class, "bob-task-tag-mark");
  assert.equal(span.attrs.role, "img");
  assert.equal(span.attrs["aria-label"], TOOLTIP);
  assert.equal(span.attrs["data-tooltip-position"], "top");
  assert.equal(span.children.length, 0);
  assert.equal(buildTaskTagMarkElement(null), null);
  assert.equal(buildTaskTagMarkElement({}), null);
});

function makeDoc(lines) {
  let offset = 0;
  const lineObjs = lines.map((text, index) => {
    const from = offset;
    const to = from + text.length;
    offset = to + 1;
    return { from, to, text, number: index + 1 };
  });
  return {
    length: Math.max(0, offset - 1),
    lines: lineObjs.length,
    toString() {
      return lines.join("\n");
    },
    line(number) {
      return lineObjs[Math.max(0, Math.min(lineObjs.length - 1, Number(number) - 1))] || null;
    },
    lineAt(pos) {
      for (const line of lineObjs) {
        if (pos >= line.from && pos <= line.to) {
          return line;
        }
      }
      return lineObjs[lineObjs.length - 1];
    },
  };
}

function makeView({
  lines,
  selection = [],
  live = true,
  path = "a.md",
  treeTag = null,
} = {}) {
  const doc = makeDoc(lines);
  return {
    visibleRanges: [{ from: 0, to: doc.length }],
    state: {
      doc,
      _treeTag: treeTag,
      selection: { ranges: selection },
      field: (field) => {
        if (field === editorLivePreviewField) {
          return live;
        }
        if (field === editorInfoField) {
          return path ? { file: { path } } : null;
        }
        return null;
      },
    },
    posAtDOM: () => 42,
    dispatched: [],
    dispatch(tr) {
      this.dispatched.push(tr);
    },
    focused: false,
    focus() {
      this.focused = true;
    },
  };
}

function makeSurfaceApp({ triggers = [], leaves = null } = {}) {
  return {
    vault: {
      getAbstractFileByPath: () => null,
      cachedRead: () => Promise.resolve(null),
    },
    workspace: {
      on: () => ({}),
      offref: () => {},
      onLayoutReady: () => {},
      getActiveFile: () => null,
      getLeavesOfType: leaves || (() => []),
      trigger: (event) => triggers.push(event),
    },
    metadataCache: {
      on: () => ({}),
      getCache: () => ({}),
      getFirstLinkpathDest: () => null,
    },
    commands: {},
    plugins: { plugins: {} },
  };
}

function pluginWithTaskTag() {
  const plugin = new LedgerToolsPlugin(makeSurfaceApp(), {});
  plugin.taskTagMarksEnabled = true;
  return plugin;
}

test("RQ vectors copied from bob-cli: requirement ownership, depth, and derived state", () => {
  const fixture = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "scripts", "fixtures", "task_reqs", "vectors.json"),
    "utf8",
  ));
  assert.equal(fixture.max_depth, TASK_REQ_MAX_DEPTH);
  for (const example of fixture.cases) {
    const actual = taskReqForest(example.source_lines.join("\n") + "\n");
    const expected = example.expect.nodes || [];
    assert.deepEqual(
      actual.map((row) => ({
        line: row.line,
        depth: row.depth,
        parent: row.parent,
        owner: row.owner,
        mark: row.mark,
        state: row.state,
        text: row.text,
        anchor: row.anchor,
        depth_exceeded: row.depth_exceeded,
        ...(row.excludedBy === null || row.excludedBy === undefined
          ? {}
          : { excluded_by: row.excludedBy }),
        ...(row.excludedBecause === null || row.excludedBecause === undefined
          ? {}
          : { excluded_because: row.excludedBecause }),
      })),
      expected.map((row) => ({
        line: row.line,
        depth: row.depth,
        parent: row.parent,
        owner: row.owner,
        mark: row.mark,
        state: row.state,
        text: row.text,
        anchor: row.anchor,
        depth_exceeded: Boolean(row.depth_exceeded),
        ...(row.excluded_by === undefined ? {} : { excluded_by: row.excluded_by }),
        ...(row.excluded_because === undefined ? {} : { excluded_because: row.excluded_because }),
      })),
      example.id,
    );
  }
});

test("task drawer model uses contextual headers, direct notes, and real owner state", () => {
  const source = [
    "---",
    "- [ ] #task Frontmatter fake",
    "---",
    "- [ ] #task Upgrade Postgres [type:: BUILD]",
    "  - **API Design**",
    "    - Endpoint shape",
    "      - Nested detail",
    "    - Schema",
    "    - [ ] Checkbox requirement",
    "  - **Empty**",
    "    ```",
    "    - fenced fake note",
    "    ```",
    "  - **LINKS**",
    "  - **SCHEDULE LOG**",
    "  - **NOTE:**",
    "    - bold lead detail",
    "- [x] #task Done owner",
    "  - **Same**",
    "    - One note",
    "- [-] #task Cancelled owner",
    "  - **Same**",
    "> - [ ] #task Quoted fake",
    ">   - **Quoted drawer**",
  ].join("\n");
  const rows = taskDrawerForest(source);
  assert.deepEqual(rows.map((row) => ({
    title: row.title,
    key: row.key,
    count: row.count,
    empty: row.empty,
    ownerName: row.ownerName,
    ownerState: row.ownerState,
  })), [
    { title: "API Design", key: "API DESIGN", count: 2, empty: false, ownerName: "Upgrade Postgres", ownerState: "open" },
    { title: "Empty", key: "EMPTY", count: 0, empty: true, ownerName: "Upgrade Postgres", ownerState: "open" },
    { title: "Same", key: "SAME", count: 1, empty: false, ownerName: "Done owner", ownerState: "done" },
    { title: "Same", key: "SAME", count: 0, empty: true, ownerName: "Cancelled owner", ownerState: "cancelled" },
  ]);
  assert.ok(taskDrawerFencedLines(source).size >= 3);
  const doc = makeDoc(source.split("\n"));
  assert.equal(taskDrawerForestForDoc(doc), taskDrawerForestForDoc(doc), "immutable source document identity is memoized");
  assert.notEqual(taskDrawerForestForDoc(doc), taskDrawerForest(source), "each model is source-backed and cached per document");
});

test("task drawer Live Preview marks source rows with owner ink and accessible count labels", () => {
  const source = [
    "- [ ] #task Upgrade Postgres [type:: BUILD]",
    "  - **API Design**",
    "    - Endpoint shape",
  ];
  const plugin = pluginWithTaskTag();
  plugin.taskDrawerMarksActive = true;
  plugin.taskDrawerMarksEnabled = true;
  plugin.taskTagIdentityForLine = (line, path) => {
    assert.equal(line, source[0]);
    assert.equal(path, "project.md");
    return { type: "BUILD", hue: "blue", state: "explicit", inherited: false };
  };
  const built = plugin.buildTaskDrawerDecorations(makeView({ lines: source, path: "project.md" }));
  assert.equal(built.adds.length, 1);
  const attrs = built.adds[0].value.attributes;
  assert.equal(attrs["data-bob-drawer"], "true");
  assert.equal(attrs["data-bob-drawer-key"], "API DESIGN");
  assert.equal(attrs["data-bob-drawer-count"], "1");
  assert.equal(attrs["data-bob-drawer-empty"], "false");
  assert.equal(attrs["data-bob-drawer-owner-state"], "open");
  assert.equal(attrs["data-bob-type-hue"], "blue");
  assert.equal(attrs.title, "Drawer · API Design · 1 note · in Upgrade Postgres");
  assert.equal(attrs["aria-label"], attrs.title);
  assert.equal(plugin.buildTaskDrawerDecorations(makeView({ lines: source, live: false })).adds.length, 0);
  plugin.taskDrawerMarksEnabled = false;
  assert.equal(plugin.buildTaskDrawerDecorations(makeView({ lines: source })).adds.length, 0);
});

test("task drawer Reading view restores labels and owned attributes without adding DOM", () => {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.setAttribute("data-line", "1");
  li.setAttribute("title", "Native title");
  li.setAttribute("aria-label", "Native accessible label");
  li.setAttribute("data-bob-type-hue", "green");
  fx.root.appendChild(li);
  const source = [
    "- [x] #task Upgrade Postgres",
    "  - **Café**",
    "    - One note",
  ].join("\n");
  const plugin = pluginWithTaskTag();
  plugin.taskDrawerMarksActive = true;
  plugin.taskDrawerMarksEnabled = true;
  plugin.taskDrawerRenderedOriginals = new WeakMap();
  plugin.taskDrawerRenderedModels = new WeakMap();
  plugin.taskTagIdentityForLine = () => ({ type: "BUILD", hue: "blue", state: "explicit", inherited: false });
  plugin.renderTaskDrawersIn(fx.root, {
    sourcePath: "project.md",
    getSectionInfo: () => ({ text: source, lineStart: 0, lineEnd: 2 }),
  });
  assert.equal(li.getAttribute("data-bob-drawer"), "true");
  assert.equal(li.getAttribute("data-bob-drawer-key"), "CAFÉ");
  assert.equal(li.getAttribute("data-bob-drawer-count"), "1");
  assert.equal(li.getAttribute("data-bob-drawer-owner-state"), "done");
  assert.equal(li.getAttribute("data-bob-type-hue"), "blue");
  assert.equal(li.getAttribute("title"), "Drawer · Café · 1 note · in Upgrade Postgres");
  assert.equal(li.getAttribute("aria-label"), li.getAttribute("title"));
  assert.equal(fx.root.childNodes.length, 1, "the renderer decorates the existing list item");

  plugin.markGateDocuments = () => [{ querySelectorAll: () => [li] }];
  plugin.taskDrawerRefreshRenderedRows(false);
  for (const name of TASK_DRAWER_MARK_ATTRS.slice(0, 5)) assert.equal(li.getAttribute(name), null, name);
  assert.equal(li.getAttribute("title"), "Native title");
  assert.equal(li.getAttribute("aria-label"), "Native accessible label");
  assert.equal(li.getAttribute("data-bob-type-hue"), "green", "pre-existing type ink is restored");
  assert.equal(fx.root.childNodes.length, 1);

  plugin.taskDrawerRefreshRenderedRows(true);
  assert.equal(li.getAttribute("data-bob-drawer"), "true", "cached source mapping re-applies when enabled");
  plugin.renderTaskDrawersIn(fx.root, null);
  assert.equal(li.getAttribute("data-bob-drawer"), null, "a stale postprocessor context clears owned attrs");
  assert.equal(li.getAttribute("title"), "Native title");
  assert.equal(source, "- [x] #task Upgrade Postgres\n  - **Café**\n    - One note");
});

test("task drawer marks default on and persist their setting without losing plugin data", async () => {
  const plugin = new LedgerToolsPlugin(makeSurfaceApp(), {});
  let saved = null;
  plugin.loadData = async () => ({ notebookChips: false, unrelated: 7 });
  plugin.saveData = async (value) => { saved = value; };
  plugin.markGateDocuments = () => [];
  plugin.refreshTaskTagMarkEditors = () => {};
  plugin.setupTaskDrawerMarks();
  await plugin.loadTaskDrawerMarksSetting();
  assert.equal(plugin.taskDrawerMarksEnabled, true, "missing setting defaults on");
  assert.ok(plugin.commands.some((command) => command.id === "toggle-task-drawer-marks"));
  await plugin.saveTaskDrawerMarksSetting(false);
  assert.equal(plugin.taskDrawerMarksEnabled, false);
  assert.equal(saved.taskDrawerMarks, false);
  assert.equal(saved.notebookChips, false);
  assert.equal(saved.unrelated, 7);
  await plugin.toggleTaskDrawerMarks();
  assert.equal(saved.taskDrawerMarks, true);
  assert.equal(plugin.taskDrawerMarksEnabled, true);
});

test("task drawer styles use a masked tray, source-backed states, and folded counts", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  assert.ok(css.includes("--bob-drawer-glyph-empty"));
  assert.ok(css.includes('data-bob-drawer-owner-state="cancelled"'));
  assert.ok(css.includes(".cm-formatting-list::before"));
  assert.ok(css.includes(".cm-fold-indicator.is-collapsed"));
  assert.ok(css.includes('li[data-bob-drawer="true"].is-collapsed'));
  assert.ok(css.includes("font-variant-numeric: tabular-nums"));
  assert.ok(!css.includes("data-bob-drawer-key.*::before"));
  assert.ok(TASK_DRAWER_MARK_ATTRS.includes("aria-label"));
});

test("requirement Live Preview draws owner ink, state and depth, and reveals its marker", () => {
  const plugin = pluginWithTaskTag();
  const lines = [
    "- [ ] #task Ship the exporter ^export",
    "\t- [ ] Handles supported inputs",
    "\t\t- [ ] Handles Windows files",
  ];
  const built = plugin.buildTaskReqDecorations(makeView({ lines }));
  assert.equal(built.adds.length, 2);
  const attrs = built.adds[0].value.attributes;
  assert.equal(attrs["data-bob-req"], "true");
  assert.equal(attrs["data-bob-req-depth"], "1");
  assert.equal(attrs["data-bob-req-state"], "pending");
  assert.equal(attrs.title, undefined);
  assert.match(attrs["data-bob-req-label"], /Requirement of “Ship the exporter” · Pending/);
  assert.ok(attrs["data-bob-req-label"].includes(TASK_REQ_TEACHING_COPY));
  const inner = plugin.buildTaskReqDecorations(
    makeView({ lines, selection: [{ from: 42, to: 42 }] }),
  );
  assert.equal(inner.adds.length, 1, "caret on the depth-1 marker reveals its raw bytes");
  assert.equal(inner.adds[0].value.attributes["data-bob-req-depth"], "2");
});

test("requirement Reading view annotates existing rows and labels its checkbox", () => {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  li.setAttribute("data-task", ""); // Obsidian Reading view uses empty for an open box.
  li.setAttribute("data-line", "1");
  const input = fx.makeEl("input");
  input.className = "task-list-item-checkbox";
  li.appendChild(input);
  li.querySelector = (selector) => selector.includes("input") ? input : null;
  fx.root.appendChild(li);
  const source = [
    "- [ ] #task Ship the exporter ^export",
    "\t- [ ] Handles supported inputs",
  ].join("\n");
  const plugin = pluginWithTaskTag();
  plugin.taskTagIdentityForLine = (line) => {
    assert.equal(line, "- [ ] #task Ship the exporter ^export");
    return { type: "BUILD", hue: "blue", state: "explicit", inherited: false };
  };
  plugin.setupTaskReqMarks();
  plugin.renderTaskReqsIn(fx.root, {
    sourcePath: "project.md",
    getSectionInfo: () => ({ text: source, lineStart: 0, lineEnd: 1 }),
  });
  assert.equal(li.getAttribute("data-bob-req"), "true");
  assert.equal(li.getAttribute("data-bob-req-depth"), "1");
  assert.equal(li.getAttribute("data-bob-req-state"), "pending");
  assert.equal(li.getAttribute("data-bob-type-hue"), "blue");
  assert.match(input.getAttribute("aria-label"), /Requirement of “Ship the exporter”/);
  assert.equal(input.getAttribute("data-tooltip-position"), "top");
  assert.equal(input.getAttribute("aria-readonly"), "true");
  assert.equal(input.getAttribute("title"), null);
  assert.equal(li.getAttribute("title"), null);
  plugin.markGateDocuments = () => [{ querySelectorAll: () => [li] }];
  plugin.toggleTaskTagMarks();
  for (const name of ["data-bob-req", "data-bob-req-depth", "data-bob-req-state", "data-bob-req-label", "data-bob-req-notice", "data-bob-type-hue"]) {
    assert.equal(li.getAttribute(name), null, name);
  }
  assert.equal(input.getAttribute("aria-label"), null);
  assert.equal(input.getAttribute("aria-readonly"), null);
  assert.equal(plugin.taskReqRenderedOriginals.has(li), false);
  assert.equal(plugin.taskReqRenderedInputOriginals.has(input), false);
  // A note can render for the first time while marks are disabled.
  plugin.taskReqRenderedModels = new WeakMap();
  plugin.renderTaskReqsIn(fx.root, {
    sourcePath: "project.md",
    getSectionInfo: () => ({ text: source, lineStart: 0, lineEnd: 1 }),
  });
  assert.equal(li.getAttribute("data-bob-req"), null);
  plugin.toggleTaskTagMarks();
  assert.equal(li.getAttribute("data-bob-req-state"), "pending");
  assert.equal(input.getAttribute("aria-readonly"), "true");
  assert.equal(fx.root.childNodes.length, 1, "the processor does not create DOM nodes");
});

test("requirement styles use four constant-slot masks, shared ink and accessible states", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  for (const state of ["pending", "met", "dropped", "carried"]) {
    assert.equal(css.split(`--bob-req-glyph-${state}:`).length - 1, 1);
  }
  assert.ok(!css.includes("--bob-req-count"));
  assert.ok(!css.includes("viewBox='0 0 32 16'"));
  assert.ok(css.includes("mask: var(--bob-req-mask) center / contain no-repeat !important"));
  assert.ok(css.includes('input.task-list-item-checkbox:checked::after'));
  assert.ok(css.includes('pointer-events: auto !important'));
  assert.ok(css.includes('[data-bob-req="true"][data-task]'));
  assert.ok(css.includes("forced-color-adjust: none"));
  assert.ok(css.includes("--bob-req-ink: GrayText"));
  assert.ok(css.includes("--checklist-done-decoration: none"));
  assert.ok(css.includes(".bob-req-mark::before"));
  // Requirements use the very same per-hue and state ink declarations as tasks.
  for (const hue of ["blue", "orange", "aqua", "yellow", "magenta", "green", "violet", "red"]) {
    assert.ok(css.includes(`.bob-task-tag-mark[data-bob-type-hue="${hue}"],\nbody.bob-task-tag-marks [data-bob-req="true"][data-bob-type-hue="${hue}"]`));
  }
});

test("requirement ink attributes follow the owner's inherited-type toggle", () => {
  const plugin = pluginWithTaskTag();
  const identity = { type: "BUILD", hue: "blue", state: "inherited", inherited: true };
  plugin.inheritedTaskTypesEnabled = false;
  assert.deepEqual(plugin.taskReqTypeAttrs(identity), {});
  plugin.inheritedTaskTypesEnabled = true;
  assert.equal(plugin.taskReqTypeAttrs(identity)["data-bob-type-hue"], "blue");
  for (const state of ["explicit", "muted", "unconfigured", "repair"]) {
    const typed = { ...identity, state, inherited: false };
    plugin.inheritedTaskTypesEnabled = false;
    assert.equal(plugin.taskReqTypeAttrs(typed)["data-bob-type-state"], state);
  }
});

test("Live Preview input labels restore original attributes on reveal and teardown", () => {
  const fx = fakeRenderTree();
  const line = fx.makeEl("div");
  const input = fx.makeEl("input");
  const tooltip = "Requirement of “Ship” · Pending";
  line.setAttribute("data-bob-req-label", tooltip);
  line.setAttribute("title", "stale row tooltip");
  input.setAttribute("title", "Native checkbox");
  input.setAttribute("aria-label", "Native label");
  input.closest = () => line;
  const view = { dom: { querySelectorAll: () => [input] } };
  const plugin = pluginWithTaskTag();
  plugin.setupTaskReqMarks();
  plugin.taskReqAnnotateCheckboxInputs(view);
  assert.equal(input.getAttribute("aria-label"), tooltip);
  assert.equal(input.getAttribute("aria-readonly"), "true");
  assert.equal(input.getAttribute("title"), null);
  assert.equal(line.getAttribute("title"), null);
  plugin.taskReqAnnotateCheckboxInputs(view);
  plugin.taskReqRestoreCheckboxInputs(view);
  assert.equal(input.getAttribute("title"), "Native checkbox");
  assert.equal(input.getAttribute("aria-label"), "Native label");
  assert.equal(input.getAttribute("aria-readonly"), null);
  assert.equal(plugin.taskReqCheckboxesByView.size, 0);
});

test("requirement checkbox labels survive a same-view plugin swap from a file switch", async () => {
  // Opening another note in the same pane calls CodeMirror setState: the
  // EditorView lives on while its plugin instances are destroyed and rebuilt.
  const fx = fakeRenderTree();
  const line = fx.makeEl("div");
  const tooltip = "Requirement of “Ship” · Pending";
  line.setAttribute("data-bob-req-label", tooltip);
  const checkbox = () => {
    const input = fx.makeEl("input");
    input.closest = () => line;
    return input;
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const view = makeView({ lines: ["- [ ] #task Ship", "\t- [ ] Pending"] });
  const plugin = pluginWithTaskTag();
  capturedMarkClass = null;
  plugin.setupTaskReqMarks();
  const RequirementMarkPlugin = capturedMarkClass;
  assert.ok(RequirementMarkPlugin);

  const before = checkbox();
  view.dom = { querySelectorAll: () => [before] };
  const first = new RequirementMarkPlugin(view);
  await flush();
  assert.equal(before.getAttribute("aria-label"), tooltip);
  first.destroy();
  assert.equal(before.getAttribute("aria-label"), null);

  const after = checkbox();
  view.dom = { querySelectorAll: () => [after] };
  const second = new RequirementMarkPlugin(view);
  await flush();
  assert.equal(after.getAttribute("aria-label"), tooltip);
  assert.equal(after.getAttribute("aria-readonly"), "true");
  assert.equal(after.getAttribute("data-tooltip-position"), "top");

  // A sync queued by an instance that is destroyed before it runs stays inert.
  plugin.taskReqScheduleCheckboxInputSync(view, second);
  second.destroy();
  await flush();
  assert.equal(after.getAttribute("aria-label"), null);
  assert.equal(after.getAttribute("data-tooltip-position"), null);
});

test("requirement labels and click guards cover every state without writing", () => {
  const source = ["- [ ] #task Ship", "\t- [ ] Pending", "\t\t- [?] Flagged", "\t- [-] Drop", "\t\t- [ ] Excluded", "\t- [>] Carried", "\t- [x] Hand met", "- [x] #task Done", "\t- [ ] Derived met", "- [-] #task Cancelled", "\t- [ ] Moot"].join("\n");
  const rows = taskReqForest(source);
  const plugin = pluginWithTaskTag();
  plugin.setupTaskReqMarks();
  const notices = [
    "Requirements are met when “Ship” closes — Ctrl+Enter on the task",
    "Requirements are met when “Ship” closes — Ctrl+Enter on the task",
    "Dropped — Alt+] restores it", "Goes with “Drop”", "Carried — open the linked task",
    "Met with “Ship”", "Met with “Done”", "Moot — “Cancelled” was cancelled",
  ];
  const registered = [];
  plugin.registerDomEvent = (...args) => registered.push(args);
  const doc = {};
  plugin.taskReqBindClickGuard(doc);
  plugin.taskReqBindClickGuard(doc);
  assert.deepEqual(registered.map((args) => args[1]), ["pointerdown", "mousedown", "touchstart", "click"]);
  assert.ok(registered.every((args) => args[3].capture && args[3].passive === false));
  for (const [index, row] of rows.entries()) {
    const label = plugin.taskReqTooltip(row, rows);
    assert.ok(!label.includes("::"));
    assert.equal(label.includes("level"), row.depth >= 2);
    assert.equal(label.includes("Alt+[ drop"), row.state === "pending");
    assert.equal(label.includes("Alt+] restore"), row.state === "dropped");
    if (row.mark === "unknown") assert.ok(label.includes("Flagged [?]"));
    const copy = plugin.taskReqClickNotice(row, rows);
    assert.equal(copy, notices[index]);
    const host = { getAttribute: (name) => ({ "data-bob-req": "true", "data-bob-req-notice": copy })[name] };
    const input = { closest: (selector) => selector.startsWith("input") ? input : host };
    let refused = 0;
    const before = TestNotice.messages.length;
    for (const type of ["pointerdown", "touchstart", "mousedown", "click"]) {
      assert.equal(plugin.taskReqGuardClick({ type, target: input, preventDefault() { refused++; }, stopPropagation() {}, stopImmediatePropagation() {} }), true);
    }
    assert.equal(refused, 4);
    assert.equal(TestNotice.messages.length, before + 1);
    assert.equal(TestNotice.messages.at(-1), copy);
  }
  assert.deepEqual(taskReqForest(source), rows, "no source or recognized state changed");
  plugin.taskTagMarksEnabled = false;
  assert.equal(plugin.taskReqGuardClick({ target: { closest() { throw new Error("must not inspect off-gate events"); } } }), false);
});

test("Live Preview decorations cover exactly the tag and respect reveal and code", () => {
  const plugin = pluginWithTaskTag();
  const line = "- [ ] #task Buy milk";
  const built = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(built.adds.length, 1);
  assert.equal(built.adds[0].from, 6);
  assert.equal(built.adds[0].to, 11);
  const widget = built.adds[0].value.widget;
  assert.ok(widget instanceof StubWidgetType);
  const rebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(widget.eq(rebuilt.adds[0].value.widget), true);

  const two = plugin.buildTaskTagMarkDecorations(
    makeView({ lines: ["- [ ] #task A #task B"] }),
  );
  assert.equal(two.adds.length, 2);
  assert.deepEqual(
    two.adds.map((add) => [add.from, add.to]),
    [
      [6, 11],
      [14, 19],
    ],
  );

  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], live: false })),
    StubDecoration.none,
  );
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], treeTag: "codeblock" }))
      .adds.length,
    0,
  );
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], treeTag: "inline" }))
      .adds.length,
    0,
  );
  assert.equal(
    plugin.buildTaskTagMarkDecorations(
      makeView({ lines: ["- [ ] Note `the #task tag` here"], treeTag: "inline" }),
    ).adds.length,
    0,
  );
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: ["- plain bullet #task"] }))
      .adds.length,
    0,
  );
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: ["- [ ] #tasks a"] }))
      .adds.length,
    0,
  );
  plugin.taskTagMarksEnabled = false;
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] })),
    StubDecoration.none,
  );
  plugin.taskTagMarksEnabled = true;
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], path: null })),
    StubDecoration.none,
  );
});

test("widget mousedown reveals the tag start", () => {
  const plugin = pluginWithTaskTag();
  const line = "- [ ] #task Buy milk";
  const view = makeView({ lines: [line] });
  const widget = plugin.buildTaskTagMarkDecorations(view).adds[0].value.widget;
  const savedDocument = global.document;
  const handlers = {};
  global.document = {
    createElement: () => ({
      _attrs: {},
      children: [],
      setAttribute(name, value) {
        this._attrs[name] = value;
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      addEventListener(name, handler) {
        handlers[name] = handler;
      },
    }),
  };
  try {
    const dom = widget.toDOM(view);
    assert.ok(dom);
    let prevented = false;
    handlers.mousedown({ preventDefault: () => (prevented = true) });
    assert.equal(prevented, true);
    assert.equal(view.dispatched.length, 1);
    assert.equal(view.dispatched[0].selection.anchor, 42);
    assert.equal(view.focused, true);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

function fakeRenderTree() {
  function makeEl(tag) {
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      nodeName: String(tag).toUpperCase(),
      className: "",
      textContent: "",
      childNodes: [],
      parentNode: null,
      ownerDocument: null,
      _attrs: {},
      classList: {
        add(name) {
          const parts = String(node.className || "")
            .split(/\s+/)
            .filter((part) => part !== "");
          if (!parts.includes(name)) {
            parts.push(name);
          }
          node.className = parts.join(" ");
        },
        remove(name) {
          node.className = String(node.className || "")
            .split(/\s+/)
            .filter((part) => part !== "" && part !== name)
            .join(" ");
        },
        contains(name) {
          return String(node.className || "")
            .split(/\s+/)
            .includes(name);
        },
      },
      getAttribute(name) {
        if (name === "class") {
          return node.className;
        }
        return Object.prototype.hasOwnProperty.call(node._attrs, name)
          ? node._attrs[name]
          : null;
      },
      setAttribute(name, value) {
        node._attrs[name] = String(value);
        if (name === "class") {
          node.className = String(value);
        }
      },
      removeAttribute(name) {
        delete node._attrs[name];
      },
      appendChild(child) {
        child.parentNode = node;
        node.childNodes.push(child);
        return child;
      },
    };
    return node;
  }
  const doc = {
    createElement: (tag) => makeEl(tag),
    createElementNS: (ns, tag) => makeEl(tag),
    createTextNode: (value) => ({
      nodeType: 3,
      nodeValue: String(value),
      textContent: String(value),
      parentNode: null,
      ownerDocument: doc,
    }),
    createTreeWalker: (root) => {
      const all = [];
      const stack = [root];
      while (stack.length > 0) {
        const node = stack.pop();
        if (!node) {
          continue;
        }
        if (node.nodeType === 3) {
          all.push(node);
          continue;
        }
        const kids = node.childNodes || [];
        for (let index = kids.length - 1; index >= 0; index -= 1) {
          stack.push(kids[index]);
        }
      }
      let at = 0;
      return { nextNode: () => (at < all.length ? all[at++] : null) };
    },
  };
  const root = makeEl("div");
  root.ownerDocument = doc;
  return { root, doc, makeEl };
}

function makeAnchor(fx, { text = "#task", href = "#task", className = "tag" } = {}) {
  const anchor = fx.makeEl("a");
  anchor.className = className;
  anchor.textContent = text;
  if (href !== null) {
    anchor.setAttribute("href", href);
  }
  return anchor;
}

function makeTaskLi(fx, anchor) {
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  li.appendChild(anchor);
  return li;
}

function annotatedAnchors(fx) {
  const found = [];
  const stack = [fx.root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (
      node.nodeType === 1 &&
      String(node.className || "")
        .split(/\s+/)
        .includes("bob-task-tag-mark")
    ) {
      found.push(node);
    }
    for (const child of node.childNodes || []) {
      stack.push(child);
    }
  }
  return found;
}

test("TR vectors verbatim: rendered views annotate eligible anchors in place", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };

  const fx1 = fakeRenderTree();
  const a1 = makeAnchor(fx1);
  makeTaskLi(fx1, a1);
  assert.equal(taskTagMarkElementEligible(a1, fx1.root), true);
  plugin.renderTaskTagMarksIn(fx1.root, ctx);
  assert.equal(annotatedAnchors(fx1).length, 1);
  assert.equal(a1.getAttribute("aria-label"), TOOLTIP);
  assert.equal(a1.getAttribute("data-tooltip-position"), "top");
  assert.ok(a1.textContent === "#task");
  plugin.renderTaskTagMarksIn(fx1.root, ctx);
  assert.equal(annotatedAnchors(fx1).length, 1);

  const fx2 = fakeRenderTree();
  const li2 = fx2.makeEl("li");
  li2.className = "task-list-item";
  fx2.root.appendChild(li2);
  const p2 = fx2.makeEl("p");
  li2.appendChild(p2);
  const a2 = makeAnchor(fx2);
  p2.appendChild(a2);
  assert.equal(taskTagMarkElementEligible(a2, fx2.root), true);
  plugin.renderTaskTagMarksIn(fx2.root, ctx);
  assert.equal(annotatedAnchors(fx2).length, 1);

  const fx3 = fakeRenderTree();
  const outer3 = fx3.makeEl("li");
  outer3.className = "task-list-item";
  fx3.root.appendChild(outer3);
  const ul3 = fx3.makeEl("ul");
  outer3.appendChild(ul3);
  const inner3 = fx3.makeEl("li");
  ul3.appendChild(inner3);
  const a3 = makeAnchor(fx3);
  inner3.appendChild(a3);
  assert.equal(taskTagMarkElementEligible(a3, fx3.root), false);
  plugin.renderTaskTagMarksIn(fx3.root, ctx);
  assert.equal(annotatedAnchors(fx3).length, 0);

  const fx4 = fakeRenderTree();
  const outer4 = fx4.makeEl("li");
  fx4.root.appendChild(outer4);
  const ul4 = fx4.makeEl("ul");
  outer4.appendChild(ul4);
  const inner4 = fx4.makeEl("li");
  inner4.className = "task-list-item";
  ul4.appendChild(inner4);
  const a4 = makeAnchor(fx4);
  inner4.appendChild(a4);
  assert.equal(taskTagMarkElementEligible(a4, fx4.root), true);
  plugin.renderTaskTagMarksIn(fx4.root, ctx);
  assert.equal(annotatedAnchors(fx4).length, 1);

  for (const bad of ["#Task", "#tasks"]) {
    const fx = fakeRenderTree();
    const badAnchor = makeAnchor(fx, { text: bad, href: bad });
    makeTaskLi(fx, badAnchor);
    assert.equal(taskTagMarkElementEligible(badAnchor, fx.root), false);
    plugin.renderTaskTagMarksIn(fx.root, ctx);
    assert.equal(annotatedAnchors(fx).length, 0, bad);
  }

  const fx6 = fakeRenderTree();
  const tasksRow = fx6.makeEl("li");
  tasksRow.className = "plugin-tasks-list-item";
  fx6.root.appendChild(tasksRow);
  const desc = fx6.makeEl("span");
  desc.className = "task-description";
  tasksRow.appendChild(desc);
  const a6 = makeAnchor(fx6);
  desc.appendChild(a6);
  assert.equal(taskTagMarkElementEligible(a6, fx6.root), false);
  plugin.renderTaskTagMarksIn(fx6.root, ctx);
  assert.equal(annotatedAnchors(fx6).length, 0);

  const fx7 = fakeRenderTree();
  const detached = makeAnchor(fx7);
  fx7.root.appendChild(detached);
  assert.equal(taskTagMarkElementEligible(detached, fx7.root), false);
  const orphan = makeAnchor(fx7);
  assert.equal(taskTagMarkElementEligible(orphan, fx7.root), false);

  const fxCode = fakeRenderTree();
  const liCode = fxCode.makeEl("li");
  liCode.className = "task-list-item";
  fxCode.root.appendChild(liCode);
  const code = fxCode.makeEl("code");
  liCode.appendChild(code);
  const aCode = makeAnchor(fxCode);
  code.appendChild(aCode);
  assert.equal(taskTagMarkElementEligible(aCode, fxCode.root), false);

  const fxOff = fakeRenderTree();
  const aOff = makeAnchor(fxOff);
  makeTaskLi(fxOff, aOff);
  plugin.taskTagMarksEnabled = false;
  plugin.renderTaskTagMarksIn(fxOff.root, ctx);
  assert.equal(annotatedAnchors(fxOff).length, 0);
});

test("TR9 toggle strips document-wide and re-annotates on enable", () => {
  const savedDocument = global.document;
  const fx = fakeRenderTree();
  const anchor = makeAnchor(fx);
  makeTaskLi(fx, anchor);
  const body = fx.root;
  body.querySelectorAll = (selector) => {
    const found = [];
    const stack = [body];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node.nodeType === 1) {
        const classes = String(node.className || "").split(/\s+/);
        if (selector === "a.tag.bob-task-tag-mark") {
          if (
            String(node.tagName).toUpperCase() === "A" &&
            classes.includes("bob-task-tag-mark")
          ) {
            found.push(node);
          }
        } else if (selector === "a.tag") {
          if (String(node.tagName).toUpperCase() === "A") {
            found.push(node);
          }
        }
      }
      for (const child of node.childNodes || []) {
        stack.push(child);
      }
    }
    return found;
  };
  global.document = { body, createElement: fx.doc.createElement.bind(fx.doc) };
  try {
    const plugin = pluginWithTaskTag();
    assert.equal(plugin.taskTagMarksEnabled, true);
    plugin.renderTaskTagMarksIn(fx.root, { sourcePath: "a.md" });
    assert.equal(annotatedAnchors(fx).length, 1);
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.equal(annotatedAnchors(fx).length, 0);
    assert.equal(anchor.getAttribute("aria-label"), null);
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.equal(annotatedAnchors(fx).length, 1);
    assert.equal(anchor.getAttribute("aria-label"), TOOLTIP);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

test("annotate and strip helpers are idempotent and defensive", () => {
  const fx = fakeRenderTree();
  const anchor = makeAnchor(fx);
  makeTaskLi(fx, anchor);
  assert.equal(annotateTaskTagMark(anchor), true);
  assert.equal(annotateTaskTagMark(anchor), true);
  assert.equal(anchor.getAttribute("aria-label"), TOOLTIP);
  assert.equal(stripTaskTagMark(anchor), true);
  assert.equal(anchor.getAttribute("aria-label"), null);
  assert.equal(anchor.getAttribute("data-tooltip-position"), null);
  assert.equal(annotateTaskTagMark(null), false);
  assert.equal(stripTaskTagMark(null), false);
  assert.equal(taskTagMarkElementEligible(null, fx.root), false);
});

test("session toggle and onload wiring", () => {
  capturedMarkClass = null;
  const savedDocument = global.document;
  const classes = new Set();
  global.document = {
    body: {
      classList: {
        add: (name) => classes.add(name),
        remove: (name) => classes.delete(name),
      },
    },
  };
  TestNotice.messages = [];
  try {
    const triggers = [];
    const dispatched = [];
    const leaves = () => [
      { view: { editor: { cm: { dispatch: (tr) => dispatched.push(tr) } } } },
    ];
    const plugin = new LedgerToolsPlugin(makeSurfaceApp({ triggers, leaves }), {});
    plugin.onload();
    try {
      assert.equal(plugin.taskTagMarksEnabled, true);
      assert.ok(classes.has("bob-task-tag-marks"));
      const toggle = (plugin.commands || []).find(
        (command) => command.id === "toggle-task-tag-marks",
      );
      assert.ok(toggle);
      assert.equal(toggle.name, "Toggle task tag marks");
      assert.ok((plugin.editorExtensions || []).length >= 4);
      assert.ok(capturedMarkClass);
      const posts = (plugin.postProcessors || []).filter(
        (entry) => entry.sortOrder === 50,
      );
      assert.ok(posts.length >= 3);
      // Other onload features may dispatch their own editor refreshes.
      // Measure only the explicit task-tag refresh below.
      dispatched.length = 0;
      plugin.refreshTaskTagMarkEditors();
      assert.equal(dispatched.length, 1);
      assert.ok(dispatched[0].effects);
      assert.equal(plugin.toggleTaskTagMarks(), false);
      assert.equal(classes.has("bob-task-tag-marks"), false);
      assert.equal(plugin.toggleTaskTagMarks(), true);
      assert.equal(classes.has("bob-task-tag-marks"), true);
      assert.ok(
        TestNotice.messages.indexOf("Task tag marks off") !== -1,
        JSON.stringify(TestNotice.messages),
      );
      assert.ok(
        TestNotice.messages.indexOf("Task tag marks on") !== -1,
        JSON.stringify(TestNotice.messages),
      );
      assert.ok(
        triggers.indexOf("obsidian-tasks-plugin:reload-open-search-results") !== -1,
      );
      plugin.taskTagMarksEnabled = false;
      assert.equal(
        plugin.buildTaskTagMarkDecorations(makeView({ lines: ["- [ ] #task A"] })),
        StubDecoration.none,
      );
    } finally {
      plugin.onunload();
    }
    assert.equal(classes.has("bob-task-tag-marks"), false);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

test("styles.css contract: teal identity ink, glyph, both hosts, hover, hide in Tasks, resting, print, motion", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const count = (needle) => css.split(needle).length - 1;
  assert.equal(count("--bob-task-tag-glyph:"), 1);
  assert.equal(count("--bob-task-tag-hue:"), 1);
  const hueAt = css.indexOf("--bob-task-tag-hue:");
  const hueLine = css.slice(hueAt, css.indexOf(";", hueAt) + 1);
  assert.ok(hueLine.indexOf("var(--color-cyan, #00bfbc)") !== -1);
  assert.ok(hueLine.indexOf("var(--text-normal)") !== -1);
  assert.ok(css.indexOf("stroke-width='1.8'") !== -1);
  assert.ok(css.indexOf("stroke-width='1.6'") === -1);
  assert.ok(
    css.indexOf("--bob-task-tag-ink: var(--bob-task-tag-color, var(--bob-task-tag-hue))") !== -1,
  );
  assert.ok(
    css.indexOf("body.bob-task-tag-marks a.tag.bob-task-tag-mark:hover") !== -1,
  );
  assert.ok(
    css.indexOf("color-mix(in srgb, var(--bob-task-tag-ink) 14%, transparent)") !== -1,
  );
  assert.ok(
    css.indexOf(
      "color-mix(in srgb, var(--bob-task-tag-color, var(--bob-task-tag-hue)) 40%, var(--text-faint))",
    ) !== -1,
  );
  assert.ok(css.indexOf("opacity: 0.75") !== -1);
  const hostAt = css.indexOf("body.bob-task-tag-marks a.tag.bob-task-tag-mark {");
  assert.ok(hostAt !== -1);
  const hostBlock = css.slice(hostAt, css.indexOf("}", hostAt) + 1);
  assert.ok(hostBlock.indexOf("--bob-task-tag-ink:") === -1);
  const blockStart = css.indexOf("Task tag marks (task-tag-marks)");
  const blockEnd = css.indexOf("Task Link In Progress marks");
  assert.ok(blockStart !== -1 && blockEnd !== -1 && blockEnd > blockStart);
  const block = css.slice(blockStart, blockEnd);
  for (const banned of [
    "--color-red",
    "--color-orange",
    "--color-yellow",
    "--color-green",
    "--color-blue",
    "--task-status-",
  ]) {
    assert.ok(block.indexOf(banned) === -1, banned);
  }
  assert.ok(css.indexOf("M6.5 3 5.5 13M10.5 3 9.5 13M3.5 6.25h9M3.5 9.75h9") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks .bob-task-tag-mark") !== -1,
  );
  assert.ok(
    css.indexOf("body.bob-task-tag-marks a.tag.bob-task-tag-mark") !== -1,
  );
  assert.ok(css.indexOf("mask-image: var(--bob-task-tag-glyph)") !== -1);
  assert.ok(css.indexOf("-webkit-mask-image: var(--bob-task-tag-glyph)") !== -1);
  const tasksSelector =
    "body.bob-task-tag-marks .plugin-tasks-list-item .task-description a.tag:is(";
  assert.ok(css.indexOf(tasksSelector) !== -1);
  const tasksAt = css.indexOf(tasksSelector);
  const tasksBlock = css.slice(tasksAt, tasksAt + 400);
  assert.ok(tasksBlock.indexOf("display: none") !== -1);
  assert.ok(tasksBlock.indexOf('[data-tag-name="#task"]') !== -1);
  assert.ok(tasksBlock.indexOf('[href="#task"]') !== -1);
  assert.ok(
    css.indexOf('li.task-list-item[data-task="x"] .bob-task-tag-mark') !== -1,
  );
  assert.ok(
    css.indexOf('.HyperMD-task-line[data-task="x"] .bob-task-tag-mark') !== -1,
  );
  assert.ok(css.indexOf("print-color-adjust: exact") !== -1);
  assert.ok(css.indexOf("-webkit-print-color-adjust: exact") !== -1);
  assert.ok(css.indexOf("prefers-reduced-motion") !== -1);
  assert.ok(css.indexOf("color: transparent") !== -1);
  assert.ok(css.indexOf('content: "#" attr(data-bob-type);') !== -1);
  assert.ok(css.indexOf(".bob-task-tag-mark[data-bob-type]:not(.bob-ref-task-mark):not(.bob-pre-task-mark):not(.bob-post-task-mark):not(.bob-prj-task-mark):not(.bob-chapter-task-mark):not(.bob-hide-tag-mark)::before") !== -1);
  assert.ok(css.indexOf("min-width: 0;\n  padding: 0.06em 0.28em;") !== -1);
  assert.ok(css.indexOf(".bob-task-tag-mark[data-bob-type].bob-ref-task-mark::after") !== -1);
  assert.ok(css.indexOf("content: attr(data-bob-type)") !== -1, "book and checklist marks keep glyph plus name");
  assert.ok(css.indexOf("--bob-type-ink-blue") !== -1);
  assert.ok(
    css.indexOf(
      "color-mix(in srgb, var(--bob-hue-blue) 55%, var(--text-normal))",
    ) !== -1,
  );
  assert.ok(
    css.indexOf(
      'body.bob-task-tag-marks .bob-task-tag-mark[data-bob-type-state="repair"]',
    ) !== -1,
  );
  assert.ok(css.indexOf(".bob-ledger-type-mark") !== -1);
  assert.ok(css.indexOf(".bob-ledger-type-mark.is-disagree") !== -1);
});

test("TT20-TT28 verbatim: the #task #ref pair yields one ref range spanning both tokens", () => {
  assert.equal(REF_TASK_TAG_TEXT, "#ref");
  assert.equal(REF_TASK_MARK_TOOLTIP, REF_TOOLTIP);
  assert.equal(REF_TASK_MARK_LABEL, REF_LABEL);
  assert.ok(REF_TOOLTIP.indexOf("::") === -1);
  const kinds = (line) => taskTagMarkRanges(line).map((range) => range.kind);
  const spans = (line) =>
    taskTagMarkRanges(line).map((range) => [range.from, range.to]);

  // TT20: the pair on an open line is one range covering both tokens.
  assert.deepEqual(spans("- [ ] #task #ref Harness Engineering"), [[6, 16]]);
  assert.deepEqual(kinds("- [ ] #task #ref Harness Engineering"), ["ref"]);
  // TT21: the pair on a closed line (resting tone is CSS).
  assert.deepEqual(
    spans("- [x] #task #ref Done book [completion:: 2026-10-05]"),
    [[6, 16]],
  );
  assert.deepEqual(
    kinds("- [x] #task #ref Done book [completion:: 2026-10-05]"),
    ["ref"],
  );
  // TT22: `#REF` pairs (case-insensitive partner).
  assert.deepEqual(spans("- [ ] #task #REF Loud"), [[6, 16]]);
  assert.deepEqual(kinds("- [ ] #task #REF Loud"), ["ref"]);
  // TT23: extra whitespace between the tokens still pairs.
  assert.deepEqual(spans("- [ ] #task   #ref Extra spaces"), [[6, 18]]);
  assert.deepEqual(kinds("- [ ] #task   #ref Extra spaces"), ["ref"]);
  // TT24: `#task #references` is the hash only.
  assert.deepEqual(spans("- [ ] #task #references Not a ref"), [[6, 11]]);
  assert.deepEqual(kinds("- [ ] #task #references Not a ref"), ["task"]);
  // TT25: `#ref #task` order is the hash only, on `#task`.
  assert.deepEqual(spans("- [ ] #ref #task Reversed"), [[11, 16]]);
  assert.deepEqual(kinds("- [ ] #ref #task Reversed"), ["task"]);
  // TT26: `#ref` alone gets no mark.
  assert.deepEqual(spans("- [ ] #ref Alone"), []);
  // TT27: the pair on a non-task line gets no mark.
  assert.deepEqual(spans("- #task #ref Not a task"), []);
  assert.deepEqual(spans("Paragraph #task #ref text"), []);
  // TT28: inline code still reports from the core (like TT10); the
  // decoration builder drops it.
  assert.deepEqual(spans("- [ ] Note `the #task #ref pair` here"), [[16, 26]]);
  assert.deepEqual(kinds("- [ ] Note `the #task #ref pair` here"), ["ref"]);
  // Mixed lines keep each token's own kind.
  assert.deepEqual(spans("- [ ] #task A #task #ref B"), [
    [6, 11],
    [14, 24],
  ]);
  assert.deepEqual(kinds("- [ ] #task A #task #ref B"), ["task", "ref"]);
  // The token scanner itself is unchanged (no kind, hash only).
  assert.deepEqual(
    taskTagMarkTokenRanges("- [ ] #task #ref Harness").map((range) => [
      range.from,
      range.to,
    ]),
    [[6, 11]],
  );
  // Pair-end helper boundaries.
  assert.equal(refTaskPairEnd("- [ ] #task #ref Harness", 11), 16);
  assert.equal(refTaskPairEnd("- [ ] #task #references No", 11), -1);
  assert.equal(refTaskPairEnd("- [ ] #task#ref No", 11), -1);
  assert.equal(refTaskPairEnd("- [ ] #task", 11), -1);
  assert.equal(refTaskPairEnd(null, 11), -1);
});

test("Live Preview ref decorations replace the whole pair and reveal both tags at once", () => {
  const plugin = pluginWithTaskTag();
  const line = "- [ ] #task #ref Harness Engineering";
  const built = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(built.adds.length, 1);
  assert.equal(built.adds[0].from, 6);
  assert.equal(built.adds[0].to, 16);
  const widget = built.adds[0].value.widget;
  assert.match(widget.key, /^ref-task-mark\|/);
  const rebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(widget.eq(rebuilt.adds[0].value.widget), true);
  // A hash widget and a book widget never compare equal.
  const hash = plugin.buildTaskTagMarkDecorations(
    makeView({ lines: ["- [ ] #task Plain"] }),
  ).adds[0].value.widget;
  assert.match(hash.key, /^task-tag-mark\|/);
  assert.equal(widget.eq(hash), false);
  assert.equal(hash.eq(widget), false);
  // Reveal is inclusive over the whole span: a cursor touching either
  // tag (or a selection covering both) exposes both raw tags.
  for (const sel of [
    { from: 6, to: 6 },
    { from: 11, to: 11 },
    { from: 12, to: 12 },
    { from: 16, to: 16 },
    { from: 0, to: 20 },
  ]) {
    assert.equal(
      plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], selection: [sel] }))
        .adds.length,
      0,
      JSON.stringify(sel),
    );
  }
  assert.equal(
    plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], selection: [{ from: 5, to: 5 }] }))
      .adds.length,
    1,
  );
  // Code exclusion still drops the pair (TT28).
  assert.equal(
    plugin.buildTaskTagMarkDecorations(
      makeView({ lines: ["- [ ] Note `the #task #ref pair` here"], treeTag: "inline" }),
    ).adds.length,
    0,
  );
});

test("ref element structure: book classes, reference label, and tooltip", () => {
  const doc = fakeElementDoc();
  const span = buildTaskTagMarkElement(doc, "ref");
  assert.ok(span);
  assert.equal(span.attrs.class, "bob-task-tag-mark " + REF_TASK_MARK_CLASS);
  assert.equal(span.attrs.role, "img");
  assert.equal(span.attrs["aria-label"], REF_LABEL);
  assert.equal(span.attrs.title, REF_TOOLTIP);
  assert.equal(span.attrs["data-tooltip-position"], "top");
  assert.equal(span.children.length, 0);
  // The hash path is unchanged.
  const hash = buildTaskTagMarkElement(doc);
  assert.equal(hash.attrs.class, "bob-task-tag-mark");
  assert.equal(hash.attrs["aria-label"], TOOLTIP);
});

function makePairTree({ refText = "#ref", gap = " ", taskText = "#task" } = {}) {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const task = makeAnchor(fx, { text: taskText, href: taskText });
  li.appendChild(task);
  const space = fx.doc.createTextNode(gap);
  li.appendChild(space);
  const ref = makeAnchor(fx, { text: refText, href: refText });
  li.appendChild(ref);
  return { fx, li, task, ref };
}

test("TR10 verbatim: the #task anchor becomes the book and the adjacent #ref anchor hides", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };
  const { fx, task, ref } = makePairTree();
  assert.equal(taskTagMarkElementEligible(task, fx.root), true);
  assert.equal(isRefTaskTagAnchor(ref), true);
  assert.equal(refTaskPairAnchor(task), ref);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  const classes = String(task.className || "").split(/\s+/);
  assert.ok(classes.includes("bob-task-tag-mark"));
  assert.ok(classes.includes(REF_TASK_MARK_CLASS));
  assert.equal(task.getAttribute("aria-label"), REF_LABEL);
  assert.equal(task.getAttribute("title"), REF_TOOLTIP);
  assert.ok(task.textContent === "#task");
  assert.ok(
    String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
  );
  // Idempotent: a second pass changes nothing.
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.ok(
    String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
  );
  // Case-insensitive partner.
  const loud = makePairTree({ refText: "#REF", gap: "  " });
  assert.equal(refTaskPairAnchor(loud.task), loud.ref);
  plugin.renderTaskTagMarksIn(loud.fx.root, ctx);
  assert.ok(
    String(loud.task.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS),
  );
  // A non-whitespace gap breaks the pair: the hash stays a hash and
  // the `#ref` pill is untouched.
  const broken = makePairTree({ gap: " and " });
  assert.equal(refTaskPairAnchor(broken.task), null);
  plugin.renderTaskTagMarksIn(broken.fx.root, ctx);
  const brokenClasses = String(broken.task.className || "").split(/\s+/);
  assert.ok(brokenClasses.includes("bob-task-tag-mark"));
  assert.ok(!brokenClasses.includes(REF_TASK_MARK_CLASS));
  assert.ok(
    !String(broken.ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
  );
});

test("TR11 verbatim: #task #references and reversed order keep the hash only", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const task = makeAnchor(fx);
  li.appendChild(task);
  li.appendChild(fx.doc.createTextNode(" "));
  const longer = makeAnchor(fx, { text: "#references", href: "#references" });
  li.appendChild(longer);
  assert.equal(isRefTaskTagAnchor(longer), false);
  assert.equal(refTaskPairAnchor(task), null);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.ok(String(task.className || "").split(/\s+/).includes("bob-task-tag-mark"));
  assert.ok(
    !String(task.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS),
  );

  const rev = fakeRenderTree();
  const revLi = rev.makeEl("li");
  revLi.className = "task-list-item";
  rev.root.appendChild(revLi);
  const first = makeAnchor(rev, { text: "#ref", href: "#ref" });
  revLi.appendChild(first);
  revLi.appendChild(rev.doc.createTextNode(" "));
  const second = makeAnchor(rev);
  revLi.appendChild(second);
  assert.equal(taskTagMarkElementEligible(second, rev.root), true);
  assert.equal(refTaskPairAnchor(second), null);
  plugin.renderTaskTagMarksIn(rev.root, ctx);
  assert.ok(
    String(second.className || "").split(/\s+/).includes("bob-task-tag-mark"),
  );
  assert.ok(
    !String(second.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS),
  );
});

test("TR12 verbatim: Tasks rows never annotate (the #ref book is CSS-only)", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };
  const fx = fakeRenderTree();
  const tasksRow = fx.makeEl("li");
  tasksRow.className = "plugin-tasks-list-item";
  fx.root.appendChild(tasksRow);
  const desc = fx.makeEl("span");
  desc.className = "task-description";
  tasksRow.appendChild(desc);
  const ref = makeAnchor(fx, { text: "#ref", href: "#ref" });
  desc.appendChild(ref);
  assert.equal(taskTagMarkElementEligible(ref, fx.root), false);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.equal(String(ref.className || "").split(/\s+/).includes("bob-task-tag-mark"), false);
  assert.equal(
    String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
    false,
  );
});

test("TR13 toggle covers the new classes: off strips the book and reveals #ref, on restores both", () => {
  const savedDocument = global.document;
  const { fx, task, ref } = makePairTree();
  const body = fx.root;
  body.querySelectorAll = (selector) => {
    const wants = String(selector || "")
      .split(".")
      .filter((part) => part !== "" && part !== "a" && part !== "tag");
    const found = [];
    const stack = [body];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node.nodeType === 1) {
        const classes = String(node.className || "").split(/\s+/);
        if (
          String(node.tagName).toUpperCase() === "A" &&
          wants.every((want) => classes.includes(want))
        ) {
          found.push(node);
        }
      }
      for (const child of node.childNodes || []) {
        stack.push(child);
      }
    }
    return found;
  };
  global.document = { body, createElement: fx.doc.createElement.bind(fx.doc) };
  try {
    const plugin = pluginWithTaskTag();
    plugin.renderTaskTagMarksIn(fx.root, { sourcePath: "a.md" });
    assert.ok(String(task.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS));
    assert.ok(
      String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
    );
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.ok(
      !String(task.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS),
    );
    assert.ok(
      !String(task.className || "").split(/\s+/).includes("bob-task-tag-mark"),
    );
    assert.ok(
      !String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
    );
    assert.equal(ref.getAttribute("aria-label"), null);
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.ok(String(task.className || "").split(/\s+/).includes(REF_TASK_MARK_CLASS));
    assert.ok(
      String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
    );
    assert.equal(task.getAttribute("aria-label"), REF_LABEL);
    // Direct helper round-trip.
    assert.equal(annotateRefTaskMark(task, ref), true);
    assert.equal(stripRefTaskHidden(ref), true);
    assert.ok(
      !String(ref.className || "").split(/\s+/).includes(REF_TASK_HIDDEN_CLASS),
    );
    assert.equal(annotateRefTaskMark(null, ref), false);
    assert.equal(stripRefTaskHidden(null), false);
    assert.equal(refTaskPairAnchor(null), null);
    assert.equal(isRefTaskTagAnchor(null), false);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

test("styles.css contract for reference reading tasks: glyph, variant, resting, hidden partner, Tasks book", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const count = (needle) => css.split(needle).length - 1;
  assert.equal(count("--bob-ref-task-glyph:"), 1);
  const glyphAt = css.indexOf("--bob-ref-task-glyph:");
  const glyphLine = css.slice(glyphAt, css.indexOf(";", glyphAt) + 1);
  assert.ok(glyphLine.indexOf("viewBox='0 0 16 16'") !== -1);
  assert.ok(glyphLine.indexOf("stroke-width='1.8'") !== -1);
  assert.ok(glyphLine.indexOf("stroke-linecap='round'") !== -1);
  assert.ok(glyphLine.indexOf("stroke-linejoin='round'") !== -1);
  assert.ok(glyphLine.indexOf("M8 4.5") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks .bob-task-tag-mark.bob-ref-task-mark::before") !== -1,
  );
  assert.ok(css.indexOf("mask-image: var(--bob-ref-task-glyph)") !== -1);
  assert.ok(css.indexOf("-webkit-mask-image: var(--bob-ref-task-glyph)") !== -1);
  for (const status of ["x", "X", "-"]) {
    assert.ok(
      css.indexOf(
        `li.task-list-item[data-task="${status}"] .bob-task-tag-mark.bob-ref-task-mark`,
      ) !== -1,
      status,
    );
    assert.ok(
      css.indexOf(
        `.HyperMD-task-line[data-task="${status}"] .bob-task-tag-mark.bob-ref-task-mark`,
      ) !== -1,
      status,
    );
  }
  const hiddenSelector = "body.bob-task-tag-marks a.tag.bob-ref-task-hidden";
  assert.ok(css.indexOf(hiddenSelector) !== -1);
  const hiddenAt = css.indexOf(hiddenSelector);
  assert.ok(css.slice(hiddenAt, hiddenAt + 300).indexOf("display: none") !== -1);
  const tasksSelector =
    "body.bob-task-tag-marks .plugin-tasks-list-item .task-description a.tag:is(";
  const tasksRefAt = css.indexOf(tasksSelector, css.indexOf("--bob-ref-task-glyph:"));
  assert.ok(tasksRefAt !== -1);
  const tasksRefBlock = css.slice(tasksRefAt, tasksRefAt + 500);
  assert.ok(tasksRefBlock.indexOf('[data-tag-name="#ref" i]') !== -1);
  assert.ok(tasksRefBlock.indexOf('[href="#ref" i]') !== -1);
  assert.ok(tasksRefBlock.indexOf("display: inline-block") !== -1);
  assert.ok(tasksRefBlock.indexOf("color: transparent") !== -1);
  const tasksRefBefore = css.slice(tasksRefAt, tasksRefAt + 2500);
  assert.ok(tasksRefBefore.indexOf("mask-image: var(--bob-ref-task-glyph)") !== -1);
});

function checklistRangeList(line) {
  return taskTagMarkRanges(line).map((range) => [range.from, range.to, range.kind]);
}

test("CK vectors: canonical PRE/POST checklist runs share membership semantics", () => {
  assert.deepEqual(checklistTagTokens("#GTD #Pre, #pressed_juice #gtd/pre"), [
    "#gtd",
    "#pre",
    "#pressed_juice",
    "#gtd/pre",
  ]);
  assert.equal(checklistKindForText("#gtd #pre"), "pre");
  assert.equal(checklistKindForText("#GTD #Post"), "post");
  assert.equal(checklistKindForText("#gtd #pre #post"), "pre");
  assert.equal(checklistKindForText("#gtd/pre"), null);
  assert.equal(checklistKindForText("#pre, #gtd"), "pre");
  assert.equal(checklistTagConflict("- [ ] #task #gtd #pre #post"), true);
  assert.equal(checklistTagConflict("- [ ] #task #gtd #pre #post"), true);
  assert.equal(checklistTagConflict("- [ ] #task #gtd #pre"), false);

  const cases = [
    ["- [ ] #task #gtd #pre Brush teeth", [[6, 21, "pre"]]],
    ["- [?] #task #gtd #post Morning review", [[6, 22, "post"]]],
    ["- [x] #task #gtd #pre Check weather [completion:: 2026-10-21]", [[6, 21, "pre"]]],
    ["- [ ] #task #pre #gtd Swapped", [[6, 21, "pre"]]],
    ["- [ ] #task #GTD #Pre Loud", [[6, 21, "pre"]]],
    ["- [ ] #task  #gtd   #post Extra spaces", [[6, 25, "post"]]],
    ["- [ ] #task #gtd #pre #post Conflict", [[6, 11, "task"]]],
    ["- [ ] #task #gtd #pre Brush #post", [[6, 11, "task"]]],
    ["- [ ] #task #gtd Topic only", [[6, 11, "task"]]],
    ["- [ ] #task #pre Missing gtd", [[6, 11, "task"]]],
    ["- [ ] #task #gtd #prep Typo", [[6, 11, "task"]]],
    ["- [ ] #task #gtd/pre Nested", [[6, 11, "task"]]],
    ["- [ ] #task Brush teeth #gtd #pre", [[6, 11, "task"]]],
    ["- [ ] #task #ref #gtd #pre Odd", [[6, 16, "ref"]]],
    ["- #task #gtd #pre Not a task", []],
  ];
  for (const [line, expected] of cases) {
    assert.deepEqual(checklistRangeList(line), expected, line);
  }
  assert.equal(
    todayMarkInsertOffset("- [ ] #task #gtd #pre Brush teeth ^teeth"),
    22,
  );
  assert.equal(
    pluginWithTaskTag().buildTaskTagMarkDecorations(
      makeView({ lines: ["- [ ] Note `#task #gtd #pre`"], treeTag: "inline" }),
    ).adds.length,
    0,
  );
  assert.equal(checklistTaskRunEnd("- [ ] #task #pre #gtd Brush", 11).kind, "pre");
  assert.equal(checklistTaskRunEnd("- [ ] #task #gtd #post Brush", 11).kind, "post");
  assert.equal(checklistTaskRunEnd("- [ ] #task #gtd #pre #post Brush", 11), null);
});

test("CK live preview and widget vectors: one stable glyph replaces the full run", () => {
  const plugin = pluginWithTaskTag();
  const lines = [
    "- [ ] #task #gtd #pre Brush teeth",
    "- [?] #task #gtd #post Morning review",
  ];
  const built = plugin.buildTaskTagMarkDecorations(makeView({ lines }));
  assert.deepEqual(
    built.adds.map((add) => [
      add.from,
      add.to,
      add.value.widget.key.split("|")[0],
    ]),
    [
      [6, 21, "pre-task-mark"],
      [40, 56, "post-task-mark"],
    ],
  );
  const rebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines }));
  assert.equal(
    built.adds[0].value.widget.eq(rebuilt.adds[0].value.widget),
    true,
  );
  assert.equal(
    built.adds[1].value.widget.eq(rebuilt.adds[1].value.widget),
    true,
  );
  assert.equal(
    built.adds[0].value.widget.eq(built.adds[1].value.widget),
    false,
  );
  for (const selection of [
    { from: 6, to: 6 },
    { from: 11, to: 11 },
    { from: 16, to: 16 },
    { from: 20, to: 20 },
  ]) {
    assert.equal(
      plugin.buildTaskTagMarkDecorations(
        makeView({ lines: [lines[0]], selection: [selection] }),
      ).adds.length,
      0,
      JSON.stringify(selection),
    );
  }
  const doc = fakeElementDoc();
  for (const kind of ["pre", "post"]) {
    const span = buildTaskTagMarkElement(doc, kind);
    assert.equal(
      span.attrs.class,
      "bob-task-tag-mark " + CHECKLIST_TASK_MARK_CLASSES[kind],
    );
    assert.equal(span.attrs["aria-label"], CHECKLIST_TASK_MARK_LABELS[kind]);
    assert.equal(span.attrs.title, CHECKLIST_TASK_MARK_TOOLTIPS[kind]);
    assert.equal(span.attrs["data-tooltip-position"], "top");
    assert.equal(span.attrs["aria-label"].includes("::"), false);
  }
});

function makeChecklistTree({ tags = ["#task", "#gtd", "#pre"], gaps = [] } = {}) {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const anchors = [];
  for (let index = 0; index < tags.length; index += 1) {
    if (index > 0) {
      li.appendChild(fx.doc.createTextNode(gaps[index - 1] || " "));
    }
    const anchor = makeAnchor(fx, { text: tags[index], href: tags[index] });
    li.appendChild(anchor);
    anchors.push(anchor);
  }
  return { fx, li, anchors };
}

test("CR vectors: rendered checklist anchors annotate in place, conflict stays native", () => {
  const plugin = pluginWithTaskTag();
  const pre = makeChecklistTree();
  assert.deepEqual(checklistTaskRunAnchors(pre.anchors[0]), {
    kind: "pre",
    anchors: pre.anchors.slice(1),
  });
  plugin.renderTaskTagMarksIn(pre.fx.root, { sourcePath: "gtd_daily.md" });
  assert.ok(pre.anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre));
  assert.equal(pre.anchors[0].getAttribute("aria-label"), CHECKLIST_TASK_MARK_LABELS.pre);
  assert.equal(pre.anchors[0].getAttribute("title"), CHECKLIST_TASK_MARK_TOOLTIPS.pre);
  assert.ok(pre.anchors[1].className.includes(CHECKLIST_TASK_HIDDEN_CLASS));
  assert.ok(pre.anchors[2].className.includes(CHECKLIST_TASK_HIDDEN_CLASS));
  plugin.renderTaskTagMarksIn(pre.fx.root, { sourcePath: "gtd_daily.md" });
  assert.equal(annotatedAnchors(pre.fx).length, 1);

  const post = makeChecklistTree({ tags: ["#task", "#post", "#gtd"] });
  plugin.renderTaskTagMarksIn(post.fx.root, { sourcePath: "gtd_daily.md" });
  assert.ok(post.anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.post));

  const conflict = makeChecklistTree({
    tags: ["#task", "#gtd", "#pre", "#post"],
  });
  assert.equal(checklistTaskRunAnchors(conflict.anchors[0]), null);
  plugin.renderTaskTagMarksIn(conflict.fx.root, { sourcePath: "gtd_daily.md" });
  assert.ok(conflict.anchors[0].className.includes("bob-task-tag-mark"));
  assert.equal(conflict.anchors[0].className.includes("bob-pre-task-mark"), false);
  assert.equal(conflict.anchors[0].className.includes("bob-post-task-mark"), false);
  assert.equal(conflict.anchors.slice(1).some((anchor) =>
    anchor.className.includes(CHECKLIST_TASK_HIDDEN_CLASS)), false);

  const brokenGap = makeChecklistTree({
    tags: ["#task", "#gtd", "#pre"],
    gaps: [" ", " and "],
  });
  assert.equal(checklistTaskRunAnchors(brokenGap.anchors[0]), null);
  plugin.renderTaskTagMarksIn(brokenGap.fx.root, { sourcePath: "gtd_daily.md" });
  assert.equal(brokenGap.anchors[0].className.includes("bob-pre-task-mark"), false);
  assert.equal(brokenGap.anchors[1].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
});

test("CR3 toggle restores all checklist pills and re-annotates them", () => {
  const savedDocument = global.document;
  const { fx, anchors } = makeChecklistTree();
  global.document = {
    body: fx.root,
    createElement: fx.doc.createElement.bind(fx.doc),
  };
  try {
    const plugin = pluginWithTaskTag();
    plugin.renderTaskTagMarksIn(fx.root, { sourcePath: "gtd_daily.md" });
    assert.equal(anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre), true);
    assert.equal(anchors[2].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), true);
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.equal(anchors[0].className.includes("bob-task-tag-mark"), false);
    assert.equal(anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre), false);
    assert.equal(anchors[0].getAttribute("aria-label"), null);
    assert.equal(anchors[0].getAttribute("title"), null);
    assert.equal(anchors[1].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
    assert.equal(anchors[2].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.equal(anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre), true);
    assert.equal(anchors[2].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), true);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

test("CR4 Today reading-view anchor follows the second checklist tag", () => {
  const plugin = pluginWithTaskTag();
  const { li, anchors } = makeChecklistTree();
  plugin.renderTaskTagMarksIn(li, { sourcePath: "gtd_daily.md" });
  assert.equal(plugin.todayMarkInsertAnchor(li), anchors[2]);
});

test("checklist task mark CSS contract covers glyphs, conflict gates, Tasks rows, and resting", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  for (const [variable, pathText] of [
    ["--bob-pre-task-glyph:", "M1.4 12.2h13.2"],
    ["--bob-post-task-glyph:", "M3.6 14.2V2.3"],
  ]) {
    assert.equal(css.split(variable).length - 1, 1);
    const at = css.indexOf(variable);
    const declaration = css.slice(at, css.indexOf(";", at) + 1);
    assert.ok(declaration.includes("viewBox='0 0 16 16'"));
    assert.ok(declaration.includes("stroke-width='1.8'"));
    assert.ok(declaration.includes("stroke-linecap='round'"));
    assert.ok(declaration.includes("stroke-linejoin='round'"));
    assert.ok(declaration.includes(pathText));
  }
  assert.ok(css.includes(".bob-task-tag-mark.bob-pre-task-mark::before"));
  assert.ok(css.includes(".bob-task-tag-mark.bob-post-task-mark::before"));
  assert.ok(css.includes("body.bob-task-tag-marks a.tag.bob-checklist-task-hidden"));
  assert.ok(css.includes('[data-tag-name="#gtd" i]'));
  assert.ok(css.includes('[href="#gtd" i]'));
  assert.ok(css.includes('[data-tag-name="#pre" i]'));
  assert.ok(css.includes('[data-tag-name="#post" i]'));
  assert.ok(css.includes("mask-image: var(--bob-pre-task-glyph)"));
  assert.ok(css.includes("mask-image: var(--bob-post-task-glyph)"));
  assert.ok(css.includes(":not(:has(a.tag:is([data-tag-name=\"#pre\" i]"));
  assert.ok(css.includes("li.plugin-tasks-list-item[data-task=\"x\"]"));
  assert.ok(css.includes("li.plugin-tasks-list-item[data-task=\"X\"]"));
  assert.ok(css.includes("li.plugin-tasks-list-item[data-task=\"-\"]"));
  assert.ok(css.includes("[data-tag-name=\"#ref\" i]"));
  assert.ok(css.includes("opacity: 0.75"));
});

test("mark gate holds in popout windows for both toggle states", () => {
  const savedDocument = global.document;
  const makeGateDocument = () => {
    const classes = new Set();
    return {
      body: {
        classList: {
          add: (name) => classes.add(name),
          remove: (name) => classes.delete(name),
          contains: (name) => classes.has(name),
        },
      },
      _classes: classes,
    };
  };
  const popoutLeaf = (doc) => ({
    view: { file: { path: "other.md" } },
    containerEl: { ownerDocument: doc },
  });
  const mainDoc = makeGateDocument();
  const earlyPopoutDoc = makeGateDocument();
  const leaves = [popoutLeaf(earlyPopoutDoc)];
  const windowOpenHandlers = [];
  const app = makeSurfaceApp({ leaves: () => leaves });
  app.workspace.on = (event, handler) => {
    if (event === "window-open") {
      windowOpenHandlers.push(handler);
    }
    return {};
  };
  global.document = mainDoc;
  try {
    const plugin = new LedgerToolsPlugin(app, {});
    plugin.setupTaskTagMarks();
    const has = (doc) => doc._classes.has("bob-task-tag-marks");
    // Setup mirrors the on state onto the main and early-popout bodies.
    assert.equal(has(mainDoc), true);
    assert.equal(has(earlyPopoutDoc), true);
    assert.ok(windowOpenHandlers.length >= 1, "window-open mirrored");
    // A popout opened after setup inherits the on state.
    const latePopoutDoc = makeGateDocument();
    for (const handler of windowOpenHandlers) {
      handler({ doc: latePopoutDoc }, undefined);
    }
    assert.equal(has(latePopoutDoc), true);
    // Toggle off clears every known body; later popouts stay off.
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.equal(has(mainDoc), false);
    assert.equal(has(earlyPopoutDoc), false);
    assert.equal(has(latePopoutDoc), false);
    const offPopoutDoc = makeGateDocument();
    for (const handler of windowOpenHandlers) {
      handler(undefined, { document: offPopoutDoc });
    }
    assert.equal(has(offPopoutDoc), false);
    // Toggle on restores every known body, including popouts opened while off.
    leaves.push(popoutLeaf(offPopoutDoc));
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.equal(has(mainDoc), true);
    assert.equal(has(earlyPopoutDoc), true);
    assert.equal(has(latePopoutDoc), true);
    assert.equal(has(offPopoutDoc), true);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

const STAGE_CONFIG = Object.freeze({
  preStages: Object.freeze(["terminal", "periods", "browser"]),
  postStages: Object.freeze(["periods"]),
});

function pluginWithStageConfig(config = STAGE_CONFIG) {
  const plugin = pluginWithTaskTag();
  plugin.freshnessConfigSnapshot = () => ({ config, invalid: false });
  return plugin;
}

function stageCtxFor(line) {
  return {
    sourcePath: "gtd_daily.md",
    getSectionInfo: () => ({ text: line }),
  };
}

function makeStageTree({ tags, gaps } = {}) {
  const list = tags || ["#task", "#gtd", "#pre", "#terminal"];
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const anchors = [];
  for (let index = 0; index < list.length; index += 1) {
    if (index > 0) {
      li.appendChild(fx.doc.createTextNode(gaps && gaps[index - 1] !== undefined ? gaps[index - 1] : " "));
    }
    const anchor = makeAnchor(fx, { text: list[index], href: list[index] });
    li.appendChild(anchor);
    anchors.push(anchor);
  }
  return { fx, li, anchors };
}

function stageLabelsIn(li) {
  const found = [];
  const stack = [li];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") {
      continue;
    }
    if (node.nodeType === 1) {
      const classes = String(node.className || "").split(/\s+/);
      if (classes.indexOf(CHECKLIST_STAGE_LABEL_CLASS) !== -1) {
        found.push(node);
      }
    }
    for (const child of node.childNodes || []) {
      stack.push(child);
    }
  }
  return found;
}

test("SL core: stage resolves only for the adjacent winner tag", () => {
  const sl1 = "- [?] #task #gtd #pre #terminal Clean up";
  const info1 = checklistStageLabelForLine(sl1, STAGE_CONFIG);
  assert.ok(info1);
  assert.equal(info1.stage, "terminal");
  assert.equal(info1.kind, "pre");
  assert.equal(info1.stageIndex, 0);
  assert.equal(info1.stageCount, 3);
  assert.equal(sl1.slice(info1.tagFrom, info1.tagTo), "#terminal");

  const sl2 = "- [?] #task #gtd #post #periods Weekly review";
  const info2 = checklistStageLabelForLine(sl2, STAGE_CONFIG);
  assert.ok(info2);
  assert.equal(info2.stage, "periods");
  assert.equal(info2.kind, "post");
  assert.equal(info2.stageIndex, 0);
  assert.equal(info2.stageCount, 1);

  assert.equal(checklistStageLabelForLine("- [?] #task #gtd #pre #brower Weather", STAGE_CONFIG), null);
  assert.equal(checklistStageLabelForLine("- [?] #task #gtd #pre Weather #browser", STAGE_CONFIG), null);
  assert.equal(checklistStageLabelForLine("- [?] #task #gtd #pre #browser #terminal X", STAGE_CONFIG), null);
  assert.equal(checklistStageLabelForLine(sl1, null), null);
  assert.equal(checklistStageLabelForLine(sl1, { preStages: [], postStages: [] }), null);
  assert.equal(checklistStageLabelForLine("- [?] #task #gtd #post #terminal X", STAGE_CONFIG), null);

  const upper = checklistStageLabelForLine("- [?] #task #gtd #pre #TERMINAL Clean", STAGE_CONFIG);
  assert.ok(upper);
  assert.equal(upper.stage, "terminal");

  const withType = checklistStageLabelForLine("- [?] #task #gtd #pre #terminal Do [type:: GTD]", STAGE_CONFIG);
  assert.ok(withType);
  assert.equal(withType.stage, "terminal");
});

test("SL tooltip and aria: stage position, order line, never a double colon", () => {
  assert.equal(
    checklistStageLabelTooltip("terminal", "pre", STAGE_CONFIG),
    "#terminal · PRE stage 1 of 3\nTERMINAL → periods → browser → unstaged",
  );
  assert.equal(
    checklistStageLabelAria("terminal", "pre", STAGE_CONFIG),
    "PRE stage 1 of 3: terminal",
  );
  assert.equal(
    checklistStageLabelTooltip("periods", "post", STAGE_CONFIG),
    "#periods · POST stage 1 of 1\nPERIODS → unstaged",
  );
  assert.equal(
    checklistStageLabelAria("periods", "post", STAGE_CONFIG),
    "POST stage 1 of 1: periods",
  );
  assert.equal(checklistStageOrderLine("pre", STAGE_CONFIG, "terminal"), "TERMINAL → periods → browser → unstaged");
  assert.equal(checklistStageOrderLine("post", STAGE_CONFIG, "periods"), "PERIODS → unstaged");
  for (const text of [
    checklistStageLabelTooltip("terminal", "pre", STAGE_CONFIG),
    checklistStageLabelAria("terminal", "pre", STAGE_CONFIG),
  ]) {
    assert.ok(text.indexOf("::") === -1);
  }
});

test("SL Live Preview: widget extends over the stage tag and reveals on touch", () => {
  const line = "- [?] #task #gtd #pre #terminal Clean up";
  const plugin = pluginWithStageConfig();
  const built = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(built.adds.length, 1);
  assert.deepEqual([built.adds[0].from, built.adds[0].to], [6, 31]);
  assert.equal(line.slice(built.adds[0].from, built.adds[0].to), "#task #gtd #pre #terminal");
  const widget = built.adds[0].value.widget;
  assert.equal(widget.stage, "terminal");
  assert.ok(widget.key.indexOf("terminal") !== -1);
  const rebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(widget.eq(rebuilt.adds[0].value.widget), true);

  for (const selection of [{ from: 6, to: 6 }, { from: 22, to: 22 }, { from: 30, to: 30 }]) {
    assert.equal(
      plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], selection: [selection] })).adds.length,
      0,
      JSON.stringify(selection),
    );
  }

  const plain = pluginWithTaskTag();
  const withoutStage = plain.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(withoutStage.adds.length, 1);
  assert.deepEqual([withoutStage.adds[0].from, withoutStage.adds[0].to], [6, 21]);
});

test("SL Reading view: stage hides in place and renders the quiet label", () => {
  const line = "- [?] #task #gtd #pre #terminal Clean up";
  const plugin = pluginWithStageConfig();
  const { fx, li, anchors } = makeStageTree({});
  plugin.renderTaskTagMarksIn(fx.root, stageCtxFor(line));
  assert.ok(anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre));
  assert.equal(anchors[0].getAttribute("aria-label"), "PRE stage 1 of 3: terminal");
  assert.equal(anchors[0].getAttribute("title"), "#terminal · PRE stage 1 of 3\nTERMINAL → periods → browser → unstaged");
  assert.ok(anchors[1].className.includes(CHECKLIST_TASK_HIDDEN_CLASS));
  assert.ok(anchors[2].className.includes(CHECKLIST_TASK_HIDDEN_CLASS));
  assert.ok(anchors[3].className.includes(CHECKLIST_TASK_HIDDEN_CLASS));
  const labels = stageLabelsIn(li);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].textContent, "terminal");
  plugin.renderTaskTagMarksIn(fx.root, stageCtxFor(line));
  assert.equal(stageLabelsIn(li).length, 1);

  const typo = makeStageTree({ tags: ["#task", "#gtd", "#pre", "#brower"] });
  plugin.renderTaskTagMarksIn(typo.fx.root, stageCtxFor("- [?] #task #gtd #pre #brower Weather"));
  assert.ok(typo.anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre));
  assert.equal(typo.anchors[3].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
  assert.equal(stageLabelsIn(typo.li).length, 0);

  const conflict = makeStageTree({ tags: ["#task", "#gtd", "#pre", "#browser", "#terminal"] });
  plugin.renderTaskTagMarksIn(conflict.fx.root, stageCtxFor("- [?] #task #gtd #pre #browser #terminal X"));
  assert.ok(conflict.anchors[0].className.includes(CHECKLIST_TASK_MARK_CLASSES.pre));
  assert.equal(conflict.anchors[3].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
  assert.equal(conflict.anchors[4].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
  assert.equal(stageLabelsIn(conflict.li).length, 0);
});

test("SL toggle and Tasks rows: off restores pills, Tasks rows keep native pills", () => {
  const line = "- [?] #task #gtd #pre #terminal Clean up";
  const savedDocument = global.document;
  const { fx, li, anchors } = makeStageTree({});
  global.document = { body: fx.root, createElement: fx.doc.createElement.bind(fx.doc) };
  try {
    const plugin = pluginWithStageConfig();
    plugin.renderTaskTagMarksIn(fx.root, stageCtxFor(line));
    assert.equal(stageLabelsIn(li).length, 1);
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.equal(anchors[0].className.includes("bob-task-tag-mark"), false);
    assert.equal(anchors[3].className.includes(CHECKLIST_TASK_HIDDEN_CLASS), false);
    assert.equal(stageLabelsIn(li).length, 0);
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.equal(stageLabelsIn(li).length, 1);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }

  const tasksFx = fakeRenderTree();
  const tasksLi = tasksFx.makeEl("li");
  tasksLi.className = "plugin-tasks-list-item task-list-item";
  const desc = tasksFx.makeEl("div");
  desc.className = "task-description";
  tasksLi.appendChild(desc);
  tasksFx.root.appendChild(tasksLi);
  const tasksAnchor = makeAnchor(tasksFx, { text: "#task" });
  desc.appendChild(tasksAnchor);
  assert.equal(taskTagMarkElementEligible(tasksAnchor, tasksFx.root), false);
});

test("SL stage label CSS contract: small caps teal, Tasks rows untouched, closed fades", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  assert.ok(css.includes(".bob-checklist-stage-label"));
  assert.ok(css.includes("font-variant-caps: all-small-caps"));
  assert.ok(css.includes("letter-spacing: 0.06em"));
  assert.ok(css.includes("color: var(--bob-task-tag-color, var(--bob-task-tag-hue))"));
  assert.ok(css.includes("opacity: 0.85"));
  assert.ok(css.includes('li.task-list-item[data-task="x"] .bob-checklist-stage-label'));
  assert.ok(css.includes('.HyperMD-task-line[data-task="x"] .bob-checklist-stage-label'));
  assert.ok(css.includes("opacity: 0.75"));
  assert.equal(css.includes(".plugin-tasks-list-item") && css.includes("bob-checklist-stage-label") && /plugin-tasks-list-item[^}]*bob-checklist-stage-label/.test(css), false);
});

const PRJ_TOOLTIP =
  "#task #prj \u00b7 project lifecycle task\nStates what done means for this project";
const PRJ_LABEL = "Project task";
const HIDE_TOOLTIP =
  "#hide \u00b7 hidden from review and lanes\nbob writes and removes this tag";
const HIDE_LABEL = "Hidden from review";

function kindSpans(line) {
  return taskTagMarkRanges(line).map((range) => [range.from, range.to, range.kind]);
}

test("PJ vectors verbatim: the #task #prj pair yields one prj range spanning both tokens", () => {
  assert.equal(PRJ_TASK_TAG_TEXT, "#prj");
  assert.equal(PRJ_TASK_MARK_TOOLTIP, PRJ_TOOLTIP);
  assert.equal(PRJ_TASK_MARK_LABEL, PRJ_LABEL);
  assert.ok(PRJ_TOOLTIP.indexOf("::") === -1);
  assert.ok(PRJ_LABEL.indexOf("::") === -1);

  assert.deepEqual(kindSpans("- [ ] #task #prj Ship the project outcome! ^prj"), [
    [6, 16, "prj"],
  ]);
  assert.deepEqual(kindSpans("- [x] #task #prj Done project ^prj"), [[6, 16, "prj"]]);
  assert.deepEqual(kindSpans("- [ ] #task #PRJ Loud ^prj"), [[6, 16, "prj"]]);
  assert.deepEqual(kindSpans("- [ ] #task   #prj Extra spaces ^prj"), [[6, 18, "prj"]]);
  assert.deepEqual(kindSpans("- [ ] #task #project Not a project"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #task #prj_is_blocked Odd"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #prj #task Reversed"), [[11, 16, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #task Fix the #prj renderer"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- #task #prj Not a task line"), []);
  assert.deepEqual(kindSpans("- [ ] #task #ref #prj Odd"), [[6, 16, "ref"]]);
  assert.deepEqual(kindSpans("- [ ] Note `#task #prj` here"), []);
  assert.equal(prjTaskPairEnd("- [ ] #task #prj Ship", 11), 16);
  assert.equal(prjTaskPairEnd("- [ ] #task #project No", 11), -1);
  assert.equal(prjTaskPairEnd("- [ ] #task #prj_is_blocked No", 11), -1);
  assert.equal(prjTaskPairEnd("- [ ] #task#prj No", 11), -1);
  assert.equal(prjTaskPairEnd("- [ ] #task", 11), -1);
  assert.equal(prjTaskPairEnd(null, 11), -1);
});

test("HD vectors: exact #hide tokens on task lines become hide ranges", () => {
  assert.equal(HIDE_TAG_TEXT, "#hide");
  assert.equal(HIDE_TAG_MARK_TOOLTIP, HIDE_TOOLTIP);
  assert.equal(HIDE_TAG_MARK_LABEL, HIDE_LABEL);
  assert.ok(HIDE_TOOLTIP.indexOf("::") === -1);
  assert.ok(HIDE_LABEL.indexOf("::") === -1);

  const hd1 = "- [ ] #task #prj Ship it [scheduled:: 2026-07-16] #hide ^prj";
  const hideAt = hd1.indexOf("#hide");
  assert.deepEqual(kindSpans(hd1), [
    [6, 16, "prj"],
    [hideAt, hideAt + 5, "hide"],
  ]);
  const hd2 = "- [ ] #task #ref [[lib/papers/x.pdf]] #hide ^ref";
  const hide2 = hd2.indexOf("#hide");
  assert.deepEqual(kindSpans(hd2), [
    [6, 16, "ref"],
    [hide2, hide2 + 5, "hide"],
  ]);
  const hd3 = "- [ ] #task Plan trip #hide [priority:: high] ^trip";
  const hide3 = hd3.indexOf("#hide");
  assert.deepEqual(kindSpans(hd3), [
    [6, 11, "task"],
    [hide3, hide3 + 5, "hide"],
  ]);
  assert.deepEqual(kindSpans("- [ ] #task A #hidden B"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #task A #hideaway B"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #task A #hide/x B"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- [ ] #task A #Hide B"), [[6, 11, "task"]]);
  assert.deepEqual(kindSpans("- #hide bullet"), []);
  assert.deepEqual(kindSpans("Paragraph #hide text"), []);
  assert.deepEqual(kindSpans("- [ ] #task Note `#hide` here"), [[6, 11, "task"]]);
  assert.deepEqual(
    hideTagTokenRanges("- [ ] #task A #hide B").map((range) => [range.from, range.to]),
    [[14, 19]],
  );
  assert.deepEqual(hideTagTokenRanges("- [ ] #task A #hidden B"), []);
  assert.deepEqual(hideTagTokenRanges(null), []);
});

test("Live Preview prj decorations replace the whole pair; hide is its own widget", () => {
  const plugin = pluginWithTaskTag();
  const line = "- [ ] #task #prj Ship the project outcome! ^prj";
  const built = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(built.adds.length, 1);
  assert.equal(built.adds[0].from, 6);
  assert.equal(built.adds[0].to, 16);
  const widget = built.adds[0].value.widget;
  assert.match(widget.key, /^prj-task-mark\|/);
  const rebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [line] }));
  assert.equal(widget.eq(rebuilt.adds[0].value.widget), true);
  const hash = plugin.buildTaskTagMarkDecorations(
    makeView({ lines: ["- [ ] #task Plain"] }),
  ).adds[0].value.widget;
  assert.equal(widget.eq(hash), false);

  for (const sel of [
    { from: 6, to: 6 },
    { from: 11, to: 11 },
    { from: 12, to: 12 },
    { from: 16, to: 16 },
    { from: 0, to: 20 },
  ]) {
    assert.equal(
      plugin.buildTaskTagMarkDecorations(makeView({ lines: [line], selection: [sel] }))
        .adds.length,
      0,
      JSON.stringify(sel),
    );
  }
  assert.equal(
    plugin.buildTaskTagMarkDecorations(
      makeView({ lines: ["- [ ] Note `#task #prj` here"], treeTag: "inline" }),
    ).adds.length,
    0,
  );

  const hideLine = "- [ ] #task Plan trip #hide [priority:: high] ^trip";
  const hideFrom = hideLine.indexOf("#hide");
  const hideBuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [hideLine] }));
  assert.deepEqual(
    hideBuilt.adds.map((add) => [add.from, add.to, add.value.widget.key.split("|")[0]]),
    [
      [6, 11, "task-tag-mark"],
      [hideFrom, hideFrom + 5, "hide-tag-mark"],
    ],
  );
  const hideWidget = hideBuilt.adds[1].value.widget;
  const hideRebuilt = plugin.buildTaskTagMarkDecorations(makeView({ lines: [hideLine] }));
  assert.equal(hideWidget.eq(hideRebuilt.adds[1].value.widget), true);
  assert.equal(hideWidget.eq(hash), false);
  assert.equal(
    plugin.buildTaskTagMarkDecorations(
      makeView({ lines: [hideLine], selection: [{ from: hideFrom, to: hideFrom }] }),
    ).adds.length,
    1,
  );
});

test("prj and hide element structure: classes, labels, tooltips, no double colon", () => {
  const doc = fakeElementDoc();
  const prj = buildTaskTagMarkElement(doc, "prj");
  assert.ok(prj);
  assert.equal(prj.attrs.class, "bob-task-tag-mark " + PRJ_TASK_MARK_CLASS);
  assert.equal(prj.attrs.role, "img");
  assert.equal(prj.attrs["aria-label"], PRJ_LABEL);
  assert.equal(prj.attrs.title, PRJ_TOOLTIP);
  assert.equal(prj.attrs["data-tooltip-position"], "top");
  assert.equal(prj.children.length, 0);
  const hide = buildTaskTagMarkElement(doc, "hide");
  assert.ok(hide);
  assert.equal(hide.attrs.class, "bob-task-tag-mark " + HIDE_TAG_MARK_CLASS);
  assert.equal(hide.attrs.role, "img");
  assert.equal(hide.attrs["aria-label"], HIDE_LABEL);
  assert.equal(hide.attrs.title, HIDE_TOOLTIP);
  assert.equal(hide.attrs["data-bob-type"], undefined);
});

function makePrjPairTree({ prjText = "#prj", gap = " ", taskText = "#task" } = {}) {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const task = makeAnchor(fx, { text: taskText, href: taskText });
  li.appendChild(task);
  li.appendChild(fx.doc.createTextNode(gap));
  const prj = makeAnchor(fx, { text: prjText, href: prjText });
  li.appendChild(prj);
  return { fx, li, task, prj };
}

function makeHideTree({ hideText = "#hide", inTask = true, tasksRow = false } = {}) {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = tasksRow
    ? "plugin-tasks-list-item"
    : inTask
      ? "task-list-item"
      : "plain";
  fx.root.appendChild(li);
  let host = li;
  if (tasksRow) {
    const desc = fx.makeEl("span");
    desc.className = "task-description";
    li.appendChild(desc);
    host = desc;
  }
  const hide = makeAnchor(fx, { text: hideText, href: hideText });
  host.appendChild(hide);
  return { fx, li, hide };
}

test("PR1-PR4: the #task anchor becomes the target and the adjacent #prj anchor hides", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };
  const { fx, task, prj } = makePrjPairTree();
  assert.equal(taskTagMarkElementEligible(task, fx.root), true);
  assert.equal(isPrjTagAnchor(prj), true);
  assert.equal(prjTaskPairAnchor(task), prj);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  const classes = String(task.className || "").split(/\s+/);
  assert.ok(classes.includes("bob-task-tag-mark"));
  assert.ok(classes.includes(PRJ_TASK_MARK_CLASS));
  assert.equal(task.getAttribute("aria-label"), PRJ_LABEL);
  assert.equal(task.getAttribute("title"), PRJ_TOOLTIP);
  assert.ok(
    String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
  );
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.ok(
    String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
  );

  const loud = makePrjPairTree({ prjText: "#PRJ", gap: "  " });
  assert.equal(prjTaskPairAnchor(loud.task), loud.prj);
  plugin.renderTaskTagMarksIn(loud.fx.root, ctx);
  assert.ok(
    String(loud.task.className || "").split(/\s+/).includes(PRJ_TASK_MARK_CLASS),
  );

  const broken = makePrjPairTree({ gap: " and " });
  assert.equal(prjTaskPairAnchor(broken.task), null);
  plugin.renderTaskTagMarksIn(broken.fx.root, ctx);
  const brokenClasses = String(broken.task.className || "").split(/\s+/);
  assert.ok(brokenClasses.includes("bob-task-tag-mark"));
  assert.ok(!brokenClasses.includes(PRJ_TASK_MARK_CLASS));
  assert.ok(
    !String(broken.prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
  );

  const rev = fakeRenderTree();
  const revLi = rev.makeEl("li");
  revLi.className = "task-list-item";
  rev.root.appendChild(revLi);
  const first = makeAnchor(rev, { text: "#prj", href: "#prj" });
  revLi.appendChild(first);
  revLi.appendChild(rev.doc.createTextNode(" "));
  const second = makeAnchor(rev);
  revLi.appendChild(second);
  plugin.renderTaskTagMarksIn(rev.root, ctx);
  assert.ok(
    String(second.className || "").split(/\s+/).includes("bob-task-tag-mark"),
  );
  assert.ok(
    !String(second.className || "").split(/\s+/).includes(PRJ_TASK_MARK_CLASS),
  );
  assert.ok(
    !String(first.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
  );
});

test("HR1-HR3: #hide annotates in place on a task li and stays CSS-only in Tasks rows", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "a.md" };
  const { fx, hide } = makeHideTree();
  assert.equal(isHideTagAnchor(hide), true);
  assert.equal(hideTagMarkElementEligible(hide, fx.root), true);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  const classes = String(hide.className || "").split(/\s+/);
  assert.ok(classes.includes("bob-task-tag-mark"));
  assert.ok(classes.includes(HIDE_TAG_MARK_CLASS));
  assert.equal(hide.getAttribute("aria-label"), HIDE_LABEL);
  assert.equal(hide.getAttribute("title"), HIDE_TOOLTIP);
  assert.equal(hide.getAttribute("data-bob-type"), null);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.ok(String(hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS));

  const plain = makeHideTree({ inTask: false });
  assert.equal(hideTagMarkElementEligible(plain.hide, plain.fx.root), false);
  plugin.renderTaskTagMarksIn(plain.fx.root, ctx);
  assert.ok(
    !String(plain.hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS),
  );

  const tasks = makeHideTree({ tasksRow: true });
  assert.equal(hideTagMarkElementEligible(tasks.hide, tasks.fx.root), false);
  plugin.renderTaskTagMarksIn(tasks.fx.root, ctx);
  assert.ok(
    !String(tasks.hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS),
  );
  assert.equal(isHideTagAnchor(makeAnchor(fakeRenderTree(), { text: "#Hide", href: "#Hide" })), false);
});

test("PR3/HR4 toggle strips project and hide marks document-wide and re-annotates", () => {
  const savedDocument = global.document;
  const { fx, task, prj } = makePrjPairTree();
  const hideTree = makeHideTree();
  fx.root.appendChild(hideTree.li);
  const body = fx.root;
  body.querySelectorAll = (selector) => {
    const wants = String(selector || "")
      .split(".")
      .filter((part) => part !== "" && part !== "a" && part !== "tag" && part !== "span");
    const found = [];
    const stack = [body];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node.nodeType === 1) {
        const classes = String(node.className || "").split(/\s+/);
        if (wants.every((want) => classes.includes(want))) {
          found.push(node);
        }
      }
      for (const child of node.childNodes || []) {
        stack.push(child);
      }
    }
    return found;
  };
  global.document = { body, createElement: fx.doc.createElement.bind(fx.doc) };
  try {
    const plugin = pluginWithTaskTag();
    plugin.renderTaskTagMarksIn(fx.root, { sourcePath: "a.md" });
    assert.ok(String(task.className || "").split(/\s+/).includes(PRJ_TASK_MARK_CLASS));
    assert.ok(
      String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
    );
    assert.ok(
      String(hideTree.hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS),
    );
    assert.equal(plugin.toggleTaskTagMarks(), false);
    assert.ok(
      !String(task.className || "").split(/\s+/).includes(PRJ_TASK_MARK_CLASS),
    );
    assert.ok(
      !String(task.className || "").split(/\s+/).includes("bob-task-tag-mark"),
    );
    assert.ok(
      !String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
    );
    assert.ok(
      !String(hideTree.hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS),
    );
    assert.equal(plugin.toggleTaskTagMarks(), true);
    assert.ok(String(task.className || "").split(/\s+/).includes(PRJ_TASK_MARK_CLASS));
    assert.ok(
      String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
    );
    assert.ok(
      String(hideTree.hide.className || "").split(/\s+/).includes(HIDE_TAG_MARK_CLASS),
    );
    assert.equal(annotatePrjTaskMark(task, prj), true);
    assert.equal(stripPrjTaskHidden(prj), true);
    assert.ok(
      !String(prj.className || "").split(/\s+/).includes(PRJ_TASK_HIDDEN_CLASS),
    );
    assert.equal(annotatePrjTaskMark(null, prj), false);
    assert.equal(stripPrjTaskHidden(null), false);
    assert.equal(prjTaskPairAnchor(null), null);
    assert.equal(isPrjTagAnchor(null), false);
    assert.equal(annotateHideTagMark(null), false);
    assert.equal(isHideTagAnchor(null), false);
  } finally {
    if (savedDocument === undefined) {
      delete global.document;
    } else {
      global.document = savedDocument;
    }
  }
});

test("styles.css contract for project and hidden marks: glyphs, variants, ink, Tasks rows", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const count = (needle) => css.split(needle).length - 1;
  assert.equal(count("--bob-prj-task-glyph:"), 1);
  assert.equal(count("--bob-hide-tag-glyph:"), 1);
  const prjGlyphAt = css.indexOf("--bob-prj-task-glyph:");
  const prjGlyphLine = css.slice(prjGlyphAt, css.indexOf(";", prjGlyphAt) + 1);
  assert.ok(prjGlyphLine.indexOf("viewBox='0 0 16 16'") !== -1);
  assert.ok(prjGlyphLine.indexOf("stroke-width='1.8'") !== -1);
  assert.ok(prjGlyphLine.indexOf("cx='8' cy='8' r='5.7'") !== -1);
  assert.ok(prjGlyphLine.indexOf("cx='8' cy='8' r='1.7'") !== -1);
  const hideGlyphAt = css.indexOf("--bob-hide-tag-glyph:");
  const hideGlyphLine = css.slice(hideGlyphAt, css.indexOf(";", hideGlyphAt) + 1);
  assert.ok(hideGlyphLine.indexOf("M1.9 8") !== -1);
  assert.ok(hideGlyphLine.indexOf("M2.6 2.6") !== -1);
  assert.ok(css.indexOf("--bob-hide-tag-ink: var(--text-muted)") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks .bob-task-tag-mark.bob-prj-task-mark::before") !== -1,
  );
  assert.ok(css.indexOf("mask-image: var(--bob-prj-task-glyph)") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks .bob-task-tag-mark.bob-hide-tag-mark::before") !== -1,
  );
  assert.ok(css.indexOf("mask-image: var(--bob-hide-tag-glyph)") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks a.tag.bob-prj-task-hidden") !== -1,
  );
  const hiddenAt = css.indexOf("body.bob-task-tag-marks a.tag.bob-prj-task-hidden");
  assert.ok(css.slice(hiddenAt, hiddenAt + 300).indexOf("display: none") !== -1);
  assert.ok(css.indexOf('[data-tag-name="#prj" i]') !== -1);
  assert.ok(css.indexOf('[data-tag-name="#hide"]') !== -1);
  assert.ok(css.indexOf(".bob-task-tag-mark[data-bob-type].bob-prj-task-mark::after") !== -1);
  assert.ok(
    css.indexOf(".bob-task-tag-mark[data-bob-type].bob-hide-tag-mark::after") === -1,
  );
});

const {
  CHAPTER_TASK_TAG_TEXT,
  CHAPTER_TASK_MARK_TOOLTIP,
  CHAPTER_TASK_MARK_LABEL,
  CHAPTER_TASK_MARK_CLASS,
  CHAPTER_TASK_HIDDEN_CLASS,
  chapterTaskPairEnd,
  isChapterTaskTagAnchor,
  chapterTaskPairAnchor,
  annotateChapterTaskMark,
  stripChapterTaskHidden,
  buildChapterTaskTagElement,
  ChapterTaskMarkWidget,
} = helpers;

const CHAPTER_TOOLTIP = "#task #chapter \u00b7 Chapter task \u00b7 \u2318\u21b5 opens chapter source";
const CHAPTER_LABEL = "Chapter task";

test("chapter mark identity: bookmark constants stay tooltip-safe", () => {
  assert.equal(CHAPTER_TASK_TAG_TEXT, "#chapter");
  assert.equal(CHAPTER_TASK_MARK_TOOLTIP, CHAPTER_TOOLTIP);
  assert.equal(CHAPTER_TASK_MARK_LABEL, CHAPTER_LABEL);
  assert.equal(CHAPTER_TASK_MARK_CLASS, "bob-chapter-task-mark");
  assert.equal(CHAPTER_TASK_HIDDEN_CLASS, "bob-chapter-task-hidden");
  assert.ok(CHAPTER_TOOLTIP.indexOf("::") === -1);
});

test("chapter pair end: exact token only, ref/prj exclusions preserved", () => {
  assert.equal(chapterTaskPairEnd("- [ ] #task #chapter x", 11), 20);
  assert.equal(chapterTaskPairEnd("- [ ] #task   #chapter x", 11), 22);
  assert.equal(chapterTaskPairEnd("- [ ] #task #chapters x", 11), -1);
  assert.equal(chapterTaskPairEnd("- [ ] #task #chapter/sub x", 11), -1);
  assert.equal(chapterTaskPairEnd("- [ ] #task #Chapter x", 11), -1);
  assert.equal(chapterTaskPairEnd("- [ ] #task#chapter x", 11), -1);
  assert.equal(chapterTaskPairEnd("- [ ] #task #chapter!", 11), 20);
  assert.equal(chapterTaskPairEnd("- [ ] #task", 11), -1);
  assert.equal(chapterTaskPairEnd(null, 11), -1);
  assert.equal(chapterTaskPairEnd("- [ ] #task #chapter x", null), -1);
});

test("chapter ranges: exact pair on task lines, precedence after ref/prj", () => {
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #chapter Read ch 5 ^ch5")), [[6, 20]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #chapters Read")), [[6, 11]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #chapter/sub Read")), [[6, 11]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #Chapter Read")), [[6, 11]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #chapter alone")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] packing #task")), [[14, 19]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("#task #chapter not a task")), []);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #ref #chapter Read")), [[6, 16]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #prj #chapter Build")), [[6, 16]]);
  const checklistOnly = taskTagMarkRanges("- [ ] #task #gtd #pre Run");
  assert.deepEqual(rangeList(checklistOnly), [[6, 21]]);
  assert.equal(checklistOnly[0].kind, "pre");
  assert.deepEqual(rangeList(taskTagMarkRanges("- [ ] #task #chapter #gtd #pre Run")), [[6, 20]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("- [x] #task #chapter Done ^ch1")), [[6, 20]]);
  assert.deepEqual(rangeList(taskTagMarkRanges("> - [ ] #task #chapter Quoted")), [[8, 22]]);
  const typed = taskTagMarkRanges("- [ ] #task #chapter [type:: HISTORY] Read");
  assert.equal(typed.length, 1);
  assert.equal(typed[0].kind, "chapter");
  assert.equal(typed[0].type, "HISTORY");
});

test("chapter anchors: exact anchor, whitespace-gap partner, annotation", () => {
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const task = makeAnchor(fx);
  li.appendChild(task);
  li.appendChild(fx.doc.createTextNode(" "));
  const chapter = makeAnchor(fx, { text: "#chapter", href: "#chapter" });
  li.appendChild(chapter);
  assert.equal(isChapterTaskTagAnchor(chapter), true);
  assert.equal(isChapterTaskTagAnchor(task), false);
  assert.equal(isChapterTaskTagAnchor(makeAnchor(fx, { text: "#Chapter", href: "#Chapter" })), false);
  assert.equal(isChapterTaskTagAnchor(makeAnchor(fx, { text: "#chapters", href: "#chapters" })), false);
  assert.equal(isChapterTaskTagAnchor(null), false);
  assert.equal(chapterTaskPairAnchor(task), chapter);
  assert.equal(chapterTaskPairAnchor(null), null);
  assert.equal(annotateChapterTaskMark(task, chapter, null, false), true);
  assert.ok(task.className.split(/\s+/).includes("bob-task-tag-mark"));
  assert.ok(task.className.split(/\s+/).includes(CHAPTER_TASK_MARK_CLASS));
  assert.equal(task.getAttribute("aria-label"), CHAPTER_LABEL);
  assert.equal(task.getAttribute("title"), CHAPTER_TOOLTIP);
  assert.ok(chapter.className.split(/\s+/).includes(CHAPTER_TASK_HIDDEN_CLASS));
  assert.equal(annotateChapterTaskMark(null, chapter, null, false), false);

  const fxGap = fakeRenderTree();
  const liGap = fxGap.makeEl("li");
  liGap.className = "task-list-item";
  fxGap.root.appendChild(liGap);
  const taskGap = makeAnchor(fxGap);
  liGap.appendChild(taskGap);
  liGap.appendChild(fxGap.doc.createTextNode(" and "));
  const chapterGap = makeAnchor(fxGap, { text: "#chapter", href: "#chapter" });
  liGap.appendChild(chapterGap);
  assert.equal(chapterTaskPairAnchor(taskGap), null);

  assert.equal(stripChapterTaskHidden(chapter), true);
  assert.ok(!chapter.className.split(/\s+/).includes(CHAPTER_TASK_HIDDEN_CLASS));
  assert.equal(stripChapterTaskHidden(null), false);
  assert.equal(stripTaskTagMark(task), true);
  assert.ok(!task.className.split(/\s+/).includes(CHAPTER_TASK_MARK_CLASS));
  assert.ok(!task.className.split(/\s+/).includes("bob-task-tag-mark"));
});

test("chapter builder and widget: bookmark element plus stable keys", () => {
  const fx = fakeRenderTree();
  const el = buildChapterTaskTagElement(fx.doc, null, false);
  assert.ok(el);
  assert.equal(el.getAttribute("class"), "bob-task-tag-mark " + CHAPTER_TASK_MARK_CLASS);
  assert.equal(el.getAttribute("role"), "img");
  assert.equal(el.getAttribute("aria-label"), CHAPTER_LABEL);
  assert.equal(el.getAttribute("title"), CHAPTER_TOOLTIP);
  assert.equal(el.getAttribute("data-tooltip-position"), "top");
  assert.equal(buildChapterTaskTagElement(null, null, false), null);
  const wrapped = buildTaskTagMarkElement(fx.doc, "chapter", null, false);
  assert.ok(wrapped);
  assert.equal(wrapped.getAttribute("aria-label"), CHAPTER_LABEL);
  const plain = buildTaskTagMarkElement(fx.doc, "task", null, false);
  assert.ok(plain);
  assert.ok(!String(plain.getAttribute("class") || "").split(/\s+/).includes(CHAPTER_TASK_MARK_CLASS));
  assert.ok(ChapterTaskMarkWidget);
  const first = new ChapterTaskMarkWidget(null, false);
  const second = new ChapterTaskMarkWidget(null, false);
  assert.ok(first.eq(second));
  assert.ok(!first.eq({ key: first.key }));
});

test("chapter rendered views: bookmark annotates, ref keeps precedence", () => {
  const plugin = pluginWithTaskTag();
  const ctx = { sourcePath: "books/example.md" };
  const fx = fakeRenderTree();
  const li = fx.makeEl("li");
  li.className = "task-list-item";
  fx.root.appendChild(li);
  const task = makeAnchor(fx);
  li.appendChild(task);
  li.appendChild(fx.doc.createTextNode(" "));
  const chapter = makeAnchor(fx, { text: "#chapter", href: "#chapter" });
  li.appendChild(chapter);
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.equal(annotatedAnchors(fx).length, 1);
  assert.equal(task.getAttribute("aria-label"), CHAPTER_LABEL);
  assert.equal(task.getAttribute("title"), CHAPTER_TOOLTIP);
  assert.ok(chapter.className.split(/\s+/).includes(CHAPTER_TASK_HIDDEN_CLASS));
  plugin.renderTaskTagMarksIn(fx.root, ctx);
  assert.equal(annotatedAnchors(fx).length, 1);

  const fxRef = fakeRenderTree();
  const liRef = fxRef.makeEl("li");
  liRef.className = "task-list-item";
  fxRef.root.appendChild(liRef);
  const taskRef = makeAnchor(fxRef);
  liRef.appendChild(taskRef);
  liRef.appendChild(fxRef.doc.createTextNode(" "));
  const refAnchor = makeAnchor(fxRef, { text: "#ref", href: "#ref" });
  liRef.appendChild(refAnchor);
  liRef.appendChild(fxRef.doc.createTextNode(" "));
  liRef.appendChild(makeAnchor(fxRef, { text: "#chapter", href: "#chapter" }));
  plugin.renderTaskTagMarksIn(fxRef.root, ctx);
  assert.ok(taskRef.className.split(/\s+/).includes("bob-ref-task-mark"));
  assert.ok(!taskRef.className.split(/\s+/).includes(CHAPTER_TASK_MARK_CLASS));
});

test("styles.css contract for chapter marks: bookmark glyph, hiding, resting", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
    "utf8",
  );
  const count = (needle) => css.split(needle).length - 1;
  assert.equal(count("--bob-chapter-task-glyph:"), 1);
  const glyphAt = css.indexOf("--bob-chapter-task-glyph:");
  const glyphLine = css.slice(glyphAt, css.indexOf(";", glyphAt) + 1);
  assert.ok(glyphLine.indexOf("viewBox='0 0 16 16'") !== -1);
  assert.ok(glyphLine.indexOf("stroke-width='1.8'") !== -1);
  assert.ok(
    css.indexOf("body.bob-task-tag-marks .bob-task-tag-mark.bob-chapter-task-mark::before") !== -1,
  );
  assert.ok(css.indexOf("mask-image: var(--bob-chapter-task-glyph)") !== -1);
  assert.ok(css.indexOf("body.bob-task-tag-marks a.tag.bob-chapter-task-hidden") !== -1);
  const hiddenAt = css.indexOf("body.bob-task-tag-marks a.tag.bob-chapter-task-hidden");
  assert.ok(css.slice(hiddenAt, hiddenAt + 300).indexOf("display: none") !== -1);
  assert.ok(
    css.indexOf('li.task-list-item[data-task="x"] .bob-task-tag-mark.bob-chapter-task-mark') !== -1,
  );
  assert.ok(
    css.indexOf(".bob-task-tag-mark[data-bob-type].bob-chapter-task-mark::before") !== -1,
  );
  assert.ok(
    css.indexOf(".bob-task-tag-mark[data-bob-type].bob-chapter-task-mark::after") !== -1,
  );
});

const AGENT_TOOLTIP = "#agent · armed for SASE dispatch\nSpace g to toggle";

test("AG1–AG5: exact agent tokens on tracked rows, independent of identity and type", () => {
  assert.deepEqual(kindSpans("- [?] #task #agent!"), [[6, 11, "task"], [12, 18, "agent"]]);
  assert.deepEqual(kindSpans("- [x] #agent #task #ref"), [[6, 12, "agent"], [13, 23, "ref"]]);
  assert.deepEqual(kindSpans("> 1. [/] #task 🧭\t#agent #agent"), [
    [9, 14, "task"], [18, 24, "agent"], [25, 31, "agent"],
  ]);
  for (const other of [
    "#Agent", "#AGENT", "#agent_plan", "#agent_research", "#agents", "#agent/sub",
    "#agent-x", "#agent2", "#agenté", "#agent𐐀", "foo#agent", "(#agent)", "`#agent`",
  ]) {
    assert.deepEqual(kindSpans("- [ ] #task " + other), [[6, 11, "task"]], other);
  }
  for (const line of ["#task #agent", "- #task #agent", "- [ ] #agent", "- [ ] #tasks #agent"]) {
    assert.deepEqual(kindSpans(line), [], line);
  }
});

test("AG6: Live Preview reveals on inclusive touch and click, skips code and source mode", () => {
  const plugin = pluginWithTaskTag();
  const lines = ["- [*] #task #agent [type:: FIX]"];
  const widgets = (options) => plugin.buildTaskTagMarkDecorations(makeView({ lines, ...options })).adds;
  const mark = widgets()[1];
  assert.deepEqual([mark.from, mark.to], [12, 18]);
  const widget = mark.value.widget;
  assert.ok(widget.eq(widgets()[1].value.widget));
  assert.equal(widget.eq(widgets()[0].value.widget), false);
  for (const [from, to] of [[12, 12], [15, 15], [18, 18], [0, 24]]) {
    assert.ok(!widgets({ selection: [{ from, to }] }).some((add) => add.from === 12));
  }
  assert.equal(widgets({ selection: [{ from: 19, to: 19 }] }).length, 2);
  for (const treeTag of ["inline", "codeblock"]) assert.equal(widgets({ treeTag }).length, 0);
  assert.equal(widgets({ live: false }).length, 0);
  const saved = global.document;
  try {
    global.document = fakeElementDoc();
    const view = makeView({ lines });
    const el = widget.toDOM(view);
    assert.equal(el.attrs.class, "bob-task-tag-mark bob-agent-tag-mark");
    assert.equal(el.attrs.role, "img");
    assert.equal(el.attrs.title, AGENT_TOOLTIP);
    assert.equal(el.attrs["aria-label"], AGENT_TOOLTIP);
    assert.equal(el.attrs["data-bob-type"], undefined);
    el.handlers.mousedown({});
    assert.deepEqual(view.dispatched, [{ selection: { anchor: view.posAtDOM(el) } }]);
    assert.ok(view.focused);
  } finally {
    global.document = saved;
  }
});

test("AR1–AR3: the native #agent link survives Reading view, refresh and toggle", () => {
  const fx = fakeRenderTree();
  const plugin = pluginWithTaskTag();
  const agent = (text = "#agent", href = text) => makeAnchor(fx, { text, href });
  const link = agent();
  const li = makeTaskLi(fx, link);
  li.appendChild(fx.doc.createTextNode(" "));
  li.appendChild(makeAnchor(fx));
  const untouched = [
    li.appendChild(agent("#agent_plan")), li.appendChild(agent("#agent_research")),
    li.appendChild(agent("#Agent")), li.appendChild(agent("#agent", "#agents")),
    li.appendChild(fx.makeEl("code")).appendChild(agent()),
    li.appendChild(fx.makeEl("li")).appendChild(agent()),
    makeTaskLi(fx, agent()).childNodes[0],
  ];
  const query = makeTaskLi(fx, makeAnchor(fx));
  query.classList.add("plugin-tasks-list-item");
  query.setAttribute("data-line", "0");
  const result = fx.root.appendChild(fx.makeEl("ul"));
  result.classList.add("plugin-tasks-query-result");
  result.appendChild(query);
  untouched.push(query.appendChild(agent()));
  const wrapped = makeTaskLi(fx, makeAnchor(fx));
  wrapped.setAttribute("data-line", "1");
  wrapped.classList.add("plugin-tasks-list-item");
  const redrawn = wrapped.appendChild(agent());
  const saved = global.document;
  try {
    global.document = { body: fx.root };
    for (let pass = 0; pass < 2; pass++) plugin.renderTaskTagMarksIn(fx.root, {});
    assert.equal(li.childNodes[0], link);
    assert.equal(link.textContent, "#agent");
    assert.equal(link.getAttribute("href"), "#agent");
    assert.equal(link.getAttribute("title"), AGENT_TOOLTIP);
    assert.equal(link.getAttribute("aria-label"), AGENT_TOOLTIP);
    assert.ok(link.classList.contains("bob-agent-tag-mark"));
    assert.equal(link.getAttribute("data-bob-type"), null);
    plugin.toggleTaskTagMarks();
    assert.equal(link.className, "tag");
    assert.equal(link.getAttribute("title"), null);
    assert.equal(link.getAttribute("aria-label"), null);
    plugin.toggleTaskTagMarks();
    assert.ok(link.classList.contains("bob-agent-tag-mark"));
    assert.ok(redrawn.classList.contains("bob-agent-tag-mark"));
    for (const anchor of untouched) assert.equal(anchor.className, "tag");
  } finally {
    global.document = saved;
  }
});
