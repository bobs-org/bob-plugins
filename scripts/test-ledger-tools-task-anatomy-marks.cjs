// Task anatomy link and wire marks (bob-cli-sq.6 link-marks): pure helpers
// behind the one-identity-per-row rule, the quiet chip labels, and the
// glyph and wrap-fix stylesheet contract (docs/task-anatomy.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownRenderChild: EmptyClass,
      MarkdownView: EmptyClass,
      Notice: EmptyClass,
      Plugin: EmptyClass,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: class EditorView {},
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers } = LedgerToolsPlugin;
Module._load = originalLoad;

const STYLES = fs.readFileSync(
  path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"),
  "utf8",
);

class MiniNode {
  constructor(tagName, nodeType = 1, nodeValue = "") {
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.nodeType = nodeType;
    this.nodeValue = nodeValue;
    this.attributes = {};
    this.childNodes = [];
    this.parentNode = null;
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, ref) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const at = ref ? this.childNodes.indexOf(ref) : -1;
    if (at < 0) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((node) => node !== child);
    child.parentNode = null;
    return child;
  }
  get firstChild() { return this.childNodes[0] || null; }
  get textContent() {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((node) => node.textContent).join("");
  }
  set textContent(value) {
    this.childNodes = [];
    this.appendChild(new MiniNode("#text", 3, String(value)));
  }
}

class MiniDoc {
  createElement(tag) { return new MiniNode(tag); }
  createTextNode(text) { return new MiniNode("#text", 3, String(text)); }
}

const byClass = (root, name) => {
  const found = [];
  const visit = (node) => {
    for (const child of node.childNodes || []) {
      if (child.nodeType === 1 && String(child.getAttribute("class") || "").split(/\s+/).includes(name)) found.push(child);
      visit(child);
    }
  };
  visit(root);
  return found;
};

const range = (line, role, kind) => {
  const found = helpers.taskAnatomyEmojiRange(line, role, kind);
  return found ? line.slice(found.from, found.to) : null;
};

test("identity emoji ranges cover log headers, every link kind, and wires", () => {
  assert.equal(range("\t- 🗓️ **SCHEDULE LOG**", "log-header", "schedule"), "🗓️ ");
  assert.equal(range("  - ❌ **CANCEL LOG**", "log-header", "cancel"), "❌ ");
  assert.equal(range("\t- 📬 **REOPEN LOG**", "log-header", "reopen"), "📬 ");
  assert.equal(range("\t- 🗓 **SCHEDULE LOG**", "log-header", "schedule"), "🗓 ", "VS16 is optional");
  assert.equal(range("\t- **ROTTEN LOG**", "log-header", "rotten"), null, "an emoji-less legacy header has nothing to hide");
  assert.equal(range("\t- ⛓️ **DEPENDS ON:** [[#^a]]", "link", "depends-on"), "⛓️ ");
  assert.equal(range("\t- 🪢 **LINKS:** [[#^a]]", "link", "links"), "🪢 ");
  assert.equal(range("\t- 🔗 **LINKS TO:** [[#^a]]", "link", "links"), "🔗 ", "legacy LINKS TO glyph");
  assert.equal(range("\t- 🪢 **LINKED FROM:** [[#^a]]", "link", "linked-from"), "🪢 ");
  assert.equal(range("\t- 🧱 **BLOCKS:** [[#^a]]", "link", "blocks"), "🧱 ");
  assert.equal(range("\t- 🧱 **MOVED:** [[#^a]]", "link", "moved"), "🧱 ");
  assert.equal(range("\t- 🧩 **Sub-projects:** [[#^a]]", "link", "subprojects"), "🧩 ");
  assert.equal(range("\t- 🧱 **LINKS:** [[#^a]]", "link", "links"), null, "a mismatched emoji is never hidden");
  assert.equal(range("\t- **DEPENDS ON:** [[#^a]]", "link", "depends-on"), null);
  const wire = "\t- [[mail/2026/thread|✉️ Mail thread]]";
  const found = helpers.taskAnatomyEmojiRange(wire, "wire", "");
  assert.deepEqual(found, { from: wire.indexOf("✉"), to: wire.indexOf("Mail") }, "wire range is the alias's leading emoji");
  assert.equal(range("\t- [[mail/2026/thread|Mail thread]]", "wire", ""), null);
  assert.equal(range("\t- [[mail/2026/thread]]", "wire", ""), null, "an alias-less wire has no emoji");
  assert.equal(range("\t- ✉️ [[mail/2026/thread]]", "wire", ""), null, "only the alias is the wire's identity text");
  assert.equal(range("\t- 🅰️ **ANSWER:** *2026-12-21 10:02* — yes", "answer", ""), "🅰️ ");
  assert.equal(range("\t- 🅰 **ANSWER:** yes", "answer", ""), "🅰 ", "VS16 is optional on an answer too");
  assert.equal(range("\t- **ANSWER:** yes", "answer", ""), null, "an answer without its emoji is a plain note");
  assert.equal(range("\t- 🅰️ **ANSWER:** yes", "link", "links"), null);
  assert.equal(range("\t- ⚠️ AGENT: blocked · unblock it", "warning", "agent"), "⚠️ ");
  assert.equal(range("\t- ⚠️ **GMAIL ROUTE:** `#/x` unknown", "warning", "gmail-route"), "⚠️ ");
  assert.equal(range("\t- ⚠️ **KEEP ROUTE:** No project", "warning", "keep-route"), "⚠️ ");
  assert.equal(range("plain paragraph", "link", "links"), null);
  assert.equal(helpers.taskAnatomyEmojiRange(null, "note", null), null);
  assert.deepEqual(
    helpers.taskAnatomyLogEmojiRange("\t- 🛠️ **WORK LOG**", "work"),
    helpers.taskAnatomyEmojiRange("\t- 🛠️ **WORK LOG**", "log-header", "work"),
    "the log-header shim keeps its contract",
  );
});

