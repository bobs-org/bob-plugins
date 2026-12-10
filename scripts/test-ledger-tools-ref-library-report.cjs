const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { LedgerToolsPlugin, makeFreshnessApp } = require("./ledger-tools-harness.cjs");

const {
  REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS,
  REF_LIBRARY_REPORT_FRESH_MS,
  REF_LIBRARY_REPORT_OPEN_REFRESH_MS,
  REF_LIBRARY_REPORT_TIMEOUT_MS,
  REF_LIBRARY_REPORT_MAX_BUFFER,
  REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS,
  REF_LIBRARY_DETAIL_FRESH_MS,
  refLibraryReportArgs,
  refLibraryReportDecode,
  refLibraryReportNormalizeBook,
  refLibraryDetailArgs,
  refLibraryDetailDecode,
} = LedgerToolsPlugin.helpers;

const FIXTURE_PATH = path.join(__dirname, "../plugins/bob-ledger-tools/scripts/fixtures/ref-library-report/list.json");
const FIXTURE_TEXT = fs.readFileSync(FIXTURE_PATH, "utf8");
const FIXTURE = JSON.parse(FIXTURE_TEXT);
const FAKE_BOB = path.join(__dirname, "fixtures/fake-bob.cjs");

class FakeTimers {
  constructor() {
    this.now = 0;
    this.nextId = 1;
    this.tasks = new Map();
  }

  setTimeout(callback, delay) {
    const id = this.nextId++;
    this.tasks.set(id, { id, callback, due: this.now + delay });
    return id;
  }

  clearTimeout(id) { this.tasks.delete(id); }

  tick(milliseconds) {
    const target = this.now + milliseconds;
    for (;;) {
      const next = [...this.tasks.values()]
        .filter((task) => task.due <= target)
        .sort((left, right) => left.due - right.due || left.id - right.id)[0];
      if (!next) break;
      this.now = next.due;
      this.tasks.delete(next.id);
      next.callback();
    }
    this.now = target;
  }
}

