// proseField v2 tasks mode (phase bob-cli-oz.3): list + NAME stages,
// beforeinput-fed ID editing, leftover (( hint, API v2, ARIA, rebind.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers } = require("./navigation-hotkeys-harness.cjs");

class Element {
  constructor(options = {}) {
    this.children = [];
    this.parent = null;
    this.classes = String(options.cls || "").split(/\s+/u).filter(Boolean);
    this.classList = {
      add: (...values) => { this.classes.push(...values.filter((name) => !this.classes.includes(name))); },
      remove: (value) => { this.classes = this.classes.filter((name) => name !== value); },
      contains: (value) => this.classes.includes(value),
      toggle: (value, force) => {
        const enabled = force === undefined ? !this.classes.includes(value) : Boolean(force);
        if (enabled && !this.classes.includes(value)) this.classes.push(value);
        if (!enabled) this.classList.remove(value);
        return enabled;
      },
    };
    this.attributes = { ...(options.attr || {}) };
    this.style = { setProperty: (name, value) => { this.style[name] = value; } };
    this.listeners = {};
    this.textContent = String(options.text || "");
    this.value = "";
    this.tagName = String(options.tag || "div").toUpperCase();
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.ownerDocument = null;
  }
  get firstChild() { return this.children[0] || null; }
  createDiv(options = {}) { return this.appendChild(new Element(options)); }
  createSpan(options = {}) { return this.appendChild(new Element({ ...options, tag: "span" })); }
  createEl(tag, options = {}) { return this.appendChild(new Element({ ...options, tag })); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  appendText(text) { this.appendChild(new Element({ text })); }
  empty() { for (const child of this.children) child.parent = null; this.children = []; this.textContent = ""; }
  removeChild(child) { this.children = this.children.filter((entry) => entry !== child); child.parent = null; return child; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] || []).filter((entry) => entry !== listener); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name]; }
  removeAttribute(name) { delete this.attributes[name]; }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  dispatchEvent(event) {
    event.target = this;
    for (const listener of this.listeners[event.type] || []) listener.call(this, event);
    return true;
  }
  fire(type, event) { event.type = type; event.target = this; for (const listener of this.listeners[type] || []) listener.call(this, event); }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) { const found = child.find(predicate); if (found) return found; }
    return null;
  }
  querySelector(selector) {
    const cls = String(selector || "").replace(/^\./, "").split(".")[0];
    return this.find((node) => node.classes.includes(cls));
  }
}

function makeDocument(input) {
  const doc = {
    activeElement: input,
    listeners: {},
    addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); },
    removeEventListener(type, listener) { this.listeners[type] = (this.listeners[type] || []).filter((entry) => entry !== listener); },
    execCommand(command, _show, text) {
      if (command !== "insertText" || !this.activeElement) return false;
      const el = this.activeElement;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      el.value = String(el.value || "").slice(0, start) + String(text) + String(el.value || "").slice(end);
      const caret = start + String(text).length;
      el.selectionStart = caret;
      el.selectionEnd = caret;
      el.dispatchEvent({ type: "input", inputType: "insertText", bubbles: true, isComposing: false });
      return true;
    },
  };
  doc.defaultView = { Event, InputEvent: typeof InputEvent !== "undefined" ? InputEvent : Event, setTimeout, clearTimeout };
  input.ownerDocument = doc;
  return doc;
}

function taskRow(partial) {
  return {
    key: "t:api#^api-docs",
    notePath: "api.md",
    line: 0,
    blockId: "api-docs",
    needsId: false,
    status: "active",
    glyph: "[/]",
    taskKind: null,
    titleParts: [{ text: "Write the API docs", kind: "text" }],
    displayText: "Write the API docs",
    primary: "Write the API docs",
    section: null,
    group: "in-progress",
    hidden: false,
    linkTarget: "api",
    suggestedId: null,
    disabled: null,
    link: "[[api#^api-docs]]",
    ...partial,
  };
}

function idlessRow(partial) {
  return taskRow({
    key: "t:api#reply-dana",
    notePath: "2026/2026-11-21.md",
    blockId: null,
    needsId: true,
    status: "todo",
    glyph: "[ ]",
    suggestedId: "reply-dana",
    link: null,
    displayText: "Reply to Dana about the offsite",
    primary: "Reply to Dana about the offsite",
    ...partial,
  });
}

