const path = require("node:path");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "obsidian") {
    return {
      Plugin: class {
        constructor(app) { this.app = app; }
        async loadData() { return {}; }
        async saveData() {}
      },
      Notice: class {},
      MarkdownView: class {},
      PluginSettingTab: class {},
      Setting: class {},
      Modal: class {},
    };
  }
  if (request === "@codemirror/language") {
    return {
      syntaxTree(state) {
        if (global.__bobSnippetsSyntaxTree) return global.__bobSnippetsSyntaxTree(state);
        return {
          resolveInner() {
            return { type: { name: "Paragraph" }, parent: null };
          },
        };
      },
    };
  }
  if (request === "@codemirror/state") {
    return { StateField: {}, StateEffect: {}, Prec: { high() { return {}; } } };
  }
  if (request === "@codemirror/view") {
    return { EditorView: {}, Decoration: {}, WidgetType: class {}, keymap: { of() { return {}; } } };
  }
  if (request === "@codemirror/commands" || request === "@codemirror/history") {
    return { isolateHistory: { of() { return {}; } } };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const pluginPath = path.join(__dirname, "..", "plugins", "bob-snippets", "main.js");
const BobSnippetsPlugin = require(pluginPath);
Module._load = originalLoad;

const helpers = BobSnippetsPlugin.helpers;

function makeWordEntry(trigger, text, extras = {}) {
  return Object.assign({
    trigger,
    canonical: extras.canonical || trigger,
    match: "word",
    text,
    stops_utf16: extras.stops_utf16 || [],
    exit_utf16: extras.exit_utf16 == null ? text.length : extras.exit_utf16,
    direct_tab: extras.direct_tab !== false,
    description: extras.description || null,
  }, extras.rest || {});
}

function makeSuffixEntry(trigger, text, extras = {}) {
  return Object.assign(makeWordEntry(trigger, text, extras), { match: "suffix" });
}

function snapshotFromEntries(entries, extras = {}) {
  return helpers.snippetsBuildSnapshot(entries, Object.assign({
    revision: "test",
    tabMode: "all",
    profile: "obsidian",
    source: "cli",
    skippedCount: 0,
  }, extras));
}

function syntaxNode(name, parent = null) {
  return { type: { name }, parent };
}

function syntaxTreeFromMap(ranges) {
  return {
    resolveInner(pos) {
      for (const range of ranges) {
        if (pos >= range.from && pos <= range.to) return range.node;
      }
      return syntaxNode("Paragraph");
    },
  };
}

module.exports = {
  BobSnippetsPlugin,
  helpers,
  makeWordEntry,
  makeSuffixEntry,
  snapshotFromEntries,
  syntaxNode,
  syntaxTreeFromMap,
};
