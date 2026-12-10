const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  NavigationHotkeysPlugin,
  helpers,
  notices,
} = require("./navigation-hotkeys-harness.cjs");

const BASE = "/vault";

function makePageHarness(content, options = {}) {
  const files = new Map();
  const blocksByPath = new Map();
  const addFile = (filePath, body = "", frontmatter = {}, blocks = null) => {
    const file = {
      path: filePath,
      extension: path.extname(filePath).slice(1).toLowerCase(),
      content: body,
    };
    files.set(filePath, { file, body, frontmatter });
    if (blocks) {
      blocksByPath.set(filePath, blocks);
    }
    return file;
  };
  const currentPath = options.currentPath || "sase.md";
  const currentFile = addFile(
    currentPath,
    content,
    options.currentFrontmatter || {},
    options.currentBlocks || null,
  );
  for (const entry of options.files || []) {
    addFile(entry.path, entry.content, entry.frontmatter, entry.blocks || null);
  }
  const editorElement = {};
  const bodyElement = {};
  const activeElement = options.focusOutside
    ? { closest: () => null }
    : options.focusBody
      ? bodyElement
      : { closest: () => editorElement };
  let editorContent = content;
  let cursorLine = Number.isInteger(options.line) ? options.line : 0;
  const view = {
    file: currentFile,
    editor: {
      getValue: () => editorContent,
      getCursor: () => ({ line: cursorLine, ch: 0 }),
      replaceRange() {
        throw new Error("The PDF key must never write the editor");
      },
    },
    getMode: () => options.mode || "source",
    containerEl: {
      ownerDocument: { activeElement, body: bodyElement },
      contains: (element) => element === editorElement,
    },
  };
  const delegates = [];
  const launches = [];
  const pdfs = new Set(
    options.pdfs === undefined ? ["lib/chat/x.pdf"] : options.pdfs,
  );
  for (const pdfPath of pdfs) {
    if (!files.has(pdfPath)) {
      addFile(pdfPath);
    }
  }
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin._highlightsLaunchActive = false;
  plugin._highlightsLastLaunchEnd = 0;
  const linkpathDests = options.linkpathDests || {};
  plugin.app = {
    workspace: { getActiveViewOfType: () => (options.noView ? null : view) },
    commands: {
      executeCommandById: (id) => delegates.push(id),
    },
    metadataCache: {
      getFileCache: (file) => {
        const entry = file && files.get(file.path);
        if (!entry) {
          return null;
        }
        const blocks = file && blocksByPath.get(file.path);
        return {
          frontmatter: entry.frontmatter,
          blocks: blocks || undefined,
        };
      },
      getFirstLinkpathDest: (linkpath, sourcePath) => {
        void sourcePath;
        const destPath = linkpathDests[linkpath];
        if (!destPath) {
          return null;
        }
        return (files.get(destPath) || {}).file || null;
      },
    },
    vault: {
      adapter: {
        exists: async (filePath) => pdfs.has(filePath),
        getBasePath: () => BASE,
      },
      getAbstractFileByPath: (filePath) =>
        (files.get(filePath) || {}).file || null,
      getMarkdownFiles: () =>
        [...files.values()]
          .map((entry) => entry.file)
          .filter((file) => file && file.extension === "md"),
      cachedRead: async (file) => {
        const entry = file && files.get(file.path);
        return entry ? entry.body : null;
      },
      modify() {
        throw new Error("The PDF key must never modify the vault");
      },
      process() {
        throw new Error("The PDF key must never process the vault");
      },
    },
  };
  plugin.isMarkdownFile = (file) => Boolean(file && file.extension === "md");
  plugin.getVaultBasePath = () => BASE;
  plugin.resolveLinkTargetFile = (target, sourcePath) => {
    const targetPath = String(target || "").split("#", 1)[0].trim();
    if (!targetPath) {
      return (files.get(sourcePath) || {}).file || null;
    }
    const candidates = [targetPath, `${targetPath}.md`];
    return (
      candidates
        .map((candidate) => (files.get(candidate) || {}).file)
        .find(Boolean) || null
    );
  };
  plugin.readLinkPickerNoteContent = async (filePath, file) => {
    const entry = files.get(filePath || (file && file.path));
    return entry ? entry.body : null;
  };
  const execFile = (executable, args, execOptions, callback) => {
    launches.push({ executable, args: [...args], options: execOptions });
    const outcome = (options.execOutcomes || [])[launches.length - 1] || {};
    queueMicrotask(() =>
      callback(outcome.error || null, "", outcome.stderr || ""),
    );
  };
  const boundOpen = plugin.openReferencePdfPath.bind(plugin);
  plugin.openReferencePdfPath = (filePath, openOptions = {}) =>
    boundOpen(filePath, {
      execFile,
      isMacOS: options.isMacOS !== false,
      basePath: BASE,
      exists: async (vaultPath) => pdfs.has(vaultPath),
      ...openOptions,
    });
  return {
    plugin, view, files, currentFile, delegates, launches,
    setContent(value) { editorContent = String(value); },
    setCursorLine(value) { cursorLine = value; },
  };
}

