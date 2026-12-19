"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  helpers,
  makeWordEntry,
  makeSuffixEntry,
  snapshotFromEntries,
} = require("./bob-snippets-test-helpers.cjs");

function makeFakeDoc() {
  return {
    createElement(tag) {
      return makeFakeEl(tag, this);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text == null ? "" : text), parentElement: null };
    },
    querySelector() {
      return null;
    },
  };
}

function makeFakeEl(tag, doc) {
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    ownerDocument: doc,
    className: "",
    style: {},
    children: [],
    parentElement: null,
    attrs: {},
    _text: "",
    value: "",
    get textContent() {
      if (this.children.length > 0) {
        return this.children.map((child) => child.textContent).join("");
      }
      return this._text;
    },
    set textContent(value) {
      this.children = [];
      this._text = String(value == null ? "" : value);
    },
    get firstChild() {
      return this.children[0] || null;
    },
    setText(value) {
      this.textContent = value;
    },
    empty() {
      this.children = [];
      this._text = "";
    },
    appendChild(child) {
      if (child) {
        child.parentElement = this;
        this.children.push(child);
      }
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    },
    remove() {
      if (this.parentElement) this.parentElement.removeChild(this);
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    createDiv(opts = {}) {
      const child = makeFakeEl("div", doc);
      if (opts.cls) child.className = opts.cls;
      if (opts.text) child.textContent = opts.text;
      this.appendChild(child);
      return child;
    },
    createSpan(opts = {}) {
      const child = makeFakeEl("span", doc);
      if (opts.cls) child.className = opts.cls;
      if (opts.text) child.textContent = opts.text;
      this.appendChild(child);
      return child;
    },
    createEl(childTag, opts = {}) {
      const child = makeFakeEl(childTag, doc);
      if (opts.cls) child.className = opts.cls;
      if (opts.text) child.textContent = opts.text;
      if (opts.attr && typeof opts.attr === "object") {
        for (const [key, val] of Object.entries(opts.attr)) child.setAttribute(key, val);
      }
      this.appendChild(child);
      return child;
    },
    listeners: {},
    addEventListener(type, listener) { this.listeners[type] = listener; },
    contains(node) {
      for (; node; node = node.parentElement) if (node === this) return true;
      return false;
    },
    removeEventListener() {},
    closest(selector) {
      if (selector === "[data-snippets-row]") {
        return this.attrs["data-snippets-row"] != null ? this : null;
      }
      return null;
    },
  };
  return el;
}

function testSnapshot() {
  return snapshotFromEntries([
    makeWordEntry("fe", "for example"),
    makeWordEntry("Fe", "For example", { canonical: "fe" }),
    makeWordEntry("send", "send $1 to $2", {
      stops_utf16: [
        { index: 1, location: 5, length: 0 },
        { index: 2, location: 11, length: 0 },
      ],
      exit_utf16: 12,
    }),
    makeWordEntry("cb", "```\n$1\n```", {
      stops_utf16: [{ index: 1, location: 4, length: 0 }],
      exit_utf16: 9,
    }),
    makeSuffixEntry("--", "\u2014"),
    makeWordEntry("secret", "classified body", { direct_tab: false }),
  ]);
}

test("picker composes single-line summaries and numbered stop counts", () => {
  const multiline = makeWordEntry("cb", "```\nbody\n```");
  assert.equal(helpers.snippetsPickerComposeSummary(multiline), "``` \u21b5 body \u21b5 ```");
  const plain = makeWordEntry("fe", "for example");
  assert.equal(helpers.snippetsPickerStopCount(plain), 0);
  const stops = makeWordEntry("send", "send $1 to $2", {
    stops_utf16: [
      { index: 1, location: 5, length: 0 },
      { index: 2, location: 11, length: 0 },
    ],
    exit_utf16: 12,
  });
  assert.equal(helpers.snippetsPickerStopCount(stops), 2);
});

