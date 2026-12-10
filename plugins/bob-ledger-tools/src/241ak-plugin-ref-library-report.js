// One shared, read-only `bob ref list` snapshot for mounted Ref Cards.
// Identity belongs to each note; this report only patches fields Bob owns.

const REF_LIBRARY_REPORT_SCHEMA_VERSION = 1;
const REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS = 1500;
const REF_LIBRARY_REPORT_FRESH_MS = 60 * 1000;
const REF_LIBRARY_REPORT_OPEN_REFRESH_MS = 5 * 60 * 1000;
const REF_LIBRARY_REPORT_TIMEOUT_MS = BOB_SPAWN_TIMEOUT_MS;
const REF_LIBRARY_REPORT_MAX_BUFFER = BOB_SPAWN_MAX_BUFFER;
const REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS = 1500;
const REF_LIBRARY_DETAIL_FRESH_MS = 60 * 1000;

function refLibraryReportArgs() {
  return REF_LIBRARY_REPORT_ARGV.slice();
}

function refLibraryReportObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function refLibraryReportString(value) {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function refLibraryReportCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function refLibraryReportNormalizeLocator(value) {
  if (value === null || value === undefined) return null;
  if (!refLibraryReportObject(value)) return undefined;
  if (value.kind === "pdf_page" && Number.isSafeInteger(value.value) && value.value > 0) {
    return { kind: value.kind, value: value.value };
  }
  if (value.kind === "audio_ms" && Number.isSafeInteger(value.value) && value.value >= 0) {
    return { kind: value.kind, value: value.value };
  }
  if (value.kind === "authored" && typeof value.value === "string") {
    return { kind: value.kind, value: value.value };
  }
  return undefined;
}

function refLibraryReportNormalizeLength(value) {
  if (value === null || value === undefined) return null;
  if (!refLibraryReportObject(value) || !Number.isSafeInteger(value.value) || value.value < 0) {
    return undefined;
  }
  if (value.kind !== "minutes" && value.kind !== "pages") return undefined;
  return { kind: value.kind, value: value.value };
}

function refLibraryReportNormalizeChapter(value) {
  if (!refLibraryReportObject(value)) return null;
  const blockId = refLibraryReportBlockId(value.block_id);
  const title = refLibraryReportString(value.title);
  const link = refLibraryReportString(value.link);
  const statusName = refLibraryReportString(value.status_name);
  const statusSymbol = typeof value.status_symbol === "string" &&
      (value.status_symbol.trim().length > 0 || value.status_symbol === " ")
    ? value.status_symbol
    : null;
  if (!blockId || !title || !link || !statusName || !statusSymbol) return null;
  const locator = refLibraryReportNormalizeLocator(value.locator);
  const length = refLibraryReportNormalizeLength(value.length);
  if (locator === undefined || length === undefined) return null;
  return { block_id: blockId, title, link, locator, length, status_symbol: statusSymbol, status_name: statusName };
}

// Book JSON is optional and owned by bob. Invalid optional data is kept out of
// the row while its state remains visible to clients that can explain it.
function refLibraryReportNormalizeBook(value) {
  if (value === undefined || value === null) return { state: "missing", book: null };
  if (!refLibraryReportObject(value)) return { state: "invalid", book: null };
  const project = refLibraryReportProjectPath(value.project);
  const chapters = value.chapters;
  if (!project || !refLibraryReportObject(chapters)) return { state: "invalid", book: null };
  const total = refLibraryReportCount(chapters.total);
  const read = refLibraryReportCount(chapters.read);
  const skipped = refLibraryReportCount(chapters.skipped);
  if (total === null || read === null || skipped === null || read + skipped > total) {
    return { state: "invalid", book: null };
  }
  let current = null;
  if (chapters.current !== null) {
    current = refLibraryReportNormalizeChapter(chapters.current);
    if (!current) return { state: "invalid", book: null };
    delete current.locator;
    delete current.length;
  }
  if (total === 0 && current) return { state: "invalid", book: null };
  let rows = null;
  if (chapters.rows !== undefined) {
    if (!Array.isArray(chapters.rows)) return { state: "invalid", book: null };
    rows = [];
    const ids = new Set();
    for (const valueRow of chapters.rows) {
      const row = refLibraryReportNormalizeChapter(valueRow);
      if (!row || ids.has(row.block_id)) return { state: "invalid", book: null };
      ids.add(row.block_id);
      rows.push(row);
    }
    if (rows.length !== total) return { state: "invalid", book: null };
    if (current && !ids.has(current.block_id)) return { state: "invalid", book: null };
  }
  return {
    state: "valid",
    book: { project, chapters: { total, read, skipped, current, rows } },
  };
}

function refLibraryReportPath(value) {
  return typeof value === "string"
    ? value.replace(/\\/g, "/").replace(/^\.\//, "").trim()
    : "";
}

function refLibraryReportProjectPath(value) {
  const path = refLibraryReportPath(value);
  if (!path || path.startsWith("/") || path.split("/").some((part) => part === "..") || !/\.md$/i.test(path)) {
    return null;
  }
  return path;
}

function refLibraryReportBlockId(value) {
  const blockId = refLibraryReportString(value);
  return blockId && !/[\s#^]/.test(blockId) ? blockId : null;
}

function refLibraryReportNormalizeTask(value) {
  if (!refLibraryReportObject(value)) return null;
  return {
    path: refLibraryReportString(value.path),
    block_id: refLibraryReportString(value.block_id),
    link: refLibraryReportString(value.link),
    mark: refLibraryReportString(value.mark),
    archived: typeof value.archived === "boolean" ? value.archived : null,
    priority: refLibraryReportString(value.priority),
    scheduled: refLibraryReportString(value.scheduled),
  };
}

function refLibraryReportNormalizePrerequisite(value) {
  if (!refLibraryReportObject(value)) return null;
  return {
    id: refLibraryReportString(value.id),
    title: refLibraryReportString(value.title),
    path: refLibraryReportString(value.path),
    block_id: refLibraryReportString(value.block_id),
    link: refLibraryReportString(value.link),
    mark: refLibraryReportString(value.mark),
    ref_path: refLibraryReportString(value.ref_path),
  };
}

function refLibraryReportNormalizeBlockedReason(value) {
  if (!refLibraryReportObject(value)) return null;
  if (value.kind === "local_dependency") {
    return {
      kind: value.kind,
      prerequisites: Array.isArray(value.prerequisites)
        ? value.prerequisites.map(refLibraryReportNormalizePrerequisite).filter(Boolean)
        : null,
    };
  }
  if (value.kind === "local_schedule") {
    return { kind: value.kind, date: refLibraryReportString(value.date) };
  }
  if (value.kind === "project") {
    return {
      kind: value.kind,
      project: refLibraryReportString(value.project),
      link: refLibraryReportString(value.link),
    };
  }
  return null;
}

function refLibraryReportNormalizeEarlier(value) {
  if (!refLibraryReportObject(value)) return null;
  return {
    target: refLibraryReportString(value.target),
    label: refLibraryReportString(value.label),
    kind: value.kind === "reading" || value.kind === "replaced" ? value.kind : null,
  };
}

function refLibraryReportNormalizeRow(value) {
  if (!refLibraryReportObject(value)) return null;
  const path = refLibraryReportPath(value.path);
  if (!path) return null;
  const identity = refLibraryReportObject(value.identity)
    ? {
        keys: Array.isArray(value.identity.keys)
          ? value.identity.keys.map(refLibraryReportString).filter(Boolean)
          : null,
        arxiv: refLibraryReportString(value.identity.arxiv),
        doi: refLibraryReportString(value.identity.doi),
      }
    : null;
  const snapshot = refLibraryReportObject(value.snapshot)
    ? {
        synced_at: refLibraryReportString(value.snapshot.synced_at),
        highlights_count: refLibraryReportCount(value.snapshot.highlights_count),
      }
    : null;
  const diagnostics = Array.isArray(value.diagnostics)
    ? value.diagnostics.map((item) => refLibraryReportObject(item)
      ? { code: refLibraryReportString(item.code), detail: refLibraryReportString(item.detail) }
      : null).filter(Boolean)
    : null;
  const book = refLibraryReportNormalizeBook(value.book);
  return {
    path,
    link: refLibraryReportString(value.link),
    title: refLibraryReportString(value.title),
    origin: refLibraryReportString(value.origin),
    ref_type: refLibraryReportString(value.ref_type),
    era: refLibraryReportString(value.era),
    status: refLibraryReportString(value.status),
    status_sync: refLibraryReportString(value.status_sync),
    reading_state: refLibraryReportString(value.reading_state),
    blocked: typeof value.blocked === "boolean" ? value.blocked : null,
    blocked_by: Array.isArray(value.blocked_by)
      ? value.blocked_by.map(refLibraryReportNormalizeBlockedReason).filter(Boolean)
      : null,
    parent: refLibraryReportString(value.parent),
    task: refLibraryReportNormalizeTask(value.task),
    earlier: Array.isArray(value.earlier)
      ? value.earlier.map(refLibraryReportNormalizeEarlier).filter(Boolean)
      : null,
    reading: refLibraryReportCount(value.reading),
    identity,
    author: refLibraryReportString(value.author),
    published: refLibraryReportString(value.published),
    captured: refLibraryReportString(value.captured),
    added: refLibraryReportString(value.added),
    added_at: refLibraryReportString(value.added_at),
    finished: refLibraryReportString(value.finished),
    source_pdf: refLibraryReportString(value.source_pdf),
    audio: refLibraryReportString(value.audio),
    annotation_count: refLibraryReportCount(value.annotation_count),
    comment_count: refLibraryReportCount(value.comment_count),
    snapshot,
    diagnostics,
    book: book.book,
    book_status: book.state,
  };
}

function refLibraryDetailArgs(path) {
  const key = refLibraryReportPath(path);
  return key ? ["ref", "show", key, "-f", "json"] : [];
}

function refLibraryDetailDecode(stdout, stderr = "", expectedPath = "") {
  const result = refLibraryReportDecode(stdout, stderr);
  if (!result.ok) return result;
  const key = refLibraryReportPath(expectedPath);
  if (!key) return { ok: false, code: "bad-path", message: "bob ref show needs an exact reference path." };
  const row = result.report.rowsByPath.get(key);
  if (!row) {
    return { ok: false, code: "missing-ref", message: "bob ref show returned no row for the requested reference." };
  }
  return { ok: true, row };
}

function refLibraryReportDeepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) refLibraryReportDeepFreeze(child);
  return Object.freeze(value);
}

function refLibraryReportFreezeMap(map) {
  for (const method of ["set", "delete", "clear"]) {
    Object.defineProperty(map, method, {
      configurable: false,
      enumerable: false,
      writable: false,
      value() { throw new TypeError("Ref-library report snapshots are immutable."); },
    });
  }
  return Object.freeze(map);
}

function refLibraryReportDecode(stdout, stderr = "") {
  let body;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (error) {
    return {
      ok: false,
      code: "bad-json",
      message: "bob ref list returned output that is not JSON.",
      detail: statsFirstLine(stderr),
    };
  }
  if (!refLibraryReportObject(body)) {
    return { ok: false, code: "bad-shape", message: "bob ref list returned no report object.", detail: statsFirstLine(stderr) };
  }
  if (body.schema_version !== REF_LIBRARY_REPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "schema-mismatch",
      message: `bob ref list returned schema ${String(body.schema_version)}, this card reads schema ${REF_LIBRARY_REPORT_SCHEMA_VERSION}.`,
      detail: statsFirstLine(stderr),
    };
  }
  if (body.ok === false) {
    const error = refLibraryReportObject(body.error) ? body.error : {};
    return {
      ok: false,
      code: refLibraryReportString(error.code) || "bob-error",
      message: refLibraryReportString(error.message) || "bob ref list reported an error.",
      detail: statsFirstLine(stderr),
    };
  }
  if (!Array.isArray(body.refs)) {
    return { ok: false, code: "bad-shape", message: "bob ref list returned a report without refs.", detail: statsFirstLine(stderr) };
  }
  const rowsByPath = new Map();
  for (const value of body.refs) {
    const row = refLibraryReportNormalizeRow(value);
    if (!row) {
      return { ok: false, code: "bad-shape", message: "bob ref list returned a row without a path.", detail: statsFirstLine(stderr) };
    }
    refLibraryReportDeepFreeze(row);
    rowsByPath.set(row.path, row);
  }
  const coverage = refLibraryReportDeepFreeze({
    ref_dir: refLibraryReportObject(body.coverage)
      ? refLibraryReportString(body.coverage.ref_dir)
      : null,
  });
  const report = Object.freeze({
    schema_version: REF_LIBRARY_REPORT_SCHEMA_VERSION,
    generated_at: refLibraryReportString(body.generated_at),
    coverage,
    rowsByPath: refLibraryReportFreezeMap(rowsByPath),
  });
  return { ok: true, report };
}