function eventSource() {
  const handlers = new Map();
  return {
    on(event, callback) {
      const ref = { event, callback };
      const list = handlers.get(event) || [];
      list.push(ref);
      handlers.set(event, list);
      return ref;
    },
    offref(ref) {
      const list = handlers.get(ref.event) || [];
      handlers.set(ref.event, list.filter((item) => item !== ref));
    },
    emit(event, ...args) {
      for (const ref of [...(handlers.get(event) || [])]) ref.callback(...args);
    },
    count(event) { return (handlers.get(event) || []).length; },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

async function flushMicrotasks() {
  for (let index = 0; index < 16; index += 1) await Promise.resolve();
}

function decoded(text = FIXTURE_TEXT) {
  return refLibraryReportDecode(text, "");
}

function chapter(blockId, title, mark, statusName, locator = null, length = null) {
  return {
    block_id: blockId,
    title,
    link: `[[books/sleep#^${blockId}]]`,
    locator,
    length,
    status_symbol: mark,
    status_name: statusName,
  };
}

function sampleBook(overrides = {}) {
  return {
    project: "books/sleep.md",
    chapters: {
      total: 2,
      read: 1,
      skipped: 0,
      current: chapter("ch-02", "2. The Unfamiliar", "?", "Unknown"),
      rows: [
        chapter("ch-01", "1. Begin", "x", "Done", { kind: "pdf_page", value: 3 }, { kind: "pages", value: 11 }),
        chapter("ch-02", "2. The Unfamiliar", "?", "Unknown", { kind: "audio_ms", value: 8500 }, { kind: "minutes", value: 7 }),
      ],
      ...overrides,
    },
  };
}

function makePlugin() {
  const app = makeFreshnessApp({ tasks: [] });
  const vault = eventSource();
  const metadata = eventSource();
  const workspace = eventSource();
  app.vault = { adapter: { basePath: "/fixture-vault" }, on: vault.on.bind(vault), offref: vault.offref.bind(vault) };
  app.metadataCache = { on: metadata.on.bind(metadata), offref: metadata.offref.bind(metadata) };
  app.workspace = { on: workspace.on.bind(workspace), offref: workspace.offref.bind(workspace) };
  const plugin = new LedgerToolsPlugin(app, {});
  const timers = new FakeTimers();
  plugin.refLibraryReportTimers = timers;
  plugin.refLibraryReportClock = () => timers.now;
  plugin.registerEvent = () => {};
  plugin.apiStatsBobPath = () => ({ path: FAKE_BOB, source: "test" });
  plugin.statsVaultBasePath = () => "/fixture-vault";
  return { plugin, app, timers, vault, metadata, workspace };
}

test("fixed full-library argv and versioned decoder cover every fixture row", () => {
  assert.deepEqual(refLibraryReportArgs(), ["ref", "list", "-A", "-R", "all", "-f", "json"]);
  assert.equal(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS, 1500);
  assert.equal(REF_LIBRARY_REPORT_FRESH_MS, 60_000);
  assert.equal(REF_LIBRARY_REPORT_OPEN_REFRESH_MS, 300_000);
  assert.equal(REF_LIBRARY_REPORT_TIMEOUT_MS, 20_000);
  assert.equal(REF_LIBRARY_REPORT_MAX_BUFFER, 32 * 1024 * 1024);

  const result = decoded();
  assert.equal(result.ok, true);
  const report = result.report;
  assert.equal(report.generated_at, FIXTURE.generated_at);
  assert.equal(report.coverage.ref_dir, "ref");
  assert.equal(report.rowsByPath.size, FIXTURE.refs.length);
  for (const fixtureRow of FIXTURE.refs) {
    const row = report.rowsByPath.get(fixtureRow.path);
    assert.ok(row, `decoded ${fixtureRow.path}`);
    assert.equal(row.path, fixtureRow.path);
    assert.equal(row.title, fixtureRow.title);
  }

  const finished = report.rowsByPath.get("ref/blogs/finished-blog.md");
  assert.equal(finished.task.path, "daily/2026-11-26.md");
  assert.equal(finished.annotation_count, 5);
  assert.equal(finished.identity.doi, "10.5555/example");
  assert.equal(Object.isFrozen(report), true);
  assert.equal(Object.isFrozen(report.rowsByPath), true);
  assert.equal(Object.isFrozen(finished), true);
  assert.throws(() => report.rowsByPath.set("x", {}), /immutable/);

  const partial = report.rowsByPath.get("ref/chat/partial-report.md");
  assert.equal(partial.annotation_count, null, "missing counts stay absent, not zero");
  assert.equal(partial.blocked, null, "missing flags stay absent, not false");
  assert.equal(partial.blocked_by, null, "missing collections stay absent, not empty");
  assert.equal(partial.task, null);
  assert.equal(refLibraryReportDecode("not json", "bad output").code, "bad-json");
  assert.equal(refLibraryReportDecode("[]", "").code, "bad-shape");
  assert.equal(refLibraryReportDecode(JSON.stringify({ ...FIXTURE, schema_version: 2 }), "").code, "schema-mismatch");
  assert.equal(refLibraryReportDecode(JSON.stringify({ ...FIXTURE, refs: [{ title: "no path" }] }), "").code, "bad-shape");
});

test("book rollups preserve missing, invalid, summary, zero, and detailed states", () => {
  const pathKey = FIXTURE.refs[0].path;
  const missing = decoded().report.rowsByPath.get(pathKey);
  assert.equal(missing.book_status, "missing");
  assert.equal(missing.book, null);

  const payload = JSON.parse(FIXTURE_TEXT);
  payload.refs = [{ ...payload.refs[0], book: sampleBook() }];
  const parsed = decoded(JSON.stringify(payload));
  assert.equal(parsed.ok, true);
  const book = parsed.report.rowsByPath.get(pathKey).book;
  assert.equal(parsed.report.rowsByPath.get(pathKey).book_status, "valid");
  assert.equal(book.chapters.read, 1);
  assert.equal(book.chapters.current.status_symbol, "?", "unknown marks remain displayable");
  assert.equal(book.chapters.rows[1].locator.kind, "audio_ms");
  assert.equal(Object.isFrozen(book.chapters.rows[0]), true);
  const readyMark = sampleBook();
  readyMark.chapters.rows[0] = chapter("ch-01", "1. Begin", " ", "Ready");
  assert.equal(refLibraryReportNormalizeBook(readyMark).book.chapters.rows[0].status_symbol, " ");

  const summary = sampleBook();
  delete summary.chapters.rows;
  assert.deepEqual(refLibraryReportNormalizeBook(summary).book.chapters.rows, null);
  const zero = refLibraryReportNormalizeBook({
    project: "books/empty.md",
    chapters: { total: 0, read: 0, skipped: 0, current: null },
  });
  assert.equal(zero.state, "valid");
  assert.equal(zero.book.chapters.total, 0);
  assert.equal(zero.book.chapters.rows, null);

  const badBooks = [
    { ...sampleBook(), chapters: { ...sampleBook().chapters, total: 1.5 } },
    { ...sampleBook(), chapters: { ...sampleBook().chapters, read: 2, skipped: 1 } },
    { ...sampleBook(), chapters: { ...sampleBook().chapters, rows: [chapter("same", "One", " ", "Ready"), chapter("same", "Two", "?", "Unknown")] } },
    { ...sampleBook(), chapters: { ...sampleBook().chapters, rows: [chapter("ch-01", "One", "x", "Done", { kind: "future", value: 1 }, null), sampleBook().chapters.rows[1]] } },
    { ...sampleBook(), chapters: { ...sampleBook().chapters, rows: [chapter("ch-01", "One", "x", "Done", null, { kind: "hours", value: 2 }), sampleBook().chapters.rows[1]] } },
    { project: "../outside.md", chapters: sampleBook().chapters },
  ];
  for (const badBook of badBooks) {
    const raw = { ...FIXTURE.refs[0], book: badBook };
    const result = refLibraryReportDecode(JSON.stringify({ ...FIXTURE, refs: [raw] }), "");
    assert.equal(result.ok, true, "invalid optional book data cannot discard its reference row");
    const row = result.report.rowsByPath.get(pathKey);
    assert.ok(row);
    assert.equal(row.book_status, "invalid");
    assert.equal(row.book, null);
  }
});

test("detail argv and decoder require the exact reference row while retaining valid zero books", () => {
  const pathKey = FIXTURE.refs[0].path;
  assert.deepEqual(refLibraryDetailArgs(pathKey), ["ref", "show", pathKey, "-f", "json"]);
  assert.deepEqual(refLibraryDetailArgs(""), []);
  const raw = { ...FIXTURE.refs[0], book: {
    project: "books/empty.md",
    chapters: { total: 0, read: 0, skipped: 0, current: null },
  } };
  const result = refLibraryDetailDecode(JSON.stringify({ ...FIXTURE, refs: [raw] }), "", pathKey);
  assert.equal(result.ok, true);
  assert.equal(result.row.book_status, "valid");
  assert.equal(result.row.book.chapters.total, 0);
  assert.equal(refLibraryDetailDecode(JSON.stringify(FIXTURE), "", "ref/missing.md").code, "missing-ref");
});

test("chapter navigation resolves only one indexed owner and explicitly acquires a cold or stale index", async () => {
  const { plugin, timers } = makePlugin();
  const pathKey = FIXTURE.refs[0].path;
  const bookRow = { ...FIXTURE.refs[0], book: sampleBook() };
  const oneOwner = decoded(JSON.stringify({ ...FIXTURE, refs: [bookRow] })).report;
  plugin.refLibraryReportSnapshot = oneOwner;
  plugin.refLibraryReportReceivedAt = timers.now;
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/sleep.md").path, pathKey);
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/other.md"), null);

  const ambiguous = decoded(JSON.stringify({ ...FIXTURE, refs: [
    bookRow,
    { ...FIXTURE.refs[1], book: { ...sampleBook(), project: "books/sleep.md" } },
  ] })).report;
  plugin.refLibraryReportSnapshot = ambiguous;
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/sleep.md"), null,
    "two valid reference rows cannot claim the same book project");

  plugin.refLibraryReportSnapshot = null;
  plugin.refLibraryReportReceivedAt = null;
  let spawns = 0;
  plugin.refLibraryReportSpawn = async () => {
    spawns += 1;
    return { ok: true, report: oneOwner };
  };
  const acquired = await plugin.apiRefLibraryReportRequest();
  assert.equal(spawns, 1, "explicit navigation acquires a cold index");
  assert.equal(acquired.stale, false);
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/sleep.md").path, pathKey);

  await plugin.apiRefLibraryReportRequest();
  assert.equal(spawns, 1, "a fresh index does not spawn again");
  timers.tick(REF_LIBRARY_REPORT_FRESH_MS + 1);
  await plugin.apiRefLibraryReportRequest();
  assert.equal(spawns, 2, "explicit navigation refreshes a stale index");
  assert.equal(plugin.refLibraryReportState().stale, false);
  plugin.teardownRefLibraryReport();
});

test("the shared spawn helper invokes fake-bob with the fixed argv and standard limits", async () => {
  const { plugin } = makePlugin();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ref-library-report-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  const priorStdout = process.env.FAKE_BOB_STDOUT;
  const priorLog = process.env.FAKE_BOB_LOG_FILE;
  process.env.FAKE_BOB_STDOUT = JSON.stringify(FIXTURE);
  process.env.FAKE_BOB_LOG_FILE = logPath;
  try {
    const result = await plugin.refLibraryReportSpawn();
    assert.equal(result.ok, true);
    assert.equal(result.report.rowsByPath.size, FIXTURE.refs.length);
    const detail = await plugin.refLibraryDetailSpawn(FIXTURE.refs[0].path);
    assert.equal(detail.ok, true);
    const calls = fs.readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const call = calls[0];
    assert.deepEqual(call.argv, refLibraryReportArgs());
    assert.deepEqual(calls[1].argv, refLibraryDetailArgs(FIXTURE.refs[0].path));
  } finally {
    if (priorStdout === undefined) delete process.env.FAKE_BOB_STDOUT;
    else process.env.FAKE_BOB_STDOUT = priorStdout;
    if (priorLog === undefined) delete process.env.FAKE_BOB_LOG_FILE;
    else process.env.FAKE_BOB_LOG_FILE = priorLog;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("book detail subscriptions coalesce visible work, refresh project changes, and ignore late unload results", async () => {
  const { plugin, timers, metadata } = makePlugin();
  const pathKey = FIXTURE.refs[0].path;
  const summaryBook = sampleBook();
  delete summaryBook.chapters.rows;
  const indexPayload = { ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: summaryBook }] };
  const indexReport = decoded(JSON.stringify(indexPayload)).report;
  plugin.refLibraryReportSnapshot = indexReport;
  plugin.refLibraryReportReceivedAt = timers.now;

  const detailPayload = { ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: sampleBook() }] };
  const detailRow = refLibraryDetailDecode(JSON.stringify(detailPayload), "", pathKey).row;
  const first = deferred();
  let detailSpawns = 0;
  plugin.refLibraryDetailSpawn = (path) => {
    assert.equal(path, pathKey);
    detailSpawns += 1;
    return detailSpawns === 1 ? first.promise : refreshed.promise;
  };
  const updatedBook = sampleBook({
    read: 2,
    current: null,
    rows: [
      chapter("ch-01", "1. Begin", "x", "Done", { kind: "pdf_page", value: 3 }, { kind: "pages", value: 11 }),
      chapter("ch-02", "2. The Unfamiliar", "x", "Done", { kind: "audio_ms", value: 8500 }, { kind: "minutes", value: 7 }),
    ],
  });
  const updatedSummary = { ...updatedBook, chapters: { ...updatedBook.chapters } };
  delete updatedSummary.chapters.rows;
  const updatedIndex = decoded(JSON.stringify({ ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: updatedSummary }] })).report;
  const updatedDetailRow = refLibraryDetailDecode(
    JSON.stringify({ ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: updatedBook }] }),
    "",
    pathKey,
  ).row;
  const refreshed = deferred();
  let indexSpawns = 0;
  plugin.refLibraryReportSpawn = async () => {
    indexSpawns += 1;
    return { ok: true, report: updatedIndex };
  };

  const firstStates = [];
  const secondStates = [];
  const unsubscribe = plugin.apiRefLibraryDetailSubscribe((state) => firstStates.push(state), { path: pathKey });
  const joined = plugin.apiRefLibraryDetailRequest(pathKey);
  const unsubscribeSecond = plugin.apiRefLibraryDetailSubscribe((state) => secondStates.push(state), { path: pathKey });
  await flushMicrotasks();
  assert.equal(detailSpawns, 1, "same visible reference shares one ref show process");
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).status, "loading");
  assert.equal(REF_LIBRARY_DETAIL_FRESH_MS, 60_000);
  assert.equal(REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS, 1500);
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/sleep.md").path, pathKey);

  first.resolve({ ok: true, row: detailRow });
  const ready = await joined;
  await flushMicrotasks();
  assert.equal(ready.status, "ready");
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).book.chapters.rows.length, 2);
  await plugin.apiRefLibraryDetailRequest(pathKey);
  assert.equal(detailSpawns, 1, "fresh cached reads do not spawn");

  metadata.emit("changed", { path: "books/sleep.md" });
  assert.ok(plugin.refLibraryReportRevalidateTimer, "project changes refresh the shared list index");
  timers.tick(REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  assert.equal(indexSpawns, 1);
  assert.equal(detailSpawns, 2, "visible book detail refreshes with its project");
  assert.equal(plugin.apiRefLibraryReferenceForProject("books/sleep.md").row.book.chapters.read, 2);
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).book.chapters.read, 1, "the cached detail remains last-good until refresh settles");
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).stale, true);
  refreshed.resolve({ ok: true, row: updatedDetailRow });
  await flushMicrotasks();
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).book.chapters.read, 2, "the visible chapter detail refreshes against its updated index row");

  const late = deferred();
  plugin.refLibraryDetailSpawn = () => late.promise;
  const pending = plugin.apiRefLibraryDetailRequest(pathKey, { force: true });
  await flushMicrotasks();
  const beforeLateResponse = firstStates.length;
  plugin.teardownRefLibraryReport();
  late.resolve({ ok: true, row: detailRow });
  await pending;
  await flushMicrotasks();
  assert.equal(firstStates.length, beforeLateResponse, "unmounted detail cannot notify after teardown");
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).status, "missing");
  unsubscribeSecond();
  unsubscribe();
});

