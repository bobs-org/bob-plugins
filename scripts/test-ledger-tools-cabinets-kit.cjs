const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

class FakeElement {
  constructor(attrs = {}, children = []) {
    this.attrs = new Map(Object.entries(attrs));
    this.children = children;
    this.isConnected = true;
    this.disabled = false;
    this.rect = { width: 20, height: 10 };
    this.listeners = new Map();
    this.events = [];
    this.classList = {
      add: (name) => { this.className = `${this.className || ""} ${name}`.trim(); },
    };
    this.ownerDocument = {
      defaultView: { CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } } },
      createElement: () => new FakeElement(),
      createTextNode: (text) => ({ textContent: text }),
    };
    for (const child of children) child.parentElement = this;
  }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  getBoundingClientRect() { return this.rect; }
  appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  dispatchEvent(event) { this.events.push(event); return true; }
  matches(selector) {
    if (selector === ".bob-property-card-cabinets") return (this.className || "").split(/\s+/).includes("bob-property-card-cabinets");
    if (selector === "[data-card-fold]") return this.getAttribute("data-card-fold") !== null;
    if (selector === "[data-cabinet-kind]") return this.getAttribute("data-cabinet-kind") !== null;
    return false;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const all = [];
    const visit = (node) => {
      for (const child of node.children || []) {
        const role = child.getAttribute?.("data-card-fold-role");
        const kind = child.getAttribute?.("data-cabinet-kind");
        const fold = child.getAttribute?.("data-card-fold");
        if (selector === ".bob-property-card-cabinets" && child.matches?.(selector)) all.push(child);
        else if (selector === "[data-cabinet-kind]" && kind !== null) all.push(child);
        else if (selector.includes("data-card-fold-role='cabinet'") && role === "cabinet" && fold !== null) all.push(child);
        else if (selector === "[data-card-fold]" && fold !== null) all.push(child);
        visit(child);
      }
    };
    visit(this);
    return all;
  }
}

function cabinetRow(kind, foldKind = kind, source = "Areas/work.md", open = false) {
  const button = new FakeElement({
    "data-card-fold": foldKind,
    "data-card-fold-role": "cabinet",
    "data-card-fold-source": source,
    "data-cabinet-kind": kind,
    "aria-expanded": open ? "true" : "false",
  });
  const panel = new FakeElement({ "data-cabinet-kind": kind }, [button]);
  return { panel, button };
}

function cabinetView(rows, details = null) {
  const stack = new FakeElement({ "data-cabinet-source": "Areas/work.md" }, rows.map((row) => row.panel));
  stack.className = "bob-property-card-cabinets";
  const children = [stack];
  if (details) children.push(details);
  const root = new FakeElement({}, children);
  root.querySelectorAll = function querySelectorAll(selector) {
    if (selector === ".bob-property-card-cabinets") return [stack];
    if (selector === "[data-card-fold]") return rows.map((row) => row.button).concat(details ? [details] : []);
    return FakeElement.prototype.querySelectorAll.call(this, selector);
  };
  return { view: { dom: root, file: { path: "Areas/work.md" } }, root, stack };
}

test("stale plugin-data gate keys neither disable cabinets nor throw", async () => {
  // The cabinetsPreview gate and its siblings are gone; a vault data.json that
  // still carries them is read like any other settings and simply ignored.
  assert.equal(H.PROPERTY_CARD_CABINETS_PREVIEW_KEY, undefined);
  assert.equal(H.propertyCardCabinetsGateLive, undefined);
  assert.equal(H.propertyCardCabinetsLoad, undefined);
  const stale = { cabinetsPreview: false, cardPreviewKinds: ["notebook"], refCardPreview: false };
  for (const stored of [stale, { cabinetsPreview: "false" }, null, ["cabinetsPreview"]]) {
    const plugin = Object.create(LedgerToolsPlugin.prototype);
    let writes = 0;
    plugin.loadData = async () => stored;
    plugin.saveData = async () => { writes += 1; };
    const loaded = await plugin.loadLedgerToolsPluginData();
    assert.equal(typeof loaded, "object");
    assert.equal(writes, 0, "reading stale keys never rewrites plugin data");
    const button = new FakeElement();
    assert.equal(H.propertyCardDecorateFoldControl(button, { kind: "area", path: "Areas/work.md", compact: true }), true);
    assert.equal(button.getAttribute("data-card-fold-role"), "details");
    assert.equal(H.propertyCardDecorateFoldControl(button, { kind: "album", path: "Areas/work.md" }), true);
    assert.equal(button.getAttribute("data-card-fold-role"), "cabinet");
    const { view } = cabinetView([cabinetRow("areas"), cabinetRow("albums")]);
    assert.deepEqual(H.propertyCardCabinetsInView(view).extras.map(({ kind }) => kind), ["areas", "albums"]);
  }
  const throwing = Object.create(LedgerToolsPlugin.prototype);
  throwing.loadData = async () => { throw new Error("denied"); };
  assert.deepEqual(await throwing.loadLedgerToolsPluginData(), {});
  const { view } = cabinetView([cabinetRow("areas")]);
  assert.deepEqual(H.propertyCardCabinetsInView(view).extras.map(({ kind }) => kind), ["areas"]);
});

