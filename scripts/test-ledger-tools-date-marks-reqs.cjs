// Requirement marks (bob-cli-z1.4, req-birth-marks): a req's valid trailing
// `[created_at:: YYYY-MM-DDTHH:MM]` renders as a sibling of the task's `+`
// mark in Live Preview and Reading view. bob-cli `docs/date-marks.md`
// §Requirement marks is authoritative; today is 2026-12-15, a Tuesday.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ChangeSet, Text } = require("@codemirror/state");

const editorInfoField = { _reqMarkField: "info" };
const editorLivePreviewField = { _reqMarkField: "live" };

class StubWidgetType {}

// A CodeMirror-shaped decoration set: `adds` plus `map` and `update`, so a
// mounted provider takes the bounded incremental path
// (`updateTaskMarkDecorations`) instead of a full rebuild.
class StubRangeSet {
  constructor(adds) {
    this._decorations = true;
    this.adds = adds;
  }

  map(changes) {
    return new StubRangeSet(
      this.adds.map((add) => {
        const from = changes.mapPos(add.from, 1);
        return { ...add, from, to: Math.max(from, changes.mapPos(add.to, -1)) };
      }),
    );
  }

  update({ filter, filterFrom, filterTo, add = [] }) {
    const kept = this.adds.filter((range) => range.to < filterFrom || range.from > filterTo || filter(range.from, range.to, range.value));
    return new StubRangeSet(kept.concat(add).sort((left, right) => left.from - right.from || left.to - right.to));
  }
}

class StubRangeSetBuilder {
  constructor() {
    this.adds = [];
  }

  add(from, to, value) {
    this.adds.push({ from, to, value });
  }

  finish() {
    return new StubRangeSet(this.adds.slice());
  }
}

// `range` mirrors CodeMirror so the incremental `additions` path is visible.
function stubRange(from, to = from) {
  return { from, to, value: this };
}

const StubDecoration = {
  none: { _decorationNone: true },
  replace: (spec) => ({ _decorationReplace: true, ...spec, range: stubRange }),
  line: (spec) => ({ _decorationLine: true, ...spec, range: stubRange }),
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
  registerEvent() {}
  registerDomEvent() {}
  registerMarkdownCodeBlockProcessor() {}
  registerInterval(handle) {
    return handle;
  }
}

