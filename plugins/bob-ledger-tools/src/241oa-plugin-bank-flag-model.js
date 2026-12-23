// Pure models for bank-row flagging: session mark basket, non-netted
// subtotals, smart task title synthesis, `bob bank flag` JSON envelope
// & guarded undo planning, destination home helpers, and live flag chips.
// No Obsidian/DOM globals required at module load so Node tests run cleanly.

const BANK_FLAG_COMMAND_LABEL = "bob bank flag";
const BANK_FLAG_SCHEMA_VERSION = 1;
const BANK_FLAG_TITLE_CHIP_CHARS = 18;
const BANK_FLAG_MAX_RECENT_HOMES = 3;

function bankFlagText(value) {
  return typeof value === "string" ? value : "";
}

function bankFlagNormalizeHexId(raw) {
  const trimmed = bankFlagText(raw).trim();
  if (!trimmed) return "";
  const noCaret = trimmed.startsWith("^") ? trimmed.slice(1) : trimmed;
  const noPrefix = noCaret.toLowerCase().startsWith("bank-")
    ? noCaret.slice(5)
    : noCaret;
  const hex = noPrefix.trim().toLowerCase();
  return /^[0-9a-f]+$/.test(hex) ? hex : "";
}

function bankFlagPath(value) {
  const raw = typeof bankNormalizePath === "function"
    ? bankNormalizePath(value)
    : bankFlagText(value && typeof value === "object" ? value.path : value);
  return raw.replace(/\\/g, "/").replace(/^\.\//, "");
}

function bankFlagRouteFromPath(path) {
  return bankFlagPath(path).replace(/\.md$/i, "");
}

function bankFlagRowKey(row) {
  if (!row || typeof row !== "object") return "";
  const hex = bankFlagNormalizeHexId(row.bankId || row.ackId || row.id || "");
  if (hex) return `id:${hex}`;
  const path = bankFlagPath(row.path);
  const lineText = typeof row.lineText === "string" ? row.lineText : "";
  if (!path || !lineText) return "";
  return `typed:${path}\u0000${lineText}`;
}

function bankFlagShortDate(dateIso) {
  const match = typeof dateIso === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim()) : null;
  if (!match) return "";
  const months = typeof BANK_MONTHS_ABBR !== "undefined"
    ? BANK_MONTHS_ABBR
    : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const abbr = months[Number(match[2]) - 1];
  return abbr ? `${abbr} ${Number(match[3])}` : dateIso;
}

function bankFlagSafeComponent(text) {
  return String(text || "")
    .replace(/[\u0000-\u001f\u007f\[\]|]/g, "")
    .replace(/#/g, "＃")
    .replace(/\s+/g, " ")
    .trim();
}

function bankFlagDisplayAmount(cents) {
  if (!Number.isSafeInteger(cents)) return "$0.00";
  if (cents < 0) {
    const formatted = bankFormatCents(-cents);
    return formatted ? formatted.replace(/^\+/, "") : "$0.00";
  }
  return bankFormatCents(cents) || "$0.00";
}

function bankFlagFormatTotals(rows, separator = " · ") {
  let outCents = 0;
  let inCents = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !Number.isSafeInteger(row.cents)) continue;
    if (row.cents < 0) outCents += Math.abs(row.cents);
    else if (row.cents > 0) inCents += row.cents;
  }
  const parts = [];
  if (outCents > 0) parts.push(`${bankFlagDisplayAmount(-outCents)} out`);
  if (inCents > 0) parts.push(`${bankFlagDisplayAmount(inCents)} in`);
  return parts.length > 0 ? parts.join(separator) : "$0.00";
}

function bankFlagSortRowsChronologically(rows) {
  return (Array.isArray(rows) ? rows.slice() : []).sort((a, b) => {
    const ad = String(a?.date || "");
    const bd = String(b?.date || "");
    if (ad !== bd) return ad < bd ? -1 : 1;
    const ap = bankFlagPath(a?.path);
    const bp = bankFlagPath(b?.path);
    if (ap !== bp) return ap < bp ? -1 : 1;
    return (Number(a?.line) || 0) - (Number(b?.line) || 0);
  });
}

