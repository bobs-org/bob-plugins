// The Prose row of the album card, its editor, and the lock badges. Every
// bob answer is replayed from scripts/fixtures/schema-prose/round-trip.json,
// recorded from `bob albums update` (master after 0.9.0) over a scratch vault:
// an op the card sends that bob was never asked fails the test.
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { Document } = require("./beats-harness.cjs");

// Without Obsidian's Modal the card mounts on the app's document.
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    Notice: class {}, Plugin: class {}, Platform: { isDesktopApp: true }, normalizePath: (value) => value,
  };
  if (request === "@codemirror/state" || request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const main = require.resolve("../plugins/bob-ledger-tools/main.js");
delete require.cache[main];
const LedgerToolsPlugin = require(main);
Module._load = originalLoad;
const { helpers: H } = LedgerToolsPlugin;

const TAPE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "schema-prose", "round-trip.json"), "utf8"));
const copy = (value) => JSON.parse(JSON.stringify(value));

const NOTES = {
  "z.md": { frontmatter: { type: "[[album]]", parent: "[[blog]]" }, headings: [] },
  "blog.md": { frontmatter: { type: "[[area]]", parent: "[[area]]" }, headings: [] },
  "post.md": {
    frontmatter: { type: "[[prose]]", parent: "[[blog]]", title: "Why I Built It" },
    headings: [[2, "1. What is it?"], [2, "2. The Parts"], [3, "2.1 Memory"], [2, "3. What's left for Software Engineers?"]],
  },
  "next.md": {
    frontmatter: { type: "[[prose]]", parent: "[[blog]]", title: "The Next Post" },
    headings: [[2, "What is it?"], [2, "Wrapping Up"]],
  },
  "taken.md": { frontmatter: { type: "[[prose]]", parent: "[[blog]]", title: "Another Post" }, headings: [] },
  "_templates/new_prose.md": { frontmatter: { type: "[[prose]]", title: "Template" }, headings: [] },
};

// The authored `prose:` block as Obsidian would parse it.
function proseBlock(yaml) {
  if (!yaml) return undefined;
  const block = { note: /note: "([^"]*)"/.exec(yaml)[1] };
  const sections = [...yaml.matchAll(/^ {4}(\w+): (.*)$/gm)].map(([, value, heading]) => [value, heading]);
  if (sections.length) block.sections = Object.fromEntries(sections);
  return block;
}

// The card over one recorded state. `capabilities` and `edit` change the
// report; `notes` changes the vault.
function open(name = "unbound", { capabilities = TAPE.report.capabilities, edit = null, notes = {}, answer = null } = {}) {
  const doc = new Document();
  const vault = { ...NOTES, ...notes };
  const files = new Map(Object.keys(vault).map((file) => [file, { path: file }]));
  const world = { name, sent: [] };
  const caches = () => new Map(Object.entries(vault).filter(([, note]) => note).map(([file, note]) => [file, {
    frontmatter: file === "z.md" ? { ...note.frontmatter, prose: proseBlock(TAPE.states[world.name].yaml) } : note.frontmatter,
    headings: note.headings.map(([level, heading]) => ({ level, heading })),
  }]));
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    document: doc,
    vault: {
      getAbstractFileByPath: (file) => files.get(file) || null,
      getMarkdownFiles: () => [...files.values()],
      cachedRead: async () => `---\ntype: "[[album]]"\n${TAPE.states[world.name].yaml || ""}\n---\n`,
    },
    metadataCache: {
      getFirstLinkpathDest: (target) => files.get(`${String(target).replace(/\.md$/i, "")}.md`) || null,
      getFileCache: (file) => caches().get(file?.path) || null,
    },
    workspace: { getLeavesOfType: () => [] },
  };
  const report = () => {
    const raw = { ...copy(TAPE.report), capabilities, albums: [copy(TAPE.states[world.name].album)] };
    edit?.(raw.albums[0], raw);
    return H.albumIndexReport(raw);
  };
  const state = { report: report(), stale: false, refreshing: false, generation: 1, reportGeneration: 1 };
  plugin.albumReportState = () => state;
  plugin.albumHeaderActive = true;
  plugin.albumVaultGeneration = 1;
  plugin.apiAlbumSubscribe = () => () => {};
  const send = async (text, dryRun) => {
    const { ops, expect } = JSON.parse(text);
    world.sent.push({ dryRun, ops });
    if (answer) return { ok: true, report: copy(answer(ops, dryRun)) };
    assert.equal(expect, TAPE.states[world.name].album.schema_fingerprint);
    const at = TAPE.steps.findIndex((step) => step.state === world.name && step.dry_run === dryRun
      && JSON.stringify(step.ops) === JSON.stringify(ops));
    assert.ok(at >= 0, `bob was never asked ${JSON.stringify(ops)} (${world.name}, dry run ${dryRun})`);
    if (!dryRun) {
      world.name = TAPE.steps[at + 1]?.state || "healed";
      state.report = report();
    }
    return { ok: true, report: copy(TAPE.steps[at].response) };
  };
  plugin.apiAlbumUpdatePreview = (_stem, text) => send(text, true);
  plugin.apiAlbumUpdateApply = (_stem, text) => send(text, false);
  const buildModel = () => H.albumHeaderModel(state.report, "z.md", {
    sourcePath: "z.md", metadataCache: plugin.app.metadataCache, vault: plugin.app.vault,
  });
  const modal = plugin.openAlbumSchemaCard(buildModel(), "z.md").modal;
  return { doc, plugin, modal, world, state, buildModel };
}

