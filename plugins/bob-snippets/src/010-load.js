// Keep the plugin inert if an optional Obsidian, CodeMirror, or Node API is missing.
let SnippetsPluginBase = class {};
let SnippetsNotice = null;
let SnippetsMarkdownView = null;
let SnippetsPluginSettingTab = class {};
let SnippetsSetting = null;
let SnippetsModal = class {};

try {
  const obsidian = require("obsidian");
  if (obsidian && typeof obsidian.Plugin === "function") {
    SnippetsPluginBase = obsidian.Plugin;
  }
  if (obsidian && typeof obsidian.Notice === "function") {
    SnippetsNotice = obsidian.Notice;
  }
  if (obsidian && typeof obsidian.MarkdownView === "function") {
    SnippetsMarkdownView = obsidian.MarkdownView;
  }
  if (obsidian && typeof obsidian.PluginSettingTab === "function") {
    SnippetsPluginSettingTab = obsidian.PluginSettingTab;
  }
  if (obsidian && typeof obsidian.Setting === "function") {
    SnippetsSetting = obsidian.Setting;
  }
  if (obsidian && typeof obsidian.Modal === "function") {
    SnippetsModal = obsidian.Modal;
  }
} catch (error) {
  SnippetsPluginBase = class {};
  SnippetsNotice = null;
  SnippetsMarkdownView = null;
  SnippetsPluginSettingTab = class {};
  SnippetsSetting = null;
  SnippetsModal = class {};
}

let SnippetsEditorView = null;
let SnippetsDecoration = null;
let SnippetsWidgetType = null;
let SnippetsKeymap = null;
try {
  const viewMod = require("@codemirror/view");
  SnippetsEditorView = (viewMod && viewMod.EditorView) || null;
  SnippetsDecoration = (viewMod && viewMod.Decoration) || null;
  SnippetsWidgetType = (viewMod && viewMod.WidgetType) || null;
  SnippetsKeymap = (viewMod && viewMod.keymap) || null;
} catch (error) {
  SnippetsEditorView = null;
  SnippetsDecoration = null;
  SnippetsWidgetType = null;
  SnippetsKeymap = null;
}

let SnippetsStateField = null;
let SnippetsStateEffect = null;
let SnippetsPrec = null;
try {
  const stateMod = require("@codemirror/state");
  SnippetsStateField = (stateMod && stateMod.StateField) || null;
  SnippetsStateEffect = (stateMod && stateMod.StateEffect) || null;
  SnippetsPrec = (stateMod && stateMod.Prec) || null;
} catch (error) {
  SnippetsStateField = null;
  SnippetsStateEffect = null;
  SnippetsPrec = null;
}

let SnippetsSyntaxTree = null;
try {
  const languageMod = require("@codemirror/language");
  SnippetsSyntaxTree = (languageMod && typeof languageMod.syntaxTree === "function")
    ? languageMod.syntaxTree
    : null;
} catch (error) {
  SnippetsSyntaxTree = null;
}

let SnippetsIsolateHistory = null;
try {
  const commandsMod = require("@codemirror/commands");
  SnippetsIsolateHistory = (commandsMod && commandsMod.isolateHistory) || null;
} catch (error) {
  SnippetsIsolateHistory = null;
}
if (!SnippetsIsolateHistory) {
  try {
    const historyMod = require("@codemirror/history");
    SnippetsIsolateHistory = (historyMod && historyMod.isolateHistory) || null;
  } catch (error) {
    SnippetsIsolateHistory = null;
  }
}

function snippetsOptionalNodeModule(name) {
  try {
    if (typeof process === "undefined" || !process.versions || !process.versions.node) {
      return null;
    }
    return require(name);
  } catch (error) {
    return null;
  }
}

const SnippetsChildProcess = snippetsOptionalNodeModule("child_process");
const SnippetsFs = snippetsOptionalNodeModule("fs");
const SnippetsOs = snippetsOptionalNodeModule("os");
const SnippetsPath = snippetsOptionalNodeModule("path");

const SNIPPETS_SESSION_SCHEMA_VERSION = 1;
const SNIPPETS_MAX_SESSION_DEPTH = 8;
const SNIPPETS_UNDO_CHECKPOINT_LIMIT = 16;
const SNIPPETS_STORE_TIMEOUT_MS = 5000;
const SNIPPETS_STORE_MAX_BUFFER = 4 * 1024 * 1024;
const SNIPPETS_WATCH_DEBOUNCE_MS = 250;
const SNIPPETS_SHIMMER_DURATION_MS = 180;
const SNIPPETS_QUARANTINE_RE = /#\{[A-Za-z_][A-Za-z0-9_]*\}|#\[[^\]]*\]/;
const SNIPPETS_AST_VETO_NEEDLES = [
  "frontmatter",
  "code",
  "formatting-code",
  "math",
  "comment",
  "url",
  "link",
  "tag",
];
const SNIPPETS_EXECUTABLE_CANDIDATES = [
  ".cargo/bin/snipstop",
  ".local/bin/snipstop",
  "bin/snipstop",
  "/opt/homebrew/bin/snipstop",
  "/usr/local/bin/snipstop",
];
const SNIPPETS_WORD_LEFT_PUNCT = new Set(["(", "\"", "'", "\u2014", "\u2013"]);
const SNIPPETS_SIGIL_PREFIXES = new Set(["@", "#", "%", "/", "^", "~", "&", "*", "="]);

function snippetsDefaultSettings() {
  return {
    executablePath: "",
    configPath: "",
    directTabMode: "follow",
    directTabDenylist: [],
    directTabAllowlist: [],
    enableCtrlGLeader: true,
    skipTables: true,
    showTabstopHints: true,
    showExpansionShimmer: true,
  };
}
