"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const capturedNotices = [];

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class { constructor(message) { capturedNotices.push(String(message)); } }, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

const KINDS_NINE = ["areas", "projects", "notebooks", "albums", "prose", "tracks", "outline", "schema", "setup"];

function nounFor(kind) {
  try {
    const spec = H.PROPERTY_CARD_CABINET_KINDS[kind];
    if (spec?.noun) return spec.noun;
  } catch (_) {}
  return kind;
}

// Build a synthetic ladder snapshot with real bottom-up numbering: the
// first kind in rank order gets the highest number, the last gets 1.
function makeSnapshot(n, openKinds = [], propsOpen = false) {
  const kinds = KINDS_NINE.slice(0, n);
  const open = new Set(openKinds);
  const rungs = kinds.map((kind, index) => ({
    kind,
    number: n - index,
    noun: nounFor(kind),
    open: open.has(kind),
  }));
  return {
    path: "Areas/work.md",
    properties: { open: propsOpen === true },
    rungs,
    rungSource: n > 0 ? "cabinets" : "none",
  };
}

function rungByNumber(snapshot, number) {
  return snapshot.rungs.find((row) => row.number === number) || null;
}

// --- Fake DOM for snapshot + workspace-listener tests (mirrors keys test) ---

class FakeElement {
  constructor(attrs = {}, children = []) {
    this.attrs = new Map(Object.entries(attrs));
    this.children = children;
    this.isConnected = true;
    this.disabled = false;
    this.rect = { width: 20, height: 10 };
    this.className = attrs.class || "";
    this.listeners = new Map();
    this.ownerDocument = {
      defaultView: { CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } } },
      createElement: () => new FakeElement(),
      createTextNode: (text) => ({ textContent: text }),
      activeElement: null,
    };
    for (const child of children) child.parentElement = this;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  contains(node) {
    if (node === this) return true;
    return this.children.some((child) => child === node || child.contains?.(node) === true);
  }
  getBoundingClientRect() { return this.rect; }
  appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
  addEventListener(name, fn) {
    const list = this.listeners.get(name) || [];
    list.push(fn);
    this.listeners.set(name, list);
  }
  removeEventListener() {}
  dispatchEvent() { return true; }
  scrollIntoView() { this.scrolled = true; }
  matches(selector) {
    if (selector === ".bob-property-card-cabinets") return this.className.split(/\s+/).includes("bob-property-card-cabinets");
    if (selector === "[data-card-fold]") return this.getAttribute("data-card-fold") !== null;
    if (selector === "[data-cabinet-kind]") return this.getAttribute("data-cabinet-kind") !== null;
    return false;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const all = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        const role = child.getAttribute?.("data-card-fold-role");
        const kind = child.getAttribute?.("data-cabinet-kind");
        const fold = child.getAttribute?.("data-card-fold");
        const keycap = child.getAttribute?.("data-cabinet-keycap");
        const noun = child.getAttribute?.("data-fold-noun");
        void noun;
        if (selector === ".bob-property-card-cabinets" && child.matches?.(selector)) all.push(child);
        else if (selector === "[data-cabinet-kind]" && kind !== null) all.push(child);
        else if (selector === "[data-card-fold-role='cabinet'][data-card-fold]" && role === "cabinet" && fold !== null) all.push(child);
        else if (selector === "[data-card-fold]" && fold !== null) all.push(child);
        else if (selector === "[data-cabinet-keycap]" && keycap !== null) all.push(child);
        else if (selector === ".bob-property-card-fold-noun, .bob-cabinet-noun") {
          if (child.className.includes("bob-property-card-fold-noun") || child.className.includes("bob-cabinet-noun")) all.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return all;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (selector === "[data-cabinet-kind]" && node.getAttribute?.("data-cabinet-kind") !== null) return node;
      node = node.parentElement;
    }
    return null;
  }
}

function panelRow(kind, source = "Areas/work.md", open = false) {
  const button = new FakeElement({
    "data-card-fold": kind === "properties" ? "properties" : kind,
    "data-card-fold-role": "cabinet",
    "data-card-fold-source": source,
    "aria-expanded": open ? "true" : "false",
  });
  const keycap = new FakeElement({ "data-cabinet-keycap": "true", "data-cabinet-rest-key": "-" });
  button.appendChild(keycap);
  button.clicks = 0;
  button.click = () => {
    button.clicks += 1;
    const next = button.getAttribute("aria-expanded") !== "true";
    H.propertyCardCabinetSetOpen(source, kind, next);
    button.setAttribute("aria-expanded", String(next));
  };
  const panel = new FakeElement({ "data-cabinet-kind": kind }, [button]);
  return { panel, button, keycap };
}

