// api.blockIdNaming v1 — a never-rejecting nameLine that opens the
// existing Block ID prompt for a given line and settles named, cancelled,
// or refused.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Plugin,
  helpers,
  createEditor,
  noticeMessages,
  resetNotices,
} = require("./block-id-prompt-harness.cjs");

function makePlugin() {
  const plugin = Object.create(Plugin.prototype);
  plugin.app = { workspace: { getLeavesOfType: () => [] } };
  plugin.promptOpen = false;
  plugin.lastPromptKey = null;
  plugin.scanTimer = null;
  plugin.suppressUntil = 0;
  return plugin;
}

function file(path = "Note.md") {
  return { path, extension: "md" };
}

test("blockIdNaming api is versioned, frozen, and never rejects", async () => {
  const api = helpers.createBlockIdNamingApi(makePlugin());
  assert.equal(api.version, 1);
  assert.ok(Object.isFrozen(api));
  const outcome = await api.nameLine({
    editor: createEditor("- Try mergiraf"),
    file: file(),
    line: 0,
    expectedText: "- Try mergiraf",
  });
  // The harness stubs Modal as an empty class, so opening throws; the call
  // still resolves (cancelled) and releases promptOpen.
  assert.deepEqual(outcome, { state: "cancelled" });
});

test("nameLine refuses without a prompt for every documented reason", async () => {
  const cases = [
    {
      name: "no editor",
      request: { editor: null, file: file(), line: 0, expectedText: "" },
      reason: "no Markdown file or editor",
    },
    {
      name: "non-markdown file",
      request: {
        editor: createEditor("- bullet"),
        file: { path: "Note.txt", extension: "txt" },
        line: 0,
        expectedText: "- bullet",
      },
      reason: "no Markdown file or editor",
    },
    {
      name: "line out of range",
      request: {
        editor: createEditor("- bullet"),
        file: file(),
        line: 7,
        expectedText: "- bullet",
      },
      reason: "line is out of range",
    },
    {
      name: "bullet changed",
      request: {
        editor: createEditor("- edited"),
        file: file(),
        line: 0,
        expectedText: "- original",
      },
      reason: "the bullet changed",
    },
    {
      name: "code fence",
      request: {
        editor: createEditor("```\n- not a target\n```\n- bullet"),
        file: file(),
        line: 1,
        expectedText: "- not a target",
      },
      reason: "line is in a code fence",
    },
    {
      name: "frontmatter",
      request: {
        editor: createEditor("---\ntitle: x\n---\n- bullet"),
        file: file(),
        line: 1,
        expectedText: "title: x",
      },
      reason: "line is in frontmatter",
    },
    {
      name: "not a list item",
      request: {
        editor: createEditor("plain paragraph"),
        file: file(),
        line: 0,
        expectedText: "plain paragraph",
      },
      reason: "line is not a list item",
    },
    {
      name: "already named",
      request: {
        editor: createEditor("- bullet ^try-mergiraf"),
        file: file(),
        line: 0,
        expectedText: "- bullet ^try-mergiraf",
      },
      reason: "already named ^try-mergiraf",
    },
  ];
  for (const { name, request, reason } of cases) {
    const plugin = makePlugin();
    const api = helpers.createBlockIdNamingApi(plugin);
    assert.deepEqual(await api.nameLine(request), {
      state: "refused",
      reason,
    }, name);
    assert.equal(plugin.promptOpen, false, `${name} leaves promptOpen false`);
  }
});

test("nameLine refuses while a prompt is already open", async () => {
  const plugin = makePlugin();
  plugin.promptOpen = true;
  const api = helpers.createBlockIdNamingApi(plugin);
  assert.deepEqual(
    await api.nameLine({
      editor: createEditor("- bullet"),
      file: file(),
      line: 0,
      expectedText: "- bullet",
    }),
    { state: "refused", reason: "a block ID prompt is already open" },
  );
});

test("nameLine with an unavailable plugin refuses instead of rejecting", async () => {
  const api = helpers.createBlockIdNamingApi(null);
  assert.deepEqual(await api.nameLine({}), {
    state: "refused",
    reason: "block ID prompt is unavailable",
  });
});