test("picker ranks empty query alphabetically and flips uppercase queries", () => {
  const snapshot = testSnapshot();
  const ranked = helpers.snippetsPickerRankSnapshot(snapshot, "");
  const triggers = ranked.map((row) => row.entry.trigger);
  assert.deepEqual(triggers, ["--", "cb", "fe", "secret", "send"]);
  const flipped = helpers.snippetsPickerRankSnapshot(snapshot, "Fe");
  const firstRow = flipped.find((row) => row.entry.canonical === "fe");
  assert.ok(firstRow);
  const display = helpers.snippetsPickerDisplayRow(firstRow, "Fe");
  assert.equal(display.trigger, "Fe");
  assert.equal(display.entry.text, "For example");
  const lower = helpers.snippetsPickerRankSnapshot(snapshot, "fe");
  const lowerRow = lower.find((row) => row.entry.canonical === "fe");
  const forced = helpers.snippetsPickerDisplayRow(lowerRow, "fe", { forceCapitalized: true });
  assert.equal(forced.trigger, "Fe");
  assert.equal(forced.capitalized, true);
});

test("picker-only entries keep their flag and stop counts", () => {
  const snapshot = testSnapshot();
  const ranked = helpers.snippetsPickerRankSnapshot(snapshot, "secret");
  assert.equal(ranked.length, 1);
  const display = helpers.snippetsPickerDisplayRow(ranked[0], "secret");
  assert.equal(display.pickerOnly, true);
  assert.match(display.summary, /classified body/);
});

test("preview renders markdown and embed strings literally with text nodes only", () => {
  const doc = makeFakeDoc();
  const container = makeFakeEl("div", doc);
  const entry = makeWordEntry("x", "see ![[foo]] and **bold** and {{code}}", {
    stops_utf16: [{ index: 1, location: 4, length: 0 }],
    exit_utf16: 34,
  });
  helpers.snippetsPickerRenderPreview(container, entry, doc);
  const rendered = container.textContent;
  assert.match(rendered, /\!\[\[foo\]\]/);
  assert.match(rendered, /\*\*bold\*\*/);
  assert.match(rendered, /\$1/);
  assert.equal(container.innerHTML, undefined);
  assert.ok(!("innerHTML" in container));
  for (const child of container.children) {
    const cls = child.className;
    assert.ok(
      cls == null || cls === "" || cls === "bob-snippets-preview-stop" || cls === "bob-snippets-preview-exit",
      "preview uses text nodes and badge spans only, got: " + cls,
    );
  }
  const badges = container.children.filter((child) => child.className === "bob-snippets-preview-stop");
  assert.equal(badges.length, 1);
  assert.equal(badges[0].textContent, "$1");
});

test("preview paints ranged stops and faint exit ticks from text only", () => {
  const doc = makeFakeDoc();
  const container = makeFakeEl("div", doc);
  const entry = makeWordEntry("def", "try default then end", {
    stops_utf16: [
      { index: 1, location: 4, length: 7 },
      { index: 0, location: 17, length: 0 },
    ],
    exit_utf16: 17,
  });
  helpers.snippetsPickerRenderPreview(container, entry, doc);
  const kinds = container.children.map((child) => child.className || "#text");
  assert.ok(kinds.includes("bob-snippets-preview-stop"));
  assert.ok(kinds.includes("bob-snippets-preview-exit"));
  assert.match(container.textContent, /default/);
});

test("q types in text controls and closes through Esc elsewhere", () => {
  const input = makeFakeEl("input", makeFakeDoc());
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "q" }, true), "type");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "q" }, false), "close");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "Escape" }, true), "close");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "[", ctrlKey: true }, false), "close");
  assert.ok(helpers.snippetsPickerIsTextControl(input));
  assert.equal(helpers.snippetsPickerIsTextControl(makeFakeEl("div", makeFakeDoc())), false);
});

