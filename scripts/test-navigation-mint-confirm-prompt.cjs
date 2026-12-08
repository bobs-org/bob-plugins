// Mint-confirm picker stage (bob-cli-vu.2): Depends-On / Blocks gestures
// show the New block ID stage pre-filled with the SB mint. ↵ writes in
// the same transaction; Esc/q/Ctrl+[ / modal close cancel with nothing
// written. batch_accept = each: one prompt per id-less task.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  helpers,
  notices,
  stubPlugin,
  stubStageModal,
  stubRowEl,
  TransactionEditor,
} = require("./navigation-dependencies-stage-harness.cjs");

function resetNotices() {
  notices.length = 0;
}

function stubbedModal(content, filePath = "Tasks.md", cursorLine = 0) {
  const { plugin } = stubPlugin({ [filePath]: content });
  plugin.readDependencyVaultFileList = () => [filePath];
  plugin.dependencyLinkpathResolver = () => () => filePath;
  const editor = new TransactionEditor(content, { line: cursorLine, ch: 0 });
  const modal = stubStageModal(plugin, editor, filePath, cursorLine);
  modal.resultsEl = {};
  modal.inputEl = { value: "", select: () => {} };
  modal.renderAll = () => {};
  modal.renderResults = () => {};
  const applied = [];
  const originalApply = modal.applyOptions.bind(modal);
  modal.applyOptions = (options) => {
    applied.push(options);
    return originalApply(options);
  };
  plugin.activeBulletPropertyPicker = modal;
  return { plugin, editor, modal, applied };
}

function requestFor(path, line, rawLine, suggestedId) {
  return {
    key: `${path}\0${line}`,
    path,
    line,
    rawLine,
    suggestedId,
    reason: "blocks",
    note: path,
  };
}

function closeModalQuietly(modal) {
  modal.modalEl = modal.modalEl || { removeClass: () => {} };
  modal.contentEl = modal.contentEl || { empty: () => {} };
  if (typeof modal.onClose === "function") {
    modal.onClose();
  }
}

function startMintConfirmWrite(plugin, modal, args) {
  let release;
  const shown = new Promise((resolve) => {
    release = resolve;
  });
  const write = plugin.applyDependencyEdit({
    ...args,
    confirmMintedIds: (requests) => {
      const pending = modal.promptMintedBlockIds(requests);
      release();
      return pending;
    },
  });
  return { write, shown };
}

async function waitForMintConfirm(shown, modal) {
  let timer;
  try {
    await Promise.race([
      shown,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("confirmMintedIds was never called")),
          2000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(modal.blockIdMode, "mint-confirm");
}

test("mint-confirm stage pre-fills the SB mint and names the BLOCKS link", () => {
  const content = "- [ ] #task Add support for a new tag\n- [ ] #task Prerequisite ^target";
  const { modal, applied } = stubbedModal(content);
  const suggested = helpers.mintDependentBlockId(
    "- [ ] #task Add support for a new tag",
    new Set(["target"]),
  );
  modal.showBlockIdStage(
    {
      path: "Tasks.md",
      line: 0,
      rawLine: "- [ ] #task Add support for a new tag",
      displayText: "Add support for a new tag",
      existingIdField: null,
    },
    { mode: "mint-confirm", suggestedId: suggested, position: 1, total: 1, reason: "blocks" },
  );
  assert.equal(modal.blockIdMode, "mint-confirm");
  assert.equal(modal.inputEl.value, suggested);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].title, "New block ID");
  assert.match(applied[0].getSubtitle(), /Name this task for its .*BLOCKS link · line 1/u);
  const hints = helpers.getBulletPropertyBlockIdHints({ mintConfirm: true, last: true });
  assert.deepEqual(
    hints.map((entry) => entry.label),
    ["Accept", "Cancel"],
  );
  assert.equal(
    hints.some((entry) => (entry.keys || []).some((key) => String(key).includes("⇧"))),
    false,
  );
});

