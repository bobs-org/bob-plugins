"use strict";

// The inert Markdown page: its default output, and the options that lay out a
// long document such as a plan. scripts/fixtures/snapshots/inert-default.json
// holds pages drawn before the options existed.
const assert = require("node:assert/strict");
const test = require("node:test");
const { H, Document } = require("./beats-harness.cjs");
const { inertHtml } = require("./inert-html.cjs");

const draw = (markdown, options) => H.snapshotInertDocument(new Document(), markdown, options);
const page = (markdown) => draw(markdown).page;
const texts = (root, selector) => root.querySelectorAll(selector).map((node) => node.textContent);
const everyNode = (root) => [root, ...root.querySelectorAll("[class]"), ...root.children.flatMap((child) => (child.children ? everyNode(child) : []))];

test("the default page is what it was before the document options", () => {
  const kept = require("./fixtures/snapshots/inert-default.json");
  assert.equal(kept.length, 4);
  for (const { markdown, html } of kept) {
    assert.equal(inertHtml(H.snapshotInertRender(new Document(), markdown)), html);
  }
});

test("hard-wrapped lines join into paragraphs, list items, and quotes", () => {
  const drawn = page("One two\nthree `four\nfive` six.\n\n- an item that\n  wraps **over\n  lines**\n- next\nlazy\n\n> a quote\n> too\n");
  assert.deepEqual(texts(drawn, ".bob-snapshot-inert-p"), ["One two three four five six.", "a quote too"]);
  assert.deepEqual(texts(drawn, ".bob-snapshot-inert-li-text"), ["an item that wraps over lines", "next lazy"]);
  assert.equal(drawn.querySelector("strong").textContent, "over lines");
  assert.equal(drawn.querySelector("code").textContent, "four five");
  assert.equal(drawn.querySelectorAll("br").length, 0);
});

test("two trailing spaces and link definitions still break a line", () => {
  const drawn = page("one  \ntwo\nthree\n\n[1]: https://example.com/a\n[2]: https://example.com/b\n");
  assert.equal(drawn.querySelectorAll("br").length, 2);
  assert.deepEqual(texts(drawn, ".bob-snapshot-inert-p"), ["onetwo three", "[1]: https://example.com/a[2]: https://example.com/b"]);
});

test("a number that starts a wrapped line is text, not a new list", () => {
  assert.deepEqual(texts(page("It shipped in\n2026. We kept it.\n"), ".bob-snapshot-inert-p"), ["It shipped in 2026. We kept it."]);
  assert.deepEqual(texts(page("1. one\n2. two\n"), ".bob-snapshot-inert-li-text"), ["one", "two"]);
});

test("nested items and the blocks inside them are indented by their depth", () => {
  const drawn = page("1. one\n   - two\n     - three\n\n       deep words\n\n   ```sh\n     run\n   ```\n\nout\n\n    code  here\n");
  assert.deepEqual(drawn.querySelectorAll(".bob-snapshot-inert-li").map((node) => node.getAttribute("data-depth")), ["0", "1", "2"]);
  assert.deepEqual(
    drawn.querySelectorAll(".is-nested").map((node) => [node.textContent, node.getAttribute("style")]),
    [["deep words", "--bob-snapshot-inert-depth: 3"], ["  run", "--bob-snapshot-inert-depth: 1"]],
  );
  assert.deepEqual(texts(drawn, "pre"), ["  run", "code  here"], "code marked only by its indent keeps its spacing");
});