const all = (modal, selector) => modal.contentEl.querySelectorAll(selector);
const one = (modal, selector) => modal.contentEl.querySelector(selector);
const row = (modal, key) => one(modal, `[data-target-key="${key}"]`);
const input = (modal, name) => one(modal, `[data-schema-input="${name}"]`);
const stage = (modal) => one(modal, '[data-schema-stage="prose"]');
const statusText = (modal) => one(modal, '[data-schema-region="status"]')?.textContent || "";
const options = (select) => select.children.map((option) => ({
  value: option.getAttribute("value"), text: option.textContent, ...(option.disabled ? { disabled: true } : {}),
}));
const labels = (items) => items.map((item) => `${item.keys} ${item.label}`);

function press(modal, key, extra = {}) {
  const event = {
    type: "keydown", key, target: modal.contentEl, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...extra,
  };
  modal.contentEl.dispatchEvent(event);
  return event;
}
function choose(modal, name, value) {
  const select = input(modal, name);
  assert.ok(select, `${name} is offered`);
  assert.ok(options(select).some((option) => option.value === value && !option.disabled), `${name} offers ${value}`);
  select.value = value;
  select.dispatchEvent({ type: "change" });
}
async function settle(modal) {
  await modal.session.previewNow();
  modal.sessionState = modal.session.getState();
  modal.paintSchemaCard("session");
  return modal.sessionState;
}