test("chip labels carry their emoji in a hideable span with unchanged text", () => {
  const doc = new MiniDoc();
  for (const text of ["⛓ depends on", "🧱 blocks", "🧱 was blocking", "🧱 moved", "🪢 links to", "🪢 linked from"]) {
    const label = doc.createElement("span");
    helpers.dependencyChipLabelFill(doc, label, text);
    assert.equal(label.textContent, text, text + " keeps its text content");
    const emoji = byClass(label, "bob-link-label-emoji");
    assert.equal(emoji.length, 1, text + " wraps one emoji");
    assert.equal(emoji[0].textContent, text.slice(0, text.indexOf(" ") + 1));
  }
  const plain = doc.createElement("span");
  helpers.dependencyChipLabelFill(doc, plain, "relations");
  assert.equal(plain.textContent, "relations");
  assert.equal(byClass(plain, "bob-link-label-emoji").length, 0);
});

test("Live Preview chip widgets build the quiet label", () => {
  const doc = new MiniDoc();
  const rows = [
    helpers.buildDependencyChipElement(doc, { chips: [], summary: "" }, {}),
    helpers.buildBlocksChipElement(doc, { label: "🧱 blocks", chips: [] }, {}),
    helpers.buildRelationChipElement(doc, { label: "🪢 linked from", direction: "from", chips: [], groups: { relations: { chips: [] }, mentions: { chips: [] } } }, {}),
  ];
  const expected = ["⛓ depends on", "🧱 blocks", "🪢 linked from"];
  rows.forEach((row, index) => {
    assert.ok(row, expected[index] + " row builds");
    const label = byClass(row, "bob-dep-label")[0];
    assert.equal(label.textContent, expected[index]);
    assert.equal(byClass(label, "bob-link-label-emoji").length, 1);
  });
});

test("Reading rows receive one quiet label after the native list chrome", () => {
  const doc = new MiniDoc();
  const li = doc.createElement("li");
  const bullet = doc.createElement("span");
  bullet.setAttribute("class", "list-bullet");
  li.appendChild(bullet);
  const wrapped = doc.createElement("span");
  wrapped.setAttribute("data-bob-anatomy-source-emoji", "true");
  wrapped.appendChild(doc.createTextNode("🪢 "));
  li.appendChild(wrapped);
  const strong = doc.createElement("strong");
  strong.appendChild(doc.createTextNode("LINKED FROM:"));
  li.appendChild(strong);
  const label = helpers.dependencyReadingInsertLabel(li, doc, "🪢 linked from", "bob-dep-label bob-relation-label");
  assert.ok(label);
  assert.equal(li.childNodes[0], bullet, "the native bullet stays first");
  assert.equal(li.childNodes[1], label, "the label follows the native chrome");
  assert.equal(li.childNodes[2].nodeType, 3, "an anatomy emoji wrapper is unwrapped for chrome blanking");
  assert.equal(li.childNodes[2].nodeValue, "🪢 ");
  assert.equal(label.textContent, "🪢 linked from");
  assert.equal(label.getAttribute("aria-hidden"), "true");
  assert.equal(helpers.dependencyReadingInsertLabel(li, doc, "🪢 linked from"), label, "a second pass reuses the label");
  assert.equal(byClass(li, "bob-dep-label").length, 1);
  assert.equal(helpers.dependencyReadingInsertLabel(null, doc, "x"), null);
});