test("a table is a table, with escaped pipes and pipes in code inside their cells", () => {
  const drawn = page("| File | Change | Rows |\n| :--- | :----: | ---: |\n| `a|b` | one \\| two | 4 |\n| short |\n| a | b | c | extra |\n\nafter\n");
  assert.deepEqual(texts(drawn, "th"), ["File", "Change", "Rows"]);
  assert.deepEqual(drawn.querySelectorAll("tr").slice(1).map((row) => texts(row, "td")), [
    ["a|b", "one | two", "4"], ["short", "", ""], ["a", "b", "c", "extra"],
  ]);
  assert.deepEqual(drawn.querySelectorAll("th").map((node) => node.className), ["", "is-center", "is-right"]);
  const box = drawn.querySelector(".bob-snapshot-inert-table-box");
  assert.deepEqual([box.getAttribute("tabindex"), box.getAttribute("role"), box.getAttribute("aria-label")], ["0", "group", "Table"]);
  assert.deepEqual(texts(drawn, ".bob-snapshot-inert-p"), ["after"]);
});

test("a table keeps its columns when a formatter or a stray backtick muddles them", () => {
  // The formatter split `a | b` at its pipe and widened the rule to match.
  const widened = page("| Key | Result |\n| --- | --- | --- |\n| `a | b` | yes |\n");
  assert.deepEqual(texts(widened, "th"), ["Key", "Result"]);
  assert.deepEqual(texts(widened, "td"), ["a | b", "yes"]);
  assert.deepEqual(texts(page("| A | B |\n| - | - |\n| one ` | two ` |\n"), "td"), ["one `", "two `"]);
  assert.equal(page("| not | a table |\nwords\n").querySelectorAll("table").length, 0);
  assert.match(page("a | b\nc | d\n").textContent, /a \| b c \| d/);
});

test("a callout shows its type and title, and draws its body as blocks", () => {
  const drawn = page("> [!warning]- Not for `shared` tables\n> Take a\n> lock.\n>\n> - one\n\n> [!note]\n> Words.\n");
  assert.deepEqual(texts(drawn, ".bob-snapshot-inert-callout-type"), ["Warning", "Note"]);
  assert.equal(drawn.querySelector(".bob-snapshot-inert-callout-title").textContent, "WarningNot for shared tables");
  const [warning] = drawn.querySelectorAll(".bob-snapshot-inert-callout");
  assert.deepEqual(texts(warning, ".bob-snapshot-inert-p"), ["Take a lock."]);
  assert.deepEqual(texts(warning, ".bob-snapshot-inert-li-text"), ["one"]);
  assert.equal(warning.hasAttribute("data-decision"), false);
});

const branches = (markdown) => page(markdown).querySelectorAll(".is-decision").map((box) => [
  box.getAttribute("data-decision"), box.getAttribute("data-branch"), texts(box, ".bob-snapshot-inert-p").join("/"),
]);

test("a decision callout carries its id and branch the way SASE reads them", () => {
  assert.deepEqual(branches("> [!decision] on_error = abort\n> Stop.\n"), [["on_error", "abort", "Stop."]]);
  assert.deepEqual(branches("> [!decision] receipt\n> Post it.\n"), [["receipt", "yes", "Post it."]], "no = is the yes branch");
  assert.deepEqual(branches("> [!decision] receipt = no Skip the\n> post.\n"), [["receipt", "no", "Skip the post."]], "prose on the header line stays");
  assert.deepEqual(
    branches("> [!decision] ref_in_done With `ref_in_done = yes` tasks\n> count.\n"),
    [["ref_in_done", "yes", "With ref_in_done = yes tasks count."]],
    "an = later in the prose is not a branch",
  );
  assert.deepEqual(branches("> [!decision] a\n> One.\n> [!decision] b = no\n> Two.\n"), [["a", "yes", "One."], ["b", "no", "Two."]], "a new header ends the last callout");
  assert.deepEqual(branches("> Words.\n> [!decision] a\n> One.\n"), [["a", "yes", "One."]]);
  assert.deepEqual(branches("```\n> [!decision] a\n```\n"), [], "fenced code is not a callout");
  assert.deepEqual(branches("> [!decision] a\n> One.\n\n```\ncode\n```\n\n> after\n"), [["a", "yes", "One."]]);
  assert.deepEqual(branches("> [!decision]\n> One.\n"), [[null, null, "One."]], "a header without an id names no branch");
  assert.deepEqual(branches("- item\n\n      > [!decision] a\n      > One.\n"), [["a", "yes", "One."]], "any indent will do");
});

