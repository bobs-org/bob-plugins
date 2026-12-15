// Album links between a bound prose note and its album: the Outline head's
// `📇 <album>` link, the Beats sheet's album title, and the Album Card's
// `📝 Feeds <post>` strip. DOM shape, click handling (no cabinet toggle,
// Mod for a new tab), hover previews, and unbound notes staying unchanged.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { H, Document, indexedReport, makeBeatsPlugin, reset } = require("./beats-harness.cjs");

const PATH = "post.md";
const planFor = (edit) => H.beatsPlanForNote({ albumReport: indexedReport(edit) }, PATH);
const proseModel = (path = PATH) => H.proseNoteCardModel({
  path, frontmatter: { type: "[[prose]]", title: "Why I Built It" },
});

function mouse(type, extra = {}) {
  return {
    type, defaultPrevented: false, _stopped: false, ...extra,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; },
  };
}

function dump(node) {
  return node.nodeType === 3 ? node.nodeValue
    : `<${node.tagName} ${[...node.attributes].map(([name, value]) => `${name}=${value.replace(/\d+/g, "#")}`).join(" ")}>${node.children.map(dump).join("")}`;
}

function outlineCard(options = {}) {
  const doc = new Document();
  const calls = { opened: [], hovered: [], toggled: [] };
  const card = H.proseNoteCardBuildEl(doc, proseModel(), {
    album: H.proseAlbumLinkModel(planFor()),
    onOpenAlbum: (path, event) => calls.opened.push({ path, event }),
    onHoverAlbum: (event, node, path) => calls.hovered.push({ event, node, path }),
    onToggleOutline: (next) => calls.toggled.push(next),
    ...options,
  });
  doc.body.appendChild(card);
  return { doc, card, calls, link: card.querySelector(".bob-cabinet-album-link") };
}

// ---- The link -----------------------------------------------------------------

test("a bound note's plan names its album; an unbound one names none", () => {
  assert.deepEqual(H.proseAlbumLinkModel(planFor()), { path: "z.md", title: "SASE Zettel" });
  assert.equal(H.proseAlbumLinkModel(null), null);
  assert.equal(H.proseAlbumLinkModel({ album: { path: "", title: "x" } }), null);
  assert.deepEqual(H.proseAlbumLinkModel({ album: { path: "a.md", title: " ", stem: "a" } }), { path: "a.md", title: "a" });
});

test("a link without a path or a label is not built", () => {
  const doc = new Document();
  assert.equal(H.proseAlbumLinkEl(doc, { path: "", text: "x" }), null);
  assert.equal(H.proseAlbumLinkEl(doc, { path: "z.md", text: "" }), null);
  assert.equal(H.proseAlbumLinkEl(null, { path: "z.md", text: "x" }), null);
});

// ---- Outline head ----------------------------------------------------------------

test("the Outline head carries the album as a vault link in its trail", () => {
  const { card, link } = outlineCard();
  assert.ok(link, "the link is painted");
  assert.equal(link.tagName, "A");
  assert.ok(link.classList.contains("internal-link"), "link hints and page previews find vault links");
  assert.equal(link.getAttribute("href"), "z.md");
  assert.equal(link.getAttribute("data-href"), "z.md");
  assert.equal(link.textContent, "📇SASE Zettel");
  assert.equal(link.querySelector(".bob-album-link-icon").getAttribute("aria-hidden"), "true");
  assert.equal(link.querySelector(".bob-album-link-label").textContent, "SASE Zettel");
  assert.ok(link.parentNode.classList.contains("bob-cabinet-trail"), "it sits in the trail");
  assert.equal(link.closest("button"), null, "never inside the toggle button");
  const head = link.closest(".bob-cabinet-head");
  assert.equal(head.querySelector(".bob-cabinet-toggle").getAttribute("data-card-fold"), "prose");
  assert.equal(card.querySelectorAll(".bob-cabinet-album-link").length, 1);
});

