// The beat line on the Record Card in the note: chips for the folds an anchor
// carries and the anchor a fold is in, read from the cached album report.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, H, Document, indexedReport } = require("./beats-harness.cjs");

// A plugin that can model one record of the bound album, with no bob.
function makeCards(records, edit = null) {
  const files = new Map(Object.keys(records).map((path) => [path, { path }]));
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    vault: { getAbstractFileByPath: (path) => files.get(path) || null },
    metadataCache: {
      getFirstLinkpathDest: (target) => files.get(`${String(target).replace(/\.md$/i, "")}.md`) || null,
      getFileCache: (file) => (records[file?.path] ? { frontmatter: records[file.path], headings: [] } : null),
      on: () => ({}),
    },
    workspace: { getLeavesOfType: () => [] },
  };
  const opened = [];
  Object.assign(plugin, {
    recordSheetActive: true, recordSheetReading: new Set(), recordSheetReadingPending: new Map(),
    albumReport: indexedReport(edit),
    albumReportState() { return { report: this.albumReport, stale: false }; },
    recordSheetOpenPath: async (target, path) => { opened.push([target, path]); },
    albumSpawnList: () => { throw new Error("painting a card must not spawn bob"); },
  });
  return { plugin, opened, setEdit(next) { plugin.albumReport = indexedReport(next); } };
}

const RECORD = { type: "[[record]]", parent: "[[z]]", status: "to_write" };
const VAULT = {
  "z.md": { type: "[[album]]" },
  "z/webs.md": { ...RECORD, title: "Memory webs", role: "anchor", section: "memory" },
  "z/audits.md": { ...RECORD, title: "Every read is logged", role: "fold", section: "memory", host: "[[z/webs]]" },
  "z/stray.md": { ...RECORD, title: "A stray", role: "fold", section: "memory" },
  "z/rename.md": { ...RECORD, title: "Renames keep working", role: "anchor", section: "memory" },
};

function paint(world, path, extra = {}) {
  const model = world.plugin.recordSheetModelFor(path);
  const doc = new Document();
  const el = H.recordSheetBuildEl({ ...model, ...extra }, world.plugin.recordSheetOptions(path, model), doc);
  return { model, el, line: el.querySelector(".bob-record-sheet-beats") };
}

// Fold ids count up across cards, so they are left out.
const html = (node) => markup(node).replace(/bob-property-fold-\d+/g, "bob-property-fold");
const markup = (node) => (node.nodeType === 3 ? node.nodeValue : `<${node.tagName} ${JSON.stringify([...node.attributes])}>${node.childNodes.map(markup).join("")}</>`);

test("an anchor's card says what it carries, one chip per fold, in the plan's order", () => {
  const world = makeCards(VAULT);
  const { el, line } = paint(world, "z/webs.md");
  assert.equal(line.querySelector(".bob-record-sheet-label").textContent, "Carries");
  const links = line.querySelectorAll("a");
  assert.deepEqual(links.map((link) => link.textContent), ["Every read is logged", "Memories go stale"]);
  assert.ok(links.every((link) => link.getAttribute("href") || link.getAttribute("data-href")));
  links[0].click();
  assert.deepEqual(world.opened, [["z/audits.md", "z/webs.md"]]);
  assert.equal(el.querySelectorAll(".bob-record-sheet-beats").length, 1);
});

test("a fold's card says which anchor it is in, and does not list host again", () => {
  const world = makeCards(VAULT);
  const { el, line, model } = paint(world, "z/audits.md");
  const plan = H.beatsPlanForNote(world.plugin, "post.md");
  assert.equal(line.textContent, `in ⚓ ${plan.byStem.get("webs").title}`);
  assert.equal(line.querySelector(".bob-record-sheet-label"), null);
  assert.ok(model.rows.some((row) => row.key === "host"), "the model still has the field");
  assert.equal(el.querySelectorAll("dt").some((label) => label.textContent === "Host"), false);
  line.querySelector("a").click();
  assert.deepEqual(world.opened, [["z/webs.md", "z/audits.md"]]);
});

test("a hostless fold, and an anchor that carries nothing, have no line", () => {
  const world = makeCards(VAULT, (prose) => {
    prose.sections.find((section) => section.value === "memory").loose.find((fold) => fold.stem === "stray").host = null;
  });
  for (const path of ["z/stray.md", "z/rename.md"]) assert.equal(paint(world, path).line, null, path);
});

test("a collapsed card has no line", () => {
  assert.equal(paint(makeCards(VAULT), "z/webs.md", { collapsed: true }).line, null);
});