test("bind, set headings by hand, rebind, then unbind, with bob's own answers", async () => {
  const { modal, world, buildModel } = open();
  assert.equal(buildModel().prose, null);
  assert.equal(row(modal, "prose"), null);

  // Bind.
  press(modal, "b");
  assert.equal(one(modal, '[id="bob-album-schema-stage-title"]').textContent, "Bind to a prose note");
  assert.deepEqual(world.sent, [], "opening the editor asks bob nothing");
  assert.equal(input(modal, "proseSectionField").value, "section");
  assert.deepEqual(options(input(modal, "proseNote")).map((option) => option.text),
    ["Pick a prose note…", "Another Post", "The Next Post", "Why I Built It"]);
  choose(modal, "proseNote", "post.md");
  await settle(modal);
  assert.deepEqual(world.sent.at(-1), { dryRun: true, ops: [{ op: "prose.set", note: "[[post]]" }] });
  assert.match(statusText(modal), /bind to \[\[post\]\] · 1 records scanned/);
  assert.doesNotMatch(statusText(modal), /status\.to_write/);
  assert.deepEqual(one(modal, ".bob-album-schema-prose-added").children.map((line) => line.textContent),
    ["New fields: Role, Host, Placement, Order", "New in Status: ✍️ To write, ⏭️ Later, ✂️ Cut"]);
  assert.equal(stage(modal).querySelector('[data-schema-action="apply"]').textContent, "Bind ⏎");
  assert.equal((await modal.schemaApply()).ok, true);
  assert.equal(world.name, "bound");
  assert.equal(stage(modal), null);
  assert.equal(modal.selectedKey, "prose", "the new row is selected");
  assert.match(row(modal, "prose").textContent, /^ProseWhy I Built Itsections from Section/);

  // Headings by hand.
  press(modal, "b");
  assert.deepEqual(all(modal, "select").map((select) => select.getAttribute("data-schema-input")),
    ["proseNote", "proseSectionField", "proseHeading:intro", "proseHeading:close"]);
  assert.match(stage(modal).textContent, /3 of 5 sections match a heading by name\. An unmatched section still holds its beats\./);
  choose(modal, "proseHeading:intro", "preamble");
  assert.match(stage(modal).textContent, /by name, and 1 is set by hand\. An unmatched/);
  choose(modal, "proseHeading:close", "What's left for Software Engineers?");
  assert.match(stage(modal).textContent, /by name, and 2 are set by hand\.(?! An)/);
  assert.equal(modal.contentEl.ownerDocument.activeElement.getAttribute("data-schema-input"), "proseHeading:close");
  await settle(modal);
  assert.equal((await modal.schemaApply()).ok, true);
  assert.equal(world.name, "headings");
  assert.match(row(modal, "prose").textContent, /2 headings set by hand/);

  // Rebind: the old note's heading does not follow, the opening does.
  press(modal, "b");
  assert.equal(input(modal, "proseHeading:close").value, "What's left for Software Engineers?");
  choose(modal, "proseNote", "next.md");
  assert.equal(input(modal, "proseHeading:intro").value, "preamble");
  assert.equal(input(modal, "proseHeading:close").value, "");
  choose(modal, "proseHeading:close", "Wrapping Up");
  await settle(modal);
  assert.match(statusText(modal), /rebind from \[\[post\]\] to \[\[next\]\]/);
  assert.equal((await modal.schemaApply()).ok, true);
  assert.equal(world.name, "rebound");
  assert.match(row(modal, "prose").textContent, /The Next Post/);

  // Unbind: every field stays, unlocked.
  modal.schemaSelect("prose");
  press(modal, "d", { ctrlKey: true });
  assert.match(stage(modal).textContent, /Unbind from The Next Post/);
  assert.match(stage(modal).textContent, /Every field, choice, and record value stays/);
  await settle(modal);
  assert.equal(stage(modal).querySelector('[data-schema-action="apply"]').textContent, "Unbind ⏎");
  assert.equal((await modal.schemaApply()).ok, true);
  assert.equal(world.name, "unbound_again");
  assert.equal(row(modal, "prose"), null);
  assert.equal(all(modal, ".bob-album-schema-lock").length, 0);
  assert.ok(row(modal, "field:role"), "the fields bob added stay");
  assert.deepEqual(world.sent.filter((call) => !call.dryRun).length, 4);
  modal.close();
});

test("locked keys wear a lock that names the note, and only those", () => {
  const { modal } = open("bound");
  const locked = all(modal, "[data-target-key]")
    .filter((node) => node.querySelector(".bob-album-schema-lock") && node.getAttribute("data-target-key"))
    .map((node) => node.getAttribute("data-target-key"))
    .filter((key) => row(modal, key).getAttribute("aria-label").includes("locked by Why I Built It"));
  assert.deepEqual(locked.sort(), [
    "field:host", "field:order", "field:placement", "field:role", "field:section", "field:status",
    "choice:role:anchor", "choice:role:fold",
    "choice:status:cut", "choice:status:later", "choice:status:placed", "choice:status:seed", "choice:status:to_write",
  ].sort());
  const lock = row(modal, "field:role").querySelector(".bob-album-schema-lock");
  assert.equal(lock.textContent, "🔒");
  assert.equal(lock.getAttribute("title"),
    "Locked by “Why I Built It”: its beats need this field, so it can't be removed. The label and description stay editable.");
  assert.equal(row(modal, "field:claim").querySelector(".bob-album-schema-lock"), null);
  assert.equal(row(modal, "choice:section:intro").querySelector(".bob-album-schema-lock"), null, "sections stay free");
  modal.close();
});

