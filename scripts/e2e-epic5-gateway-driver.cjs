#!/usr/bin/env node
// Reusable cross-repo Node E2E driver for `bob-ledger-tools` (Epic 5).
// Loads built `plugins/bob-ledger-tools/main.js` under the minimal Obsidian
// DOM shim, backs `requestUrl` with real `globalThis.fetch` (`throw: false`
// semantics), parses real `.md` Agent Note frontmatter + `bob-config.yml` from
// disk, persists `localStorage` only to a sandbox temp file, and spies against
// any `saveData` or vault writes. Not added to default `npm run test:unit`.
"use strict";

const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

// --- Minimal YAML parser (frontmatter + bob-config.yml) ---------------------

function splitYamlComment(line) {
  let quote = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'" && line[i + 1] === "'") { i += 1; continue; }
      if (ch === "'") quote = "";
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function splitFlowTopLevel(inner, sep) {
  const parts = [];
  let cur = "";
  let quote = "";
  let depth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote === "'") {
      cur += ch;
      if (ch === "'" && inner[i + 1] === "'") { cur += inner[i + 1]; i += 1; }
      else if (ch === "'") quote = "";
      continue;
    }
    if (quote === '"') {
      cur += ch;
      if (ch === "\\") { if (i + 1 < inner.length) { cur += inner[i + 1]; i += 1; } continue; }
      if (ch === '"') quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; cur += ch; continue; }
    if (ch === "[" || ch === "{") { depth += 1; cur += ch; continue; }
    if (ch === "]" || ch === "}") { depth = Math.max(0, depth - 1); cur += ch; continue; }
    if (depth === 0 && ch === sep) {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim() !== "") parts.push(cur.trim());
  return parts;
}

function findUnquotedColon(text) {
  let quote = "";
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'" && text[i + 1] === "'") { i += 1; continue; }
      if (ch === "'") quote = "";
      continue;
    }
    if (quote === '"') {
      if (ch === "\\") { i += 1; continue; }
      if (ch === '"') quote = "";
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; continue; }
    if (ch === "[" || ch === "{") { depth += 1; continue; }
    if (ch === "]" || ch === "}") { depth = Math.max(0, depth - 1); continue; }
    if (depth === 0 && ch === ":" && (i + 1 === text.length || /\s/.test(text[i + 1]))) return i;
  }
  return -1;
}

function parseYamlScalar(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try { return JSON.parse(s); } catch (_e) { return s.slice(1, -1); }
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitFlowTopLevel(inner, ",").map((item) => parseYamlScalar(item));
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const out = {};
    for (const part of splitFlowTopLevel(inner, ",")) {
      const idx = findUnquotedColon(part);
      if (idx === -1) continue;
      const k = String(parseYamlScalar(part.slice(0, idx)) || part.slice(0, idx).trim());
      out[k] = parseYamlScalar(part.slice(idx + 1));
    }
    return out;
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

function parseYamlLines(lines) {
  const tokens = [];
  for (const rawLine of lines) {
    const stripped = splitYamlComment(rawLine).replace(/\s+$/, "");
    if (!stripped.trim()) continue;
    const indent = stripped.length - stripped.trimStart().length;
    tokens.push({ indent, text: stripped.trim() });
  }
  if (!tokens.length) return {};

  function parseBlock(idx, minIndent) {
    if (idx >= tokens.length) return [null, idx];
    const tok = tokens[idx];
    if (tok.indent < minIndent) return [null, idx];
    if (tok.text === "-" || tok.text.startsWith("- ")) {
      return parseSeq(idx, tok.indent);
    }
    if (findUnquotedColon(tok.text) !== -1) {
      return parseMap(idx, tok.indent);
    }
    return [parseYamlScalar(tok.text), idx + 1];
  }

  function parseSeq(idx, seqIndent) {
    const out = [];
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (tok.indent < seqIndent || tok.indent > seqIndent) break;
      if (tok.text !== "-" && !tok.text.startsWith("- ")) break;
      const rest = tok.text === "-" ? "" : tok.text.slice(2).trim();
      idx += 1;
      if (!rest) {
        if (idx < tokens.length && tokens[idx].indent > seqIndent) {
          const [child, nextIdx] = parseBlock(idx, tokens[idx].indent);
          out.push(child);
          idx = nextIdx;
        } else {
          out.push(null);
        }
        continue;
      }
      const colonIdx = findUnquotedColon(rest);
      if (colonIdx !== -1) {
        const key = String(parseYamlScalar(rest.slice(0, colonIdx)) || rest.slice(0, colonIdx).trim());
        const valRaw = rest.slice(colonIdx + 1).trim();
        const item = {};
        if (valRaw) {
          item[key] = parseYamlScalar(valRaw);
        } else if (idx < tokens.length && tokens[idx].indent > seqIndent) {
          const [child, nextIdx] = parseBlock(idx, tokens[idx].indent);
          item[key] = child;
          idx = nextIdx;
        } else {
          item[key] = null;
        }
        while (idx < tokens.length && tokens[idx].indent > seqIndent) {
          const nextTok = tokens[idx];
          const nextColon = findUnquotedColon(nextTok.text);
          if (nextColon === -1) break;
          const k2 = String(parseYamlScalar(nextTok.text.slice(0, nextColon)) || nextTok.text.slice(0, nextColon).trim());
          const v2Raw = nextTok.text.slice(nextColon + 1).trim();
          idx += 1;
          if (v2Raw) {
            item[k2] = parseYamlScalar(v2Raw);
          } else if (idx < tokens.length && tokens[idx].indent > nextTok.indent) {
            const [child2, nextIdx2] = parseBlock(idx, tokens[idx].indent);
            item[k2] = child2;
            idx = nextIdx2;
          } else {
            item[k2] = null;
          }
        }
        out.push(item);
      } else {
        out.push(parseYamlScalar(rest));
      }
    }
    return [out, idx];
  }

  function parseMap(idx, mapIndent) {
    const out = {};
    while (idx < tokens.length) {
      const tok = tokens[idx];
      if (tok.indent !== mapIndent) break;
      if (tok.text === "-" || tok.text.startsWith("- ")) break;
      const colonIdx = findUnquotedColon(tok.text);
      if (colonIdx === -1) break;
      const key = String(parseYamlScalar(tok.text.slice(0, colonIdx)) || tok.text.slice(0, colonIdx).trim());
      const valRaw = tok.text.slice(colonIdx + 1).trim();
      idx += 1;
      if (valRaw === "|" || valRaw === ">") {
        const blockLines = [];
        const baseIndent = idx < tokens.length && tokens[idx].indent > mapIndent ? tokens[idx].indent : mapIndent + 2;
        while (idx < tokens.length && tokens[idx].indent >= baseIndent) {
          blockLines.push(tokens[idx].text);
          idx += 1;
        }
        out[key] = blockLines.join(valRaw === ">" ? " " : "\n");
      } else if (valRaw) {
        out[key] = parseYamlScalar(valRaw);
      } else if (idx < tokens.length && tokens[idx].indent > mapIndent) {
        const [child, nextIdx] = parseBlock(idx, tokens[idx].indent);
        out[key] = child;
        idx = nextIdx;
      } else {
        out[key] = null;
      }
    }
    return [out, idx];
  }

  const [parsed] = parseBlock(0, tokens[0].indent);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

function parseYamlDoc(text) {
  const lines = String(text || "").split(/\r?\n/);
  const filtered = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (i === 0 && trimmed === "---") continue;
    if (trimmed === "..." && i === lines.length - 1) continue;
    filtered.push(lines[i]);
  }
  return parseYamlLines(filtered);
}

