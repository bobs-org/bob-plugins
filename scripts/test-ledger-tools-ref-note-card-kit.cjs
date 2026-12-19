// Ref Card local identity and title shell: fixtures, safety, DOM affordances,
// gate and host handlers, in addition to shared species/precedence wiring.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

function yamlScalar(raw) {
  const value = String(raw || "").trim();
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value); } catch (_) { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'");
  if (value.startsWith("[") && value.endsWith("]")) {
    return value.slice(1, -1).split(",").map((part) => yamlScalar(part));
  }
  if (value === "true") return true;
  if (value === "false") return false;
  if (value === "null" || value === "~") return null;
  return value.replace(/\s+#.*$/, "").trim();
}

function parseYaml(source) {
  const result = {};
  for (const line of String(source || "").split(/\r?\n/)) {
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (match) result[match[1]] = yamlScalar(match[2]);
  }
  return result;
}

class TestPlugin {}
const platform = { isDesktopApp: true, isMacOS: false };
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class {}, MarkdownRenderer: {}, MarkdownView: {}, Modal: class {},
    Notice: class {}, Platform: platform, Plugin: TestPlugin,
    PluginSettingTab: class {}, Setting: class {}, normalizePath: (value) => value,
    parseYaml,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value }, StateEffect: { define: () => ({}) }, StateField: { define: () => ({}) }, RangeSetBuilder: class {} };
  if (request === "@codemirror/view") return { EditorView: {}, keymap: { of: (value) => value }, ViewPlugin: { fromClass: (value) => value }, Decoration: {}, WidgetType: class {} };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const TODAY = "2026-11-26";
const PLAIN = "Notes/note.md";
const REF = "ref/paper.md";
const FIXTURES = path.join(__dirname, "fixtures", "ref-cards");
const instant = (value) => new Date(value);
const stampOptions = (extra = {}) => ({ now: instant("2026-06-11T15:00:00.000Z"), timeZone: "America/Chicago", ...extra });

function fixtureFiles(dir = FIXTURES, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.posix.join(prefix, entry.name);
    if (entry.isDirectory()) return fixtureFiles(path.join(dir, entry.name), rel);
    return entry.name.endsWith(".md") && entry.name !== "README.md" ? [rel] : [];
  });
}

function fixtureVaultPath(relative) {
  if (relative === "sase_ref.md") return relative;
  if (relative.startsWith("ref_history/")) return relative;
  if (relative.startsWith("ref-sample.assets/")) return `ref/${relative}`;
  return `ref/${path.posix.basename(relative)}`;
}

function fixtureNote(relative) {
  const sourceText = fs.readFileSync(path.join(FIXTURES, relative), "utf8");
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(sourceText);
  assert.ok(match, `${relative} has frontmatter`);
  return { sourceText, frontmatter: parseYaml(match[1]), path: fixtureVaultPath(relative) };
}

