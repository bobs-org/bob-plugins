// Agent instructions on Area and Project notes: the card chip, the optional
// settings row, the sentence-friendly List stage, and the YAML route for a
// value Bob cannot read.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin { constructor(app) { this.app = app; } }
let yamlValue = {};
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Notice: class {}, Platform: { isDesktopApp: true },
    Plugin: TestPlugin, normalizePath: (value) => value,
    parseYaml: () => { if (yamlValue instanceof Error) throw yamlValue; return yamlValue; },
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return {
    EditorView: { updateListener: { of: (listener) => ({ listener }) } }, keymap: { of: (value) => value },
  };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const H = LedgerToolsPlugin.helpers;

const KEY = "agent_instructions";
const ROW = `setting::${KEY}`;
const EXPLORE = "Make sure you explore the sase, bob-cli, and sase-bob repos before deciding on your plan.";
const BASE = {
  area: ["summary", "parent", "color", "task_type", "clock", "ready_cap", "task_refresh", "project_name_aliases"],
  project: ["parent", "color", "task_type", "clock", "root", "ready_cap", "task_refresh", "project_name_aliases"],
};

function setting(id, overrides = {}) {
  return {
    id, label: id, keys: H.PROPERTY_EDITOR_SETTING_KEYS[id], stage: "list", declared: false, value: null,
    effective: { value: null, source: "none", label: "not set" }, help: `${id} help`, disabled: false, ...overrides,
  };
}

function report(options = {}) {
  const kind = options.kind || "area";
  const declared = Object.hasOwn(options, "value");
  const settings = BASE[kind].map((id) => setting(id));
  if (options.row !== false) {
    settings.push(setting(KEY, {
      label: "Agent instructions", declared, value: declared ? options.value : null,
      effective: { value: options.effective ?? null, source: declared ? "self" : "none", label: declared ? "set on this note" : "not set" },
      ...(options.issues ? { issues: options.issues } : {}),
    }));
  }
  return {
    schema_version: 1, ok: true, path: "dev.md", note_kind: kind,
    capabilities: ["props_v1", "props_contract_v1"], fingerprint: "sha256:before",
    frontmatter: { state: "ok", start_line: 1, end_line: 9 },
    properties: [
      { key: "type", line: 2, end_line: 2, value: kind, kind: "text", role: "identity", owner: null, duplicate: false, opaque: false },
      ...(declared ? [{
        key: KEY, line: 3, end_line: 4, value: options.value, kind: options.opaque ? "opaque" : "list", role: "loose",
        owner: "props", duplicate: false, opaque: options.opaque === true, ...(options.diagnostic ? { diagnostic: options.diagnostic } : {}),
      }] : []),
    ],
    contract: { kind, settings, ...(kind === "project" ? { prj: { line: null, criterion: null, scheduled: null, depends_on: [], blocks: [] } } : {}) },
    ...(options.warnings ? { warnings: options.warnings } : {}),
  };
}

function modalFor(show, app = {}) {
  const modal = new H.PropertyEditorModal(app, { filePath: show.path, report: show });
  modal.paintPropertyEditor = () => {};
  const drafts = [];
  modal.drafts = drafts;
  modal.editorEnsureSession = () => ({ setDraft: (ops) => { drafts.push(ops); }, getState: () => ({}) });
  return modal;
}

function openList(show, app) {
  const modal = modalFor(show, app);
  const opened = modal.propertyEditorResolveSettingStage(H.propertyEditorSettingsFindEntry(modal, ROW));
  assert.equal(opened.ok, true, opened.message);
  return modal;
}

function note(body, kind = "area") {
  return `---\ntype: "[[${kind}]]"\n${body}\n---\n# Dev\n\n- [ ] #task #prj goal ^prj\n`;
}

function chip(body, value, options = {}) {
  yamlValue = value instanceof Error ? value : { type: "[[area]]", [KEY]: value };
  const kind = options.kind || "area";
  const card = H.homeCardModel({
    path: "dev.md", frontmatter: { type: `[[${kind}]]` }, clock: new Date(2026, 10, 22),
    sourceText: options.source || note(body, kind),
  });
  return { card, chip: card.chips.find((item) => item.key === KEY) || null };
}