test("the mark model is cached per document version and keeps only marked roles", () => {
  const text = [
    "- [ ] #task Owner ^owner",
    "\t- 🪢 **LINKED FROM:** [[#^other]]",
    "\t```sase",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- Decoy entry",
    "\t```",
    "\t- a note",
    "\t- [[mail/thread|✉️ Thread]]",
    "\t- 🗓️ **SCHEDULE LOG**",
    "\t\t- *2026-11-26* — entry",
    "\t- ⚠️ AGENT: blocked · unblock it",
    "\t\t- ⚠️ AGENT: blocked · unblock it",
  ].join("\n");
  const doc = { toString: () => text };
  const model = helpers.taskAnatomyMarkModelForDoc(doc);
  assert.equal(helpers.taskAnatomyMarkModelForDoc(doc), model, "one model per document object");
  assert.deepEqual(model.marked.map((row) => row.role), ["link", "sase-block", "wire", "log-header", "log-entry", "warning"]);
  assert.equal(model.byLine.get(11).role, "note", "the same text below another row stays dotted");
  assert.equal(model.byLine.get(2).role, "sase-block");
  for (const i of [3, 4, 5]) assert.equal(model.byLine.has(i), false, "payload and closer stay unmarked");
  assert.ok(model.marked.every((row, index, all) => index === 0 || all[index - 1].lineIndex < row.lineIndex));
  assert.deepEqual([...model.counts], [[model.marked[3].lineIndex, 1]]);
  assert.equal(helpers.taskAnatomyMarkModelForDoc(null), null);
});

// The x range of each subpath, for paths drawn with M, L and l only.
function strokeSpans(d) {
  return d.split("M").slice(1).map((subpath) => {
    const xs = [];
    let x = 0;
    for (const [, command, points] of ("L" + subpath).matchAll(/([Ll])([^Ll]*)/g)) {
      const numbers = points.trim().split(/\s+/).map(Number);
      assert.ok(numbers.length % 2 === 0 && numbers.every(Number.isFinite), "readable path: " + d);
      for (let i = 0; i < numbers.length; i += 2) xs.push(x = command === "l" ? x + numbers[i] : numbers[i]);
    }
    return { left: Math.min(...xs), right: Math.max(...xs) };
  });
}

function bracketsStandApart(d, strokeWidth) {
  const [open, close, ...rest] = strokeSpans(d);
  assert.equal(rest.length, 0, "one stroke per bracket");
  return open.right + strokeWidth < close.left;
}

test("every answer, warning, link, wire and SASE glyph is in the 16×16 stroke family", () => {
  for (const kind of ["depends-on", "links", "linked-from", "blocks", "moved", "subprojects", "wire", "sase-block", "answer", "warning"]) {
    const match = STYLES.match(new RegExp("--bob-anatomy-glyph-" + kind + ": url\\(\"([^\"]+)\"\\);"));
    assert.ok(match, kind + " glyph is declared");
    const svg = decodeURIComponent(match[1].replace(/^data:image\/svg\+xml,/, ""));
    assert.match(svg, /viewBox='0 0 16 16'/, kind + " viewBox");
    assert.match(svg, /fill='none'/, kind + " fill");
    assert.match(svg, /stroke-width='1\.75'/, kind + " stroke width");
    assert.match(svg, /stroke-linecap='round'/, kind + " caps");
    assert.match(svg, /stroke-linejoin='round'/, kind + " joins");
    if (kind === "sase-block") {
      const d = svg.match(/ d='([^']+)'/)[1];
      assert.equal(d, "M6 3.5 1.5 8l4.5 4.5 M10 3.5l4.5 4.5L10 12.5");
      assert.ok(bracketsStandApart(d, 1.75), "the brackets read as < >");
      assert.ok(!bracketsStandApart("M10 3.5 5.5 8l4.5 4.5 M6 3.5l4.5 4.5L6 12.5", 1.75), "crossed strokes fail");
      assert.ok(STYLES.includes("--bob-anatomy-ink-sase-block: var(--text-muted);"));
      assert.ok(STYLES.includes("--bob-anatomy-opacity-sase-block: 0.95;"));
    }
    assert.match(
      STYLES,
      ["answer", "warning", "wire", "sase-block"].includes(kind)
        ? new RegExp("\\[data-bob-anatomy-role=\"" + kind + "\"\\] \\{\\n  --bob-anatomy-mask: var\\(--bob-anatomy-glyph-" + kind + "\\);")
        : new RegExp("\\[data-bob-anatomy-role=\"link\"\\]\\[data-bob-anatomy-kind=\"" + kind + "\"\\] \\{\\n  --bob-anatomy-mask: var\\(--bob-anatomy-glyph-" + kind + "\\);"),
      kind + " row wears its glyph",
    );
  }
  for (const tier of ["link-authored", "log-header", "link-generated", "link-frozen", "log-entry"]) {
    assert.match(STYLES, new RegExp("--bob-anatomy-ink-" + tier + ": var\\(--text-(muted|faint)\\);"), tier + " ink");
    assert.match(STYLES, new RegExp("--bob-anatomy-opacity-" + tier + ": [0-9.]+;"), tier + " opacity");
  }
});