function pickView(rows, details = null, source = "Areas/work.md") {
  const stack = new FakeElement({ "data-cabinet-source": source }, rows.map((row) => row.panel));
  stack.className = "bob-property-card-cabinets";
  const children = [stack];
  if (details) children.push(details);
  const root = new FakeElement({}, children);
  root.querySelectorAll = function querySelectorAll(selector) {
    if (selector === ".bob-property-card-cabinets") return [stack];
    if (selector === "[data-card-fold]") return rows.map((row) => row.button).concat(details ? [details] : []);
    return FakeElement.prototype.querySelectorAll.call(this, selector);
  };
  const view = { dom: root, file: { path: source } };
  return { view, root, stack };
}

function fakePlugin() {
  const pushes = [];
  const pops = [];
  return {
    pushes, pops,
    app: { vault: {}, workspace: { on: () => ({ off: () => {} }) } },
    walkerFooterOverlayPush(text, options) { pushes.push({ text, options }); return { token: pushes.length }; },
    walkerFooterOverlayPop(token) { pops.push(token); return true; },
    register(release) { this._release = release; return release; },
  };
}

function resetAll() {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  H.propertyCardCabinetPickResetForTests();
  H.propertyCardCabinetPickSetDelayForTests(0);
  H.propertyCardFootResetAll();
  H.propertyCardCabinetLadderResetForTests();
}

test("exhaustive sweep N=0..9 x arrangements x headings x Properties asserts the five rules", () => {
  resetAll();
  const headings = [null, "up", "down"];
  for (let n = 0; n <= 9; n += 1) {
    const kinds = KINDS_NINE.slice(0, n);
    const total = 1 << n;
    for (let mask = 0; mask < total; mask += 1) {
      const openKinds = kinds.filter((_, index) => (mask & (1 << index)) !== 0);
      for (const heading of headings) {
        for (const propsOpen of [false, true]) {
          const snapshot = makeSnapshot(n, openKinds, propsOpen);
          const entry = heading ? { heading, membership: kinds.slice().sort(), open: openKinds.slice().sort(), pending: null } : null;
          const plan = H.propertyCardCabinetLadderPlan(snapshot, entry);
          assert.ok(plan.signature === `${plan.action}:${plan.kind === null ? "none" : plan.kind}`);
          if (propsOpen) {
            assert.equal(plan.action, "close");
            assert.equal(plan.kind, "properties");
            assert.equal(plan.heading, heading);
            assert.equal(plan.reason, "properties-open");
            continue;
          }
          const openCount = openKinds.length;
          if (n === 0) {
            assert.equal(plan.action, "open");
            assert.equal(plan.kind, "properties");
            assert.equal(plan.number, null);
            assert.equal(plan.noun, "Properties");
            assert.equal(plan.heading, heading);
            assert.equal(plan.reason, "no-rungs");
            assert.equal(plan.signature, "open:properties");
          } else if (openCount === 0) {
            const lowest = rungByNumber(snapshot, 1);
            assert.equal(plan.action, "open");
            assert.equal(plan.kind, lowest.kind);
            assert.equal(plan.number, 1);
            assert.equal(plan.heading, "up");
            assert.equal(plan.reason, "all-closed");
          } else if (openCount === n) {
            const highest = rungByNumber(snapshot, n);
            assert.equal(plan.action, "close");
            assert.equal(plan.kind, highest.kind);
            assert.equal(plan.number, n);
            assert.equal(plan.heading, "down");
            assert.equal(plan.reason, "all-open");
          } else if (heading === "down") {
            const openNumbers = snapshot.rungs.filter((row) => row.open).map((row) => row.number);
            const highestOpen = Math.max(...openNumbers);
            const target = rungByNumber(snapshot, highestOpen);
            assert.equal(plan.action, "close");
            assert.equal(plan.kind, target.kind);
            assert.equal(plan.heading, "down");
            assert.equal(plan.reason, "follow-down");
          } else {
            const closedNumbers = snapshot.rungs.filter((row) => !row.open).map((row) => row.number);
            const lowestClosed = Math.min(...closedNumbers);
            const target = rungByNumber(snapshot, lowestClosed);
            assert.equal(plan.action, "open");
            assert.equal(plan.kind, target.kind);
            assert.equal(plan.heading, "up");
            assert.equal(plan.reason, heading === "up" ? "follow-up" : "follow-none-up");
          }
        }
      }
    }
  }
});