class BobLedgerToolsRefLibraryReportMixin {
  refLibraryReportTimerApi() {
    if (this.refLibraryReportTimers && typeof this.refLibraryReportTimers === "object") {
      return this.refLibraryReportTimers;
    }
    return typeof window !== "undefined" && window ? window : globalThis;
  }

  refLibraryReportSetTimeout(callback, delay) {
    const timers = this.refLibraryReportTimerApi();
    const schedule = timers && typeof timers.setTimeout === "function"
      ? timers.setTimeout.bind(timers)
      : setTimeout;
    return schedule(callback, delay);
  }

  refLibraryReportClearTimeout(timer) {
    if (timer === null || timer === undefined) return;
    const timers = this.refLibraryReportTimerApi();
    const clear = timers && typeof timers.clearTimeout === "function"
      ? timers.clearTimeout.bind(timers)
      : clearTimeout;
    clear(timer);
  }

  refLibraryReportNow() {
    try {
      return typeof this.refLibraryReportClock === "function"
        ? Number(this.refLibraryReportClock())
        : Date.now();
    } catch (error) {
      return Date.now();
    }
  }

  refLibraryReportAge() {
    if (!Number.isFinite(this.refLibraryReportReceivedAt)) return null;
    return Math.max(0, this.refLibraryReportNow() - this.refLibraryReportReceivedAt);
  }

