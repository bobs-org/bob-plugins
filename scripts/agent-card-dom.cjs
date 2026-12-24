// The small DOM the Agent Card tests share: elements, text, attributes, simple
// selectors, classes, focus, and bubbling events. Nothing has a layout: a test
// sets `clientHeight`, `scrollHeight`, and `top` where they matter.

function makeDom() {
  const doc = { activeElement: null, body: null };
  const parse = (selector) => {
    const match = /^([a-z0-9]*)(?:\.([\w-]+))?(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(selector);
    if (!match) throw new Error(`unsupported selector ${selector}`);
    return match;
  };
  const matches = (node, selector) => selector.split(",").some((part) => {
    const [, tag, cls, attr, value] = parse(part.trim());
    return node.nodeType === 1 && (!tag || node.tagName === tag.toUpperCase()) &&
      (!cls || String(node.attrs.class || "").split(/\s+/).includes(cls)) &&
      (!attr || (attr in node.attrs && (value === undefined || node.attrs[attr] === value)));
  });
  doc.createTextNode = (value) => ({ nodeType: 3, textContent: String(value), parentNode: null });
  doc.createElement = (tag) => ({
    nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: doc, parentNode: null, childNodes: [], attrs: {}, listeners: {},
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return name in this.attrs ? this.attrs[name] : null; },
    hasAttribute(name) { return name in this.attrs; },
    removeAttribute(name) { delete this.attrs[name]; },
    insertBefore(child, before) {
      if (child.parentNode) child.parentNode.removeChild(child);
      const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
      this.childNodes.splice(at, 0, child);
      child.parentNode = this;
      return child;
    },
    appendChild(child) { return this.insertBefore(child, null); },
    removeChild(child) { this.childNodes = this.childNodes.filter((entry) => entry !== child); child.parentNode = null; return child; },
    empty() { this.childNodes = []; },
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, top: 0,
    getBoundingClientRect() { return { top: this.top }; },
    get className() { return this.attrs.class || ""; },
    set className(value) { this.attrs.class = String(value); },
    get classList() {
      const names = () => this.className.split(/\s+/).filter(Boolean);
      return {
        contains: (name) => names().includes(name),
        add: (...added) => { this.className = [...new Set([...names(), ...added])].join(" "); },
        remove: (...gone) => { this.className = names().filter((name) => !gone.includes(name)).join(" "); },
      };
    },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((entry) => entry !== fn); },
    focus() { doc.activeElement = this; },
    contains(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false; },
    matches(selector) { return matches(this, selector); },
    closest(selector) { for (let node = this; node; node = node.parentNode) if (matches(node, selector)) return node; return null; },
    get firstChild() { return this.childNodes[0] || null; },
    get children() { return this.childNodes.filter((child) => child.nodeType === 1); },
    get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
    set textContent(value) { this.childNodes = []; if (value !== "") this.appendChild(doc.createTextNode(value)); },
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
    },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
  });
  return doc;
}

// Fire one event at `node` and let it bubble. A disabled control gets no click.
function fire(node, type, details = {}) {
  const event = {
    type, target: node, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    ...details,
  };
  if (type === "click" && node.disabled) return event;
  for (let at = node; at && !event.stopped; at = at.parentNode) {
    for (const listener of [...(at.listeners[type] || [])]) listener.call(at, event);
  }
  return event;
}

module.exports = { makeDom, fire };
