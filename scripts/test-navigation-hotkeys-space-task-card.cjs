const test = require("node:test");
const assert = require("node:assert/strict");
const {
  notices,
  NavigationHotkeysPlugin,
  helpers,
} = require("./navigation-hotkeys-harness.cjs");

const TASK_DOC = [
  "---",
  "title: Sample",
  "---",
  "",
  "- [ ] #task Alpha ^alpha",
  "  - ⛓️ **DEPENDS ON:** [[#^beta]]",
  "  - [ ] nested req",
  "- [ ] #task Beta ^beta",
  "- [ ] #task Gamma ^gamma",
  "- ordinary note",
  "- [[Tasks/Alpha#^alpha]]",
  "Prose on a daily note.",
  "```",
  "- [ ] #task Fenced ^fenced",
  "```",
].join("\n");

function makeSpaceHarness(options = {}) {
  const content = options.content == null ? TASK_DOC : String(options.content);
  const line = Number.isInteger(options.line) ? options.line : 4;
  const contentDOM = { tagName: "DIV" };
  const target = {
    tagName: "SPAN",
    closest(sel) {
      if (sel === "[contenteditable]") return contentDOM;
      if (sel === ".cm-editor") return contentDOM;
      return null;
    },
  };
  const inputState = {
    keyBuffer: [],
    prefixRepeat: [],
    motionRepeat: [],
    operator: null,
    motion: null,
    registerName: null,
    selectedCharacter: null,
    repeat: null,
    getRepeat: () => null,
    ...(options.inputState || {}),
  };
  const cm = {
    state: {
      vim: {
        mode: options.mode || "normal",
        insertMode: options.mode === "insert",
        visualMode: typeof options.mode === "string" && options.mode.startsWith("visual"),
        replaceMode: options.mode === "replace",
        inputState,
      },
    },
    getCursor: () => ({ line, ch: 0 }),
    cm6: { contentDOM },
  };
  const lines = content.split(/\r?\n/);
  const editor = {
    cm: { cm, contentDOM },
    getValue: () => content,
    getLine: (n) => (n in lines ? lines[n] : null),
    getCursor: () => ({ line, ch: 0 }),
    getSelection: () => (options.selection == null ? "" : String(options.selection)),
    listSelections: () => [
      { anchor: { line, ch: 0 }, head: { line, ch: 0 } },
    ],
  };
  const view = {
    editor,
    getMode: () => options.viewMode || "source",
    getState: () => ({ mode: options.viewMode || "source", source: options.viewMode === "source" }),
  };
  const plugin = new NavigationHotkeysPlugin();
  plugin.handledCountedBulletPropertyEvents = new WeakSet();
  plugin.getFocusedMarkdownEditorView = () => view;
  plugin.flushPendingNavSettles = () => {};
  const opens = [];
  plugin.openBulletPropertyPicker = (received, pickerOptions) => {
    opens.push({ editor: received, options: pickerOptions || {} });
    return true;
  };
  const makeEvent = (overrides = {}) => {
    const calls = { prevent: 0, stop: 0, immediate: 0 };
    return {
      key: " ",
      code: "Space",
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
      target,
      preventDefault() {
        calls.prevent += 1;
      },
      stopPropagation() {
        calls.stop += 1;
      },
      stopImmediatePropagation() {
        calls.immediate += 1;
      },
      calls,
      ...overrides,
    };
  };
  return { plugin, editor, cm, inputState, opens, makeEvent, contentDOM, target, view };
}

test("taskCardSpaceTargetKind claims tasks, links, reqs, managed rows, and property bullets", () => {
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 4, "- [ ] #task Alpha ^alpha"), "task");
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 5, "  - ⛓️ **DEPENDS ON:** [[#^beta]]"), "depends-on");
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 6, "  - [ ] nested req"), "req");
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 10, "- [[Tasks/Alpha#^alpha]]"), "task-link");
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 9, "- ordinary note"), null);
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 11, "Prose on a daily note."), null);
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 1, "title: Sample"), null);
  assert.equal(helpers.taskCardSpaceTargetKind(TASK_DOC, 13, "- [ ] #task Fenced ^fenced"), null);
  assert.equal(
    helpers.taskCardSpaceTargetKind(
      "- something [scheduled:: 2026-01-01]\n",
      0,
      "- something [scheduled:: 2026-01-01]",
    ),
    "property",
  );
});