function resetNotices() {
  notices.length = 0;
}

function refNoteWithBlock() {
  return [
    "# Example",
    "",
    "- [ ] #task #ref [[lib/chat/x.pdf]] ^ref",
    "",
    "## Highlights",
    "",
    "<!-- highlights:begin -->",
    "",
    "### Page 12",
    "",
    "> [!quote] Latency is not throughput.",
    ">",
    "> > [!note] Comment Compare.",
    "",
    "^h-2b91f0a4c7de",
    "",
    "<!-- highlights:end -->",
  ].join("\n");
}

test("same-note bookmark opens the exact path with an encoded page request", async () => {
  resetNotices();
  const refBody = refNoteWithBlock();
  const harness = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: refBody,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.deepEqual(harness.launches[0].args, [
    "-b",
    "net.highlightsapp.universal",
    `${BASE}/lib/chat/x.pdf`,
  ]);
  const pageCall = harness.launches[1];
  assert.equal(pageCall.executable, "/usr/bin/open");
  assert.deepEqual(pageCall.args.slice(0, 1), ["-g"]);
  const url = pageCall.args[1];
  assert.match(url, /^hammerspoon:\/\/bob-highlights-page\?/);
  assert.match(url, /path=%2Fvault%2Flib%2Fchat%2Fx\.pdf/);
  assert.match(url, /page=12/);
  assert.equal(harness.delegates.length, 0);
  assert.match(notices[0], /Opening x in Highlights at p\. 12/);
});

