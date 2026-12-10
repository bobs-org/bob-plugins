// Reference reparent dispatch (reparent-surfaces phase of
// plan:202612/ref_reparent_obsidian_gestures.md): nav-side detection and
// routing for Ctrl+Shift+- on library ref notes and Ctrl+Shift+M on their
// managed reading-task embeds. Real tasks keep the landed JS mover, and
// unknown or absent capability never spawns.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  notices,
  helpers: H,
  TransactionEditor,
} = require("./navigation-hotkeys-harness.cjs");

function refFile(path = "ref/papers/attention.md") {
  return { path, basename: path.split("/").pop().replace(/\.md$/i, "") };
}

function makeApp({ files = [], frontmatterByPath = {}, blocksByPath = {}, ledgerApi = undefined } = {}) {
  const plugins = {};
  if (ledgerApi !== undefined) plugins["bob-ledger-tools"] = { api: ledgerApi };
  return {
    vault: {
      getMarkdownFiles: () => files.slice(),
      getAbstractFileByPath: (path) => files.find((file) => file.path === path) || null,
    },
    metadataCache: {
      getFileCache: (file) => ({
        frontmatter: (file && frontmatterByPath[file.path]) || {},
        ...(file && blocksByPath[file.path] ? { blocks: blocksByPath[file.path] } : {}),
      }),
    },
    workspace: {},
    plugins: { plugins },
  };
}

function availableLedgerApi({ available = true, opened = null } = {}) {
  const calls = opened || { open: [] };
  return {
    calls,
    api: {
      openRefReparent: Object.assign(
        (notePath, options) => {
          calls.open.push({ notePath, options });
          return { picker: true };
        },
        { version: 1 },
      ),
      refReparent: {
        available: () => ({ available, status: available ? "confirmed" : "absent", message: "", key: "k" }),
      },
    },
  };
}

function makeNavPlugin(app, overrides = {}) {
  const plugin = Object.create(H.BobNavigationHotkeysRefReparentDispatchMixin.prototype);
  plugin.app = app;
  plugin.isMarkdownFile = (file) => Boolean(file && typeof file.path === "string" && /\.md$/i.test(file.path));
  plugin.resolveLinkTargetFile = (target, sourcePath) => {
    void sourcePath;
    const stem = String(target || "").split("#")[0].split("|")[0].trim();
    return app.vault.getMarkdownFiles().find((file) => file.path === stem || file.basename === stem.replace(/\.md$/i, "")) || null;
  };
  plugin.getActiveMarkdownFile = () => overrides.activeFile || null;
  plugin.getActiveMarkdownView = () => overrides.activeView || null;
  return Object.assign(plugin, overrides.extra || {});
}

function editorWith(content, line) {
  return new TransactionEditor(content, { line, ch: 0 });
}

function combineMixins(...protos) {
  const combined = Object.create(protos[0]);
  for (const proto of protos.slice(1)) {
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === "constructor") continue;
      Object.defineProperty(combined, name, Object.getOwnPropertyDescriptor(proto, name));
    }
  }
  return combined;
}

const REF_BODY = "# Attention Is All You Need\n\n![[memory.md#^ref-attention]]\n\nSome prose.\n";

// --- Library ref detection ---