function bankFlagSmartTitle(rows, note = null) {
  const sorted = bankFlagSortRowsChronologically(rows);
  if (sorted.length === 0) return "";
  let body = "";
  if (sorted.length === 1) {
    const row = sorted[0];
    body = `${bankFlagSafeComponent(row.payee)} · ${bankFlagShortDate(row.date)} · ${bankFlagDisplayAmount(row.cents)}`;
  } else {
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const payees = sorted
      .map((row) => bankFlagSafeComponent(row.payee))
      .filter(Boolean)
      .slice(0, 2)
      .join(" + ");
    const amounts = bankFlagFormatTotals(sorted, ", ");
    body = `${payees} · ${bankFlagShortDate(first.date)}–${bankFlagShortDate(last.date)} · ${sorted.length} bank rows · ${amounts}`;
  }
  const cleanNote = typeof note === "string" ? note.trim() : "";
  return cleanNote ? `${body} · ${cleanNote}` : body;
}

function bankFlagValidateSingleLineProse(text, options = {}) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) {
    if (options.allowEmpty === true) return { ok: true, value: null };
    return { ok: false, message: options.emptyMessage || "Enter a non-empty value." };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { ok: false, message: "Must be a single line (no newlines)." };
  }
  if (trimmed.includes("#hide")) {
    return { ok: false, message: "Cannot contain #hide." };
  }
  if (/\[[A-Za-z][A-Za-z0-9_-]*\s*::[^\]]*\]/.test(trimmed)) {
    return { ok: false, message: "Cannot contain [field:: value] metadata." };
  }
  if (/\s\^[A-Za-z0-9-]+$/.test(trimmed) || /^\^[A-Za-z0-9-]+$/.test(trimmed)) {
    return { ok: false, message: "Cannot end with a block ID (^id)." };
  }
  if (options.forbidTaskTag === true && /(?:^|\s)#task(?=$|\s)/.test(trimmed)) {
    return { ok: false, message: "Title cannot contain #task." };
  }
  return { ok: true, value: trimmed };
}

function bankFlagEntryFromToken(token, extra = {}) {
  if (!token || token.kind !== "row") return null;
  const path = bankFlagPath(extra.path || token.path);
  const line = Number.isInteger(extra.line) ? extra.line : token.line;
  const lineText = typeof extra.lineText === "string"
    ? extra.lineText
    : (typeof token.lineText === "string" ? token.lineText : "");
  const bankId = bankFlagNormalizeHexId(token.bankId || extra.bankId || "") || null;
  const entry = {
    path,
    line,
    lineText,
    date: extra.date || token.date || "",
    heading: extra.heading || token.heading || "",
    cents: Number.isSafeInteger(token.cents) ? token.cents : 0,
    payee: bankFlagText(token.payee),
    category: token.category && token.category.key ? token.category.key : null,
    account: token.account && token.account.alias ? token.account.alias : null,
    note: typeof token.note === "string" && token.note ? token.note : null,
    acknowledged: token.acknowledged === true,
    bankId,
    flagLinks: Array.isArray(token.flagLinks) ? token.flagLinks.slice() : [],
    bareFlagged: token.bareFlagged === true || token.flagged === true,
    flagTasks: Array.isArray(extra.flagTasks) ? extra.flagTasks.slice() : [],
  };
  const key = bankFlagRowKey(entry);
  if (!key) return null;
  return { ...entry, key };
}