test("routed bookmark and done bullet resolve through the target note", async () => {
  resetNotices();
  const refBody = refNoteWithBlock();
  const harness = makePageHarness(
    "- [ ] #task See [[ref/chat/x#^h-2b91f0a4c7de|🔖]]",
    {
      files: [
        {
          path: "ref/chat/x.md",
          content: refBody,
          frontmatter: { source_pdf: "lib/chat/x.pdf" },
        },
      ],
    },
  );
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.match(notices[0], /at p\. 12/);

  resetNotices();
  const done = makePageHarness("- [x] Done [[ref/chat/x#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "done/2026-11-08.md",
    files: [
      {
        path: "ref/chat/x.md",
        content: refBody,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await done.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(done.launches.length, 2);
  assert.match(notices[0], /at p\. 12/);
});

test("dangling same-note bookmark falls back to a unique block id", async () => {
  resetNotices();
  const movedBody = refNoteWithBlock();
  const harness = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "sase.md",
    files: [
      {
        path: "sase.md",
        content: "- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]",
      },
      {
        path: "ref/other/y.md",
        content: movedBody,
        frontmatter: { source_pdf: "lib/other/y.pdf" },
      },
    ],
    pdfs: ["lib/other/y.pdf"],
  });
  harness.files
    .get("ref/other/y.md")
    .file.path = "ref/other/y.md";
  const withBlocks = makePageHarness(
    "- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]",
    {
      currentPath: "sase.md",
      files: [
        {
          path: "ref/other/y.md",
          content: movedBody,
          frontmatter: { source_pdf: "lib/other/y.pdf" },
          blocks: { "h-2b91f0a4c7de": {} },
        },
      ],
      pdfs: ["lib/other/y.pdf"],
    },
  );
  await withBlocks.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(withBlocks.launches.length, 2);
  assert.match(withBlocks.launches[0].args[2], /lib\/other\/y\.pdf/);
});

test("zero and duplicate block ids report missing without launching", async () => {
  for (const blocksSetup of [[], ["a", "b"]]) {
    resetNotices();
    const files = [];
    const pdfs = ["lib/chat/x.pdf"];
    if (blocksSetup.length === 2) {
      files.push(
        {
          path: "ref/a.md",
          content: "# A",
          frontmatter: { source_pdf: "lib/chat/x.pdf" },
          blocks: { "h-missing1": {} },
        },
        {
          path: "ref/b.md",
          content: "# B",
          frontmatter: { source_pdf: "lib/chat/x.pdf" },
          blocks: { "h-missing1": {} },
        },
      );
    }
    const harness = makePageHarness("- [ ] #task See [[#^h-missing1|🔖]]", {
      currentPath: "sase.md",
      files,
      pdfs,
    });
    await harness.plugin.openReferencePdfInHighlightsOrLink();
    assert.deepEqual(harness.launches, []);
    assert.deepEqual(harness.delegates, []);
    assert.equal(notices.at(-1), "Can't find highlight h-missing1");
  }
});

test("task link to an annotation task opens its page", async () => {
  resetNotices();
  const refBody = refNoteWithBlock();
  const harness = makePageHarness("- [[sase#^ann1]]", {
    files: [
      {
        path: "sase.md",
        content: "- [ ] #task Annotation [[ref/chat/x#^h-2b91f0a4c7de|🔖]] ^ann1",
      },
      {
        path: "ref/chat/x.md",
        content: refBody,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.match(notices[0], /at p\. 12/);
});

test("task link to a reading task is unchanged and sends no page", async () => {
  resetNotices();
  const harness = makePageHarness("- [[sase#^ref-x]]", {
    files: [
      {
        path: "sase.md",
        content: "- [?] #task #ref [[ref/chat/x]] ^ref-x",
      },
      {
        path: "ref/chat/x.md",
        content: "# Reference",
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 1);
  assert.deepEqual(harness.launches[0].args.slice(0, 2), [
    "-b",
    "net.highlightsapp.universal",
  ]);
  assert.match(notices[0], /resumes where you left off/);
});

test("stub follows to its group and cycles report cant-follow", async () => {
  const sectioned = [
    "# Sectioned",
    "",
    "<!-- highlights:begin -->",
    "",
    "### Page 12",
    "",
    "> [!info] Grouped highlight",
    ">",
    "> Now shown in [[#^h-target1|the group]].",
    "",
    "^h-stub1",
    "",
    "> [!quote] Target passage.",
    "",
    "^h-target1",
    "",
    "<!-- highlights:end -->",
  ].join("\n");
  resetNotices();
  const harness = makePageHarness("- [ ] #task See [[#^h-stub1|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: sectioned,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  const target = await harness.plugin.resolveHighlightsTargetAtCursor(
    harness.view.editor,
    harness.view.file,
  );
  assert.equal(target.kind, "page");
  assert.equal(target.blockId, "h-target1");

  const cyclic = [
    "# Cyclic",
    "",
    "<!-- highlights:begin -->",
    "",
    "### Page 1",
    "",
    "> [!info] Grouped highlight",
    ">",
    "> Now shown in [[#^h-b|loop]].",
    "",
    "^h-a",
    "",
    "> [!info] Grouped highlight",
    ">",
    "> Now shown in [[#^h-a|loop]].",
    "",
    "^h-b",
    "",
    "<!-- highlights:end -->",
  ].join("\n");
  resetNotices();
  const cycle = makePageHarness("- [ ] #task See [[#^h-a|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: cyclic,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await cycle.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(cycle.launches, []);
  assert.equal(notices.at(-1), "Can't follow highlight h-a");
});

test("tombstone reports removed and launches nothing", async () => {
  resetNotices();
  const body = [
    "# Example",
    "",
    "<!-- highlights:begin -->",
    "",
    "### Removed highlights",
    "",
    "> [!warning] Removed highlight Gone.",
    "",
    "^h-deadbeef",
    "",
    "<!-- highlights:end -->",
  ].join("\n");
  const harness = makePageHarness("- [ ] #task See [[#^h-deadbeef|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: body,
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(harness.launches, []);
  assert.equal(
    notices.at(-1),
    "This highlight was removed in Highlights — no page to open",
  );
  const target = await harness.plugin.resolveHighlightsTargetAtCursor(
    harness.view.editor,
    harness.view.file,
  );
  assert.equal(target.kind, "removed");
  assert.equal(target.blockId, "h-deadbeef");
});

test("ref_history archive opens its annotated pdf and never the live pdf", async () => {
  resetNotices();
  const archiveBody = refNoteWithBlock();
  const harness = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref_history/papers/x__2026-10-26.md",
    currentFrontmatter: {
      annotated_pdf: "[[ref_history/papers/x__2026-10-26__annotated.pdf]]",
      replaced: "2026-10-26",
    },
    files: [
      {
        path: "ref_history/papers/x__2026-10-26.md",
        content: archiveBody,
        frontmatter: {
          annotated_pdf: "[[ref_history/papers/x__2026-10-26__annotated.pdf]]",
          replaced: "2026-10-26",
        },
      },
      { path: "lib/live/x.pdf", content: "", frontmatter: {} },
    ],
    pdfs: ["ref_history/papers/x__2026-10-26__annotated.pdf", "lib/live/x.pdf"],
    linkpathDests: {
      "ref_history/papers/x__2026-10-26__annotated.pdf":
        "ref_history/papers/x__2026-10-26__annotated.pdf",
    },
  });
  const target = await harness.plugin.resolveHighlightsTargetAtCursor(
    harness.view.editor,
    harness.view.file,
  );
  assert.equal(target.kind, "page");
  assert.equal(
    target.pdfPath,
    "ref_history/papers/x__2026-10-26__annotated.pdf",
  );
  assert.deepEqual(target.archived, { replaced: "2026-10-26" });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(harness.launches[0].args[2], /__annotated\.pdf/);
  assert.doesNotMatch(harness.launches[0].args[2], /lib\/live\/x\.pdf/);
});

test("exact path, encoding, page-only, failed jump, and re-entry lock", async () => {
  resetNotices();
  const harness = makePageHarness("- [ ] #task #ref [[ref/chat/x]]", {
    files: [
      {
        path: "ref/chat/x.md",
        content: "# R",
        frontmatter: { source_pdf: "lib/a b&c#d%e.pdf" },
      },
    ],
    pdfs: ["lib/a b&c#d%e.pdf"],
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 1);

  resetNotices();
  const spaced = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/a b&c#d%e.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: refNoteWithBlock(),
        frontmatter: { source_pdf: "lib/a b&c#d%e.pdf" },
      },
    ],
    pdfs: ["lib/a b&c#d%e.pdf"],
  });
  await spaced.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(spaced.launches.length, 2);
  const url = spaced.launches[1].args[1];
  assert.match(url, /path=%2Fvault%2Flib%2Fa%20b%26c%23d%25e\.pdf/);

  resetNotices();
  const jumpFail = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: refNoteWithBlock(),
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
    execOutcomes: [{}, { error: new Error("no handler") }],
  });
  await jumpFail.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(jumpFail.launches.length, 2);
  assert.match(
    notices.at(-1),
    /Opened x — jumping to p\. 12 needs Hammerspoon/,
  );

  resetNotices();
  const locked = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: refNoteWithBlock(),
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
  });
  locked.plugin._highlightsLaunchActive = true;
  await locked.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(locked.launches, []);
  assert.deepEqual(notices, []);
  locked.plugin._highlightsLaunchActive = false;
  locked.plugin._highlightsLastLaunchEnd = Date.now();
  await locked.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(locked.launches, []);
});

test("off macOS, archive-live isolation, and no vault writes", async () => {
  resetNotices();
  const harness = makePageHarness("- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]", {
    currentPath: "ref/chat/x.md",
    currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
    files: [
      {
        path: "ref/chat/x.md",
        content: refNoteWithBlock(),
        frontmatter: { source_pdf: "lib/chat/x.pdf" },
      },
    ],
    isMacOS: false,
  });
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(harness.launches, []);
  assert.equal(notices.at(-1), "Highlights is macOS-only: lib/chat/x.pdf");
});

test("dry and live targets agree and rail lines are set", async () => {
  const cases = [
    {
      content: "- [ ] #task #ref [[ref/chat/x]]",
      options: {
        files: [
          {
            path: "ref/chat/x.md",
            content: "# R",
            frontmatter: { source_pdf: "lib/chat/x.pdf" },
          },
        ],
      },
    },
    {
      content: "- [ ] #task See [[#^h-2b91f0a4c7de|🔖]]",
      options: {
        currentPath: "ref/chat/x.md",
        currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
        files: [
          {
            path: "ref/chat/x.md",
            content: refNoteWithBlock(),
            frontmatter: { source_pdf: "lib/chat/x.pdf" },
          },
        ],
      },
    },
    {
      content: refNoteWithBlock(),
      options: {
        currentPath: "ref/chat/x.md",
        currentFrontmatter: { source_pdf: "lib/chat/x.pdf" },
        files: [
          {
            path: "ref/chat/x.md",
            content: refNoteWithBlock(),
            frontmatter: { source_pdf: "lib/chat/x.pdf" },
          },
        ],
        line: 10,
      },
    },
  ];
  for (const item of cases) {
    const harness = makePageHarness(item.content, item.options);
    const live = await harness.plugin.resolveHighlightsTargetAtCursor(
      harness.view.editor,
      harness.view.file,
    );
    const dry = await harness.plugin.resolveHighlightsTargetAtCursor(
      harness.view.editor,
      harness.view.file,
      { dry: true },
    );
    assert.deepEqual(dry, live);
    assert.ok(dry.railLines);
    assert.ok(Object.isFrozen(dry));
  }
});

test("pure page helpers validate and encode", () => {
  assert.equal(helpers.normalizeHighlightsPageOption(4), 4);
  assert.equal(helpers.normalizeHighlightsPageOption("12"), 12);
  assert.equal(helpers.normalizeHighlightsPageOption(0), null);
  assert.equal(helpers.normalizeHighlightsPageOption("4a"), 4);
  assert.equal(helpers.normalizeHighlightsPageOption(1000000), null);
  assert.equal(helpers.normalizeHighlightsPageOption(null), null);
  const url = helpers.buildHighlightsPageUrl("/vault/a b.pdf", 4);
  assert.equal(
    url,
    "hammerspoon://bob-highlights-page?path=%2Fvault%2Fa%20b.pdf&page=4",
  );
  assert.equal(helpers.buildHighlightsPageUrl("/vault/a.pdf", null), null);
  assert.equal(helpers.getHighlightsRefTitle({ title: "T" }, "ref/a.md", "lib/a.pdf"), "T");
  assert.equal(helpers.getHighlightsRefTitle({}, "ref/my-note.md", "lib/a.pdf"), "my-note");
});

test("nav api passes a positive integer page without a version bump", async () => {
  resetNotices();
  const harness = makePageHarness("# prose");
  const api = helpers.createDependencyNavApi(harness.plugin);
  assert.equal(api.version, 3);
  assert.deepEqual(await api.openReferencePdf("lib/chat/x.pdf", { page: 7 }), {
    ok: true,
  });
  assert.equal(harness.launches.length, 2);
  assert.match(harness.launches[1].args[1], /page=7/);
  assert.deepEqual(await api.openReferencePdf("lib/chat/x.pdf", { page: 0 }), {
    ok: true,
  });
});

const {
  CHAPTER_AFTER_TASK_RE,
  chapterTrailingBlockId,
  chapterLedgerPlugin,
  isChapterTaskLineText,
} = helpers;

function chapterDetailRow(block_id, title, locator, length) {
  return {
    block_id,
    title,
    link: `[[Book#^${block_id}]]`,
    locator,
    length,
    status_symbol: " ",
    status_name: "Ready",
  };
}

function standardChapterRows() {
  return [
    chapterDetailRow("ch1", "One", { kind: "pdf_page", value: 7 }, { kind: "pages", value: 10 }),
    chapterDetailRow("ch2", "Two", { kind: "audio_ms", value: 60000 }, { kind: "minutes", value: 12 }),
    chapterDetailRow("ch3", "Three", { kind: "authored", value: "x" }, null),
    chapterDetailRow("ch4", "Four", null, null),
  ];
}

function makeChapterLedger(options = {}) {
  const refPath = options.refPath || "ref/book.md";
  const project = options.project || "books/example.md";
  const rows = options.rows === undefined ? standardChapterRows() : options.rows;
  const refPatch = options.refPatch || {};
  const calls = { cached: 0, requested: 0, indexRequested: 0 };
  const refRow = {
    path: refPath,
    title: "Example",
    source_pdf: "lib/books/example.pdf",
    audio: null,
    book_status: "valid",
    book: {
      project,
      chapters: { total: (rows || []).length, read: 1, skipped: 0, current: null, rows: null },
    },
    ...refPatch,
  };
  const detailRow =
    options.detail === "invalid"
      ? { path: refPath, title: "Example", book_status: "invalid", book: null }
      : {
          path: refPath,
          title: "Example",
          source_pdf: refRow.source_pdf,
          audio: refRow.audio,
          book_status: "valid",
          book: {
            project,
            chapters: { total: (rows || []).length, read: 1, skipped: 0, current: null, rows: rows || null },
          },
        };
  const state =
    options.state === undefined
      ? { status: rows ? "ready" : "missing", row: detailRow, book: detailRow.book }
      : options.state;
  const ledger = {
    calls,
    apiRefLibraryReferenceForProject(projectPath) {
      if (options.noRef === true || options.ambiguous === true) {
        return null;
      }
      if (String(projectPath || "") !== project) {
        return null;
      }
      return { path: refPath, row: refRow };
    },
    async apiRefLibraryReportRequest() {
      calls.indexRequested += 1;
      return options.indexState || { snapshot: {}, stale: false, error: null };
    },
    refLibraryReportState() {
      return options.reportState || { stale: false, error: null };
    },
    apiRefLibraryDetailCached() {
      calls.cached += 1;
      return state;
    },
    async apiRefLibraryDetailRequest() {
      calls.requested += 1;
      return state;
    },
  };
  ledger.options = options;
  return ledger;
}

function withChapterLedger(harness, ledger) {
  harness.plugin.app.plugins = { plugins: { "bob-ledger-tools": ledger } };
  return harness;
}

function chapterLine(blockId, extra = "") {
  return `- [ ] Read ch #task #chapter${extra} ^${blockId}`;
}

test("chapter gesture: exact tag pairing rejects plurals, paths, and case", () => {
  assert.equal(isChapterTaskLineText("- [ ] #task #chapter x"), true);
  assert.equal(isChapterTaskLineText("#task   #chapter"), true);
  assert.equal(isChapterTaskLineText("- [ ] #task #chapters x"), false);
  assert.equal(isChapterTaskLineText("- [ ] #task #chapter/sub x"), false);
  assert.equal(isChapterTaskLineText("- [ ] #task #Chapter x"), false);
  assert.equal(isChapterTaskLineText("- [ ] #task x"), false);
  assert.equal(CHAPTER_AFTER_TASK_RE.test("- [ ] #task #chapter"), true);
  assert.equal(chapterTrailingBlockId(chapterLine("ch-1a")), "ch-1a");
  assert.equal(chapterTrailingBlockId("- [ ] #task #chapter no id"), null);
  assert.equal(chapterLedgerPlugin({}), null);
  assert.equal(chapterLedgerPlugin(null), null);
});

test("chapter pdf: direct task opens the physical page without writes", async () => {
  resetNotices();
  const ledger = makeChapterLedger({});
  const harness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), {
      currentPath: "books/example.md",
      pdfs: ["lib/books/example.pdf"],
    }),
    ledger,
  );
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.deepEqual(harness.launches[0].args, [
    "-b",
    "net.highlightsapp.universal",
    `${BASE}/lib/books/example.pdf`,
  ]);
  assert.match(harness.launches[1].args[1], /page=7/);
  assert.match(notices[0], /at p\. 7/);
  assert.equal(harness.delegates.length, 0);
  assert.equal(ledger.calls.requested, 1);
  assert.equal(ledger.calls.indexRequested, 1, "cold source navigation explicitly loads its owner index");
});