test("a late detail reply cannot attach to a book after its project is renamed", async () => {
  const { plugin, timers, vault } = makePlugin();
  const pathKey = FIXTURE.refs[0].path;
  const summaryBook = sampleBook();
  delete summaryBook.chapters.rows;
  const initial = decoded(JSON.stringify({ ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: summaryBook }] })).report;
  plugin.refLibraryReportSnapshot = initial;
  plugin.refLibraryReportReceivedAt = timers.now;
  const oldDetail = refLibraryDetailDecode(
    JSON.stringify({ ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: sampleBook() }] }),
    "",
    pathKey,
  ).row;
  const newSummary = { ...summaryBook, project: "books/sleep-renamed.md" };
  const renamedIndex = decoded(JSON.stringify({ ...FIXTURE, refs: [{ ...FIXTURE.refs[0], book: newSummary }] })).report;
  const late = deferred();
  plugin.refLibraryDetailSpawn = () => late.promise;
  plugin.refLibraryReportSpawn = async () => ({ ok: true, report: renamedIndex });
  const states = [];
  const unsubscribe = plugin.apiRefLibraryDetailSubscribe((state) => states.push(state), { path: pathKey });
  await flushMicrotasks();

  vault.emit("rename", { path: "books/sleep-renamed.md" }, "books/sleep.md");
  timers.tick(REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  late.resolve({ ok: true, row: oldDetail });
  await flushMicrotasks();
  assert.equal(plugin.refLibraryReportRow(pathKey).book.project, "books/sleep-renamed.md");
  assert.equal(plugin.apiRefLibraryDetailCached(pathKey).row, null, "the old in-flight response is discarded by the generation and project checks");
  assert.ok(states.every((state) => !state.row || state.row.book.project !== "books/sleep.md"));
  unsubscribe();
  plugin.teardownRefLibraryReport();
});