test("the link shows while the Outline is closed", () => {
  const { card, link } = outlineCard({ expanded: false });
  assert.ok(link);
  assert.equal(card.querySelector(".bob-cabinet-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(card.querySelector("[data-prose-outline='true']").hasAttribute("hidden"), true);
});

test("a click opens the album and never toggles the Outline", () => {
  const { link, calls } = outlineCard();
  const event = mouse("click");
  link.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event._stopped, true);
  assert.deepEqual(calls.opened.map((call) => call.path), ["z.md"]);
  assert.equal(calls.opened[0].event, event, "Mod state rides along to the opener");
  assert.deepEqual(calls.toggled, [], "the cabinet stays as it was");
});

test("a middle click opens the album; other buttons do nothing", () => {
  const { link, calls } = outlineCard();
  link.dispatchEvent(mouse("auxclick", { button: 2 }));
  assert.equal(calls.opened.length, 0);
  const middle = mouse("auxclick", { button: 1 });
  link.dispatchEvent(middle);
  assert.deepEqual(calls.opened.map((call) => call.path), ["z.md"]);
  assert.equal(middle._stopped, true);
});

test("hovering the link asks for a page preview of the album", () => {
  const { link, calls } = outlineCard();
  const event = mouse("mouseover");
  link.dispatchEvent(event);
  assert.equal(calls.hovered.length, 1);
  assert.equal(calls.hovered[0].node, link);
  assert.equal(calls.hovered[0].path, "z.md");
  assert.equal(calls.hovered[0].event, event);
});

test("an unbound note's Outline head is unchanged", () => {
  const build = (options) => dump(H.proseNoteCardBuildEl(new Document(), proseModel("plain.md"), options));
  assert.equal(build({ album: null, onOpenAlbum: () => {} }), build({}));
  assert.equal(build({ album: H.proseAlbumLinkModel(null) }), build({}));
});

test("the host links the bound note's album and opens it with Mod for a new tab", () => {
  reset();
  const { plugin } = makeBeatsPlugin();
  delete plugin.homeCardOpenPath;
  const opens = [];
  plugin.app.workspace.openLinkText = (...args) => { opens.push(args); };
  const hovers = [];
  plugin.app.workspace.trigger = (name, payload) => hovers.push({ name, payload });
  const options = plugin.proseNoteCardOpenOptions(PATH, proseModel(), "reading");
  assert.deepEqual(options.album, { path: "z.md", title: "SASE Zettel" });
  assert.equal(plugin.proseNoteCardOpenOptions("plain.md", proseModel("plain.md"), "reading").album, null);
  options.onOpenAlbum("z.md", mouse("click"));
  options.onOpenAlbum("z.md", mouse("click", { ctrlKey: true }));
  options.onOpenAlbum("z.md", mouse("auxclick", { button: 1 }));
  assert.deepEqual(opens, [["z", PATH, false], ["z", PATH, true], ["z", PATH, "tab"]]);
  const node = new Document().createElement("a");
  options.onHoverAlbum(mouse("mouseover"), node, "z.md");
  assert.equal(hovers.length, 1);
  assert.equal(hovers[0].name, "hover-link");
  assert.equal(hovers[0].payload.linktext, "z.md");
  assert.equal(hovers[0].payload.sourcePath, PATH);
  assert.equal(hovers[0].payload.targetEl, node);
});

test("the card's signature moves with the album link", () => {
  const { plugin } = makeBeatsPlugin();
  const sign = (album) => plugin.proseNoteCardSignature({ path: PATH }, {}, { album });
  assert.equal(sign(null), sign(undefined));
  assert.notEqual(sign({ path: "z.md", title: "SASE Zettel" }), sign(null));
  assert.notEqual(sign({ path: "z.md", title: "SASE Zettel" }), sign({ path: "y.md", title: "SASE Zettel" }));
});

// ---- Beats sheet ---------------------------------------------------------------

function paintSheet(ui = {}) {
  const doc = new Document();
  const host = doc.createElement("div");
  doc.body.appendChild(host);
  const plan = planFor();
  H.beatsSheetPaint(doc, host, plan, {
    expanded: new Set(), overlay: new Map(), filter: "", layer: null, arrangement: {}, ...ui,
  });
  return host;
}

test("the Beats sheet's album title is the same kind of link", () => {
  const opened = [];
  const hovered = [];
  const host = paintSheet({
    onOpenAlbum: (path, event) => opened.push({ path, event }),
    onHoverAlbum: (event, node, path) => hovered.push({ node, path }),
  });
  const line = host.querySelector(".bob-beats-sheet-album");
  const link = line.querySelector("a.bob-beats-sheet-album-link");
  assert.ok(link);
  assert.ok(link.classList.contains("internal-link"));
  assert.equal(link.getAttribute("data-href"), "z.md");
  assert.equal(link.getAttribute("href"), "z.md");
  assert.equal(link.querySelector(".bob-album-link-label").textContent, "SASE Zettel");
  const event = mouse("click");
  link.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event._stopped, true);
  assert.deepEqual(opened.map((call) => call.path), ["z.md"]);
  link.dispatchEvent(mouse("mouseover"));
  assert.deepEqual(hovered.map((call) => call.path), ["z.md"]);
});

