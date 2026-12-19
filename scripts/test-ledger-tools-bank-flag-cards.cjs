// Unit tests for bob-cli-10y.4 (plugin-card-nav-and-cards):
// Category Card ! / Alt+F / summary Enter, physical KeyF/KeyM vs f/m
// hotkeys, api.bank v3, Month firstFlagged, Queue flag chips, b-footer
// staged hint, Ctrl+Shift+M |⚑ rewrite, and refreshTaskFreshness Alt+F
// delegation.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin } = require("./ledger-tools-harness.cjs");
const {
  notices,
  NavigationHotkeysPlugin,
  helpers: navHelpers,
  TransactionEditor,
} = require("./navigation-hotkeys-harness.cjs");

const h = LedgerToolsPlugin.helpers;

const CATEGORIES = [
  { key: "coffee", label: "Coffee", emoji: "☕", hotkey: "c", group: "Everyday", hidden: false },
  { key: "food", label: "Food", emoji: "🍽️", hotkey: "f", group: "Everyday", hidden: false },
  { key: "misc", label: "Misc", emoji: "📦", hotkey: "m", group: "Everyday", hidden: false },
];

function event(key, options = {}) {
  return {
    key,
    code: options.code,
    altKey: options.altKey === true,
    ctrlKey: options.ctrlKey === true,
    metaKey: options.metaKey === true,
    shiftKey: options.shiftKey === true,
    isComposing: false,
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true; this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  };
}

class PaintNode {
  constructor(tag, doc) {
    this.tagName = String(tag || "div").toUpperCase();
    this.ownerDocument = doc;
    this.children = [];
    this.className = "";
    this.attrs = {};
    this.text = "";
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return name === "class" ? this.className : (this.attrs[name] ?? null);
  }
  appendChild(node) {
    this.children.push(node);
    return node;
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this.text = String(value);
    this.children = [];
  }
}

function paintDoc() {
  const doc = {
    createElement(tag) { return new PaintNode(tag, doc); },
  };
  return { doc, root: new PaintNode("div", doc) };
}

function makeFlagPlugin(staged = 0) {
  const plugin = {
    toggles: [],
    opens: [],
    paints: 0,
    statusBar: 0,
    staged: { count: staged, text: staged > 0 ? "$4.79 out" : "" },
    bankFlagToggleFromContext(context) {
      this.toggles.push(context);
      this.staged.count += 1;
      this.staged.text = "$4.79 out";
      return { ok: true };
    },
    bankFlagOpenModal(editor, view) {
      this.opens.push({ editor, view });
      return true;
    },
    bankFlagStagedSummary() { return this.staged; },
    updateFreshnessStatusBar() { this.statusBar += 1; },
  };
  return plugin;
}

function makeCard(options = {}) {
  const plugin = options.plugin || makeFlagPlugin(options.staged || 0);
  const modal = new h.BankCategoryCardModal({}, {
    plugin,
    mode: options.mode || "close",
    categories: options.categories === undefined ? CATEGORIES : options.categories,
    context: options.context || {
      path: "bank/2026-12.md",
      cardRow: { payee: "Corner Cafe", cents: -479, category: null, line: 6, id: "aaaa1111" },
      capture: { lineText: "- [ ] $4.79 Corner Cafe ^bank-aaaa1111", bankId: "aaaa1111" },
    },
  });
  modal.highlightKey = options.highlightKey === undefined ? "coffee" : options.highlightKey;
  modal.paint = () => { plugin.paints += 1; };
  if (options.summary) modal.summary = options.summary;
  if (options.busy) modal.busy = true;
  if (options.waitingRefresh) modal.waitingRefresh = true;
  return { modal, plugin };
}

function makeNavPlugin(editor, extras = {}) {
  const file = extras.file || {
    path: extras.filePath || "bank/2026-12.md",
    basename: "2026-12",
    extension: "md",
  };
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    plugins: { plugins: extras.plugins || {} },
    vault: { getMarkdownFiles: () => [file] },
    workspace: { getLeavesOfType: () => [] },
    metadataCache: extras.metadataCache || {},
  };
  plugin.getActiveMarkdownView = () => ({ editor, file });
  return { plugin, file };
}