test("chapter pdf: paths with spaces and unicode plus closed tasks", async () => {
  resetNotices();
  const ledger = makeChapterLedger({
    refPatch: { source_pdf: "lib/books/my book – édition.pdf" },
  });
  const harness = withChapterLedger(
    makePageHarness("- [x] Read ch #task #chapter ^ch1", {
      currentPath: "books/example.md",
      pdfs: ["lib/books/my book – édition.pdf"],
    }),
    ledger,
  );
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.match(harness.launches[1].args[1], /page=7/);
});

test("chapter pdf: invalid page and missing source refuse without fallback", async () => {
  resetNotices();
  const badPage = makeChapterLedger({
    rows: [chapterDetailRow("ch9", "Nine", { kind: "pdf_page", value: 0 }, { kind: "pages", value: 3 })],
  });
  const bad = withChapterLedger(
    makePageHarness(chapterLine("ch9"), {
      currentPath: "books/example.md",
      pdfs: ["lib/books/example.pdf"],
    }),
    badPage,
  );
  await bad.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(bad.launches.length, 0);
  assert.equal(bad.delegates.length, 0);
  assert.match(notices[0], /invalid page/);

  resetNotices();
  const noPdf = makeChapterLedger({ refPatch: { source_pdf: null } });
  const missing = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md", pdfs: [] }),
    noPdf,
  );
  await missing.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(missing.launches.length, 0);
  assert.equal(missing.delegates.length, 0);
  assert.match(notices[0], /no source PDF/);
});

