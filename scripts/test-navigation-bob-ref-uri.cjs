const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { notices, NavigationHotkeysPlugin } = require("./navigation-hotkeys-harness.cjs");

function makeFile(notePath) {
  return {
    path: notePath,
    basename: path.posix.basename(notePath, ".md"),
    extension: "md",
  };
}

function makeHarness(entries = []) {
  const files = entries.map((entry) => makeFile(entry.path));
  const frontmatter = new Map(
    entries.map((entry, index) => [files[index], entry.frontmatter || {}]),
  );
  const opened = [];
  const pdfCalls = [];
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    vault: { getMarkdownFiles: () => files },
    metadataCache: {
      getFileCache: (file) => ({ frontmatter: frontmatter.get(file) || {} }),
    },
    workspace: {
      getLeaf: () => ({ openFile: async (file) => opened.push(file.path) }),
    },
  };
  plugin.openReferencePdfPath = async (...args) => {
    pdfCalls.push(args);
    return true;
  };
  return { plugin, opened, pdfCalls };
}

test("src resolves the renamed reference through its immutable source_markdown pointer", async () => {
  const { plugin, pdfCalls } = makeHarness([
    {
      path: "ref/current-title.md",
      frontmatter: {
        id: "current-title",
        source_markdown:
          ".bob/ref-sources/chat/birth-title--5d3be944e47e/source.md",
        source_pdf: "lib/current-title.pdf",
      },
    },
    {
      path: "ref/other.md",
      frontmatter: {
        id: "requested-id",
        source_markdown: ".bob/ref-sources/chat/other--aaaaaaaaaaaa/source.md",
        source_pdf: "lib/other.pdf",
      },
    },
  ]);

  assert.equal(
    await plugin.openBobRefUri({ src: "5d3be944e47e", id: "requested-id", page: "37" }),
    true,
  );
  assert.deepEqual(pdfCalls, [["lib/current-title.pdf", { page: 37 }]]);
});

test("id resolves a reference when src is missing or invalid", async (t) => {
  for (const src of [undefined, "not-a-hash"]) {
    await t.test(`src=${String(src)}`, async () => {
      const { plugin, pdfCalls } = makeHarness([
        {
          path: "ref/by-id.md",
          frontmatter: { id: "reference-id", source_pdf: "lib/by-id.pdf" },
        },
      ]);
      const params = { id: " reference-id " };
      if (src !== undefined) params.src = src;
      assert.equal(await plugin.openBobRefUri(params), true);
      assert.deepEqual(pdfCalls, [["lib/by-id.pdf"]]);
    });
  }
});

test("not found reports the reference identifier", async () => {
  notices.length = 0;
  const { plugin } = makeHarness();
  assert.equal(await plugin.openBobRefUri({ id: "missing-ref" }), false);
  assert.deepEqual(notices, ["Bob: reference not found (missing-ref)"]);
});

test("malformed src and page are ignored", async () => {
  const { plugin, pdfCalls } = makeHarness([
    {
      path: "ref/by-id.md",
      frontmatter: { id: "reference-id", source_pdf: "lib/by-id.pdf" },
    },
  ]);
  assert.equal(
    await plugin.openBobRefUri({ id: "reference-id", src: "123", page: "12junk" }),
    true,
  );
  assert.deepEqual(pdfCalls, [["lib/by-id.pdf"]]);
});

test("valid page is passed to openReferencePdfPath", async () => {
  const { plugin, pdfCalls } = makeHarness([
    {
      path: "ref/with-page.md",
      frontmatter: { id: "with-page", source_pdf: "lib/with-page.pdf" },
    },
  ]);
  assert.equal(await plugin.openBobRefUri({ id: "with-page", page: "04" }), true);
  assert.deepEqual(pdfCalls, [["lib/with-page.pdf", { page: 4 }]]);
});

test("reference without a PDF opens its note in Obsidian", async () => {
  const { plugin, opened, pdfCalls } = makeHarness([
    { path: "ref/no-pdf.md", frontmatter: { id: "no-pdf" } },
  ]);
  assert.equal(await plugin.openBobRefUri({ id: "no-pdf" }), true);
  assert.deepEqual(opened, ["ref/no-pdf.md"]);
  assert.deepEqual(pdfCalls, []);
});

test("ref_history archive notes are never selected", async () => {
  notices.length = 0;
  const { plugin, opened, pdfCalls } = makeHarness([
    {
      path: "ref/ref_history/old-title.md",
      frontmatter: {
        id: "old-title",
        source_markdown: ".bob/ref-sources/chat/old--5d3be944e47e/source.md",
        source_pdf: "lib/old-title.pdf",
      },
    },
    {
      path: "projects/other.md",
      frontmatter: {
        id: "old-title",
        source_markdown: ".bob/ref-sources/chat/old--5d3be944e47e/source.md",
        source_pdf: "lib/other.pdf",
      },
    },
  ]);
  assert.equal(await plugin.openBobRefUri({ src: "5d3be944e47e", id: "old-title" }), false);
  assert.deepEqual(opened, []);
  assert.deepEqual(pdfCalls, []);
  assert.deepEqual(notices, ["Bob: reference not found (old-title)"]);
});
