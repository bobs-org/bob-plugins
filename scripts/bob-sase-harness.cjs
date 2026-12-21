"use strict";
require("./hermetic-bob-env.cjs");
const fs = require("node:fs");
const path = require("node:path");
const { StateField } = require("@codemirror/state");
const fake = path.join(__dirname, "fake-sase.cjs");
const note = "A #1/é.md";

async function loadPlugin(t, { mobile = false, missing = false, live = false, editorSuggest } = {}) {
  const editorInfoField = StateField.define({ create: () => ({ file: { path: note } }), update: v => v });
  const editorLivePreviewField = StateField.define({ create: () => live, update: v => v });
  const loads = [];
  const events = {};
  const views = [];
  const on = (event, callback) => { events[event] = callback; };
  const compiled = fs.readFileSync(require.resolve("../plugins/bob-sase/main.js"), "utf8");
  const pluginModule = { exports: {} };
  const load = name => {
    if (name === "obsidian") return { Platform: { isMobile: mobile }, editorInfoField, editorLivePreviewField };
    if (name.startsWith("@codemirror/")) return require(name);
    loads.push(name);
    if (missing) throw Error("Unavailable");
    return require(name);
  };
  new Function("require", "module", compiled)(load, pluginModule);
  const instance = new pluginModule.exports();
  Object.assign(instance, {
    app: {
      workspace: { editorSuggest, on, onLayoutReady(fn) { fn(); }, getLeavesOfType() { return views.map(view => ({ view })); } },
      vault: { on, adapter: { getBasePath: () => __dirname } },
    },
    registerMarkdownCodeBlockProcessor(language, fn) { this.processor = { language, fn }; },
    registerEditorExtension(extension) { this.extension = [editorInfoField, editorLivePreviewField, extension]; },
    commands: {}, addCommand(command) { this.commands[command.id] = command; },
    registerEvent() {}, addSettingTab() {}, saveData() {},
    async loadData() { return { sasePath: fake }; },
  });
  await instance.onload();
  t.after(() => instance.onunload());
  return { instance, events, views, loads };
}

module.exports = { loadPlugin, fake, note };