test("bankCategoryUiEventKey maps physical Option+F/M before Mod+ fallback", () => {
  assert.equal(h.bankCategoryUiEventKey({
    key: "ƒ", code: "KeyF", altKey: true, ctrlKey: false, metaKey: false,
  }), "Alt+F");
  assert.equal(h.bankCategoryUiEventKey({
    key: "µ", code: "KeyM", altKey: true, ctrlKey: false, metaKey: false,
  }), "Alt+M");
  assert.equal(h.bankCategoryUiEventKey({
    key: "Â", code: "KeyM", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false,
  }), "Alt+Shift+M");
  assert.equal(h.bankCategoryUiEventKey({ key: "f", code: "KeyF" }), "f");
  assert.equal(h.bankCategoryUiEventKey({ key: "m", code: "KeyM" }), "m");
  assert.equal(h.bankCategoryUiEventKey({
    key: "ƒ", code: "KeyF", altKey: true, ctrlKey: true, metaKey: false,
  }), "Mod+ƒ");
  assert.equal(h.bankCategoryUiEventKey({ key: "!" }), "!");
});

test("Category Card ! marks the row and stays so a letter still files", async () => {
  const { modal, plugin } = makeCard();
  await modal.onKeyDown(event("!"));
  assert.equal(plugin.toggles.length, 1);
  assert.equal(plugin.toggles[0].cardRow.payee, "Corner Cafe");
  assert.equal(plugin.paints, 1);
  assert.equal(plugin.statusBar, 1);
  assert.equal(modal.didInteract, false);
  assert.equal(modal.closed, false);

  const actions = [];
  modal.onChoose = async (category, kind) => actions.push({ category, kind });
  await modal.onKeyDown(event("c"));
  assert.deepEqual(actions, [{ category: "coffee", kind: "pick" }]);
});

test("Category Card Alt+F opens the Flag Card; f and m still file their hotkeys", async () => {
  const { modal, plugin } = makeCard();
  await modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(plugin.opens.length, 1);
  assert.equal(modal.didInteract, false);

  const food = makeCard();
  const foodActions = [];
  food.modal.onChoose = async (category, kind) => foodActions.push({ category, kind });
  await food.modal.onKeyDown(event("f", { code: "KeyF" }));
  assert.deepEqual(foodActions, [{ category: "food", kind: "pick" }]);
  assert.equal(food.plugin.opens.length, 0);

  const misc = makeCard();
  const miscActions = [];
  misc.modal.onChoose = async (category, kind) => miscActions.push({ category, kind });
  await misc.modal.onKeyDown(event("m", { code: "KeyM" }));
  assert.deepEqual(miscActions, [{ category: "misc", kind: "pick" }]);
});

test("Category Card mark/flag work while waitingRefresh and skip while busy", async () => {
  const waiting = makeCard({ waitingRefresh: true });
  await waiting.modal.onKeyDown(event("!"));
  await waiting.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(waiting.plugin.toggles.length, 1);
  assert.equal(waiting.plugin.opens.length, 1);

  const busy = makeCard({ busy: true });
  await busy.modal.onKeyDown(event("!"));
  await busy.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(busy.plugin.toggles.length, 0);
  assert.equal(busy.plugin.opens.length, 0);
});

test("Category Card summary Enter and Alt+F open the Flag Card when staged", async () => {
  const staged = makeCard({
    staged: 2,
    summary: { line1: "Bank filing complete" },
  });
  await staged.modal.onKeyDown(event("Enter"));
  assert.equal(staged.plugin.opens.length, 1);
  await staged.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(staged.plugin.opens.length, 2);

  const empty = makeCard({
    staged: 0,
    summary: { line1: "Bank filing complete" },
  });
  await empty.modal.onKeyDown(event("Enter"));
  await empty.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(empty.plugin.opens.length, 0);
});