test("a callout can open a list item", () => {
  const drawn = page("2. > [!decision] a = no Skip\n   > it.\n3. next\n");
  const lead = drawn.querySelector(".is-lead");
  assert.equal(lead.textContent, "2.");
  assert.equal(drawn.querySelector(".is-decision").getAttribute("style"), "--bob-snapshot-inert-depth: 1");
  assert.deepEqual(texts(drawn, ".is-decision")[0], "a = noSkip it.");
});

test("marking the selected branches changes marks, not the page", () => {
  const drawn = page("> [!decision] mode = fast\n> F.\n\n> [!decision] mode = slow\n> S.\n\n> [!decision] receipt\n> R.\n\n> [!decision] constructor\n> C.\n");
  const boxes = drawn.querySelectorAll(".is-decision");
  const marks = () => boxes.map((box) => [
    box.classList.contains("is-selected"), box.classList.contains("is-unselected"), box.querySelector(".bob-snapshot-inert-callout-state").textContent,
  ]);
  const [on, off, none] = [[true, false, "selected"], [false, true, "not selected"], [false, false, ""]];
  assert.deepEqual(marks(), [none, none, none, none]);
  H.snapshotInertMarkDecisions(drawn, { mode: "fast", receipt: false });
  assert.deepEqual(marks(), [on, off, off, none], "a decision without a value stays unmarked");
  H.snapshotInertMarkDecisions(drawn, { mode: "slow", receipt: true });
  assert.deepEqual(marks(), [off, on, on, none]);
  assert.deepEqual(drawn.querySelectorAll(".is-decision"), boxes, "the same elements are still on the page");
  H.snapshotInertMarkDecisions(drawn, null);
  assert.deepEqual(marks(), [none, none, none, none]);
});

test("no visible character is dropped", () => {
  assert.equal(page("Raise it to the power ^two\n").textContent, "Raise it to the power ^two");
  const ticks = page("```inline``` starts this line.\n\nNext.\n");
  assert.equal(ticks.querySelectorAll("pre").length, 0);
  assert.deepEqual(texts(ticks, ".bob-snapshot-inert-p"), ["inline starts this line.", "Next."]);
  for (const text of [
    "2 ** 3 and 4 ** 5", "x == y and y == z", "a==b and c==d", "'==|\"==|==#'", "*.py and *.js", "a*b*c", "__init__.py and foo__bar__baz", "snake_case_name",
  ]) assert.equal(page(`${text}\n`).textContent, text);
  assert.equal(page("## Use C#\n").textContent, "Use C#");
  assert.equal(page("## Closed ##\n").textContent, "Closed");
  assert.equal(page("\\*not italic\\* and \\`a` b`\n").textContent, "*not italic* and `a b");
  assert.equal(page("1. [ ] check\n").textContent, "1.☐check");
  const marked = page("**bold _and italic_**, **`*.py` files**, ~~gone~~, ==lit==, `` `a` ``\n");
  assert.deepEqual([texts(marked, "strong"), texts(marked, "em"), texts(marked, "del"), texts(marked, "mark"), texts(marked, "code")], [
    ["bold and italic", "*.py files"], ["and italic"], ["gone"], ["lit"], ["*.py", "`a`"],
  ]);
});