  refLibraryReportState() {
    const snapshot = this.refLibraryReportSnapshot || null;
    const ageMs = this.refLibraryReportAge();
    return {
      snapshot,
      rowsByPath: snapshot ? snapshot.rowsByPath : null,
      coverage: snapshot ? snapshot.coverage : null,
      generated_at: snapshot ? snapshot.generated_at : null,
      ageMs,
      stale: Boolean(snapshot && (this.refLibraryReportStale || ageMs > REF_LIBRARY_REPORT_FRESH_MS)),
      refreshing: Boolean(this.refLibraryReportFlight),
      error: this.refLibraryReportError || null,
    };
  }

  refLibraryReportRow(path) {
    const rows = this.refLibraryReportSnapshot && this.refLibraryReportSnapshot.rowsByPath;
    return rows instanceof Map ? rows.get(refLibraryReportPath(path)) || null : null;
  }

  refLibraryDetailStore() {
    if (!(this.refLibraryDetails instanceof Map)) this.refLibraryDetails = new Map();
    return this.refLibraryDetails;
  }

  refLibraryDetailSubscribersStore() {
    if (!(this.refLibraryDetailSubscribers instanceof Map)) this.refLibraryDetailSubscribers = new Map();
    return this.refLibraryDetailSubscribers;
  }