test("Category Card header and summary paint staged mark chips", () => {
  const { modal } = makeCard({ staged: 2 });
  const header = paintDoc();
  modal.paintHeader(header.root, {
    header: { payee: "Corner Cafe", cents: -479, date: "Dec 16", flagged: false },
  });
  assert.match(header.root.textContent, /⚑ 2 marked/);

  const one = makeCard({ staged: 1 });
  const onePaint = paintDoc();
  one.modal.paintHeader(onePaint.root, {
    header: { payee: "Corner Cafe", cents: -479, flagged: true },
  });
  assert.match(onePaint.root.textContent, /⚑ flagged/);
  assert.match(onePaint.root.textContent, /⚑ staged/);

  const summary = paintDoc();
  modal.summary = { line1: "Bank filing complete" };
  modal.paintSummary(summary.root, summary.doc);
  assert.match(summary.root.textContent, /⚑ 2 marked/);
  assert.match(summary.root.textContent, /↵ flag · esc close/);
});

test("api.bank v3 exposes claimRowFlag, toggleRowFlagMark, and stagedFlagSummary", () => {
  const plugin = new LedgerToolsPlugin({});
  const api = plugin.bankApi();
  assert.equal(api.version, 3);
  assert.equal(typeof api.claimRowFlag, "function");
  assert.equal(typeof api.toggleRowFlagMark, "function");
  assert.equal(typeof api.stagedFlagSummary, "function");
  assert.deepEqual(api.stagedFlagSummary(), { count: 0, text: "" });
});

test("month model reads firstFlagged from navigation.flagged", () => {
  const report = {
    command: "report",
    period: { kind: "month", key: "2026-11", label: "November 2026", so_far: true },
    today: "2026-11-12",
    totals: { out_cents: 100, in_cents: 0, net_cents: -100, unclassified_out_cents: 0, unclassified_in_cents: 0, cash_out_cents: 0 },
    breakdown: [],
    days: [{ date: "2026-11-12", heading: "Thu Nov 12", path: "bank/2026-11.md", rows: [] }],
    accounts: [],
    waiting: { period: 0 },
    flagged: 1,
    navigation: { flagged: { path: "bank/2026-11.md", line: 12, date: "2026-11-12" } },
  };
  const model = h.bankCardMonthModel(report, "2026-11", {
    headingDates: new Set(["2026-11-12"]),
  });
  assert.equal(model.kind, "month");
  assert.deepEqual(model.firstFlagged, {
    path: "bank/2026-11.md",
    line: 12,
    date: "2026-11-12",
  });
  assert.equal(model.flagged, 1);

  const missing = h.bankCardMonthModel({ ...report, navigation: {} }, "2026-11", {
    headingDates: new Set(["2026-11-12"]),
  });
  assert.equal(missing.firstFlagged, null);
});

test("queue flag chips synthesize models from flag_tasks[]", () => {
  const models = h.bankFlagChipModelsFromJsonRow({
    path: "bank/2026-10.md",
    flag_tasks: [{
      target: "kelly",
      path: "kelly.md",
      id: "flag-a8c31f20",
      status: "open",
      title: "Verify charge",
    }],
  });
  assert.equal(models.length, 1);
  assert.equal(models[0].blockId, "flag-a8c31f20");
  assert.equal(models[0].status, "open");
  assert.equal(models[0].tone, "amber");
  assert.match(models[0].label, /⚑ Verify charge/);
  assert.deepEqual(h.bankFlagChipModelsFromJsonRow({ path: "bank/2026-10.md" }), []);
});

test("b Walker Footer hint names staged marks without changing idle copy", () => {
  const snapshot = {
    available: true,
    version: 1,
    generation: 4,
    scope: "waiting",
    counts: { waiting: 1, rows: 1, days: 1, waitingDays: 1, months: 1, waitingMonths: 1 },
    entries: [{
      path: "bank/2026-11.md",
      line: 20,
      date: "2026-11-13",
      label: "Thu Nov 13",
      payee: "ShopRite",
      amountText: "$42.50",
      rank: 1,
      total: 1,
      dayRank: 1,
      dayTotal: 1,
      waiting: true,
      cents: -4250,
    }],
    days: [{ date: "2026-11-13", label: "Thu Nov 13", count: 1, waiting: 1 }],
    files: {},
  };
  const located = {
    inBank: true,
    path: "bank/2026-11.md",
    date: "2026-11-13",
    line0: 19,
    entry: snapshot.entries[0],
    member: true,
  };
  const idle = h.bankWalkerFooterView(snapshot, { located });
  assert.equal(idle.hintText, "Ctrl+Enter file");
  const marked = h.bankWalkerFooterView(snapshot, {
    located,
    stagedMarks: { count: 2 },
  });
  assert.equal(marked.hintText, "⚑ 2 marked · Alt+F flag");
});