test("without an opener the sheet names its album as plain text", () => {
  const line = paintSheet().querySelector(".bob-beats-sheet-album");
  assert.equal(line.querySelector("a"), null);
  assert.equal(line.textContent, "SASE Zettel");
});

test("the sheet's album link closes the sheet and opens the album from the post", () => {
  reset();
  const harness = makeBeatsPlugin();
  const doc = new Document();
  harness.plugin.app.document = doc;
  harness.plugin.beatsSheetActive = true;
  const seen = [];
  harness.plugin.homeCardOpenPath = (target, source, event) => { seen.push({ target, source, event }); };
  const { modal } = harness.plugin.openBeatsSheet({ path: PATH });
  assert.ok(modal);
  const link = modal.contentEl.querySelector("a.bob-beats-sheet-album-link");
  assert.ok(link, "the open sheet paints the link");
  const event = mouse("click", { metaKey: true });
  link.dispatchEvent(event);
  assert.equal(modal.closed, true);
  assert.equal(modal.beatsRestore, false, "the caret is not put back behind the album");
  assert.deepEqual(seen.map(({ target, source }) => [target, source]), [["z.md", PATH]]);
  assert.equal(seen[0].event, event);
});

// ---- Album Card strip ---------------------------------------------------------------

const albumModel = (plugin) => H.albumHeaderModel(plugin.albumReport, "z.md", {
  sourcePath: "z.md", metadataCache: plugin.app.metadataCache, vault: plugin.app.vault,
});
const readyProse = (extra = {}) => ({
  ready: true, note: "post.md", title: "Why I Built It", placed: 5, active: 71, ...extra,
});

test("the strip model says what the album feeds and how far its beats are", () => {
  assert.deepEqual(H.proseAlbumStripModel(readyProse()),
    { note: "post.md", title: "Why I Built It", ready: true, progress: "5/71 placed", alignPending: null });
  assert.equal(H.proseAlbumStripModel(readyProse({ alignPending: 2 })).alignPending, 2, "Align's count rides along");
  assert.equal(H.proseAlbumStripModel(readyProse({ placed: 0, active: 0 })).progress, "no beats yet");
  assert.deepEqual(H.proseAlbumStripModel({ ready: false, note: "post.md", title: "Why", placed: null, active: null }),
    { note: "post.md", title: "Why", ready: false, progress: "", alignPending: null });
  assert.equal(H.proseAlbumStripModel(null), null);
  assert.equal(H.proseAlbumStripModel({ ready: true, title: " " }), null);
});