test("repeated plan+record from empty opens 1..N then closes N..1 with period 2N and no 2-cycle", () => {
  for (const n of [1, 2, 3, 5, 9]) {
    resetAll();
    const path = `Areas/cycle-${n}.md`;
    let snapshot = makeSnapshot(n, [], false);
    snapshot.path = path;
    let now = 1000;
    const seen = [];
    const steps = 4 * n;
    for (let i = 0; i < steps; i += 1) {
      now += 10;
      const observed = H.propertyCardCabinetLadderObserve(path, snapshot, now);
      const effective = H.propertyCardCabinetLadderEffective(path, snapshot, now);
      const plan = H.propertyCardCabinetLadderPlan(effective, observed);
      seen.push(`${plan.action}:${plan.kind}`);
      assert.notEqual(plan.action, "none");
      const nowOpen = plan.action === "open";
      H.propertyCardCabinetLadderRecord(path, effective, plan.kind, nowOpen, now);
      snapshot = {
        ...snapshot,
        rungs: snapshot.rungs.map((row) => (row.kind === plan.kind ? { ...row, open: nowOpen } : { ...row })),
      };
    }
    const cycle = [];
    for (let i = 0; i < n; i += 1) cycle.push(`open:${KINDS_NINE[n - 1 - i]}`);
    for (let i = 0; i < n; i += 1) cycle.push(`close:${KINDS_NINE[i]}`);
    assert.deepEqual(seen.slice(0, 2 * n), cycle);
    assert.deepEqual(seen.slice(2 * n, 4 * n), cycle, `period is 2N for N=${n}`);
    if (n === 1) {
      assert.deepEqual(seen, ["open:areas", "close:areas", "open:areas", "close:areas"]);
    } else {
      for (let i = 2; i < seen.length; i += 1) {
        assert.ok(!(seen[i] === seen[i - 2] && seen[i - 1] !== seen[i]), `no 2-cycle at step ${i} for N=${n}: ${seen.join(",")}`);
      }
    }
    if (n >= 2) {
      assert.notEqual(seen[0], seen[1]);
      assert.ok(seen[0].startsWith("open:") && seen[n].startsWith("close:"));
    }
  }
});

test("observe: opens steer up, closes steer down, both-or-neither keep, membership clears, Properties ignored", () => {
  resetAll();
  const path = "Areas/observe.md";
  const base = makeSnapshot(3, [], false);
  base.path = path;
  let now = 2000;
  let entry = H.propertyCardCabinetLadderObserve(path, base, now);
  assert.equal(entry.heading, null);
  now += 10;
  const oneOpen = { ...base, rungs: base.rungs.map((row) => (row.number === 1 ? { ...row, open: true } : { ...row })) };
  entry = H.propertyCardCabinetLadderObserve(path, oneOpen, now);
  assert.equal(entry.heading, "up");
  now += 10;
  const twoOpen = { ...oneOpen, rungs: oneOpen.rungs.map((row) => (row.number === 2 ? { ...row, open: true } : { ...row })) };
  entry = H.propertyCardCabinetLadderObserve(path, twoOpen, now);
  assert.equal(entry.heading, "up");
  now += 10;
  entry = H.propertyCardCabinetLadderObserve(path, twoOpen, now);
  assert.equal(entry.heading, "up", "neither keeps the heading");
  now += 10;
  const oneClosed = { ...twoOpen, rungs: twoOpen.rungs.map((row) => (row.number === 1 ? { ...row, open: false } : { ...row })) };
  entry = H.propertyCardCabinetLadderObserve(path, oneClosed, now);
  assert.equal(entry.heading, "down", "only closes steer down");
  now += 10;
  const swapped = {
    ...oneClosed,
    rungs: oneClosed.rungs.map((row) => (row.number === 1 ? { ...row, open: true } : row.number === 2 ? { ...row, open: false } : { ...row })),
  };
  entry = H.propertyCardCabinetLadderObserve(path, swapped, now);
  assert.equal(entry.heading, "down", "both keeps the heading");
  now += 10;
  const propsToggled = { ...swapped, properties: { open: true } };
  entry = H.propertyCardCabinetLadderObserve(path, propsToggled, now);
  assert.equal(entry.heading, "down", "Properties never steers");
  now += 10;
  const membershipChanged = makeSnapshot(4, ["areas"], false);
  membershipChanged.path = path;
  entry = H.propertyCardCabinetLadderObserve(path, membershipChanged, now);
  assert.equal(entry.heading, null, "membership change clears the heading");
});