  refLibraryReportHasConsumers() {
    return Boolean(
      (this.refLibraryReportSubscribers instanceof Map && this.refLibraryReportSubscribers.size > 0) ||
      (this.refLibraryDetailSubscribers instanceof Map && this.refLibraryDetailSubscribers.size > 0),
    );
  }

  refLibraryReportReferenceForProject(projectPath) {
    const project = refLibraryReportPath(projectPath);
    const rows = this.refLibraryReportSnapshot && this.refLibraryReportSnapshot.rowsByPath;
    if (!project || !(rows instanceof Map)) return null;
    for (const row of rows.values()) {
      if (row && row.book_status === "valid" && row.book && refLibraryReportPath(row.book.project) === project) {
        return row;
      }
    }
    return null;
  }

  // Internal API: cached reads never spawn; a visible subscription can load
  // its book, while source-opening callers request detail explicitly.
  apiRefLibraryReferenceForProject(projectPath) {
    const row = this.refLibraryReportReferenceForProject(projectPath);
    return row ? { path: row.path, row } : null;
  }

  refLibraryDetailState(path) {
    const key = refLibraryReportPath(path);
    const indexed = key ? this.refLibraryReportRow(key) : null;
    const cached = key ? this.refLibraryDetailStore().get(key) : null;
    const detailRow = cached && cached.row ? cached.row : null;
    const summaryBook = indexed && indexed.book_status === "valid" ? indexed.book : null;
    let status = "missing";
    if ((indexed && indexed.book_status === "invalid") || (detailRow && detailRow.book_status === "invalid")) {
      status = "invalid";
    } else if (cached && cached.flight) {
      status = "loading";
    } else if (detailRow && detailRow.book_status === "valid") {
      const chapters = detailRow.book.chapters;
      status = chapters.total === 0 || Array.isArray(chapters.rows) ? "ready" : "missing";
    }
    return {
      refPath: key || null,
      projectPath: (indexed && indexed.book && indexed.book.project) || (detailRow && detailRow.book && detailRow.book.project) || null,
      status,
      summary: summaryBook,
      row: detailRow,
      book: detailRow && detailRow.book_status === "valid" ? detailRow.book : summaryBook,
      stale: Boolean(cached && cached.stale),
      refreshing: Boolean(cached && cached.flight),
      error: (cached && cached.error) || null,
    };
  }

  apiRefLibraryDetailCached(path) {
    return this.refLibraryDetailState(path);
  }