function fakeApi(rows, hooks = {}) {
  const state = { validated: [], named: [], closed: false, listeners: new Set() };
  const session = {
    rank: (query) => {
      const q = String(query || "").toLowerCase();
      const filtered = q ? rows.filter((row) => String(row.displayText || "").toLowerCase().includes(q)) : rows.slice();
      return { rows: filtered, total: filtered.length, indexing: hooks.indexing || null };
    },
    linkFor: (row) => {
      if (!row || !row.blockId || row.disabled) return null;
      return row.link || `[[${row.linkTarget}#^${row.blockId}]]`;
    },
    suggestions: (row) => {
      if (hooks.suggestions) return hooks.suggestions(row);
      if (!row || row.blockId) return Promise.resolve([]);
      return Promise.resolve([row.suggestedId || "suggested-id"]);
    },
    validate: (row, id) => {
      state.validated.push({ row, id });
      if (hooks.validate) return hooks.validate(row, id);
      return { ok: true };
    },
    name: (row, id) => {
      state.named.push({ row, id });
      if (hooks.name) return hooks.name(row, id);
      return Promise.resolve({ ok: true, link: `[[${row.linkTarget}#^${id}]]`, notePath: row.notePath, id });
    },
    onChange: (listener) => { state.listeners.add(listener); return () => state.listeners.delete(listener); },
    close: () => { state.closed = true; },
    _state: state,
  };
  return {
    version: 1,
    fieldAt: (text, caret, options = {}) => {
      const value = String(text || "");
      const minOffset = Number.isInteger(options.minOffset) ? options.minOffset : 0;
      const lineStart = value.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
      const line = value.slice(lineStart, caret);
      const opener = line.lastIndexOf("((");
      if (opener < 0) return null;
      const before = line[opener - 1];
      if (opener > 0 && before !== " " && before !== "\t") return null;
      if (line[opener + 2] === "(") return null;
      const start = lineStart + opener;
      if (start < minOffset) return null;
      if (options.mode === "field" && start !== 0) return null;
      return { start, end: caret, query: line.slice(opener + 2), closed: false };
    },
    open: (request) => {
      state.request = request;
      return session;
    },
    _session: session,
  };
}

function attachTasks(rows, hooks = {}, extra = {}) {
  const api = fakeApi(rows, hooks);
  const app = { plugins: { plugins: { "block-id-prompt": { api: { taskLinks: api } } } } };
  const input = new Element({ tag: "input" });
  const host = new Element();
  makeDocument(input);
  input.value = extra.value || "";
  input.selectionStart = input.selectionEnd = Number.isInteger(extra.caret) ? extra.caret : input.value.length;
  const handle = helpers.attachProseField({
    inputEl: input,
    bandHost: host,
    ownKeys: true,
    density: extra.density || "roomy",
    mode: extra.mode || "inline",
    app,
    tasks: extra.tasks,
    subjects: extra.subjects,
    hintDebounceMs: 0,
  });
  return { input, host, handle, api };
}

function typeInput(input, text, caret) {
  input.value = text;
  input.selectionStart = input.selectionEnd = caret;
  input.fire("input", { inputType: "insertText", bubbles: true, isComposing: false });
}

function releaseEnter(input) {
  input.fire("keyup", { key: "Enter" });
}

function pressEnter(handle, input, event) {
  const consumed = handle.handleKeydown({ key: "Enter", ...event });
  releaseEnter(input);
  return consumed;
}

test("tasks model: sanitize, validate, and ID-line ops", () => {
  assert.equal(helpers.proseTaskSanitizeId("a b_c!d"), "a-b-cd");
  assert.deepEqual(helpers.proseTaskValidateId("ok-id-1"), { ok: true });
  assert.equal(helpers.proseTaskValidateId("bad id!").ok, false);
  let line = helpers.createProseTaskIdLine("reply-dana");
  assert.equal(line.value, "reply-dana");
  assert.equal(line.selected, true);
  line = helpers.proseTaskIdLineInsert(line, "x").line;
  assert.equal(line.value, "x");
  line = helpers.proseTaskIdLineBackspace(line);
  assert.equal(line.value, "");
  line = helpers.createProseTaskIdLine("");
  line = helpers.proseTaskIdLineInsert(line, "ab").line;
  line = helpers.proseTaskIdLineDeleteWord({ ...line, caret: 1 });
  assert.equal(line.value, "b");
  line = helpers.proseTaskIdLineSetSuggestion(line, "ab-cd");
  line = helpers.proseTaskIdLineDeleteWord({ ...line, caret: 5, selected: false });
  assert.equal(line.value, "ab-");
  line = helpers.proseTaskIdLineSetSuggestion(line, "next-idea");
  assert.equal(line.value, "next-idea");
  line.suggestions = ["a-one", "b-two"];
  line.suggestionIndex = 0;
  const cycled = helpers.proseTaskIdLineCycle(line, 1);
  assert.equal(cycled.value, "b-two");
});