test("chapter audio: saved audio opens, listen URL opens, neither refuses", async () => {
  resetNotices();
  const opened = [];
  const saved = makeChapterLedger({ refPatch: { audio: "lib/audio/example.mp3" } });
  const harness = withChapterLedger(
    makePageHarness(chapterLine("ch2"), {
      currentPath: "books/example.md",
      files: [{ path: "lib/audio/example.mp3" }],
    }),
    saved,
  );
  harness.plugin.app.workspace.openLinkText = async (filePath) => {
    opened.push(filePath);
  };
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.deepEqual(opened, ["lib/audio/example.mp3"]);
  assert.equal(harness.launches.length, 0);

  resetNotices();
  const heard = [];
  const previousWindow = globalThis.window;
  globalThis.window = { open: (url) => heard.push(url) };
  try {
    const remote = makeChapterLedger({});
    const viaUrl = withChapterLedger(
      makePageHarness(chapterLine("ch2"), {
        currentPath: "books/example.md",
        currentFrontmatter: { narrator: "Full Cast", source_url: "https://example.com/book.mp3" },
        files: [
          {
            path: "ref/book.md",
            content: "# Book",
            frontmatter: { narrator: "Full Cast", source_url: "https://example.com/book.mp3" },
          },
        ],
      }),
      remote,
    );
    await viaUrl.plugin.openReferencePdfInHighlightsOrLink();
    assert.deepEqual(heard, ["https://example.com/book.mp3"]);
  } finally {
    if (previousWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = previousWindow;
    }
  }

  resetNotices();
  const neither = makeChapterLedger({});
  const refused = withChapterLedger(
    makePageHarness(chapterLine("ch2"), { currentPath: "books/example.md" }),
    neither,
  );
  await refused.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /no listen target/);
});