  refLibraryDetailNotify(path) {
    if (this.refLibraryDetailActive === false) return;
    const key = refLibraryReportPath(path);
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      if (!key || entry.path !== key) continue;
      try { entry.callback(this.refLibraryDetailState(entry.path)); } catch (_) {}
    }
  }

  refLibraryDetailNotifyAll() {
    const paths = new Set();
    for (const entry of this.refLibraryDetailSubscribersStore().values()) paths.add(entry.path);
    for (const path of paths) this.refLibraryDetailNotify(path);
  }

  refLibraryDetailShouldLoad(path) {
    const row = this.refLibraryReportRow(path);
    return Boolean(row && row.book_status === "valid" && row.book);
  }

  apiRefLibraryDetailSubscribe(callback, options = {}) {
    if (typeof callback !== "function" || this.refLibraryDetailActive === false) return () => {};
    if (!Number.isInteger(this.refLibraryDetailEpoch)) this.refLibraryDetailEpoch = 0;
    const opts = typeof options === "string" ? { path: options } : options || {};
    const key = refLibraryReportPath(opts.path || opts.refPath);
    if (!key) return () => {};
    const subscribers = this.refLibraryDetailSubscribersStore();
    const wasEmpty = subscribers.size === 0;
    const indexed = this.refLibraryReportRow(key);
    const entry = {
      callback,
      path: key,
      projectPath: refLibraryReportPath(opts.projectPath || (indexed && indexed.book && indexed.book.project)),
      requestOnSubscribe: opts.request !== false,
    };
    const token = {};
    subscribers.set(token, entry);
    if (wasEmpty) this.refLibraryReportAttachEvents();
    try { callback(this.refLibraryDetailState(key)); } catch (_) {}
    if (entry.requestOnSubscribe && this.refLibraryDetailShouldLoad(key)) {
      void this.apiRefLibraryDetailRequest(key).catch(() => {});
    }
    if (!this.refLibraryReportSnapshot || (this.refLibraryReportAge() || 0) > REF_LIBRARY_REPORT_FRESH_MS) {
      this.refLibraryReportScheduleRevalidate("visible-detail-subscription");
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      subscribers.delete(token);
      if (!this.refLibraryDetailHasSubscribers(key)) this.refLibraryDetailClearRefresh(key);
      if (!this.refLibraryReportHasConsumers()) {
        this.refLibraryReportClearTimeout(this.refLibraryReportRevalidateTimer);
        this.refLibraryReportRevalidateTimer = null;
        this.refLibraryReportTrailingReady = false;
        this.refLibraryReportReleaseEvents();
      }
    };
  }

  refLibraryDetailHasSubscribers(path) {
    const key = refLibraryReportPath(path);
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      if (entry.path === key) return true;
    }
    return false;
  }

  apiRefLibraryDetailRequest(path, options = {}) {
    if (!Number.isInteger(this.refLibraryDetailEpoch)) this.refLibraryDetailEpoch = 0;
    if (this.refLibraryDetailActive === undefined) this.refLibraryDetailActive = true;
    const key = refLibraryReportPath(path);
    if (!key || this.refLibraryDetailActive === false) {
      return Promise.resolve(this.refLibraryDetailState(key));
    }
    const opts = options && typeof options === "object" ? options : {};
    const store = this.refLibraryDetailStore();
    let entry = store.get(key);
    if (!entry) {
      entry = { row: null, receivedAt: null, stale: false, error: null, flight: null, generation: 0, refreshTimer: null };
      store.set(key, entry);
    }
    if (entry.flight) return entry.flight.promise;
    const age = Number.isFinite(entry.receivedAt) ? this.refLibraryReportNow() - entry.receivedAt : Infinity;
    if (opts.force !== true && entry.row && !entry.stale && age <= REF_LIBRARY_DETAIL_FRESH_MS) {
      return Promise.resolve(this.refLibraryDetailState(key));
    }
    const epoch = Number.isInteger(this.refLibraryDetailEpoch) ? this.refLibraryDetailEpoch : 0;
    const generation = entry.generation || 0;
    const indexed = this.refLibraryReportRow(key);
    const expectedProject = indexed && indexed.book && indexed.book.project
      ? refLibraryReportPath(indexed.book.project)
      : "";
    const flight = { epoch, generation, expectedProject, promise: null };
    entry.flight = flight;
    entry.error = null;
    this.refLibraryDetailNotify(key);
    const run = async () => {
      try {
        return await this.refLibraryDetailSpawn(key, opts);
      } catch (error) {
        return { ok: false, code: "failed", message: error && error.message ? String(error.message) : "bob ref show failed." };
      }
    };
    flight.promise = Promise.resolve().then(run).then((result) => {
      const current = store.get(key);
      if (
        this.refLibraryDetailActive === false || this.refLibraryDetailEpoch !== epoch ||
        current !== entry || entry.flight !== flight || entry.generation !== generation
      ) return;
      const currentIndex = this.refLibraryReportRow(key);
      if (expectedProject && (!currentIndex || !currentIndex.book || refLibraryReportPath(currentIndex.book.project) !== expectedProject)) {
        entry.stale = Boolean(entry.row);
        entry.error = { code: "identity-changed", message: "The reference or book project changed during chapter loading." };
        return;
      }
      if (result && result.ok && result.row) {
        const resultProject = refLibraryReportPath(result.row.book && result.row.book.project);
        if (expectedProject && resultProject !== expectedProject) {
          entry.stale = Boolean(entry.row);
          entry.error = { code: "identity-changed", message: "The reference now belongs to a different book project." };
          return;
        }
        entry.row = result.row;
        entry.receivedAt = this.refLibraryReportNow();
        entry.stale = false;
        entry.error = null;
      } else {
        entry.stale = Boolean(entry.row);
        entry.error = result || { code: "failed", message: "bob ref show failed." };
      }
    }).finally(() => {
      if (entry.flight !== flight) return;
      entry.flight = null;
      this.refLibraryDetailNotify(key);
      if (entry.trailingReady && this.refLibraryDetailHasSubscribers(key)) {
        entry.trailingReady = false;
        void this.apiRefLibraryDetailRequest(key, { force: true }).catch(() => {});
      }
    }).then(() => this.refLibraryDetailState(key));
    return flight.promise;
  }

  refLibraryDetailSpawn(path, options = {}) {
    const args = refLibraryDetailArgs(path);
    return bobSpawnJson(args, (stdout, stderr) => refLibraryDetailDecode(stdout, stderr, path), {
      ...options,
      commandLabel: "bob ref show",
      resolveBobPath: () => typeof this.apiStatsBobPath === "function" ? this.apiStatsBobPath() : { path: "bob", source: "path" },
      getVaultPath: () => typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null,
      timeout: REF_LIBRARY_REPORT_TIMEOUT_MS,
      maxBuffer: REF_LIBRARY_REPORT_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  refLibraryDetailClearRefresh(path) {
    const entry = this.refLibraryDetailStore().get(refLibraryReportPath(path));
    if (!entry || entry.refreshTimer === null || entry.refreshTimer === undefined) return;
    this.refLibraryReportClearTimeout(entry.refreshTimer);
    entry.refreshTimer = null;
  }

  refLibraryDetailScheduleRefresh(path, _reason = "event") {
    const key = refLibraryReportPath(path);
    if (this.refLibraryDetailActive === false || !key || !this.refLibraryDetailHasSubscribers(key)) return;
    const store = this.refLibraryDetailStore();
    let entry = store.get(key);
    if (!entry) {
      entry = { row: null, receivedAt: null, stale: false, error: null, flight: null, generation: 0, refreshTimer: null };
      store.set(key, entry);
    }
    entry.stale = Boolean(entry.row);
    this.refLibraryDetailClearRefresh(key);
    this.refLibraryDetailNotify(key);
    entry.refreshTimer = this.refLibraryReportSetTimeout(() => {
      entry.refreshTimer = null;
      if (this.refLibraryDetailActive === false || !this.refLibraryDetailHasSubscribers(key)) return;
      if (entry.flight) entry.trailingReady = true;
      else void this.apiRefLibraryDetailRequest(key, { force: true }).catch(() => {});
    }, REF_LIBRARY_DETAIL_REVALIDATE_DEBOUNCE_MS);
  }

  refLibraryDetailRefreshForPath(path, reason = "event") {
    const key = refLibraryReportPath(path);
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      const row = this.refLibraryReportRow(entry.path);
      const project = refLibraryReportPath(entry.projectPath || (row && row.book && row.book.project));
      const taskPath = refLibraryReportPath(row && row.task && row.task.path);
      if (entry.path === key || project === key || taskPath === key) {
        const detail = this.refLibraryDetailStore().get(entry.path);
        if (detail && detail.flight) detail.generation = (detail.generation || 0) + 1;
        this.refLibraryDetailScheduleRefresh(entry.path, reason);
      }
    }
  }

  refLibraryDetailInvalidateForPath(path) {
    const key = refLibraryReportPath(path);
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      const row = this.refLibraryReportRow(entry.path);
      const project = refLibraryReportPath(entry.projectPath || (row && row.book && row.book.project));
      const taskPath = refLibraryReportPath(row && row.task && row.task.path);
      if (entry.path === key || project === key || taskPath === key) this.refLibraryDetailInvalidate(entry.path);
    }
  }

  refLibraryDetailInvalidate(path) {
    const key = refLibraryReportPath(path);
    if (!key) return;
    const entry = this.refLibraryDetailStore().get(key);
    if (entry) {
      entry.generation = (entry.generation || 0) + 1;
      entry.stale = Boolean(entry.row);
      entry.error = { code: "identity-changed", message: "The reference or book project changed." };
    }
    this.refLibraryDetailNotify(key);
  }

  refLibraryDetailIndexUpdated() {
    const touched = new Set();
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      const row = this.refLibraryReportRow(entry.path);
      const project = refLibraryReportPath(row && row.book && row.book.project);
      const changedProject = Boolean(entry.projectPath && entry.projectPath !== project);
      if (changedProject) this.refLibraryDetailInvalidate(entry.path);
      entry.projectPath = project;
      touched.add(entry.path);
      if (entry.requestOnSubscribe && row && row.book_status === "valid") {
        void this.apiRefLibraryDetailRequest(entry.path, { force: changedProject }).catch(() => {});
      }
    }
    for (const path of touched) this.refLibraryDetailNotify(path);
  }

  teardownRefLibraryDetails() {
    this.refLibraryDetailActive = false;
    this.refLibraryDetailEpoch = (this.refLibraryDetailEpoch || 0) + 1;
    for (const [path, entry] of this.refLibraryDetailStore()) {
      this.refLibraryDetailClearRefresh(path);
      entry.generation = (entry.generation || 0) + 1;
      entry.flight = null;
    }
    this.refLibraryDetailStore().clear();
    this.refLibraryDetailSubscribersStore().clear();
  }

  refLibraryReportNotify() {
    if (this.refLibraryReportActive === false || !(this.refLibraryReportSubscribers instanceof Map)) return;
    const state = this.refLibraryReportState();
    for (const entry of this.refLibraryReportSubscribers.values()) {
      try {
        entry.callback(state);
      } catch (error) {
        // A mounted card cannot interrupt the report delivery to other cards.
      }
    }
  }

  refLibraryReportMountedPaths() {
    const paths = new Set();
    if (this.refLibraryReportSubscribers instanceof Map) {
      for (const entry of this.refLibraryReportSubscribers.values()) {
        if (entry.path) paths.add(entry.path);
      }
    }
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      if (entry.path) paths.add(entry.path);
    }
    return paths;
  }

  refLibraryReportResidencePaths() {
    const paths = new Set();
    if (this.refLibraryReportSubscribers instanceof Map) {
      for (const entry of this.refLibraryReportSubscribers.values()) {
        if (entry.residencePath) paths.add(entry.residencePath);
        const row = entry.path ? this.refLibraryReportRow(entry.path) : null;
        const residence = row && row.task ? refLibraryReportPath(row.task.path) : "";
        if (residence) paths.add(residence);
      }
    }
    for (const entry of this.refLibraryDetailSubscribersStore().values()) {
      if (entry.projectPath) paths.add(entry.projectPath);
      const row = this.refLibraryReportRow(entry.path);
      const project = row && row.book ? refLibraryReportPath(row.book.project) : "";
      const residence = row && row.task ? refLibraryReportPath(row.task.path) : "";
      if (project) paths.add(project);
      if (residence) paths.add(residence);
    }
    return paths;
  }

  refLibraryReportListen(source, event, callback) {
    if (!source || typeof source.on !== "function") return;
    try {
      const ref = source.on(event, callback);
      if (ref) this.refLibraryReportEventRefs.push({ source, ref });
    } catch (error) {
      // Event support differs across desktop, mobile, and test hosts.
    }
  }

  refLibraryReportAttachEvents() {
    if (this.refLibraryReportEventsAttached) return;
    this.refLibraryReportEventsAttached = true;
    this.refLibraryReportEventRefs = [];
    const metadataCache = this.app && this.app.metadataCache;
    this.refLibraryReportListen(metadataCache, "changed", (file) => {
      const path = refLibraryReportPath(file && file.path);
      if (!path) return;
      if (this.refLibraryReportMountedPaths().has(path) || this.refLibraryReportResidencePaths().has(path)) {
        this.refLibraryReportScheduleRevalidate("mounted-metadata");
        this.refLibraryDetailRefreshForPath(path, "mounted-metadata");
      }
    });
    const vault = this.app && this.app.vault;
    for (const event of ["rename", "delete"]) {
      this.refLibraryReportListen(vault, event, (file, oldPath) => {
        const paths = this.refLibraryReportMountedPaths();
        const currentPath = refLibraryReportPath(file && file.path);
        const previousPath = refLibraryReportPath(oldPath);
        const residencePaths = this.refLibraryReportResidencePaths();
        if (paths.has(currentPath) || paths.has(previousPath) || residencePaths.has(currentPath) || residencePaths.has(previousPath)) {
          this.refLibraryDetailInvalidateForPath(previousPath || currentPath);
          this.refLibraryDetailRefreshForPath(previousPath || currentPath, `mounted-${event}`);
          this.refLibraryReportScheduleRevalidate(`mounted-${event}`);
        }
      });
    }
    const workspace = this.app && this.app.workspace;
    this.refLibraryReportListen(workspace, "file-open", (file) => {
      const path = refLibraryReportPath(file && file.path);
      if (
        path && this.refLibraryReportRow(path) &&
        (this.refLibraryReportAge() || 0) > REF_LIBRARY_REPORT_OPEN_REFRESH_MS
      ) {
        this.refLibraryReportScheduleRevalidate("stale-ref-open");
      }
      if (path && this.refLibraryDetailHasSubscribers(path)) {
        const detail = this.refLibraryDetailStore().get(path);
        const age = detail && Number.isFinite(detail.receivedAt) ? this.refLibraryReportNow() - detail.receivedAt : Infinity;
        if (age > REF_LIBRARY_DETAIL_FRESH_MS) this.refLibraryDetailScheduleRefresh(path, "active-ref-open");
      }
    });
  }

  refLibraryReportReleaseEvents() {
    if (Array.isArray(this.refLibraryReportEventRefs)) {
      for (const { source, ref } of this.refLibraryReportEventRefs) {
        try {
          if (source && typeof source.offref === "function") source.offref(ref);
          else if (ref && typeof ref.off === "function") ref.off();
        } catch (error) {
          // Best-effort event cleanup on old or partial Obsidian hosts.
        }
      }
    }
    this.refLibraryReportEventRefs = [];
    this.refLibraryReportEventsAttached = false;
  }

  apiRefLibrarySubscribe(callback, options = {}) {
    if (typeof callback !== "function" || this.refLibraryReportActive === false) return () => {};
    if (!Number.isInteger(this.refLibraryReportEpoch)) this.refLibraryReportEpoch = 0;
    if (!(this.refLibraryReportSubscribers instanceof Map)) this.refLibraryReportSubscribers = new Map();
    const wasEmpty = this.refLibraryReportSubscribers.size === 0;
    const opts = typeof options === "string" ? { path: options } : options || {};
    const entry = {
      callback,
      path: refLibraryReportPath(opts.path || opts.refPath),
      residencePath: refLibraryReportPath(opts.residencePath),
    };
    const token = {};
    this.refLibraryReportSubscribers.set(token, entry);
    if (wasEmpty) this.refLibraryReportAttachEvents();
    try {
      callback(this.refLibraryReportState());
    } catch (error) {
      // One renderer cannot prevent other subscribers from mounting.
    }
    if (!this.refLibraryReportSnapshot || (this.refLibraryReportAge() || 0) > REF_LIBRARY_REPORT_FRESH_MS) {
      this.refLibraryReportScheduleRevalidate("first-subscription");
    }
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      this.refLibraryReportSubscribers.delete(token);
      if (!this.refLibraryReportHasConsumers()) {
        this.refLibraryReportClearTimeout(this.refLibraryReportRevalidateTimer);
        this.refLibraryReportRevalidateTimer = null;
        this.refLibraryReportTrailingReady = false;
        this.refLibraryReportReleaseEvents();
      }
    };
  }

  refLibraryReportScheduleRevalidate(_reason = "event") {
    if (
      this.refLibraryReportActive === false ||
      !this.refLibraryReportHasConsumers()
    ) return;
    this.refLibraryReportClearTimeout(this.refLibraryReportRevalidateTimer);
    this.refLibraryReportTrailingReady = false;
    this.refLibraryReportRevalidateTimer = this.refLibraryReportSetTimeout(() => {
      this.refLibraryReportRevalidateTimer = null;
      if (
        this.refLibraryReportActive === false ||
        !this.refLibraryReportHasConsumers()
      ) return;
      if (this.refLibraryReportFlight) {
        this.refLibraryReportTrailingReady = true;
        return;
      }
      this.refLibraryReportStartFetch();
    }, REF_LIBRARY_REPORT_REVALIDATE_DEBOUNCE_MS);
  }

  refLibraryReportSpawn(options = {}) {
    return bobSpawnJson(refLibraryReportArgs(), refLibraryReportDecode, {
      ...options,
      commandLabel: "bob ref list",
      resolveBobPath: () =>
        typeof this.apiStatsBobPath === "function"
          ? this.apiStatsBobPath()
          : { path: "bob", source: "path" },
      getVaultPath: () =>
        typeof this.statsVaultBasePath === "function" ? this.statsVaultBasePath() : null,
      timeout: REF_LIBRARY_REPORT_TIMEOUT_MS,
      maxBuffer: REF_LIBRARY_REPORT_MAX_BUFFER,
      firstLine: statsFirstLine,
    });
  }

  refLibraryReportStartFetch() {
    if (!Number.isInteger(this.refLibraryReportEpoch)) this.refLibraryReportEpoch = 0;
    if (
      this.refLibraryReportActive === false || this.refLibraryReportFlight ||
      !this.refLibraryReportHasConsumers()
    ) return Promise.resolve(this.refLibraryReportState());
    const epoch = this.refLibraryReportEpoch || 0;
    const flight = { epoch, promise: null };
    this.refLibraryReportFlight = flight;
    const run = async () => {
      try {
        const result = await this.refLibraryReportSpawn();
        if (this.refLibraryReportActive === false || this.refLibraryReportEpoch !== epoch) return;
        if (result && result.ok && result.report) {
          this.refLibraryReportSnapshot = result.report;
          this.refLibraryReportReceivedAt = this.refLibraryReportNow();
          this.refLibraryReportStale = false;
          this.refLibraryReportError = null;
          this.refLibraryDetailIndexUpdated();
        } else {
          this.refLibraryReportStale = Boolean(this.refLibraryReportSnapshot);
          this.refLibraryReportError = result || { code: "failed", message: "bob ref list failed." };
        }
      } catch (error) {
        if (this.refLibraryReportActive !== false && this.refLibraryReportEpoch === epoch) {
          this.refLibraryReportStale = Boolean(this.refLibraryReportSnapshot);
          this.refLibraryReportError = {
            code: "failed",
            message: error && error.message ? String(error.message) : "bob ref list failed.",
          };
        }
      }
    };
    flight.promise = Promise.resolve().then(run).finally(() => {
      if (this.refLibraryReportFlight !== flight) return;
      this.refLibraryReportFlight = null;
      if (this.refLibraryReportActive === false || this.refLibraryReportEpoch !== epoch) return;
      if (this.refLibraryReportHasConsumers()) {
        this.refLibraryReportNotify();
        this.refLibraryDetailNotifyAll();
        if (this.refLibraryReportTrailingReady && this.refLibraryReportRevalidateTimer === null) {
          this.refLibraryReportTrailingReady = false;
          this.refLibraryReportStartFetch();
        }
      }
    });
    return flight.promise;
  }

  teardownRefLibraryReport() {
    this.refLibraryReportActive = false;
    this.refLibraryReportEpoch = (this.refLibraryReportEpoch || 0) + 1;
    this.refLibraryReportClearTimeout(this.refLibraryReportRevalidateTimer);
    this.refLibraryReportRevalidateTimer = null;
    this.refLibraryReportTrailingReady = false;
    this.refLibraryReportReleaseEvents();
    this.teardownRefLibraryDetails();
    if (this.refLibraryReportSubscribers instanceof Map) this.refLibraryReportSubscribers.clear();
    this.refLibraryReportFlight = null;
    this.refLibraryReportSnapshot = null;
    this.refLibraryReportReceivedAt = null;
    this.refLibraryReportStale = false;
    this.refLibraryReportError = null;
  }
}