test("the chip counts instructions, lists them in its tooltip, comes last, and opens the setting", () => {
  const one = chip(`${KEY}:\n  - "Make sure you explore the sase, bob-cli, and sase-bob repos before deciding on your\n    plan."`, [EXPLORE]);
  assert.equal(one.chip.text, "1 agent instruction");
  assert.equal(one.chip.tooltip, EXPLORE);
  assert.equal(one.chip.warning, false);
  assert.equal(one.card.where[KEY], "chip");
  assert.equal(H.propertyEditorSettingIdForKey(one.chip.settingKey), KEY);

  const two = chip(`task_refresh: 3\n${KEY}:\n  - One, two.\n  # a note\n  - 'Run #plan'  # quoted`, ["One, two.", "Run #plan"]);
  assert.equal(two.chip.text, "2 agent instructions");
  assert.equal(two.chip.tooltip, "• One, two.\n• Run #plan");
  assert.equal(two.card.chips.at(-1).key, KEY);

  assert.equal(chip(`${KEY}: Explore first, then plan.`, "Explore first, then plan.").chip.text, "1 agent instruction");
});

test("the chip stays away for empty and unreadable values", () => {
  const hidden = [
    ["empty key", `${KEY}:`, null],
    ["empty list", `${KEY}: []`, []],
    ["blank items", `${KEY}:\n  - ""\n  -`, ["", null]],
    ["mapping", `${KEY}:\n  - Note: explore`, [{ Note: "explore" }]],
    ["number", `${KEY}:\n  - 5`, [5]],
    ["boolean", `${KEY}: true`, true],
    ["nested list", `${KEY}:\n  - [a]`, [["a"]]],
    ["line break", `${KEY}:\n  - |\n    one\n    two`, ["one\ntwo\n"]],
    ["dropped comment", `${KEY}:\n  - Run #plan first`, ["Run"]],
    ["dropped comment in a scalar", `${KEY}: Run #plan first`, "Run"],
    ["dropped comment on a wrapped line", `${KEY}:\n  - Run the\n    tests #now`, ["Run the tests"]],
    ["dropped comment at column zero", `${KEY}:\n- Run #plan first`, ["Run"]],
    ["item lost to a comment", `${KEY}:\n  - "ok"\n  - #plan first`, ["ok", null]],
    ["dropped comment in a flow list", `${KEY}: ["ok",\n  Run #plan\n  ]`, ["ok", "Run"]],
    ["anchor", `${KEY}:\n  - &a "x"`, ["x"]],
    ["anchored list", `${KEY}: &a\n  - "x"`, ["x"]],
    ["alias", `${KEY}: *a`, "x"],
    ["duplicate key", `${KEY}: a\n${KEY}: b`, "b"],
    ["broken YAML", `${KEY}: "a`, new Error("bad yaml")],
  ];
  for (const [name, body, value] of hidden) assert.equal(chip(body, value).chip, null, name);
});

test("harmless comments and hashes never hide the chip", () => {
  const shown = [
    ["comment beside the key", `${KEY}: # who reads this\n  - "a"`, ["a"]],
    ["comment between plain items", `${KEY}:\n  - Run tests\n# note\n  - Then stop`, ["Run tests", "Then stop"]],
    ["hash in quotes", `${KEY}:\n  - "Run #plan first"`, ["Run #plan first"]],
    ["hash after an escaped quote", `${KEY}:\n  - "say \\" #x"`, ["say \" #x"]],
    ["doubled single quote", `${KEY}:\n  - 'it''s #x'`, ["it's #x"]],
    ["hash inside a word", `${KEY}:\n  - see a.md#top`, ["see a.md#top"]],
    ["hash in a folded block", `${KEY}:\n  - >\n    Run #plan\n    first`, ["Run #plan first\n"]],
    ["quoted flow list", `${KEY}: ["a, b", "c"] # two`, ["a, b", "c"]],
    ["comment on the next key", `${KEY}:\n  - a\ncolor: blue # sky`, ["a"]],
  ];
  for (const [name, body, value] of shown) assert.ok(chip(body, value).chip, name);
});