test("subscriptions share one debounced snapshot and only mounted ref or residence changes refresh it", async () => {
  const { plugin, timers, vault, metadata, workspace } = makePlugin();
  let spawns = 0;
  plugin.refLibraryReportSpawn = async () => { spawns += 1; return decoded(); };
  assert.equal(metadata.count("changed"), 0);
  const states = [];
  const unsubscribe = plugin.apiRefLibrarySubscribe((state) => states.push(state), {
    path: "ref/blogs/finished-blog.md",
  });
  assert.equal(states.length, 1);
  assert.equal(states[0].snapshot, null);
  assert.equal(metadata.count("changed"), 1);
  assert.equal(vault.count("rename"), 1);
  assert.equal(vault.count("delete"), 1);
  assert.equal(workspace.count("file-open"), 1);
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS - 1);
  await flushMicrotasks();
  assert.equal(spawns, 0);
  timers.tick(1);
  await flushMicrotasks();
  assert.equal(spawns, 1);
  assert.equal(plugin.refLibraryReportRow("./ref/blogs/finished-blog.md").title, "Agentic coding strains CI");

  metadata.emit("changed", { path: "unrelated/note.md" });
  vault.emit("rename", { path: "unrelated/new.md" }, "unrelated/old.md");
  workspace.emit("file-open", { path: "unrelated/note.md" });
  assert.equal(plugin.refLibraryReportRevalidateTimer, null, "unrelated events are ignored");

  metadata.emit("changed", { path: "daily/2026-11-26.md" });
  metadata.emit("changed", { path: "ref/blogs/finished-blog.md" });
  assert.notEqual(plugin.refLibraryReportRevalidateTimer, null, "mounted ref and residence events share one debounce");
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS - 1);
  await flushMicrotasks();
  assert.equal(spawns, 1);
  timers.tick(1);
  await flushMicrotasks();
  assert.equal(spawns, 2);

  vault.emit("rename", { path: "ref/blogs/finished-blog-v2.md" }, "ref/blogs/finished-blog.md");
  assert.notEqual(plugin.refLibraryReportRevalidateTimer, null, "renaming a mounted ref refreshes the index");
  unsubscribe();
  assert.equal(plugin.refLibraryReportRevalidateTimer, null, "last unsubscribe clears pending work");
  assert.equal(metadata.count("changed"), 0, "last unsubscribe releases metadata listeners");
  assert.equal(vault.count("rename"), 0);
  assert.equal(vault.count("delete"), 0);
  assert.equal(workspace.count("file-open"), 0);
  metadata.emit("changed", { path: "ref/blogs/finished-blog.md" });
  assert.equal(plugin.refLibraryReportRevalidateTimer, null, "unmounted refs cannot trigger work");
});