test("chapter default: authored and locator-less rows open the known source", async () => {
  for (const blockId of ["ch3", "ch4"]) {
    resetNotices();
    const ledger = makeChapterLedger({});
    const harness = withChapterLedger(
      makePageHarness(chapterLine(blockId), {
        currentPath: "books/example.md",
        pdfs: ["lib/books/example.pdf"],
      }),
      ledger,
    );
    await harness.plugin.openReferencePdfInHighlightsOrLink();
    assert.equal(harness.launches.length, 1);
    assert.match(notices[0], /resumes where you left off/);
  }
});

test("chapter dry hints: cached detail only, never a spawn", async () => {
  const ledger = makeChapterLedger({});
  const harness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), {
      currentPath: "books/example.md",
      pdfs: ["lib/books/example.pdf"],
    }),
    ledger,
  );
  const target = await harness.plugin.resolveHighlightsTargetAtCursor(
    harness.view.editor,
    harness.view.file,
    { dry: true },
  );
  assert.equal(target.kind, "page");
  assert.equal(target.page, 7);
  assert.equal(ledger.calls.cached, 1);
  assert.equal(ledger.calls.requested, 0);

  const uncached = makeChapterLedger({ state: { status: "missing", row: null, book: null } });
  const cold = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }),
    uncached,
  );
  const miss = await cold.plugin.resolveHighlightsTargetAtCursor(
    cold.view.editor,
    cold.view.file,
    { dry: true },
  );
  assert.equal(miss.kind, "error");
  assert.match(miss.message, /not cached yet/);
  assert.equal(uncached.calls.cached, 1);
  assert.equal(uncached.calls.requested, 0);
});