test("the answer and a warning outrank every other mark, fade with their task and yield in forced colors", () => {
  for (const role of ["answer", "warning"]) {
    assert.ok(STYLES.includes(`--bob-anatomy-ink-${role}: var(--text-normal);`), `${role}: the strongest ink`);
    assert.ok(STYLES.includes(`--bob-anatomy-opacity-${role}: 1;`), `${role}: full strength`);
  }
  assert.match(STYLES, /\[data-bob-anatomy-owner-state="done"\][^{]*\{\n {2}--bob-anatomy-owner-fade: 0\.58;/, "one fade for every role");
  assert.match(STYLES, /@media \(forced-colors: active\) \{\n {2}body\.bob-task-anatomy-marks \[data-bob-anatomy-role\]:is\(\[data-bob-anatomy-role="answer"\], \[data-bob-anatomy-role="warning"\],[^{]*\{\n {4}--bob-anatomy-ink: CanvasText !important;/);
});

test("log typography stays one step below drawers in both views", () => {
  for (const [name, value] of Object.entries({
    "--bob-anatomy-log-label-size": "0.76em",
    "--bob-anatomy-log-label-weight": "500",
    "--bob-anatomy-log-label-tracking": "0.06em",
    "--bob-anatomy-log-label-rise": "0.08em",
    "--bob-anatomy-log-glyph-size": "0.8em 0.8em",
    "--bob-anatomy-ink-log-text": "var(--text-muted)",
  })) assert.ok(STYLES.includes(name + ": " + value + ";"), name + " value");

  assert.match(STYLES, /\[data-bob-anatomy-role\] \{\n  --bob-anatomy-owner-fade: 1;\n  --bob-anatomy-mask-size: contain;/, "every role resets its marker mask size");
  assert.match(STYLES, /\[data-bob-anatomy-role="log-header"\] \{\n  --bob-anatomy-ink: var\(--bob-anatomy-ink-log-header\);\n  --bob-anatomy-opacity: var\(--bob-anatomy-opacity-log-header\);\n  --bob-anatomy-mask-size: var\(--bob-anatomy-log-glyph-size\);/, "log headers set the smaller mask size");
  assert.equal((STYLES.match(/center \/ var\(--bob-anatomy-mask-size, contain\) no-repeat/g) || []).length, 4, "both views size both mask declarations");
  assert.match(STYLES, /\.cm-line\[data-bob-anatomy-role="log-header"\] \.cm-strong \{[^}]*font-size: var\(--bob-anatomy-log-label-size\);[^}]*font-weight: var\(--bob-anatomy-log-label-weight\);[^}]*letter-spacing: var\(--bob-anatomy-log-label-tracking\);[^}]*vertical-align: var\(--bob-anatomy-log-label-rise\);/s, "Live Preview uses all archive-label values");
  assert.match(STYLES, /li\[data-bob-anatomy-role="log-header"\] >[^{}]*strong \{[^}]*font-size: var\(--bob-anatomy-log-label-size\);[^}]*font-weight: var\(--bob-anatomy-log-label-weight\);[^}]*letter-spacing: var\(--bob-anatomy-log-label-tracking\);[^}]*vertical-align: var\(--bob-anatomy-log-label-rise\);/s, "Reading view uses all archive-label values");
  assert.equal((STYLES.match(/font-size: var\(--bob-anatomy-log-label-size\);\n  vertical-align: var\(--bob-anatomy-log-label-rise\);/g) || []).length, 2, "folded counts match the archive-label size and rise in both views");
  assert.match(STYLES, /\.cm-line\[data-bob-anatomy-role="log-entry"\] \{\n  color: var\(--bob-anatomy-ink-log-text\);/, "Live Preview log rows use muted text ink");
  assert.match(STYLES, /li\[data-bob-anatomy-role="log-entry"\] \{\n  color: var\(--bob-anatomy-ink-log-text\);/, "Reading view log rows use muted text ink");
  for (const match of STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (match[1].includes("bob-task-drawer-marks")) {
      assert.doesNotMatch(match[2], /--bob-anatomy-log-/, "drawer rules do not use log typography properties");
    }
  }
});

test("the chip-label emoji hides only on anatomy link rows under the gate", () => {
  assert.match(
    STYLES,
    /body\.bob-task-anatomy-marks \.cm-line\[data-bob-anatomy-role="link"\] \.bob-dep-label \.bob-link-label-emoji,\nbody\.bob-task-anatomy-marks \.markdown-preview-view li\[data-bob-anatomy-role="link"\] > \.bob-dep-label \.bob-link-label-emoji \{\n {2}display: none;/,
  );
  assert.doesNotMatch(STYLES, /^\.bob-link-label-emoji\s*\{[^}]*display:\s*none/m, "never hidden without the gate");
});

test("the Live Preview chip row is bounded beside its marker, always on", () => {
  assert.match(STYLES, /\n\.cm-line \.bob-dep-row \{\n {2}max-width: calc\(100% - 1\.5em\);\n\}/);
});

test("opener rows pill the fence machine, ghost the default, and warn on unknown names", () => {
  const { taskAnatomySasePillAttrs, BobLedgerToolsTaskAnatomyMarksMixin } = helpers;
  const parsed = { agents: { writer: "athena", machines: [
    { name: "athena", label: "home server", color: "blue" },
    { name: "apollo", label: "rendezvous server", color: "orange", key: "p" },
  ] } };
  const machineOptions = { parsed };
  const armed = "- [ ] #task Fix me #agent ^fix";
  const idle = "- [ ] #task Fix me ^fix";
  assert.deepEqual(taskAnatomySasePillAttrs(armed, "apollo", machineOptions), {
    "data-bob-sase-machine": "apollo",
    "data-bob-sase-machine-kind": "named",
    "data-bob-sase-machine-color": "orange",
  });
  assert.deepEqual(taskAnatomySasePillAttrs(armed, null, machineOptions), {
    "data-bob-sase-machine": "athena",
    "data-bob-sase-machine-kind": "default",
    "data-bob-sase-machine-color": "blue",
  });
  assert.equal(taskAnatomySasePillAttrs(idle, null, machineOptions), null);
  assert.deepEqual(taskAnatomySasePillAttrs(idle, "zeus", machineOptions), {
    "data-bob-sase-machine": "zeus",
    "data-bob-sase-machine-kind": "unknown",
  });
  assert.equal(taskAnatomySasePillAttrs(armed, "apollo", { fsModule: null }), null);
  // Reading rows apply and clear the pill attributes with the anatomy set.
  const mixin = Object.create(BobLedgerToolsTaskAnatomyMarksMixin.prototype);
  const li = new MiniDoc().createElement("li");
  const row = { role: "sase-block", kind: null, origin: null, ownerState: "open", depth: 1 };
  mixin.taskAnatomyApplyRenderedRow(li, row, 0, taskAnatomySasePillAttrs(armed, "apollo", machineOptions));
  assert.equal(li.getAttribute("data-bob-anatomy-role"), "sase-block");
  assert.equal(li.getAttribute("data-bob-sase-machine"), "apollo");
  assert.equal(li.getAttribute("data-bob-sase-machine-kind"), "named");
  assert.equal(li.getAttribute("data-bob-sase-machine-color"), "orange");
  mixin.taskAnatomyClearRenderedRow(li);
  assert.equal(li.getAttribute("data-bob-anatomy-role"), null);
  assert.equal(li.getAttribute("data-bob-sase-machine"), null);
  assert.equal(li.getAttribute("data-bob-sase-machine-kind"), null);
  assert.equal(li.getAttribute("data-bob-sase-machine-color"), null);
  // Stylesheet contract: one pill after the opener in both views, hued by
  // machine color, dim for the default ghost, dashed for unknown names.
  assert.match(STYLES, /li\[data-bob-sase-machine\]::after \{\n {2}content: "@" attr\(data-bob-sase-machine\);/);
  assert.match(STYLES, /li\[data-bob-sase-machine-color="orange"\]::after \{\n {2}color: var\(--color-orange\);\n\}/);
  assert.match(STYLES, /li\[data-bob-sase-machine-kind="default"\]::after \{\n {2}border-color: transparent;\n {2}opacity: 0\.7;\n\}/);
  assert.match(STYLES, /li\[data-bob-sase-machine-kind="unknown"\]::after \{\n {2}border-style: dashed;/);
});
