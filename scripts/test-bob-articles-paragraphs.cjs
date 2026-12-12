"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class FakePlugin { constructor(app) { this.app = app; } }
class FakeModal { constructor(app) { this.app = app; this.contentEl = {}; } }
class FakeRangeSetBuilder {
  constructor() { this.ranges = []; }
  add(from, to, value) { this.ranges.push({ from, to, value }); }
  finish() { return this.ranges.slice().sort((a, b) => a.from - b.from); }
}
const none = { kind: "none" };
const stubDecoration = {
  none,
  line: (spec) => ({ kind: "line", spec }),
  mark: (spec) => ({ kind: "mark", spec }),
};
const editorInfoField = { name: "editor-info" };
const viewPlugin = {
  fromClass: (cls, options) => ({ cls, options }),
};
const originalLoad = Module._load;
Module._load = function loadBobArticlesStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, Modal: FakeModal, Notice: class {}, Plugin: FakePlugin,
      PluginSettingTab: class {}, Setting: class {}, Platform: { isDesktopApp: true }, editorInfoField,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Transaction: { userEvent: { of: (value) => value } },
      RangeSetBuilder: FakeRangeSetBuilder,
      Prec: { high: (extension) => extension },
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (callback) => ({ callback }) } },
      ViewPlugin: viewPlugin,
      Decoration: stubDecoration,
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const BobArticlesPlugin = require("../plugins/bob-articles/main.js");
Module._load = originalLoad;
const helpers = BobArticlesPlugin.helpers;
const fixtureRoot = path.join(__dirname, "fixtures", "prose_paragraph_roles");
const vectors = JSON.parse(fs.readFileSync(path.join(fixtureRoot, "vectors.json"), "utf8"));

function normalizedRoles(roles) {
  return Object.fromEntries([...roles.entries()].sort(([left], [right]) => left - right)
    .map(([line, role]) => [String(line + 1), role]));
}

function createElement(tagName = "p") {
  const classes = new Set();
  const element = {
    tagName: tagName.toUpperCase(),
    children: [],
    classList: {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      contains: (value) => classes.has(value),
    },
  };
  element.classes = classes;
  return element;
}

function pluginFor(file, views = []) {
  const plugin = Object.create(BobArticlesPlugin.prototype);
  plugin.app = {
    metadataCache: { getFileCache: (candidate) => ({ frontmatter: candidate.frontmatter }) },
    vault: { getAbstractFileByPath: (candidatePath) => candidatePath === file.path ? file : null },
    workspace: { getLeavesOfType: () => views.map((view) => ({ view })) },
  };
  plugin.articleActiveMarkdownView = () => null;
  return plugin;
}

function fakeDoc(text) {
  const lines = String(text).split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return {
    toString: () => text,
    line: (number) => ({ from: starts[number - 1] }),
  };
}

test("paragraph-role vectors and synthetic draft fixtures match the classifier", () => {
  for (const vector of vectors) {
    assert.deepEqual(normalizedRoles(helpers.articleParagraphRoles(vector.text)), vector.roles, vector.name);
  }
  for (const name of ["draft-shaped.md", "soft-break-incident.md"]) {
    const text = fs.readFileSync(path.join(fixtureRoot, name), "utf8");
    const expected = vectors.find((vector) => vector.name === (name === "draft-shaped.md"
      ? "synthetic-draft-shaped-fixture"
      : "soft-break-incident-fixture"));
    assert.ok(expected, "fixture roles are recorded in vectors.json");
    assert.deepEqual(normalizedRoles(helpers.articleParagraphRoles(text)), expected.roles, name);
    assert.equal(text.replace(/\r\n/g, "\n"), expected.text, name + " matches its vector text");
  }
  assert.equal(helpers.ARTICLE_ZETTEL_RE.source, "^\\s*→\\s*\\[\\[[^\\]\\n]+\\]\\]\\s*$");
});

test("paragraph line decorations include medium-rule starts and quiet joined lines", () => {
  const text = "First.\ncontinued.\n\nSecond.\n\nThird.";
  assert.deepEqual(helpers.articleParagraphLineDecorations(text), [
    { line: 2, from: 7, className: "bob-prose-joined" },
    { line: 4, from: 19, className: "bob-prose-indent" },
    { line: 6, from: 28, className: "bob-prose-indent" },
  ]);
});