test("chapter failures: unknown id, missing block, foreign project, no ledger", async () => {
  resetNotices();
  const ledger = makeChapterLedger({});
  const unknown = withChapterLedger(
    makePageHarness(chapterLine("ch9"), { currentPath: "books/example.md" }),
    ledger,
  );
  await unknown.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(unknown.launches.length, 0);
  assert.equal(unknown.delegates.length, 0);
  assert.match(notices[0], /Can't find chapter ch9/);

  resetNotices();
  const noBlock = withChapterLedger(
    makePageHarness("- [ ] Read ch #task #chapter", { currentPath: "books/example.md" }),
    ledger,
  );
  await noBlock.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /no block id/);
  assert.equal(noBlock.delegates.length, 0);

  resetNotices();
  const foreign = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/other.md" }),
    ledger,
  );
  await foreign.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /No book reference owns/);
  assert.equal(foreign.delegates.length, 0);

  resetNotices();
  const bare = makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" });
  await bare.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /need bob-ledger-tools/);
  assert.equal(bare.delegates.length, 0);

  resetNotices();
  const malformed = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }),
    makeChapterLedger({ detail: "invalid" }),
  );
  await malformed.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /malformed/);
});

test("chapter navigation rejects ambiguous owners, stale detail, changed selection, and changed ownership", async () => {
  resetNotices();
  const ambiguous = makeChapterLedger({ ambiguous: true });
  const ambiguousHarness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }), ambiguous,
  );
  await ambiguousHarness.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /No book reference owns/);
  assert.equal(ambiguous.calls.requested, 0);

  resetNotices();
  const staleDetail = makeChapterLedger({
    state: { status: "ready", row: null, book: null, stale: true },
  });
  const staleHarness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }), staleDetail,
  );
  await staleHarness.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /malformed/);
  assert.equal(staleHarness.launches.length, 0);

  resetNotices();
  const changedSelection = makeChapterLedger({});
  const selectionHarness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }), changedSelection,
  );
  changedSelection.apiRefLibraryReportRequest = async () => {
    changedSelection.calls.indexRequested += 1;
    selectionHarness.setContent("- [ ] A different task");
    return { snapshot: {}, stale: false, error: null };
  };
  await selectionHarness.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /selection changed/i);
  assert.equal(changedSelection.calls.requested, 0);

  resetNotices();
  const renamedOwner = makeChapterLedger({});
  renamedOwner.apiRefLibraryDetailRequest = async () => {
    renamedOwner.calls.requested += 1;
    renamedOwner.options.noRef = true;
    return renamedOwner.apiRefLibraryDetailCached();
  };
  const renamedHarness = withChapterLedger(
    makePageHarness(chapterLine("ch1"), { currentPath: "books/example.md" }), renamedOwner,
  );
  await renamedHarness.plugin.openReferencePdfInHighlightsOrLink();
  assert.match(notices[0], /ownership changed/);
  assert.equal(renamedHarness.launches.length, 0);
});