test("taskCardSpaceVimClaimable permits idle or a pure numeric prefix", () => {
  const idle = helpers.taskCardSpaceVimSnapshot({
    state: {
      vim: {
        inputState: {
          keyBuffer: [],
          prefixRepeat: [],
          motionRepeat: [],
          operator: null,
          motion: null,
        },
      },
    },
  });
  assert.deepEqual(helpers.taskCardSpaceVimClaimable(idle), { ok: true, reason: "idle" });

  const counted = helpers.taskCardSpaceVimSnapshot({
    state: {
      vim: {
        inputState: {
          keyBuffer: ["2"],
          prefixRepeat: ["2"],
          motionRepeat: [],
          operator: null,
          motion: null,
        },
      },
    },
  });
  assert.deepEqual(helpers.taskCardSpaceVimClaimable(counted), { ok: true, reason: "count" });

  const pendingG = helpers.taskCardSpaceVimSnapshot({
    state: {
      vim: {
        inputState: {
          keyBuffer: ["g"],
          prefixRepeat: [],
          motionRepeat: [],
          operator: null,
          motion: null,
        },
      },
    },
  });
  assert.equal(helpers.taskCardSpaceVimClaimable(pendingG).ok, false);

  const pendingOp = helpers.taskCardSpaceVimSnapshot({
    state: {
      vim: {
        inputState: {
          keyBuffer: [],
          prefixRepeat: ["2"],
          motionRepeat: [],
          operator: "delete",
          motion: null,
        },
      },
    },
  });
  assert.equal(helpers.taskCardSpaceVimClaimable(pendingOp).ok, false);
});

test("bare Space on a task opens the Task Card once and clears no count", () => {
  const { plugin, editor, opens, makeEvent, inputState } = makeSpaceHarness();
  const event = makeEvent();
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(event), true);
  assert.deepEqual(opens, [{ editor, options: {} }]);
  assert.deepEqual(event.calls, { prevent: 1, stop: 1, immediate: 1 });
  assert.deepEqual(inputState.keyBuffer, []);
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(event), false);
  assert.equal(opens.length, 1);
});

test("1<Space> is an explicit count; bare Space is not", () => {
  const counted = makeSpaceHarness({
    inputState: {
      keyBuffer: ["1"],
      prefixRepeat: ["1"],
      repeat: 1,
      getRepeat: () => 1,
    },
  });
  assert.equal(counted.plugin.handleCountedBulletPropertyPhysicalKeydown(counted.makeEvent()), true);
  assert.deepEqual(counted.opens, [{
    editor: counted.editor,
    options: { countExplicit: true, additionalTaskCount: 1 },
  }]);

  const bare = makeSpaceHarness();
  assert.equal(bare.plugin.handleCountedBulletPropertyPhysicalKeydown(bare.makeEvent()), true);
  assert.deepEqual(bare.opens[0].options, {});
});

test("2<Space> snapshots the count once and resets Vim input", () => {
  const { plugin, opens, makeEvent, inputState } = makeSpaceHarness({
    inputState: {
      keyBuffer: ["2"],
      prefixRepeat: ["2"],
      repeat: 2,
      getRepeat: () => 2,
    },
  });
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(makeEvent()), true);
  assert.deepEqual(opens[0].options, { countExplicit: true, additionalTaskCount: 2 });
  assert.deepEqual(inputState.keyBuffer, []);
  assert.equal(inputState.repeat, null);
});

test("Ctrl+Shift+P is no longer a counted property chord", () => {
  const { plugin, opens, makeEvent } = makeSpaceHarness({
    inputState: {
      keyBuffer: ["2"],
      prefixRepeat: ["2"],
      repeat: 2,
      getRepeat: () => 2,
    },
  });
  const event = makeEvent({
    key: "P",
    code: "KeyP",
    ctrlKey: true,
    shiftKey: true,
  });
  assert.equal(plugin.isCountedBulletPropertyKeydown(event), false);
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(event), false);
  assert.deepEqual(opens, []);
  assert.deepEqual(event.calls, { prevent: 0, stop: 0, immediate: 0 });
});