test("a closed project and a note without the key show no chip", () => {
  const source = note(`${KEY}: a`, "project");
  assert.ok(chip("", "a", { kind: "project", source }).chip);
  assert.equal(chip("", "a", { kind: "project", source: source.replace("- [ ]", "- [x]") }).chip, null);
  assert.equal(chip("color: blue", undefined).chip, null);
});

test("area and project contracts work with or without the new last row and nothing else", () => {
  for (const kind of ["area", "project"]) {
    const older = report({ kind, row: false });
    const newer = report({ kind });
    assert.equal(H.propertyEditorSettingsSupported(older), true, `${kind} older bob`);
    assert.equal(H.propertyEditorSettingsSupported(newer), true, `${kind} newer bob`);
    const ids = H.propertyEditorSettingsAllEntries(modalFor(newer)).filter((entry) => entry.entryType === "setting");
    assert.equal(ids.at(-1).id, ROW);

    const broken = (change) => { const show = report({ kind }); change(show.contract.settings); return H.propertyEditorSettingsSupported(show); };
    assert.equal(broken((rows) => rows.unshift(rows.pop())), false, "the row is last");
    assert.equal(broken((rows) => rows.push(rows.at(-1))), false, "no repeated row");
    assert.equal(broken((rows) => rows.push(setting("title"))), false, "no unknown extra row");
    assert.equal(broken((rows) => { rows[rows.length - 1] = setting("title"); }), false, "no other last row");
    assert.equal(broken((rows) => rows.splice(0, 1)), false, "no missing earlier row");
    assert.equal(broken((rows) => { rows.at(-1).keys = ["sase_instructions"]; }), false, "the exact key");
    assert.match(H.propertyEditorSettingsFallbackHint({ ...older, contract: { ...older.contract, settings: older.contract.settings.slice(1) } }), /Update bob/);
  }
  const prose = { kind: "prose", settings: ["title", "summary", "parent", "section_numbers", KEY].map((id) => setting(id)) };
  assert.equal(H.propertyEditorSettingsContractShape(prose, "prose"), false);
});

test("the list stage keeps sentences whole, offers no suggestions, and folds line breaks", () => {
  const app = {
    vault: { getMarkdownFiles: () => [{ path: "other.md" }] },
    metadataCache: { getFileCache: () => ({ frontmatter: { [KEY]: ["Someone else's rule."] } }) },
  };
  const modal = openList(report({ value: [EXPLORE] }), app);
  assert.equal(modal.stage.settingStage, "list");
  assert.deepEqual(modal.stage.items, [EXPLORE]);
  assert.deepEqual(modal.propertyEditorStageView().suggestions, []);
  assert.equal(modal.propertyEditorStageView().helpNote, `${KEY} help`);
  assert.equal(modal.propertyEditorBuildCurrentStage().changed, false);

  modal.propertyEditorStageAddItem("Run the tests, then\n  the linter, then stop.");
  assert.deepEqual(modal.stage.items, [EXPLORE, "Run the tests, then the linter, then stop."]);
  assert.deepEqual(modal.drafts.at(-1), [{ op: "setting.set", setting: KEY, value: [EXPLORE, "Run the tests, then the linter, then stop."] }]);

  modal.stage.itemDraft = "  One more, please.  ";
  assert.equal(modal.propertyEditorBuildCurrentStage().ops[0].value.at(-1), "One more, please.");
});

test("a single string opens as one item, blanks are ignored, and removing everything clears the key", () => {
  const single = openList(report({ value: "Explore first, then plan." }));
  assert.deepEqual(single.stage.items, ["Explore first, then plan."]);
  assert.equal(single.propertyEditorBuildCurrentStage().changed, false, "opening never rewrites the string");
  single.propertyEditorStageRemoveItem(0);
  assert.deepEqual(single.propertyEditorBuildCurrentStage().ops, [{ op: "setting.clear", setting: KEY }]);

  for (const value of [null, "", [], ["", null]]) {
    const blank = openList(report({ value }));
    assert.deepEqual(blank.stage.items, []);
    assert.equal(blank.propertyEditorBuildCurrentStage().changed, false);
  }
  const ghost = openList(report({ effective: ["From the parent."] }));
  assert.deepEqual(ghost.stage.items, [], "a new list never copies an inherited instruction");
});