test("details rung alternates; no rungs opens Properties or stays none", () => {
  resetAll();
  const detailsClosed = {
    path: "Areas/details.md",
    properties: { open: false },
    rungs: [{ kind: "details", number: null, noun: "Schema", open: false }],
    rungSource: "details",
  };
  let plan = H.propertyCardCabinetLadderPlan(detailsClosed, null);
  assert.equal(plan.action, "open");
  assert.equal(plan.kind, "details");
  assert.equal(plan.heading, "up");
  const detailsOpen = { ...detailsClosed, rungs: [{ kind: "details", number: null, noun: "Schema", open: true }] };
  plan = H.propertyCardCabinetLadderPlan(detailsOpen, { heading: "up" });
  assert.equal(plan.action, "close");
  assert.equal(plan.kind, "details");
  assert.equal(plan.heading, "down");
  const noneClosed = { path: "Day/2026-11-30.md", properties: { open: false }, rungs: [], rungSource: "none" };
  for (const heading of [null, "up", "down"]) {
    const entry = heading ? { heading, membership: [], open: [], pending: null } : null;
    plan = H.propertyCardCabinetLadderPlan(noneClosed, entry);
    assert.equal(plan.action, "open");
    assert.equal(plan.kind, "properties");
    assert.equal(plan.number, null);
    assert.equal(plan.noun, "Properties");
    assert.equal(plan.heading, heading);
    assert.equal(plan.reason, "no-rungs");
    assert.equal(plan.signature, "open:properties");
  }
  const nonePropsOpen = { ...noneClosed, properties: { open: true } };
  plan = H.propertyCardCabinetLadderPlan(nonePropsOpen, { heading: "down" });
  assert.equal(plan.action, "close");
  assert.equal(plan.kind, "properties");
  assert.equal(plan.heading, "down");
  const noneNoProperties = { path: "Day/2026-11-30.md", properties: null, rungs: [], rungSource: "none" };
  plan = H.propertyCardCabinetLadderPlan(noneNoProperties, null);
  assert.equal(plan.action, "none");
  assert.equal(plan.signature, "none:none");
});

test("settle overlay is used within the window and yields once the DOM agrees or the window passes", () => {
  resetAll();
  const path = "Areas/settle.md";
  const base = makeSnapshot(2, [], false);
  base.path = path;
  let now = 5000;
  H.propertyCardCabinetLadderObserve(path, base, now);
  now += 10;
  const recorded = H.propertyCardCabinetLadderRecord(path, base, base.rungs.find((row) => row.number === 1).kind, true, now);
  assert.equal(recorded.heading, "up");
  assert.ok(recorded.pending && recorded.pending.kind);
  const staleDom = { ...base };
  const effective = H.propertyCardCabinetLadderEffective(path, staleDom, now + 10);
  const expectedKind = recorded.pending.kind;
  assert.equal(effective.rungs.find((row) => row.kind === expectedKind).open, true, "overlay applies the expectation while the DOM lags");
  const agreedDom = {
    ...base,
    rungs: base.rungs.map((row) => (row.kind === expectedKind ? { ...row, open: true } : { ...row })),
  };
  const afterAgree = H.propertyCardCabinetLadderEffective(path, agreedDom, now + 20);
  assert.equal(afterAgree.rungs.find((row) => row.kind === expectedKind).open, true);
  const entryAfter = H.propertyCardCabinetLadderObserve(path, agreedDom, now + 20);
  assert.equal(entryAfter.pending, null, "DOM agreement clears the pending step");
  resetAll();
  const base2 = makeSnapshot(2, [], false);
  base2.path = path;
  now = 8000;
  H.propertyCardCabinetLadderObserve(path, base2, now);
  const rec2 = H.propertyCardCabinetLadderRecord(path, base2, base2.rungs.find((row) => row.number === 1).kind, true, now);
  const late = H.propertyCardCabinetLadderEffective(path, base2, now + H.PROPERTY_CARD_CABINET_LADDER_SETTLE_MS + 1);
  assert.equal(late.rungs.find((row) => row.kind === rec2.pending.kind).open, false, "after the window the DOM wins");
});