test("frozen kinds use canonical order and bottom-up contiguous numbering", () => {
  assert.equal(Object.isFrozen(H.PROPERTY_CARD_CABINET_KINDS), true);
  assert.deepEqual(H.PROPERTY_CARD_CABINET_KINDS.branches, {
    noun: "Branches", role: "content", rank: 65, defaultOpen: false,
  });
  assert.deepEqual(H.propertyCardCabinetOrder(["setup", "areas", "albums", "areas", "properties"]), ["areas", "albums", "setup", "properties"]);
  assert.deepEqual(H.propertyCardCabinetOrder(["schema", "branches", "areas", "properties"]), ["areas", "branches", "schema", "properties"]);
  assert.equal(H.propertyCardCabinetKindForFold("album"), "schema");
  assert.equal(H.propertyCardCabinetKindForFold("bank"), "setup");
  assert.equal(H.propertyCardCabinetKindForFold("prose"), "outline");
  assert.equal(H.propertyCardCabinetKindForFold("area"), null);
  assert.deepEqual(H.propertyCardCabinetNumbering(["areas", "projects", "notebooks", "albums"]), [
    { kind: "areas", number: 4 }, { kind: "projects", number: 3 },
    { kind: "notebooks", number: 2 }, { kind: "albums", number: 1 },
  ]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["schema", "notebooks"]), [
    { kind: "notebooks", number: 2 }, { kind: "schema", number: 1 },
  ]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["areas", "branches"]), [
    { kind: "areas", number: 2 }, { kind: "branches", number: 1 },
  ]);
  assert.equal(H.propertyCardCabinetDefaultOpen("notebooks"), false);
  assert.equal(H.propertyCardCabinetDefaultOpen("areas"), false);
  assert.equal(H.propertyCardCabinetDefaultOpen("schema"), false);
  assert.equal(H.propertyCardCabinetDefaultOpen("branches", { species: "root" }), false);
  assert.equal(H.propertyCardCabinetDefaultOpen("schema", { problems: "needs repair" }), false);
  assert.equal(H.propertyCardCabinetNumbering(["areas", "projects", "notebooks", "albums"]).some((row) => row.number === "q"), false);
});

test("content state carries by path and kind across rename and prunes on delete", () => {
  H.propertyCardCabinetStateResetForTests();
  assert.equal(H.propertyCardCabinetIsOpen("./Areas\\work.md", "areas"), false);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/work.md", "areas", { problems: "damaged" }), false);
  H.propertyCardCabinetSetOpen("Areas/work.md", "areas", false, { problems: "damaged" });
  assert.equal(H.propertyCardCabinetIsOpen("Areas/work.md", "areas", { problems: "damaged" }), false);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/work.md", "areas"), false);
  H.propertyCardCabinetSetOpen("Areas/work.md", "notebooks", true);
  assert.equal(H.propertyCardCabinetRenamePath("Areas/work.md", "Areas/renamed.md"), true);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/renamed.md", "areas"), false);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/renamed.md", "notebooks"), true);
  assert.equal(H.propertyCardCabinetOpenStates.has("Areas/work.md\u0000areas"), false);
  assert.equal(H.propertyCardCabinetReleasePath("Areas/renamed.md"), true);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/renamed.md", "notebooks"), false);
  assert.equal(H.propertyCardCabinetOpenStates.has("Areas/renamed.md\u0000notebooks"), false);
});

