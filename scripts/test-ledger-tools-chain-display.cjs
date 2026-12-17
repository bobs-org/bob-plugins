// Chain display (phase chain_display): date-anchored `recurred from` /
// `recurred to` chips, the traveling-drawer repeat flag, the muted
// `once` pill flag, and the Task Card recurrence header.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class MiniEl {
  constructor(tag) {
    this.tag = tag;
    this.attributes = {};
    this.children = [];
    this.text = "";
    this.listeners = {};
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] || null; }
  appendChild(node) { this.children.push(node); return node; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  querySelectorAll(sel) {
    const cls = sel.startsWith(".") ? sel.slice(1) : null;
    const out = [];
    const walk = (node) => {
      if (node instanceof MiniEl) {
        if (cls && String(node.attributes.class || "").split(/\s+/).includes(cls)) out.push(node);
        for (const child of node.children) walk(child);
      }
    };
    walk(this);
    return out;
  }
}

class MiniDoc {
  createElement(tag) { return new MiniEl(tag); }
  createTextNode(text) { return { text: String(text), isText: true }; }
}

function textOf(node) {
  if (!node) return "";
  if (node.isText) return node.text;
  return (node.children || []).map(textOf).join("");
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return { MarkdownRenderChild: EmptyClass, MarkdownView: EmptyClass, Notice: EmptyClass, Plugin: EmptyClass, normalizePath: (value) => value, parseYaml: () => ({}) };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class EditorView {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const helpers = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

const {
  relationChipModelForRow,
  relationChainReferenceIso,
  relationChainShortDate,
  blockMarkModel,
  taskDrawerForest,
  taskDrawerIsTraveling,
  taskReqHasOnceTag,
  buildRelationChipElement,
} = helpers;

function task({ blockId, description = "Water the plants", path = "a.md", status = "TODO", symbol = " ", extra = {} }) {
  return { id: blockId, path, blockLink: " ^" + blockId, description, status: { type: status, symbol }, tags: [], ...extra };
}

function lookupFor(tasks, source = "a.md") {
  return (linkpath, blockId) => {
    const targetPath = linkpath ? (linkpath.endsWith(".md") ? linkpath : linkpath + ".md") : source;
    return tasks.find((item) => item.path === targetPath && String(item.blockLink || "").trim().replace(/^\^/, "") === blockId) || null;
  };
}

function resolveFor(source = "a.md") {
  return (linkpath) => {
    const raw = String(linkpath || "").trim();
    if (!raw) return source;
    return raw.endsWith(".md") ? raw : raw + ".md";
  };
}

const doneTarget = (blockId, description, extra = {}) =>
  task({ blockId, description, status: "DONE", symbol: "x", extra: { dueDate: "2026-12-01", ...extra } });

test("chain reference date prefers due, then scheduled, then start", () => {
  assert.equal(relationChainReferenceIso({ dueDate: "2026-12-03", scheduledDate: "2026-12-01" }), "2026-12-03");
  assert.equal(relationChainReferenceIso({ scheduledDate: "2026-12-01", startDate: "2026-11-20" }), "2026-12-01");
  assert.equal(relationChainReferenceIso({ description: "Chore [scheduled:: 2026-12-02]" }), "2026-12-02");
  assert.equal(relationChainReferenceIso({ description: "Chore" }), null);
  assert.equal(relationChainShortDate("2026-12-01"), "Dec 1");
  assert.equal(relationChainShortDate("nope"), null);
});

test("recurred from chip is date-anchored with hover detail", () => {
  const target = doneTarget("n1", "Water the plants", { closedAt: "2026-12-01 09:41", latestNote: "used the blue can" });
  const model = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[#^n1]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "n1", resolved: true, task: target } }],
    lookup: lookupFor([target]), resolve: resolveFor(),
  });
  assert.equal(model.chips.length, 1);
  const chip = model.chips[0];
  assert.equal(chip.text, "[✓ Dec 1]");
  assert.equal(chip.symbol, "✓");
  assert.match(chip.tooltip, /closed 09:41/);
  assert.match(chip.tooltip, /↩ .*blue can/);
  assert.equal(chip.linktext, "#^n1");
  assert.deepEqual(chip.chain && chip.chain.kind, "recurred from");
  assert.deepEqual(chip.chain && chip.chain.arrow, "↗");
  assert.match(chip.ariaLabel, /\[✓ Dec 1\]/);
});

test("chain pill carries the direction arrow and the chip the is-chain hook", () => {
  const target = doneTarget("n1", "Water the plants");
  const model = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[#^n1]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "n1", resolved: true, task: target } }],
    lookup: lookupFor([target]), resolve: resolveFor(),
  });
  const el = buildRelationChipElement(new MiniDoc(), model, {});
  assert.ok(el);
  const pills = el.querySelectorAll(".bob-relation-pill");
  assert.equal(pills.length, 1);
  assert.equal(textOf(pills[0]), "↗ recurred from");
  const chips = el.querySelectorAll(".bob-relation-chip");
  assert.equal(chips.length, 1);
  assert.ok(String(chips[0].attributes.class).split(/\s+/).includes("is-chain"));
  assert.equal(textOf(chips[0]).includes("[✓ Dec 1]"), true);
});