function loadPluginModule() {
  const originalLoad = Module._load;
  Module._load = function loadWithReqMarkStubs(request) {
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
const { dateMarkModel, buildDateMarkElement, dateMarkReqSource, dateMarkReqModel, dateMarkReqOptions } = helpers;

const TODAY = "2026-12-15";
const OWNER = "- [ ] #task Ship the exporter [created_at:: 2026-12-15T12:12] [created::2026-12-15] ^export";
const PLAIN = "\t- [ ] Born with the task";
const LATER = "\t- [ ] Added later [created_at:: 2026-12-15T12:24]";
const ANCHORED = "\t- [ ] Added later, anchored [created_at:: 2026-12-15T12:30] ^anchored";
const NOTE = OWNER + "\n" + PLAIN + "\n" + LATER + "\n" + ANCHORED + "\n";

function pluginWithToday(today = TODAY) {
  const app = {
    vault: { getAbstractFileByPath: () => null, cachedRead: () => Promise.resolve(null) },
    workspace: {
      on: () => ({}),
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
  const plugin = new LedgerToolsPlugin(app, {});
  plugin.dateMarksEnabled = true;
  plugin.dateMarksToday = () => today;
  plugin.dateMarksRequestFrame = () => {};
  return plugin;
}

// --- Model -----------------------------------------------------------------

test("a req mark reads + 12:24 today, Added in the tooltip, and the lead after the task", () => {
  const model = dateMarkReqModel("2026-12-15T12:24", OWNER, TODAY);
  assert.equal(model.field, "created");
  assert.equal(model.subject, "req");
  assert.equal(model.label, "12:24");
  assert.equal(model.time, "12:24");
  assert.equal(model.lead, "12m");
  assert.equal(model.tooltip, "Added Tue, Dec 15 at 12:24 · today\n12m after the task");
  assert.ok(!model.tooltip.includes("::"));
});

test("the label follows the task grammar: yesterday, then Mon D", () => {
  const owner = "- [ ] #task Old [created_at:: 2026-12-12T08:00] [created::2026-12-12]";
  const yesterday = dateMarkReqModel("2026-12-14T09:05", owner, TODAY);
  assert.equal(yesterday.label, "yesterday");
  assert.equal(yesterday.tooltip, "Added Mon, Dec 14 at 09:05 · yesterday\n2d 1h after the task");
  const older = dateMarkReqModel("2026-12-12T08:30", owner, TODAY);
  assert.equal(older.label, "Dec 12");
  assert.equal(older.tooltip, "Added Sat, Dec 12 at 08:30 · 3 days ago\n30m after the task");
});

test("no lead line unless the owner's valid minute is strictly earlier", () => {
  const legacy = "- [ ] #task Legacy [created::2026-12-01]";
  const later = "- [ ] #task Late [created_at:: 2026-12-15T13:00] [created::2026-12-15]";
  const same = "- [ ] #task Same [created_at:: 2026-12-15T12:24] [created::2026-12-15]";
  const recurring = "- [ ] #task Water [created_at:: 2026-12-15T09:00] [created::2026-12-15] [repeat:: every day]";
  for (const owner of [legacy, later, same, recurring, undefined]) {
    const model = dateMarkReqModel("2026-12-15T12:24", owner, TODAY);
    assert.equal(model.lead, null, String(owner));
    assert.equal(model.tooltip, "Added Tue, Dec 15 at 12:24 · today", String(owner));
  }
  assert.equal(dateMarkReqOptions("2026-12-15 12:24", OWNER), null);
  assert.equal(dateMarkReqModel("not a minute", OWNER, TODAY), null);
});

test("task marks keep their verb, lead suffix, key, and shape", () => {
  const created = dateMarkModel("created", "2026-12-15", TODAY, { time: "12:12", lead: "5m" });
  assert.equal(created.tooltip, "Created Tue, Dec 15 at 12:12 · today");
  assert.equal(created.lead, null);
  assert.equal("subject" in created, false);
  const done = dateMarkModel("completion", "2026-12-15", TODAY, { time: "12:40", lead: "28m", subject: "req" });
  assert.equal(done.tooltip, "Done Tue, Dec 15 at 12:40 · today\n28m after it was created");
  assert.equal("subject" in done, false, "only a created mark can be a req mark");
  const req = dateMarkReqModel("2026-12-15T12:12", OWNER, TODAY);
  assert.notEqual(req.key, created.key, "a req mark never shares a widget key with the task's mark");
});

test("the element is the task's + mark tagged data-subject=req", () => {
  const attrs = {};
  const doc = {
    createElement: () => ({
      setAttribute: (name, value) => {
        attrs[name] = attrs[name] || value;
      },
      appendChild: () => {},
    }),
    createTextNode: () => ({}),
  };
  const element = buildDateMarkElement(doc, dateMarkReqModel("2026-12-15T12:24", OWNER, TODAY), { rendered: true });
  assert.ok(element);
  assert.equal(attrs.class, "bob-date-mark");
  assert.equal(attrs["data-field"], "created");
  assert.equal(attrs["data-subject"], "req");
  assert.equal(attrs["data-date"], "2026-12-15");
  assert.equal(attrs["data-time"], "12:24");
  assert.equal(attrs["data-lead"], "12m");
  assert.equal(attrs["data-rendered"], "true");
  assert.equal(attrs.tabindex, "0");
  assert.equal(attrs["aria-label"], "Added Tue, Dec 15 at 12:24 · today\n12m after the task");
});

// --- Source ----------------------------------------------------------------

test("dateMarkReqSource locates only a valid field that agrees with the forest row", () => {
  const row = { createdAt: "2026-12-15T12:30" };
  const source = dateMarkReqSource(ANCHORED, row);
  assert.equal(ANCHORED.slice(source.fieldStart, source.fieldEnd), "[created_at:: 2026-12-15T12:30]");
  assert.equal(source.minute, "2026-12-15T12:30");
  assert.equal(dateMarkReqSource(ANCHORED, { createdAt: "2026-12-15T12:31" }), null, "row disagrees");
  assert.equal(dateMarkReqSource(ANCHORED, null), null, "not a req");
  assert.equal(dateMarkReqSource(ANCHORED, { createdAt: null }), null);
  for (const line of [
    "\t- [ ] Malformed [created_at:: 2026-12-15 12:30]",
    "\t- [ ] Misplaced [created_at:: 2026-12-15T12:30] and more",
    "\t- [ ] With created [created::2026-12-15] [created_at:: 2026-12-15T12:30]",
    "\t- [ ] Twice [created_at:: 2026-12-15T12:30] [created_at:: 2026-12-15T12:30]",
    "> - [ ] Quoted [created_at:: 2026-12-15T12:30]",
    "\t- [ ] #task Not a req [created_at:: 2026-12-15T12:30]",
  ]) {
    assert.equal(dateMarkReqSource(line, row), null, line);
  }
});

// --- Live Preview ------------------------------------------------------------

function makeDoc(lines) {
  let offset = 0;
  const lineObjs = lines.map((text, index) => {
    const from = offset;
    const to = from + text.length;
    offset = to + 1;
    return { from, to, text, number: index + 1 };
  });
  const source = lines.join("\n") + "\n";
  return {
    length: Math.max(0, offset - 1),
    lines: lineObjs.length,
    line: (number) => lineObjs[number - 1],
    lineAt(pos) {
      for (const line of lineObjs) {
        if (pos >= line.from && pos <= line.to) {
          return line;
        }
      }
      return lineObjs[lineObjs.length - 1];
    },
    sliceString: (from, to) => source.slice(from, to),
    toString: () => source,
  };
}

function makeView(lines, selection = []) {
  const doc = makeDoc(lines);
  return {
    visibleRanges: [{ from: 0, to: doc.length }],
    state: {
      doc,
      selection: { ranges: selection },
      field: (field) => {
        if (field === editorLivePreviewField) {
          return true;
        }
        if (field === editorInfoField) {
          return { file: { path: "a.md" } };
        }
        return null;
      },
    },
    posAtDOM: () => 0,
    dispatch() {},
    focus() {},
  };
}

// Build a note and describe one line's decorations: the line attributes
// (or null) and each replace range with its widget model.
function buildLine(lines, lineIndex, { selection = [] } = {}) {
  const view = makeView(lines, selection);
  const plugin = pluginWithToday();
  const result = plugin.buildDateMarkDecorations(view);
  const line = view.state.doc.line(lineIndex + 1);
  const adds = (result.adds || []).filter((add) => add.from >= line.from && add.to <= line.to);
  const attributes = adds.filter((add) => add.value._decorationLine).map((add) => add.value.attributes);
  const ranges = adds
    .filter((add) => !add.value._decorationLine)
    .map((add) => ({
      text: lines[lineIndex].slice(add.from - line.from, add.to - line.from),
      model: add.value.widget ? add.value.widget.model : null,
      fold: add.value.widget ? add.value.widget.foldLength : null,
    }));
  return { line, attributes: attributes[0] || null, ranges };
}

test("LP: a later req's field becomes the + 12:24 mark, folding its space", () => {
  const lines = NOTE.trimEnd().split("\n");
  const { attributes, ranges } = buildLine(lines, 2);
  assert.deepEqual(attributes, { "data-bob-req-birth": "created_at" });
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].text, " [created_at:: 2026-12-15T12:24]");
  assert.equal(ranges[0].fold, 1);
  assert.equal(ranges[0].model.subject, "req");
  assert.equal(ranges[0].model.label, "12:24");
  assert.equal(ranges[0].model.tooltip, "Added Tue, Dec 15 at 12:24 · today\n12m after the task");
});

test("LP: an anchored req keeps its ^anchor after the mark", () => {
  const lines = NOTE.trimEnd().split("\n");
  const { ranges } = buildLine(lines, 3);
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].text, " [created_at:: 2026-12-15T12:30]");
  assert.equal(ranges[0].model.label, "12:30");
});

