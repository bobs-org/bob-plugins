"use strict";

const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

function parseConfigYaml(text) {
  const out = {};
  let section = null;
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(rawLine)) continue;
    const stripped = rawLine.replace(/\s+#.*$/, "");
    const top = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(stripped);
    if (top && !/^\s/.test(stripped)) {
      const key = top[1];
      const rest = top[2].trim();
      if (!rest) {
        section = key;
        out[key] = {};
      } else {
        section = null;
        out[key] = parseScalar(rest);
      }
      continue;
    }
    const nested = /^\s+([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(stripped);
    if (nested && section && out[section] && typeof out[section] === "object") {
      out[section][nested[1]] = parseScalar(nested[2].trim());
    }
  }
  return out;
}

function parseScalar(raw) {
  if (raw === "" || raw === "null" || raw === "~") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (raw === "[]") return [];
  if (raw === "{}") return {};
  if (/^-?\d+$/.test(raw)) return Number(raw);
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

function loadPluginWithVaultRoot(pluginId, options = {}) {
  const mainPath = require.resolve(path.join(__dirname, "..", "plugins", pluginId, "main.js"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-vault-root-test-"));
  const configPath = path.join(dir, "config.yml");
  const yaml = options.yaml !== undefined
    ? options.yaml
    : options.rootFile !== undefined
      ? `vault:\n  root_file: ${typeof options.rootFile === "string" ? JSON.stringify(options.rootFile) : String(options.rootFile)}\n`
      : "";
  if (options.missing !== true) fs.writeFileSync(configPath, yaml, "utf8");

  const notices = [];
  const editorInfoField = { info: true };
  const editorLivePreviewField = { live: true };
  const StateEffect = {
    define: () => {
      const type = { of(value) { return { type, value, is: (other) => other === type }; } };
      return type;
    },
  };
  const StateField = { define: (spec) => Object.freeze({ ...spec }) };
  class WidgetType {}
  class RangeSetBuilder {
    constructor() { this.rows = []; }
    add(from, to, deco) { this.rows.push({ from, to, deco }); }
    finish() { return this.rows; }
  }
  const Decoration = { none: [], widget: (opts) => ({ ...opts }), line: (opts) => ({ ...opts }), set: (r) => r };
  class TestPlugin {
    constructor(app) { this.app = app; }
    addCommand() {}
    registerEditorExtension() {}
    registerMarkdownPostProcessor() {}
    registerMarkdownCodeBlockProcessor() {}
    registerEvent(ref) { return ref; }
    registerInterval(h) { return h; }
    registerDomEvent() {}
  }

  const prevCached = require.cache[mainPath];
  const prevConfig = process.env.BOB_CONFIG_FILE;
  const prevLoad = Module._load;
  delete require.cache[mainPath];
  process.env.BOB_CONFIG_FILE = options.missing === true ? path.join(dir, "nope.yml") : configPath;

  Module._load = function loadStubbed(request, parent, isMain) {
    if (request === "obsidian") {
      return {
        MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
        MarkdownRenderer: {},
        MarkdownView: class {},
        Modal: class {},
        Notice: class { constructor(msg) { notices.push(String(msg)); } },
        Platform: options.Platform || { isDesktopApp: true },
        Plugin: TestPlugin,
        PluginSettingTab: class {},
        Setting: class {},
        Scope: class {},
        normalizePath: (value) => value,
        parseYaml: options.parseYaml || parseConfigYaml,
        editorInfoField,
        editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (value) => value }, StateEffect, StateField, RangeSetBuilder };
    }
    if (request === "@codemirror/view") {
      return {
        Decoration,
        WidgetType,
        ViewPlugin: { fromClass: (cls, opts) => ({ cls, opts }) },
        EditorView: {
          decorations: { from: () => ({}) },
          editorAttributes: { of: (attrs) => attrs, from: () => ({}) },
          updateListener: { of: (listener) => ({ listener }) },
        },
        keymap: { of: (value) => value },
      };
    }
    return prevLoad.call(this, request, parent, isMain);
  };

  try {
    const PluginClass = require(mainPath);
    return { PluginClass, helpers: PluginClass.helpers, notices, configPath };
  } finally {
    Module._load = prevLoad;
    if (prevConfig === undefined) delete process.env.BOB_CONFIG_FILE;
    else process.env.BOB_CONFIG_FILE = prevConfig;
    if (prevCached !== undefined) require.cache[mainPath] = prevCached;
    else delete require.cache[mainPath];
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { parseConfigYaml, loadPluginWithVaultRoot };
