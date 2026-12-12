"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { performance } = require("node:perf_hooks");

class FakePlugin { constructor(app) { this.app = app; } }
class FakeRangeSetBuilder {
  constructor() { this.ranges = []; }
  add(from, to, value) { this.ranges.push({ from, to, value }); }
  finish() { return this.ranges; }
}
const originalLoad = Module._load;
Module._load = function loadBobArticlesStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: FakePlugin,
    PluginSettingTab: class {}, Setting: class {}, Platform: { isDesktopApp: true },
  };
  if (request === "@codemirror/state") return {
    Transaction: { userEvent: { of: (value) => value } },
    RangeSetBuilder: FakeRangeSetBuilder,
    Prec: { high: (extension) => extension },
  };
  if (request === "@codemirror/view") return {
    EditorView: { updateListener: { of: (callback) => ({ callback }) } },
    ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
    Decoration: { none: { none: true }, line: (spec) => ({ spec }), mark: (spec) => ({ spec }) },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const helpers = require("../plugins/bob-articles/main.js").helpers;
Module._load = originalLoad;

function buildMixedDocument() {
  const lines = [];
  const pattern = [
    "Paragraph starts here.", "Continuation line.", "", "→ [[outline trail]]", "",
    "- list item", "lazy list continuation", "", "~~~md", "fake paragraph",
    "", "~~~", "", "TODO", "",
  ];
  for (let index = 0; lines.length < 5000; index += 1) {
    for (const line of pattern) {
      if (lines.length >= 5000) break;
      lines.push(line.replace("outline trail", "outline trail " + index));
    }
  }
  return lines.join("\n");
}

test("paragraph classifier and Live Preview decoration model stay within the 5,000-line budget", () => {
  const text = buildMixedDocument();
  const started = performance.now();
  const roles = helpers.articleParagraphRoles(text);
  const decorations = helpers.articleParagraphLineDecorations(text);
  const elapsedMs = performance.now() - started;
  assert.ok(roles.size > 1000, "the mixed document exercises multiple role families");
  assert.ok(decorations.length > 300, "eligible paragraphs and joined lines are represented");
  assert.ok(elapsedMs < 250, `classifier plus decoration model took ${elapsedMs.toFixed(1)} ms (budget 250 ms)`);
});

