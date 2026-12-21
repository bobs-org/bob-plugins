// Shared close-date and Mod+X scope helpers for the Obsidian task pickers.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: block } = require("./block-id-prompt-harness.cjs");
const { helpers: navigation } = require("./navigation-hotkeys-harness.cjs");

const pluginsRoot = path.join(__dirname, "..", "plugins");
const plugins = [
  { id: "block-id-prompt", file: "033-task-picker-scope-twin.js", helpers: block },
  { id: "bob-navigation-hotkeys", file: "016a-task-picker-scope-twin.js", helpers: navigation },
];

function sourcePath(id, file) {
  return path.join(pluginsRoot, id, "src", file);
}

test("the picker-scope helper is a byte-identical twin loaded before its consumers", () => {
  const canonical = fs.readFileSync(sourcePath("block-id-prompt", plugins[0].file));
  for (const plugin of plugins) {
    const manifest = JSON.parse(fs.readFileSync(sourcePath(plugin.id, "fragments.json"), "utf8"));
    assert.ok(manifest.includes(plugin.file), `${plugin.id} lists ${plugin.file}`);
    const helperIndex = manifest.indexOf(plugin.file);
    assert.ok(helperIndex < manifest.indexOf(plugin.id === "block-id-prompt" ? "087-task-wikilink-picker-modal.js" : "480a-task-scope-api.js"));
    assert.ok(fs.readFileSync(sourcePath(plugin.id, plugin.file)).equals(canonical), `${plugin.id} twin bytes`);
    const built = fs.readFileSync(path.join(pluginsRoot, plugin.id, "main.js"), "utf8");
    assert.ok(built.includes(`// ---- src/${plugin.file} ----\n${canonical}`), `${plugin.id} build includes twin`);
  }
});

test("the twin extracts only witnessed close dates and same-day close minutes", () => {
  for (const { helpers } of plugins) {
    assert.deepEqual(
      helpers.taskPickerCloseFields("- [x] #task Done [closed_at:: 2026-12-14T19:42] [completion:: 2026-12-14]", "x", "DONE"),
      { closed: "2026-12-14", closed_at: "2026-12-14T19:42" },
    );
    assert.deepEqual(
      helpers.taskPickerCloseFields("- [-] #task Cancel [closed_at:: 2026-12-13T19:42] [cancelled:: 2026-12-14]", "-", "CANCELLED"),
      { closed: "2026-12-14", closed_at: null },
    );
    assert.deepEqual(helpers.taskPickerCloseFields("- [ ] #task Open [completion:: 2026-12-14]", " ", "TODO"), {
      closed: null,
      closed_at: null,
    });
    assert.equal(helpers.isClosedOrArchivedTask({ open: true, notePath: "done/old.md" }), true);
    assert.equal(helpers.isClosedOrArchivedTask({ open: false, notePath: "Tasks.md" }), true);
    assert.equal(helpers.isClosedOrArchivedTask({ open: true, notePath: "Tasks.md" }), false);
  }
});

test("closed order is hidden-last, newest date/minute, dated-first, then path and line", () => {
  const { compareClosedTasksNewestFirst } = block;
  const rows = [
    { notePath: "z.md", line: 1, closed: "2026-12-14", closed_at: null },
    { notePath: "a.md", line: 2, closed: "2026-12-14", closed_at: "2026-12-14T08:03" },
    { notePath: "a.md", line: 1, closed: "2026-12-14", closed_at: "2026-12-14T19:42" },
    { notePath: "a.md", line: 3, closed: null, closed_at: null },
    { notePath: "b.md", line: 1, closed: "2026-12-15", closed_at: null, hidden: true },
    { notePath: "b.md", line: 2, closed: "2026-12-13", closed_at: null },
  ];
  rows.sort(compareClosedTasksNewestFirst);
  assert.deepEqual(rows.map((row) => `${row.notePath}|${row.line}`), [
    "a.md|1",
    "a.md|2",
    "z.md|1",
    "b.md|2",
    "a.md|3",
    "b.md|1",
  ]);
});

test("close badges and platform hints use the shared copy", () => {
  for (const { helpers } of plugins) {
    assert.equal(helpers.formatCloseBadge("x", "2026-09-14", new Date(2026, 9, 2)), "Done Sep 14");
    assert.equal(helpers.formatCloseBadge("-", "2025-08-03", new Date(2026, 9, 2)), "Cancelled Aug 3, 2025");
    assert.equal(helpers.formatCloseBadge("x", null, new Date(2026, 9, 2)), "Done");
    assert.equal(helpers.closedScopeToggleHint(false, true), "⌘X show closed");
    assert.equal(helpers.closedScopeToggleHint(true, false), "Ctrl+X show open");
  }
});

test("Mod+X toggles only with exact modifiers, no composition/repeat, and a collapsed selection", () => {
  const previousPlatform = global.Platform;
  try {
    const input = { selectionStart: 2, selectionEnd: 2 };
    const event = (overrides = {}) => ({ key: "x", metaKey: false, ctrlKey: true, shiftKey: false, altKey: false, repeat: false, isComposing: false, ...overrides });
    global.Platform = { isMacOS: false };
    assert.equal(block.isClosedScopeToggleKeydown(event(), input), true);
    assert.equal(block.isClosedScopeToggleKeydown(event({ shiftKey: true }), input), false);
    assert.equal(block.isClosedScopeToggleKeydown(event({ metaKey: true }), input), false);
    assert.equal(block.isClosedScopeToggleKeydown(event({ repeat: true }), input), false);
    assert.equal(block.isClosedScopeToggleKeydown(event({ isComposing: true }), input), false);
    assert.equal(block.isClosedScopeToggleKeydown(event({ keyCode: 229 }), input), false);
    assert.equal(block.isClosedScopeToggleKeydown(event(), { selectionStart: 1, selectionEnd: 3 }), false);
    global.Platform = { isMacOS: true };
    assert.equal(block.isClosedScopeToggleKeydown(event({ ctrlKey: false, metaKey: true }), input), true);
    assert.equal(block.isClosedScopeToggleKeydown(event({ metaKey: true }), input), false);
  } finally {
    if (previousPlatform === undefined) delete global.Platform;
    else global.Platform = previousPlatform;
  }
});