test("only exact type [[ref]] notes under ref/ qualify", () => {
  assert.equal(H.isRefLibraryNoteForReparent("ref/x.md", { type: "[[ref]]" }), true);
  assert.equal(H.isRefLibraryNoteForReparent("ref/nested/x.md", { type: "ref" }), true);
  assert.equal(H.isRefLibraryNoteForReparent("ref/x.md", { type: ["[[ref]]"] }), true);
  assert.equal(H.isRefLibraryNoteForReparent("ref/x.md", { type: "[[area]]" }), false);
  assert.equal(H.isRefLibraryNoteForReparent("ref/x.md", { type: ["[[ref]]", "[[area]]"] }), false);
  assert.equal(H.isRefLibraryNoteForReparent("ref/x.md", {}), false);
  assert.equal(H.isRefLibraryNoteForReparent("projects/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.isRefLibraryNoteForReparent("ref/.hidden/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.isRefLibraryNoteForReparent("ref/ref_history/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.isRefLibraryNoteForReparent("ref/x (conflict).md", { type: "[[ref]]" }), false);
  assert.equal(H.isRefLibraryNoteForReparent("Ref/x.md", { type: "[[ref]]" }), false);
  assert.equal(H.NAV_REF_REPARENT_API_VERSION, 1);
});

test("the api lookup needs the versioned opener and availability reader", () => {
  const app = makeApp({ ledgerApi: availableLedgerApi().api });
  assert.ok(H.lookupNavRefReparentApi(app), "versioned opener resolves");
  const stale = availableLedgerApi();
  stale.api.openRefReparent.version = 2;
  assert.equal(H.lookupNavRefReparentApi(makeApp({ ledgerApi: stale.api })), null, "a version skew never dispatches");
  assert.equal(H.lookupNavRefReparentApi(makeApp({})), null, "no ledger plugin never dispatches");
  assert.equal(H.lookupNavRefReparentApi(makeApp({ ledgerApi: {} })), null);
  assert.equal(H.lookupNavRefReparentApi(null), null);
});

// --- Managed-embed detection ---

test("only a bare block embed on its own line is managed", () => {
  assert.deepEqual(H.refReparentEmbedTargetOnLine("![[memory.md#^ref-attention]]"), { target: "memory.md", blockId: "ref-attention" });
  assert.deepEqual(H.refReparentEmbedTargetOnLine("  ![[memory.md#^ref-attention]]  "), { target: "memory.md", blockId: "ref-attention" });
  assert.equal(H.refReparentEmbedTargetOnLine("![[memory.md#^ref-attention|alias]]"), null, "aliases are never managed");
  assert.equal(H.refReparentEmbedTargetOnLine("![[memory.md]]"), null, "a plain embed has no block");
  assert.equal(H.refReparentEmbedTargetOnLine("[[memory.md#^ref-attention]]"), null, "a body link is not an embed");
  assert.equal(H.refReparentEmbedTargetOnLine("- [ ] task"), null);
  assert.equal(H.refReparentEmbedTargetOnLine(""), null);
});

test("the managed slot mirrors the residence rule: H1 run, prose and fences end it", () => {
  assert.equal(H.findRefManagedEmbedLine(REF_BODY, 2), 2);
  assert.equal(H.findRefManagedEmbedLine(REF_BODY, 0), -1, "the H1 itself is not the embed");
  assert.equal(H.findRefManagedEmbedLine(REF_BODY, 4), -1, "prose is never managed");
  const aliased = "# Title\n\n![[a.md#^x|alias]]\n\n![[memory.md#^ref-attention]]\n";
  assert.equal(H.findRefManagedEmbedLine(aliased, 4), 4, "alias-bearing embeds are skipped like blanks");
  const later = "# Title\n\nSome prose.\n\n![[memory.md#^ref-attention]]\n";
  assert.equal(H.findRefManagedEmbedLine(later, 4), -1, "an arbitrary later embed is not managed");
  const fenced = "# Title\n\n```\n![[memory.md#^ref-attention]]\n```\n";
  assert.equal(H.findRefManagedEmbedLine(fenced, 3), -1, "fenced lines never count");
  const noH1 = "![[memory.md#^ref-attention]]\n\n## Notes\n";
  assert.equal(H.findRefManagedEmbedLine(noH1, 0), 0, "no-H1 bodies keep the legacy top search");
  const region = "# Title\n\n<!-- highlights:begin -->\n![[memory.md#^ref-attention]]\n";
  assert.equal(H.findRefManagedEmbedLine(region, 3), -1, "the region begin ends the run");
});

// --- Ctrl+Shift+- routing ---

test("Ctrl+Shift+- on a ref note opens the shared picker", () => {
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]", parent: "[[reading]]" } };
  const app = makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: availableLedgerApi().api });
  const plugin = makeNavPlugin(app, { activeFile: refFile() });
  assert.equal(plugin.openRefReparentInsteadOfParentPicker(refFile()), true);
  const ledger = app.plugins.plugins["bob-ledger-tools"].api;
  void ledger;
});

