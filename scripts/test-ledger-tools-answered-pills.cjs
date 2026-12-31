// ANSWERED pills (bob-cli-13r.1.8): an open question that holds its answer
// says so where its title ends, in Live Preview and in Reading view
// (docs/question-tasks.md).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers, QUESTIONS, setConfig, makeQuestionPlugin } = require("./question-tasks-harness.cjs");
const { makeView, mountExtension } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const TITLE = "- [ ] #task How do I pair it? [type:: QUESTION] ^pair";
const ANSWER = "\t- 🅰️ **ANSWER:** *2026-12-22 19:30 · 🤖 athena.k3* — Run `pair`. · [[question/pair|❓ record]]";

function plugin() {
  setConfig({ questions: QUESTIONS });
  return makeQuestionPlugin({ "note.md": { type: "[[area]]", task_type: "BUILD" } });
}

function pills(text, owner = plugin()) {
  const set = owner.buildAnsweredPillDecorations(makeView(text).state);
  const out = [];
  set.between(0, text.length, (from, to, value) => {
    assert.equal(from, to, "a pill replaces nothing");
    out.push([text.slice(0, from).split("\n").at(-1), value.spec.widget.tooltip]);
  });
  return out;
}

test("an open question with one answer gets the pill where its title ends", () => {
  assert.deepEqual(pills([TITLE, ANSWER, "\t\t- Pairing is per device."].join("\n")), [
    ["- [ ] #task How do I pair it?", "Answered. Ready to close.\nRun `pair`. · ❓ record"],
  ]);
  assert.deepEqual(pills([TITLE, "\t- 🅰 **ANSWER:** a:: b"].join("\n")).map(([, tip]) => tip), [
    "Answered. Ready to close.\na: b",
  ]);
  const long = pills([TITLE, `\t- 🅰️ **ANSWER:** ${"é".repeat(200)}`].join("\n"))[0][1];
  assert.equal(long.split("\n")[1], `${"é".repeat(120)}…`);
});

test("everything else gets none", () => {
  for (const [why, lines] of [
    ["no answer", [TITLE, "\t- A note"]],
    ["an empty answer", [TITLE, "\t- 🅰️ **ANSWER:**"]],
    ["a stamp with no words", [TITLE, "\t- 🅰️ **ANSWER:** *2026-12-22 19:30 · 🤖 athena.k3* — "]],
    ["a record declined without an answer", [TITLE, "\t- 🅰️ **ANSWER:** *2026-12-30 14:05* · ❓ no record"]],
    ["two answers", [TITLE, ANSWER, "\t- 🅰️ **ANSWER:** Another."]],
    ["a done question", [TITLE.replace("[ ]", "[x]"), ANSWER]],
    ["a cancelled question", [TITLE.replace("[ ]", "[-]"), ANSWER]],
    ["an ordinary task", [TITLE.replace("QUESTION", "FIX"), ANSWER]],
    ["an answer under a note", [TITLE, "\t- A note", `\t${ANSWER}`]],
    ["an answer in a code block", [TITLE, "\t```", ANSWER, "\t```"]],
    ["the label in prose", [TITLE, "\t- See **ANSWER:** below"]],
  ]) {
    assert.deepEqual(pills(lines.join("\n")), [], why);
  }
});

test("no pill while questions are off", () => {
  const owner = plugin();
  for (const config of [null, {}, { types: { QUESTION: "auto" } }]) {
    setConfig(config);
    assert.deepEqual(pills([TITLE, ANSWER].join("\n"), owner), []);
  }
});