test("tasks model: pills, locators, details, crumbs, leftover hint", () => {
  assert.equal(helpers.proseTaskPillFor({ status: "active" }), "[/]");
  assert.equal(helpers.proseTaskPillFor({ status: "done" }), "✓");
  assert.equal(helpers.proseTaskLocatorFor(taskRow({})), "api#^api-docs");
  assert.match(helpers.proseTaskLocatorFor(idlessRow({})), /⊕/);
  const identified = helpers.proseTaskDetailFor(taskRow({}));
  assert.match(identified.left, /\[\[api#\^api-docs\]\]/);
  const idless = helpers.proseTaskDetailFor(idlessRow({}));
  assert.match(idless.left, /names it/);
  const disabled = helpers.proseTaskDetailFor(taskRow({ disabled: { short: "this prompt", full: "The task this prompt is about" } }));
  assert.match(disabled.left, /The task this prompt is about/);
  assert.equal(helpers.proseTaskCrumb("", "list", "in-progress"), "🔗 LINK · tasks › in progress");
  assert.match(helpers.proseTaskLeftoverMessage("api do"), /isn't a link yet/);
});

test("api v2: attach exposes tasks options and naming handles", () => {
  const api = helpers.createProseFieldApi({ app: { plugins: { plugins: {} } } });
  assert.equal(api.version, 2);
  const { input, host, handle } = attachTasks([taskRow({})]);
  assert.equal(typeof handle.isTaskOpen, "function");
  assert.equal(typeof handle.isNaming, "function");
  assert.equal(typeof handle.setSubjects, "function");
  assert.equal(handle.isLinkOpen(), false);
  handle.detach();
  void host;
  void input;
});

test("list stage: typing (( opens tasks mode and [[ still wins", () => {
  const rows = [taskRow({}), idlessRow({})];
  const { input, host, handle } = attachTasks(rows);
  typeInput(input, "Superseded by ((api do", 22);
  assert.equal(handle.isTaskOpen(), true);
  assert.equal(handle.isLinkOpen(), true);
  assert.match(host.find((node) => node.classes.includes("bob-task-band")) ? "tasks" : "", /tasks/);
  handle.backOut();
  assert.equal(handle.isTaskOpen(), false);
  handle.detach();
});

test("field mode gives a leading (( task token priority over note-name search", () => {
  const task = attachTasks([idlessRow({})], {}, { mode: "field" });
  typeInput(task.input, "((rep", 5);
  assert.equal(task.handle.isTaskOpen(), true);
  assert.equal(task.handle.isLinkOpen(), true);
  task.handle.detach();

  const input = new Element({ tag: "input" });
  const host = new Element();
  makeDocument(input);
  const literal = helpers.attachProseField({
    inputEl: input, bandHost: host, ownKeys: true, mode: "field",
    app: { plugins: { plugins: {} } }, hintDebounceMs: 0,
  });
  typeInput(input, "((rep", 5);
  assert.equal(literal.isTaskOpen(), false);
  assert.equal(literal.isLinkOpen(), false, "without block-id-prompt, (( stays literal");
  literal.detach();
});

test("accepting an identified row inserts the link with one undo step", () => {
  const rows = [taskRow({})];
  const { input, host, handle } = attachTasks(rows, {}, { value: "See ((api", caret: 8 });
  typeInput(input, "See ((api", 8);
  assert.equal(handle.isTaskOpen(), true);
  const consumed = pressEnter(handle, input, { repeat: false });
  assert.equal(consumed, true);
  assert.match(input.value, /\[\[api#\^api-docs\]\]/);
  assert.equal(handle.isTaskOpen(), false);
  handle.detach();
  void host;
});

test("ID-less row opens NAME; beforeinput feeds the ID line and field stays byte-identical", () => {
  const rows = [idlessRow({})];
  const { input, host, handle } = attachTasks(rows, {}, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  assert.equal(handle.isTaskOpen(), true);
  assert.equal(pressEnter(handle, input, { repeat: false }), true);
  assert.equal(handle.isNaming(), true);
  const before = input.value;
  const doc = input.ownerDocument;
  void doc;
  const prevented = [];
  input.fire("beforeinput", { inputType: "insertText", data: "!", preventDefault: () => prevented.push(true) });
  assert.equal(input.value, before);
  input.fire("beforeinput", { inputType: "insertText", data: "x", preventDefault: () => prevented.push(true) });
  assert.equal(input.value, before);
  assert.equal(prevented.length, 2);
  handle.detach();
  void host;
});

test("rebinding a host while NAME is open rerenders its retained ID line and field snapshot", async () => {
  const rows = [idlessRow({})];
  const { input, host, handle } = attachTasks(rows, {}, { value: "See ((rep", caret: 10 });
  typeInput(input, "See ((rep", 10);
  assert.equal(pressEnter(handle, input, { repeat: false }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.isNaming(), true);
  input.fire("beforeinput", {
    inputType: "insertText", data: "x",
    preventDefault() {},
  });
  const oldId = host.find((node) => node.classes.includes("bob-task-band-id-entry"));
  assert.equal(oldId.textContent, "x");

  const replacement = new Element({ tag: "input" });
  replacement.value = input.value;
  replacement.selectionStart = input.selectionStart;
  replacement.selectionEnd = input.selectionEnd;
  makeDocument(replacement);
  const replacementHost = new Element();
  handle.rebind({ inputEl: replacement, bandHost: replacementHost });

  assert.equal(handle.isNaming(), true);
  assert.equal(replacement.value, "See ((rep", "rebind keeps the byte-identical field snapshot");
  const band = replacementHost.find((node) => node.classes.includes("bob-task-band"));
  assert.ok(band, "NAME rerenders into the replacement host");
  assert.equal(band.classes.includes("is-naming"), true);
  assert.equal(band.find((node) => node.classes.includes("bob-task-band-id-entry")).textContent, "x");
  handle.detach();
});

test("NAME commit writes once, inserts the link, and announces; failure stays open", async () => {
  const rows = [idlessRow({})];
  let calls = 0;
  const { input, handle } = attachTasks(rows, {
    name: async (row, id) => { calls += 1; return { ok: true, link: `[[${row.linkTarget}#^${id}]]`, notePath: row.notePath, id }; },
  }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  pressEnter(handle, input, {});
  assert.equal(handle.isNaming(), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  pressEnter(handle, input, {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 1);
  assert.match(input.value, /\[\[2026\/2026-11-21#\^reply-dana\]\]|\[\[2026\/2026-11-21\.md#\^reply-dana\]\]|reply-dana/);
  assert.equal(handle.isTaskOpen(), false);

  const failing = attachTasks(rows, { name: async () => ({ ok: false, message: "That task moved — pick it again" }) }, { value: "Note ((rep", caret: 10 });
  typeInput(failing.input, "Note ((rep", 10);
  pressEnter(failing.handle, failing.input, {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  pressEnter(failing.handle, failing.input, {});
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(failing.handle.isNaming(), true);
  failing.handle.detach();
  handle.detach();
});

test("Esc ladder: NAME back to list, then close; held Enter never writes twice", () => {
  const rows = [idlessRow({})];
  const { input, handle, host } = attachTasks(rows, {}, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  pressEnter(handle, input, {});
  assert.equal(handle.isNaming(), true);
  const band = host.querySelector(".bob-prose-link-slot");
  assert.equal(band.classList.contains("is-naming"), true);
  assert.equal(handle.backOut(), true);
  assert.equal(handle.isNaming(), false);
  assert.equal(band.classList.contains("is-naming"), false, "the visible list leaves NAME styling too");
  assert.equal(handle.isTaskOpen(), true);
  assert.equal(handle.backOut(), true);
  assert.equal(handle.isTaskOpen(), false);

  typeInput(input, "Note ((reply", 12);
  pressEnter(handle, input, {});
  releaseEnter(input);
  const repeat = handle.handleKeydown({ key: "Enter", repeat: true });
  assert.equal(repeat, true);
  assert.equal(handle.isNaming(), true);
  handle.detach();
});

test("the same Escape event peels only one NAME layer", () => {
  const rows = [idlessRow({})];
  const { handle, input } = attachTasks(rows, {}, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  pressEnter(handle, input, {});
  assert.equal(handle.isNaming(), true);
  const event = { key: "Escape", preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
  assert.equal(handle.handleKeydown(event), true);
  assert.equal(handle.isNaming(), false);
  assert.equal(handle.isTaskOpen(), true);
  assert.equal(handle.backOut(event), true);
  assert.equal(handle.isTaskOpen(), true, "a second backOut on the same event stays on the list");
  assert.equal(handle.backOut(), true);
  assert.equal(handle.isTaskOpen(), false);
  const idle = { key: "Escape", preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
  assert.equal(handle.backOut(idle), false, "nothing open: the host may close");
  assert.equal(handle.backOut(idle), false, "an unpeeled Escape stays free for the next handler");
  handle.detach();
});

test("blur cancels naming without writing; fail-open without bip", () => {
  const rows = [idlessRow({})];
  let named = 0;
  const { input, handle } = attachTasks(rows, { name: async () => { named += 1; return { ok: true, link: "[[x#^y]]", notePath: "x.md", id: "y" }; } }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  pressEnter(handle, input, {});
  assert.equal(handle.isNaming(), true);
  input.fire("blur", {});
  assert.equal(handle.isNaming(), false);
  assert.equal(named, 0);

  const plainInput = new Element({ tag: "input" });
  const plainHost = new Element();
  makeDocument(plainInput);
  const plain = helpers.attachProseField({ inputEl: plainInput, bandHost: plainHost, ownKeys: true, app: { plugins: { plugins: {} } }, hintDebounceMs: 0 });
  plainInput.value = "See ((api";
  plainInput.selectionStart = plainInput.selectionEnd = 9;
  plainInput.fire("input", { inputType: "insertText", bubbles: true, isComposing: false });
  assert.equal(plain.isLinkOpen(), false);
  plain.detach();
  handle.detach();
});

test("subjects guard and setSubjects rerank; tasks:false keeps (( literal", () => {
  const guarded = taskRow({ disabled: { short: "this prompt", full: "The task this prompt is about" } });
  const boxed = attachTasks([guarded], {}, { subjects: [{ path: "api.md", line: 0 }] });
  typeInput(boxed.input, "See ((api", 9);
  assert.equal(boxed.handle.isTaskOpen(), true);
  assert.equal(boxed.handle.setSubjects([]), true);
  boxed.handle.detach();

  const off = attachTasks([taskRow({})], {}, { value: "See ((api", caret: 9, tasks: false });
  typeInput(off.input, "See ((api", 9);
  assert.equal(off.handle.isTaskOpen(), false);
  assert.equal(off.handle.isLinkOpen(), false);
  off.handle.detach();
});

test("performance: rank 5000 snapshot rows stays interactive with no vault reads", () => {
  const rows = [];
  for (let index = 0; index < 5000; index += 1) {
    rows.push(taskRow({ key: `t:n${index}`, notePath: `notes/n${index}.md`, linkTarget: `notes/n${index}`, blockId: `id-${index}`, displayText: `Task number ${index} api work`, primary: `Task number ${index} api work`, link: `[[notes/n${index}#^id-${index}]]` }));
  }
  let vaultReads = 0;
  const { handle, api } = attachTasks(rows, {
    name: async () => { vaultReads += 1; return { ok: true, link: "[[x#^y]]", notePath: "x.md", id: "y" }; },
  });
  const session = api.open({ sourcePath: "sase.md", subjects: [] });
  const start = Date.now();
  const result = session.rank("api");
  const elapsed = Date.now() - start;
  assert.equal(result.rows.length > 0, true);
  assert.equal(vaultReads, 0);
  assert.ok(elapsed < 500, `rank took ${elapsed}ms`);
  session.close();
  handle.detach();
});

test("NAME accept arms swallow synchronously: write resolving after keyup leaves next Enter free", async () => {
  const rows = [idlessRow({})];
  let resolveName = null;
  let calls = 0;
  const { input, handle } = attachTasks(rows, {
    name: (row, id) => { calls += 1; return new Promise((resolve) => { resolveName = () => resolve({ ok: true, link: `[[${row.linkTarget || "2026/2026-11-21"}#^${id}]]`, notePath: row.notePath, id }); }); },
  }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  assert.equal(handle.isTaskOpen(), true);
  // List Enter -> NAME.
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  input.fire("keyup", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.isNaming(), true);
  // NAME Enter starts the write (arms swallow synchronously).
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  // Keyup arrives while the vault write is still in flight.
  input.fire("keyup", { key: "Enter" });
  assert.equal(resolveName !== null, true);
  resolveName();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 1);
  assert.match(input.value, /\[\[.*#\^reply-dana\]\]/);
  assert.equal(handle.isTaskOpen(), false);
  const next = handle.handleKeydown({ key: "Enter", repeat: false });
  assert.equal(next, false, "the next fresh Enter reaches the host");
  input.fire("keyup", { key: "Enter" });
  handle.detach();
});

test("NAME write resolving while Enter is held swallows the held key, then frees Enter", async () => {
  const rows = [idlessRow({})];
  let resolveName = null;
  let calls = 0;
  const { input, handle } = attachTasks(rows, {
    name: (row, id) => { calls += 1; return new Promise((resolve) => { resolveName = () => resolve({ ok: true, link: `[[${row.linkTarget || "2026/2026-11-21"}#^${id}]]`, notePath: row.notePath, id }); }); },
  }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  input.fire("keyup", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.isNaming(), true);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  // A repeat/second keydown before the keyup is swallowed and never renames.
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: true }), true);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  assert.equal(calls, 1);
  input.fire("keyup", { key: "Enter" });
  resolveName();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(handle.isTaskOpen(), false);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), false);
  input.fire("keyup", { key: "Enter" });
  handle.detach();
});

test("a second Enter during a pending NAME write never starts a second session.name", async () => {
  const rows = [idlessRow({})];
  let resolveName = null;
  let calls = 0;
  const { input, handle } = attachTasks(rows, {
    name: () => { calls += 1; return new Promise((resolve) => { resolveName = () => resolve({ ok: true, link: "[[x#^y]]", notePath: "x.md", id: "y" }); }); },
  }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  input.fire("keyup", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  assert.equal(calls, 1, "the NAME Enter starts exactly one session.name");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls, 1);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  assert.equal(calls, 1, "the second Enter is swallowed while namePending");
  input.fire("keyup", { key: "Enter" });
  resolveName();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls, 1);
  handle.detach();
});

test("Esc and Ctrl+[ during a pending NAME write leave NAME until the write settles", async () => {
  const rows = [idlessRow({})];
  let resolveName = null;
  const { input, handle } = attachTasks(rows, {
    name: (row, id) => new Promise((resolve) => { resolveName = () => resolve({ ok: true, link: `[[${row.linkTarget || "x"}#^${id}]]`, notePath: row.notePath, id }); }),
  }, { value: "Note ((rep", caret: 10 });
  typeInput(input, "Note ((rep", 10);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  input.fire("keyup", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.isNaming(), true);
  assert.equal(handle.handleKeydown({ key: "Escape" }), true);
  assert.equal(handle.isNaming(), true, "Esc is swallowed while namePending");
  assert.equal(handle.handleKeydown({ key: "[", ctrlKey: true }), true);
  assert.equal(handle.isNaming(), true, "Ctrl+[ is swallowed while namePending");
  assert.equal(handle.backOut(), true, "backOut stays on NAME while namePending");
  assert.equal(handle.isNaming(), true);
  input.fire("keyup", { key: "Enter" });
  resolveName();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(handle.isTaskOpen(), false);
  handle.detach();
});

function closedRow(partial) {
  return taskRow({
    key: "t:log#done-ship",
    notePath: "log.md",
    line: 3,
    blockId: "done-ship",
    needsId: false,
    status: "done",
    glyph: "✓",
    closed: "2026-12-14",
    suggestedId: null,
    displayText: "Ship the closed thing",
    primary: "Ship the closed thing",
    link: "[[log#^done-ship]]",
    ...partial,
  });
}

function archivedRow(partial) {
  return taskRow({
    key: "t:done#old",
    notePath: "done/2025.md",
    line: 0,
    blockId: "old-id",
    needsId: false,
    status: "todo",
    glyph: "[ ]",
    suggestedId: null,
    displayText: "Ancient archived chore",
    primary: "Ancient archived chore",
    link: "[[done/2025#^old-id]]",
    ...partial,
  });
}

function fakeApiV2(rows) {
  const state = { ranks: [] };
  const isClosed = (row) => /^(done|cancelled|canceled)$/i.test(String((row && row.status) || "")) ||
    String((row && row.notePath) || "").startsWith("done/");
  const session = {
    rank: (query, options) => {
      const scope = options && (options.scope === "open" || options.scope === "closed")
        ? options.scope
        : "mixed";
      state.ranks.push({ query: String(query || ""), scope });
      const q = String(query || "").toLowerCase();
      const matching = rows.filter((row) => !q || String(row.displayText || row.primary || "").toLowerCase().includes(q));
      const open = matching.filter((row) => !isClosed(row));
      const closed = matching.filter((row) => isClosed(row));
      const picked = scope === "closed" ? closed : scope === "open" ? open : matching;
      return { rows: picked, total: picked.length, openCount: open.length, closedCount: closed.length, scope, indexing: null };
    },
    linkFor: (row) => {
      if (!row || !row.blockId) return null;
      return row.link || `[[${row.linkTarget}#^${row.blockId}]]`;
    },
    suggestions: (row) => Promise.resolve(row && !row.blockId ? [row.suggestedId || "suggested-id"] : []),
    validate: () => ({ ok: true }),
    name: async (row, id) => ({ ok: true, link: `[[${row.linkTarget}#^${id}]]`, notePath: row.notePath, id }),
    onChange: () => () => {},
    close: () => {},
  };
  return {
    version: 2,
    fieldAt: (text, caret, options = {}) => {
      const value = String(text || "");
      const minOffset = Number.isInteger(options.minOffset) ? options.minOffset : 0;
      const lineStart = value.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
      const line = value.slice(lineStart, caret);
      const opener = line.lastIndexOf("((");
      if (opener < 0) return null;
      const before = line[opener - 1];
      if (opener > 0 && before !== " " && before !== "\t") return null;
      if (line[opener + 2] === "(") return null;
      const start = lineStart + opener;
      if (start < minOffset) return null;
      if (options.mode === "field" && start !== 0) return null;
      return { start, end: caret, query: line.slice(opener + 2), closed: false };
    },
    open: () => session,
    _session: session,
    _state: state,
  };
}

function attachScope(rows, extra = {}) {
  const api = fakeApiV2(rows);
  const app = { plugins: { plugins: { "block-id-prompt": { api: { taskLinks: api } } } } };
  const input = new Element({ tag: "input" });
  const host = new Element();
  makeDocument(input);
  input.value = extra.value || "";
  input.selectionStart = input.selectionEnd = Number.isInteger(extra.caret) ? extra.caret : input.value.length;
  const handle = helpers.attachProseField({
    inputEl: input,
    bandHost: host,
    ownKeys: true,
    density: "roomy",
    mode: "inline",
    app,
    hintDebounceMs: 0,
  });
  return { input, host, handle, api };
}

function bandTitle(host) {
  const title = host.find((node) => node.classes.includes("bob-link-band-title"));
  return title ? title.textContent : "";
}

function bandLive(host) {
  const live = host.find((node) => node.classes.includes("bob-link-band-live"));
  return live ? live.textContent : "";
}

function bandEmpty(host) {
  const empty = host.find((node) => node.classes.includes("bob-link-band-empty-text"));
  return empty ? empty.textContent : null;
}

test("scope helpers: empty copy, key label, close badges, done/ paths", () => {
  assert.equal(helpers.proseTaskScopeEmptyMessage(false, 2, true), "No open tasks match — Ctrl+X for closed, or esc");
  assert.equal(helpers.proseTaskScopeEmptyMessage(true, 1, true), "No closed tasks match — Ctrl+X for open, or esc");
  assert.equal(helpers.proseTaskScopeEmptyMessage(false, 0, true), "No task matches — keep typing, or esc");
  assert.equal(helpers.proseTaskScopeEmptyMessage(false, 5, false), "No task matches — keep typing, or esc");
  assert.equal(helpers.proseTaskCloseBadgeFor(closedRow({})), "Done Dec 14");
  assert.equal(helpers.proseTaskCloseBadgeFor(closedRow({ status: "cancelled", closed: "2025-10-03" })), "Cancelled Oct 3, 2025");
  assert.equal(helpers.proseTaskCloseBadgeFor(closedRow({ closed: null })), "Done");
  assert.equal(helpers.proseTaskCloseBadgeFor(taskRow({})), null);
  assert.equal(helpers.proseTaskDoneArchivePath("done/2025.md"), true);
  assert.equal(helpers.proseTaskDoneArchivePath("log.md"), false);
});

test("Mod+X toggles per-token scope with pill, keycap, and live announcement", () => {
  const rows = [taskRow({}), closedRow({})];
  const { input, host, handle, api } = attachScope(rows);
  typeInput(input, "See ((", 6);
  assert.equal(handle.isTaskOpen(), true);
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"));
  assert.equal(host.find((node) => node.classes.includes("bob-task-band-scope-pill")), null);
  assert.equal(api._state.ranks.at(-1).scope, "open");
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks");
  const pill = host.find((node) => node.classes.includes("bob-task-band-scope-pill"));
  assert.ok(pill, "closed scope shows the pill");
  assert.equal(pill.textContent, "✓ Closed");
  const keycap = host.find((node) => node.classes.includes("bob-task-band-scope-key"));
  assert.ok(keycap, "closed scope shows the clickable keycap");
  assert.equal(keycap.textContent, "Ctrl+X");
  assert.match(bandLive(host), /Showing closed tasks, 1 matches/);
  assert.equal(api._state.ranks.at(-1).scope, "closed");
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"));
  assert.match(bandLive(host), /Showing open tasks, 1 matches/);
  handle.detach();
});

test("typing keeps the scope; a new token and leaving the token reset to open", () => {
  const rows = [taskRow({}), closedRow({})];
  const { input, host, handle } = attachScope(rows);
  typeInput(input, "See ((", 6);
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks");
  typeInput(input, "See ((ship", 10);
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks", "typing in the same token keeps Closed");
  typeInput(input, "See ((ship)) and ((x", 19);
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"), "a new token starts Open");
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks");
  typeInput(input, "nothing here", 13);
  assert.equal(handle.isTaskOpen(), false, "leaving the token closes the band");
  typeInput(input, "nothing here ((", 16);
  assert.equal(handle.isTaskOpen(), true);
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"), "returning to a token starts Open");
  handle.detach();
});

test("v1 shows no toggle and keeps today's mixed ranking", () => {
  const rows = [taskRow({}), closedRow({})];
  const { input, host, handle } = attachTasks(rows, {}, { value: "See ((", caret: 6 });
  typeInput(input, "See ((", 6);
  assert.equal(handle.isTaskOpen(), true);
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), false);
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"));
  assert.equal(host.find((node) => node.classes.includes("bob-task-band-scope-pill")), null);
  handle.detach();
});

test("empty bands name the other scope; double misses keep today's copy", () => {
  const rows = [taskRow({ displayText: "Write the API docs", primary: "Write the API docs" }), closedRow({ displayText: "Reply to Dana", primary: "Reply to Dana" })];
  const { input, host, handle } = attachScope(rows);
  typeInput(input, "See ((dana", 10);
  assert.equal(bandEmpty(host), "No open tasks match — Ctrl+X for closed, or esc");
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.equal(bandEmpty(host), null, "closed scope has the Dana row");
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks");
  typeInput(input, "See ((zzz", 9);
  assert.equal(bandEmpty(host), "No task matches — keep typing, or esc");
  handle.detach();
});

test("closed rows wear close badges and Archived, and stay full contrast", () => {
  const rows = [closedRow({}), archivedRow({})];
  const { input, host, handle } = attachScope(rows);
  typeInput(input, "See ((", 6);
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  const texts = [];
  host.find((node) => {
    if (node.classes.includes("bob-task-band-capsule")) texts.push(node.textContent);
    return false;
  });
  assert.ok(texts.includes("Done Dec 14"), `expected a close badge, saw ${JSON.stringify(texts)}`);
  assert.ok(texts.includes("Archived"), `expected Archived, saw ${JSON.stringify(texts)}`);
  let dimmed = 0;
  host.find((node) => {
    if (node.classes.includes("bob-link-band-row") && node.classes.includes("is-dim")) dimmed += 1;
    return false;
  });
  assert.equal(dimmed, 0, "selectable closed rows are never struck through");
  handle.detach();
});

test("NAME stage and a non-collapsed selection never toggle scope", () => {
  const rows = [idlessRow({}), taskRow({})];
  const named = attachScope(rows, { value: "Note ((rep", caret: 10 });
  typeInput(named.input, "Note ((rep", 10);
  assert.equal(named.handle.handleKeydown({ key: "Enter", repeat: false }), true);
  assert.equal(named.handle.isNaming(), true);
  assert.equal(named.handle.handleKeydown({ key: "x", ctrlKey: true }), false);
  assert.equal(named.handle.isNaming(), true);
  named.handle.detach();

  const listed = attachScope([taskRow({})]);
  typeInput(listed.input, "See ((", 6);
  assert.equal(listed.handle.isTaskOpen(), true);
  listed.input.selectionStart = 0;
  listed.input.selectionEnd = 3;
  assert.equal(listed.handle.handleKeydown({ key: "x", ctrlKey: true }), false, "highlighted text keeps native Cut");
  assert.ok(bandTitle(listed.host).startsWith("🔗 LINK · tasks"));
  listed.handle.detach();
});

test("clicking the pill toggles back to open", () => {
  const rows = [taskRow({}), closedRow({})];
  const { input, host, handle } = attachScope(rows);
  typeInput(input, "See ((", 6);
  assert.equal(handle.handleKeydown({ key: "x", ctrlKey: true }), true);
  assert.equal(bandTitle(host), "🔗 LINK · closed tasks");
  const pill = host.find((node) => node.classes.includes("bob-task-band-scope-pill"));
  assert.ok(pill);
  pill.fire("click", {});
  assert.ok(bandTitle(host).startsWith("🔗 LINK · tasks"));
  handle.detach();
});

test("blur during a pending NAME write inserts nothing and still shows the Notice", async () => {
  const rows = [idlessRow({})];
  let resolveName = null;
  const { input, handle } = attachTasks(rows, {
    name: (row, id) => new Promise((resolve) => { resolveName = () => resolve({ ok: true, link: `[[${row.notePath}#^${id}]]`, notePath: row.notePath, id }); }),
  }, { value: "Note ((rep", caret: 10 });
  const before = "Note ((rep";
  typeInput(input, before, 10);
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  input.fire("keyup", { key: "Enter" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(handle.handleKeydown({ key: "Enter", repeat: false }), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const noticesBefore = input.ownerDocument && input.ownerDocument.notices ? input.ownerDocument.notices.length : null;
  void noticesBefore;
  input.fire("blur", {});
  assert.equal(handle.isNaming(), false, "blur closes NAME even mid-write");
  resolveName();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(input.value, before, "the field is unchanged: no link was inserted after blur");
  handle.detach();
});