test("Ctrl+Shift+- records one opener call with the hotkey source", () => {
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]" } };
  const holder = availableLedgerApi();
  const app = makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: holder.api });
  const plugin = makeNavPlugin(app);
  assert.equal(plugin.openRefReparentInsteadOfParentPicker(refFile()), true);
  assert.deepEqual(holder.calls.open, [{ notePath: "ref/papers/attention.md", options: { source: "hotkey" } }]);
});

test("Ctrl+Shift+- without capability shows the reading-task guidance", () => {
  notices.length = 0;
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]" } };
  const holder = availableLedgerApi({ available: false });
  const app = makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: holder.api });
  const plugin = makeNavPlugin(app);
  assert.equal(plugin.openRefReparentInsteadOfParentPicker(refFile()), true, "handled: the generic picker stays closed");
  assert.deepEqual(holder.calls.open, [], "no CLI path is touched");
  assert.match(notices[notices.length - 1], /reverted/);
  assert.match(notices[notices.length - 1], /Ctrl\+Shift\+M/);
});

test("Ctrl+Shift+- without the ledger api consumes with guidance, never the generic writer", () => {
  notices.length = 0;
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]" } };
  const noLedger = makeNavPlugin(makeApp({ files: [refFile()], frontmatterByPath }));
  assert.equal(noLedger.openRefReparentInsteadOfParentPicker(refFile()), true, "handled: the generic picker stays closed");
  assert.match(notices[notices.length - 1], /reverted/);
});

test("Ctrl+Shift+- version skew and failed openers consume with guidance", () => {
  notices.length = 0;
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]" } };
  const skewed = availableLedgerApi();
  skewed.api.openRefReparent.version = 2;
  const skewedPlugin = makeNavPlugin(makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: skewed.api }));
  assert.equal(skewedPlugin.openRefReparentInsteadOfParentPicker(refFile()), true);
  assert.deepEqual(skewed.calls.open, [], "a version skew never dispatches");
  assert.match(notices[notices.length - 1], /reverted/);
  const failing = availableLedgerApi();
  failing.api.openRefReparent = Object.assign(() => null, { version: 1 });
  const failingPlugin = makeNavPlugin(makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: failing.api }));
  assert.equal(failingPlugin.openRefReparentInsteadOfParentPicker(refFile()), true, "a failed opener never falls through");
});

test("Ctrl+Shift+- on plain notes falls through", () => {
  const holder = availableLedgerApi();
  const plain = makeNavPlugin(makeApp({
    files: [{ path: "projects/x.md", basename: "x" }],
    frontmatterByPath: { "projects/x.md": { type: "[[project]]" } },
    ledgerApi: holder.api,
  }));
  assert.equal(plain.openRefReparentInsteadOfParentPicker({ path: "projects/x.md", basename: "x" }), false);
  assert.deepEqual(holder.calls.open, [], "ordinary parent changes never spawn the reparent path");
});

// --- Ctrl+Shift+M managed-embed routing ---

function managedApp(overrides = {}) {
  const files = [refFile(), { path: "memory.md", basename: "memory" }];
  return makeApp({
    files,
    frontmatterByPath: { "ref/papers/attention.md": { type: "[[ref]]" }, "memory.md": {} },
    blocksByPath: { "memory.md": { "ref-attention": { line: 3 } } },
    ...overrides,
  });
}

