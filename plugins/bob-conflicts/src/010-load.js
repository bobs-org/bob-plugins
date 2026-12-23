// Bob Conflicts: the alarm, the keys, the card and the marks in a note for
// what vault sync set aside. `bob conflicts` decides what a conflict is, what
// can be done about it and what gets written. This plugin draws its report and
// sends back the answer (bob-cli docs/conflicts.md). It never reads a note to
// learn more.
//
// It stands alone on purpose: the alarm must work when a larger plugin does
// not load.
function conflictsOptionalModule(name) {
  try {
    return typeof require === "function" ? require(name) : null;
  } catch (error) {
    return null;
  }
}

const {
  Modal = class {}, Notice, Plugin = class {}, PluginSettingTab = class {}, Setting,
  editorEditorField, editorInfoField,
} = conflictsOptionalModule("obsidian") || {};
const { StateEffect, StateField } = conflictsOptionalModule("@codemirror/state") || {};
const {
  Decoration, EditorView, WidgetType = class {}, showPanel,
} = conflictsOptionalModule("@codemirror/view") || {};

const CONFLICTS_SCHEMA = 1;
const CONFLICTS_JOURNAL = "_conflicts/journal/";
const CONFLICTS_POLL_MS = 60 * 1000;
const CONFLICTS_RETRY_MS = 5 * 1000;
const CONFLICTS_SETTLE_MS = 300;
const CONFLICTS_LIST_TIMEOUT_MS = 20 * 1000;
// Bob waits for a running sync before it writes.
const CONFLICTS_WRITE_TIMEOUT_MS = 120 * 1000;