function bankFlagEntryFromContext(context) {
  if (!context || typeof context !== "object") return null;
  const row = context.cardRow && typeof context.cardRow === "object"
    ? context.cardRow
    : (context.row && typeof context.row === "object" ? context.row : {});
  const capture = context.capture && typeof context.capture === "object" ? context.capture : {};
  const extra = {
    path: context.path || row.path || "",
    line: Number.isInteger(row.line) ? row.line : capture.line,
    date: row.date || "",
    lineText: typeof capture.lineText === "string" ? capture.lineText : "",
    bankId: row.id || capture.bankId || "",
  };
  const token = context.token && context.token.kind === "row"
    ? context.token
    : {
        kind: "row",
        path: extra.path,
        line: extra.line,
        lineText: extra.lineText,
        cents: Number.isSafeInteger(row.cents) ? row.cents : 0,
        payee: row.payee || "",
        bankId: extra.bankId,
        flagged: row.flagged === true,
        acknowledged: row.acknowledged === true,
      };
  return bankFlagEntryFromToken(token, extra);
}

function bankFlagStagingPillModel(entries) {
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (list.length === 0) return null;
  const monthsSet = new Set();
  let outCents = 0;
  let inCents = 0;
  for (const row of list) {
    const path = bankFlagPath(row.path);
    if (path) monthsSet.add(path);
    if (Number.isSafeInteger(row.cents)) {
      if (row.cents < 0) outCents += Math.abs(row.cents);
      else if (row.cents > 0) inCents += row.cents;
    }
  }
  const monthCount = monthsSet.size || 1;
  const formattedTotals = bankFlagFormatTotals(list, " · ");
  const monthLabel = monthCount === 1 ? "month" : "months";
  return {
    count: list.length,
    monthCount,
    months: Array.from(monthsSet).sort(),
    outCents,
    inCents,
    formattedTotals,
    summaryText: `⚑ ${list.length} marked · ${formattedTotals} (${monthCount} ${monthLabel})`,
    rows: list,
  };
}

class BankFlagBasket {
  constructor() {
    this.items = new Map();
  }

  count() {
    return this.items.size;
  }

  isEmpty() {
    return this.items.size === 0;
  }

  clear() {
    const had = this.items.size;
    this.items.clear();
    return had;
  }

  has(rowOrKey) {
    const key = typeof rowOrKey === "string" ? rowOrKey : bankFlagRowKey(rowOrKey);
    return key ? this.items.has(key) : false;
  }

  get(rowOrKey) {
    const key = typeof rowOrKey === "string" ? rowOrKey : bankFlagRowKey(rowOrKey);
    return key ? (this.items.get(key) || null) : null;
  }

  list() {
    const total = this.items.size;
    const out = [];
    let ordinal = 1;
    for (const item of this.items.values()) {
      out.push({ ...item, ordinal, total });
      ordinal += 1;
    }
    return out;
  }

  entryForRow(row) {
    const key = bankFlagRowKey(row);
    if (!key || !this.items.has(key)) return null;
    const total = this.items.size;
    let ordinal = 1;
    for (const entryKey of this.items.keys()) {
      if (entryKey === key) {
        return { ...this.items.get(key), ordinal, total };
      }
      ordinal += 1;
    }
    return null;
  }

  add(entry) {
    const normalized = entry && entry.key ? entry : bankFlagEntryFromToken(entry, entry);
    if (!normalized || !normalized.key) return null;
    if (!this.items.has(normalized.key)) {
      this.items.set(normalized.key, normalized);
    } else {
      this.items.set(normalized.key, { ...this.items.get(normalized.key), ...normalized });
    }
    return this.entryForRow(normalized);
  }

  removeByKey(key) {
    return typeof key === "string" && this.items.delete(key);
  }

  toggle(entry) {
    const normalized = entry && entry.key ? entry : bankFlagEntryFromToken(entry, entry);
    if (!normalized || !normalized.key) return null;
    if (this.items.has(normalized.key)) {
      this.items.delete(normalized.key);
      return { marked: false, key: normalized.key, total: this.items.size };
    }
    this.items.set(normalized.key, normalized);
    const info = this.entryForRow(normalized);
    return { marked: true, key: normalized.key, ordinal: info.ordinal, total: info.total };
  }