test("Ctrl+Shift+M on the managed embed opens the picker and keeps the cursor", () => {
  const holder = availableLedgerApi();
  const app = managedApp({ ledgerApi: holder.api });
  const editor = editorWith(REF_BODY, 2);
  const view = { file: refFile(), editor };
  const plugin = makeNavPlugin(app, { activeView: view });
  assert.deepEqual(plugin.refReparentManagedEmbedAtCursor(editor, view), {
    notePath: "ref/papers/attention.md",
    target: "memory.md",
    blockId: "ref-attention",
  });
  assert.equal(plugin.openRefReparentFromManagedEmbed(editor, view), true);
  assert.equal(holder.calls.open.length, 1);
  assert.equal(holder.calls.open[0].notePath, "ref/papers/attention.md");
  assert.equal(holder.calls.open[0].options.source, "managed-embed");
  const done = holder.calls.open[0].options.onDone;
  assert.equal(typeof done, "function", "the picker reports back so the pane settles");
  editor.setCursor(0, 0);
  done({ ok: true });
  assert.deepEqual(editor.getCursor(), { line: 2, ch: 0 }, "the reference cursor is retained after applying");
});

test("an arbitrary body embed never takes the reference path", () => {
  const holder = availableLedgerApi();
  const body = "# Title\n\nSome prose.\n\n![[memory.md#^ref-attention]]\n";
  const app = managedApp({ ledgerApi: holder.api });
  const editor = editorWith(body, 4);
  const plugin = makeNavPlugin(app);
  assert.equal(plugin.refReparentManagedEmbedAtCursor(editor, { file: refFile() }), null);
  assert.equal(plugin.openRefReparentFromManagedEmbed(editor, { file: refFile() }), false);
  assert.deepEqual(holder.calls.open, []);
});

test("managed embeds need a resolvable reading task and a ref note", () => {
  const holder = availableLedgerApi();
  const linked = managedApp({ ledgerApi: holder.api });
  const plugin = makeNavPlugin(linked);
  const dangling = editorWith("# T\n\n![[missing.md#^ref-x]]\n", 2);
  assert.equal(plugin.refReparentManagedEmbedAtCursor(dangling, { file: refFile() }), null, "unresolvable targets fall through");
  const area = makeNavPlugin(makeApp({
    files: [{ path: "areas/x.md", basename: "x" }, { path: "memory.md", basename: "memory" }],
    frontmatterByPath: { "areas/x.md": { type: "[[area]]" } },
    blocksByPath: { "memory.md": { "ref-x": { line: 1 } } },
    ledgerApi: holder.api,
  }));
  const areaEditor = editorWith("# T\n\n![[memory.md#^ref-x]]\n", 2);
  assert.equal(area.refReparentManagedEmbedAtCursor(areaEditor, { file: { path: "areas/x.md", basename: "x" } }), null);
  assert.deepEqual(holder.calls.open, [], "non-ref notes keep the existing task-move flow");
});

test("managed embeds fail closed on unrelated and missing block ids", () => {
  const holder = availableLedgerApi();
  const app = managedApp({ ledgerApi: holder.api });
  const plugin = makeNavPlugin(app);
  const arbitrary = editorWith("# Title\n\n![[memory.md#^arbitrary-non-task]]\n", 2);
  assert.equal(plugin.refReparentManagedEmbedAtCursor(arbitrary, { file: refFile() }), null, "an arbitrary block never takes the reference path");
  const missing = editorWith("# Title\n\n![[memory.md#^ref-missing]]\n", 2);
  assert.equal(plugin.refReparentManagedEmbedAtCursor(missing, { file: refFile() }), null, "a missing block fails closed");
  const stale = makeNavPlugin(makeApp({
    files: [refFile(), { path: "memory.md", basename: "memory" }],
    frontmatterByPath: { "ref/papers/attention.md": { type: "[[ref]]" } },
    ledgerApi: holder.api,
  }));
  const staleEditor = editorWith(REF_BODY, 2);
  assert.equal(stale.refReparentManagedEmbedAtCursor(staleEditor, { file: refFile() }), null, "stale cache without blocks fails closed");
  assert.deepEqual(holder.calls.open, [], "nothing spawns on unrelated or stale evidence");
});