test("mint-confirm queue shows ID k of n and Next until the last prompt", () => {
  const content = "- [ ] #task First\n- [ ] #task Second\n- [ ] #task Prerequisite ^target";
  const { modal, applied } = stubbedModal(content);
  modal.showBlockIdStage(
    {
      path: "Tasks.md",
      line: 0,
      rawLine: "- [ ] #task First",
      displayText: "First",
      existingIdField: null,
    },
    { mode: "mint-confirm", suggestedId: "first", position: 1, total: 2, reason: "blocks" },
  );
  assert.match(applied[0].getSubtitle(), /ID 1 of 2/);
  const nextHints = helpers.getBulletPropertyBlockIdHints({
    mintConfirm: true,
    last: false,
  });
  assert.equal(nextHints[0].label, "Next");
  const lastHints = helpers.getBulletPropertyBlockIdHints({
    mintConfirm: true,
    last: true,
  });
  assert.equal(lastHints[0].label, "Accept");
});

test("mint-confirm preview appends ^id and never writes [id::]", () => {
  const content = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const { modal } = stubbedModal(content);
  modal.blockIdMode = "mint-confirm";
  const row = stubRowEl();
  modal.renderBlockIdPreviewItem(
    {
      id: "dependent",
      valid: true,
      state: "ok",
      message: "Ready",
      task: { displayText: "Dependent", existingIdField: null },
    },
    row,
    "",
  );
  const preview = row.children.find((child) => child.cls === "bob-cnp-row-text")
    .children.find((child) => child.cls === "bob-cnp-blockid-preview");
  assert.match(preview.text, /Appends \^dependent to: Dependent/);
  assert.equal(preview.text.includes("[id::"), false);
});

test("promptMintedBlockIds resolves confirmed ids one at a time with shared reservations", async () => {
  const content = "- [ ] #task Alpha\n- [ ] #task Beta\n- [ ] #task Prerequisite ^target";
  const { modal } = stubbedModal(content);
  const first = helpers.mintDependentBlockId("- [ ] #task Alpha", new Set(["target"]));
  const second = helpers.mintDependentBlockId("- [ ] #task Beta", new Set(["target", first]));
  const pending = modal.promptMintedBlockIds([
    requestFor("Tasks.md", 0, "- [ ] #task Alpha", first),
    requestFor("Tasks.md", 1, "- [ ] #task Beta", second),
  ]);
  assert.equal(modal.blockIdMode, "mint-confirm");
  assert.equal(modal.inputEl.value, first);
  assert.equal(
    modal.confirmBlockId({ valid: true, id: first }),
    false,
  );
  assert.equal(modal.inputEl.value, second);
  assert.equal(
    modal.confirmBlockId({ valid: true, id: "typed-beta" }),
    false,
  );
  const overrides = await pending;
  assert.equal(overrides.get("Tasks.md\0" + "0"), first);
  assert.equal(overrides.get("Tasks.md\0" + "1"), "typed-beta");
  assert.equal(modal.pendingMintConfirm, null);
});

test("Esc / modal close resolves null and writes nothing", async () => {
  resetNotices();
  const content = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const { modal, editor } = stubbedModal(content);
  const suggested = helpers.mintDependentBlockId(
    "- [ ] #task Dependent",
    new Set(["target"]),
  );
  const pending = modal.promptMintedBlockIds([
    requestFor("Tasks.md", 0, "- [ ] #task Dependent", suggested),
  ]);
  modal.modalEl = { removeClass: () => {} };
  modal.contentEl = { empty: () => {} };
  const before = notices.length;
  modal.onClose();
  const result = await pending;
  assert.equal(result, null);
  assert.equal(editor.content, content);
  assert.equal(editor.undoGroups, 0);
  assert.equal(notices.length, before);
});

test("target +id still comes first; mint-confirm is a later mode", async () => {
  const content = "- [ ] #task Dependent\n- [ ] #task Target";
  const { modal, editor } = stubbedModal(content);
  const prompts = [];
  const originalShow = modal.showBlockIdStage.bind(modal);
  modal.showBlockIdStage = (task, options) => {
    prompts.push({ task, options });
    return originalShow(task, options);
  };
  const item = {
    path: "Tasks.md",
    line: 1,
    rawLine: "- [ ] #task Target",
    displayText: "Target",
    stageSection: "results",
    disabled: false,
    alreadyLinked: false,
    needsBlockIdPrompt: true,
  };
  const applied = await modal.chooseTaskDependency(item);
  assert.equal(applied, false);
  assert.equal(prompts[0].options.mode, "single");
  assert.equal(editor.content, content);
});

