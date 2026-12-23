// The real ledger-tools type API over a scratch Bob config and an in-memory
// vault, for tests of question tasks (bob-cli `docs/questions.md`). Load it
// before any other bundle harness: it owns this process's config path.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bob-plugins-questions-"));
process.on("exit", () => fs.rmSync(process.env.XDG_CONFIG_HOME, { recursive: true, force: true }));
const CONFIG = path.join(process.env.XDG_CONFIG_HOME, "bob", "config.yml");
fs.mkdirSync(path.dirname(CONFIG), { recursive: true });

const { Platform, helpers, makePlugin } = require("./task-todos-harness.cjs");

const TYPES = ["BUILD", "FIX", "MEET", "QUESTION", "READ", "WRITE"];
const QUESTIONS = { type: "QUESTION", album: "question" };
let revision = 0;

// JSON is YAML, and the bundle's parser is a stub. `text` writes raw bytes.
function setConfig(config, text = JSON.stringify(config)) {
  if (config === null) {
    fs.rmSync(CONFIG, { force: true });
    return;
  }
  // The snapshot is cached by time and size, so every write moves the time.
  fs.writeFileSync(CONFIG, text);
  revision += 1;
  fs.utimesSync(CONFIG, revision, revision);
}

// `notes` is `path → frontmatter`. The plugin's themes API reads the scratch
// config on every call.
function makeQuestionPlugin(notes = {}, options = {}) {
  const files = new Map(Object.keys(notes).map((name) => [
    name, { path: name, basename: path.basename(name, ".md"), extension: "md" },
  ]));
  const plugin = makePlugin({
    ...options,
    app: {
      metadataCache: {
        getFileCache: (file) => ({ frontmatter: notes[file.path] || {} }),
        getFirstLinkpathDest: (link) => files.get(`${String(link).replace(/\.md$/, "")}.md`) || null,
      },
      vault: { getAbstractFileByPath: (name) => files.get(name) || null },
      workspace: { events: [], trigger() {}, getLeavesOfType: () => [] },
    },
  });
  plugin.pomodoroThemesConfiguredRows = () =>
    TYPES.map((name) => ({ key: name.toLowerCase(), name }));
  return plugin;
}

module.exports = {
  Platform,
  helpers,
  QUESTIONS,
  setConfig,
  makeQuestionPlugin,
  // `api.themes` with questions on: `plan.default_type` stays off.
  themesWith: (notes, config = { questions: QUESTIONS }) => {
    setConfig(config);
    return makeQuestionPlugin(notes).pomodoroThemesApi();
  },
};