test("Space leaves Vim on prose, YAML, fences, pending operators, and note-editor fallbacks", () => {
  const prose = makeSpaceHarness({ line: 11 });
  const proseEvent = prose.makeEvent();
  assert.equal(prose.plugin.handleCountedBulletPropertyPhysicalKeydown(proseEvent), false);
  assert.deepEqual(prose.opens, []);
  assert.equal(proseEvent.calls.prevent, 0);

  const yaml = makeSpaceHarness({ line: 1 });
  assert.equal(yaml.plugin.handleCountedBulletPropertyPhysicalKeydown(yaml.makeEvent()), false);

  const fenced = makeSpaceHarness({ line: 13 });
  assert.equal(fenced.plugin.handleCountedBulletPropertyPhysicalKeydown(fenced.makeEvent()), false);

  const pending = makeSpaceHarness({
    inputState: { operator: "delete", keyBuffer: [] },
  });
  const pendingEvent = pending.makeEvent();
  assert.equal(pending.plugin.handleCountedBulletPropertyPhysicalKeydown(pendingEvent), false);
  assert.equal(pendingEvent.calls.prevent, 0);

  const fallback = makeSpaceHarness();
  fallback.plugin.albumSchemaFallbackForCursor = () => ({ handled: true, reason: "album-fallback" });
  const fallbackEvent = fallback.makeEvent();
  assert.equal(fallback.plugin.handleCountedBulletPropertyPhysicalKeydown(fallbackEvent), false);
  assert.deepEqual(fallback.opens, []);
  assert.equal(fallbackEvent.calls.prevent, 0);
});

test("Space claims a daily-note task and leaves ordinary daily prose to Vim", () => {
  const daily = [
    "- [ ] #task Morning review ^review",
    "",
    "Ordinary daily prose keeps motion.",
  ].join("\n");
  const task = makeSpaceHarness({ content: daily, line: 0 });
  assert.equal(task.plugin.handleCountedBulletPropertyPhysicalKeydown(task.makeEvent()), true);
  assert.equal(task.opens.length, 1);

  const prose = makeSpaceHarness({ content: daily, line: 2 });
  assert.equal(prose.plugin.handleCountedBulletPropertyPhysicalKeydown(prose.makeEvent()), false);
  assert.deepEqual(prose.opens, []);
});

test("Space ignores repeats, IME, insert mode, selections, and open panels", () => {
  const { plugin, opens, makeEvent } = makeSpaceHarness();
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(makeEvent({ repeat: true })), false);
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(makeEvent({ isComposing: true })), false);

  const insert = makeSpaceHarness({ mode: "insert" });
  assert.equal(insert.plugin.handleCountedBulletPropertyPhysicalKeydown(insert.makeEvent()), false);

  const selected = makeSpaceHarness({ selection: "Alpha" });
  assert.equal(selected.plugin.handleCountedBulletPropertyPhysicalKeydown(selected.makeEvent()), false);

  const originalQuery = global.document && global.document.querySelector;
  global.document = {
    querySelector: (sel) => (String(sel).includes(".modal") ? { className: "modal" } : null),
  };
  try {
    assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(makeEvent()), false);
  } finally {
    if (originalQuery) global.document.querySelector = originalQuery;
    else delete global.document;
  }
  assert.deepEqual(opens, []);
});

test("counted Ctrl+Shift+B still routes after Space owns the property chord", () => {
  const { plugin, opens, makeEvent, inputState } = makeSpaceHarness({
    inputState: {
      keyBuffer: ["2"],
      prefixRepeat: ["2"],
      repeat: 2,
      getRepeat: () => 2,
    },
  });
  const event = makeEvent({
    key: "B",
    code: "KeyB",
    ctrlKey: true,
    shiftKey: true,
  });
  assert.equal(plugin.isCountedBulletPropertyKeydown(event), true);
  assert.equal(plugin.handleCountedBulletPropertyPhysicalKeydown(event), true);
  assert.deepEqual(opens[0].options, {
    countExplicit: true,
    additionalTaskCount: 2,
    initialTaskCardRow: "depends-on",
  });
  assert.deepEqual(inputState.keyBuffer, []);
});