test("removing a locked key shows why and offers the way out", async () => {
  for (const [key, sentence] of [
    ["field:role", "🔒 Role is locked by “Why I Built It”."],
    ["field:section", "🔒 Section is locked by “Why I Built It”."],
    ["choice:status:to_write", "🔒 ✍️ To write on Status is locked by “Why I Built It”."],
  ]) {
    const { modal, world } = open("bound");
    modal.schemaSelect(key);
    press(modal, "d", { ctrlKey: true });
    const state = await settle(modal);
    assert.equal(state.refusal.code, "prose_contract_locked");
    assert.equal(state.canApply, false);
    assert.ok(statusText(modal).includes(sentence), statusText(modal));
    assert.match(statusText(modal), /Unbind the album first\. Every field, choice, and record value stays\./);
    assert.doesNotMatch(statusText(modal), /prose_contract_locked/);
    assert.equal(one(modal, '[data-schema-region="status"]').scrolls, 1, "a new refusal is brought into view once");
    one(modal, '[data-schema-region="status"]').querySelector('[data-schema-action="prose-unbind"]').click();
    assert.ok(stage(modal), "Unbind opens the unbind stage");
    assert.deepEqual(modal.session.getState().draftOps, [{ op: "prose.set", note: null }]);
    assert.equal(world.sent.filter((call) => !call.dryRun).length, 0);
    modal.close();
  }
});

test("a locked field still takes a new label", async () => {
  const { modal } = open("bound");
  modal.schemaSelect("field:role");
  modal.schemaEditSelected();
  const label = input(modal, "fieldLabel");
  label.value = "Part";
  label.dispatchEvent({ type: "input" });
  const state = await settle(modal);
  assert.equal(state.refusal, null);
  assert.equal(state.canApply, true);
  modal.close();
});

test("other refusals keep bob's sentence", async () => {
  const { modal } = open("unbound");
  modal.schemaSelect("field:section");
  press(modal, "d", { ctrlKey: true });
  await settle(modal);
  assert.match(statusText(modal), /refused: 1 records use field "section"/);
  assert.equal(one(modal, '[data-schema-action="prose-unbind"]'), null);
  modal.close();
});

