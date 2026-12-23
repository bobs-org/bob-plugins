// Loads Bob Conflicts without Obsidian, with a small DOM and a scripted bob.
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { StateField } = require("@codemirror/state");

const FIXTURES = path.join(__dirname, "fixtures/conflicts");
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.json`), "utf8"));

const page = { activeElement: null, body: null, createElement: (tag) => new El(tag), createDocumentFragment: () => new El("fragment") };

class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attributes: {}, listeners: {}, own: "", names: new Set(), parent: null, scrollTop: 0, clientHeight: 100, offsetTop: 0 });
    this.ownerDocument = page;
    this.classList = {
      add: (...names) => names.forEach((name) => this.names.add(name)),
      contains: (name) => this.names.has(name),
      toggle: (name, on) => (on ? this.names.add(name) : this.names.delete(name)),
    };
  }
  get className() { return [...this.names].join(" "); }
  set className(value) { this.names = new Set(String(value).split(/\s+/).filter(Boolean)); }
  get textContent() { return this.own + this.children.map((child) => child.textContent).join(""); }
  set textContent(value) { this.children = []; this.own = String(value); }
  set innerHTML(value) { throw new Error(`innerHTML: ${value}`); }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  append(...children) { children.forEach((child) => this.appendChild(child)); }
  replaceChildren() {
    if (page.activeElement && page.activeElement !== this && this.contains(page.activeElement)) page.activeElement = page.body;
    this.children = [];
    this.own = "";
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, work) { (this.listeners[type] ||= []).push(work); }
  click() { for (const work of this.listeners.click || []) work(); }
  focus() { page.activeElement = this; }
  contains(el) { return el === this || this.children.some((child) => child.contains(el)); }
  all() { return this.children.flatMap((child) => [child, ...child.all()]); }
  // Class selectors only, which is all the plugin uses.
  querySelectorAll(selector) {
    const names = selector.split(".").filter(Boolean);
    return this.all().filter((el) => names.every((name) => el.names.has(name)));
  }
  prepend(child) { child.parent = this; this.children.unshift(child); }
  remove() { this.parent.children = this.parent.children.filter((child) => child !== this); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
page.body = new El("body");
page.activeElement = page.body;

class Modal {
  constructor(app) {
    this.app = app;
    this.modalEl = page.body.appendChild(new El("div"));
    this.contentEl = this.modalEl.appendChild(new El("div"));
    this.scope = { register: (mods, key, work) => { this.press = work; return work; }, unregister() {} };
  }
  open() { this.onOpen(); }
  close() { this.onClose(); }
}

const notices = [];
class Notice {
  constructor(content, ms) { Object.assign(this, { content, ms }); notices.push(this); }
  get text() { return typeof this.content === "string" ? this.content : this.content.textContent; }
}

// Obsidian's two fields. A test puts a tab and its editor in them.
const nothing = { create: () => null, update: (value) => value };
const fields = { editorInfoField: StateField.define(nothing), editorEditorField: StateField.define(nothing) };

function load() {
  const original = Module._load;
  Module._load = function stub(request, ...rest) {
    if (request === "obsidian") return { Modal, Notice, Plugin: class {}, PluginSettingTab: class {}, Setting: class {}, ...fields };
    return original.call(this, request, ...rest);
  };
  try {
    return require("../plugins/bob-conflicts/main.js");
  } finally {
    Module._load = original;
  }
}

const BobConflictsPlugin = load();
const { helpers } = BobConflictsPlugin;
const settle = async () => { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve(); };

// A bob that plays `replies` in order and repeats the last one. A reply is a
// report, `helpers.conflictsReply`'s own shape, or a function of the args.
function scriptedBob(...replies) {
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(" "));
    const reply = replies.length > 1 ? replies.shift() : replies[0];
    const json = typeof reply === "function" ? await reply(args) : reply;
    return "ok" in json && "schema_version" in json ? helpers.conflictsReply(json.ok ? null : { code: json.exit || 1 }, JSON.stringify(json), "") : json;
  };
  return { run, calls };
}

module.exports = { BobConflictsPlugin, El, fields, fixture, helpers, notices, page, scriptedBob, settle };