function openTestPicker(snapshot = testSnapshot()) {
  const doc = makeFakeDoc();
  const actions = [];
  const editor = {
    cm: { focus() { actions.push("focus"); } },
    focus() { actions.push("fallback"); },
  };
  const modal = new helpers.SnippetsPickerModal({}, null, {
    snapshot,
    origin: { view: { editor } },
    onInsert(entry) { actions.push(entry.trigger); return { ok: true }; },
  });
  modal.modalEl = doc.createElement("div");
  modal.contentEl = modal.modalEl.createDiv();
  modal.scope = {
    register(mods, key, handler) { this.handler = handler; return handler; },
    unregister(handler) { if (this.handler === handler) this.handler = null; },
  };
  modal.onOpen();
  const input = modal.searchInput;
  doc.activeElement = input;
  return { modal, input, editor, actions, keydown: modal.scope.handler };
}

test("Picker scope lets search type, handles navigation once and scrolls the full catalog", () => {
  const entries = Array.from({ length: 70 }, (_, i) => makeWordEntry("item" + i, "body" + i));
  const { modal, input, keydown, actions } = openTestPicker(snapshotFromEntries(entries));
  for (const key of ["f", "e", "q", "Backspace"]) {
    assert.equal(keydown({ key, target: input, preventDefault: assert.fail }), true);
  }
  assert.equal(keydown({ key: "q" }), true, "fall back to the focused search control");
  const arrow = { key: "ArrowDown", target: input };
  assert.equal(keydown(arrow), false);
  input.listeners.keydown(arrow);
  input.parentElement.listeners.keydown(arrow);
  assert.equal(modal.selectedIndex, 1);
  const visible = () => modal.rowsEl.children.map(row => Number(row.getAttribute("data-snippets-row")));
  for (let i = 0; i < 4; i++) keydown({ key: "n", ctrlKey: true });
  assert.deepEqual(visible(), [1, 2, 3, 4, 5]);
  assert.equal(modal.rowsEl.children[4].getAttribute("aria-selected"), "true");
  keydown({ key: "p", ctrlKey: true });
  assert.equal(modal.selectedIndex, 4);
  input.value = "item";
  input.listeners.input();
  assert.equal(modal.selectedIndex, 0);
  assert.deepEqual(visible(), [0, 1, 2, 3, 4]);
  keydown({ key: "ArrowUp" });
  assert.deepEqual(visible(), [65, 66, 67, 68, 69]);
  keydown({ key: "ArrowDown" });
  assert.equal(modal.selectedIndex, 0);
  keydown({ key: "ArrowUp" });
  const expected = modal.rows[69].trigger;
  const enter = { key: "Enter", target: input };
  assert.equal(keydown(enter), false);
  input.listeners.keydown(enter);
  assert.deepEqual(actions, [expected], "successful insertion owns focus");
  assert.equal(modal.scope.handler, null);
});

test("Picker scope consumes close keys and restores the originating editor", () => {
  const outside = { isContentEditable: true };
  for (const event of [{ key: "Escape" }, { key: "[", ctrlKey: true },
    { key: "å", code: "BracketLeft", ctrlKey: true }, { key: "q", target: outside }]) {
    const { modal, input, keydown, actions, editor } = openTestPicker();
    assert.equal(helpers.snippetsPickerIsTextControl(outside, modal.modalEl), false);
    if (event.key === "Escape") editor.cm = null;
    let prevented = false;
    assert.equal(keydown({ target: input, ...event, preventDefault() { prevented = true; } }), false);
    assert.ok(prevented);
    assert.equal(modal.scope.handler, null);
    assert.deepEqual(actions, [editor.cm ? "focus" : "fallback"]);
  }
});

test("Picker ignores modified close keys and composition", () => {
  for (const event of [
    { key: "[", ctrlKey: true, shiftKey: true }, { key: "[", ctrlKey: true, altKey: true },
    { key: "[", ctrlKey: true, metaKey: true }, { key: "q", ctrlKey: true },
    { key: "Q", metaKey: true }, { key: "q", altKey: true },
    { key: "q", isComposing: true }, { key: "Escape", keyCode: 229 }, { key: "Enter", isComposing: true },
  ]) assert.equal(helpers.snippetsPickerClassifyKey(event, false), "ignore");
});

