// Load Navigation Hotkeys' exported helpers without a modal harness, for
// tests of pure rules.
const Module = require("node:module");

const STUBS = {
  obsidian: { MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {}, parseYaml: () => ({}) },
  "@codemirror/state": { Prec: { highest: (value) => value } },
  "@codemirror/view": { EditorView: class {} },
};

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  return STUBS[request] || originalLoad.call(this, request, parent, isMain);
};
try {
  module.exports = require("../plugins/bob-navigation-hotkeys/main.js").helpers;
} finally {
  Module._load = originalLoad;
}