function parseMarkdownFile(text) {
  const raw = String(text || "");
  const lines = raw.split(/\r?\n/);
  let frontmatter = null;
  let bodyStart = 0;
  if (/^---\s*$/.test(lines[0] || "")) {
    for (let i = 1; i < lines.length; i += 1) {
      if (/^---\s*$/.test(lines[i])) {
        frontmatter = parseYamlLines(lines.slice(1, i));
        bodyStart = i + 1;
        break;
      }
    }
  }
  const blocks = {};
  const listItems = [];
  let inFence = "";
  for (let i = bodyStart; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!inFence) inFence = fenceMatch[1][0];
      else if (fenceMatch[1][0] === inFence) inFence = "";
      continue;
    }
    if (inFence) continue;
    const taskMatch = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]/.exec(line);
    if (taskMatch) {
      listItems.push({ position: { start: { line: i } }, task: taskMatch[1] });
    }
    const blockMatch = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line);
    if (blockMatch) {
      const id = blockMatch[1];
      const entry = { position: { start: { line: i } } };
      blocks[id] = entry;
      if (blocks[id.toLowerCase()] === undefined) blocks[id.toLowerCase()] = entry;
    }
  }
  return { frontmatter, blocks, listItems, lines };
}

// --- Minimal DOM + HTML serializer ------------------------------------------

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function nodeToHtml(node) {
  if (!node) return "";
  if (node.nodeType === 3) return escapeHtml(node.nodeValue);
  if (node.nodeType !== 1) return "";
  const tag = String(node.tagName || "div").toLowerCase();
  const attrs = Object.entries(node._attrs || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => ` ${k}="${escapeHtml(v)}"`)
    .join("");
  const inner = (node.childNodes || []).map((c) => nodeToHtml(c)).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

function makeDom() {
  const doc = { activeElement: null, body: null, defaultView: { setTimeout, clearTimeout } };
  function classesOf(node) { return String(node._attrs.class || "").split(/\s+/).filter(Boolean); }
  function matchesSingle(node, selector) {
    if (!node || node.nodeType !== 1) return false;
    const s = selector.trim();
    if (!s) return false;
    const attrMatches = [];
    let rest = s.replace(/\[([\w-]+)(?:="([^"]*)")?\]/g, (_m, k, v) => {
      attrMatches.push([k, v]);
      return "";
    });
    const classMatches = [];
    rest = rest.replace(/\.([\w-]+)/g, (_m, cls) => {
      classMatches.push(cls);
      return "";
    });
    if (rest && !/^[a-z0-9-]+$/i.test(rest)) return false;
    if (rest && node.tagName !== rest.toUpperCase()) return false;
    const nodeClasses = classesOf(node);
    for (const cls of classMatches) {
      if (!nodeClasses.includes(cls)) return false;
    }
    for (const [k, v] of attrMatches) {
      const got = node.getAttribute(k);
      if (v === undefined ? got === null : got !== v) return false;
    }
    return true;
  }
  function matches(node, selector) {
    if (!node || node.nodeType !== 1) return false;
    return String(selector || "").split(",").some((part) => {
      const chain = part.trim().split(/\s+/).filter(Boolean);
      if (!chain.length || !matchesSingle(node, chain[chain.length - 1])) return false;
      let cur = node.parentNode;
      for (let i = chain.length - 2; i >= 0; i -= 1) {
        while (cur && cur.nodeType === 1 && !matchesSingle(cur, chain[i])) cur = cur.parentNode;
        if (!cur || cur.nodeType !== 1) return false;
        cur = cur.parentNode;
      }
      return true;
    });
  }
  function textNode(value) {
    return {
      nodeType: 3,
      nodeValue: String(value == null ? "" : value),
      parentNode: null,
      get textContent() { return this.nodeValue; },
    };
  }
  function element(tag) {
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      ownerDocument: doc,
      parentNode: null,
      childNodes: [],
      _attrs: {},
      _listeners: {},
      _value: "",
      get className() { return this._attrs.class || ""; },
      set className(v) { this.setAttribute("class", v); },
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; },
      contains(other) {
        for (let at = other; at; at = at.parentNode) if (at === this) return true;
        return false;
      },
      get value() { return this._value; },
      set value(v) { this._value = String(v == null ? "" : v); },
      get disabled() { return this.hasAttribute("disabled"); },
      set disabled(v) { if (v) this.setAttribute("disabled", "true"); else this.removeAttribute("disabled"); },
      classList: {
        add: (...names) => {
          const cur = classesOf(node);
          for (const n of names) { if (n && !cur.includes(n)) cur.push(n); }
          node._attrs.class = cur.join(" ");
        },
        remove: (...names) => {
          const drop = new Set(names);
          const next = classesOf(node).filter((c) => !drop.has(c));
          if (next.length) node._attrs.class = next.join(" ");
          else delete node._attrs.class;
        },
        contains: (name) => classesOf(node).includes(name),
      },
      addClass(name) { this.classList.add(name); },
      removeClass(name) { this.classList.remove(name); },
      setAttribute(name, value) { this._attrs[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null; },
      hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name); },
      removeAttribute(name) { delete this._attrs[name]; },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        this.childNodes.push(child);
        child.parentNode = this;
        return child;
      },
      insertBefore(child, before) {
        if (child.parentNode) child.parentNode.removeChild(child);
        const index = before ? this.childNodes.indexOf(before) : -1;
        if (index === -1) this.childNodes.push(child);
        else this.childNodes.splice(index, 0, child);
        child.parentNode = this;
        return child;
      },
      removeChild(child) {
        this.childNodes = this.childNodes.filter((entry) => entry !== child);
        child.parentNode = null;
        return child;
      },
      empty() {
        for (const child of this.childNodes) child.parentNode = null;
        this.childNodes = [];
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
      },
      addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); },
      removeEventListener(type, fn) {
        this._listeners[type] = (this._listeners[type] || []).filter((entry) => entry !== fn);
      },
      dispatch(type, init = {}) {
        const event = {
          type,
          target: init.target || this,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.propagationStopped = true; },
          ...init,
        };
        let current = event.target;
        while (current) {
          for (const fn of (current._listeners && current._listeners[type]) || []) fn(event);
          if (event.propagationStopped) break;
          current = current.parentNode;
        }
        return event;
      },
      focus() { doc.activeElement = this; },
      scrollIntoView() {},
      closest(selector) {
        let current = this;
        while (current && current.nodeType === 1) {
          if (matches(current, selector)) return current;
          current = current.parentNode;
        }
        return null;
      },
      matches(selector) { return matches(this, selector); },
      get children() { return this.childNodes.filter((child) => child.nodeType === 1); },
      get firstChild() { return this.childNodes[0] || null; },
      get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
      set textContent(value) {
        this.empty();
        if (value !== undefined && value !== null && value !== "") this.appendChild(textNode(value));
      },
      querySelectorAll(selector) {
        const found = [];
        const walk = (parent) => {
          for (const child of parent.childNodes) {
            if (matches(child, selector)) found.push(child);
            if (child.nodeType === 1) walk(child);
          }
        };
        walk(this);
        return found;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    };
    return node;
  }
  doc.createElement = element;
  doc.createTextNode = textNode;
  return doc;
}

