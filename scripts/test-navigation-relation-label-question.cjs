// The relation-label stage with sentences (`docs/task-relations.md` §16,
// RV11): two-line rows, the naming question, its ways past, badge hover, the
// manager's Describe action, and the rename preview's note. The label rules
// are Ledger Tools' own, so both plugins are held to the same standing.
"use strict";
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ElementStub, ModalStub, click, flushDeferred } = require("./modal-harness.cjs");

const notices = [];
const platform = { isDesktopApp: true };
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      ItemView: EmptyClass, MarkdownView: EmptyClass, MarkdownRenderChild: EmptyClass, Menu: EmptyClass,
      Modal: class extends ModalStub {}, Plugin: EmptyClass, PluginSettingTab: EmptyClass,
      Setting: EmptyClass, TFile: EmptyClass, TFolder: EmptyClass,
      Notice: class { constructor(message) { notices.push(String(message)); } },
      Platform: platform,
      normalizePath: (value) => String(value || ""),
      parseYaml: () => ({}),
      setIcon() {},
    };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class {}, WidgetType: class {}, Decoration: {}, ViewPlugin: { fromClass: () => ({}) } };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const { helpers } = require("../plugins/bob-navigation-hotkeys/main.js");
const Ledger = require("../plugins/bob-ledger-tools/main.js");
const ledger = Ledger.helpers;
const { words } = require("../plugins/bob-navigation-hotkeys/scripts/fixtures/close_after/vectors.json");
Module._load = originalLoad;
global.window = global.window || {};
global.window.setTimeout = (callback) => callback();

const SENTENCES = {
  "duplicate of": "The same work written down twice; the other task is the one to keep.",
  "superseded by": "The other task replaces it: same goal, different approach.",
};
const LINKS = { "duplicate of": 8, "superseded by": 40, "inspired by": 3 };
const policy = (...keys) => ({ keys, labels: Object.fromEntries(keys.map((key) => [key, key])), moving: [] });
const CONFIG = {
  cancel: policy("duplicate of", "superseded by", "obsoleted by"),
  complete: policy(), successor: policy(), merge: policy(), warnings: [],
};

// `api.relationLabels` over Ledger Tools' own rules and an in-memory journal.
function labelsApi({ sentences = SENTENCES, hidden = [], describe, ...rest } = {}) {
  const calls = [];
  const prefs = Object.create(null);
  for (const [name, description] of Object.entries(sentences)) prefs[name] = { hidden: null, description, name };
  for (const name of hidden) prefs[name] = { ...(prefs[name] || { description: null, name }), hidden: true };
  const edges = Object.entries(LINKS).flatMap(([label, count]) =>
    Array.from({ length: count }, (_unused, line) => ({ label, source: { path: "Tasks.md" }, relationLine: line })));
  const rows = (query, options) => ledger.relationLabelApiRows(edges, prefs, query, options);
  const api = {
    version: 1,
    rows,
    hiddenCount: () => rows("", { hidden: "only" }).length,
    standing: (label, { effects }) => {
      calls.push(["standing", label, [...effects]]);
      return ledger.relationLabelStanding(label, { prefs, effects, links: (key) => LINKS[key] || 0 });
    },
    closest: (label) => ledger.relationLabelClosest(label, ledger.relationLabelCatalogRows(edges, prefs)),
    meaning: (label) => (prefs[label] && prefs[label].description) || null,
    describe: async (label, text, options) => {
      calls.push(["describe", label, text, options]);
      const result = describe ? await describe(label, text) : { ok: true, report: {} };
      if (result.ok) prefs[label] = { hidden: null, description: text, name: label };
      return result;
    },
    hide: async (label, options) => { calls.push(["hide", label, options]); return { ok: true }; },
    unhide: async () => ({ ok: true }),
    ...rest,
  };
  return { api, calls, writes: () => calls.filter(([kind]) => kind !== "standing") };
}