test("LP: a plain req and the owner's companion are unchanged", () => {
  const lines = NOTE.trimEnd().split("\n");
  const plain = buildLine(lines, 1);
  assert.equal(plain.attributes, null);
  assert.deepEqual(plain.ranges, []);
  const owner = buildLine(lines, 0);
  assert.deepEqual(owner.attributes, { "data-bob-date-instants": "created_at created" });
  assert.ok(owner.ranges.every((range) => !range.model || range.model.subject === undefined));
});

test("LP: the caret on the field reveals it raw and the line still skips the repair flag", () => {
  const lines = NOTE.trimEnd().split("\n");
  const view = makeView(lines);
  const line = view.state.doc.line(3);
  const at = line.from + LATER.indexOf("[created_at");
  const { attributes, ranges } = buildLine(lines, 2, { selection: [{ from: at + 3, to: at + 3 }] });
  assert.deepEqual(attributes, { "data-bob-req-birth": "created_at" });
  assert.deepEqual(ranges, []);
});

test("LP: a caret in the folded space keeps the mark but folds nothing", () => {
  const lines = [OWNER, "\t- [ ] Added later   [created_at:: 2026-12-15T12:24]"];
  const view = makeView(lines);
  const line = view.state.doc.line(2);
  const at = line.from + lines[1].indexOf("[created_at") - 1;
  const { ranges } = buildLine(lines, 1, { selection: [{ from: at, to: at }] });
  assert.equal(ranges.length, 1);
  assert.equal(ranges[0].fold, 0);
  assert.equal(ranges[0].text, "[created_at:: 2026-12-15T12:24]");
});