test("the strip links back to the post", () => {
  const doc = new Document();
  const opened = [];
  const hovered = [];
  const strip = H.proseAlbumStripEl(doc, readyProse(), {
    openPath: (path, event) => opened.push({ path, event }),
    hoverNote: (event, node, path) => hovered.push({ node, path }),
  });
  assert.equal(strip.getAttribute("data-album-prose-strip"), "true");
  assert.equal(strip.getAttribute("data-state"), "ready");
  assert.equal(strip.textContent, "📝 Feeds Why I Built It · 5/71 placed");
  const link = strip.querySelector("a.bob-album-prose-strip-note");
  assert.ok(link.classList.contains("internal-link"));
  assert.equal(link.getAttribute("data-href"), "post.md");
  assert.equal(link.getAttribute("data-album-header-focus"), "prose-strip", "focus survives a repaint");
  const event = mouse("click");
  link.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(opened.map((call) => call.path), ["post.md"]);
  assert.equal(opened[0].event, event);
  link.dispatchEvent(mouse("mouseover"));
  assert.deepEqual(hovered.map((call) => call.path), ["post.md"]);
});

test("a held binding still links its note and says it is held", () => {
  const strip = H.proseAlbumStripEl(new Document(),
    { ready: false, note: "post.md", title: "Why", placed: null, active: null }, { openPath: () => {} });
  assert.equal(strip.getAttribute("data-state"), "held");
  assert.equal(strip.textContent, "📝 Feeds Why · ⚠ held");
  assert.match(strip.querySelector(".bob-album-prose-strip-held").getAttribute("title"), /can't use this binding/);
  const unlinked = H.proseAlbumStripEl(new Document(),
    { ready: false, note: "", title: "Why", placed: null, active: null }, { openPath: () => {} });
  assert.equal(unlinked.querySelector("a"), null, "no path, no link");
  assert.equal(unlinked.textContent, "📝 Feeds Why · ⚠ held");
});

test("the Album Card paints the strip above Schema, from the cached report", () => {
  reset();
  const { plugin } = makeBeatsPlugin();
  const doc = new Document();
  const opened = [];
  plugin.albumHeaderOpenPath = async (path, source, event) => { opened.push({ path, source, event }); };
  const model = albumModel(plugin);
  assert.ok(model?.prose, "the album's report has a binding");
  const options = plugin.albumHeaderOptions("z.md", plugin.albumReportState(), model);
  const header = plugin.albumHeaderBuildEl(model, options, doc);
  const strip = header.querySelector("[data-album-prose-strip]");
  assert.ok(strip, "the strip is painted");
  assert.equal(strip.textContent, "📝 Feeds Why I Built It · 3/11 placed");
  const order = [];
  const walk = (node) => { order.push(node); for (const child of node.children || []) walk(child); };
  walk(header);
  const schema = header.querySelector("[data-card-fold='album']");
  assert.ok(schema, "the Schema head is painted");
  assert.ok(order.indexOf(strip) < order.indexOf(schema), "the strip comes before Schema");
  assert.equal(strip.parentNode, header, "the strip stays on the card, outside the cabinets");
  strip.querySelector("a").dispatchEvent(mouse("click", { ctrlKey: true }));
  assert.deepEqual(opened.map(({ path, source }) => [path, source]), [["post.md", "z.md"]]);
  assert.equal(opened[0].event.ctrlKey, true);
});

test("an album that feeds no note paints no strip", () => {
  reset();
  const { plugin } = makeBeatsPlugin({ edit: (_prose, album) => { delete album.prose; } });
  const model = albumModel(plugin);
  assert.ok(model);
  assert.equal(model.prose, null);
  const header = plugin.albumHeaderBuildEl(model, plugin.albumHeaderOptions("z.md", plugin.albumReportState(), model), new Document());
  assert.equal(header.querySelector("[data-album-prose-strip]"), null);
});