const NOTES = {
  "Tasks.md": [
    "- [ ] #task Fix the trip ^fix",
    "- [ ] #task Book the trip ^book",
    "- [ ] #task Plan the trip ^plan",
    "- [ ] #task Pack for the trip",
  ].join("\n"),
};
const lines = NOTES["Tasks.md"].split("\n");
const taskAt = (line) => ({
  path: "Tasks.md", line, rawLine: lines[line],
  blockId: (/\^(\S+)$/.exec(lines[line]) || [])[1] || null,
  displayText: lines[line].replace(/^- \[ \] #task /u, "").replace(/ \^\S+$/u, ""),
});

function openStage(ledgerApi, { sources = [0], targets = [2], mode = "add", from = false, closeAfter, config = CONFIG } = {}) {
  notices.length = 0;
  const edits = [];
  const app = { plugins: { plugins: { "bob-ledger-tools": { api: { relationLabels: ledgerApi, closeAfter } } } } };
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  const modal = new ModalStub(app);
  Object.assign(picker, {
    app, containerEl: modal.containerEl, modalEl: modal.modalEl, contentEl: modal.contentEl,
    plugin: {
      app,
      loadRelationsCloseLabels: () => config,
      loadRelationsCancelLabels: () => CONFIG.cancel,
      readDependencyVaultFileList: () => [{ path: "Tasks.md" }],
      prepareDependencyTargetNote: async () => ({ ok: true }),
      applyRelationEdit: async (edit) => { edits.push(edit); return { ok: true, notice: "🪢 Linked" }; },
    },
    filePath: "Tasks.md", cursor: { line: sources[0] },
    getEditorContent: () => NOTES["Tasks.md"],
    readVaultStageFiles: async () => new Map(Object.entries(NOTES)),
    pickerOpen: true, opening: false, selectedIndex: 0, items: [], visibleItems: [],
    markedLines: new Set(), taskItemsByLine: new Map(), hasTaskCard: true, taskSession: null,
    relationStage: true, relationStageDirection: from ? "from" : "to",
    vaultStage: { sources: sources.map(taskAt), files: new Map(Object.entries(NOTES)) },
    clearPendingBatch() {},
    close() { this.pickerOpen = false; },
  });
  picker.stage = "value";
  helpers.FilteredPickerModal.prototype.onOpen.call(picker);
  picker.showRelationLabelStage(targets.map(taskAt), { mode });
  return { picker, edits };
}

const settle = async () => { for (let turn = 0; turn < 6; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

function type(picker, text) {
  picker.inputEl.value = text;
  picker.inputEl.listeners.input({ target: picker.inputEl });
}

async function press(picker, key, modifiers = {}) {
  const event = {
    key, target: picker.inputEl, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
  };
  // Obsidian gives Escape to the modal's own scope before the field sees it.
  if (key === "Escape") picker.onEscapeKey(event);
  else picker.handleKeydown(event);
  flushDeferred();
  await settle();
  return event;
}

const walk = (el) => [el, ...el.children.flatMap(walk)];
const textOf = (el) => walk(el).map((node) => node.textContent).join("");
const byClass = (el, name) => walk(el).filter((node) => node.classes.includes(name));
const one = (el, name) => {
  const found = byClass(el, name);
  assert.equal(found.length, 1, `${name}: ${found.length}`);
  return found[0];
};
const rowOf = (picker, label) => picker.resultsEl.children.find((row) =>
  byClass(row, "bob-cnp-relation-label-name").some((name) => textOf(name) === label));
const lineTwo = (picker, label) => one(rowOf(picker, label), "bob-cnp-relation-label-meaning");
const footer = (picker) => picker.footerHints.map((hint) => `${hint.keys.join(" ")} ${hint.label}`);

async function ask(picker, label) {
  type(picker, label);
  await press(picker, "Enter");
  assert.equal(picker.stage, "relation-label-question");
}

test("a row holds the label's facts on line one and its sentence on line two", () => {
  const { picker } = openStage(labelsApi().api);
  const row = rowOf(picker, "duplicate of");
  assert.equal(textOf(one(row, "bob-cnp-relation-label-inverse")), "⇄ duplicated by");
  assert.deepEqual(one(row, "bob-cnp-relation-label-facts").children.map((el) => el.textContent), ["8 links", "⊘ cancels"]);
  const meaning = lineTwo(picker, "duplicate of");
  assert.equal(meaning.textContent, SENTENCES["duplicate of"]);
  assert.equal(meaning.getAttribute("title"), SENTENCES["duplicate of"], "a cut sentence is whole on hover");
  // Known labels without a sentence say so, configured and unused ones too.
  for (const label of ["inspired by", "obsoleted by"]) {
    assert.equal(lineTwo(picker, label).textContent, "No description yet", label);
    assert.ok(lineTwo(picker, label).classes.includes("is-missing"));
  }
  assert.equal(textOf(one(rowOf(picker, "obsoleted by"), "bob-cnp-relation-label-inverse")), "⇄ obsoletes");
  assert.deepEqual(byClass(picker.resultsEl, "bob-cnp-kbd").map(textOf), ["⇥"], "one row wears the Tab keycap");
  assert.equal(byClass(rowOf(picker, "superseded by"), "bob-cnp-kbd").length, 1);
});

const afterConfig = { ...CONFIG, closeAfter: policy(words.label, "finished with") };

test("close-after rows use bob's link dry run in either direction, without a close gesture", async () => {
  for (const [message, from] of [[words.before, false], [words.replaced, true], [words.already_closed, false]]) {
    const calls = [];
    const plugin = new Ledger();
    plugin.taskRelateSpawn = async (args) => {
      calls.push(args);
      return { ok: true, report: { relation_updates: [{ close_after_message: message }] } };
    };
    const { picker, edits } = openStage(labelsApi().api, {
      from, closeAfter: plugin.closeAfterApi(), config: afterConfig,
    });
    const row = rowOf(picker, words.label);
    assert.equal(textOf(one(row, "bob-cnp-relation-close-after-meta")), words.badge);
    assert.equal(textOf(one(row, "bob-cnp-relation-label-inverse")), "⇄ " + words.inverse);
    assert.equal(lineTwo(picker, words.label).textContent, "No description yet");
    assert.equal(calls.length, 0, "a visible but unselected label spawns nothing");
    type(picker, words.label);
    picker.renderResults();
    await settle();
    assert.deepEqual(calls, [[
      "task", "relate", "--dry-run", "-f", "json", "-l", words.label, "-t",
      from ? "Tasks:fix" : "Tasks:plan", from ? "Tasks:plan" : "Tasks:fix",
    ]]);
    assert.equal(textOf(picker.consequenceStripEl), message);
    assert.equal(one(picker.consequenceStripEl, "bob-cnp-consequence-strip-text").getAttribute("title"), message);
    assert.equal(footer(picker).some((hint) => /complete|confirm/.test(hint)), false);
    await press(picker, "Enter");
    assert.equal(edits.length, 1);
  }
});

test("an open end without a block ID gets bob's completion sentence without minting an ID", async () => {
  for (const from of [false, true]) {
    const plugin = new Ledger();
    const calls = [];
    const message = from ? "✓ Completes “Fix the trip” when “Pack for the trip” is done"
      : "✓ Completes “Pack for the trip” when “Fix the trip” is done";
    plugin.taskRelateSpawn = async (args, { decode }) => {
      calls.push(args);
      return decode(JSON.stringify({
        ok: true, schema_version: 1, context: "relation_label", candidates: [],
        relation_close_after: { message },
      }));
    };
    const { picker, edits } = openStage(labelsApi().api, {
      sources: [3], targets: [0], from, config: afterConfig, closeAfter: plugin.closeAfterApi(),
    });
    type(picker, words.label);
    await settle();
    assert.equal(textOf(picker.consequenceStripEl), message);
    const draft = `Pack for the trip ${from ? "~~" : "~"}"Tasks":fix|"closed after`;
    assert.deepEqual(calls, [["capture-complete", "-c", String(Buffer.byteLength(draft)), "-f", "json", "--", draft]]);
    assert.equal(edits.length, 0);
  }
});

test("hidden labels keep their badge, and late and unavailable previews cannot mislabel a row", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { picker } = openStage(labelsApi({ hidden: [words.label] }).api, {
    config: afterConfig, closeAfter: { linkMessage: () => promise },
  });
  assert.equal(rowOf(picker, words.label), undefined);
  type(picker, words.label);
  assert.equal(textOf(one(rowOf(picker, words.label), "bob-cnp-relation-close-after-meta")), words.badge);
  type(picker, "inspired by");
  const next = textOf(picker.consequenceStripEl);
  resolve(words.before);
  await settle();
  assert.equal(textOf(picker.consequenceStripEl), next);

  const old = openStage(labelsApi().api, { config: afterConfig });
  type(old.picker, "finished with");
  assert.equal(textOf(old.picker.consequenceStripEl), words.badge);
  await press(old.picker, "Enter");
  assert.equal(old.edits.length, 1, "older Ledger Tools does not prevent linking");
  const off = openStage(labelsApi().api);
  type(off.picker, words.label);
  assert.equal(byClass(off.picker.resultsEl, "bob-cnp-relation-close-after-meta").length, 0);
});

test("temporary states take over line two, and a row never changes height", async () => {
  const { picker } = openStage(labelsApi({ hidden: ["inspired by"] }).api);
  const count = () => picker.resultsEl.children
    .filter((row) => !row.classes.includes("is-relation-label-heading"))
    .map((row) => one(row, "bob-cnp-row-text").children.length);
  assert.ok(count().every((height) => height === 2));

  type(picker, "duplicate of");
  await press(picker, "d", { ctrlKey: true });
  assert.match(lineTwo(picker, "duplicate of").textContent, /^⚠ Capturing also hides “duplicate of” \(8 links\)/);
  type(picker, "builds on");
  assert.equal(lineTwo(picker, "builds on").textContent, "New label · ↵ asks what it means");
  await press(picker, "|");
  assert.equal(lineTwo(picker, "builds on").textContent, "◌ one-off · will stay hidden");

  type(picker, "");
  await press(picker, "h", { ctrlKey: true });
  const hidden = rowOf(picker, "inspired by");
  assert.equal(one(hidden, "bob-cnp-relation-label-facts").children[0].textContent, "◌ hidden");
  assert.equal(lineTwo(picker, "inspired by").textContent, "hidden everywhere · ⌃D unhide");
  picker.selectedIndex = picker.visibleItems.findIndex((row) => row.label === "superseded by");
  await press(picker, "d", { ctrlKey: true });
  assert.equal(lineTwo(picker, "superseded by").textContent, "hidden everywhere · ⌃D undo");
  assert.ok(count().every((height) => height === 2));
});

test("search matches names only, so a sentence never puts a label under Tab", () => {
  const { picker } = openStage(labelsApi().api);
  type(picker, "approach");
  assert.deepEqual(picker.visibleItems.map((row) => row.label), ["approach"]);
});

test("Return on a new label asks once, saves the sentence, then links", async () => {
  const { api, calls, writes } = labelsApi();
  const { picker, edits } = openStage(api);
  await ask(picker, "builds on");
  assert.deepEqual(edits, []);
  assert.deepEqual(calls.at(-1), ["standing", "builds on", CONFIG.cancel.keys], "configured effects make a label known");
  assert.equal(picker.titleEl.textContent, "What does it mean when one task “builds on” another?");
  assert.equal(picker.subtitleEl.textContent, "Fix the trip — builds on → Plan the trip");
  assert.equal(picker.inputEl.value, "");
  assert.equal(textOf(one(picker.resultsEl, "bob-cnp-relation-label-help")),
    "“It” is the task that holds the link. Call the other one “the other task”.");
  assert.deepEqual(footer(picker), ["↵ save and link", "⌃D use once, no description", "esc back"]);

  // The keys that flip or toggle in the label list only type here.
  for (const key of ["~", "=", "|", "h", "Backspace"]) {
    assert.equal((await press(picker, key)).defaultPrevented, undefined, key);
  }
  assert.equal(picker.stage, "relation-label-question");

  type(picker, "  It starts from   the other task's result. ");
  assert.equal(picker.relationLabelCounterEl.textContent, "39");
  await press(picker, "Enter");
  assert.deepEqual(writes(), [
    ["describe", "builds on", "It starts from the other task's result.", { via: "bob-navigation-hotkeys" }],
  ]);
  assert.deepEqual(edits.map((edit) => edit.add.map((row) => [row.blockId, row.label])), [[["plan", "builds on"]]]);
  assert.equal(picker.pickerOpen, false);
  assert.equal(byClass(picker.contentEl, "bob-cnp-relation-label-counter").length, 0);
});

test("relabels and several targets ask the same single question", async () => {
  const { api, writes } = labelsApi();
  const { picker, edits } = openStage(api, { targets: [1, 2], mode: "relabel" });
  await ask(picker, "builds on");
  assert.equal(footer(picker)[0], "↵ save and relabel");
  type(picker, "It starts from the other task's result.");
  await press(picker, "Enter");
  assert.equal(writes().length, 1);
  assert.deepEqual(edits.map((edit) => edit.relabel.map((row) => row.label)), [["builds on", "builds on"]]);
});

test("familiar labels never see the question", async () => {
  for (const label of ["superseded by", "inspired by", "obsoleted by"]) {
    const { api, writes } = labelsApi();
    const { picker, edits } = openStage(api);
    type(picker, label);
    await press(picker, "Enter");
    assert.deepEqual([edits.length, writes().length, picker.pickerOpen], [1, 0, false], label);
  }
  // Missing evidence never blocks a link, and neither does an older provider.
  for (const extra of [{ standing: () => null }, { standing: undefined }]) {
    const { picker, edits } = openStage(labelsApi(extra).api);
    type(picker, "builds on");
    await press(picker, "Enter");
    assert.equal(edits.length, 1);
    assert.deepEqual(notices, ["🪢 Linked"]);
  }
});

test("an empty or long sentence stays put, and the counter warns", async () => {
  const { api, writes } = labelsApi();
  const { picker, edits } = openStage(api);
  await ask(picker, "builds on");
  await press(picker, "Enter");
  assert.equal(textOf(one(picker.resultsEl, "bob-cnp-relation-label-error")),
    "Write one sentence, or press ⌃D to use it once");
  type(picker, "x".repeat(100));
  assert.equal(byClass(picker.resultsEl, "bob-cnp-relation-label-error").length, 0, "typing clears the message");
  assert.equal(picker.relationLabelCounterEl.className, "bob-cnp-relation-label-counter");
  type(picker, "x".repeat(101));
  assert.ok(picker.relationLabelCounterEl.classes.includes("is-long"));
  type(picker, "é".repeat(141));
  assert.ok(picker.relationLabelCounterEl.classes.includes("is-over"));
  assert.equal(footer(picker)[0], "↵ too long");
  await press(picker, "Enter");
  assert.equal(picker.stage, "relation-label-question");
  assert.deepEqual([edits.length, writes().length], [0, 0]);
});

test("a failed save keeps the text and shows bob's message", async () => {
  let answer = { ok: false, code: "lock_busy", message: "another bob is writing; try again" };
  const { api } = labelsApi({ describe: async () => answer });
  const { picker, edits } = openStage(api);
  await ask(picker, "builds on");
  type(picker, "It starts from the other task's result.");
  await press(picker, "Enter");
  assert.equal(picker.inputEl.value, "It starts from the other task's result.");
  assert.equal(textOf(one(picker.resultsEl, "bob-cnp-relation-label-error")), "another bob is writing; try again");
  assert.equal(edits.length, 0);
  // A save that landed late answers `unchanged` to the second try.
  answer = { ok: false, code: "unchanged", message: "builds on already has that description" };
  await press(picker, "Enter");
  assert.equal(edits.length, 1);
});

test("Control-D uses the label once, even when the target still needs an ID", async () => {
  const { api, writes } = labelsApi();
  const first = openStage(api);
  await ask(first.picker, "builds on");
  await press(first.picker, "d", { ctrlKey: true });
  assert.equal(first.edits.length, 1);
  assert.deepEqual(writes(), [["hide", "builds on", { allowUnused: true }]]);

  const prompted = labelsApi();
  const { picker, edits } = openStage(prompted.api, { targets: [3] });
  picker.showBlockIdStage = () => { picker.stage = "blockid"; };
  await ask(picker, "builds on");
  await press(picker, "d", { ctrlKey: true });
  assert.deepEqual([picker.stage, edits.length, prompted.writes().length], ["blockid", 0, 0]);
  assert.equal(await picker.confirmRelationTargetBlockId({ valid: true, id: "pack" }), true);
  assert.equal(edits[0].add[0].label, "builds on");
  assert.deepEqual(prompted.writes(), [["hide", "builds on", { allowUnused: true }]]);
});

test("Escape returns to the label list with the query, and drops a save in flight", async () => {
  const { api } = labelsApi();
  const { picker } = openStage(api);
  await ask(picker, "Builds on");
  type(picker, "It starts");
  await press(picker, "Escape");
  assert.deepEqual([picker.stage, picker.inputEl.value, picker.pickerOpen], ["relation-label", "Builds on", true]);
  assert.equal(picker.titleEl.textContent, "🪢 Link with a relation");
  assert.equal(picker.inputEl.getAttribute("aria-describedby"), undefined);
  assert.equal(picker.resultsEl.getAttribute("role"), "listbox");

  let finish;
  const slow = labelsApi({ describe: () => new Promise((resolve) => { finish = resolve; }) });
  const dropped = openStage(slow.api);
  await ask(dropped.picker, "builds on");
  type(dropped.picker, "It starts from the other task's result.");
  await press(dropped.picker, "Enter");
  assert.equal(footer(dropped.picker)[0], "↵ saving…");
  assert.equal(dropped.picker.inputEl.readOnly, true);
  await press(dropped.picker, "Escape");
  finish({ ok: true, report: {} });
  await settle();
  assert.deepEqual([dropped.edits.length, dropped.picker.stage, dropped.picker.opening], [0, "relation-label", false]);
  assert.equal(dropped.picker.inputEl.readOnly, false);
});

test("the Back button drops the question, and a save in flight links nothing", async () => {
  let finish;
  const { api } = labelsApi({ describe: () => new Promise((resolve) => { finish = resolve; }) });
  const { picker, edits } = openStage(api);
  picker.showTaskCard = () => { picker.stage = "task-card"; };
  await ask(picker, "made obsolete by");
  type(picker, "Another task did this first.");
  await press(picker, "Enter");
  picker.returnToTaskCard();
  assert.equal(picker.contentEl.classes.includes("is-relation-label-question"), false);
  assert.equal(picker.inputEl.readOnly, false);
  finish({ ok: true, report: {} });
  await settle();
  assert.equal(picker.stage, "task-card");
  assert.deepEqual(edits, []);
});

test("Tab takes a close label with its effect in view; an inverse only names the gesture", async () => {
  const { api, writes } = labelsApi();
  for (const [typed, use] of [["duplicate", "press"], ["duplicte of", "click"]]) {
    const { picker, edits } = openStage(api);
    await ask(picker, typed);
    const offer = one(picker.resultsEl, "bob-cnp-relation-label-closest");
    assert.equal(textOf(offer), `Did you mean “duplicate of”?⊘ cancels⇥use it${SENTENCES["duplicate of"]}`);
    if (use === "press") await press(picker, "Tab");
    else { click(offer); await settle(); }
    assert.deepEqual(edits.map((edit) => edit.add[0].label), ["duplicate of"]);
    assert.equal(edits[0].expectedCancelEffects.sources.filter((source) => source.cancels).length, 1,
      "the ordinary close still runs");
  }
  assert.deepEqual(writes(), []);

  for (const [from, gesture] of [[false, "⇧L"], [true, "l"]]) {
    const { picker, edits } = openStage(api, { from });
    await ask(picker, "supersedes");
    assert.equal(textOf(one(picker.resultsEl, "bob-cnp-relation-label-closest")),
      `“superseded by” says this from the other task · link it with ${gesture} instead`);
    await press(picker, "Tab");
    assert.deepEqual([picker.stage, edits.length], ["relation-label-question", 0]);
  }
});

test("the question comes first, then the usual close confirmation", async () => {
  // Configured labels are Known, so only a stub can put both on one label.
  const { api, writes } = labelsApi({ sentences: {}, standing: () => "new" });
  const { picker, edits } = openStage(api, { sources: [0, 1] });
  await ask(picker, "obsoleted by");
  type(picker, "The other task made it unnecessary.");
  await press(picker, "Enter");
  assert.deepEqual([picker.stage, edits.length, writes().length], ["relation-label", 0, 1]);
  assert.equal(footer(picker)[4], "↵ again to confirm");
  await press(picker, "Enter");
  assert.deepEqual([edits.length, writes().length], [1, 1], "the second Return never asks again");
});

test("without a bob that can save, the link goes through and says what is missing", async () => {
  for (const code of ["unsupported", "bob-not-found"]) {
    const { api } = labelsApi({ describe: async () => ({ ok: false, code, message: "Update bob." }) });
    const { picker, edits } = openStage(api);
    await ask(picker, "builds on");
    type(picker, "It starts from the other task's result.");
    await press(picker, "Enter");
    assert.equal(edits.length, 1, code);
    assert.equal(notices.at(-1), "“builds on” still needs a description · update bob, then run: " +
      "bob relations describe 'builds on' 'It starts from the other task'\\''s result.'");
  }
  platform.isDesktopApp = false;
  try {
    const { api, writes } = labelsApi();
    const { picker, edits } = openStage(api);
    type(picker, "builds on");
    assert.equal(lineTwo(picker, "builds on").textContent, "No description yet");
    await press(picker, "Enter");
    assert.deepEqual([edits.length, writes().length], [1, 0]);
    assert.equal(notices.at(-1), "“builds on” still needs a description · add one on your computer");
  } finally {
    platform.isDesktopApp = true;
  }
});

test("a relation badge shows the stored direction and the sentence on hover", () => {
  const { picker } = openStage(labelsApi().api);
  picker.stage = "value";
  picker.selectedPropertyItem = { kind: "property", property: { name: "linksTo", values: "local_task_id" } };
  const hover = (item) => {
    const row = new ElementStub();
    picker.renderTaskValueItem({ ...taskAt(2), kind: "local-task", relationKind: true, ...item }, row, "");
    return byClass(row, "bob-cnp-relation-label").concat(byClass(row, "is-relation-label"))[0].getAttribute("title");
  };
  assert.equal(hover({ label: "duplicate of" }),
    `this task — duplicate of → “Plan the trip”\n${SENTENCES["duplicate of"]}`);
  assert.equal(hover({ label: "inspired by" }), "this task — inspired by → “Plan the trip”");
  picker.relationStageDirection = "from";
  assert.equal(hover({ label: "duplicated by", storedLabel: "duplicate of" }),
    `“Plan the trip” — duplicate of → this task\n${SENTENCES["duplicate of"]}`);
  assert.equal(
    hover({ tiePills: [{ kind: "relation-label", text: "← duplicate of", title: "Labelled relation", label: "duplicate of" }] }),
    `Labelled relation\n${SENTENCES["duplicate of"]}`,
  );
});

test("the manager shows meanings, counts missing ones, and describes with d", async () => {
  const { api, writes } = labelsApi({ describe: async () => ({ ok: true, report: { previous_description: "Old." } }) });
  const app = { plugins: { plugins: { "bob-ledger-tools": { api: { relationLabels: api } } } } };
  const manager = new helpers.RelationLabelManagerModal(app, {});
  manager.open();
  assert.equal(manager.subtitleEl.textContent, "3 labels · 1 undescribed · Hide changes suggestions only");
  assert.equal(lineTwo(manager, "duplicate of").textContent, SENTENCES["duplicate of"]);
  assert.ok(lineTwo(manager, "inspired by").classes.includes("is-flagged"));

  const opened = [];
  const open = helpers.RelationLabelDescribeModal.prototype.open;
  helpers.RelationLabelDescribeModal.prototype.open = function openAndRemember() { opened.push(this); return open.call(this); };
  notices.length = 0;
  try {
    const row = manager.managerRows.find((entry) => entry.name === "inspired by");
    const actions = new helpers.RelationLabelActionModal(app, manager, row);
    actions.open();
    assert.deepEqual(actions.items.map((item) => item.title), ["Rename inspired by", "Hide inspired by", "Describe inspired by"]);
    actions.handleKeydown({ key: "d", preventDefault() {}, stopPropagation() {} });
    await settle();
  } finally {
    helpers.RelationLabelDescribeModal.prototype.open = open;
  }
  const [modal] = opened;
  assert.equal(await modal.save(), false);
  assert.match(textOf(modal.noteEl), /^Write one sentence saying what the label means/);
  modal.sentenceInput.value = "The idea came from the other task.";
  assert.equal(await modal.save(), true);
  assert.deepEqual(writes().at(-1).slice(0, 3), ["describe", "inspired by", "The idea came from the other task."]);
  assert.deepEqual(notices, ["🪢 Described “inspired by” · The idea came from the other task.\nReplaced: Old."]);
  assert.equal(manager.subtitleEl.textContent, "3 labels · Hide changes suggestions only");
});

test("the rename preview carries bob's note about the sentence", () => {
  const report = { from: { name: "see" }, to: { name: "cites" }, files: [], description_note: "the description moves to “cites”: A source." };
  const modal = new helpers.RelationLabelRenameModal({}, "see");
  modal.previewEl = new ElementStub();
  modal.renamePreview = report;
  modal.renderRenamePreview();
  assert.match(textOf(modal.previewEl), /the description moves to “cites”: A source\./);
  assert.notEqual(
    helpers.relationLabelRenamePreviewSignature(report),
    helpers.relationLabelRenamePreviewSignature({ ...report, description_note: "“cites” keeps its description: Other." }),
    "a changed note asks for a fresh look",
  );
});