test("applyDependencyEdit through promptMintedBlockIds writes one undo group", async () => {
  resetNotices();
  const content = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const { plugin, modal, editor } = stubbedModal(content);
  plugin.app.workspace.getLeavesOfType = () => [
    { view: { file: { path: "Tasks.md" }, editor } },
  ];
  const plan = helpers.planDependencyEdit({
    content,
    parentLine: 0,
    parentPath: "Tasks.md",
    add: [{ path: "Tasks.md", blockId: "target" }],
    remove: [],
    files: { "Tasks.md": content },
    vaultFiles: ["Tasks.md"],
    resolveLinkpath: null,
    blocksLinesEnabled: true,
  });
  assert.ok(plan.mintedDependent);
  const { write, shown } = startMintConfirmWrite(plugin, modal, {
    editor,
    parentPath: "Tasks.md",
    parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    files: { "Tasks.md": content },
  });
  try {
    await waitForMintConfirm(shown, modal);
    assert.equal(modal.inputEl.value, plan.mintedDependent.suggestedId);
    modal.confirmBlockId({ valid: true, id: plan.mintedDependent.suggestedId });
    const outcome = await write;
    assert.equal(outcome.ok, true, JSON.stringify(outcome));
    assert.equal(editor.undoGroups, 1);
    assert.match(editor.content, new RegExp(`\\^${plan.mintedDependent.suggestedId}`));
    assert.match(editor.content, /⛓️ \*\*DEPENDS ON:\*\* \[\[#\^target\]\]/);
    assert.match(editor.content, /🧱 \*\*BLOCKS:\*\*/);
    const dependentLine = String(editor.content).split(/\r?\n/)[0];
    assert.match(dependentLine, new RegExp(`\\^${plan.mintedDependent.suggestedId}`));
    assert.equal(dependentLine.includes("[id::"), false);
  } finally {
    closeModalQuietly(modal);
  }
});

test("applyDependencyEdit Esc through the picker writes nothing and shows no notice", async () => {
  resetNotices();
  const content = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const { plugin, modal, editor } = stubbedModal(content);
  const before = notices.length;
  const { write, shown } = startMintConfirmWrite(plugin, modal, {
    editor,
    parentPath: "Tasks.md",
    parentLine: 0,
    add: [{ path: "Tasks.md", blockId: "target" }],
    files: { "Tasks.md": content },
  });
  try {
    await waitForMintConfirm(shown, modal);
    closeModalQuietly(modal);
    const outcome = await write;
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, "block-id-cancelled");
    assert.equal(editor.content, content);
    assert.equal(editor.undoGroups, 0);
    assert.equal(notices.length, before);
  } finally {
    closeModalQuietly(modal);
  }
});

test("setLocalTaskDependencyLink stays synchronous when there is no callback", () => {
  const content = "- [ ] #task Dependent\n- [ ] #task Prerequisite ^target";
  const { plugin, editor } = stubbedModal(content);
  plugin.activeBulletPropertyPicker = null;
  const result = plugin.setLocalTaskDependencyLink(
    editor,
    { line: 0, ch: 0 },
    "target",
    { filePath: "Tasks.md", linkBlockId: "target" },
  );
  assert.equal(result, true);
  assert.equal(typeof result.then, "undefined");
  assert.match(editor.content, /\^[A-Za-z0-9-]+/);
});

test("mintConfirmSubtitle uses the note name for a cross-note dependent", () => {
  const same = helpers.mintConfirmSubtitle(
    { reason: "blocks", line: 57, path: "sase_blog.md" },
    1,
    1,
    "sase_blog.md",
  );
  assert.match(same, /line 58/);
  assert.equal(same.includes("sase_blog"), false);
  const cross = helpers.mintConfirmSubtitle(
    { reason: "blocks", line: 57, path: "sase_blog.md" },
    1,
    1,
    "Tasks.md",
  );
  assert.match(cross, /sase_blog · line 58/);
  const relation = helpers.mintConfirmSubtitle(
    { reason: "relation", line: 0, path: "Tasks.md" },
    2,
    3,
    "Other.md",
  );
  assert.match(relation, /ID 2 of 3/);
  assert.match(relation, /LINKED FROM/);
});