test("LP: invalid fields, non-reqs, fences, and quotes render no req mark and stay flagged", () => {
  const cases = [
    [[OWNER, "\t- [ ] Malformed [created_at:: 2026-12-15 12:24]"], 1],
    [[OWNER, "\t- [ ] Misplaced [created_at:: 2026-12-15T12:24] and more"], 1],
    [[OWNER, "\t- [ ] With closed_at [closed_at:: 2026-12-15T12:30] [created_at:: 2026-12-15T12:24]"], 1],
    [["- [ ] Not under a task [created_at:: 2026-12-15T12:24]"], 0],
    [["- plain bullet", "\t- [ ] Under a note [created_at:: 2026-12-15T12:24]"], 1],
    [[OWNER, "\t- ```", "\t  - [ ] Fenced [created_at:: 2026-12-15T12:24]", "\t  ```"], 2],
    [["> - [ ] Quoted [created_at:: 2026-12-15T12:24]"], 0],
  ];
  for (const [lines, index] of cases) {
    const { attributes, ranges } = buildLine(lines, index);
    assert.equal(attributes, null, lines[index]);
    assert.ok(ranges.every((range) => !range.model || range.model.subject !== "req"), lines[index]);
  }
});

test("LP: a sibling outside an unclosed bullet fence still gets its birth mark", () => {
  const lines = [OWNER, "\t- ```", "\t- [ ] Sibling [created_at:: 2026-12-15T12:24]"];
  assert.equal(buildLine(lines, 2).attributes["data-bob-req-birth"], "created_at");
});

test("LP: date marks off renders nothing", () => {
  const lines = NOTE.trimEnd().split("\n");
  const plugin = pluginWithToday();
  plugin.dateMarksEnabled = false;
  const result = plugin.buildDateMarkDecorations(makeView(lines));
  assert.equal(result._decorationNone, true);
});

test("LP: a plain note never builds the req forest", () => {
  const plugin = pluginWithToday();
  let calls = 0;
  const original = plugin.taskReqModelForDoc;
  plugin.taskReqModelForDoc = function countingModel(doc) {
    calls += 1;
    return original.call(this, doc);
  };
  plugin.buildDateMarkDecorations(makeView([OWNER, PLAIN, "\t- note [created:: 2026-12-15]"]));
  assert.equal(calls, 0);
  plugin.buildDateMarkDecorations(makeView(NOTE.trimEnd().split("\n")));
  assert.equal(calls, 1, "one forest read per build, however many req lines");
});

// --- Live Preview: incremental updates -----------------------------------------
// A req mark's plan reads its forest row (req-ness, `createdAt`, the owner's
// minute), so an edit to the owner or a parent must refresh unchanged req
// lines that the bounded updater would otherwise leave stale.

function lpState(doc, selection = []) {
  return {
    doc,
    selection: { ranges: selection },
    field: (field) => {
      if (field === editorLivePreviewField) {
        return true;
      }
      if (field === editorInfoField) {
        return { file: { path: "a.md" } };
      }
      return null;
    },
  };
}

// Mount the date-mark provider on `lines`, then apply `edit(doc)` (change
// specs over the original document) as one doc-changing update through the
// provider's bounded path. Returns the mounted instance, the update, and a
// fresh full build of the edited note.
function editMounted(lines, edit, plugin = pluginWithToday()) {
  const before = Text.of(lines);
  const view = {
    visibleRanges: [{ from: 0, to: before.length }],
    state: lpState(before),
    posAtDOM: () => 0,
    dispatch() {},
    focus() {},
  };
  const extension = plugin.createDateMarkExtension();
  const instance = new extension.cls(view);
  const mounted = instance.decorations;
  const changes = ChangeSet.of(edit(before), before.length);
  const after = changes.apply(before);
  const startState = view.state;
  view.state = lpState(after);
  view.visibleRanges = [{ from: 0, to: after.length }];
  const update = {
    view,
    state: view.state,
    startState,
    changes,
    docChanged: true,
    viewportChanged: false,
    selectionSet: false,
    transactions: [{ effects: [], changes }],
  };
  instance.update(update);
  return { instance, mounted, update, after, fresh: plugin.buildDateMarkDecorations(view) };
}

