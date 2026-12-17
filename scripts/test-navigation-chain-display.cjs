// Chain display on the Task Card (phase chain_display): the recurrence
// header line, the relation-index chain lookup, and the reason lines.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    class TestModal {
      constructor(app) {
        this.app = app;
        this.contentEl = { empty: () => {} };
        this.modalEl = { removeClass: () => {} };
      }
    }
    return { MarkdownView: EmptyClass, Modal: TestModal, Notice: EmptyClass, Platform: { isDesktopApp: true }, Plugin: EmptyClass, normalizePath: (value) => value, parseYaml: (text) => JSON.parse(text) };
  }
  if (request === "@codemirror/view") return { EditorView: class EditorView {} };
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const {
  taskCardBlockUntilWords,
  taskCardRecurrenceHeaderLine,
  taskCardChainLastFromEdges,
  taskCardChainLastForLine,
  planTaskCard,
} = helpers;

test("chain lookup reads the recurred from edge target", () => {
  const edges = [
    { label: "follow-up of", target: { text: "- [x] Other #task [due:: 2026-10-01]" } },
    {
      label: "recurred from",
      target: { text: "- [x] Water the plants #task [due:: 2026-12-01] [scheduled:: 2026-11-30] ^n1" },
    },
  ];
  assert.deepEqual(taskCardChainLastFromEdges(edges), { iso: "2026-12-01", state: "done" });
  assert.equal(taskCardChainLastFromEdges([{ label: "see", target: { text: "- [ ] X" } }]), null);
  assert.equal(taskCardChainLastFromEdges([]), null);
  const cancelled = [
    { label: "recurred from", target: { text: "- [-] Chore #task [scheduled:: 2026-11-30]" } },
  ];
  assert.deepEqual(taskCardChainLastFromEdges(cancelled), { iso: "2026-11-30", state: "cancelled" });
});

test("chain lookup queries the relation index with the card line", () => {
  const seen = [];
  const ledgerApi = {
    relationIndex: {
      outgoing: (path, line) => {
        seen.push([path, line]);
        return [{ label: "recurred from", target: { text: "- [x] Done #task [due:: 2026-12-01]" } }];
      },
    },
  };
  assert.deepEqual(
    taskCardChainLastForLine("- [?] Next #task [repeat:: every day]", "a.md", ledgerApi),
    { iso: "2026-12-01", state: "done" },
  );
  assert.deepEqual(seen, [["a.md", "- [?] Next #task [repeat:: every day]"]]);
  assert.equal(taskCardChainLastForLine("- [?] Next", "a.md", null), null);
  assert.equal(taskCardChainLastForLine("- [?] Next", "a.md", {}), null);
});

test("until words parse the new header and the legacy line", () => {
  assert.equal(
    taskCardBlockUntilWords("↻ daily · when done · next Mon, Nov 2 · tomorrow · last ✓ Sun, Nov 1"),
    "Mon, Nov 2 · tomorrow",
  );
  assert.equal(
    taskCardBlockUntilWords("Recurring · next run Mon, Nov 2 · tomorrow"),
    "Mon, Nov 2 · tomorrow",
  );
  assert.equal(taskCardRecurrenceHeaderLine("↻ daily · next Mon, Nov 2 · tomorrow"), "↻ daily · next Mon, Nov 2 · tomorrow");
  assert.equal(taskCardRecurrenceHeaderLine("Blocked · until Wed"), "");
});

function stubBlockMarks(model) {
  const calls = [];
  return {
    calls,
    api: {
      version: 1,
      model: (lineText, options) => {
        calls.push({ lineText, options });
        return model;
      },
      render: () => true,
    },
  };
}

test("recurring reason lines show the header, not until", () => {
  const mark = {
    key: "repeat",
    family: "waiting",
    digit: null,
    more: null,
    reasons: [{ kind: "date", key: "repeat", text: "2026-11-02" }],
    tooltip: "↻ daily · when done · next Mon, Nov 2 · tomorrow · last ✓ Sun, Nov 1",
  };
  const stub = stubBlockMarks(mark);
  const lineText = "- [?] Water the plants #task [repeat:: every day when done] [scheduled:: 2026-11-02]";
  const model = planTaskCard({
    content: lineText,
    lineText,
    filePath: "Example.md",
    blockMarks: stub.api,
    baseDate: new Date(2026, 10, 1),
  });
  assert.ok(model.header.blocked);
  assert.deepEqual(model.header.blocked.reasonLines, [
    "↻ daily · when done · next Mon, Nov 2 · tomorrow · last ✓ Sun, Nov 1",
  ]);
});

test("chain last reaches the block mark model through card context", () => {
  const mark = {
    key: "repeat",
    family: "waiting",
    digit: null,
    more: null,
    reasons: [{ kind: "date", key: "repeat", text: "2026-11-02" }],
    tooltip: "↻ daily · when done · next Mon, Nov 2 · tomorrow",
  };
  const stub = stubBlockMarks(mark);
  const lineText = "- [?] Water the plants #task [repeat:: every day when done] [scheduled:: 2026-11-02]";
  const chainLast = { iso: "2026-11-01", state: "done" };
  planTaskCard({
    content: lineText,
    lineText,
    filePath: "Example.md",
    blockMarks: stub.api,
    chainLast,
    baseDate: new Date(2026, 10, 1),
  });
  assert.equal(stub.calls.length, 1);
  assert.deepEqual(stub.calls[0].options.chainLast, chainLast);
});