test("several instructions stay separable in the row", () => {
  const show = report({ value: ["Check a, b.", "Then c."] });
  const entry = H.propertyEditorSettingsFindEntry(modalFor(show), ROW);
  assert.match(entry.row.value, /“Check a, b\.” “Then c\.”/);
});

test("an unreadable value shows Bob's message on the YAML stage instead of a lossy list", async () => {
  const message = "agent_instructions on dev cannot be read: ` #plan first` is a comment";
  const cases = [
    { value: ["Run"], issues: [{ code: "comment_dropped", severity: "error", line: 4, message }] },
    { value: ["Run"], issues: [{ code: "agent_instructions_comment_dropped", severity: "warning", message }] },
    { value: ["Run"], warnings: [{ code: "comment_dropped", key: KEY, message }] },
    { value: null, opaque: true, diagnostic: message },
  ];
  for (const options of cases) {
    const show = report(options);
    const modal = modalFor(show);
    const asked = [];
    modal.propertyEditorStartYamlStage = async function start(entry) {
      asked.push(entry);
      this.stage = { id: 1, rowId: entry.id, key: entry.row.key, kind: "yaml", yaml: true, value: "x", items: [], diagnostic: null };
      return true;
    };
    const entry = H.propertyEditorSettingsFindEntry(modal, ROW);
    assert.deepEqual(modal.propertyEditorResolveSettingStage(entry), { ok: false, message });
    await modal.propertyEditorActivate(entry);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].row.key, KEY);
    assert.equal(asked[0].yamlOrdinal, 0);
    assert.equal(modal.stage.diagnostic, message);
    assert.equal(modal.announce, message);
    assert.equal(modal.propertyEditorStageFindRow().id, ROW, "the YAML stage stays on the settings row");
    assert.ok(modal.propertyEditorStageView(), "the YAML stage can paint");
  }

  const shape = report({ value: [{ Note: "explore" }] });
  assert.match(H.propertyEditorInstructionsProblem(modalFor(shape), H.propertyEditorSettingsFindEntry(modalFor(shape), ROW)), /must be text or a list/);
  const long = report({ value: ["ok"], issues: [{ code: "agent_instructions_long", severity: "warning", message: "Long." }] });
  assert.equal(openList(long).stage.settingStage, "list", "a length warning never blocks the list");
});