test("picker navigation, insert, and config keys classify correctly", () => {
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "ArrowDown" }, true), "down");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "ArrowUp" }, true), "up");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "n", ctrlKey: true }, true), "down");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "p", ctrlKey: true }, true), "up");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "Enter" }, true), "insert");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "Enter", shiftKey: true }, true), "insert-capitalized");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "Tab" }, true), "insert");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "e", ctrlKey: true }, true), "open-config");
  assert.equal(helpers.snippetsPickerClassifyKey({ key: "a" }, true), "ignore");
});

test("origin validation refuses edits made while the picker is open", () => {
  const docText = "hello fe";
  const origin = helpers.snippetsPickerCaptureOrigin({
    view: null,
    filePath: "notes/a.md",
    docText,
    selectionFrom: 8,
    selectionTo: 8,
    catalogRevision: "rev-1",
  });
  assert.equal(helpers.snippetsPickerValidateOrigin(origin, { filePath: "notes/a.md", docText }).ok, true);
  assert.equal(
    helpers.snippetsPickerValidateOrigin(origin, { filePath: "notes/a.md", docText: "hello fe!" }).ok,
    false,
  );
  assert.equal(
    helpers.snippetsPickerValidateOrigin(origin, { filePath: "notes/b.md", docText }).ok,
    false,
  );
  const selOrigin = helpers.snippetsPickerCaptureOrigin({
    view: null,
    filePath: "notes/a.md",
    docText: "hello [fe]",
    selectionFrom: 6,
    selectionTo: 10,
    catalogRevision: "rev-1",
  });
  assert.equal(
    helpers.snippetsPickerValidateOrigin(selOrigin, { filePath: "notes/a.md", docText: "hello [xx]" }).ok,
    false,
  );
});

test("picker insertion refuses frontmatter and fence-line positions", () => {
  const entry = makeWordEntry("cb", "```\n$1\n```");
  assert.equal(helpers.snippetsPickerInsertPositionAllowed(entry, { isFrontmatter: true }).ok, false);
  assert.equal(
    helpers.snippetsPickerInsertPositionAllowed(entry, { lineText: "---" }).ok,
    false,
  );
  assert.equal(
    helpers.snippetsPickerInsertPositionAllowed(entry, { lineText: "```js" }).ok,
    false,
  );
  const word = makeWordEntry("fe", "for example");
  assert.equal(helpers.snippetsPickerInsertPositionAllowed(word, { lineText: "hello " }).ok, true);
});