  toggleRange(entries) {
    const normalized = (Array.isArray(entries) ? entries : [])
      .map((entry) => (entry && entry.key ? entry : bankFlagEntryFromToken(entry, entry)))
      .filter((entry) => entry && entry.key);
    if (normalized.length === 0) return { changed: 0, marked: false, total: this.items.size };
    const allMarked = normalized.every((entry) => this.items.has(entry.key));
    let changed = 0;
    if (allMarked) {
      for (const entry of normalized) {
        if (this.items.delete(entry.key)) changed += 1;
      }
      return { changed, marked: false, total: this.items.size };
    }
    for (const entry of normalized) {
      if (!this.items.has(entry.key)) {
        this.items.set(entry.key, entry);
        changed += 1;
      }
    }
    return { changed, marked: true, total: this.items.size };
  }

  syncFromSource(path, source, report = null) {
    const normPath = bankFlagPath(path);
    if (!normPath || typeof source !== "string" || this.items.size === 0) return false;
    const tokens = bankTokenizeSource(normPath, source);
    if (!tokens || !tokens.month) return false;
    const byId = new Map();
    const byLineText = new Map();
    for (const row of tokens.rows || []) {
      if (row.bankId) byId.set(row.bankId, row);
      if (!row.bankId && row.lineText) byLineText.set(row.lineText, row);
    }
    let changed = false;
    for (const [key, item] of Array.from(this.items.entries())) {
      let matched = null;
      if (item.bankId && byId.has(item.bankId)) {
        matched = byId.get(item.bankId);
      } else if (!item.bankId && item.path === normPath && item.lineText && byLineText.has(item.lineText)) {
        matched = byLineText.get(item.lineText);
      }
      if (!matched) continue;
      const jsonRow = report ? bankJsonRowForToken(matched, report) : null;
      const updated = bankFlagEntryFromToken(matched, {
        path: normPath,
        flagTasks: jsonRow && Array.isArray(jsonRow.flag_tasks) ? jsonRow.flag_tasks : item.flagTasks,
      });
      if (updated && (
        updated.path !== item.path ||
        updated.line !== item.line ||
        updated.lineText !== item.lineText ||
        updated.category !== item.category ||
        updated.note !== item.note ||
        updated.acknowledged !== item.acknowledged ||
        JSON.stringify(updated.flagLinks) !== JSON.stringify(item.flagLinks) ||
        JSON.stringify(updated.flagTasks) !== JSON.stringify(item.flagTasks)
      )) {
        this.items.set(key, { ...item, ...updated, key });
        changed = true;
      }
    }
    return changed;
  }

  summary() {
    return bankFlagStagingPillModel(this.list());
  }
}

// Compute 1-based line range from an editor selection or cursor.
function bankFlagSelectionLines(editor, source, path) {
  const tokens = bankTokenizeSource(path, source);
  const rowsByLine = new Map((tokens.rows || []).map((row) => [row.line, row]));
  if (!editor || typeof editor.getCursor !== "function") {
    return { kind: "none", rows: [], cursorLine: null };
  }
  const cursor = editor.getCursor();
  const cursorLine1 = cursor && Number.isInteger(cursor.line) ? cursor.line + 1 : null;
  let selections = [];
  try {
    if (typeof editor.listSelections === "function") {
      selections = editor.listSelections() || [];
    }
  } catch (_) {
    selections = [];
  }
  const selectedLines = [];
  let hasRange = false;
  for (const sel of Array.isArray(selections) ? selections : []) {
    if (!sel || !sel.anchor || !sel.head) continue;
    const anchor = sel.anchor;
    const head = sel.head;
    if (anchor.line === head.line && anchor.ch === head.ch) continue;
    hasRange = true;
    const forward = anchor.line < head.line || (anchor.line === head.line && anchor.ch <= head.ch);
    const start = forward ? anchor : head;
    const end = forward ? head : anchor;
    let endLine0 = end.line;
    if (end.ch === 0 && end.line > start.line) {
      endLine0 -= 1;
    }
    for (let line0 = start.line; line0 <= endLine0; line0 += 1) {
      const line1 = line0 + 1;
      if (!selectedLines.includes(line1)) selectedLines.push(line1);
    }
  }
  if (hasRange) {
    selectedLines.sort((a, b) => a - b);
    const rows = selectedLines
      .map((line) => rowsByLine.get(line))
      .filter(Boolean)
      .map((token) => bankFlagEntryFromToken(token, { path }))
      .filter(Boolean);
    return { kind: "selection", rows, cursorLine: cursorLine1 };
  }
  const row = cursorLine1 ? rowsByLine.get(cursorLine1) : null;
  return {
    kind: "cursor",
    rows: row ? [bankFlagEntryFromToken(row, { path })].filter(Boolean) : [],
    cursorLine: cursorLine1,
  };
}