test("the YAML stage reads the source row behind the settings row and writes one guarded op", async () => {
  const source = `---\ntype: area\n${KEY}:\n  - Run #plan first\n---\n# Dev\n`;
  yamlValue = { type: "area", [KEY]: ["Run"] };
  const show = report({ value: ["Run"], issues: [{ code: "comment_dropped", severity: "error", message: "Quote it." }] });
  show.frontmatter.end_line = 5;
  const app = { vault: { adapter: { read: async () => source }, getAbstractFileByPath: (path) => ({ path }), read: async () => source, cachedRead: async () => source } };
  const modal = modalFor(show, app);
  modal.propertyPlugin = { app, apiPropertyShow: async () => ({ ok: true, report: show }) };
  await modal.propertyEditorActivate(H.propertyEditorSettingsFindEntry(modal, ROW));
  assert.ok(modal.stage, modal.refusal && modal.refusal.message);
  assert.equal(modal.stage.yaml, true);
  assert.match(modal.stage.value, /Run #plan first/, "the dropped words are still there");
  assert.equal(modal.stage.diagnostic, "Quote it.");
  modal.stage.value = "- \"Run #plan first\"";
  assert.deepEqual(modal.propertyEditorBuildCurrentStage().ops, [{ op: "prop.set_yaml", key: KEY, yaml: "- \"Run #plan first\"" }]);
});

test("a failed YAML read still leads with Bob's message", async () => {
  const show = report({ value: ["Run"], issues: [{ code: "comment_dropped", severity: "error", message: "Quote it." }] });
  const modal = modalFor(show);
  modal.propertyEditorStartYamlStage = async function refuse() { this.refusal = { message: "Note source is unavailable." }; return false; };
  await modal.propertyEditorActivate(H.propertyEditorSettingsFindEntry(modal, ROW));
  assert.equal(modal.stage, null);
  assert.equal(modal.refusal.message, "Quote it.");
  assert.match(modal.refusal.hint, /Note source is unavailable/);
});

test("a chip lands on the settings row, or on the plain property with an older bob", () => {
  const focus = (show) => {
    const modal = modalFor(show);
    modal.requestedSetting = KEY;
    modal.propertyEditorSettingFocusDone = false;
    H.propertyEditorSettingsConsumeFocus(modal);
    return modal.selectedId;
  };
  assert.equal(focus(report({ value: ["a"] })), ROW);
  const older = report({ value: ["a"], row: false });
  assert.equal(focus(older), H.propertyEditorRowId(older.properties[1], 1));
});

test("contract findings about the value open its setting from the card", () => {
  for (const code of ["not_text", "multiline", "comment_dropped", "unreadable", "agent_instructions_long"]) {
    assert.equal(H.homeCardContractSetting(code), KEY, code);
  }
  assert.equal(H.homeCardContractSetting("area_summary_multiline"), "summary");
});

function fakeDom() {
  class Element {
    constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.children = []; this.attrs = new Map(); this.parentNode = null; this.style = {}; this.listeners = {}; this._text = ""; }
    get className() { return this.attrs.get("class") || ""; }
    set className(value) { this.attrs.set("class", String(value)); }
    get classList() {
      const el = this;
      return { add: (...names) => { el.className = [...new Set([...el.className.split(" "), ...names])].filter(Boolean).join(" "); }, contains: (name) => el.className.split(" ").includes(name) };
    }
    setAttribute(name, value) { this.attrs.set(name, String(value)); }
    getAttribute(name) { return this.attrs.get(name) ?? null; }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    appendChild(node) { return this.insertBefore(node, null); }
    insertBefore(node, anchor) {
      if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
      const index = anchor ? this.children.indexOf(anchor) : this.children.length;
      this.children.splice(index, 0, node); node.parentNode = this; return node;
    }
    set textContent(value) { this._text = String(value); }
    get textContent() { return this._text || this.children.map((child) => child.textContent).join(""); }
  }
  return { createElement(tag) { return new Element(tag, this); } };
}

test("the stage paints a wrapping field and full-width items, and other lists keep theirs", () => {
  const doc = fakeDom();
  const modal = openList(report({ value: [EXPLORE] }));
  const paint = () => H.propertyEditorPaintStage(doc, doc.createElement("div"), modal.propertyEditorStageView(), modal);
  const first = paint();
  assert.equal(first.input.tagName, "textarea");
  assert.ok(first.input.classList.contains("bob-soft-line"));
  assert.ok(first.panel.classList.contains("is-instructions"));
  assert.match(first.panel.textContent, new RegExp(EXPLORE.slice(0, 40)));

  first.input.value = "one\ntwo";
  first.input.listeners.input();
  assert.equal(first.input.value, "one two");
  assert.match(modal.propertyEditorStageView().helpNote, /Line breaks became spaces/);
  modal.stage.itemDraft = first.input.value;
  const again = H.propertyEditorPaintStage(doc, doc.createElement("div"), { ...modal.propertyEditorStageView(), keptInput: first.input }, modal);
  assert.equal(again.input, first.input, "a repaint keeps the focused field");
  assert.equal(again.input.value, "one two");

  const names = modalFor(report());
  names.propertyEditorResolveSettingStage(H.propertyEditorSettingsFindEntry(names, "setting::project_name_aliases"));
  assert.equal(H.propertyEditorPaintStage(doc, doc.createElement("div"), names.propertyEditorStageView(), names).input.tagName, "input");
});