// One line's decorations in `set`: its req-birth line attribute and the
// tooltip of each req mark.
function reqMarksOn(set, doc, number) {
  const line = doc.line(number);
  const adds = set.adds.filter((add) => add.from >= line.from && add.to <= line.to);
  const attributes = adds.filter((add) => add.value._decorationLine).map((add) => add.value.attributes);
  return {
    reqBirth: attributes.some((attrs) => attrs && attrs["data-bob-req-birth"]),
    tooltips: adds
      .filter((add) => add.value.widget && add.value.widget.model && add.value.widget.model.subject === "req")
      .map((add) => add.value.widget.model.tooltip),
  };
}

// Every range as `[from, to, attributes or widget tooltip]`, so an
// incremental set compares against a fresh full build.
function decorationKey(set) {
  return set.adds.map((add) => [
    add.from,
    add.to,
    add.value._decorationLine ? JSON.stringify(add.value.attributes) : add.value.widget && add.value.widget.model ? add.value.widget.model.tooltip : "hidden",
  ]);
}

// The change spec rewriting the first `from` on line `number` to `to`.
function rewrite(number, from, to) {
  return (doc) => {
    const line = doc.line(number);
    const at = line.text.indexOf(from);
    assert.ok(at !== -1, "missing " + from + " on line " + number);
    return [{ from: line.from + at, to: line.from + at + from.length, insert: to }];
  };
}

test("LP incremental: an owner minute edit relabels the unchanged req's lead", () => {
  const lines = NOTE.trimEnd().split("\n");
  const { instance, mounted, after, fresh } = editMounted(lines, rewrite(1, "T12:12", "T12:20"));
  assert.deepEqual(reqMarksOn(mounted, Text.of(lines), 3).tooltips, ["Added Tue, Dec 15 at 12:24 · today\n12m after the task"]);
  const later = reqMarksOn(instance.decorations, after, 3);
  assert.equal(later.reqBirth, true);
  assert.deepEqual(later.tooltips, ["Added Tue, Dec 15 at 12:24 · today\n4m after the task"]);
  const label = instance.decorations.adds.find((add) => add.value.widget && add.value.widget.model && add.value.widget.model.subject === "req");
  assert.equal(label.value.widget.model.label, "12:24");
  assert.deepEqual(reqMarksOn(instance.decorations, after, 4).tooltips, ["Added Tue, Dec 15 at 12:30 · today\n10m after the task"]);
  assert.deepEqual(decorationKey(instance.decorations), decorationKey(fresh));
});

test("LP incremental: an owner that loses #task drops the unchanged req's mark", () => {
  const lines = NOTE.trimEnd().split("\n");
  const { instance, mounted, after, fresh } = editMounted(lines, rewrite(1, "#task ", ""));
  assert.equal(reqMarksOn(mounted, Text.of(lines), 3).reqBirth, true);
  for (const number of [3, 4]) {
    const marks = reqMarksOn(instance.decorations, after, number);
    assert.equal(marks.reqBirth, false, "the field is flagged for repair again, line " + number);
    assert.deepEqual(marks.tooltips, [], "line " + number);
  }
  assert.deepEqual(decorationKey(instance.decorations), decorationKey(fresh));
});

test("LP incremental: a parent that gains #task marks its unchanged child's field", () => {
  const lines = ["- [ ] Plan the release", PLAIN, LATER];
  const { instance, mounted, after, fresh } = editMounted(lines, rewrite(1, "- [ ] ", "- [ ] #task "));
  assert.deepEqual(reqMarksOn(mounted, Text.of(lines), 3), { reqBirth: false, tooltips: [] });
  assert.deepEqual(reqMarksOn(instance.decorations, after, 3), {
    reqBirth: true,
    tooltips: ["Added Tue, Dec 15 at 12:24 · today"],
  });
  assert.deepEqual(decorationKey(instance.decorations), decorationKey(fresh));
});

