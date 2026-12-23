// The smallest DOM the task TODO tests need: a tree with attributes, classes,
// listeners and compound selectors (`a.internal-link`, `[data-x]`, lists of
// them), and nothing that lays anything out.
"use strict";
const assert = require("node:assert/strict");

const SELECTOR = /^([a-z]+)?((?:\.[\w-]+|\[[\w-]+\])*)$/i;

class Node {
  constructor(doc, tagName, nodeValue = null) {
    this.ownerDocument = doc;
    this.tagName = tagName ? tagName.toUpperCase() : undefined;
    this.nodeName = this.tagName || "#text";
    this.nodeType = tagName ? 1 : 3;
    this.nodeValue = nodeValue;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    const attributes = this;
    this.dataset = new Proxy({}, {
      get: (_target, name) => attributes.getAttribute(dataName(name)) ?? undefined,
      set: (_target, name, value) => { attributes.setAttribute(dataName(name), value); return true; },
    });
    this.classList = {
      contains: (name) => this.classes.includes(name),
      add: (...names) => this.setAttribute("class", [...new Set([...this.classes, ...names])].join(" ")),
      remove: (name) => this.setAttribute("class", this.classes.filter((entry) => entry !== name).join(" ")),
    };
  }
  get classes() { return (this.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
  get className() { return this.getAttribute("class") || ""; }
  get children() { return this.childNodes.filter((node) => node.nodeType === 1); }
  get firstChild() { return this.childNodes[0] || null; }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node.tagName === "BODY";
  }
  get nextSibling() { return this.sibling(1); }
  get previousSibling() { return this.sibling(-1); }
  sibling(step) {
    if (!this.parentNode) return null;
    const { childNodes } = this.parentNode;
    return childNodes[childNodes.indexOf(this) + step] || null;
  }
  get textContent() {
    return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((node) => node.textContent).join("");
  }
  set textContent(value) {
    if (this.nodeType === 3) {
      this.nodeValue = value;
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.appendChild(new Node(this.ownerDocument, null, value));
  }
  getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  insertBefore(child, ref) {
    child.remove();
    const at = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    assert.ok(at >= 0, "insertBefore needs a child reference");
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  removeChild(child) {
    assert.equal(child.parentNode, this);
    child.remove();
    return child;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this);
    this.parentNode = null;
  }
  contains(node) {
    for (let up = node; up; up = up.parentNode) if (up === this) return true;
    return false;
  }
  splitText(at) {
    assert.ok(at > 0 && at <= this.nodeValue.length);
    const tail = new Node(this.ownerDocument, null, this.nodeValue.slice(at));
    this.nodeValue = this.nodeValue.slice(0, at);
    this.parentNode.insertBefore(tail, this.nextSibling);
    return tail;
  }
  matches(selectors) {
    return selectors.split(",").some((selector) => {
      const parts = SELECTOR.exec(selector.trim());
      assert.ok(parts, `the test DOM cannot match ${selector}`);
      const [, tag, rest] = parts;
      return (!tag || this.tagName === tag.toUpperCase()) &&
        (rest.match(/\.[\w-]+|\[[\w-]+\]/g) || []).every((part) =>
          part[0] === "." ? this.classes.includes(part.slice(1)) : this.getAttribute(part.slice(1, -1)) !== null);
    });
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (node.nodeType === 1 && node.matches(selector)) return node;
    }
    return null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(name, run) { (this.listeners[name] ||= []).push(run); }
  fire(name, event = {}) {
    const full = { target: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const run of this.listeners[name] || []) run(full);
    return full;
  }
  click(event) { this.fire("click", event); }
  scrollIntoView() { this.ownerDocument.scrolledTo = this; }
}

function dataName(name) {
  return `data-${String(name).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

// `h("li", { "data-line": 0 }, "text", child, …)`. `doc.body` is the page:
// what is not under it is detached.
function dom() {
  const doc = {
    createElement: (tag) => new Node(doc, tag),
    createTextNode: (text) => new Node(doc, null, text),
    querySelectorAll: (selector) => doc.body.querySelectorAll(selector),
  };
  doc.body = new Node(doc, "body");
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

module.exports = { Node, dom };