test("named appends the ID to the bullet's own line when it has children", async () => {
  const plugin = makePlugin();
  const content = [
    "- Try mergiraf [created::2026-11-09]",
    "\t- child note",
    "- next",
  ].join("\n");
  const editor = createEditor(content);
  const built = helpers.buildBlockIdNamingSource(
    editor,
    file("Notebooks.md"),
    0,
    "- Try mergiraf [created::2026-11-09]",
  );
  assert.ok(!built.refused, `unexpected refusal: ${built.refused}`);
  assert.equal(built.source.kind, "direct-add");
  assert.equal(built.source.addMode, "append");
  assert.equal(built.source.line, 0);
  assert.equal(built.source.expectedBlockText, "- Try mergiraf [created::2026-11-09]");
  const accepted = await plugin.submitBlockId(built.source, "try-mergiraf-merge");
  assert.equal(accepted, true);
  const lines = editor.getValue().split("\n");
  assert.equal(lines[0], "- Try mergiraf [created::2026-11-09] ^try-mergiraf-merge");
  assert.equal(lines[1], "\t- child note");
  assert.equal(lines[2], "- next");
});

test("pre-fill matches what Ctrl+6 suggests for the same note bullet", async () => {
  const line = "- Try mergiraf for conflicts [created::2026-11-09]";
  const content = [line, "\t- child note"].join("\n");
  const apiEditor = createEditor(content);
  const built = helpers.buildBlockIdNamingSource(apiEditor, file(), 0, line);
  assert.ok(!built.refused, `unexpected refusal: ${built.refused}`);
  const viaApi = await helpers.resolvePromptBlockIdSuggestion({}, built.source);

  const ctrlEditor = createEditor(content);
  ctrlEditor.setCursor({ line: 0, ch: 2 });
  const discovered = helpers.discoverSelectedBlockIdSource
    ? helpers.discoverSelectedBlockIdSource(ctrlEditor, file())
    : null;
  assert.ok(discovered && discovered.source, "Ctrl+6 finds the bullet");
  const viaCtrl = await helpers.resolvePromptBlockIdSuggestion(
    {},
    discovered.source,
  );
  assert.equal(viaApi.suggestion, viaCtrl.suggestion);
  assert.equal(viaApi.suggestion, "try-mergiraf-conflicts");
});

test("Ctrl+6 and nameLine try the task ID then a number when a requirement's words are taken", async () => {
  const lines = [
    "---", "title: sample ^docs-2", "---",
    "- [ ] #task Export ^export",
    "  - [ ] Setup",
    "    - [ ] Docs [created_at:: 2026-12-27T10:30]",
    "> Quoted row ^DOCS",
  ];
  const plugin = makePlugin();
  for (const expected of ["export-docs", "docs-2"]) {
    const editor = createEditor(lines.join("\n"));
    editor.setCursor({ line: 5, ch: 10 });
    const direct = helpers.discoverSelectedBlockIdSource(editor, file()).source;
    const api = helpers.buildBlockIdNamingSource(editor, file(), 5, lines[5]).source;
    for (const source of [direct, api]) {
      assert.equal((await helpers.resolvePromptBlockIdSuggestion(plugin, source)).suggestion, expected);
    }
    assert.equal(await plugin.submitBlockId(direct, "Docs"), false);
    assert.match(noticeMessages.at(-1), /already exists/);
    assert.equal(editor.getValue(), lines.join("\n"));
    lines.push("- Another ^Export-Docs");
  }
});

