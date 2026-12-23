// Task TODO marks in Reading view (bob-cli-13p.4): rendered text is aligned
// with its source, so a marker is painted where the detector found it and
// nowhere else (docs/task-todo-marks.md).
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers, makePlugin } = require("./task-todos-harness.cjs");

// --- The smallest DOM the Reading code needs ---------------------------------

class Node {
  constructor(doc, tagName, nodeValue = null) {
    this.ownerDocument = doc;
    this.tagName = tagName ? tagName.toUpperCase() : undefined;
    this.nodeType = tagName ? 1 : 3;
    this.nodeValue = nodeValue;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.classList = {
      contains: (name) => this.classes.includes(name),
      remove: (name) => this.setAttribute("class", this.classes.filter((entry) => entry !== name).join(" ")),
    };
  }
  get classes() { return (this.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    const { childNodes } = this.parentNode;
    return childNodes[childNodes.indexOf(this) + 1] || null;
  }
  get textContent() {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((node) => node.textContent).join("");
  }
  set textContent(value) {
    this.childNodes = [];
    this.appendChild(new Node(this.ownerDocument, null, value));
  }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  insertBefore(child, ref) {
    child.remove();
    const at = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    assert.ok(at >= 0, "insertBefore needs a child reference");
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this);
    this.parentNode = null;
  }
  splitText(at) {
    assert.ok(at > 0 && at <= this.nodeValue.length);
    const tail = new Node(this.ownerDocument, null, this.nodeValue.slice(at));
    this.nodeValue = this.nodeValue.slice(0, at);
    this.parentNode.insertBefore(tail, this.nextSibling);
    return tail;
  }
  matches(selector) {
    return selector.startsWith(".") ? this.classes.includes(selector.slice(1)) : this.tagName === selector.toUpperCase();
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, run) { (this.listeners[name] ||= []).push(run); }
  click() {
    const event = { preventDefault() {}, stopPropagation() {} };
    for (const run of this.listeners.click || []) run(event);
  }
  scrollIntoView() { this.ownerDocument.scrolledTo = this; }
}

// `h("li", { "data-line": 0 }, "text", child, …)`
function dom() {
  const doc = { createElement: (tag) => new Node(doc, tag) };
  const h = (tag, attributes, ...children) => {
    const node = new Node(doc, tag);
    for (const [name, value] of Object.entries(attributes || {})) node.setAttribute(name, value);
    for (const child of children) {
      node.appendChild(typeof child === "string" ? new Node(doc, null, child) : child);
    }
    return node;
  };
  return { doc, h };
}

function render(source, root, plugin = makePlugin()) {
  plugin.setupTaskTodoMarks();
  const text = source.join("\n");
  const ctx = {
    sourcePath: "note.md",
    getSectionInfo: () => ({ text, lineStart: 0, lineEnd: source.length - 1 }),
  };
  const before = root.textContent;
  for (const { run } of plugin.processors) run(root, ctx);
  const pills = root.querySelectorAll(".bob-todo-pill");
  assert.equal(
    pills.reduce((left, pill) => left.replace(pill.textContent, ""), root.textContent),
    before,
    "painting changes no text",
  );
  return { plugin, ctx, pills };
}

const painted = (root) => root.querySelectorAll("span")
  .filter((span) => span.classes.some((name) => /^bob-todo-(?:mark|body)$/.test(name)))
  .map((span) => [span.textContent, span.classes.join(" ")]);