test("a held binding says so, locks nothing, and offers its fix at once", async () => {
  const { modal, world, buildModel } = open("held");
  assert.equal(buildModel().prose.ready, false);
  assert.match(row(modal, "prose").textContent, /gone⚠ held/);
  assert.equal(all(modal, ".bob-album-schema-lock").length, 0);
  press(modal, "b");
  assert.match(stage(modal).textContent, /Bob can't use this binding to “gone” yet/);
  choose(modal, "proseNote", "post.md");
  await settle(modal);
  assert.equal((await modal.schemaApply()).ok, true);
  assert.equal(world.name, "healed");
  assert.equal(buildModel().prose.ready, true);
  modal.close();
});

test("the note picker never offers a template or a note another album feeds", () => {
  const { modal } = open("unbound", { edit: (_album, report) => {
    report.albums.push({ ...copy(TAPE.states.bound.album), path: "eat.md", stem: "eat", title: "Restaurants",
      prose: { ...copy(TAPE.states.bound.album.prose), note: "taken.md", note_title: "Another Post" } });
  } });
  press(modal, "b");
  assert.deepEqual(options(input(modal, "proseNote")), [
    { value: "", text: "Pick a prose note…" },
    { value: "taken.md", text: "Another Post — already fed by Restaurants", disabled: true },
    { value: "next.md", text: "The Next Post" },
    { value: "post.md", text: "Why I Built It" },
  ]);
  modal.close();
});

test("section fields are single-value Choices, and an album without one is told what to add", () => {
  const { modal } = open("unbound", { edit: (album) => {
    album.fields.push(
      { ...copy(album.fields.find((field) => field.key === "section")), key: "part", label: "Part", list: false },
      { ...copy(album.fields.find((field) => field.key === "section")), key: "tags", label: "Tags", list: true });
  } });
  press(modal, "b");
  assert.deepEqual(options(input(modal, "proseSectionField")).map((option) => option.value), ["section", "part"]);
  modal.close();

  const bare = open("unbound", { edit: (album) => {
    album.fields = album.fields.filter((field) => field.key !== "section");
  } });
  press(bare.modal, "b");
  assert.match(stage(bare.modal).textContent, /needs a Choices field, with one value per record/);
  assert.equal(stage(bare.modal).querySelector('[data-schema-action="apply"]'), null);
  assert.equal(all(bare.modal, "select").length, 0);
  bare.modal.close();
});

test("heading choices: leave unmatched, the opening, then the note's headings as bob stores them", () => {
  const { modal } = open("headings");
  press(modal, "b");
  assert.deepEqual(options(input(modal, "proseHeading:close")), [
    { value: "", text: "Leave unmatched" },
    { value: "preamble", text: "The opening, before the first heading" },
    { value: "What is it?", text: "1. What is it?" },
    { value: "The Parts", text: "2. The Parts" },
    { value: "Memory", text: " 2.1 Memory" },
    { value: "What's left for Software Engineers?", text: "3. What's left for Software Engineers?" },
  ]);
  assert.deepEqual(modal.session.getState().draftOps || [], [], "reopening changes nothing");
  choose(modal, "proseHeading:intro", "");
  choose(modal, "proseHeading:close", "");
  assert.deepEqual(modal.session.getState().draftOps, [{ op: "prose.set", note: "[[post]]", sections: null }]);
  modal.close();
});

test("a heading the note lost stays visible, and an unread note is not guessed at", () => {
  const post = NOTES["post.md"];
  const lost = open("headings", { notes: { "post.md": { ...post, headings: post.headings.slice(0, 3) } } });
  press(lost.modal, "b");
  assert.deepEqual(options(input(lost.modal, "proseHeading:close")).at(-1),
    { value: "What's left for Software Engineers?", text: "“What's left for Software Engineers?” — not in this note" });
  assert.deepEqual(lost.modal.session.getState().draftOps || [], []);
  lost.modal.close();

  const empty = open("bound", { notes: { "post.md": { ...post, headings: [] } } });
  press(empty.modal, "b");
  assert.match(stage(empty.modal).textContent, /This note has no headings yet/);
  assert.equal(input(empty.modal, "proseHeading:close"), null);
  empty.modal.close();
});

test("a hand-set heading over a matching name can go back to its own heading", () => {
  const { modal } = open("headings", { notes: { "post.md": {
    ...NOTES["post.md"], headings: [...NOTES["post.md"].headings, [2, "4. Conclusion"]],
  } } });
  press(modal, "b");
  assert.deepEqual(options(input(modal, "proseHeading:close"))[0], { value: "", text: "Its own heading: 4. Conclusion" });
  choose(modal, "proseHeading:close", "");
  assert.ok(input(modal, "proseHeading:close"), "the row stays while its stored heading is being cleared");
  assert.deepEqual(modal.session.getState().draftOps,
    [{ op: "prose.set", note: "[[post]]", sections: { intro: "preamble" } }]);
  modal.close();
});

test("changing the section field drops the headings set for the old one", () => {
  const { modal } = open("headings", { edit: (album) => {
    album.fields.push({ ...copy(album.fields.find((field) => field.key === "section")), key: "part", label: "Part" });
  } });
  press(modal, "b");
  choose(modal, "proseSectionField", "part");
  assert.equal(input(modal, "proseHeading:close").value, "");
  assert.deepEqual(modal.session.getState().draftOps, [{ op: "prose.set", note: "[[post]]", section_field: "part" }]);
  choose(modal, "proseSectionField", "section");
  assert.equal(input(modal, "proseHeading:close").value, "What's left for Software Engineers?");
  assert.deepEqual(modal.session.getState().draftOps, [], "back to the start is no change");
  modal.close();
});

test("a bob without prose.set says to update it", async () => {
  const { modal } = open("unbound", { answer: () => ({
    ...copy(TAPE.steps[0].response),
    error: { ...copy(TAPE.steps[0].response.error), code: "envelope_unknown_op", message: 'op 0 [envelope_unknown_op]: unknown op "prose.set"', field: null },
  }) });
  press(modal, "b");
  choose(modal, "proseNote", "post.md");
  await settle(modal);
  assert.match(statusText(modal), /This bob can't bind an album yet\. Update bob-cli, then try again\./);
  modal.close();
});

test("without prose albums in bob the card is unchanged", () => {
  const capabilities = TAPE.report.capabilities.filter((name) => name !== "prose_albums_v1");
  const { modal, buildModel, world } = open("bound", { capabilities });
  const model = buildModel();
  assert.equal(model.proseCapable, false);
  assert.equal(model.prose, null);
  assert.equal(row(modal, "prose"), null);
  assert.equal(all(modal, ".bob-album-schema-lock").length, 0);
  assert.equal(press(modal, "b").defaultPrevented, false);
  assert.equal(modal.stage, null);
  const seen = { editable: true, fresh: true, selectedKey: "stats", state: {}, stage: null };
  assert.equal(H.albumSchemaCardHintItems(model, seen).some((item) => item.action === "prose"), false);
  assert.equal(H.albumSchemaCardAllActions(model, seen).some((item) => /^prose/.test(item.action)), false);
  assert.deepEqual(world.sent, []);
  modal.close();
});

test("an unbound album gains only the b key: same targets, same body", () => {
  const now = open("unbound");
  const before = open("unbound", { capabilities: TAPE.report.capabilities.filter((name) => name !== "prose_albums_v1") });
  const keys = ({ modal }) => all(modal, "[data-target-key]").map((node) => node.getAttribute("data-target-key"));
  const body = ({ modal }) => one(modal, '[data-schema-region="body"]').textContent;
  assert.deepEqual(keys(now), keys(before));
  assert.equal(body(now), body(before));
  now.modal.close();
  before.modal.close();
});

test("hints and All actions follow the row", () => {
  const seen = { editable: true, fresh: true, state: {}, stage: null };
  const unbound = open("unbound").buildModel();
  const bound = open("bound").buildModel();
  const hints = (model, selectedKey) => labels(H.albumSchemaCardHintItems(model, { ...seen, selectedKey }));
  const actions = (model, selectedKey) => H.albumSchemaCardAllActions(model, { ...seen, selectedKey });
  assert.ok(hints(unbound, "stats").includes("b bind prose note"));
  assert.ok(hints(bound, "stats").includes("b prose"));
  assert.ok(hints(bound, "prose").includes("⏎ edit"));
  assert.ok(hints(bound, "prose").includes("⌃D unbind"));
  assert.equal(hints(bound, "field:role").some((text) => /remove/.test(text)), false, "no hint to remove a locked field");
  assert.ok(hints(bound, "field:claim").some((text) => /remove/.test(text)));
  assert.deepEqual(actions(unbound, "stats").filter((item) => /^prose/.test(item.action)),
    [{ action: "prose", text: "Bind to a prose note", enabled: true }]);
  assert.deepEqual(actions(bound, "stats").filter((item) => /^prose/.test(item.action)).map((item) => item.text),
    ["Edit prose binding", "Unbind from Why I Built It"]);
  const remove = actions(bound, "field:role").find((item) => item.action === "remove");
  assert.deepEqual([remove.text, remove.enabled], ["Remove (locked by Why I Built It)", false]);
  assert.equal(actions(bound, "field:claim").find((item) => item.action === "remove").enabled, true);
});

test("b is inert with a modifier, in a stage, and on a stale report", () => {
  const { modal, state } = open("unbound");
  for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) press(modal, "b", extra);
  assert.equal(modal.stage, null);
  state.stale = true;
  press(modal, "b");
  assert.equal(modal.stage, null);
  state.stale = false;
  assert.equal(modal.schemaStage("field", "field:claim"), true);
  press(modal, "b", { target: input(modal, "fieldLabel") });
  assert.equal(modal.stage.kind, "field");
  modal.close();
});

test("y on the Prose row jumps to the prose: line", async () => {
  const { modal, plugin } = open("bound");
  const jumps = [];
  plugin.albumHeaderJumpYaml = async (file, line) => { jumps.push([file, line]); };
  modal.schemaSelect("prose");
  press(modal, "y");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(jumps, [["z.md", 3]]);
  modal.close();
});

test("the Schema cabinet names the note as a link", () => {
  const { doc, buildModel } = open("bound");
  const opened = [];
  const fold = H.schemaProsePaintFoldRow(doc, buildModel(), { handlers: { openPath: (target) => opened.push(target) } });
  assert.equal(fold.textContent, "ProseWhy I Built Itsections from Section · no beats yet");
  const link = fold.querySelector("a");
  assert.equal(link.getAttribute("href"), "post.md");
  link.click();
  assert.deepEqual(opened, ["post.md"]);
  assert.equal(H.schemaProsePaintFoldRow(doc, open("unbound").buildModel(), {}), null);
});

test("the op keeps an authored link and says everything over a held block", () => {
  const draft = (extra = {}) => ({ unbind: false, note: "post.md", sectionField: "section", headings: new Map(), ...extra });
  const prose = { ready: true, note: "post.md", link: "[[post|My post]]", sectionField: "section", exceptions: [], incomplete: false };
  assert.equal(H.schemaProseOp({ prose }, draft(), "[[post]]"), null);
  assert.deepEqual(H.schemaProseOp({ prose: { ...prose, incomplete: true } }, draft(), "[[post]]"),
    { op: "prose.set", note: "[[post|My post]]" }, "an incomplete binding fills its gaps");
  assert.deepEqual(H.schemaProseOp({ prose: { ...prose, ready: false, note: "" } }, draft(), "[[post]]"),
    { op: "prose.set", note: "[[post]]", section_field: "section", sections: null });
  assert.equal(H.schemaProseOp({ prose: null }, draft({ unbind: true }), ""), null);
  assert.equal(H.schemaProseOp({ prose: null }, draft({ note: "" }), ""), null);
});

test("a stored heading drops its section number but keeps a heading named Preamble", () => {
  assert.equal(H.schemaProseHeadingValue("2.1 Memory"), "Memory");
  assert.equal(H.schemaProseHeadingValue("3. Wrapping Up"), "Wrapping Up");
  assert.equal(H.schemaProseHeadingValue("2026 in review"), "2026 in review");
  assert.equal(H.schemaProseHeadingValue("preamble"), "Preamble");
  // bob strips one number, so stored text keeps the heading's words exactly.
  assert.equal(H.schemaProseHeadingValue("1. 2. Steps"), "1. 2. Steps");
  assert.equal(H.schemaProseHeadingValue("4."), "4.");
  assert.equal(H.schemaProseHeadingValue("1.\u00a0Foo"), "1.\u00a0Foo");
  assert.equal(H.schemaProseHeadingValue("١. Foo"), "Foo");
  for (const heading of ["2.1 Memory", "1. 2. Steps", "4. 🧠", "1.\u00a0Foo", "١. Foo"]) {
    assert.equal(H.beatsHeadingWords(H.schemaProseHeadingValue(heading)), H.beatsHeadingWords(heading), heading);
  }
});