test("Ctrl+Shift+M task move rewrites bank-row |⚑ block links to the new home", () => {
  const source = "- [ ] $4.79 Amazon Reta [[kelly#^flag-a8c31f20|⚑]] ^bank-aaaa1111\n";
  const result = navHelpers.rewriteTaskMoveBlockLinks(source, {
    sourcePath: "kelly.md",
    destinationPath: "cash.md",
    currentPath: "bank/2026-12.md",
    movedBlockIds: new Set(["flag-a8c31f20"]),
  });
  assert.equal(result.changed, true);
  assert.equal(
    result.content,
    "- [ ] $4.79 Amazon Reta [[cash#^flag-a8c31f20|⚑]] ^bank-aaaa1111\n",
  );
});

test("refreshTaskFreshness Alt+F claims a bank row via api.bank v3 without freshness", async () => {
  notices.length = 0;
  const editor = new TransactionEditor("- [ ] $4.79 Cafe ^bank-aaaa1111", { line: 0, ch: 2 });
  let claimed = 0;
  const { plugin } = makeNavPlugin(editor, {
    plugins: {
      "bob-ledger-tools": {
        api: {
          bank: {
            version: 3,
            claimRowFlag: (cm, view) => {
              claimed += 1;
              assert.equal(cm, editor);
              assert.equal(view.editor, editor);
              return true;
            },
          },
        },
      },
    },
  });
  assert.equal(await plugin.refreshTaskFreshness(editor), true);
  assert.equal(claimed, 1);
  assert.equal(notices.length, 0);
});

test("refreshTaskFreshness Ctrl+Alt+F and #task skip claimRowFlag", async () => {
  notices.length = 0;
  const bankEditor = new TransactionEditor("- [ ] $4.79 Cafe ^bank-aaaa1111", { line: 0, ch: 2 });
  let claimed = 0;
  const bankApi = {
    version: 3,
    claimRowFlag: () => {
      claimed += 1;
      return true;
    },
  };
  const { plugin } = makeNavPlugin(bankEditor, {
    plugins: { "bob-ledger-tools": { api: { bank: bankApi } } },
  });
  assert.equal(await plugin.refreshTaskFreshness(bankEditor, { advance: true }), false);
  assert.equal(claimed, 0);
  assert.match(notices.at(-1), /Bob Ledger Tools api v3 required/);

  notices.length = 0;
  const taskEditor = new TransactionEditor("- [ ] #task Ship it ^a1", { line: 0, ch: 5 });
  const task = makeNavPlugin(taskEditor, {
    filePath: "Area.md",
    plugins: { "bob-ledger-tools": { api: { bank: bankApi } } },
  });
  assert.equal(await task.plugin.refreshTaskFreshness(taskEditor), false);
  assert.equal(claimed, 0);
  assert.match(notices.at(-1), /Bob Ledger Tools api v3 required/);
});

test("refreshTaskFreshness swallows a false claimRowFlag and ignores bank v2", async () => {
  notices.length = 0;
  const editor = new TransactionEditor("- [ ] $4.79 Cafe ^bank-aaaa1111", { line: 0, ch: 2 });
  const refused = makeNavPlugin(editor, {
    plugins: {
      "bob-ledger-tools": {
        api: { bank: { version: 3, claimRowFlag: () => false } },
      },
    },
  });
  assert.equal(await refused.plugin.refreshTaskFreshness(editor), false);
  assert.equal(notices.length, 0);

  notices.length = 0;
  const v2 = makeNavPlugin(editor, {
    plugins: {
      "bob-ledger-tools": {
        api: { bank: { version: 2, claimRowFlag: () => true } },
      },
    },
  });
  assert.equal(await v2.plugin.refreshTaskFreshness(editor), false);
  assert.match(notices.at(-1), /Bob Ledger Tools api v3 required/);
});