test("the pill follows edits and refreshes, and ignores the cursor", () => {
  const owner = plugin();
  owner.setupAnsweredPills();
  let builds = 0;
  const build = owner.buildAnsweredPillDecorations;
  owner.buildAnsweredPillDecorations = function counted(state) {
    builds += 1;
    return build.call(this, state);
  };
  const editor = mountExtension(owner.extensions[0], makeView([TITLE, "\t- "].join("\n")));
  const count = () => editor.instance.decorations.size;
  const text = () => editor.view.state.doc.toString();
  assert.equal(count(), 0);
  editor.dispatch({ changes: { from: text().length, insert: "🅰️ **ANSWER:** Run it." } });
  assert.equal(count(), 1);
  builds = 0;
  editor.dispatch({ selection: { anchor: 3 } });
  assert.equal(builds, 0);
  editor.dispatch({ changes: { from: text().indexOf("[ ]") + 1, to: text().indexOf("[ ]") + 2, insert: "x" } });
  assert.equal(count(), 0, "closing the question takes the pill away");
  assert.equal(owner.processors[0].order, 44);
});

function render(lines, li, owner = plugin()) {
  owner.setupAnsweredPills();
  const text = lines.join("\n");
  const ctx = {
    sourcePath: "note.md",
    getSectionInfo: () => ({ text, lineStart: 0, lineEnd: lines.length - 1 }),
  };
  owner.renderAnsweredPillsIn(li, ctx);
  return { owner, ctx, found: li.querySelectorAll(".bob-answered-pill") };
}

test("Reading view puts the same pill after the title, once", () => {
  const { h } = dom();
  const lines = [TITLE, ANSWER];
  const answer = () => h("ul", {}, h("li", { "data-line": 1 }, "🅰️ ", h("strong", {}, "ANSWER:"), " Run pair."));
  const root = h("ul", {},
    h("li", { "data-line": 0, "data-task": "" },
      h("input", {}), h("a", { class: "tag" }, "#task"), " How do I ", h("strong", {}, "pair it?"),
      h("span", { class: "bob-task-type" }, "QUESTION"), answer()));
  const source = [lines[0].replace("pair it?", "**pair it?**"), lines[1]];
  const { owner, ctx, found } = render(source, root);
  assert.equal(found.length, 1);
  const [li] = root.children;
  assert.equal(found[0].textContent, "ANSWERED");
  assert.equal(found[0].getAttribute("role"), null, "a label, not a button");
  assert.equal(li.childNodes[li.childNodes.indexOf(found[0]) - 1].textContent, "pair it?");
  owner.sweepAnsweredPills(root, ctx);
  assert.equal(root.querySelectorAll(".bob-answered-pill").length, 1);

  const page = h("div", {}, root);
  owner.markGateDocuments = () => [page];
  owner.teardownAnsweredPills();
  assert.equal(root.querySelectorAll(".bob-answered-pill").length, 0);
  owner.sweepAnsweredPills(root, ctx);
  assert.equal(root.querySelectorAll(".bob-answered-pill").length, 0, "an unloaded plugin paints nothing");
});

test("Reading view shows no pill for an ordinary task or while questions are off", () => {
  const { h } = dom();
  const row = () => h("ul", {}, h("li", { "data-line": 0 }, "T", h("ul", {}, h("li", { "data-line": 1 }, "🅰️ ANSWER: x"))));
  assert.equal(render([TITLE.replace("QUESTION", "FIX"), ANSWER], row()).found.length, 0);
  const off = plugin();
  setConfig(null);
  assert.equal(render([TITLE, ANSWER], row(), off).found.length, 0);
});

test("the pill reads in light, dark and forced colors, and the anatomy toggle hides it", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  const rule = (selector) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.match(rule("body.bob-task-anatomy-marks .bob-answered-pill"), /color: var\(--text-normal\)/);
  assert.match(rule(".theme-dark.bob-task-anatomy-marks .bob-answered-pill"), /24%/);
  assert.match(rule("body:not(.bob-task-anatomy-marks) .bob-answered-pill"), /display: none/);
  const forced = css.slice(css.indexOf("\n@media (forced-colors: active)", css.indexOf("body:not(.bob-task-anatomy-marks) .bob-answered-pill")));
  assert.match(forced.slice(0, 300), /\.theme-dark\.bob-task-anatomy-marks \.bob-answered-pill \{\s*background: Canvas;\s*color: CanvasText;\s*outline/, "also over the darker tint of the dark theme");
  assert.equal(typeof helpers.answeredPillTasks, "function");
});