test("LP incremental: a plain note re-plans only the changed lines and never builds the forest", () => {
  const plugin = pluginWithToday();
  let forests = 0;
  const original = plugin.taskReqModelForDoc;
  plugin.taskReqModelForDoc = function countingModel(doc) {
    forests += 1;
    return original.call(this, doc);
  };
  const planned = [];
  const build = plugin.buildDateMarkDecorations;
  plugin.buildDateMarkDecorations = function recordingBuild(view, options) {
    if (options && Array.isArray(options.lineNumbers)) {
      planned.push(options.lineNumbers.slice());
    }
    return build.call(this, view, options);
  };
  const lines = [OWNER, PLAIN, "\t- note [created:: 2026-12-15]", "plain", "tail"];
  const { update } = editMounted(lines, rewrite(5, "tail", "tails"), plugin);
  assert.deepEqual(planned, [[4, 5]]);
  assert.equal(forests, 0);
  assert.deepEqual(helpers.dateMarkReqStampedLineNumbers(update, new Set([1, 2, 3, 4, 5])), []);
});

test("LP incremental: the hook's candidates are visible lines with a field valid on its own", () => {
  const lines = [
    OWNER,
    LATER,
    "\t- [ ] Malformed [created_at:: 2026-12-15 12:24]",
    "- [ ] Not under a task [created_at:: 2026-12-15T12:24]",
    "> - [ ] Quoted [created_at:: 2026-12-15T12:24]",
    ANCHORED,
  ];
  const doc = Text.of(lines);
  const update = { view: { state: lpState(doc) } };
  assert.deepEqual(helpers.dateMarkReqStampedLineNumbers(update, new Set([1, 2, 3, 4, 5])), [2, 4], "the forest decides req-ness");
  assert.deepEqual(helpers.dateMarkReqStampedLineNumbers(update, new Set([1, 3, 5])), [], "only visible lines");
  assert.deepEqual(helpers.dateMarkReqStampedLineNumbers(null, new Set([2])), []);
});

test("LP incremental: the shared updater's dirty set is unchanged without the hook", () => {
  const lines = NOTE.trimEnd().split("\n");
  const { update } = editMounted(lines, rewrite(1, "T12:12", "T12:20"));
  const before = update.startState.doc;
  const visibleSpans = helpers.editorVisibleLineSpans(before, [{ from: 0, to: before.length }]);
  const dirty = (options) => helpers.taskMarkDirtyLineNumbers(update, { visibleSpans }, options).dirty;
  assert.deepEqual(dirty({ selectionSensitive: true }), [1, 2], "only the changed line and its neighbor");
  assert.deepEqual(dirty({ selectionSensitive: true, extraDirtyLines: undefined }), [1, 2]);
  assert.deepEqual(dirty({ selectionSensitive: true, extraDirtyLines: helpers.dateMarkReqStampedLineNumbers }), [1, 2, 3, 4]);
  assert.deepEqual(dirty({ selectionSensitive: true, extraDirtyLines: () => [3, 99, -1] }), [1, 2, 3], "lines outside the viewport are dropped");
  assert.deepEqual(
    dirty({ selectionSensitive: true, extraDirtyLines: () => { throw new Error("boom"); } }),
    [1, 2],
    "a throwing hook adds nothing",
  );
});

test("LP incremental: the hook runs only on a non-full doc change", () => {
  const lines = NOTE.trimEnd().split("\n");
  const doc = Text.of(lines);
  const view = { visibleRanges: [{ from: 0, to: doc.length }], state: lpState(doc) };
  const instance = { visibleSpans: helpers.editorVisibleLineSpans(doc, view.visibleRanges), syntaxTree: null };
  let calls = 0;
  const hook = () => {
    calls += 1;
    return [];
  };
  const unchanged = ChangeSet.of([], doc.length);
  const base = { view, state: view.state, startState: view.state, changes: unchanged, transactions: [] };
  const caretState = lpState(doc, [{ from: 3, to: 3 }]);
  helpers.taskMarkDirtyLineNumbers({ ...base, state: caretState, selectionSet: true }, instance, { extraDirtyLines: hook });
  helpers.taskMarkDirtyLineNumbers({ ...base, viewportChanged: true }, instance, { extraDirtyLines: hook });
  assert.equal(calls, 0, "selection-only and viewport-only updates skip the hook");
  const refresh = StubStateEffect.define();
  const fence = ChangeSet.of([{ from: doc.length, insert: "\n```" }], doc.length);
  const fenced = { ...base, docChanged: true, changes: fence, state: lpState(fence.apply(doc)) };
  view.state = fenced.state;
  helpers.taskMarkDirtyLineNumbers(fenced, instance, { extraDirtyLines: hook });
  helpers.taskMarkDirtyLineNumbers({ ...fenced, transactions: [{ effects: [refresh.of(null)] }] }, instance, { refresh, extraDirtyLines: hook });
  assert.equal(calls, 0, "a full rebuild already covers every line");
  const typed = ChangeSet.of([{ from: doc.line(1).to, insert: "!" }], doc.length);
  view.state = lpState(typed.apply(doc));
  helpers.taskMarkDirtyLineNumbers({ ...base, docChanged: true, changes: typed, state: view.state }, instance, { extraDirtyLines: hook });
  assert.equal(calls, 1);
});

