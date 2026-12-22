// Unit tests for bob-cli-10y.4 (plugin-card-nav-and-cards):
// Category Card ! / Alt+F / summary Enter, physical KeyF/KeyM vs f/m
// hotkeys, api.bank v3, Month firstFlagged, Queue flag chips, b-footer
// staged hint, Ctrl+Shift+M |⚑ rewrite, and refreshTaskFreshness Alt+F
// delegation.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, TestNotice } = require("./ledger-tools-harness.cjs");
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
    bankFlagOpenModal(editor, view, options) {
      this.opens.push({ editor, view, options });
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

test("Category Card summary Enter and Alt+F open the Flag Card and close summary when staged", async () => {
  const stagedEnter = makeCard({
    staged: 2,
    summary: { line1: "Bank filing complete" },
  });
  await stagedEnter.modal.onKeyDown(event("Enter"));
  assert.equal(stagedEnter.plugin.opens.length, 1);
  assert.equal(stagedEnter.modal.closed, true);

  const stagedAltF = makeCard({
    staged: 2,
    summary: { line1: "Bank filing complete" },
  });
  await stagedAltF.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(stagedAltF.plugin.opens.length, 1);
  assert.equal(stagedAltF.modal.closed, true);

  const empty = makeCard({
    staged: 0,
    summary: { line1: "Bank filing complete" },
  });
  await empty.modal.onKeyDown(event("Enter"));
  await empty.modal.onKeyDown(event("ƒ", { code: "KeyF", altKey: true }));
  assert.equal(empty.plugin.opens.length, 0);
  assert.equal(empty.modal.closed, false);
});

test("Category Card header and summary paint staged mark chips without duplicating ⚑ N marked", () => {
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

  const pill = h.bankFlagStagingPillModel([
    { path: "bank/2026-12.md", line: 6, cents: -479, payee: "Corner Cafe", bankId: "aaaa1111" },
    { path: "bank/2026-12.md", line: 7, cents: -479, payee: "Bakery", bankId: "bbbb2222" },
  ]);
  assert.equal(pill.summaryText, "⚑ 2 marked · $9.58 out (1 month)");
  const realSummaryPlugin = makeFlagPlugin(2);
  realSummaryPlugin.staged = { count: pill.count, text: pill.summaryText };
  const realCard = makeCard({ plugin: realSummaryPlugin, staged: 2, summary: { line1: "Bank filing complete" } });
  const realPaint = paintDoc();
  realCard.modal.paintSummary(realPaint.root, realPaint.doc);
  assert.equal(realPaint.root.textContent.match(/⚑ 2 marked/g).length, 1);
  assert.match(realPaint.root.textContent, /⚑ 2 marked · \$9\.58 out \(1 month\)/);
});

test("Category Card openCardFlagModal forwards fallbackContext and Flag Card close refreshes Category Card", () => {
  const monthPath = "bank/2026-12.md";
  const initialSource = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Corner Cafe ^bank-aaaa1111",
    "- [ ] $8.00 Market ^bank-bbbb2222",
  ].join("\n");
  const updatedSource = [
    "---",
    "month: 2026-12",
    "---",
    "",
    "## Wed Dec 16",
    "- [ ] $4.79 Corner Cafe [[cash#^flag-12345678|⚑]] ^bank-aaaa1111",
    "- [ ] $8.00 Market ^bank-bbbb2222",
  ].join("\n");
  const editor = new TransactionEditor(initialSource, { line: 0, ch: 0 });
  const files = {
    [monthPath]: initialSource,
    "bank.md": "---\nparent: \"[[cash]]\"\n---\n",
    "cash.md": "---\ntype: [[area]]\n---\n",
  };
  const app = {
    vault: {
      getAbstractFileByPath: (p) => (files[p] !== undefined ? { path: p, basename: p.replace(/^.*\//, "").replace(/\.md$/, "") } : null),
      getMarkdownFiles: () => Object.keys(files).map((p) => ({ path: p, basename: p.replace(/^.*\//, "").replace(/\.md$/, "") })),
    },
    workspace: {
      getActiveFile: () => ({ path: monthPath }),
      getActiveViewOfType: () => ({ editor, file: { path: monthPath } }),
      getLeavesOfType: () => [],
      on: () => ({}),
    },
    metadataCache: { getFileCache: () => null },
    plugins: { plugins: {} },
  };
  const plugin = new LedgerToolsPlugin(app);
  plugin.applyMarkGateClass = () => {};
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.setupBankData();
  plugin.setupBankActions();
  plugin.setupBankMarks();
  plugin.setupBankFlagging();

  const view = { editor, file: { path: monthPath } };
  const context = plugin.bankCategoryContextAt(editor, view, 6);
  assert.ok(context);
  let catPaints = 0;
  let painted = null;
  const catModal = new h.BankCategoryCardModal(app, {
    plugin,
    mode: "close",
    categories: CATEGORIES,
    context,
  });
  catModal.editor = editor;
  catModal.view = view;
  const paintCard = catModal.paint;
  catModal.paint = () => {
    catPaints += 1;
    painted = paintDoc().root;
    catModal.contentEl = painted;
    paintCard.call(catModal);
  };
  plugin.bankCategoryModal = catModal;

  // Empty basket + cursor on line 0 (heading/frontmatter) -> fallbackContext still targets row 6!
  assert.equal(plugin.bankFlagBasket.count(), 0);
  assert.equal(catModal.openCardFlagModal(), true);
  assert.ok(plugin.bankFlagModal);
  assert.equal(plugin.bankFlagModal.rows.length, 1);
  assert.equal(plugin.bankFlagModal.rows[0].payee, "Corner Cafe");
  assert.equal(plugin.bankFlagModal.rows[0].bankId, "aaaa1111");

  // Simulate post-flag editor update, then close Flag Card -> Category Card refreshes & repaints.
  editor.content = updatedSource;
  plugin.bankFlagModal.close();
  assert.equal(plugin.bankFlagModal, null);
  assert.equal(catPaints, 1);
  assert.equal(catModal.context.capture.lineText, "- [ ] $4.79 Corner Cafe [[cash#^flag-12345678|⚑]] ^bank-aaaa1111");
  assert.equal(catModal.context.token.flagLinks.length, 1);
  assert.match(painted.textContent, /⚑ flagged/);

  plugin.teardownBankFlagging();
  plugin.teardownBankActions();
});

// Open a real Category Card on `row` and return the chips it paints.
function renderedChips(row, { cached = null, report = null, basketRow = null } = {}) {
  const monthPath = "bank/2026-12.md";
  const other = "- [ ] $8.00 Market [[cash#^flag-0000000f|⚑]] ^bank-bbbb2222";
  const editor = new TransactionEditor(
    ["---", "month: 2026-12", "---", "", "## Wed Dec 16", row, other].join("\n"),
    { line: 5, ch: 0 },
  );
  const view = { editor, file: { path: monthPath } };
  const app = {
    vault: { getAbstractFileByPath: () => null, getMarkdownFiles: () => [] },
    workspace: { getActiveFile: () => view.file, getActiveViewOfType: () => view, getLeavesOfType: () => [], on: () => ({}) },
    metadataCache: { getFileCache: () => null },
    plugins: { plugins: {} },
  };
  const plugin = new LedgerToolsPlugin(app);
  plugin.setupBankFlagging();
  plugin.bankCategoryCachedReport = () => cached;
  if (basketRow) plugin.bankFlagToggleFromContext(plugin.bankCategoryContextAt(editor, view, basketRow));
  const modal = new h.BankCategoryCardModal(app, {
    plugin, mode: "close", categories: CATEGORIES, context: plugin.bankCategoryContextAt(editor, view, 6),
  });
  const { root } = paintDoc();
  modal.contentEl = root;
  if (report) modal.setReport(report);
  else modal.paint();
  const chips = [];
  const visit = (node) => {
    if (node.className === "bob-bank-category-chip") chips.push(node.textContent);
    node.children.forEach(visit);
  };
  visit(root);
  plugin.teardownBankFlagging();
  return chips;
}

test("Category Card paints ⚑ flagged from the row itself, whatever the report says", () => {
  const ROW = "- [ ] $4.79 Corner Cafe";
  const ID = "^bank-aaaa1111";
  const link = (id) => `[[cash#^flag-${id}|⚑]]`;
  const reportWith = (statuses, extra = {}) => ({
    categories: CATEGORIES,
    days: [{ path: "bank/2026-12.md", date: "2026-12-16", rows: [{
      id: "aaaa1111", line: 6, cents: -479, payee: "Corner Cafe",
      flag_tasks: Object.entries(statuses).map(([id, status]) => ({
        target: "cash", path: "cash.md", id: `flag-${id}`, status, title: "",
      })),
      ...extra,
    }] }],
  });
  const FLAGGED = ["⚑ flagged"];

  // An already fresh editor, before any report.
  assert.deepEqual(renderedChips(`${ROW} ${link("00000001")} ${ID}`), FLAGGED);
  // A stale report, cached or arriving late, knows nothing of the new link.
  const stale = reportWith({}, { flagged: false });
  assert.deepEqual(renderedChips(`${ROW} ${link("00000001")} ${ID}`, { cached: stale, report: stale }), FLAGGED);
  // A stale report also cannot flag a row whose link is gone.
  const old = reportWith({ "00000001": "open" }, { flagged: true });
  assert.deepEqual(renderedChips(`${ROW} ${ID}`, { cached: old, report: old }), []);

  const pair = `${ROW} ${link("00000001")} ${link("00000002")} ${ID}`;
  for (const [second, expected] of [["open", FLAGGED], ["missing", FLAGGED], ["cancelled", []], ["done", []]]) {
    const report = reportWith({ "00000001": "done", "00000002": second });
    assert.deepEqual(renderedChips(pair, { cached: report }), expected, `cached done + ${second}`);
    assert.deepEqual(renderedChips(pair, { report }), expected, `reported done + ${second}`);
  }

  // Bare marks stay flagged next to a closed inquiry.
  const closed = reportWith({ "00000001": "done" });
  assert.deepEqual(renderedChips(`${ROW} ⚑ ${ID}`, { report: closed }), FLAGGED);
  assert.deepEqual(renderedChips(`${ROW} ${link("00000001")} !! ${ID}`, { report: closed }), FLAGGED);

  // Marking or flagging some other row leaves this one alone.
  assert.deepEqual(renderedChips(`${ROW} ${ID}`, { basketRow: 7, report: stale }), ["⚑ staged"]);

  // Typed rows match the report by path and line.
  const typed = reportWith({ "00000001": "done" }, { id: null });
  assert.deepEqual(renderedChips(`${ROW} ${link("00000001")}`, { report: typed }), []);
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

test("refreshTaskFreshness falls through when claimRowFlag returns false or throws and ignores bank v2", async () => {
  notices.length = 0;
  const editor = new TransactionEditor("Plain prose line", { line: 0, ch: 2 });
  const freshness = { version: 5, keepLine: (line) => line };
  const refused = makeNavPlugin(editor, {
    filePath: "Area.md",
    plugins: {
      "bob-ledger-tools": {
        api: { bank: { version: 3, claimRowFlag: () => false }, freshness },
      },
    },
  });
  assert.equal(await refused.plugin.refreshTaskFreshness(editor), false);
  assert.equal(notices.at(-1), "Cursor is not on a task or Task Link");

  notices.length = 0;
  const threw = makeNavPlugin(editor, {
    filePath: "Area.md",
    plugins: {
      "bob-ledger-tools": {
        api: {
          bank: { version: 3, claimRowFlag: () => { throw new Error("boom"); } },
          freshness,
        },
      },
    },
  });
  assert.equal(await threw.plugin.refreshTaskFreshness(editor), false);
  assert.equal(notices.at(-1), "Cursor is not on a task or Task Link");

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

test("bank.claimRowFlag scopes Alt+F delegation strictly to bank/YYYY-MM.md and staged bank.md", async () => {
  const files = {
    "Area.md": "# Area\nPlain prose line\n",
    "bank.md": "---\nparent: \"[[cash]]\"\n---\n# Bank\n",
    "bank/2026-12.md": "---\nmonth: 2026-12\n---\n\n## Wed Dec 16\n- [ ] $4.79 Cafe ^bank-aaaa1111\n",
    "cash.md": "---\ntype: [[area]]\n---\n",
  };
  let activeFilePath = "Area.md";
  let activeEditor = new TransactionEditor(files["Area.md"], { line: 1, ch: 0 });
  const app = {
    vault: {
      getAbstractFileByPath: (p) => (files[p] !== undefined ? { path: p, basename: p.replace(/^.*\//, "").replace(/\.md$/, "") } : null),
      getMarkdownFiles: () => Object.keys(files).map((p) => ({ path: p, basename: p.replace(/^.*\//, "").replace(/\.md$/, "") })),
    },
    workspace: {
      getActiveFile: () => ({ path: activeFilePath }),
      getActiveViewOfType: () => ({ editor: activeEditor, file: { path: activeFilePath } }),
      getLeavesOfType: () => [],
      on: () => ({}),
    },
    metadataCache: { getFileCache: () => null },
    plugins: { plugins: {} },
  };
  const ledger = new LedgerToolsPlugin(app);
  ledger.applyMarkGateClass = () => {};
  ledger.registerMarkGatePopoutSync = () => {};
  ledger.setupBankData();
  ledger.setupBankActions();
  ledger.setupBankMarks();
  ledger.setupBankFlagging();

  const bankApi = ledger.bankApi();
  const freshness = { version: 5, keepLine: (line) => line };
  const areaNav = makeNavPlugin(activeEditor, {
    filePath: "Area.md",
    plugins: { "bob-ledger-tools": { api: { bank: bankApi, freshness } } },
  });

  // 1. Non-bank note with empty basket: claimRowFlag returns false quietly; nav falls through.
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(bankApi.claimRowFlag(activeEditor, { editor: activeEditor, file: { path: "Area.md" } }), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(await areaNav.plugin.refreshTaskFreshness(activeEditor), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(notices.at(-1), "Cursor is not on a task or Task Link");

  // 2. Non-bank note with NON-EMPTY basket: still returns false quietly and falls through!
  const rowToken = h.bankTokenizeSource("bank/2026-12.md", files["bank/2026-12.md"]).rows[0];
  ledger.bankFlagBasket.toggle(h.bankFlagEntryFromToken(rowToken, { path: "bank/2026-12.md" }));
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(bankApi.claimRowFlag(activeEditor, { editor: activeEditor, file: { path: "Area.md" } }), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(await areaNav.plugin.refreshTaskFreshness(activeEditor), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(notices.at(-1), "Cursor is not on a task or Task Link");

  // 3. bank.md with staged marks > 0 -> opens Flag Card and returns true.
  activeFilePath = "bank.md";
  activeEditor = new TransactionEditor(files["bank.md"], { line: 3, ch: 0 });
  const hubNav = makeNavPlugin(activeEditor, {
    filePath: "bank.md",
    plugins: { "bob-ledger-tools": { api: { bank: bankApi, freshness } } },
  });
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(await hubNav.plugin.refreshTaskFreshness(activeEditor), true);
  assert.ok(ledger.bankFlagModal);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(notices.length, 0);
  ledger.bankFlagModal.close();

  // 4. bank.md with 0 staged marks -> returns false quietly and falls through.
  ledger.bankFlagBasket.clear();
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(bankApi.claimRowFlag(activeEditor, { editor: activeEditor, file: { path: "bank.md" } }), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(await hubNav.plugin.refreshTaskFreshness(activeEditor), false);
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(notices.at(-1), "Cursor is not on a task or Task Link");

  // 5. bank/2026-12.md on a non-row line with empty basket -> emits bank notice and returns true (no double notice).
  activeFilePath = "bank/2026-12.md";
  activeEditor = new TransactionEditor(files["bank/2026-12.md"], { line: 4, ch: 0 });
  const monthEmptyNav = makeNavPlugin(activeEditor, {
    filePath: "bank/2026-12.md",
    plugins: { "bob-ledger-tools": { api: { bank: bankApi, freshness } } },
  });
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(await monthEmptyNav.plugin.refreshTaskFreshness(activeEditor), true);
  assert.equal(ledger.bankFlagModal, null);
  assert.deepEqual(TestNotice.messages, ["Bank: put the cursor on a bank row first"]);
  assert.equal(notices.length, 0);

  // 6. bank/2026-12.md on a bank row WITHOUT freshness API -> opens Flag Card and returns true.
  activeEditor = new TransactionEditor(files["bank/2026-12.md"], { line: 5, ch: 2 });
  const monthRowNav = makeNavPlugin(activeEditor, {
    filePath: "bank/2026-12.md",
    plugins: { "bob-ledger-tools": { api: { bank: bankApi } } },
  });
  TestNotice.messages.length = 0;
  notices.length = 0;
  assert.equal(await monthRowNav.plugin.refreshTaskFreshness(activeEditor), true);
  assert.ok(ledger.bankFlagModal);
  assert.equal(ledger.bankFlagModal.rows[0].payee, "Cafe");
  assert.equal(TestNotice.messages.length, 0);
  assert.equal(notices.length, 0);
  ledger.bankFlagModal.close();

  ledger.teardownBankFlagging();
  ledger.teardownBankActions();
});