test("Reading post-processor tags the paragraph and leaves missing or non-prose sections alone", () => {
  const proseFile = { path: "prose.md", frontmatter: { type: "[[prose]]" } };
  const plugin = pluginFor(proseFile);
  let classified = 0;
  const rolesForReading = plugin.articleParagraphRolesForReading.bind(plugin);
  plugin.articleParagraphRolesForReading = (text) => { classified += 1; return rolesForReading(text); };
  plugin.articleScheduleReadingParagraphRerender = () => {};

  const p = createElement("p");
  const text = "First.\n\nSecond.";
  plugin.articleRenderReadingParagraphs(p, {
    sourcePath: "prose.md",
    getSectionInfo: () => ({ text, lineStart: 2 }),
  });
  assert.equal(p.classList.contains("bob-prose-indent"), true);
  assert.equal(classified, 1);

  plugin.articleRenderReadingParagraphs(createElement("p"), {
    sourcePath: "prose.md", getSectionInfo: () => null,
  });
  assert.equal(classified, 1, "missing section info is left unclassified");

  const plainFile = { path: "plain.md", frontmatter: { type: "[[note]]" } };
  const plain = pluginFor(plainFile);
  let plainClassifications = 0;
  plain.articleParagraphRolesForReading = () => { plainClassifications += 1; return new Map(); };
  plain.articleRenderReadingParagraphs(createElement("p"), {
    sourcePath: "plain.md", getSectionInfo: () => ({ text, lineStart: 2 }),
  });
  assert.equal(plainClassifications, 0, "non-prose notes are gated before classification");
});

test("Reading role memo reuses identical section text", () => {
  const plugin = pluginFor({ path: "prose.md", frontmatter: { type: "[[prose]]" } });
  const first = plugin.articleParagraphRolesForReading("First.\n\nSecond.");
  const second = plugin.articleParagraphRolesForReading("First.\n\nSecond.");
  assert.equal(first, second);
});

test("Reading rerender signature fires once for each changed role set", async () => {
  const file = { path: "prose.md", frontmatter: { type: "[[prose]]" } };
  let rerenders = 0;
  const view = {
    file,
    getMode: () => "preview",
    previewMode: { rerender: () => { rerenders += 1; } },
  };
  const plugin = pluginFor(file, [view]);
  const p = createElement("p");
  let text = "First.\n\nSecond.";
  let lineStart = 2;
  const ctx = { sourcePath: file.path, getSectionInfo: () => ({ text, lineStart }) };
  plugin.articleRenderReadingParagraphs(p, ctx);
  plugin.articleRenderReadingParagraphs(p, ctx);
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(rerenders, 1);

  text = "First.\n\nInserted.\n\nSecond.";
  lineStart = 4;
  plugin.articleRenderReadingParagraphs(p, ctx);
  plugin.articleRenderReadingParagraphs(p, ctx);
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(rerenders, 2, "same signature never rerenders twice");
  plugin.articleTeardownLook();
});

test("Live Preview extension skips all document reads for non-prose views and refreshes a type flip", () => {
  const file = { path: "note.md", frontmatter: { type: "[[note]]" } };
  const plugin = pluginFor(file);
  let reads = 0;
  const cm = { dispatch: null };
  const view = {
    editor: { cm },
    state: {
      field: () => ({ file }),
      doc: { toString: () => { reads += 1; return "First.\n\nSecond."; }, line: (number) => ({ from: number * 10 }) },
    },
  };
  const extension = plugin.articleCreateParagraphExtension();
  const instance = new extension.cls(view);
  assert.equal(instance.decorations, none);
  assert.equal(reads, 0);

  file.frontmatter = { type: "[[prose]]" };
  cm.dispatch = (transaction) => instance.update({ view, docChanged: false, transaction });
  const markdownView = { file, editor: { cm } };
  plugin.articleRefreshParagraphViewStatus(markdownView, true);
  assert.equal(reads, 1);
  assert.ok(Array.isArray(instance.decorations));
  assert.ok(instance.decorations.some((range) => range.value.spec.class === "bob-prose-indent"));

  file.frontmatter = { type: "[[note]]" };
  plugin.articleRefreshParagraphViewStatus(markdownView, false);
  assert.equal(instance.decorations, none);
  assert.equal(reads, 1, "the transition back to non-prose does not classify text");
});