test("managed embeds without capability fall through to the existing flow", () => {
  const holder = availableLedgerApi({ available: false });
  const app = managedApp({ ledgerApi: holder.api });
  const plugin = makeNavPlugin(app);
  const editor = editorWith(REF_BODY, 2);
  assert.equal(plugin.openRefReparentFromManagedEmbed(editor, { file: refFile() }), false);
  assert.deepEqual(holder.calls.open, [], "nothing spawns without capability");
});

test("Ctrl+Shift+M on a book ^prj embed opens the reference reparent picker", () => {
  const holder = availableLedgerApi();
  const bookRef = { path: "ref/books/ideas.md", basename: "ideas" };
  const app = makeApp({
    files: [bookRef, { path: "book_ideas.md", basename: "book_ideas" }],
    frontmatterByPath: { "ref/books/ideas.md": { type: "[[ref]]" } },
    blocksByPath: { "book_ideas.md": { prj: { line: 8 } } },
    ledgerApi: holder.api,
  });
  const body = "# Ideas\n\n![[book_ideas#^prj]]\n";
  const editor = editorWith(body, 2);
  const view = { file: bookRef, editor };
  const plugin = makeNavPlugin(app, { activeView: view });
  assert.deepEqual(plugin.refReparentManagedEmbedAtCursor(editor, view), {
    notePath: "ref/books/ideas.md",
    target: "book_ideas",
    blockId: "prj",
  });
  assert.equal(plugin.openRefReparentFromManagedEmbed(editor, view), true);
  assert.equal(holder.calls.open.length, 1);
  assert.equal(holder.calls.open[0].notePath, "ref/books/ideas.md");
  assert.equal(holder.calls.open[0].options.source, "managed-embed");
});

// --- Dispatcher integration ---

test("the parent-change command delegates ref notes before its own picker", () => {
  const frontmatterByPath = { "ref/papers/attention.md": { type: "[[ref]]" } };
  const holder = availableLedgerApi();
  const app = makeApp({ files: [refFile()], frontmatterByPath, ledgerApi: holder.api });
  const plugin = combineMixins(
    H.BobNavigationHotkeysParentChangeMixin.prototype,
    H.BobNavigationHotkeysRefReparentDispatchMixin.prototype,
  );
  plugin.app = app;
  plugin.getActiveMarkdownFile = () => refFile();
  let proceeded = false;
  plugin.openParentChangePickerNow = async () => { proceeded = true; return null; };
  assert.equal(plugin.openParentChangePicker(), true);
  assert.equal(proceeded, false, "the generic parent picker never opens for ref notes");
  assert.equal(holder.calls.open.length, 1);
  assert.equal(holder.calls.open[0].options.source, "hotkey");
});

test("the task-move command routes managed embeds before the real-task refusal", () => {
  const holder = availableLedgerApi();
  const app = managedApp({ ledgerApi: holder.api });
  const editor = editorWith(REF_BODY, 2);
  const view = { file: refFile(), editor };
  const plugin = combineMixins(
    H.BobNavigationHotkeysNotesMoveMixin.prototype,
    H.BobNavigationHotkeysRefReparentDispatchMixin.prototype,
  );
  plugin.app = app;
  plugin.isMarkdownFile = (file) => Boolean(file && /\.md$/i.test(file.path || ""));
  plugin.resolveLinkTargetFile = (target) => {
    const stem = String(target || "").split("#")[0].split("|")[0].trim();
    return app.vault.getMarkdownFiles().find((file) => file.path === stem) || null;
  };
  plugin.getActiveMarkdownView = () => view;
  plugin.withPendingTaskMoveCount = (nextEditor, nextView, options) => options;
  plugin.navReqRefuseAtCursor = () => false;
  let taskMoveReached = false;
  plugin.openTaskMoveDestinationPicker = () => { taskMoveReached = true; return true; };
  assert.equal(plugin.openTaskMoveOrPomodoroBulletPicker(editor, view, {}), true);
  assert.equal(taskMoveReached, false, "the real-task refusal is never reached for managed embeds");
  assert.equal(holder.calls.open.length, 1);
  assert.equal(holder.calls.open[0].options.source, "managed-embed");
});