// --- Reading view ------------------------------------------------------------

function fakeDom() {
  const doc = {};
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
      querySelector: (selector) =>
        descendants(node).find((child) => child.nodeType === 1 && child.classList.contains(selector.slice(1))) ||
        null,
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
  doc.createTextNode = (value) => text(value);
  doc.createTreeWalker = (root, what, filter) => {
    const nodes = descendants(root).filter(
      (node) => node.nodeType === 3 && (!filter || filter.acceptNode(node) === 1),
    );
    let at = 0;
    return { nextNode: () => (at < nodes.length ? nodes[at++] : null) };
  };
  function h(tag, attrs, ...children) {
    const node = el(tag, attrs || {});
    for (const child of children) {
      node.appendChild(typeof child === "string" ? text(child) : child);
    }
    return node;
  }
  return { doc, h, descendants };
}

function byClass(fx, root, name) {
  return fx.descendants(root).filter((node) => node.nodeType === 1 && node.classList.contains(name));
}

// A reading-view task with one req row: `li[data-task] > ul > li[data-task]`.
function readingNote(fx, reqLine, { reqStatus = "", ownerLine = OWNER } = {}) {
  const reqBody = reqLine.slice(reqLine.indexOf("]") + 1);
  const req = fx.h(
    "li",
    { class: "task-list-item", "data-task": reqStatus, "data-line": "1" },
    fx.h("input", { class: "task-list-item-checkbox", type: "checkbox" }),
    reqBody,
  );
  const owner = fx.h(
    "li",
    { class: "task-list-item", "data-task": "", "data-line": "0" },
    fx.h("input", { class: "task-list-item-checkbox", type: "checkbox" }),
    ownerLine.slice(ownerLine.indexOf("]") + 1),
    fx.h("ul", {}, req),
  );
  const root = fx.h("div", {}, fx.h("ul", {}, owner));
  const info = { text: ownerLine + "\n" + reqLine + "\n", lineStart: 0, lineEnd: 1 };
  return { root, req, ctx: { sourcePath: "a.md", getSectionInfo: () => info } };
}

function reqMarks(fx, li) {
  return byClass(fx, li, "bob-date-mark").filter((mark) => mark.getAttribute("data-subject") === "req");
}

function piecesOf(li) {
  return li.childNodes.slice(1).map((node) => {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.classList.contains("bob-date-instant")) return "<carrier>";
    if (node.classList.contains("bob-date-mark")) return "<mark>";
    return "<" + node.tagName.toLowerCase() + ">";
  });
}

test("RV: a later req renders the mark, then its field in a confirmed carrier", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, req, ctx } = readingNote(fx, LATER);
  plugin.renderDateMarksIn(root, ctx);
  const [mark] = reqMarks(fx, req);
  assert.ok(mark, "a req mark");
  assert.equal(mark.getAttribute("data-field"), "created");
  assert.equal(mark.getAttribute("data-time"), "12:24");
  assert.equal(mark.getAttribute("data-rendered"), "true");
  assert.equal(mark.getAttribute("aria-label"), "Added Tue, Dec 15 at 12:24 · today\n12m after the task");
  assert.equal(mark.querySelector(".bob-date-mark-label").textContent, "12:24");
  const [carrier] = byClass(fx, req, "bob-date-instant");
  assert.equal(carrier.getAttribute("data-valid"), "true");
  assert.equal(carrier.getAttribute("aria-hidden"), "true");
  assert.equal(carrier.textContent, "[created_at:: 2026-12-15T12:24]");
  assert.deepEqual(piecesOf(req), [" Added later ", "<mark>", "<carrier>"]);
  // The row's bytes survive in order once the unselectable mark is skipped.
  const bytes = req.childNodes.slice(1).filter((node) => node.nodeType === 3 || !node.classList.contains("bob-date-mark"));
  assert.equal(bytes.map((node) => node.textContent).join(""), " Added later [created_at:: 2026-12-15T12:24]");
  // The owner's own companion still folds into its + mark.
  const ownerMarks = byClass(fx, root, "bob-date-mark").filter((node) => node.getAttribute("data-subject") === null);
  assert.equal(ownerMarks.length, 1);
  assert.equal(ownerMarks[0].getAttribute("data-time"), "12:12");
});

