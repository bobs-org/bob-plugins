// Opens the real Task Card on an in-memory note, for the Agent stage tests.
// The note has an editor and a disk, `sase bob preview` is a stand-in that
// reads the disk, and bob-sase's recipe checker is a stub.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");
const { ModalStub, defer, flushDeferred, pressKey } = require("./modal-harness.cjs");

global.window = { setTimeout: defer };

const notices = [];
const openedModals = [];
const originalLoad = Module._load;
const STUBS = {
  obsidian: {
    MarkdownView: class {},
    Modal: class extends ModalStub {
      constructor(app) {
        super(app);
        openedModals.push(this);
      }
    },
    Notice: class {
      constructor(message) {
        notices.push(String(message));
      }
    },
    Plugin: class {},
    parseYaml: (text) => JSON.parse(text),
  },
  "@codemirror/state": { Prec: { highest: (value) => value } },
  "@codemirror/view": { EditorView: class {} },
};
Module._load = (request, ...rest) => STUBS[request] || originalLoad(request, ...rest);
const { helpers } = require("../plugins/bob-navigation-hotkeys/main.js");
// The agents of a task come from Bob Ledger Tools' own reader.
STUBS.obsidian = { ...STUBS.obsidian, Platform: { isDesktopApp: true } };
const ledger = require("../plugins/bob-ledger-tools/main.js").helpers;
Module._load = originalLoad;

const CONFIG = {
  delegate: true,
  recipes: [
    { id: "do", name: "Do", hint: "Work on the task as written", mode: "direct" },
    { id: "plan", name: "Plan", hint: "Plan first, then build", text: "#plan", mode: "plan", default: true },
    {
      id: "research", name: "Research", hint: "Research swarm, then a plan",
      text: "#research_swarm(plan=true)", mode: "research", requires_plan: true,
    },
    { id: "fix", name: "Fix if worth it", hint: "Decide if it needs doing, then plan", text: "Is this worth it? #if_so_plan", mode: "plan" },
  ],
  extras: [{ key: "b", name: "Beautiful", text: "#beau" }, { key: "g", name: "Grill", text: "#grill" }],
  models: ["opus"],
};
const MACHINES = {
  agents: {
    writer: "athena",
    machines: [
      { name: "athena", label: "home server", color: "blue" },
      { name: "apollo", label: "travel server", color: "orange", key: "p" },
    ],
  },
};

const PLAIN = "- [ ] #task Fix login redirect ^login";
const ARMED = PLAIN.replace(" ^", " #agent ^");
const fence = (text, machine = "") =>
  `\n\t\`\`\`sase${machine ? ` @${machine}` : ""}\n\t${text.replaceAll("\n", "\n\t")}\n\t\`\`\``;
const row = (overrides = {}) => ({
  allowed: true, size: "small", visibility: "private", refusal: null, arming: { allowed: true, refusal: null }, ...overrides,
});
const refuse = (code, message, overrides = {}) => row({
  allowed: false, refusal: { code, message }, arming: { allowed: false, refusal: { code, message } }, ...overrides,
});

// What `sase bob preview` says about a note. `overrides` is merged on top, and
// `modes` row by row.
function previewReport(contents, line, overrides = {}) {
  const rawLine = contents.split("\n")[line];
  const saved = helpers.taskCardAgentSavedRecipe(contents, { line, rawLine });
  const payload = saved.payload || "";
  const mode = /#research_swarm/.test(payload) ? "research" : /#(plan|tale|epic|if_so_plan)\b/.test(payload) ? "plan" : "direct";
  const known = !saved.machine || MACHINES.agents.machines.some(({ name }) => name === saved.machine);
  const { modes = {}, ...rest } = overrides;
  return {
    schema_version: 1, command: "preview", ok: true,
    route: { project: "Bob CLI", via: "tag", note: "Projects/Bob CLI.md" }, visibility: "private",
    sase_block: {
      present: Boolean(payload), mode,
      digest: payload ? `sha256:${crypto.createHash("sha256").update(payload).digest("hex")}` : null,
    },
    machine: {
      name: saved.machine || "athena", source: saved.machine ? "block" : "default", known,
      owner: known ? saved.machine || "athena" : null, owned: true,
    },
    modes: { direct: row(), plan: row({ size: "large" }), research: row({ size: "medium" }), ...modes },
    ...rest,
  };
}

const NOW = Date.UTC(2026, 11, 17, 12);
const ago = (minutes) => new Date(NOW - minutes * 60000).toISOString();
const agentLink = (name, folder = "agents") => `[[${folder}/2026/${name}|🤖 ${name}]]`;
// A task with these agents, armed or not.
const linked = (names, { armed = false, status = "/", folder } = {}) =>
  `- [${status}] #task Fix login redirect${armed ? " #agent" : ""} ${names.map((name) => agentLink(name, folder)).join(" ")} ^login`;
// The frontmatter of a dispatched run.
const agentNote = (state, overrides = {}) => ({
  agent: "abc-12", run: "r1", state, state_since: ago(12), launched_at: ago(125), evidence: 1, origin: "dispatch",
  dispatch_host: "apollo", project: "dev", visibility: "private", ...overrides,
});