test("nameLine wires the modal source and settles named through onSettled", async () => {
  const plugin = makePlugin();
  let opened = null;
  plugin.openBlockIdNamingPrompt = (source) => {
    opened = source;
  };
  const api = helpers.createBlockIdNamingApi(plugin);
  const editor = createEditor("- Try mergiraf");
  const pending = api.nameLine({
    editor,
    file: file(),
    line: 0,
    expectedText: "- Try mergiraf",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(opened, "the prompt opens");
  assert.equal(opened.kind, "direct-add");
  assert.equal(opened.line, 0);
  assert.equal(plugin.promptOpen, true);
  opened.onSettled({ state: "named", id: "try-mergiraf" });
  // A late duplicate settles nothing more: the promise resolves once.
  opened.onSettled({ state: "cancelled" });
  assert.deepEqual(await pending, { state: "named", id: "try-mergiraf" });
});

test("BlockIdPromptModal settles named on save and cancelled on close, exactly once", async () => {
  const settlements = [];
  const fakePlugin = {
    submitBlockId: async (source, id) => {
      assert.equal(id, "try-mergiraf");
      return true;
    },
    cancelBlockIdPrompt: () => {},
    lastPromptKey: null,
    promptOpen: true,
  };
  const modal = new helpers.BlockIdPromptModal(
    {},
    fakePlugin,
    { onSettled: (result) => settlements.push(result) },
  );
  modal.input = { getValue: () => "try-mergiraf" };
  modal.close = () => {};
  await modal.submit();
  assert.deepEqual(settlements, [{ state: "named", id: "try-mergiraf" }]);
  // A close after a completed submit settles nothing more.
  modal.contentEl = { empty: () => {} };
  modal.onClose();
  assert.deepEqual(settlements, [{ state: "named", id: "try-mergiraf" }]);
  assert.equal(fakePlugin.promptOpen, false);
});

test("BlockIdPromptModal settles cancelled when a failed submit is followed by close", async () => {
  const settlements = [];
  const fakePlugin = {
    submitBlockId: async () => false,
    cancelBlockIdPrompt: () => {},
    lastPromptKey: null,
    promptOpen: true,
  };
  const modal = new helpers.BlockIdPromptModal(
    {},
    fakePlugin,
    { onSettled: (result) => settlements.push(result) },
  );
  modal.input = { getValue: () => "taken-id" };
  modal.close = () => {};
  await modal.submit();
  assert.deepEqual(settlements, []);
  modal.contentEl = { empty: () => {} };
  modal.onClose();
  assert.deepEqual(settlements, [{ state: "cancelled" }]);
  // A second close settles nothing more.
  modal.onClose();
  assert.deepEqual(settlements, [{ state: "cancelled" }]);
  assert.equal(fakePlugin.promptOpen, false);
});

test("BlockIdPromptModal without onSettled behaves as before", async () => {
  const fakePlugin = {
    submitBlockId: async () => true,
    cancelBlockIdPrompt: () => {},
    lastPromptKey: null,
    promptOpen: true,
  };
  const modal = new helpers.BlockIdPromptModal({}, fakePlugin, {});
  modal.input = { getValue: () => "my-id" };
  modal.close = () => {};
  await modal.submit();
  assert.equal(modal.completed, true);
  modal.contentEl = { empty: () => {} };
  modal.onClose();
  assert.equal(fakePlugin.promptOpen, false);
});

test("nameLine refuses fenced bullets without a prompt or write", async () => {
  const cases = [
    ["- ```", "  - hidden", "  ```"],
    ["    ```", "    - hidden", "    ```"],
    ["  ```", "  - hidden", "  ```"],
    ["  ~~~", "  - hidden", "  ~~~"],
    ["- ~~~", "  - hidden", "  ~~~"],
  ];
  for (const lines of cases) {
    const plugin = makePlugin();
    let opened = false;
    plugin.openBlockIdNamingPrompt = () => {
      opened = true;
    };
    const api = helpers.createBlockIdNamingApi(plugin);
    const editor = createEditor(lines.join("\n"));
    const before = editor.getValue();
    const outcome = await api.nameLine({
      editor,
      file: file(),
      line: 1,
      expectedText: lines[1],
    });
    assert.deepEqual(outcome, {
      state: "refused",
      reason: "line is in a code fence",
    }, JSON.stringify(lines));
    assert.equal(opened, false, "no prompt opens");
    assert.equal(editor.getValue(), before, "no write lands");
    assert.equal(plugin.promptOpen, false, "promptOpen stays false");
  }
  const ordinary = ["- note", "  - nested note", "- next"];
  const ordinaryPlugin = makePlugin();
  let ordinaryOpened = null;
  ordinaryPlugin.openBlockIdNamingPrompt = (source) => {
    ordinaryOpened = source;
  };
  const ordinaryApi = helpers.createBlockIdNamingApi(ordinaryPlugin);
  const ordinaryEditor = createEditor(ordinary.join("\n"));
  const pending = ordinaryApi.nameLine({
    editor: ordinaryEditor,
    file: file(),
    line: 1,
    expectedText: "  - nested note",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(ordinaryOpened, "ordinary nested note still opens");
  ordinaryOpened.onSettled({ state: "cancelled" });
  assert.deepEqual(await pending, { state: "cancelled" });
});

test("apiNaming suppresses the generic add notice but keeps standalone flows", async () => {
  const plugin = makePlugin();
  plugin.suppressEditorScans = () => {};
  const line = "- Try mergiraf";
  const editor = createEditor(line);
  const built = helpers.buildBlockIdNamingSource(editor, file(), 0, line);
  assert.ok(!built.refused);
  assert.equal(built.source.apiNaming, true);
  resetNotices();
  const accepted = await plugin.submitBlockId(built.source, "try-mergiraf");
  assert.equal(accepted, true);
  assert.equal(editor.getValue(), "- Try mergiraf ^try-mergiraf");
  assert.deepEqual([...noticeMessages], []);
  resetNotices();
  const plainEditor = createEditor("- standalone");
  const plainAccepted = await plugin.submitBlockId({
    kind: "direct-add",
    editor: plainEditor,
    sourcePath: "Note.md",
    line: 0,
    startCh: "- standalone".length,
    endCh: "- standalone".length,
    addMode: "append",
    rangeStartLine: 0,
    rangeEndLine: 0,
    expectedBlockText: "- standalone",
    previewText: "- standalone",
  }, "standalone-id");
  assert.equal(plainAccepted, true);
  assert.deepEqual([...noticeMessages], ["Added block ID"]);
  resetNotices();
});

test("BlockIdPromptModal settles exactly once on close-during-save orderings", async () => {
  async function closeDuringSave(settleWith) {
    const settlements = [];
    let release = null;
    const gate = new Promise((resolve, reject) => {
      release = { resolve, reject };
    });
    const fakePlugin = {
      submitBlockId: () => gate,
      cancelBlockIdPrompt: () => {},
      lastPromptKey: null,
      promptOpen: true,
    };
    const modal = new helpers.BlockIdPromptModal(
      {},
      fakePlugin,
      { onSettled: (result) => settlements.push(result) },
    );
    modal.input = { getValue: () => "my-id" };
    modal.close = () => {};
    modal.contentEl = { empty: () => {} };
    const submitting = modal.submit();
    modal.onClose();
    assert.equal(fakePlugin.promptOpen, false);
    assert.deepEqual(settlements, []);
    if (settleWith === "resolve-true") {
      release.resolve(true);
    } else if (settleWith === "resolve-false") {
      release.resolve(false);
    } else {
      release.reject(new Error("write failed"));
    }
    await submitting;
    return { settlements, modal, fakePlugin };
  }
  {
    const { settlements } = await closeDuringSave("resolve-true");
    assert.deepEqual(settlements, [{ state: "named", id: "my-id" }]);
  }
  {
    const { settlements } = await closeDuringSave("resolve-false");
    assert.deepEqual(settlements, [{ state: "cancelled" }]);
  }
  {
    const { settlements } = await closeDuringSave("reject");
    assert.deepEqual(settlements, [{ state: "cancelled" }]);
  }
  {
    const settlements = [];
    const fakePlugin = {
      submitBlockId: async () => true,
      cancelBlockIdPrompt: () => {},
      lastPromptKey: null,
      promptOpen: true,
    };
    const modal = new helpers.BlockIdPromptModal(
      {},
      fakePlugin,
      { onSettled: (result) => settlements.push(result) },
    );
    modal.input = { getValue: () => "my-id" };
    modal.close = () => {};
    const first = modal.submit();
    const second = modal.submit();
    await first;
    await second;
    modal.contentEl = { empty: () => {} };
    modal.onClose();
    modal.onClose();
    assert.deepEqual(settlements, [{ state: "named", id: "my-id" }]);
    assert.equal(fakePlugin.promptOpen, false);
  }
});