test("everything that could run, load, or navigate shows as text", () => {
  const drawn = page([
    "```dataviewjs", "dv.current()", "```", "",
    "![[secret-note]] and ![chart](https://example.com/c.png) and <img src=\"https://example.com/x.png\"> and",
    "[open](obsidian://open?vault=x) and [[note|a note]] and [`code`](https://example.com/code)", "",
    "<script>alert(1)</script> [wiki](https://example.com/Foo_(bar))", "", "| a |", "| - |", "| [cell](https://example.com/cell) |", "",
    "> [!decision] on_error = abort", "> ![[in-callout]]",
  ].join("\n"));
  const allowed = new Set(["DIV", "P", "SPAN", "PRE", "CODE", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD"]);
  assert.deepEqual([...new Set(everyNode(drawn).map((node) => node.tagName))].filter((tag) => !allowed.has(tag)), []);
  assert.equal(drawn.querySelector(".bob-snapshot-inert-caption").textContent, "dataviewjs · shown as text, not run");
  assert.equal(drawn.querySelector("pre").textContent, "dv.current()");
  for (const text of [
    "⧉ secret-note", "⧉ chart (https://example.com/c.png)", "<img src=\"https://example.com/x.png\">", "open (obsidian://open?vault=x)", "wiki (https://example.com/Foo_(bar))",
    "a note (note)", "code (https://example.com/code)", "<script>alert(1)</script>", "cell (https://example.com/cell)", "⧉ in-callout",
  ]) assert.ok(drawn.textContent.includes(text), text);

  // Plan text stays out of attributes, apart from a decision's id and branch.
  const values = everyNode(drawn).flatMap((node) => [...node.attributes].filter(([name]) => !["class", "style"].includes(name)).map(([name, value]) => `${name}=${value}`));
  assert.deepEqual([...new Set(values)].sort(), [
    "aria-label=Table", "data-branch=abort", "data-decision=on_error", "data-inert=embed", "data-inert=link", "data-inert=page",
    "role=group", "scope=col", "tabindex=0", "title=Shown as text, not loaded",
  ]);
  assert.doesNotMatch(inertHtml(drawn), /kept version/);
});

test("the outline lists the document's headings, but not a quote's", () => {
  const { page: drawn, headings } = draw("---\ntier: tale\n---\n# The `plan`\n\n## One\n\n> ## Quoted\n\n```\n# not one\n```\n\n### Two\n", { properties: false, className: "reader" });
  assert.deepEqual(headings.map(({ level, text }) => [level, text]), [[1, "The plan"], [2, "One"], [3, "Two"]]);
  assert.ok(headings.every(({ el }) => el.parentNode === drawn));
  assert.ok(drawn.classList.contains("reader"));
  assert.equal(drawn.querySelectorAll("details").length, 0);
});

test("each option works alone", () => {
  const source = "one\ntwo ^id\n\n| a |\n| - |\n| b |\n\n> [!decision] x\n> y\n\n- > z\n\n![[e]]\n";
  const alone = (option) => H.snapshotInertRender(new Document(), source, { [option]: true });
  const shape = (root) => [
    texts(root, ".bob-snapshot-inert-p")[0], root.querySelectorAll("table").length, root.querySelectorAll(".is-decision").length,
    root.querySelector(".bob-snapshot-inert-embed").getAttribute("title").includes("kept version"),
  ];
  assert.deepEqual(shape(H.snapshotInertRender(new Document(), source)), ["onetwo", 0, 0, true]);
  assert.deepEqual(shape(alone("join")), ["one two", 0, 0, true]);
  assert.deepEqual(shape(alone("tables")), ["onetwo", 1, 0, true]);
  assert.deepEqual(shape(alone("callouts")), ["onetwo", 0, 1, true]);
  assert.deepEqual(shape(alone("keepText")), ["onetwo ^id", 0, 0, true]);
  assert.deepEqual(shape(alone("neutral")), ["onetwo", 0, 0, false]);
  assert.deepEqual(Object.keys(H.SNAPSHOT_INERT_DOCUMENT), ["join", "tables", "callouts", "keepText", "neutral"]);
});

test("a long page of unclosed marks still draws", () => {
  assert.match(page(`${">".repeat(20000)} deep`).textContent, /deep$/);
  for (const mark of ["[[a ", "[a ", "[a](b ", "![a](b ", "**a ", "_a ", "==a "]) {
    const text = `${mark.repeat(20000)}end`;
    const started = performance.now();
    assert.equal(page(text).textContent, text, mark);
    assert.ok(performance.now() - started < 2000, `${mark} took too long`);
  }
});