test("a stale snapshot reaches a new subscriber before revalidation and survives refresh failure", async () => {
  const { plugin, timers, metadata } = makePlugin();
  let spawns = 0;
  plugin.refLibraryReportSpawn = async () => {
    spawns += 1;
    return spawns === 2 ? { ok: false, code: "timeout", message: "timed out" } : decoded();
  };
  const unsubscribe = plugin.apiRefLibrarySubscribe(() => {}, { path: "ref/blogs/finished-blog.md" });
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  const lastGoodRow = plugin.refLibraryReportRow("ref/blogs/finished-blog.md");
  timers.tick(REF_LIBRARY_REPORT_FRESH_MS + 1);
  const states = [];
  const unsubscribeSecond = plugin.apiRefLibrarySubscribe((state) => states.push(state), {
    path: "ref/papers/blocked-paper.md",
  });
  assert.equal(states[0].stale, true);
  assert.strictEqual(states[0].rowsByPath.get("ref/blogs/finished-blog.md"), lastGoodRow);
  assert.equal(spawns, 1, "stale delivery precedes debounced revalidation");
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  assert.equal(spawns, 2);
  assert.strictEqual(plugin.refLibraryReportRow("ref/blogs/finished-blog.md"), lastGoodRow);
  assert.equal(plugin.refLibraryReportState().stale, true);
  assert.equal(plugin.refLibraryReportState().error.code, "timeout");
  unsubscribeSecond();
  unsubscribe();
});