test("rename carries ladder memory and release forgets it", () => {
  resetAll();
  const from = "Areas/old.md";
  const to = "Areas/new.md";
  const snapshot = makeSnapshot(2, [], false);
  snapshot.path = from;
  H.propertyCardCabinetLadderObserve(from, snapshot, 1000);
  H.propertyCardCabinetLadderRecord(from, snapshot, snapshot.rungs.find((row) => row.number === 1).kind, true, 1010);
  assert.ok(H.propertyCardCabinetLadderObserve(from, snapshot, 1015));
  assert.equal(H.propertyCardCabinetRenamePath(from, to), true);
  const moved = H.propertyCardCabinetLadderObserve(to, { ...snapshot, path: to }, 1020);
  assert.equal(moved.heading, "up", "rename carries the heading");
  assert.equal(H.propertyCardCabinetLadderObserve(from, snapshot, 1025).heading, null);
  assert.equal(H.propertyCardCabinetReleasePath(to), true);
  const afterRelease = H.propertyCardCabinetLadderObserve(to, { ...snapshot, path: to }, 1030);
  assert.equal(afterRelease.heading, null);
  assert.deepEqual(afterRelease.open, []);
});

test("cabinet rename/release wiring carries and forgets ladder state", () => {
  resetAll();
  const from = "Areas/wired-old.md";
  const to = "Areas/wired-new.md";
  const snapshot = makeSnapshot(1, [], false);
  snapshot.path = from;
  H.propertyCardCabinetLadderObserve(from, snapshot, 2000);
  H.propertyCardCabinetLadderRecord(from, snapshot, snapshot.rungs[0].kind, true, 2010);
  assert.equal(H.propertyCardCabinetRenamePath(from, to), true);
  const moved = H.propertyCardCabinetLadderObserve(to, { ...snapshot, path: to }, 2020);
  assert.equal(moved.heading, "up");
  assert.equal(H.propertyCardCabinetReleasePath(to), true);
  const cleared = H.propertyCardCabinetLadderObserve(to, { ...snapshot, path: to }, 2030);
  assert.equal(cleared.heading, null);
  assert.deepEqual(cleared.open, []);
});

test("an arm/disarm cycle leaves zero workspace listeners", () => {
  resetAll();
  const rows = [panelRow("areas"), panelRow("albums")];
  const { view, stack } = pickView(rows);
  const refs = [];
  const offrefs = [];
  const plugin = fakePlugin();
  plugin.app.workspace = {
    on(name, handler) {
      const ref = { name, handler, offed: false, off() { this.offed = true; } };
      refs.push(ref);
      return ref;
    },
    offref(ref) {
      offrefs.push(ref);
      const index = refs.indexOf(ref);
      if (index >= 0) refs.splice(index, 1);
      if (ref) ref.offed = true;
    },
  };
  for (const kind of ["areas", "albums"]) {
    H.propertyCardRegisterCabinetProvider(plugin, kind, { applies: () => ({ summary: "1" }), buildBody() {}, paintKey: () => kind });
  }
  const unmount = H.propertyCardCabinetRegisterMount(plugin, view, "Areas/work.md", stack, () => true);
  assert.equal(H.propertyCardCabinetRoute(view, plugin), true);
  assert.equal(H.propertyCardCabinetPickActive(), true);
  assert.equal(refs.length, 3, "one workspace ref per event");
  assert.equal(plugin._release == null, false);
  assert.equal(H.propertyCardCabinetPickStateForTests === undefined, true);
  H.propertyCardCabinetPickDisarmPick({ silent: true });
  assert.equal(H.propertyCardCabinetPickActive(), false);
  assert.equal(refs.length, 0, "disarm removes every workspace ref via offref");
  assert.equal(offrefs.length, 3);
  assert.equal(H.propertyCardCabinetPickStateForTests === undefined, true);
  let legacy = null;
  try { legacy = H.propertyCardCabinetPickSnapshotForTests(); } catch (_) { legacy = null; }
  assert.ok(legacy);
  unmount();
  H.propertyCardCabinetProvidersReleasePlugin(plugin);
  resetAll();
});