test("RV: a second pass adds nothing", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, req, ctx } = readingNote(fx, LATER);
  plugin.renderDateMarksIn(root, ctx);
  const before = fx.descendants(req).length;
  plugin.renderDateMarksIn(root, ctx);
  assert.equal(fx.descendants(req).length, before);
  assert.equal(reqMarks(fx, req).length, 1);
});

test("RV: no section info, a status mismatch, or an invalid field leaves the row raw", () => {
  const scenarios = [
    { line: LATER, ctx: (base) => ({ sourcePath: "a.md", getSectionInfo: () => null }) },
    { line: LATER, reqStatus: "x" },
    { line: "\t- [ ] Malformed [created_at:: 2026-12-15 12:24]" },
    { line: "\t- [ ] Twice [created_at:: 2026-12-15T12:24] [created_at:: 2026-12-15T12:24]" },
  ];
  for (const scenario of scenarios) {
    const fx = fakeDom();
    const plugin = pluginWithToday();
    const note = readingNote(fx, scenario.line, { reqStatus: scenario.reqStatus || "" });
    plugin.renderDateMarksIn(note.root, scenario.ctx ? scenario.ctx(note.ctx) : note.ctx);
    assert.equal(reqMarks(fx, note.req).length, 0, scenario.line);
    assert.equal(byClass(fx, note.req, "bob-date-instant").length, 0, scenario.line);
    assert.ok(note.req.textContent.includes("[created_at::"), scenario.line);
  }
});

test("RV: a checkbox outside any task block never marks", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const line = "- [ ] Groceries [created_at:: 2026-12-15T12:24]";
  const li = fx.h(
    "li",
    { class: "task-list-item", "data-task": "", "data-line": "0" },
    fx.h("input", { class: "task-list-item-checkbox", type: "checkbox" }),
    line.slice(5),
  );
  const root = fx.h("div", {}, fx.h("ul", {}, li));
  const info = { text: line + "\n", lineStart: 0, lineEnd: 0 };
  plugin.renderDateMarksIn(root, { sourcePath: "a.md", getSectionInfo: () => info });
  assert.equal(reqMarks(fx, li).length, 0);
  assert.equal(li.textContent, line.slice(5));
});

test("RV: marks off leaves the row for Dataview", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  plugin.dateMarksEnabled = false;
  const { root, req, ctx } = readingNote(fx, LATER);
  plugin.renderDateMarksIn(root, ctx);
  assert.equal(reqMarks(fx, req).length, 0);
  assert.deepEqual(piecesOf(req), [" Added later [created_at:: 2026-12-15T12:24]"]);
});

test("RO: a rendered req mark relabels at midnight and keeps Added and its lead", () => {
  const fx = fakeDom();
  const plugin = pluginWithToday();
  const { root, req, ctx } = readingNote(fx, LATER);
  plugin.renderDateMarksIn(root, ctx);
  const [mark] = reqMarks(fx, req);
  const saved = global.document;
  global.document = {
    querySelectorAll: (selector) => (selector === '.bob-date-mark[data-rendered="true"]' ? [mark] : []),
    createTextNode: (value) => fx.doc.createTextNode(value),
  };
  try {
    assert.equal(plugin.relabelRenderedDateMarks("2026-12-16"), 1);
  } finally {
    if (saved === undefined) {
      delete global.document;
    } else {
      global.document = saved;
    }
  }
  assert.equal(mark.querySelector(".bob-date-mark-label").textContent, "yesterday");
  assert.equal(mark.getAttribute("aria-label"), "Added Tue, Dec 15 at 12:24 · yesterday\n12m after the task");
  assert.equal(mark.getAttribute("data-subject"), "req");
  assert.equal(mark.getAttribute("data-when"), "past");
});