function bankFlagCountedRows(path, source, cursorLine1Based, count) {
  const n = Number.isInteger(count) && count > 0 ? count : 1;
  const tokens = bankTokenizeSource(path, source);
  const rows = (tokens.rows || []).filter((row) => row.line >= cursorLine1Based);
  if (rows.length === 0 || rows[0].line !== cursorLine1Based) {
    return [];
  }
  return rows
    .slice(0, n)
    .map((token) => bankFlagEntryFromToken(token, { path }))
    .filter(Boolean);
}

function bankFlagBuildEnvelope(options = {}) {
  const rows = (Array.isArray(options.rows) ? options.rows : []).map((row) => ({
    path: bankFlagPath(row.path),
    line: Number(row.line),
    line_text: String(row.lineText ?? row.line_text ?? ""),
    bank_id: row.bankId ? bankFlagNormalizeHexId(row.bankId) : (row.bank_id || null),
  }));
  const envelope = {
    schema_version: BANK_FLAG_SCHEMA_VERSION,
    rows,
  };
  if (typeof options.note === "string" && options.note.trim()) {
    envelope.note = options.note.trim();
  }
  if (options.mode === "append" && typeof options.append === "string" && options.append.trim()) {
    envelope.append = options.append.trim();
  } else {
    if (typeof options.route === "string" && options.route.trim()) {
      envelope.route = options.route.trim();
    }
    if (typeof options.title === "string" && options.title.trim()) {
      envelope.title = options.title.trim();
    }
  }
  if (typeof options.expect === "string" && options.expect.trim()) {
    envelope.expect = options.expect.trim();
  }
  return envelope;
}

function bankFlagDecodeResponse(stdout, stderr) {
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined ? "" : stdout));
  } catch (_) {
    return {
      ok: false,
      code: "bad-json",
      message: `${BANK_FLAG_COMMAND_LABEL} returned output that is not JSON.`,
      detail: typeof statsFirstLine === "function" ? statsFirstLine(stderr) : "",
    };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: "bad-shape",
      message: `${BANK_FLAG_COMMAND_LABEL} returned an unexpected JSON shape.`,
      detail: typeof statsFirstLine === "function" ? statsFirstLine(stderr) : "",
    };
  }
  if (body.schema_version !== BANK_FLAG_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "schema-mismatch",
      message: `${BANK_FLAG_COMMAND_LABEL} returned schema ${String(body.schema_version)}, expected ${BANK_FLAG_SCHEMA_VERSION}.`,
      detail: typeof statsFirstLine === "function" ? statsFirstLine(stderr) : "",
    };
  }
  if (body.ok === false) {
    const inner = body.error && typeof body.error === "object" && !Array.isArray(body.error)
      ? body.error
      : {};
    return {
      ok: false,
      code: typeof inner.code === "string" && inner.code ? inner.code : "bob-error",
      message: (typeof inner.message === "string" && inner.message) ||
        (typeof body.error === "string" && body.error) ||
        `${BANK_FLAG_COMMAND_LABEL} failed.`,
      detail: typeof statsFirstLine === "function" ? statsFirstLine(stderr) : "",
      agentTodo: bankFlagAgentTodo(body.agent_todo),
    };
  }
  if (body.ok !== true || !body.task || typeof body.task !== "object") {
    return {
      ok: false,
      code: "bad-shape",
      message: `${BANK_FLAG_COMMAND_LABEL} returned an incomplete response.`,
      detail: typeof statsFirstLine === "function" ? statsFirstLine(stderr) : "",
    };
  }
  return {
    ok: true,
    report: {
      schema_version: BANK_FLAG_SCHEMA_VERSION,
      dry_run: body.dry_run === true,
      changed: body.changed === true,
      task: {
        path: String(body.task.path || ""),
        line: Number.isInteger(body.task.line) ? body.task.line : 1,
        id: String(body.task.id || ""),
        title: String(body.task.title || ""),
        target: String(body.task.target || ""),
        created: body.task.created === true,
        appended: body.task.appended === true,
        created_at: String(body.task.created_at || ""),
      },
      rows: Array.isArray(body.rows) ? body.rows : [],
      changes: Array.isArray(body.changes) ? body.changes : [],
      write_images: Array.isArray(body.write_images) ? body.write_images : [],
    },
  };
}