// --- Vault & Config Isolation -----------------------------------------------

function walkMarkdownFiles(vaultDir) {
  const root = path.resolve(vaultDir);
  const out = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        const rel = path.relative(root, full).split(path.sep).join("/");
        out.push({ path: rel, fullPath: full });
      }
    }
  }
  if (fs.existsSync(root)) visit(root);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

function assertOutsideVault(storagePath, vaultDir) {
  if (!storagePath || !vaultDir) return;
  const rel = path.relative(path.resolve(vaultDir), path.resolve(storagePath));
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    throw new Error("localStorage backing file must stay outside vaultDir");
  }
}

function loadStorageFile(storagePath) {
  if (!storagePath || !fs.existsSync(storagePath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(storagePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (_e) {
    return {};
  }
}

function saveStorageFile(storagePath, data) {
  if (!storagePath) return;
  fs.mkdirSync(path.dirname(storagePath), { recursive: true });
  const tmp = `${storagePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, storagePath);
}

// --- Plugin Harness ---------------------------------------------------------

function createHarness(input) {
  const notices = [];
  const errors = [];
  const requests = [];
  const spy = { saveDataCalls: 0, vaultWriteCalls: 0, vaultWriteOps: [] };
  const mockPlatform = {
    isDesktopApp: !input.mobile,
    isMobile: Boolean(input.mobile),
  };

  let cfgTempDir = null;
  const origXdg = process.env.XDG_CONFIG_HOME;
  const origHome = process.env.HOME;
  const configPath = input.configPath || process.env.BOB_CONFIG_FILE || "";
  cfgTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-epic5-cfg-"));
  if (configPath && fs.existsSync(configPath)) {
    fs.mkdirSync(path.join(cfgTempDir, "bob"), { recursive: true });
    fs.copyFileSync(configPath, path.join(cfgTempDir, "bob", "config.yml"));
  }
  process.env.XDG_CONFIG_HOME = cfgTempDir;
  process.env.HOME = cfgTempDir;

  const vaultDir = input.vaultDir ? path.resolve(input.vaultDir) : "";
  const storagePath = input.storagePath ? path.resolve(input.storagePath) : "";
  assertOutsideVault(storagePath, vaultDir);

  const fetchRequestUrl = async (req) => {
    const method = String((req && req.method) || "GET").toUpperCase();
    const headers = req && req.headers ? { ...req.headers } : {};
    if (req && req.contentType && !headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = req.contentType;
    }
    const init = { method, headers };
    if (req && req.body !== undefined && method !== "GET" && method !== "HEAD") {
      init.body = req.body;
    }
    if (method === "POST" && init.body && input.tamper) {
      // One answer the plugin itself would refuse to build.
      const body = JSON.parse(init.body);
      for (const fields of Object.values(body.option_inputs || {})) Object.assign(fields, input.tamper);
      init.body = JSON.stringify(body);
      input.tamper = null;
    }
    const entry = {
      method,
      // A download token is a secret of its own.
      url: String(req && req.url || "").replace(/(\/attachments\/).+$/, "$1…"),
      hasAuth: Boolean(headers.Authorization),
      throwFalse: Boolean(req && req.throw === false),
      status: null,
    };
    requests.push(entry);
    const res = await globalThis.fetch(req.url, init);
    entry.status = res.status;
    const bytes = await res.arrayBuffer();
    entry.bytes = bytes.byteLength;
    const text = new TextDecoder().decode(bytes);
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_e) { json = null; }
    const resp = {
      status: res.status,
      headers: Object.fromEntries(res.headers.entries()),
      arrayBuffer: bytes,
      text,
      json,
    };
    if (req && req.throw === false) return resp;
    if (res.status >= 400) {
      const err = new Error(`Request failed, status ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return resp;
  };

  const editorInfoField = { _agentField: "info" };
  const editorLivePreviewField = { _agentField: "live" };
  class StubWidgetType {}
  class StubRangeSetBuilder {
    constructor() { this.adds = []; }
    add(from, to, value) { this.adds.push({ from, to, value }); }
    finish() { return { adds: this.adds.slice() }; }
  }
  const StubDecoration = {
    none: { none: true },
    widget: (spec) => ({ ...spec, widgetDecoration: true }),
    mark: (spec) => ({ ...spec, markDecoration: true }),
  };
  const StubStateEffect = {
    define() {
      const type = {};
      type.of = (value) => ({ value, is: (other) => other === type });
      return type;
    },
  };
  class FakePlugin {
    constructor(app) { this.app = app; }
    addCommand() {}
    addStatusBarItem() { return null; }
    registerEvent() {}
    registerInterval() { throw new Error("zero polling allowed"); }
    registerMarkdownCodeBlockProcessor() {}
    registerEditorExtension() {}
  }
  class FakeModal {
    constructor(app) { this.app = app; }
    open() { if (typeof this.onOpen === "function") this.onOpen(); }
    close() { if (typeof this.onClose === "function") this.onClose(); }
  }

  const originalLoad = Module._load;
  Module._load = function loadDriverStubs(request, parent, isMain) {
    if (request === "obsidian") {
      return {
        MarkdownRenderChild: class {},
        MarkdownRenderer: { render: async () => {} },
        MarkdownView: class {},
        Modal: FakeModal,
        Notice: class { constructor(message) { notices.push(String(message)); } },
        Platform: mockPlatform,
        Plugin: FakePlugin,
        PluginSettingTab: class {},
        Setting: class {},
        normalizePath: (v) => String(v || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, ""),
        parseYaml: parseYamlDoc,
        requestUrl: fetchRequestUrl,
        editorInfoField,
        editorLivePreviewField,
      };
    }
    if (request === "@codemirror/state") {
      return { Prec: { highest: (v) => v }, StateEffect: StubStateEffect, StateField: { define: () => ({}) }, RangeSetBuilder: StubRangeSetBuilder };
    }
    if (request === "@codemirror/view") {
      return {
        EditorView: { updateListener: { of: (listener) => ({ listener }) } },
        keymap: { of: (v) => v },
        ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
        Decoration: StubDecoration,
        WidgetType: StubWidgetType,
      };
    }
    if (request === "@codemirror/language") {
      return { syntaxTree: () => ({ resolveInner: () => null }) };
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const mainPath = path.resolve(__dirname, "..", "plugins", "bob-ledger-tools", "main.js");
  delete require.cache[mainPath];
  const LedgerToolsPlugin = require(mainPath);
  Module._load = originalLoad;

  const h = LedgerToolsPlugin.helpers;
  if (typeof h.resetSharedConfigSnapshotCache === "function") h.resetSharedConfigSnapshotCache();

  const doc = makeDom();
  const vaultEntries = vaultDir ? walkMarkdownFiles(vaultDir) : [];
  const fileMap = new Map();
  const parsedMap = new Map();
  for (const entry of vaultEntries) {
    const text = fs.readFileSync(entry.fullPath, "utf8");
    const parsed = parseMarkdownFile(text);
    const fileObj = {
      path: entry.path,
      basename: path.basename(entry.path, ".md"),
      extension: "md",
    };
    fileMap.set(entry.path, fileObj);
    parsedMap.set(entry.path, { ...parsed, text, fullPath: entry.fullPath });
  }

  const storage = loadStorageFile(storagePath);
  const app = {
    document: doc,
    loadLocalStorage(key) {
      return Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null;
    },
    saveLocalStorage(key, value) {
      if (value === null || value === undefined) delete storage[key];
      else storage[key] = value;
      saveStorageFile(storagePath, storage);
    },
    saveData() {
      spy.saveDataCalls += 1;
      throw new Error("forbidden saveData call");
    },
    metadataCache: {
      on() { return {}; },
      off() {},
      offref() {},
      getFileCache(file) {
        if (!file || !file.path) return null;
        const entry = parsedMap.get(file.path);
        if (!entry) return null;
        return {
          frontmatter: entry.frontmatter,
          blocks: entry.blocks,
          listItems: entry.listItems,
        };
      },
      getFirstLinkpathDest(link, sourcePath) {
        const clean = String(link || "").trim().replace(/\.md$/i, "").replace(/^\.\//, "");
        if (!clean) return null;
        if (fileMap.has(clean + ".md")) return fileMap.get(clean + ".md");
        if (fileMap.has(clean)) return fileMap.get(clean);
        if (sourcePath) {
          const joined = path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), clean));
          if (fileMap.has(joined + ".md")) return fileMap.get(joined + ".md");
        }
        const targetBase = clean.split("/").pop().toLowerCase();
        const matches = [...fileMap.values()].filter((f) => f.basename.toLowerCase() === targetBase);
        return matches.length === 1 ? matches[0] : null;
      },
    },
    vault: {
      getMarkdownFiles: () => [...fileMap.values()],
      getAbstractFileByPath: (p) => fileMap.get(String(p || "")) || null,
      cachedRead: (file) => {
        const entry = file && file.path ? parsedMap.get(file.path) : null;
        if (!entry) return Promise.reject(new Error("missing file"));
        return Promise.resolve(entry.text);
      },
      read: (file) => {
        const entry = file && file.path ? parsedMap.get(file.path) : null;
        if (!entry) return Promise.reject(new Error("missing file"));
        return Promise.resolve(entry.text);
      },
      on: () => ({}),
    },
    workspace: {
      openedLinks: [],
      onLayoutReady: () => {},
      openLinkText(link, source, newLeaf) {
        this.openedLinks.push({ link, source, newLeaf });
        return Promise.resolve();
      },
    },
  };
  for (const forbidden of ["modify", "process", "create", "append", "delete", "rename"]) {
    app.vault[forbidden] = () => {
      spy.vaultWriteCalls += 1;
      spy.vaultWriteOps.push(forbidden);
      throw new Error(`forbidden vault.${forbidden} call`);
    };
  }

  const plugin = new LedgerToolsPlugin(app, {});
  const now = input.now ? new Date(input.now) : (process.env.BOB_NOW ? new Date(process.env.BOB_NOW) : new Date());
  plugin.agentChipsNow = () => now;
  plugin.agentsDashNow = () => now;
  plugin.agentsStatusBarNow = () => now;
  for (const [relPath, entry] of parsedMap.entries()) {
    if (typeof plugin.taskThemeRememberSourceText === "function") {
      plugin.taskThemeRememberSourceText(relPath, entry.text);
    }
  }
  if (input.overrideCredential !== undefined) {
    const cred = input.overrideCredential === null
      ? null
      : h.agentGatewayValidateCredential(input.overrideCredential);
    plugin.agentGatewayCredential = () => cred;
  }

  const cleanup = () => {
    if (origXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = origXdg;
    if (origHome === undefined) delete process.env.HOME;
    else process.env.HOME = origHome;
    if (cfgTempDir) {
      try { fs.rmSync(cfgTempDir, { recursive: true, force: true }); } catch (_e) {}
    }
  };

  return { plugin, h, app, doc, parsedMap, fileMap, notices, errors, requests, spy, now, cleanup };
}

function resolveAgentNote(harness, input) {
  const { plugin, parsedMap, fileMap } = harness;
  let targetPath = input.notePath ? String(input.notePath).replace(/\\/g, "/") : "";
  if (targetPath && !targetPath.endsWith(".md")) targetPath += ".md";
  if (!targetPath && input.stem) {
    const folder = typeof plugin.agentsDashFolder === "function" ? plugin.agentsDashFolder() : "agents";
    const want = String(input.stem).trim();
    const candidates = [...fileMap.keys()].filter((p) => {
      if (!p.toLowerCase().startsWith(folder.toLowerCase() + "/")) return false;
      return path.basename(p, ".md") === want;
    });
    targetPath = candidates[0] || "";
  }
  if (!targetPath || !fileMap.has(targetPath)) {
    throw new Error(`agent note not found: ${input.notePath || input.stem || ""}`);
  }
  const file = fileMap.get(targetPath);
  const entry = parsedMap.get(targetPath);
  const stem = file.basename;
  let lineText = typeof input.lineText === "string" ? input.lineText : "";
  if (!lineText && entry.frontmatter && entry.frontmatter.task && typeof plugin.agentsDashResolveTask === "function") {
    const resolved = plugin.agentsDashResolveTask(entry.frontmatter.task, targetPath);
    if (resolved && resolved.taskLine) lineText = resolved.taskLine;
  }
  return { file, entry, stem, lineText };
}

function mountAgentCard(harness, note, extraOpts = {}) {
  const { plugin, h, app, doc, now } = harness;
  const facts = h.agentCardFactsFromFrontmatter(note.entry.frontmatter) || Object.freeze({ damaged: true });
  const cardActionsEnabled = typeof plugin.agentCardActionsEnabled === "function"
    ? plugin.agentCardActionsEnabled()
    : false;
  const model = h.agentCardModel(facts, {
    stem: note.stem,
    lineText: note.lineText,
    now,
    hasNote: true,
    cardActionsEnabled,
    ...extraOpts,
  });
  const modal = new h.AgentCardModal(app, {
    plugin,
    model,
    file: note.file,
    sourcePath: "",
    stem: note.stem,
    lineText: note.lineText,
    cardActionsEnabled,
  });
  modal.contentEl = doc.createElement("div");
  modal.modalEl = doc.createElement("div");
  modal.open();
  return { modal, model };
}

async function waitUntil(pred, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return Boolean(pred());
}

// The gate has answered, and so has the download of whatever it offers to read.
function waitForGate(modal, waitMs) {
  return waitUntil(() => modal.gateView && modal.gateView.state !== "loading" &&
    !(modal.gatePlan && modal.gatePlan.state === "loading"), waitMs);
}

function waitForAnswer(modal, waitMs) {
  return waitUntil(() => !modal.gateSubmitInFlight && modal.gateView && modal.gateView.state !== "submitting", waitMs);
}

// --- Subcommands ------------------------------------------------------------

async function runPair(harness, input) {
  const { plugin, notices, requests, spy } = harness;
  const ok = await plugin.agentGatewayPairFinish({
    url: input.url,
    pairingId: input.pairingId,
    code: input.code,
    displayName: input.displayName,
  });
  const cred = plugin.agentGatewayCredential();
  return {
    ok: Boolean(ok),
    credential: cred ? {
      version: cred.version,
      url: cred.url,
      deviceId: cred.deviceId,
      displayName: cred.displayName,
      mobileOptIn: cred.mobileOptIn,
    } : null,
    notices,
    requests,
    requestCount: requests.length,
    spy,
  };
}

async function runCardAnswer(harness, input) {
  const { h, notices, requests, spy } = harness;
  const note = resolveAgentNote(harness, input);
  const { modal, model } = mountAgentCard(harness, note);
  const waitMs = Number(input.waitMs) || 5000;
  await waitForGate(modal, waitMs);
  const initialView = modal.gateView ? { ...modal.gateView } : null;
  const optionButtons = modal.cardEl
    ? modal.cardEl.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`)
    : [];
  const renderedOptions = optionButtons.map((btn) => {
    const index = Number(btn.getAttribute("data-bob-gateway-option"));
    const option = modal.gateView && modal.gateView.options ? modal.gateView.options[index] : null;
    return {
      id: option ? option.id : null,
      index,
      label: btn.textContent,
      disabled: btn.disabled,
    };
  });

  if (!modal.gateView || modal.gateView.state !== "ready") {
    const domHtml = nodeToHtml(modal.cardEl);
    const domText = modal.cardEl ? modal.cardEl.textContent : "";
    modal.close();
    return {
      ok: false,
      card: { name: model.name, gateId: model.gateId, gateReady: model.gateReady, project: model.project },
      initialView,
      renderedOptions,
      chosenOption: null,
      doubleTapIgnored: null,
      finalView: initialView,
      domHtml,
      domText,
      notices,
      requests,
      requestCount: requests.length,
      spy,
    };
  }

  let chosenIndex = -1;
  const options = modal.gateView.options || [];
  if (Number.isInteger(input.optionIndex)) {
    chosenIndex = input.optionIndex;
  } else if (input.optionId) {
    const matches = [];
    for (let index = 0; index < options.length; index += 1) {
      const option = options[index];
      if (option.id === input.optionId || option.optionId === input.optionId ||
          option.optionLabel === input.optionId ||
          (Array.isArray(option.selectedOptionIds) && option.selectedOptionIds.join("+") === input.optionId)) {
        matches.push(index);
      }
    }
    if (matches.length === 1) chosenIndex = matches[0];
  } else if (input.optionLabel) {
    const matches = [];
    for (let index = 0; index < options.length; index += 1) {
      if (options[index].label === String(input.optionLabel)) matches.push(index);
    }
    if (matches.length === 1) chosenIndex = matches[0];
  } else {
    chosenIndex = 0;
  }
  const chosenBtn = optionButtons.find((button) => Number(button.getAttribute("data-bob-gateway-option")) === chosenIndex) || null;
  if (!chosenBtn) {
    modal.close();
    throw new Error("requested option button not rendered");
  }
  const modelOpt = options[chosenIndex] || null;
  let doubleTapIgnored = null;

  if (modelOpt && modelOpt.feedbackMode === "required") {
    chosenBtn.dispatch("click");
    const area = modal.cardEl.querySelector("section.bob-agent-gateway textarea");
    if (area) area.value = String(input.feedback || "");
    const confirmBtn = modal.cardEl.querySelector(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-confirm"]`);
    if (!confirmBtn) {
      modal.close();
      throw new Error("gateway-confirm button did not render for required-feedback option");
    }
    if (input.doubleTap) {
      const p1 = modal.agentGatewayAnswer(confirmBtn, "gateway-confirm");
      const secondAllowed = await modal.agentGatewayAnswer(confirmBtn, "gateway-confirm");
      doubleTapIgnored = secondAllowed === false;
      await p1;
    } else {
      confirmBtn.dispatch("click");
      await waitForAnswer(modal, waitMs);
    }
  } else if (input.doubleTap) {
    const p1 = modal.agentGatewayAnswer(chosenBtn, "gateway-option");
    const secondAllowed = await modal.agentGatewayAnswer(chosenBtn, "gateway-option");
    doubleTapIgnored = secondAllowed === false;
    await p1;
  } else {
    chosenBtn.dispatch("click");
    await waitForAnswer(modal, waitMs);
  }

  const finalView = modal.gateView ? { ...modal.gateView } : null;
  const domHtml = nodeToHtml(modal.cardEl);
  const domText = modal.cardEl ? modal.cardEl.textContent : "";
  modal.close();
  return {
    ok: Boolean(finalView && finalView.state === "answered"),
    card: { name: model.name, gateId: model.gateId, gateReady: model.gateReady, project: model.project },
    initialView,
    renderedOptions,
    chosenOption: modelOpt ? { id: modelOpt.id, label: modelOpt.label, kind: modelOpt.kind } : null,
    doubleTapIgnored,
    finalView,
    domHtml,
    domText,
    notices,
    requests,
    requestCount: requests.length,
    spy,
  };
}

async function runCardSafety(harness, input) {
  const { h, notices, requests, spy } = harness;
  const note = resolveAgentNote(harness, input);
  const { modal, model } = mountAgentCard(harness, note);
  const waitMs = Number(input.waitMs) || 5000;
  await waitForGate(modal, waitMs);
  const view = modal.gateView ? { ...modal.gateView } : null;
  const section = modal.agentGatewaySectionEl();
  const optionButtons = section
    ? section.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`)
    : [];
  const allGatewayButtons = section
    ? section.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}]`).map((b) => ({
      action: b.getAttribute(h.AGENT_GATEWAY_ACTION_ATTR),
      label: b.textContent,
    }))
    : [];
  const domHtml = nodeToHtml(modal.cardEl);
  const domText = modal.cardEl ? modal.cardEl.textContent : "";
  modal.close();
  return {
    card: { name: model.name, gateId: model.gateId, gateReady: model.gateReady },
    state: view ? view.state : null,
    view,
    buttonCount: optionButtons.length,
    gatewayButtons: allGatewayButtons,
    domHtml,
    domText,
    notices,
    requests,
    requestCount: requests.length,
    spy,
  };
}