test("threshold defaults latch once per config fingerprint and follow cabinet session state", () => {
  H.propertyCardCabinetStateResetForTests();
  H.resetPropertyCardCabinetDefaultsCache();
  let stat = { mtimeMs: 1, size: 10 };
  let parsed = { cabinets: { area: { areas: { open_up_to: 5 } } } };
  const options = {
    configPath: "/tmp/cabinet-latch/config.yml",
    fsModule: { readFileSync: () => "dummy", statSync: () => ({ ...stat }) },
    parseYaml: () => parsed,
    species: "area",
  };

  assert.equal(H.propertyCardCabinetIsOpen("Areas/unknown.md", "areas", options), false);
  assert.equal(H.propertyCardCabinetOpenLatches.size, 0, "unknown count does not latch closed");
  assert.equal(H.propertyCardCabinetIsOpen("Areas/unknown.md", "areas", { ...options, count: 1 }), true,
    "the first known count can resolve the threshold");
  assert.equal(H.propertyCardCabinetIsOpen("Areas/unknown.md", "areas", { ...options, count: 6 }), true,
    "a count change alone never re-folds the cabinet");
  H.propertyCardCabinetSetOpen("Areas/unknown.md", "areas", false);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/unknown.md", "areas", { ...options, count: 1 }), false,
    "an explicit session choice wins over the automatic latch");

  assert.equal(H.propertyCardCabinetIsOpen("Areas/config-change.md", "areas", { ...options, count: 1 }), true);
  parsed = { cabinets: { area: { areas: "closed" } } };
  stat = { mtimeMs: 2, size: 11 };
  assert.equal(H.propertyCardCabinetIsOpen("Areas/config-change.md", "areas", { ...options, count: 1 }), false,
    "a config fingerprint change re-resolves an untouched cabinet");

  parsed = { cabinets: { area: { areas: { open_up_to: 5 } } } };
  stat = { mtimeMs: 3, size: 12 };
  assert.equal(H.propertyCardCabinetIsOpen("Areas/rename.md", "areas", { ...options, count: 1 }), true);
  assert.equal(H.propertyCardCabinetRenamePath("Areas/rename.md", "Areas/moved.md"), true);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/moved.md", "areas", { ...options, count: 6 }), true,
    "rename carries the latch");
  assert.equal(H.propertyCardCabinetReleasePath("Areas/moved.md"), true);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/moved.md", "areas", { ...options, count: 6 }), false,
    "delete prunes the latch");

  assert.equal(H.propertyCardCabinetStateReleasePlugin({}), true);
  assert.equal(H.propertyCardCabinetOpenLatches.size, 0, "plugin release clears latches");
  H.propertyCardCabinetStateResetForTests();
});

test("property-foot adapter binds cabinet rename and delete state cleanup", () => {
  H.propertyCardCabinetStateResetForTests();
  const handlers = new Map();
  const registered = [];
  const plugin = {
    app: { vault: { on: (name, handler) => { handlers.set(name, handler); return { name }; } } },
    registerEvent: (ref) => registered.push(ref),
  };
  H.propertyCardCabinetSetOpen("Areas/work.md", "areas", true);
  H.propertyCardFootAdapterBind(plugin, {});
  H.propertyCardFootAdapterBind(plugin, {});
  assert.equal(registered.length, 2);
  handlers.get("rename")({ path: "Areas/renamed.md" }, "Areas/work.md");
  assert.equal(H.propertyCardCabinetIsOpen("Areas/renamed.md", "areas"), true);
  handlers.get("delete")({ path: "Areas/renamed.md" });
  assert.equal(H.propertyCardCabinetOpenStates.has("Areas/renamed.md\u0000areas"), false);
  H.propertyCardCabinetSetOpen("Areas/renamed.md", "areas", true);
  assert.equal(H.propertyCardCabinetStateReleasePlugin(plugin), true);
  assert.equal(H.propertyCardCabinetOpenStates.size, 0);
});