// `api.taskAgents` v1 over a map of agent notes. `null` is a missing note and
// "unindexed" one that Obsidian has not read yet.
function createAgents({ notes = {}, folder = "agents", actions = true, gate = true, open, version = 1, forTask } = {}) {
  const state = {
    notes: { ...notes }, listeners: new Set(), opened: [],
    set(name, frontmatter) {
      state.notes[name] = frontmatter;
      for (const listener of [...state.listeners]) listener();
    },
    // The Agent Card on top closes. `change` is what it did first.
    close(change = () => {}) {
      const card = state.opened.at(-1);
      change();
      card.onClose();
    },
  };
  const machines = { machines: MACHINES.agents.machines, defaultName: "athena", invalid: false };
  const noteFor = ({ stem }) => {
    const note = state.notes[stem];
    if (!note) return { file: null, facts: null };
    const facts = note === "unindexed" ? { unindexed: true }
      : ledger.agentFactsWithMachine(ledger.agentCardFactsFromFrontmatter(note), machines) || { damaged: true };
    return { file: { path: `${folder}/2026/${stem}.md` }, facts };
  };
  state.api = {
    version,
    forTask: forTask || (({ text }) => ledger.taskAgentsFromLine(text, {
      folder, now: NOW, cardActionsEnabled: actions, gateAnswers: () => gate, noteFor,
    })),
    open(entry, task) {
      state.opened.push({ entry, ...task });
      return open ? open(entry, task) : { close: task.onClose };
    },
    subscribe(listener) {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
  };
  return state;
}

function createEditor(text) {
  let content = text;
  let cursor = { line: 0, ch: 0 };
  const writes = [];
  const listeners = [];
  const offset = ({ line, ch }) => content.split("\n").slice(0, line).join("\n").length + (line ? 1 : 0) + ch;
  const changed = () => { for (const listener of [...listeners]) listener(editor); };
  const editor = {
    getValue: () => content,
    getLine: (index) => content.split("\n")[index] ?? null,
    lineCount: () => content.split("\n").length,
    getCursor: () => ({ ...cursor }),
    setCursor(line, ch) {
      cursor = typeof line === "object" ? { ...line } : { line, ch };
    },
    transaction({ changes, selection }) {
      for (const { text: insert, from, to } of [...changes].reverse()) {
        content = content.slice(0, offset(from)) + insert + content.slice(offset(to));
      }
      if (selection) cursor = selection.from;
      writes.push(content);
      changed();
    },
    replaceRange(insert, from, to = from) {
      content = content.slice(0, offset(from)) + insert + content.slice(offset(to));
      writes.push(content);
      changed();
    },
  };
  return {
    editor, writes, listeners,
    // Someone else changed the note: not a write by the stage.
    drift(next) {
      content = next;
      changed();
    },
  };
}

let configs = 0;

// `preview` is an object of overrides, a function `(report, call) => report`,
// or a function returning a promise. `check` is the recipe checker.
function openCard(options = {}) {
  notices.length = 0;
  openedModals.length = 0;
  const contents = options.contents ?? PLAIN;
  const line = options.line ?? 0;
  const { editor, writes, listeners, drift } = createEditor(contents);
  const path = "notes/login.md";
  const file = { path, basename: "login" };
  const disk = { text: options.disk ?? contents };
  const log = [];
  const emitters = { vault: [], metadata: [], open: [] };
  const agents = createAgents(options.agents || {});
  const on = (list, wanted) => (name, handler) => {
    const ref = (...args) => handler(...args);
    if (name === wanted) list.push(ref);
    return ref;
  };
  const off = (list) => (ref) => {
    const at = list.indexOf(ref);
    if (at >= 0) list.splice(at, 1);
  };
  const view = {
    file, editor,
    async save() {
      log.push("save");
      if (options.save) await options.save(disk, editor);
      else disk.text = editor.getValue();
    },
  };
  const app = {
    vault: {
      adapter: { getBasePath: () => "/vault" },
      getAbstractFileByPath: (target) => (target === path ? file : null),
      getMarkdownFiles: () => [file],
      read: async () => disk.text,
      process: async () => disk.text,
      on: on(emitters.vault, "modify"), offref: off(emitters.vault),
    },
    metadataCache: { getFileCache: () => null, on: on(emitters.metadata, "changed"), offref: off(emitters.metadata) },
    workspace: {
      getLeavesOfType: () => [{ view }],
      on: (name, handler) => (name === "file-open" ? on(emitters.open, name) : on(listeners, "editor-change"))(name, handler),
      offref(ref) {
        off(listeners)(ref);
        off(emitters.open)(ref);
      },
      openLinkText: async (...args) => { log.push(["open", ...args]); },
    },
    plugins: { plugins: {} },
  };
  if (options.agents !== null) app.plugins.plugins["bob-ledger-tools"] = { api: { taskAgents: agents.api } };
  if (options.check !== null) {
    app.plugins.plugins["bob-sase"] = { api: { recipes: {
      version: 1,
      paint(el, text) {
        log.push(["paint", text]);
        el.setText(text);
      },
      check(text, settings) {
        log.push(["check", text, settings.project]);
        const reply = options.check ? options.check(text, settings) : { state: "ok", issues: [] };
        return Promise.resolve(reply);
      },
    } } };
  }
  const config = JSON.stringify({ agent_card: { ...CONFIG, ...options.config }, ...MACHINES, ...options.shared });
  configs += 1;
  const plugin = {
    app,
    getFreshnessApi: () => ({ setRefreshLine() {}, config: () => ({ interval: 7 }) }),
    getVaultBasePath: () => "/vault",
    getOpenMarkdownEditorForPath: () => editor,
    saseMachineOptions: { parsed: { ...MACHINES, ...options.shared } },
    taskCardAgentTestOptions: {
      configPath: `/config/agent-${configs}.yml`,
      fsModule: { statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: config.length }), readFileSync: () => config },
    },
    continueReviewWalkAfter: async (_origin, outcome) => { log.push(["walk", outcome && outcome.kind]); },
  };
  const picker = new helpers.BulletPropertyPickerModal(
    app, plugin, editor, { line, ch: 0 }, contents.split("\n")[line],
    helpers.validateBulletPropertyConfig({ properties: [{ name: "scheduled", values: "date" }, { name: "dependsOn", values: "local_task_id" }] }),
    { filePath: path, propertyContext: { isObsidianTask: true }, baseDate: new Date(2026, 11, 17), ...options.context },
  );
  let calls = 0;
  picker.taskCardAgentPreviewRunner = (target, settings) => helpers.runTaskCardAgentPreview(target, {
    ...settings, isMobile: options.isMobile === true, saseBin: "/bin/sase", env: {},
    execFile(_command, args, spawn, done) {
      calls += 1;
      const call = calls;
      log.push(["preview", ...args.slice(2, 4)]);
      if (spawn.signal) spawn.signal.addEventListener("abort", () => log.push("abort"));
      const report = previewReport(disk.text, target.line, typeof options.preview === "object" ? options.preview : {});
      const reply = typeof options.preview === "function" ? options.preview(report, call) : report;
      Promise.resolve(reply).then(
        (value) => done(null, typeof value === "string" ? value : JSON.stringify(value), ""),
        (error) => done(error, "", error.stderr || ""),
      );
    },
  });
  picker.open();
  flushDeferred();
  return {
    picker, plugin, app, editor, writes, log, disk, drift, emitters, listeners, agents, view,
    key: (name, modifiers) => pressKey(picker, name, modifiers),
    previews: () => log.filter((entry) => entry[0] === "preview").length,
    checked: () => log.filter((entry) => entry[0] === "check").map((entry) => entry[1]),
  };
}