// --- The plan reader ---

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

// The plan the card holds, without its text.
function planFacts({ gatePlan: plan }) {
  if (!plan) return null;
  return {
    state: plan.state,
    name: plan.name,
    readable: plan.readable,
    gateVersion: plan.gateVersion,
    bytes: Buffer.byteLength(plan.text, "utf8"),
    sha256: sha256(plan.text),
    decisions: plan.decisions.map(({ id, kind, defaultValue }) => ({ id, kind, defaultValue })),
  };
}

// What the reviewer sees beside the plan.
function readerFacts({ gateView, planReader: reader }) {
  const { panel } = reader;
  return {
    state: gateView.state,
    status: reader.statusEl.textContent,
    notice: reader.noticeButton ? reader.noticeButton.textContent : "",
    feedback: panel ? panel.feedback : "",
    values: panel ? panel.values : {},
    buttons: (panel ? panel.buttons : []).map(({ button }) => ({ label: button.textContent, disabled: Boolean(button.disabled) })),
  };
}

// Open the card, wait for its plan, and press Read plan.
async function openPlanReader(harness, input, waitMs) {
  const { h } = harness;
  const { modal } = mountAgentCard(harness, resolveAgentNote(harness, input));
  // A note the card cannot use has no gate to wait for.
  if (modal.gateView) await waitForGate(modal, waitMs);
  const cardOptions = modal.cardEl
    .querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`)
    .map((button) => button.textContent);
  const read = modal.cardEl.querySelector("button.bob-agent-plan-read");
  if (read) read.dispatch("click");
  if (!modal.planReader) {
    const state = modal.gateView && modal.gateView.state;
    modal.close();
    throw new Error(`the card did not open a plan to read (${state})`);
  }
  return { modal, cardOptions };
}

async function runPlanRead(harness, input) {
  const { notices, requests, spy } = harness;
  const { modal, cardOptions } = await openPlanReader(harness, input, Number(input.waitMs) || 5000);
  const report = {
    cardOptions,
    plan: planFacts(modal),
    reader: readerFacts(modal),
    domHtml: nodeToHtml(modal.planReader.el),
    domText: modal.planReader.el.textContent,
  };
  modal.close();
  return { ...report, notices, requests, requestCount: requests.length, spy };
}

// Answer from the reader: `optionId` with `feedback` and `decisions`
// (`{ id: value }`). Refuses to approve, because approving launches an agent.
// - `edit` (`{ argv, env }`) runs between reading the plan and answering it.
// - `tamper` overwrites decision fields in the first answer on the wire.
// - `retry` answers once more after a refusal, reloading the plan if asked to.
async function runPlanAnswer(harness, input) {
  const { notices, requests, spy } = harness;
  const waitMs = Number(input.waitMs) || 5000;
  const { modal, cardOptions } = await openPlanReader(harness, input, waitMs);
  const reader = modal.planReader;
  const opened = { plan: planFacts(modal), reader: readerFacts(modal) };

  const decide = () => {
    for (const [id, value] of Object.entries(input.decisions || {})) {
      const row = reader.panel.radios.find((entry) => entry.decision.id === id && entry.value === value);
      if (!row) throw new Error(`no choice ${value} for decision ${id}`);
      row.radio.checked = true;
      row.radio.dispatch("change");
    }
  };
  const press = async () => {
    const found = reader.panel.buttons.find(({ option }) => option.selectedOptionIds.join("+") === input.optionId);
    if (!found) throw new Error(`no answer ${input.optionId}`);
    if (found.approves) throw new Error("this driver never approves a plan");
    found.button.dispatch("click");
    await waitForAnswer(modal, waitMs);
    return { plan: planFacts(modal), reader: readerFacts(modal) };
  };

  decide();
  if (input.feedback) {
    reader.panel.feedbackEl.value = String(input.feedback);
    reader.panel.feedbackEl.dispatch("input");
  }
  const decided = readerFacts(modal);
  if (input.edit) execFileSync(input.edit.argv[0], input.edit.argv.slice(1), { env: input.edit.env, stdio: ["ignore", "ignore", "inherit"] });
  const first = await press();
  let reloaded = null;
  let last = first;
  if (input.retry && first.reader.state !== "answered") {
    if (reader.noticeButton) {
      reader.noticeButton.dispatch("click");
      await waitForGate(modal, waitMs);
      reloaded = { plan: planFacts(modal), reader: readerFacts(modal) };
      decide();
    }
    last = await press();
  }
  const report = { ok: last.reader.state === "answered", cardOptions, opened, decided, first, reloaded, last };
  modal.close();
  return { ...report, notices, requests, requestCount: requests.length, spy };
}

async function runMobileFallback(harness, input) {
  const { h, notices, errors, requests, spy } = harness;
  const note = resolveAgentNote(harness, input);
  const { modal, model } = mountAgentCard(harness, note);
  await new Promise((resolve) => setImmediate(resolve));
  const view = modal.gateView ? { ...modal.gateView } : null;
  const section = modal.agentGatewaySectionEl();
  const optionButtons = section
    ? section.querySelectorAll(`button[${h.AGENT_GATEWAY_ACTION_ATTR}="gateway-option"]`)
    : [];
  const domHtml = nodeToHtml(modal.cardEl);
  const domText = modal.cardEl ? modal.cardEl.textContent : "";
  modal.close();
  return {
    card: { name: model.name, gateId: model.gateId, gateReady: model.gateReady },
    state: view ? view.state : null,
    headline: view ? view.headline : "",
    gatePrefix: view ? (view.gatePrefix || "") : "",
    direction: view ? (view.direction || "") : "",
    buttonCount: optionButtons.length,
    requestCount: requests.length,
    requests,
    errors,
    domHtml,
    domText,
    notices,
    spy,
  };
}

async function runStatusBarAndDash(harness) {
  const { plugin, h, app, doc, now, notices, requests, spy } = harness;
  const statusEl = doc.createElement("div");
  const dashRoot = doc.createElement("div");
  let statusMounts = 0;
  plugin.addStatusBarItem = () => { statusMounts += 1; return statusEl; };

  const entries = plugin.agentsDashScanEntriesSync();
  const dashModel = h.agentsDashModelFromEntries(entries, now);
  const statusBarEnabled = plugin.agentsStatusBarIsEnabled();
  const dashEnabled = plugin.agentsDashIsEnabled();
  const statusBarModel = h.agentsStatusBarModel(dashModel, { enabled: statusBarEnabled });

  plugin.setupAgentsDashBlock();
  plugin.renderAgentsDashBlock(dashRoot, { sourcePath: "dash_agents.md", addChild() {} }, "");
  plugin.setupAgentsStatusBar();
  const refreshedModel = plugin.agentsStatusBarRefreshNow(now) || statusBarModel;

  const segButtons = statusEl.querySelectorAll(".bob-agents-status-seg");
  const buttonLabels = segButtons.map((btn) => ({
    section: btn.getAttribute("data-bob-agents-section"),
    text: btn.textContent,
    ariaLabel: btn.getAttribute("aria-label"),
  }));

  const filteredQueues = {};
  for (const btn of segButtons) {
    const section = btn.getAttribute("data-bob-agents-section");
    btn.dispatch("click");
    const rows = [...plugin.agentsDashViews][0]
      ? plugin.agentsDashRowNodes([...plugin.agentsDashViews][0]).map((n) => n.getAttribute("data-bob-agents-row"))
      : [];
    filteredQueues[section] = {
      activeFilter: plugin.agentsDashActiveFilter,
      rowStems: rows,
      dashText: dashRoot.textContent,
      dashHtml: nodeToHtml(dashRoot),
    };
  }
  plugin.openAgentsDash({ filter: null });
  const unfilteredRows = [...plugin.agentsDashViews][0]
    ? plugin.agentsDashRowNodes([...plugin.agentsDashViews][0]).map((n) => n.getAttribute("data-bob-agents-row"))
    : [];

  const statusClasses = String(statusEl.getAttribute("class") || "").split(/\s+/).filter(Boolean);
  return {
    dashEnabled,
    statusBarEnabled,
    statusMounts,
    entryCount: entries.length,
    dashModel: {
      empty: dashModel.empty,
      count: dashModel.count,
      sections: dashModel.sections.map((s) => ({
        id: s.id,
        name: s.name,
        rowStems: s.rows.map((r) => r.stem),
        rows: s.rows.map((r) => ({
          stem: r.stem,
          state: r.state,
          projectLabel: r.projectLabel,
          generations: r.generations,
          taskTitle: r.taskTitle,
        })),
      })),
    },
    statusBar: {
      visible: refreshedModel.visible,
      text: refreshedModel.text,
      ariaLabel: refreshedModel.ariaLabel,
      total: refreshedModel.total,
      segments: refreshedModel.segments.map((s) => ({
        section: s.section,
        glyph: s.glyph,
        count: s.count,
        text: s.text,
        ariaLabel: s.ariaLabel,
      })),
      buttonLabels,
      hiddenClass: statusClasses.includes(h.AGENTS_STATUS_BAR_HIDDEN_CLASS),
      ariaHidden: statusEl.getAttribute("aria-hidden"),
      domHtml: nodeToHtml(statusEl),
    },
    filteredQueues,
    unfilteredRowStems: unfilteredRows,
    openedLinks: app.workspace.openedLinks,
    requestCount: requests.length,
    notices,
    spy,
  };
}

async function runInertDefault(harness, input) {
  const { plugin, h, doc, now, notices, requests, spy } = harness;
  const note = resolveAgentNote(harness, input);
  const { modal, model } = mountAgentCard(harness, note);

  let statusMounts = 0;
  const statusEl = doc.createElement("div");
  plugin.addStatusBarItem = () => { statusMounts += 1; return statusEl; };
  plugin.setupAgentsStatusBar();
  const statusBarView = plugin.agentsStatusBarRefreshNow(now);

  await new Promise((resolve) => setImmediate(resolve));
  const gatewaySection = modal.cardEl ? modal.cardEl.querySelector("section.bob-agent-gateway") : null;
  const domHtml = nodeToHtml(modal.cardEl);
  const domText = modal.cardEl ? modal.cardEl.textContent : "";
  modal.close();

  return {
    card: { name: model.name, gateId: model.gateId, gateReady: model.gateReady },
    gatewayConfig: plugin.agentGatewayConfig(),
    dashEnabled: plugin.agentsDashIsEnabled(),
    statusBarEnabled: plugin.agentsStatusBarIsEnabled(),
    statusMounts,
    statusBarVisible: Boolean(statusBarView && statusBarView.visible),
    gatewaySectionPresent: Boolean(gatewaySection),
    requestCount: requests.length,
    requests,
    domHtml,
    domText,
    notices,
    spy,
  };
}

// --- Entrypoint -------------------------------------------------------------

function readInput(argv) {
  const arg = argv[3];
  if (arg !== undefined && arg !== "-") {
    if (arg.trim().startsWith("{")) return JSON.parse(arg);
    return JSON.parse(fs.readFileSync(arg, "utf8"));
  }
  if (!process.stdin.isTTY) {
    const raw = fs.readFileSync(0, "utf8").trim();
    if (raw) return JSON.parse(raw);
  }
  return {};
}

async function main() {
  const subcommand = process.argv[2];
  const handlers = {
    pair: runPair,
    "card-answer": runCardAnswer,
    "card-safety": runCardSafety,
    "plan-read": runPlanRead,
    "plan-answer": runPlanAnswer,
    "mobile-fallback": runMobileFallback,
    "status-bar-and-dash": runStatusBarAndDash,
    "inert-default": runInertDefault,
  };
  if (!subcommand || !Object.prototype.hasOwnProperty.call(handlers, subcommand)) {
    process.stderr.write(`Usage: node scripts/e2e-epic5-gateway-driver.cjs <${Object.keys(handlers).join("|")}> [json|path]\n`);
    process.exitCode = 2;
    return;
  }
  const input = readInput(process.argv);
  const harness = createHarness(input);
  try {
    const report = await handlers[subcommand](harness, input);
    process.stdout.write(JSON.stringify(report) + "\n");
  } finally {
    harness.cleanup();
  }
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({ ok: false, error: error && error.message ? error.message : String(error) }) + "\n");
  process.exitCode = 1;
});