test("an unbound record's card is the one it was", () => {
  const unbound = (prose, album) => { delete album.prose; };
  for (const path of ["z/webs.md", "z/audits.md"]) {
    const world = makeCards(VAULT, unbound);
    const { el, model, line } = paint(world, path);
    assert.equal(line, null);
    assert.equal("beats" in model, false);
    assert.equal(H.recordSheetBeatSignature(model.beats), undefined);
    if (path === "z/audits.md") assert.ok(html(el).includes("Host"), "host is an ordinary field here");
    const bound = makeCards(VAULT);
    const beaten = bound.plugin.recordSheetModelFor(path);
    delete beaten.beats;
    const doc = new Document();
    assert.equal(html(H.recordSheetBuildEl(beaten, bound.plugin.recordSheetOptions(path, beaten), doc)), html(el),
      "without the beat context the two builds are the same DOM");
  }
});

test("the signature is scalar, moves with the card's own chips, and with nothing else", () => {
  const signature = (edit) => H.recordSheetBeatSignature(H.recordSheetBeatContext(indexedReport(edit), "z.md", "webs"));
  const base = signature(null);
  assert.equal(typeof base, "string");
  const memory = (prose) => prose.sections.find((section) => section.value === "memory").anchors.find((anchor) => anchor.stem === "webs");
  assert.equal(signature((prose) => { prose.sections[0].anchors[0].title = "Renamed"; }), base);
  assert.equal(signature((prose) => { memory(prose).folds[0].status = "placed"; }), base);
  assert.notEqual(signature((prose) => { memory(prose).folds[0].title = "Renamed"; }), base);
  assert.notEqual(signature((prose) => { memory(prose).folds.reverse(); memory(prose).folds.forEach((fold, at) => { fold.order = at; }); }), base);
  assert.notEqual(signature((prose) => { memory(prose).folds.pop(); }), base);
});

test("a hostile title stays text", () => {
  const world = makeCards(VAULT, (prose) => {
    prose.sections.find((section) => section.value === "memory").anchors
      .find((anchor) => anchor.stem === "webs").folds[0].title = "<img src=x onerror=1> [[x]]";
  });
  const { line } = paint(world, "z/webs.md");
  assert.equal(line.querySelector("img"), null);
  assert.ok(line.textContent.includes("<img src=x onerror=1>"));
});

// The editor behind the card: its host picker, for a beat about to be a fold.
function openEditor(world, stem) {
  const path = `z/${stem}.md`;
  const sheetModel = world.plugin.recordSheetModelFor(path);
  const doc = new Document();
  const applied = [];
  const modal = new H.RecordCardModal({ document: doc }, {
    plugin: world.plugin, recordPath: path, albumPath: "z.md", type: "z", stem, sheetModel, report: { record: { properties: [] }, fields: [] },
  });
  modal.recordApplyOps = async (ops) => { applied.push(ops); return { ok: true }; };
  modal.paintRecordCard = () => {};
  const picker = () => {
    const card = H.recordCardBuildEl(sheetModel, modal.recordPaintOptions(), doc);
    return card.querySelectorAll("[data-record-action='pick-host']").map((node) => [node.textContent, node.disabled]);
  };
  return { modal, applied, picker };
}

const enter = () => ({ key: "Enter", preventDefault() {}, target: null });

test("the editor offers No host only when the section has no other anchor", async () => {
  const world = makeCards({ ...VAULT, "z/hook.md": { ...RECORD, title: "Why another tool", role: "anchor", section: "intro" } });
  const lone = openEditor(world, "hook");
  lone.modal.pendingRoleFold = true;
  lone.modal.recordOpenStage("host", "host");
  const offered = lone.picker();
  assert.deepEqual(offered.at(-1), ["No host", false]);
  assert.ok(offered.slice(0, -1).every(([, disabled]) => disabled), "anchors elsewhere are shown, not offered");
  lone.modal.recordOnKeyDown(enter());
  assert.deepEqual(lone.applied, [[{ op: "field.set", field: "role", value: "fold" }, { op: "field.unset", field: "host" }]]);

  const shared = openEditor(world, "webs");
  shared.modal.pendingRoleFold = true;
  shared.modal.recordOpenStage("host", "host");
  assert.equal(shared.picker().some(([text]) => /No host|unhosted|Clear host/.test(text)), false);
  shared.modal.recordOnKeyDown(enter());
  assert.deepEqual(shared.applied, [[
    { op: "field.set", field: "role", value: "fold" }, { op: "field.set", field: "host", value: "[[z/rename]]" },
  ]]);
});