// Let promises and the deferred timers run until nothing moves.
async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    flushDeferred();
  }
}

async function openAgent(options) {
  const stage = openCard(options);
  stage.key("a");
  assert.equal(stage.picker.stage, "task-card-agent", notices.at(-1));
  if (!options || options.wait !== false) await settle();
  return stage;
}

function text(node) {
  if (!node) return "";
  return [node.textContent, ...node.children.map(text)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function find(node, className) {
  const hits = node.classes.includes(className) ? [node] : [];
  return hits.concat(...node.children.map((child) => find(child, className)));
}

// The stage as a person reads it.
function screen({ picker }) {
  const root = picker.contentEl;
  const one = (name) => text(find(root, `bob-task-card-agent-${name}`)[0]);
  const dimmed = (el) => (el.classes.includes("is-dimmed") ? " (off)" : "");
  if (picker.taskCardAgent && picker.taskCardAgent.face === "run") {
    return {
      status: one("status"),
      runs: find(root, "bob-task-card-agent-run").map((el) => text(el)),
      tones: find(root, "bob-task-card-agent-run").map((el) => el.classes.find((name) => /^is-(?!selected)/.test(name)).slice(3)),
      acts: find(root, "bob-task-card-agent-act").map((el) => `${text(el)}${dimmed(el)}`),
      message: one("message"),
      footer: find(root, "bob-task-card-agent-action").map((el) => `${text(el)}${dimmed(el)}`),
    };
  }
  return {
    status: one("status"),
    rows: find(root, "bob-task-card-agent-row").map((el) => text(el)),
    selected: text(find(root, "bob-task-card-agent-row").find((el) => el.classes.includes("is-selected"))),
    options: find(root, "bob-task-card-agent-option").map((el) => text(el)),
    writes: one("writes-body"),
    destination: one("destination"),
    state: one("state"),
    message: one("message"),
    footer: find(root, "bob-task-card-agent-action").map((el) => `${text(el)}${dimmed(el)}`),
  };
}

const deferred = () => {
  const result = {};
  result.promise = new Promise((resolve, reject) => Object.assign(result, { resolve, reject }));
  return result;
};

module.exports = {
  ARMED, CONFIG, MACHINES, NOW, PLAIN, ago, agentLink, agentNote, createAgents, deferred, fence, find, helpers, linked, notices, openAgent, openCard, openedModals,
  previewReport, refuse, row, screen, settle, text,
};