function bankFlagSha256Hex(value) {
  if (typeof snapshotServiceSha256Hex === "function") {
    return snapshotServiceSha256Hex(value);
  }
  try {
    const crypto = require("crypto");
    if (crypto && typeof crypto.createHash === "function") {
      const hash = crypto.createHash("sha256");
      if (value && typeof value === "object") hash.update(Buffer.from(value));
      else hash.update(String(value ?? ""), "utf8");
      return hash.digest("hex");
    }
  } catch (_) {}
  return "";
}

function bankFlagIsSha256Hex(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

function bankFlagBuildUndoPlan(writeImages, preimagesByPath) {
  if (!Array.isArray(writeImages) || writeImages.length === 0) {
    return { ok: false, reason: "no-write-images" };
  }
  const restores = [];
  const map = preimagesByPath instanceof Map ? preimagesByPath : new Map();
  for (const image of writeImages) {
    if (!image || typeof image.path !== "string" || !image.path) {
      return { ok: false, reason: "bad-image" };
    }
    if (!bankFlagIsSha256Hex(image.before_sha256) || !bankFlagIsSha256Hex(image.after_sha256)) {
      return { ok: false, reason: "bad-hash" };
    }
    const path = bankFlagPath(image.path);
    const captured = map.get(path);
    if (!captured || typeof captured.text !== "string") {
      return { ok: false, reason: "missing-preimage", path };
    }
    const beforeHash = String(captured.sha256 || bankFlagSha256Hex(captured.bytes ?? captured.text)).toLowerCase();
    if (beforeHash !== image.before_sha256.toLowerCase()) {
      return { ok: false, reason: "preimage-mismatch", path };
    }
    restores.push({
      path,
      beforeText: captured.text,
      beforeSha256: image.before_sha256.toLowerCase(),
      afterSha256: image.after_sha256.toLowerCase(),
    });
  }
  return { ok: true, restores };
}

function bankFlagDefaultHomeFromFrontmatter(frontmatter) {
  const raw = frontmatter && typeof frontmatter.parent === "string" ? frontmatter.parent.trim() : "";
  if (!raw) return "cash";
  let cleaned = raw;
  if (cleaned.startsWith("[[") && cleaned.endsWith("]]")) {
    cleaned = cleaned.slice(2, -2);
  }
  const pipe = cleaned.indexOf("|");
  if (pipe >= 0) cleaned = cleaned.slice(0, pipe);
  const hash = cleaned.indexOf("#");
  if (hash >= 0) cleaned = cleaned.slice(0, hash);
  cleaned = cleaned.trim().replace(/\.md$/i, "");
  if (!cleaned || /^bank$/i.test(cleaned) || /^root$/i.test(cleaned)) return "cash";
  return cleaned;
}

function bankFlagDestinationPills(options = {}) {
  const defaultHome = bankFlagRouteFromPath(options.defaultHome || "cash") || "cash";
  const pills = [];
  const seen = new Set();
  const pushRoute = (route, extras = {}) => {
    const clean = bankFlagRouteFromPath(route);
    if (!clean || seen.has(clean.toLowerCase())) return;
    if (/^(?:bank|root)$/i.test(clean)) return;
    seen.add(clean.toLowerCase());
    pills.push({ route: clean, label: clean.split("/").pop() || clean, ...extras });
  };
  pushRoute(defaultHome, { isDefault: true });
  if (options.hasKelly === true) {
    pushRoute("kelly", { isKelly: true });
  }
  for (const recent of Array.isArray(options.recentHomes) ? options.recentHomes : []) {
    if (pills.length >= 1 + BANK_FLAG_MAX_RECENT_HOMES + (options.hasKelly ? 1 : 0)) break;
    pushRoute(recent, { isRecent: true });
  }
  if (typeof options.selectedHome === "string" && options.selectedHome.trim()) {
    pushRoute(options.selectedHome, { isCustom: true });
  }
  return pills;
}

function bankFlagIsValidHomePath(path, frontmatter = null) {
  const norm = bankFlagPath(path);
  if (!norm || !/\.md$/i.test(norm)) return false;
  if (/^(?:bank|root)\.md$/i.test(norm)) return false;
  if (/^(?:bank|done|ref|archive)\//i.test(norm)) return false;
  const stem = (norm.split("/").pop() || "").replace(/\.md$/i, "");
  if (/^\d{8}$/.test(stem) || /^\d{4}-\d{2}-\d{2}$/.test(stem)) return false;
  if (frontmatter && typeof frontmatter === "object") {
    const rawType = typeof frontmatter.type === "string" ? frontmatter.type : JSON.stringify(frontmatter.type || "");
    if (/\b(?:prose|notebook|album|ref)\b/i.test(rawType)) return false;
  }
  return true;
}

function bankFlagDestinationCandidates(options = {}) {
  const seen = new Map();
  const add = (path, label, kind, hue = "") => {
    const norm = bankFlagPath(path);
    if (!norm || !bankFlagIsValidHomePath(norm)) return;
    const route = bankFlagRouteFromPath(norm);
    const key = route.toLowerCase();
    if (seen.has(key)) return;
    seen.set(key, { path: norm, route, label: label || route, kind, hue: hue || "" });
  };
  for (const area of Array.isArray(options.areas) ? options.areas : []) {
    if (!area || !area.path) continue;
    add(area.path, area.title || area.stem || bankFlagRouteFromPath(area.path), "area", area.hue || "");
  }
  for (const prj of Array.isArray(options.projects) ? options.projects : []) {
    if (!prj || !prj.path) continue;
    if (prj.state === "done" || prj.state === "canceled" || prj.status === "done" || prj.status === "canceled") continue;
    add(prj.path, prj.title || prj.stem || bankFlagRouteFromPath(prj.path), "project", "");
  }
  for (const fallback of Array.isArray(options.fallback) ? options.fallback : []) {
    if (!fallback || !fallback.path) continue;
    add(fallback.path, fallback.label || fallback.basename || bankFlagRouteFromPath(fallback.path), fallback.kind || "note", fallback.hue || "");
  }
  const query = String(options.query || "").trim().toLowerCase();
  const list = Array.from(seen.values());
  const filtered = query
    ? list.filter((item) => `${item.route} ${item.label} ${item.kind}`.toLowerCase().includes(query))
    : list;
  return filtered.sort((a, b) => a.route.localeCompare(b.route));
}

function bankFlagEditorIsVimNormal(view) {
  try {
    const cm = typeof schemaDoubleEqualsResolveCm === "function"
      ? schemaDoubleEqualsResolveCm(view)
      : (view && view.editor && view.editor.cm && view.editor.cm.cm ? view.editor.cm.cm : null);
    if (!cm || typeof schemaDoubleEqualsVimSnapshot !== "function") return false;
    const snap = schemaDoubleEqualsVimSnapshot(cm);
    return Boolean(
      snap &&
      snap.readable === true &&
      snap.insertMode !== true &&
      snap.visualMode !== true &&
      snap.replaceMode !== true,
    );
  } catch (_) {
    return false;
  }
}