test("rows are painted across inline markup, code, links and escapes", () => {
  const { h } = dom();
  const source = [
    "- [ ] #task Pick **a host** [created:: 2026-12-21] ^pick",
    "\t- 🎉 TODO(é): check *the* `TODO: x` and [[note|TODO: y]] \\*now\\* &amp; go",
    "\t- See `TODO: a` TODO: b",
  ];
  const root = h("ul", {},
    h("li", { "data-line": 0, "data-task": "" },
      h("input", {}), h("a", { class: "tag" }, "#task"), " Pick ", h("strong", {}, "a host"),
      h("ul", {},
        h("li", { "data-line": 1 },
          "🎉 TODO(é): check ", h("em", {}, "the"), " ", h("code", {}, "TODO: x"), " and ",
          h("a", { class: "internal-link" }, "TODO: y"), " *now* & go"),
        h("li", { "data-line": 2 }, "See ", h("code", {}, "TODO: a"), " TODO: b"))));
  const { pills } = render(source, root);
  assert.deepEqual(painted(root), [
    ["TODO(é):", "bob-todo-mark"],
    ["check", "bob-todo-body"],
    ["the", "bob-todo-body"],
    ["and", "bob-todo-body"],
    ["*now* & go", "bob-todo-body"],
    ["TODO:", "bob-todo-mark"],
    ["b", "bob-todo-body"],
  ]);
  assert.deepEqual(pills.map((pill) => pill.textContent), ["TODO 2"]);
  const owner = root.children[0];
  assert.equal(pills[0].parentNode, owner, "outside the bold title text");
  assert.equal(owner.childNodes[owner.childNodes.indexOf(pills[0]) - 1].textContent, "a host");
});

test("continuation lines, stubs, closed tasks, and the armed pill", () => {
  const { h } = dom();
  const source = [
    "- [ ] #task Ship it #agent",
    "\tTODO: on the next line",
    "\t- [ ] TODO",
    "- [x] #task Closed",
    "\t- TODO: late",
  ];
  const root = h("ul", {},
    h("li", { "data-line": 0 },
      h("a", { class: "tag" }, "#task"), " Ship it ", h("a", { class: "tag" }, "#agent"), h("br"), "\nTODO: on the next line",
      h("ul", {}, h("li", { "data-line": 2 }, h("input", {}), "TODO"))),
    h("li", { "data-line": 3 },
      h("a", { class: "tag" }, "#task"), " Closed",
      h("ul", {}, h("li", { "data-line": 4 }, "TODO: late"))));
  const { pills } = render(source, root);
  assert.deepEqual(painted(root), [
    ["TODO:", "bob-todo-mark"],
    ["on the next line", "bob-todo-body"],
    ["TODO", "bob-todo-mark"],
    ["TODO:", "bob-todo-mark is-faded"],
    ["late", "bob-todo-body is-faded"],
  ]);
  assert.deepEqual(pills.map((pill) => [pill.textContent, pill.classes]), [
    ["⚠ TODO 2", ["bob-todo-pill", "is-armed"]],
  ]);
  const [owner] = root.children;
  assert.equal(owner.childNodes[owner.childNodes.indexOf(pills[0]) + 1].textContent.trim(), "", "before the tag");
});

test("text that does not fit the source stays plain while the count stays true", () => {
  const { h } = dom();
  const source = ["- [ ] #task T", "\t- first TODO: x"];
  const root = h("ul", {},
    h("li", { "data-line": 0 }, "T",
      h("ul", {}, h("li", { "data-line": 1 }, "replaced TODO: x"))));
  const { pills } = render(source, root);
  assert.deepEqual(painted(root), []);
  assert.deepEqual(pills.map((pill) => pill.textContent), ["TODO 1"]);
});

test("chips other plugins add are passed over", () => {
  const { h } = dom();
  const source = ["- [ ] #task T", "\t- one [k:: v] TODO: x"];
  const root = h("ul", {},
    h("li", { "data-line": 0 }, "T",
      h("ul", {}, h("li", { "data-line": 1 }, h("span", {}, "● 12m"), "one ", h("span", {}, "✦ v"), " TODO: x"))));
  render(source, root);
  assert.deepEqual(painted(root), [["TODO:", "bob-todo-mark"], ["x", "bob-todo-body"]]);
});