test("provider unregistration is generation-bound and applies stays synchronous", () => {
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = {};
  const first = { applies: () => ({ summary: "old" }), buildBody() {}, paintKey: () => "old" };
  const second = { applies: () => ({ summary: "new" }), buildBody() {}, paintKey: () => "new" };
  const unregisterOld = H.propertyCardRegisterCabinetProvider(plugin, "areas", first);
  const unregisterNew = H.propertyCardRegisterCabinetProvider(plugin, "areas", second);
  assert.equal(unregisterOld(), false);
  assert.equal(H.propertyCardCabinetProviderFor("areas"), second);
  assert.deepEqual(H.propertyCardCabinetProviderApplies("areas", {}), { summary: "new" });
  const asyncProvider = { applies: async () => ({ summary: "not synchronous" }), buildBody() {}, paintKey: () => "async" };
  H.propertyCardRegisterCabinetProvider(plugin, "projects", asyncProvider);
  assert.equal(H.propertyCardCabinetProviderApplies("projects", {}), null);
  assert.equal(H.propertyCardCabinetProvidersReleasePlugin(plugin), 2);
  assert.equal(unregisterNew(), false);
  assert.equal(H.propertyCardCabinetProviderFor("areas"), null);
});

test("fold controls always carry their details or cabinet role", () => {
  const button = new FakeElement();
  assert.equal(H.propertyCardDecorateFoldControl(button, { kind: "area", path: "Areas/work.md", compact: true }), true);
  assert.equal(button.getAttribute("data-card-fold-role"), "details");
  assert.equal(H.propertyCardDecorateFoldControl(button, { kind: "album", path: "Areas/work.md" }), true);
  assert.equal(button.getAttribute("data-card-fold-role"), "cabinet");
});

test("view collector rejects stale, disabled, and noncanonical cabinet stacks", () => {
  const areas = cabinetRow("areas");
  const albums = cabinetRow("albums");
  const good = cabinetView([areas, albums]);
  assert.deepEqual(H.propertyCardCabinetsInView(good.view).extras.map(({ kind, number }) => ({ kind, number })), [
    { kind: "areas", number: 2 }, { kind: "albums", number: 1 },
  ]);
  const stale = cabinetRow("areas", "areas", "Other/note.md");
  assert.deepEqual(H.propertyCardCabinetsInView(cabinetView([stale]).view).extras, []);
  const disabled = cabinetRow("areas");
  disabled.button.disabled = true;
  assert.deepEqual(H.propertyCardCabinetsInView(cabinetView([disabled]).view).extras, []);
  assert.deepEqual(H.propertyCardCabinetsInView(cabinetView([albums, areas]).view).extras, []);
});

test("toggle router uses the provider state and the matching view mount", () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const row = cabinetRow("areas");
  const { view, stack } = cabinetView([row]);
  const plugin = {};
  let paints = 0;
  H.propertyCardRegisterCabinetProvider(plugin, "areas", { applies: () => ({ summary: "1" }), buildBody() {}, paintKey: () => "areas" });
  const unmount = H.propertyCardCabinetRegisterMount(plugin, view, "Areas/work.md", stack, () => { paints += 1; });
  // Content picks route through the mounted disclosure control, which owns
  // the state write, body mount, drawer motion, and repaint (as in 240wl).
  let clicks = 0;
  row.button.click = () => {
    clicks += 1;
    const next = row.button.getAttribute("aria-expanded") !== "true";
    H.propertyCardCabinetSetOpen("Areas/work.md", "areas", next);
    row.button.setAttribute("aria-expanded", String(next));
    H.propertyCardCabinetRequestRepaint(view, "Areas/work.md", "areas");
  };
  assert.equal(H.propertyCardCabinetToggle(view, "areas"), true);
  assert.equal(clicks, 1);
  assert.equal(H.propertyCardCabinetIsOpen("Areas/work.md", "areas"), true);
  assert.equal(paints, 1);
  assert.equal(H.propertyCardCabinetToggle(view, "missing"), false);
  // A control that does not actually flip its disclosure reports failure, so
  // a pick never claims success without a repainted cabinet.
  row.button.click = () => { clicks += 1; };
  assert.equal(H.propertyCardCabinetToggle(view, "areas"), false);
  assert.equal(clicks, 2);
  row.button.click = () => { throw new Error("detached"); };
  assert.equal(H.propertyCardCabinetToggle(view, "areas"), false);
  unmount();
  H.propertyCardCabinetProvidersReleasePlugin(plugin);
  H.propertyCardCabinetStateResetForTests();
});