test("mirror chip reads recurred to with the open glyph", () => {
  const spawn = task({ blockId: "s2", description: "Water the plants", status: "TODO", symbol: "?", extra: { scheduledDate: "2026-01-01" } });
  const model = relationChipModelForRow({
    direction: "from", lineText: "- 🪢 **LINKED FROM:** [[#^s2]] (recurred from)", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "s2", resolved: true, task: spawn } }],
    lookup: lookupFor([spawn]), resolve: resolveFor(),
  });
  const chip = model.chips[0];
  assert.equal(chip.inverse, "recurred to");
  assert.equal(chip.text, "[? Jan 1]");
  assert.deepEqual(chip.chain && chip.chain.arrow, "↙");
  const el = buildRelationChipElement(new MiniDoc(), model, {});
  const pills = el.querySelectorAll(".bob-relation-pill");
  assert.equal(textOf(pills[0]), "↙ recurred to");
});

test("cancelled chain rows read skipped or stopped with ⊘", () => {
  const skipped = task({ blockId: "k1", description: "Chore", status: "CANCELLED", symbol: "-", extra: { dueDate: "2026-12-01" } });
  const skippedModel = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[#^k1]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "k1", resolved: true, task: skipped } }],
    lookup: lookupFor([skipped]), resolve: resolveFor(),
  });
  assert.equal(skippedModel.chips[0].text, "[⊘ Dec 1 · skipped]");
  assert.equal(skippedModel.chips[0].symbol, "⊘");
  const stopped = task({ blockId: "k2", description: "Chore 🛑 series ended", status: "CANCELLED", symbol: "-", extra: { dueDate: "2026-12-01" } });
  const stoppedModel = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[#^k2]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "k2", resolved: true, task: stopped } }],
    lookup: lookupFor([stopped]), resolve: resolveFor(),
  });
  assert.equal(stoppedModel.chips[0].text, "[⊘ Dec 1 · stopped]");
});

test("archived chain targets keep the repaired done/ linktext", () => {
  const old = doneTarget("cap", "Old chore");
  old.path = "done/a_done.md";
  const model = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[done/a_done#^cap]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "done/a_done.md", blockId: "cap", resolved: true, task: old } }],
    lookup: lookupFor([old]), resolve: resolveFor(),
  });
  const chip = model.chips[0];
  assert.equal(chip.archived, true);
  assert.equal(chip.text, "[✓ Dec 1]");
  assert.equal(chip.linktext, "done/a_done#^cap");
});

test("chain chips fall back to the title with no date", () => {
  const target = task({ blockId: "t", description: "No dates here" });
  const model = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** recurred from [[#^t]]", sourcePath: "a.md",
    live: [{ label: "recurred from", other: { path: "a.md", blockId: "t", resolved: true, task: target } }],
    lookup: lookupFor([target]), resolve: resolveFor(),
  });
  assert.equal(model.chips[0].text, "No dates here");
  assert.ok(model.chips[0].chain);
});

test("non-chain labels are untouched by the chain path", () => {
  const target = doneTarget("t", "Target");
  const model = relationChipModelForRow({
    direction: "to", lineText: "- 🪢 **LINKS:** follow-up of [[#^t]]", sourcePath: "a.md",
    live: [{ label: "follow-up of", other: { path: "a.md", blockId: "t", resolved: true, task: target } }],
    lookup: lookupFor([target]), resolve: resolveFor(),
  });
  assert.equal(model.chips[0].text, "Target");
  assert.equal(model.chips[0].chain, null);
});

const DRAWER_NOTE = [
  "- [ ] Water the plants #task [repeat:: every day] [scheduled:: 2026-11-02] ^rw",
  "  - **Template**",
  "    - wipe the leaves",
  "  - **Notes**",
  "    - used the blue can",
].join("\n");

test("traveling drawers flag repeat on recurring owners only", () => {
  const rows = taskDrawerForest(DRAWER_NOTE);
  assert.equal(rows.length, 2);
  const template = rows.find((row) => row.key === "TEMPLATE");
  const notes = rows.find((row) => row.key === "NOTES");
  assert.ok(template && notes);
  assert.equal(template.repeat, true);
  assert.equal(notes.repeat, false);
  assert.equal(taskDrawerIsTraveling(template), true);
  assert.equal(taskDrawerIsTraveling(notes), false);
  assert.equal(
    taskDrawerIsTraveling({ key: "TEMPLATE", ownerText: "- [ ] Plain #task [scheduled:: 2026-11-02]" }),
    false,
  );
});

test("once flags stay-behind reqs", () => {
  assert.equal(taskReqHasOnceTag({ text: "buy soil #once" }), true);
  assert.equal(taskReqHasOnceTag({ text: "buy soil" }), false);
  assert.equal(taskReqHasOnceTag({ text: "buy soil #once-thing" }), false);
  assert.equal(taskReqHasOnceTag(null), false);
});

const RECUR_LINE = "- [?] Water the plants #task [repeat:: every day when done] [scheduled:: 2026-11-02]";
const BASE = Object.freeze({
  today: "2026-11-01",
  ladder: [],
  notePath: "Example.md",
  lookupId: () => [],
});

test("recurrence header names describe, next, and last", () => {
  const plain = blockMarkModel(RECUR_LINE, { ...BASE });
  assert.equal(plain.key, "repeat");
  assert.equal(plain.tooltip, "↻ daily · when done · next Mon, Nov 2 · tomorrow");
  const chained = blockMarkModel(RECUR_LINE, { ...BASE, chainLast: { iso: "2026-11-01", state: "done" } });
  assert.equal(
    chained.tooltip,
    "↻ daily · when done · next Mon, Nov 2 · tomorrow · last ✓ Sun, Nov 1",
  );
  const skipped = blockMarkModel(RECUR_LINE, { ...BASE, chainLast: { iso: "2026-10-31", state: "cancelled" } });
  assert.match(skipped.tooltip, /last ⊘ /);
  assert.ok(!plain.tooltip.includes("::"));
});