test("picker plans indented multiline inserts from the origin", () => {
  const entry = makeWordEntry("cb", "```\n\n```", {
    stops_utf16: [{ index: 1, location: 4, length: 0 }],
    exit_utf16: 9,
  });
  const origin = helpers.snippetsPickerCaptureOrigin({
    view: null,
    filePath: "notes/a.md",
    docText: "    ",
    selectionFrom: 4,
    selectionTo: 4,
    catalogRevision: "rev-1",
  });
  const planned = helpers.snippetsPickerPlanInsert(entry, origin, "    ");
  assert.match(planned.text, /    ```/);
  assert.match(planned.text, /\n    \n/);
  assert.ok(planned.selectionFrom >= 4);
});

test("Ctrl+G leader arms in insert/normal, refuses visual and overlays", () => {
  assert.equal(
    helpers.snippetsShouldArmCtrlGLeader({ settings: { enableCtrlGLeader: true }, vimState: null }).ok,
    true,
  );
  assert.equal(
    helpers.snippetsShouldArmCtrlGLeader({ settings: { enableCtrlGLeader: false }, vimState: null }).ok,
    false,
  );
  assert.equal(
    helpers.snippetsShouldArmCtrlGLeader({
      settings: { enableCtrlGLeader: true },
      vimState: { insertMode: true, visualMode: true },
    }).ok,
    false,
  );
  assert.equal(
    helpers.snippetsShouldArmCtrlGLeader({
      settings: { enableCtrlGLeader: true },
      vimState: null,
      overlayOpen: true,
    }).ok,
    false,
  );
  assert.equal(helpers.snippetsCtrlGClassifyKey({ key: "s" }), "insert");
  assert.equal(helpers.snippetsCtrlGClassifyKey({ key: "R" }), "reload");
  assert.equal(helpers.snippetsCtrlGClassifyKey({ key: "Escape" }), "cancel");
  assert.equal(helpers.snippetsCtrlGClassifyKey({ key: "q" }), "cancel");
  assert.equal(helpers.snippetsCtrlGClassifyKey({ key: "x" }), "cancel-unbound");
});

test("Ctrl+G leader dispatches S and R and cleans up timers", () => {
  let opened = 0;
  let reloaded = 0;
  const timers = new Map();
  let nextId = 1;
  const leader = helpers.snippetsCreateCtrlGLeader({
    getSettings: () => ({ enableCtrlGLeader: true }),
    openPicker: () => {
      opened += 1;
    },
    reloadCatalog: () => {
      reloaded += 1;
    },
    setTimeout: (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
  });
  leader.handleLeaderKey({ key: "s" });
  assert.equal(opened, 1);
  leader.handleLeaderKey({ key: "R" });
  assert.equal(reloaded, 1);
  leader.handleLeaderKey({ key: "x" });
  assert.equal(opened, 1);
  leader.dispose();
  assert.equal(timers.size, 0);
});

test("Ctrl+G leader claims the host keymap before root shortcuts and releases it", () => {
  class FakeScope {
    constructor(parent) {
      this.parent = parent || null;
      this.handlers = [];
    }
    register(modifiers, key, callback) {
      const handler = { modifiers, key, callback };
      this.handlers.push(handler);
      return handler;
    }
  }
  const baseScope = new FakeScope();
  const pushed = [];
  const popped = [];
  const app = {
    scope: baseScope,
    keymap: {
      pushScope(scope) { pushed.push(scope); },
      popScope(scope) { popped.push(scope); },
    },
  };
  let handled = 0;
  const leader = helpers.snippetsCreateCtrlGLeader({
    app,
    getSettings: () => ({ enableCtrlGLeader: true }),
    onCtrlG: () => { handled += 1; return true; },
  });

  assert.equal(leader.install(), true);
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].parent, baseScope);
  assert.deepEqual(pushed[0].handlers[0].modifiers, ["Ctrl"]);
  assert.equal(pushed[0].handlers[0].key, "g");
  assert.equal(pushed[0].handlers[0].callback({ key: "g", ctrlKey: true }), false);
  assert.equal(handled, 1);

  const vim = { insertMode: false, inputState: {} };
  const plugin = new helpers.BobSnippetsPlugin(app);
  plugin.snippetsCtrlGLeader = leader;
  const cm = { cm: { state: { vim } } };
  app.workspace = { getActiveViewOfType: () => ({ editor: { cm } }) };
  const key = { key: "g", ctrlKey: true };
  for (const input of [{ operator: "delete" }, { prefixRepeat: ["2"] }]) {
    vim.inputState = input;
    assert.equal(leader.arm(null, { vimState: vim }), false);
    assert.equal(plugin.snippetsHandleCtrlGKeydown(key), false);
    assert.equal(pushed.length, 1);
  }
  vim.inputState = {};
  assert.equal(plugin.snippetsHandleCtrlGKeydown(key), true);
  assert.equal(pushed.length, 2);
  leader.dispose();
  assert.deepEqual(popped, [pushed[1], pushed[0]]);
});

test("leader hint delay exceeds 250 ms", () => {
  assert.ok(helpers.SNIPPETS_CTRL_G_HINT_DELAY_MS > 250);
  assert.equal(helpers.SNIPPETS_PICKER_VISIBLE_ROWS, 5);
});