test("toggle router picks the fold or provider from the mounted control", () => {
  H.propertyCardCabinetStateResetForTests();
  H.propertyCardCabinetProvidersResetForTests();
  const plugin = {};
  let proseCalls = 0;
  let prosePath = null;
  const unregisterProse = H.propertyCardRegisterFoldKind(plugin, "prose", {
    toggle(pathValue) { proseCalls += 1; prosePath = pathValue; return true; },
  });
  H.propertyCardRegisterCabinetProvider(plugin, "outline", {
    applies: () => ({ summary: "1" }), buildBody() {}, paintKey: () => "outline",
  });
  try {
    // Track-shaped Outline: the mounted control names no fold, so the router
    // must use the outline provider and never touch the prose fold.
    const trackRow = cabinetRow("outline", "outline");
    const track = cabinetView([trackRow]);
    const unmountTrack = H.propertyCardCabinetRegisterMount(plugin, track.view, "Areas/work.md", track.stack, () => {});
    let clicks = 0;
    trackRow.button.click = () => {
      clicks += 1;
      const next = trackRow.button.getAttribute("aria-expanded") !== "true";
      H.propertyCardCabinetSetOpen("Areas/work.md", "outline", next);
      trackRow.button.setAttribute("aria-expanded", String(next));
    };
    try {
      assert.equal(H.propertyCardCabinetToggle(track.view, "outline"), true);
      assert.equal(clicks, 1);
      assert.equal(trackRow.button.getAttribute("aria-expanded"), "true");
      assert.equal(proseCalls, 0, "track Outline never reaches the prose fold");
      // A control that does not flip its disclosure reports failure, so the
      // pick can never claim "Outline opened" without repainting.
      trackRow.button.click = () => { clicks += 1; };
      trackRow.button.setAttribute("aria-expanded", "false");
      assert.equal(H.propertyCardCabinetToggle(track.view, "outline"), false);
      assert.equal(clicks, 2);
    } finally { unmountTrack(); }
    H.propertyCardCabinetStateResetForTests();
    // Prose-shaped Outline: the mounted control names the prose fold, so the
    // router must call the prose fold once and never click the control.
    const proseRow = cabinetRow("outline", "prose");
    const prose = cabinetView([proseRow]);
    const unmountProse = H.propertyCardCabinetRegisterMount(plugin, prose.view, "Areas/work.md", prose.stack, () => {});
    let proseClicks = 0;
    proseRow.button.click = () => { proseClicks += 1; };
    try {
      assert.equal(H.propertyCardCabinetToggle(prose.view, "outline"), true);
      assert.equal(proseCalls, 1);
      assert.equal(prosePath, "Areas/work.md");
      assert.equal(proseClicks, 0, "prose Outline never reaches the provider control");
    } finally { unmountProse(); }
  } finally {
    unregisterProse();
    H.propertyCardCabinetProvidersReleasePlugin(plugin);
    H.propertyCardCabinetStateResetForTests();
  }
});

test("role-aware fold target skips cabinet rows", () => {
  let toggled = 0;
  const unregisterDetails = H.propertyCardRegisterFoldKind({}, "area", { toggle: () => { toggled += 1; } });
  const details = new FakeElement({
    "data-card-fold": "area", "data-card-fold-role": "details",
    "data-card-fold-source": "Areas/work.md", "aria-expanded": "true",
  });
  const cabinet = cabinetRow("areas").button;
  const { view, root } = cabinetView([cabinetRow("areas")], details);
  root.querySelectorAll = (selector) => selector === "[data-card-fold]" ? [cabinet, details] : [];
  assert.equal(H.propertyCardFoldTarget(view).element, details);
  assert.equal(H.propertyCardToggleDetails(view), true);
  assert.equal(toggled, 1);
  unregisterDetails();
});