test("a repeated sweep changes nothing, and a row Tasks replaced is painted again", () => {
  const { h } = dom();
  const source = ["- [ ] #task T", "\t- TODO: x"];
  const nested = h("ul", {}, h("li", { "data-line": 1 }, "TODO: x"));
  const root = h("ul", {}, h("li", { "data-line": 0 }, "T", nested));
  const { plugin, ctx } = render(source, root);
  const settled = root.textContent;
  plugin.sweepTaskTodoReading(root, ctx);
  assert.equal(root.textContent, settled);
  assert.equal(painted(root).length, 2);

  // Tasks appends its row first and gives it a line once it is drawn.
  const building = root.appendChild(h("li", {}));
  plugin.sweepTaskTodoReading(root, ctx);
  assert.equal(building.textContent, "", "a row without a line is not the first task");
  building.remove();

  root.children[0].remove();
  root.appendChild(h("li", { "data-line": 0 }, h("span", { class: "tasks-list-text" }, h("span", {}, "T")), nested));
  plugin.sweepTaskTodoReading(root, ctx);
  assert.equal(root.querySelectorAll(".bob-todo-pill").length, 1);
  assert.equal(painted(root).length, 2);
});

test("the pill opens collapsed rows and shows the task's own first marker", () => {
  const { doc, h } = dom();
  const source = ["- [ ] #task T", "\t- [ ] #task Nested", "\t\t- TODO: theirs", "\t- parent", "\t\t- TODO: mine"];
  const toggled = [];
  const indicator = (name) => {
    const el = h("div", { class: "list-collapse-indicator collapse-indicator" });
    el.addEventListener("click", () => toggled.push(name));
    return el;
  };
  const root = h("ul", {},
    h("li", { "data-line": 0, class: "is-collapsed" }, indicator("T"), "T",
      h("ul", {},
        h("li", { "data-line": 1, class: "is-collapsed" }, indicator("Nested"), "Nested",
          h("ul", {}, h("li", { "data-line": 2 }, "TODO: theirs"))),
        h("li", { "data-line": 3, class: "is-collapsed" }, indicator("parent"), "parent",
          h("ul", {}, h("li", { "data-line": 4 }, "TODO: mine"))))));
  const { pills } = render(source, root);
  pills[0].click();
  assert.deepEqual(toggled.sort(), ["T", "parent"]);
  assert.equal(doc.scrolledTo.parentNode.textContent, "TODO: mine");
});

test("a marker hidden in a folded recipe card still counts", () => {
  const { doc, h } = dom();
  const source = ["- [ ] #task Pick a host #agent", "\t```sase", "\tDo it.", "\tTODO: name the host", "\t```"];
  const card = h("div", { class: "bob-sase-card" }, "Do it.");
  const root = h("ul", {}, h("li", { "data-line": 0, "data-task": "" }, h("a", { class: "tag" }, "#task"), " Pick a host ", h("a", { class: "tag" }, "#agent"), card));
  const { pills } = render(source, root);
  assert.deepEqual(pills.map((pill) => pill.textContent), ["⚠ TODO 1"]);
  pills[0].click();
  assert.equal(doc.scrolledTo, card);
});

test("unloading removes the pills and leaves editor widgets to CodeMirror", () => {
  const { h } = dom();
  const root = h("ul", {}, h("li", { "data-line": 0 }, "T", h("ul", {}, h("li", { "data-line": 1 }, "TODO: x"))));
  const editor = h("div", { class: "cm-editor" }, h("span", { class: "bob-todo-pill" }, "TODO 1"));
  const body = h("body", {}, root, editor);
  const { plugin } = render(["- [ ] #task T", "\t- TODO: x"], root);
  plugin.documents = [body];
  for (const cleanup of plugin.cleanups) cleanup();
  assert.deepEqual(body.querySelectorAll(".bob-todo-pill").map((pill) => pill.parentNode), [editor]);
});