test("a temporal foot spec carries keyLive", () => {
  resetAll();
  assert.ok(H.BobLedgerToolsIntentionCardFootMixin, "foot mixin is exported for tests");
  const host = Object.create(H.BobLedgerToolsIntentionCardFootMixin.prototype);
  const sigLive = host.intentionCardFootSignature({ signature: "s" }, { footDigest: "d", footOpen: false, keyLive: true });
  const sigDark = host.intentionCardFootSignature({ signature: "s" }, { footDigest: "d", footOpen: false });
  assert.notEqual(sigLive, sigDark, "signature distinguishes keyLive");
  assert.match(sigLive, /true/);
  const src = host.intentionCardAppendFoot.toString();
  assert.ok(src.includes("keyLive"), "append forwards keyLive the way the home-card foot does");
  assert.ok(src.includes("options"), "append gates on options.keyLive");
});

test("ladder snapshot reports cabinets, details, and day-card Properties fallbacks", () => {
  resetAll();
  const rows = [panelRow("areas", "Areas/work.md", true), panelRow("albums", "Areas/work.md", false)];
  const { view } = pickView(rows, null, "Areas/work.md");
  const plugin = fakePlugin();
  for (const kind of ["areas", "albums"]) {
    H.propertyCardRegisterCabinetProvider(plugin, kind, { applies: () => ({ summary: "1" }), buildBody() {}, paintKey: () => kind });
  }
  const stack = view.dom.querySelectorAll(".bob-property-card-cabinets")[0];
  const unmount = H.propertyCardCabinetRegisterMount(plugin, view, "Areas/work.md", stack, () => true);
  const snapshot = H.propertyCardCabinetLadderSnapshot(view);
  assert.equal(snapshot.path, "Areas/work.md");
  assert.equal(snapshot.rungSource, "cabinets");
  assert.deepEqual(snapshot.rungs.map((row) => row.number), [1, 2]);
  assert.ok(snapshot.rungs.every((row) => typeof row.noun === "string" && row.noun));
  assert.equal(snapshot.rungs.find((row) => row.number === 1).open, false);
  unmount();
  H.propertyCardCabinetProvidersReleasePlugin(plugin);
  resetAll();

  let folds = 0;
  const unregister = H.propertyCardRegisterFoldKind({}, "area", { toggle: () => { folds += 1; return true; } });
  const details = new FakeElement({
    "data-card-fold": "area",
    "data-card-fold-role": "details",
    "data-card-fold-source": "Areas/work.md",
    "aria-expanded": "false",
  });
  const noun = new FakeElement({ class: "bob-property-card-fold-noun" });
  noun.textContent = "Custom Fold";
  noun.getAttribute = (name) => (name === "class" ? "bob-property-card-fold-noun" : null);
  noun.matches = (selector) => String(selector).includes("bob-property-card-fold-noun");
  details.appendChild(noun);
  details.querySelector = (selector) => (String(selector).includes("noun") ? noun : null);
  const alone = pickView([], details, "Areas/work.md");
  const detailsSnapshot = H.propertyCardCabinetLadderSnapshot(alone.view);
  assert.equal(detailsSnapshot.rungSource, "details");
  assert.equal(detailsSnapshot.rungs.length, 1);
  assert.equal(detailsSnapshot.rungs[0].kind, "details");
  assert.equal(detailsSnapshot.rungs[0].number, null);
  assert.equal(detailsSnapshot.rungs[0].noun, "Custom Fold");
  unregister();
  resetAll();

  const dayRoot = new FakeElement({}, []);
  const dayFoot = new FakeElement({});
  dayRoot.appendChild(dayFoot);
  const dayView = { dom: dayRoot, file: { path: "Day/2026-11-30.md" } };
  H.propertyCardFootRegisterMount(dayFoot, "Day/2026-11-30.md");
  H.propertyCardFootSetOpen("Day/2026-11-30.md", true);
  const daySnapshot = H.propertyCardCabinetLadderSnapshot(dayView);
  assert.equal(daySnapshot.path, "Day/2026-11-30.md");
  assert.equal(daySnapshot.rungSource, "none");
  assert.deepEqual(daySnapshot.rungs, []);
  assert.equal(daySnapshot.properties && daySnapshot.properties.open, true, "day-card Properties falls back to the mounted foot");
  resetAll();
});