test("the in-flight report allows one trailing refresh after the quiet period", async () => {
  const { plugin, timers, metadata } = makePlugin();
  const first = deferred();
  let spawns = 0;
  plugin.refLibraryReportSpawn = () => {
    spawns += 1;
    return spawns === 1 ? first.promise : Promise.resolve(decoded());
  };
  const unsubscribe = plugin.apiRefLibrarySubscribe(() => {}, { path: "ref/blogs/finished-blog.md" });
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  assert.equal(spawns, 1);
  metadata.emit("changed", { path: "ref/blogs/finished-blog.md" });
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  assert.equal(plugin.refLibraryReportTrailingReady, true);
  first.resolve(decoded());
  await flushMicrotasks();
  assert.equal(spawns, 2, "the queued trailing run starts after the current process settles");
  await flushMicrotasks();
  unsubscribe();
});

test("opening a known ref refreshes only after five minutes and unload releases a late result", async () => {
  const { plugin, timers, workspace, metadata, vault } = makePlugin();
  let spawns = 0;
  const flight = deferred();
  plugin.refLibraryReportSpawn = () => {
    spawns += 1;
    return spawns === 1 ? Promise.resolve(decoded()) : flight.promise;
  };
  const notifications = [];
  const unsubscribe = plugin.apiRefLibrarySubscribe((state) => notifications.push(state), {
    path: "ref/blogs/finished-blog.md",
  });
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  workspace.emit("file-open", { path: "ref/papers/blocked-paper.md" });
  assert.equal(plugin.refLibraryReportRevalidateTimer, null, "a fresh snapshot does not refresh on open");
  timers.tick(REF_LIBRARY_REPORT_OPEN_REFRESH_MS + 1);
  workspace.emit("file-open", { path: "unrelated/note.md" });
  assert.equal(plugin.refLibraryReportRevalidateTimer, null, "unrelated opens do not refresh");
  workspace.emit("file-open", { path: "ref/papers/blocked-paper.md" });
  timers.tick(REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  await flushMicrotasks();
  assert.equal(spawns, 2);
  const countBeforeUnload = notifications.length;
  plugin.teardownRefLibraryReport();
  assert.equal(metadata.count("changed"), 0);
  assert.equal(vault.count("rename"), 0);
  assert.equal(workspace.count("file-open"), 0);
  flight.resolve(decoded());
  await flushMicrotasks();
  assert.equal(notifications.length, countBeforeUnload, "late work cannot repaint after unload");
  assert.equal(plugin.refLibraryReportSnapshot, null);
  unsubscribe();
});