class MiniNode {
  constructor(tagName, ownerDocument, text = null) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeType = text === null ? 1 : 3;
    this.nodeValue = text;
    this.parentNode = null;
    this.childNodes = [];
    this.attributes = new Map();
    this.listeners = new Map();
    const self = this;
    this.classList = {
      add(...names) { const values = new Set(self.getAttribute("class")?.split(/\s+/).filter(Boolean) || []); names.forEach((name) => values.add(name)); self.setAttribute("class", [...values].join(" ")); },
      remove(...names) { const values = new Set(self.getAttribute("class")?.split(/\s+/).filter(Boolean) || []); names.forEach((name) => values.delete(name)); self.setAttribute("class", [...values].join(" ")); },
      contains(name) { return (self.getAttribute("class") || "").split(/\s+/).includes(name); },
    };
  }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((node) => node.textContent).join(""); }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  appendChild(node) { node.parentNode?.removeChild?.(node); node.parentNode = this; this.childNodes.push(node); return node; }
  insertBefore(node, before) { node.parentNode?.removeChild?.(node); const at = before ? this.childNodes.indexOf(before) : -1; node.parentNode = this; if (at < 0) this.childNodes.push(node); else this.childNodes.splice(at, 0, node); return node; }
  removeChild(node) { this.childNodes = this.childNodes.filter((child) => child !== node); node.parentNode = null; return node; }
  addEventListener(type, handler) { const rows = this.listeners.get(type) || []; rows.push(handler); this.listeners.set(type, rows); }
  fire(type, event = {}) { for (const handler of this.listeners.get(type) || []) handler({ preventDefault() {}, ...event }); }
  querySelectorAll(selector) {
    const className = /^\.([\w-]+)$/.exec(selector)?.[1];
    const attrName = /^\[([\w-]+)\]$/.exec(selector)?.[1];
    const result = [];
    const visit = (node) => {
      for (const child of node.children) {
        if ((className && child.classList.contains(className)) || (attrName && child.getAttribute(attrName) !== null)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function miniDocument() {
  return {
    createElement(tag) { return new MiniNode(tag, this); },
    createTextNode(text) { return new MiniNode("#text", this, String(text)); },
  };
}

test("the registry carries the ref species", () => {
  assert.ok(H.PROPERTY_CARD_KINDS.includes("ref"));
  assert.deepEqual(H.propertyCardSpecies("ref"), {
    kind: "ref", word: "Ref", tile: "ribbon", icon: "bookmark",
    band: "", temporal: false, foldDefault: true,
  });
  assert.equal(H.propertyCardAccessibleName("ref", "Attention"), "Ref: Attention");
  assert.equal(H.propertyCardAccessibleName("ref", ""), "Ref");
});

test("the ribbon tile ships in styles.css with a Ref Card region", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8",
  );
  for (const token of [
    '.bob-property-card-tile[data-tile-form="ribbon"]',
    "/* Ref Card (bob-cli-qp ref-card): start.",
    "/* Ref Card (bob-cli-qp ref-card): end.",
  ]) {
    assert.ok(css.includes(token), `styles.css carries ${token}`);
  }
});

test("ref omits a missing created stamp", () => {
  assert.equal(H.propertyCardFormatCreatedStamp(stampOptions({ kind: "ref" })).text, "");
  assert.equal(
    H.propertyCardFormatCreatedStamp(stampOptions({ kind: "ref", value: "2026-06-09" })).text,
    "created Jun 9",
  );
});

test("the ref predicate claims exactly [[ref]]", () => {
  assert.equal(H.noteCardIsRefKind({ type: "[[ref]]" }), true);
  assert.equal(H.noteCardIsRefKind({ type: "ref" }), true);
  assert.equal(H.noteCardIsRefKind({ type: ["[[ref]]"] }), true);
  assert.equal(H.noteCardIsRefKind({ type: ["[[ref]]", "[[ref]]"] }), false);
  assert.equal(H.noteCardIsRefKind({ type: ["[[ref]]", "[[project]]"] }), false);
  assert.equal(H.noteCardIsRefKind({ type: "[[prose]]" }), false);
  assert.equal(H.noteCardIsRefKind({}), false);
  assert.equal(H.noteCardIsRefKind(null), false);
  assert.equal(H.noteCardIsRefKind({ type: "[[Ref]]" }), true);
});

test("the ref coverage predicate gates the library", () => {
  assert.equal(H.noteCardIsRefLibraryPath("ref/paper.md"), true);
  assert.equal(H.noteCardIsRefLibraryPath("ref/papers/paper.md"), true);
  assert.equal(H.noteCardIsRefLibraryPath("sase_ref.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("Notes/paper.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref_history/old.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/.hidden/paper.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/x.assets/note.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/_generated/note.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/_templates/note.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/_conflicts/note.md"), false);
  assert.equal(H.noteCardIsRefLibraryPath("ref/paper (conflict 2026).md"), false);
  assert.equal(H.noteCardIsRefLibraryPath(""), false);
});

test("precedence slots ref after prose and claims only library notes", () => {
  const fm = (names) => {
    if (!names) return {};
    if (names.length === 1) return { type: `[[${names[0]}]]` };
    return { type: names.map((name) => `[[${name}]]`) };
  };
  assert.equal(H.propertyCardNoteSpecies({ path: REF, frontmatter: fm(["ref"]), today: TODAY }), "ref");
  assert.equal(H.propertyCardNoteSpecies({ path: PLAIN, frontmatter: fm(["ref"]), today: TODAY }), null);
  assert.equal(H.propertyCardNoteSpecies({ path: "sase_ref.md", frontmatter: fm(["ref"]), today: TODAY }), null);
  assert.equal(H.propertyCardNoteSpecies({ path: "ref_history/old.md", frontmatter: fm(["ref"]), today: TODAY }), null);
  assert.equal(H.propertyCardNoteSpecies({ path: "ref/x.assets/note.md", frontmatter: fm(["ref"]), today: TODAY }), null);
  assert.notEqual(H.propertyCardNoteSpecies({ path: REF, frontmatter: fm(["ref", "project"]), today: TODAY }), "ref");
  assert.equal(H.propertyCardNoteSpecies({ path: REF, frontmatter: fm(["prose"]), today: TODAY }), "prose");
  assert.equal(H.propertyCardNoteSpecies({ path: REF, frontmatter: fm(["notebook"]), today: TODAY }), "notebook");
});

test("the coordinator knows the ref mount attribute", () => {
  assert.equal(H.REF_NOTE_CARD_MOUNT_ATTR, "data-ref-source");
  const mount = (source) => ({ getAttribute: (name) => (name === source ? "ref/paper.md" : null) });
  assert.equal(H.propertyCardFrontmatterMountPath(mount("data-ref-source"), "ref"), "ref/paper.md");
});

test("the local identity model handles every reference fixture and excludes non-claims", () => {
  const notes = fixtureFiles().map((relative) => ({ relative, ...fixtureNote(relative) }));
  const claims = notes.filter((note) => H.refNoteCardModel(note));
  const rejected = notes.filter((note) => !H.refNoteCardModel(note)).map((note) => note.path).sort();
  assert.ok(claims.length >= 10, "the populated ref fixtures paint a local identity shell");
  assert.deepEqual(rejected, ["ref/ref-mixed-type.md", "ref/ref-sample.assets/note.md", "ref_history/old-capture.md", "sase_ref.md"].sort());
  const stem = H.refNoteCardModel(fixtureNote("ref-no-title.md"));
  assert.equal(stem.title.source, "stem");
  assert.equal(stem.title.fromStem, true);
  assert.ok(stem.title.text);
  const mismatch = H.refNoteCardModel(fixtureNote("ref-title-mismatch.md"));
  assert.equal(mismatch.title.text, "Chosen title");
  assert.equal(mismatch.title.range, null, "a different opening H1 remains visible");
});

test("titles adopt only a matching opening H1 and citation values keep written precision", () => {
  const blog = H.refNoteCardModel(fixtureNote("ref-finished-blog.md"));
  assert.equal(blog.title.text, "Agentic coding is straining CI");
  assert.equal(blog.title.source, "title");
  assert.equal(blog.title.range.title, blog.title.text);
  assert.equal(blog.title.range.headingLine, 16);
  assert.deepEqual(blog.byline.map(({ kind, text }) => [kind, text]), [
    ["author", "Sachin Malhotra"],
    ["source", "claude.com"],
    ["published", "Sep 14, 2026"],
  ]);
  const paper = H.refNoteCardModel(fixtureNote("ref-arxiv-paper.md"));
  assert.equal(paper.byline.find((part) => part.kind === "published").text, "Jun 2017");
  assert.equal(paper.byline.find((part) => part.kind === "published").precision, "month");
  const blocked = H.refNoteCardModel(fixtureNote("ref-blocked-chat.md"));
  assert.deepEqual(blocked.byline.find((part) => part.kind === "agent"), {
    kind: "agent", name: "research.5.final", href: null, host: null, text: "research.5.final",
  });
  const linked = H.refNoteCardModel(fixtureNote("ref-linked-agent.md"));
  assert.deepEqual(linked.byline.find((part) => part.kind === "agent"), {
    kind: "agent",
    name: "research.9n.final",
    href: "https://agents.example.com/research.9n/final",
    host: "agents.example.com",
    text: "research.9n.final",
  });
  assert.equal(H.refNoteCardPublished("2024-02-30"), null);
});

test("an audiobook byline names the narrator and a positive runtime", () => {
  const book = H.refNoteCardModel(fixtureNote("ref-audiobook.md"));
  assert.equal(book.refType, "books");
  assert.equal(book.kindWord, "Book");
  assert.deepEqual(book.byline.map(({ kind, text }) => [kind, text]), [
    ["author", "Oliver Burkeman (read by the author)"],
    ["duration", "6 h 13 min"],
    ["source", "audible.com"],
    ["published", "Aug 10, 2021"],
  ]);
  assert.equal(book.audio, "");
  assert.equal(book.listenHref, "https://www.audible.com/pd/1250834384");
  assert.equal(book.hasAccess, true);
  assert.equal(H.refNoteCardAuthorByline("Oliver Burkeman", "Jane Doe"), "Oliver Burkeman (read by Jane Doe)");
  assert.equal(H.refNoteCardAuthorByline("", "Jane Doe"), "read by Jane Doe");
  assert.equal(H.refNoteCardDurationLabel(H.refNoteCardDurationMinutes(373)), "6 h 13 min");
  assert.equal(H.refNoteCardDurationLabel(H.refNoteCardDurationMinutes(60)), "1 h");
  assert.equal(H.refNoteCardDurationLabel(H.refNoteCardDurationMinutes(13)), "13 min");
  assert.equal(H.refNoteCardDurationMinutes(0), 0);
  assert.equal(H.refNoteCardDurationMinutes(-3), 0);
  assert.equal(H.refNoteCardDurationMinutes(12.5), 0);
  assert.equal(H.refNoteCardDurationMinutes("0373"), 0);
  const otherNarrator = H.refNoteCardModel({
    path: "ref/ref-audiobook.md",
    frontmatter: {
      type: "[[ref]]",
      title: "Four Thousand Weeks",
      ref_type: "books",
      author: "Oliver Burkeman",
      narrator: "Jane Doe",
      duration_minutes: 0,
      source_url: "https://www.audible.com/pd/1250834384",
    },
  });
  assert.equal(otherNarrator.byline.find((part) => part.kind === "author").text, "Oliver Burkeman (read by Jane Doe)");
  assert.equal(otherNarrator.byline.some((part) => part.kind === "duration"), false);
});

test("local access paths and citation links reject unsafe values", () => {
  assert.deepEqual(H.refNoteCardSourceUrl("https://www.example.com/story?q=1"), {
    href: "https://www.example.com/story?q=1", host: "example.com",
  });
  for (const url of ["javascript:alert(1)", "file:///tmp/source.pdf", "//example.com/path", "not a URL"]) {
    assert.equal(H.refNoteCardSourceUrl(url), null, url);
  }
  assert.equal(H.refNoteCardVaultPath("lib/paper.pdf", ".pdf"), "lib/paper.pdf");
  for (const value of ["../paper.pdf", "/tmp/paper.pdf", "C:\\paper.pdf", "lib\\..\\paper.pdf", "lib/paper.md"]) {
    assert.equal(H.refNoteCardVaultPath(value, ".pdf"), "", value);
  }
});

test("Managed follows the sync-owned key set and leaves citation prose editable", () => {
  const managed = H.refNoteCardManagedMap({
    id: "x", ref_type: "papers", source_pdf: "lib/x.pdf", source_pdf_sha256: "abc",
    highlights_count: 4, zorg_source: "old", source_block: "^id",
    agent: "research.9n.final", agent_url: "https://agents.example.com/research.9n/final",
    duration_seconds: 45, video_format: "short", shared_at_seconds: 83,
    title: "A title", author: "A Person", url: "https://example.com", summary: "Text", topics: ["x"],
  });
  for (const key of [
    "id", "ref_type", "source_pdf", "source_pdf_sha256", "highlights_count", "zorg_source",
    "source_block", "agent", "agent_url", "duration_seconds", "video_format", "shared_at_seconds",
  ]) {
    assert.equal(managed[key], true, `${key} is Managed`);
  }
  for (const key of ["title", "author", "url", "summary", "topics"]) assert.equal(managed[key], undefined, `${key} stays editable`);
});

test("the producer byline validates raw values, degrades bad links, and keeps source independent", () => {
  assert.equal(H.refNoteCardProducerName("  research.9n.final  "), "research.9n.final");
  assert.equal(H.refNoteCardProducerName("true"), "true");
  for (const name of ["", "123", "-lead", "bad/name", "<lead>", "a\nb", "a".repeat(65)]) {
    assert.equal(H.refNoteCardProducerName(name), "", `rejects ${JSON.stringify(name)}`);
  }
  assert.deepEqual(H.refNoteCardProducerUrl(" https://Example.com/Case%2fPath?q=X#Part "), {
    href: "https://Example.com/Case%2fPath?q=X#Part", host: "example.com",
  });
  for (const url of [
    "javascript:alert(1)",
    "https://user@example.com/",
    "https://@example.com/",
    "https://example.com/bad%2",
    "https://example.com/a\\b",
    "https://example.com/a b",
    "https://example.com/‮txt",
  ]) {
    assert.equal(H.refNoteCardProducerUrl(url), null, `rejects ${url}`);
  }
  assert.deepEqual(H.refNoteCardProducer("lead", "https://example.com/%zz"), {
    name: "lead", href: null, host: null,
  });
  assert.equal(H.refNoteCardProducer("<bad>", "https://example.com/lead"), null);
  assert.equal(H.refNoteCardProducer("", null), null);
  const unsafe = H.refNoteCardModel({
    path: "ref/ref-unsafe-agent.md",
    frontmatter: {
      type: "[[ref]]", title: "Unsafe agent", ref_type: "chats",
      agent: "research.9n.final", agent_url: "https://user@example.com/lead",
      source_url: "https://user@example.com/source",
    },
  });
  const byline = unsafe.byline.find((part) => part.kind === "agent");
  assert.deepEqual([byline.name, byline.href, byline.host], ["research.9n.final", null, null]);
  assert.equal(unsafe.byline.find((part) => part.kind === "source").text, "example.com");
});

test("the producer byline links safely with an accessible name and keeps name-only text", () => {
  const doc = miniDocument();
  const linked = H.refNoteCardBuildEl(doc, H.refNoteCardModel(fixtureNote("ref-linked-agent.md")), {});
  const link = linked.querySelectorAll(".bob-ref-card-byline-agent")[0];
  assert.ok(link);
  assert.equal(link.tagName, "A");
  assert.equal(link.getAttribute("href"), "https://agents.example.com/research.9n/final");
  assert.equal(link.getAttribute("target"), "_blank");
  assert.equal(link.getAttribute("rel"), "noopener noreferrer");
  assert.equal(link.getAttribute("aria-label"), "Open SASE agent research.9n.final on agents.example.com");
  assert.equal(link.getAttribute("title"), "research.9n.final · https://agents.example.com/research.9n/final");
  assert.equal(link.textContent, "research.9n.final ↗");
  assert.equal(link.querySelectorAll(".bob-ref-card-byline-agent-glyph").length, 1);
  assert.equal(link.querySelectorAll(".bob-ref-card-byline-agent-label").length, 1);
  assert.equal(link.querySelectorAll(".bob-ref-card-byline-agent-head")[0].textContent, "research.9n");
  assert.equal(link.querySelectorAll(".bob-ref-card-byline-agent-tail")[0].textContent, ".final ↗");

  const longUndotted = H.refNoteCardBuildEl(doc, H.refNoteCardModel({
    path: "ref/ref-long-undotted.md",
    frontmatter: {
      type: "[[ref]]", title: "Long undotted agent", ref_type: "chats",
      agent: "longagentname", agent_url: "https://agents.example.com/longagentname",
    },
  }), {});
  const longLink = longUndotted.querySelectorAll(".bob-ref-card-byline-agent")[0];
  assert.equal(longLink.textContent, "longagentname ↗");
  assert.equal(longLink.querySelectorAll(".bob-ref-card-byline-agent-head")[0].textContent, "longage");
  assert.equal(longLink.querySelectorAll(".bob-ref-card-byline-agent-tail")[0].textContent, "ntname ↗");

  const shortUndotted = H.refNoteCardBuildEl(doc, H.refNoteCardModel({
    path: "ref/ref-short-undotted.md",
    frontmatter: {
      type: "[[ref]]", title: "Short undotted agent", ref_type: "chats",
      agent: "lead",
    },
  }), {});
  const shortSpan = shortUndotted.querySelectorAll(".bob-ref-card-byline-agent")[0];
  assert.equal(shortSpan.tagName, "SPAN");
  assert.equal(shortSpan.textContent, "lead");
  assert.equal(shortSpan.querySelectorAll(".bob-ref-card-byline-agent-head")[0].textContent, "lead");
  assert.equal(shortSpan.querySelectorAll(".bob-ref-card-byline-agent-tail").length, 0);

  const named = H.refNoteCardBuildEl(doc, H.refNoteCardModel(fixtureNote("ref-blocked-chat.md")), {});
  const span = named.querySelectorAll(".bob-ref-card-byline-agent")[0];
  assert.ok(span);
  assert.equal(span.tagName, "SPAN");
  assert.equal(span.textContent, "research.5.final");
  assert.equal(span.querySelectorAll(".bob-ref-card-byline-agent-glyph").length, 1);
  assert.equal(span.querySelectorAll(".bob-ref-card-byline-agent-head")[0].textContent, "research.5");
  assert.equal(span.querySelectorAll(".bob-ref-card-byline-agent-tail")[0].textContent, ".final");
  assert.ok(!span.textContent.includes("↗"));
  const plain = H.refNoteCardBuildEl(doc, H.refNoteCardModel(fixtureNote("ref-finished-blog.md")), {});
  assert.equal(plain.querySelectorAll(".bob-ref-card-byline-agent").length, 0);

  const css = fs.readFileSync(
    path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8",
  );
  assert.ok(css.includes("a.bob-ref-card-byline-agent:hover,\na.bob-ref-card-byline-agent:focus-visible"));
  assert.ok(!css.includes("\n.bob-ref-card-byline-agent:hover"));
  assert.ok(!css.includes("\n.bob-ref-card-byline-agent:focus-visible"));
  const refRegion = /\/\* Ref Card \(bob-cli-qp ref-card\): start\.[\s\S]*?\/\* Ref Card \(bob-cli-qp ref-card\): end\. \*\//.exec(css)?.[0] || "";
  const narrowMatch = /@container bob-property-card \(max-width: 420px\)\s*\{([\s\S]*?)\n\}/.exec(refRegion);
  assert.ok(narrowMatch, "narrow container query present in styles.css");
  const narrowCss = narrowMatch[1];
  assert.ok(narrowCss.includes(".bob-ref-card-byline-agent-head"));
  assert.ok(/\.bob-ref-card-byline-agent-head\s*\{[^}]*text-overflow:\s*ellipsis/.test(narrowCss));
  assert.ok(/\.bob-ref-card-byline-agent-tail\s*\{[^}]*flex:\s*none/.test(narrowCss));
  assert.ok(!/\.bob-ref-card-byline-agent\s*\{[^}]*text-overflow:\s*ellipsis/.test(narrowCss));
});

test("the shell has accessible access, readout, fold, and narrow-state slots", () => {
  const doc = miniDocument();
  let pdfTarget = "";
  let audioTarget = "";
  let collapsed = null;
  const model = H.refNoteCardModel(fixtureNote("ref-finished-blog.md"));
  const card = H.refNoteCardBuildEl(doc, model, {
    pdfMode: "highlights",
    onOpenPdf: (target) => { pdfTarget = target; },
    onListen: (target) => { audioTarget = target; },
    onToggleFold: (value) => { collapsed = value; },
  });
  assert.ok(card);
  assert.equal(card.getAttribute("role"), "group");
  assert.equal(card.querySelectorAll(".bob-property-card-tile").length, 1);
  assert.equal(card.querySelectorAll("[data-ref-lane]").length, 1);
  assert.equal(card.querySelectorAll("[data-ref-version]").length, 1);
  assert.equal(card.querySelectorAll("[data-ref-identifiers]").length, 1);
  assert.equal(card.querySelectorAll("[data-ref-annotations]").length, 1);
  const pdf = card.querySelectorAll("[data-ref-pdf]")[0];
  const audio = card.querySelectorAll("[data-ref-audio]")[0];
  pdf.fire("click");
  audio.fire("click");
  assert.equal(pdfTarget, "lib/agentic-coding-ci.pdf");
  assert.equal(audioTarget, "lib/agentic-coding-ci.mp3");
  assert.ok(pdf.getAttribute("aria-label").includes("Highlights"));
  card.querySelectorAll(".bob-ref-card-fold")[0].fire("click");
  assert.equal(collapsed, true);

  const noAccess = H.refNoteCardBuildEl(doc, H.refNoteCardModel(fixtureNote("ref-blocked-paper.md")));
  assert.equal(noAccess.querySelectorAll("[data-ref-access-row]").length, 0);

  const audiobook = H.refNoteCardBuildEl(doc, H.refNoteCardModel(fixtureNote("ref-audiobook.md")));
  const listen = audiobook.querySelectorAll("[data-ref-listen]")[0];
  assert.ok(listen);
  assert.equal(listen.tagName, "A");
  assert.equal(listen.getAttribute("href"), "https://www.audible.com/pd/1250834384");
  assert.equal(listen.getAttribute("target"), "_blank");
  assert.equal(listen.getAttribute("rel"), "noopener noreferrer");
  assert.equal(audiobook.querySelectorAll("[data-ref-audio]").length, 0);

  const episode = H.refNoteCardBuildEl(doc, H.refNoteCardModel({
    path: "ref/ref-spotify-episode.md",
    frontmatter: {
      type: "[[ref]]",
      title: "A podcast episode",
      ref_type: "podcasts",
      source_url: "https://open.spotify.com/episode/abc123?si=1",
    },
  }));
  const episodeListen = episode.querySelectorAll("[data-ref-listen]")[0];
  assert.equal(episodeListen.getAttribute("href"), "https://open.spotify.com/episode/abc123?si=1");
  assert.equal(H.refNoteCardIsSpotifyEpisode(H.refNoteCardSourceUrl("https://open.spotify.com/show/abc")), false);
  const blog = H.refNoteCardBuildEl(doc, H.refNoteCardModel({
    path: "ref/ref-finished-blog.md",
    frontmatter: {
      type: "[[ref]]",
      title: "A blog",
      ref_type: "blogs",
      source_url: "https://example.com/post",
    },
  }));
  assert.equal(blog.querySelectorAll("[data-ref-listen]").length, 0);
  assert.equal(blog.querySelectorAll("[data-ref-access-row]").length, 0);
});

test("a reading copy's Printed-from strip sits below the details, visible on a compact card", () => {
  const doc = miniDocument();
  const model = H.refNoteCardModel(fixtureNote("ref-finished-blog.md"));
  const plain = H.refNoteCardBuildEl(doc, model, {});
  assert.equal(plain.querySelectorAll("[data-ref-printed-from]").length, 0, "no history, no strip");
  let opened = 0;
  const printedFrom = {
    versionId: "2026-12-13_2012--aaaaaaaaaaaa", ordinal: 6, subject: "drafts/post.md", route: "drafts/post",
    details: ["Dec 13", "2 newer versions"], compare: true, tooltip: "Printed from v6 of drafts/post.md",
  };
  const card = H.refNoteCardBuildEl(doc, model, { collapsed: true, printedFrom, onOpenPrintedFrom: () => { opened += 1; } });
  const strip = card.querySelectorAll("[data-ref-printed-from]")[0];
  assert.ok(strip);
  assert.equal(strip.textContent, "PRINTED FROM v6 · Dec 13 · 2 newer versions · Changes since");
  assert.equal(card.children.indexOf(strip), card.children.indexOf(card.querySelectorAll(".bob-ref-card-details")[0]) + 1);
  assert.equal(card.querySelectorAll(".bob-ref-card-details")[0].getAttribute("hidden"), "", "details fold away");
  strip.querySelectorAll(".bob-ref-card-printed-from-changes")[0].fire("click");
  assert.equal(opened, 1);
  const host = Object.create(LedgerToolsPlugin.prototype);
  const signature = (options) => host.refNoteCardSignature(model, {}, options);
  assert.notEqual(signature({ printedFrom }), signature({}), "a strip change rebuilds the card");
  assert.equal(signature({ printedFrom }), signature({ printedFrom: { ...printedFrom } }));
});

test("the Ref host eligibility follows the active host and title key routes to title", () => {
  const host = new H.BobLedgerToolsRefNoteCardMixin();
  const note = fixtureNote("ref-finished-blog.md");
  host.refNoteCardActive = false;
  assert.equal(host.refNoteCardEligible(note.path, note.frontmatter), false);
  host.refNoteCardActive = true;
  assert.equal(host.refNoteCardEligible(note.path, note.frontmatter), true);
  assert.equal(host.refNoteCardEligible("Notes/paper.md", note.frontmatter), false);

  let registration;
  let editor;
  host.registerPropertyCard = (value) => { registration = value; return true; };
  host.openPropertyEditor = (value) => { editor = value; };
  assert.equal(host.refNoteCardRegisterTitleKey(), true);
  assert.equal(registration.kind, "ref");
  assert.equal(registration.match({ path: note.path, frontmatter: note.frontmatter }), true);
  registration.open({ path: note.path });
  assert.deepEqual(editor, { filePath: note.path, key: "title" });
});

test("PDF opens through the macOS Highlights API when present and otherwise through Obsidian", async () => {
  const host = new H.BobLedgerToolsRefNoteCardMixin();
  const opened = [];
  const fallback = [];
  host.app = {
    workspace: { openLinkText: (...args) => { fallback.push(args); } },
    plugins: { plugins: { "bob-navigation-hotkeys": { api: { openReferencePdf: (target) => { opened.push(target); } } } } },
  };
  platform.isMacOS = true;
  assert.equal(host.refNoteCardPdfMode(), "highlights");
  assert.equal(host.refNoteCardOpenPdf("ref/paper.md", "lib/paper.pdf"), true);
  await Promise.resolve();
  assert.deepEqual(opened, ["lib/paper.pdf"]);
  platform.isMacOS = false;
  assert.equal(host.refNoteCardPdfMode(), "obsidian");
  assert.equal(host.refNoteCardOpenPdf("ref/paper.md", "lib/paper.pdf"), true);
  assert.deepEqual(fallback, [["lib/paper.pdf", "ref/paper.md", true]]);
  assert.equal(host.refNoteCardOpenPdf("ref/paper.md", "../escape.pdf"), false);
});

test("Ref Card gg, k, and Up stop at the first visible body line while the card owns the frontmatter", () => {
  const host = new H.BobLedgerToolsRefNoteCardMixin();
  host.app = { vault: { getConfig: (key) => key === "vimMode" } };
  host.refNoteCardLivePath = () => "ref/ref-finished-blog.md";
  let owned = true;
  host.refNoteCardNavigationOwned = () => owned;
  host.homeCardVisibleBodyLine = () => ({ from: 120 });
  const deferred = [];
  host.refNoteCardNavigationDefer = (callback) => { deferred.push(callback); };
  const settle = () => { while (deferred.length) deferred.shift()(); };
  const view = {
    dom: {},
    state: { selection: { main: { head: 120 } } },
    dispatch(spec) { this.state.selection.main.head = spec.selection.anchor; },
  };
  const key = (name) => {
    const event = { key: name, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    return { event, handled: host.refNoteCardHandleVisibleBodyNavigation(event, view) };
  };

  assert.equal(key("Escape").handled, false);
  view.state.selection.main.head = 300;
  assert.equal(key("g").handled, false);
  const gg = key("g");
  assert.equal(gg.handled, true, "the second g schedules the body-start landing");
  assert.equal(gg.event.defaultPrevented, false, "Vim still runs its own gg");
  view.state.selection.main.head = 8; // Vim's gg put the cursor in the hidden frontmatter
  settle();
  assert.equal(view.state.selection.main.head, 120, "gg lands on the visible body, not the hidden frontmatter");
  assert.equal(key("k").handled, true, "k at the body start is guarded");
  view.state.selection.main.head = 60; // the motion landed on the hidden title separator
  settle();
  assert.equal(view.state.selection.main.head, 120);
  assert.equal(key("ArrowUp").handled, true);
  settle();
  assert.equal(view.state.selection.main.head, 120, "a motion that stays in the body is left alone");
  view.state.selection.main.head = 200;
  assert.equal(key("k").handled, false, "k below the body start is ordinary Vim");

  key("i");
  assert.equal(key("g").handled, false, "insert-mode g is typed, never swallowed");
  assert.equal(key("g").handled, false);

  owned = false;
  key("Escape");
  view.state.selection.main.head = 120;
  assert.equal(key("ArrowUp").handled, false, "without frontmatter ownership the editor moves normally");
});

test("Ref Card gg requests the header reveal while k stays quiet", async () => {
  const host = new H.BobLedgerToolsRefNoteCardMixin();
  host.app = { vault: { getConfig: (key) => key === "vimMode" } };
  host.refNoteCardLivePath = () => "ref/ref-finished-blog.md";
  host.refNoteCardNavigationOwned = () => true;
  host.homeCardVisibleBodyLine = () => ({ from: 120 });
  const deferred = [];
  host.refNoteCardNavigationDefer = (callback) => { deferred.push(callback); };
  const settle = () => { while (deferred.length) deferred.shift()(); };
  let measures = 0;
  const view = {
    dom: { isConnected: true },
    state: { selection: { main: { head: 300 } } },
    scrollDOM: {
      scrollTop: 600,
      clientHeight: 400,
      getBoundingClientRect: () => ({ top: 0 }),
    },
    documentTop: -500,
    lineBlockAt: () => ({ bottom: 520 }),
    requestMeasure: ({ read, write }) => {
      measures += 1;
      const measured = read(view);
      write(measured, view);
    },
    dispatch(spec) { this.state.selection.main.head = spec.selection.anchor; },
  };
  const key = (name) => {
    const event = { key: name, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
    return host.refNoteCardHandleVisibleBodyNavigation(event, view);
  };
  key("Escape");
  assert.equal(key("g"), false);
  assert.equal(key("g"), true, "second g takes the gg path");
  view.state.selection.main.head = 8;
  settle();
  assert.equal(view.state.selection.main.head, 120, "gg clamps to the visible body");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(measures, 1, "gg requests one header reveal even after the clamp");

  measures = 0;
  view.state.selection.main.head = 120;
  assert.equal(key("k"), true, "k at the body start is guarded");
  settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(measures, 0, "k never requests the reveal");
});

test("duration_seconds prefers seconds labels and falls back to minutes", () => {
  assert.equal(H.refNoteCardDurationSecondsLabel(H.refNoteCardDurationSeconds(45)), "45 sec");
  assert.equal(H.refNoteCardDurationSecondsLabel(H.refNoteCardDurationSeconds(60)), "1 min");
  assert.equal(H.refNoteCardDurationSecondsLabel(H.refNoteCardDurationSeconds(900)), "15 min");
  assert.equal(H.refNoteCardDurationSecondsLabel(H.refNoteCardDurationSeconds(8820)), "2 h 27 min");
  assert.equal(H.refNoteCardDurationSecondsLabel(H.refNoteCardDurationSeconds(3600)), "1 h 0 min");
  assert.equal(H.REF_NOTE_CARD_MANAGED_KEYS.duration_seconds, true);
  assert.equal(H.REF_NOTE_CARD_MANAGED_KEYS.video_format, true);
  assert.equal(H.REF_NOTE_CARD_MANAGED_KEYS.shared_at_seconds, true);
  const seconds = H.refNoteCardModel({
    path: "ref/videos/clip.md",
    frontmatter: {
      type: "[[ref]]",
      title: "A video",
      ref_type: "videos",
      duration_seconds: 45,
      duration_minutes: 13,
      source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    },
  });
  assert.equal(seconds.byline.find((part) => part.kind === "duration").text, "45 sec");
  const minutes = H.refNoteCardModel({
    path: "ref/videos/clip.md",
    frontmatter: {
      type: "[[ref]]",
      title: "A video",
      ref_type: "videos",
      duration_minutes: 13,
      source_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    },
  });
  assert.equal(minutes.byline.find((part) => part.kind === "duration").text, "13 min");
});

test("videos Ref Cards paint Watch chips, a Short pill, and never Listen", () => {
  const doc = miniDocument();
  const video = H.refNoteCardModel({
    path: "ref/videos/clip.md",
    frontmatter: {
      type: "[[ref]]",
      title: "A video",
      ref_type: "videos",
      source_url: "https://youtu.be/dQw4w9WgXcQ?t=83",
      source_pdf: "lib/videos/clip.pdf",
      narrator: "A Channel",
      video_format: "short",
      shared_at_seconds: 83,
    },
  });
  assert.equal(video.kindWord, "Video");
  assert.equal(video.icon, "video");
  assert.equal(video.videoId, "dQw4w9WgXcQ");
  assert.equal(video.isShort, true);
  assert.equal(video.sharedAtSeconds, 83);
  assert.equal(video.watchHref, "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=83s");
  assert.equal(video.watchStartHref, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(video.listenHref, "");
  assert.equal(video.hasAccess, true);
  const card = H.refNoteCardBuildEl(doc, video, {});
  assert.equal(card.getAttribute("data-ref-short"), "true");
  assert.equal(card.querySelectorAll(".bob-property-card-pill")[0].textContent, "Short");
  const watch = card.querySelectorAll("[data-ref-watch]")[0];
  const start = card.querySelectorAll("[data-ref-watch-start]")[0];
  const pdf = card.querySelectorAll("[data-ref-pdf]")[0];
  assert.equal(watch.tagName, "A");
  assert.equal(watch.getAttribute("href"), video.watchHref);
  assert.equal(watch.getAttribute("target"), "_blank");
  assert.equal(watch.getAttribute("rel"), "noopener noreferrer");
  assert.equal(watch.textContent, "▶ Watch · 1:23");
  assert.equal(start.textContent, "From start ↗");
  assert.equal(start.getAttribute("href"), video.watchStartHref);
  assert.ok(card.querySelectorAll("[data-ref-copy-moment]")[0]);
  assert.ok(pdf, "PDF stays after Watch");
  assert.equal(card.querySelectorAll("[data-ref-listen]").length, 0);
  assert.equal(H.refNoteCardYoutubeVideo("https://music.youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(H.refNoteCardYoutubeVideo("https://user@youtube.com/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(H.refNoteCardYoutubeVideo("https://www.youtube.com:8080/watch?v=dQw4w9WgXcQ"), null);
  assert.equal(H.refNoteCardYoutubeVideo("javascript:alert(1)"), null);
  assert.equal(H.refNoteCardYoutubeVideo("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ").id, "dQw4w9WgXcQ");
  assert.equal(H.refNoteCardYoutubeVideo("https://m.youtube.com/watch?v=dQw4w9WgXcQ").id, "dQw4w9WgXcQ");
});