test("chapter audio rejects unsafe targets and allows only one overlapping open", async () => {
  resetNotices();
  const heard = [];
  const priorWindow = globalThis.window;
  globalThis.window = { open: (url) => heard.push(url) };
  try {
    const unsafeHarness = makePageHarness("# prose");
    await unsafeHarness.plugin.openHighlightsTarget({
      kind: "audio", title: "Unsafe", detail: { audioPath: "../outside.mp3", refPath: "ref/book.md" },
    });
    assert.equal(heard.length, 0);
    assert.match(notices[0], /Unsafe audio path/);
  } finally {
    if (priorWindow === undefined) delete globalThis.window;
    else globalThis.window = priorWindow;
  }

  let resolveOpen;
  const pendingOpen = new Promise((resolve) => { resolveOpen = resolve; });
  const opened = [];
  const audioHarness = makePageHarness("# prose", {
    files: [{ path: "lib/audio/example.mp3" }],
  });
  audioHarness.plugin.app.workspace.openLinkText = async (filePath) => {
    opened.push(filePath);
    await pendingOpen;
  };
  const target = { kind: "audio", title: "Example", detail: { audioPath: "lib/audio/example.mp3", refPath: "ref/book.md" } };
  const first = audioHarness.plugin.openHighlightsTarget(target);
  await audioHarness.plugin.openHighlightsTarget(target);
  assert.deepEqual(opened, ["lib/audio/example.mp3"]);
  resolveOpen();
  await first;
  assert.equal(audioHarness.plugin._highlightsLaunchActive, false);
});

test("chapter links: task-link and embeds resolve, others fall through", async () => {
  resetNotices();
  const ledger = makeChapterLedger({});
  const projectBody = `- [ ] Read ch #task #chapter ^ch1\n`;
  const harness = withChapterLedger(
    makePageHarness("- [ ] [[books/example#^ch1]]", {
      files: [{ path: "books/example.md", content: projectBody, frontmatter: {} }],
      pdfs: ["lib/books/example.pdf"],
    }),
    ledger,
  );
  await harness.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(harness.launches.length, 2);
  assert.match(harness.launches[1].args[1], /page=7/);

  resetNotices();
  const plain = withChapterLedger(
    makePageHarness("- [ ] [[books/example#^ch1]]", {
      files: [
        {
          path: "books/example.md",
          content: "- [ ] Plain task ^ch1\n",
          frontmatter: {},
        },
      ],
    }),
    ledger,
  );
  await plain.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(plain.launches.length, 0);
  assert.deepEqual(plain.delegates, ["editor:open-link-in-new-leaf"]);
});

test("chapter non-matches: ordinary gestures and tags stay unchanged", async () => {
  resetNotices();
  const ledger = makeChapterLedger({});
  for (const line of [
    "- [ ] Read #task #chapters ^ch1",
    "- [ ] Read #task #chapter/sub ^ch1",
    "- [ ] Read #task #Chapter ^ch1",
    "- [ ] #task plain task",
  ]) {
    const harness = withChapterLedger(
      makePageHarness(line, { currentPath: "books/example.md" }),
      ledger,
    );
    await harness.plugin.openReferencePdfInHighlightsOrLink();
    assert.deepEqual(harness.delegates, ["editor:open-link-in-new-leaf"], line);
    assert.equal(harness.launches.length, 0, line);
  }
  assert.equal(ledger.calls.cached, 0);
  assert.equal(ledger.calls.requested, 0);

  resetNotices();
  const ref = makePageHarness("- [ ] #task #ref [[lib/chat/x.pdf]]", {
    files: [{ path: "ref/chat/x.md", content: "# R", frontmatter: { source_pdf: "lib/chat/x.pdf" } }],
    pdfs: ["lib/chat/x.pdf"],
  });
  await ref.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(ref.launches.length, 1);
});

test("chapter guards: command chip wins, reentry holds, no vault writes", async () => {
  resetNotices();
  const ledger = makeChapterLedger({});
  const chip = withChapterLedger(
    makePageHarness(chapterLine("ch1"), {
      currentPath: "books/example.md",
      pdfs: ["lib/books/example.pdf"],
    }),
    ledger,
  );
  chip.plugin.commandChipsApi = () => ({});
  chip.plugin.runCommandChipAtCursor = async () => true;
  await chip.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(chip.launches.length, 0);
  assert.equal(chip.delegates.length, 0);

  resetNotices();
  const busy = withChapterLedger(
    makePageHarness(chapterLine("ch1"), {
      currentPath: "books/example.md",
      pdfs: ["lib/books/example.pdf"],
    }),
    ledger,
  );
  busy.plugin._highlightsLaunchActive = true;
  await busy.plugin.openReferencePdfInHighlightsOrLink();
  assert.equal(busy.launches.length, 0);
  assert.equal(busy.delegates.length, 0);
});
