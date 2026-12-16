// Snapshot service model (pure). bob's `snapshots_v1` list and
// `snapshot_write_v1` keep JSON in, frozen values out. bob owns every version,
// digest, and drift; nothing here guesses one. The prose argument builders and
// decoders moved here from Bob Prose unchanged, so its wire stays identical.
const SNAPSHOT_SERVICE_READ_CAPABILITY = "snapshots_v1";
const SNAPSHOT_SERVICE_WRITE_CAPABILITY = "snapshot_write_v1";
const SNAPSHOT_SERVICE_LIST_SCHEMA_VERSION = 1;
const SNAPSHOT_SERVICE_LIST_TIMEOUT_MS = BOB_SPAWN_TIMEOUT_MS;
const SNAPSHOT_SERVICE_PREVIEW_TIMEOUT_MS = 60000;
const SNAPSHOT_SERVICE_WRITE_TIMEOUT_MS = 300000;
// Background list timing: the first read after layout, a refresh after a
// keep, focus, or a reference change, and a slower one after source edits.
const SNAPSHOT_SERVICE_START_DELAY_MS = 1500;
const SNAPSHOT_SERVICE_REFRESH_DELAY_MS = 400;
const SNAPSHOT_SERVICE_SOURCE_DELAY_MS = 2000;
// An older bob has no `bob snapshots`. Ask again only this often.
const SNAPSHOT_SERVICE_UNSUPPORTED_RETRY_MS = 10 * 60 * 1000;
const SNAPSHOT_SERVICE_REF_DIR = "ref/";
const SNAPSHOT_SERVICE_VERSION_TEXTS = Object.freeze(["kept", "damaged", "not_kept"]);
const SNAPSHOT_SERVICE_PENDING = Object.freeze(["queued", "elsewhere"]);
const SNAPSHOT_SERVICE_MEMBER_KEYS = Object.freeze(["added", "edited", "removed", "moved"]);

function snapshotServicePath(value) {
  if (typeof value !== "string") return "";
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "..")) return "";
  return path;
}

// A vault path with its `.md`, from a path or a route.
function snapshotServiceNotePath(value) {
  const path = snapshotServicePath(value);
  if (!path) return "";
  return /\.md$/i.test(path) ? path : `${path}.md`;
}

function snapshotServiceRoute(value) {
  return snapshotServicePath(value).replace(/\.md$/i, "");
}

function snapshotServiceIsReferencePath(value) {
  const path = snapshotServicePath(value);
  return Boolean(path && path.startsWith(SNAPSHOT_SERVICE_REF_DIR) && /\.md$/i.test(path));
}

function snapshotServiceCleanLabel(value) {
  if (value === undefined || value === null) return "";
  const text = String(value).replace(/\r\n/g, "\n").split("\n")[0] ?? "";
  if (/\r|\n/.test(String(value))) return null;
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (trimmed.length > 140) return null;
  return trimmed;
}

function snapshotServiceLabelValid(label) {
  if (label === undefined || label === null || String(label).trim() === "") return { ok: true, label: "" };
  const cleaned = snapshotServiceCleanLabel(label);
  if (cleaned === null) return { ok: false, code: "bad-label", message: "Label must be one line of at most 140 characters." };
  return { ok: true, label: cleaned };
}

function snapshotServiceProsePreviewArgs(notePath, options = {}) {
  const args = ["prose", "snapshot", notePath];
  if (typeof options.label === "string" && options.label) args.push("-l", options.label);
  if (options.markdownOnly === true) args.push("-m");
  if (typeof options.parent === "string" && options.parent.trim()) args.push("-P", options.parent.trim());
  args.push("-f", "json");
  return args;
}

function snapshotServiceProseWriteArgs(notePath, options = {}) {
  const args = ["prose", "snapshot", notePath, "-w"];
  if (typeof options.label === "string" && options.label) args.push("-l", options.label);
  if (options.markdownOnly === true) args.push("-m");
  if (typeof options.parent === "string" && options.parent.trim()) args.push("-P", options.parent.trim());
  if (typeof options.expect === "string" && options.expect.trim()) args.push("-e", options.expect.trim());
  if (typeof options.snapshotId === "string" && options.snapshotId.trim()) args.push("-s", options.snapshotId.trim());
  if (options.again === true) args.push("-a");
  args.push("-f", "json");
  return args;
}

// `bob snapshots keep NOTE`: a preview unless `write`. `-m` conflicts with
// every print flag in bob, so a Markdown-only request drops them here.
function snapshotServiceKeepArgs(notePath, options = {}) {
  const args = ["snapshots", "keep", notePath];
  if (options.write === true) args.push("-w");
  const markdownOnly = options.markdownOnly === true;
  const snapshotId = typeof options.snapshotId === "string" ? options.snapshotId.trim() : "";
  if (!snapshotId && typeof options.label === "string" && options.label) args.push("-l", options.label);
  if (markdownOnly) {
    args.push("-m");
  } else {
    if (typeof options.parent === "string" && options.parent.trim()) args.push("-P", options.parent.trim());
    if (snapshotId) args.push("-s", snapshotId);
    if (options.again === true) args.push("-a");
    if (options.closed === true) args.push("-C");
    if (options.showHidden === true) args.push("-U");
  }
  if (!snapshotId && typeof options.expect === "string" && options.expect.trim()) args.push("-e", options.expect.trim());
  args.push("-f", "json");
  return args;
}

function snapshotServiceListArgs() {
  return ["snapshots", "list", "-f", "json"];
}

// bob exits 2 when it refused and kept nothing, and 1 when the text was kept but
// its reading copy wasn't made. Only the first is a failure of the request.
function snapshotServiceDecodeCliJson(stdout, outcome = {}) {
  const exitCode = Number.isFinite(outcome.exitCode) ? outcome.exitCode : null;
  const stderr = String(outcome.stderr || "");
  let value = null;
  try {
    value = JSON.parse(String(stdout || ""));
  } catch (_) {
    const detail = stderr.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("{"))[0] || "";
    return { ok: false, code: "bad-json", message: detail || "bob returned invalid snapshot JSON." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, code: "bad-shape", message: "bob returned an invalid snapshot result." };
  }
  const version = value.version && typeof value.version === "object" ? value.version : null;
  if (!version) {
    const error = value.error && typeof value.error === "object" ? value.error : {};
    return {
      ok: false,
      code: String(error.code || "refused"),
      message: String(error.message || "bob kept nothing and gave no reason."),
      json: value,
      exitCode,
    };
  }
  return { ok: true, json: value, exitCode };
}

function snapshotServiceKeptFromStderr(stderr) {
  const events = [];
  for (const line of String(stderr || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const value = JSON.parse(trimmed);
      if (value && value.event === "version_kept") events.push(value);
    } catch (_) {}
  }
  return events.length ? events[events.length - 1] : null;
}

function snapshotServiceSha256Hex(value) {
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

// Obsidian's editor drops a BOM and turns CRLF into LF. Neither is a difference
// in the note's text; anything else is.
function snapshotServiceSameText(bytes, text) {
  try {
    const plain = (value) => String(value).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
    return plain(Buffer.from(bytes).toString("utf8")) === plain(text);
  } catch (_) {
    return false;
  }
}

// What one `bob snapshots keep` run means, typed. `state` is `kept` (a new
// version), `unchanged` (an existing one answers), `previewed`, `refused`
// (nothing kept), or `failed` (no answer). `kept` is bob's early event, so a
// lost answer after the keep still names the version.
function snapshotServiceKeepResult(raw, { preview = false } = {}) {
  const result = raw && typeof raw === "object" ? raw : {};
  const json = result.ok === true && result.json && typeof result.json === "object" ? result.json : null;
  const kept = result.kept && typeof result.kept === "object" ? result.kept : null;
  const exitCode = Number.isFinite(result.exitCode) ? result.exitCode : null;
  if (!json) {
    const refused = result.refused === true || Boolean(result.json && typeof result.json === "object");
    return Object.freeze({
      ok: false,
      state: refused ? "refused" : kept ? "kept" : "failed",
      code: String(result.code || "failed"),
      message: String(result.message || "bob could not finish the snapshot."),
      kind: typeof result.json?.error?.kind === "string" ? result.json.error.kind : "",
      exitCode,
      json: result.json || null,
      kept,
      subject: typeof kept?.subject === "string" ? kept.subject : "",
      target: typeof kept?.target === "string" ? kept.target : "",
      version: null,
      reading: null,
      readingState: "",
      sync: "",
      warnings: Object.freeze([]),
      disclosure: "",
    });
  }
  const version = json.version;
  const reading = json.reading && typeof json.reading === "object" ? json.reading : null;
  const state = preview ? "previewed" : version.unchanged === true ? "unchanged" : "kept";
  return Object.freeze({
    ok: true,
    state,
    code: "",
    message: "",
    kind: typeof json.kind === "string" ? json.kind : "",
    exitCode,
    json,
    kept,
    subject: typeof json.subject === "string" ? json.subject : "",
    target: typeof json.target === "string" ? json.target : "",
    version,
    reading,
    readingState: typeof reading?.state === "string" ? reading.state : "",
    sync: typeof json.sync === "string" ? json.sync : "",
    warnings: Object.freeze((Array.isArray(json.warnings) ? json.warnings : []).filter((line) => typeof line === "string" && line)),
    disclosure: typeof json.disclosure === "string" ? json.disclosure : "",
  });
}

function snapshotServiceObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function snapshotServiceCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function snapshotServiceMembers(value) {
  if (!snapshotServiceObject(value)) return null;
  const members = {};
  for (const key of SNAPSHOT_SERVICE_MEMBER_KEYS) members[key] = snapshotServiceCount(value[key]) ?? 0;
  return Object.freeze(members);
}

function snapshotServiceMeasure(value) {
  if (!snapshotServiceObject(value) || typeof value.unit !== "string" || !value.unit) return null;
  return Object.freeze({
    unit: value.unit,
    value: snapshotServiceCount(value.value),
    delta: Number.isInteger(value.delta) ? value.delta : null,
  });
}

function snapshotServiceDecodeReading(value) {
  if (!snapshotServiceObject(value)) return null;
  const path = snapshotServicePath(value.path);
  if (!path) return null;
  return Object.freeze({
    path,
    target: snapshotServiceRoute(value.target),
    options: Object.freeze((Array.isArray(value.options) ? value.options : []).filter((item) => typeof item === "string" && item)),
    status: typeof value.status === "string" ? value.status : "",
    measure: snapshotServiceMeasure(value.measure),
  });
}

function snapshotServiceDecodeVersion(value) {
  if (!snapshotServiceObject(value)) return null;
  if (typeof value.id !== "string" || !value.id.trim() || !Number.isInteger(value.ordinal) || value.ordinal < 1) return null;
  if (typeof value.captured !== "string" || !value.captured.trim()) return null;
  if (!SNAPSHOT_SERVICE_VERSION_TEXTS.includes(value.text)) return null;
  if (value.readings !== undefined && !Array.isArray(value.readings)) return null;
  const readings = [];
  for (const item of value.readings || []) {
    const reading = snapshotServiceDecodeReading(item);
    if (!reading) return null;
    readings.push(reading);
  }
  return Object.freeze({
    id: value.id,
    ordinal: value.ordinal,
    captured: value.captured,
    label: typeof value.label === "string" ? value.label : "",
    mode: ["reading", "markdown_only"].includes(value.mode) ? value.mode : "",
    text: value.text,
    store: ["prose", "notes"].includes(value.store) ? value.store : "",
    measure: snapshotServiceMeasure(value.measure),
    members: snapshotServiceMembers(value.members),
    readings: Object.freeze(readings),
    pending: SNAPSHOT_SERVICE_PENDING.includes(value.pending) ? value.pending : "",
    reference: snapshotServicePath(value.reference),
    recovered: typeof value.recovered === "string" ? value.recovered : "",
  });
}

function snapshotServiceDecodeLive(value) {
  if (value === null || value === undefined) return null;
  if (!snapshotServiceObject(value) || typeof value.changed !== "boolean") return undefined;
  const targets = {};
  if (snapshotServiceObject(value.targets)) {
    for (const [route, target] of Object.entries(value.targets)) {
      const key = snapshotServiceRoute(route);
      if (!key || !snapshotServiceObject(target) || typeof target.changed !== "boolean") continue;
      targets[key] = Object.freeze({
        changed: target.changed,
        unchangedSince: typeof target.unchanged_since === "string" ? target.unchanged_since : "",
        members: snapshotServiceMembers(target.members),
        measure: snapshotServiceMeasure(target.measure),
      });
    }
  }
  return Object.freeze({
    changed: value.changed,
    measureDelta: Number.isInteger(value.measure_delta) ? value.measure_delta : null,
    members: snapshotServiceMembers(value.members),
    targets: Object.freeze(targets),
  });
}

// One subject, or null when bob's row is not a complete v1 subject.
function snapshotServiceDecodeSubject(value) {
  if (!snapshotServiceObject(value) || !Array.isArray(value.versions)) return null;
  const subject = snapshotServicePath(value.subject);
  if (!subject || typeof value.kind !== "string" || !value.kind) return null;
  const live = snapshotServiceDecodeLive(value.live);
  if (live === undefined) return null;
  const seenIds = new Set();
  const seenOrdinals = new Set();
  const versions = [];
  for (const item of value.versions) {
    const version = snapshotServiceDecodeVersion(item);
    if (!version || seenIds.has(version.id) || seenOrdinals.has(version.ordinal)) return null;
    seenIds.add(version.id);
    seenOrdinals.add(version.ordinal);
    versions.push(version);
  }
  if (!versions.length) return null;
  versions.sort((left, right) => left.ordinal - right.ordinal);
  return Object.freeze({
    subject,
    route: snapshotServiceRoute(subject),
    kind: value.kind,
    created: typeof value.created === "string" ? value.created : "",
    versions: Object.freeze(versions),
    latest: versions[versions.length - 1],
    live,
  });
}

function snapshotServiceCapabilities(value) {
  return Object.freeze((Array.isArray(value) ? value : []).filter((item) => typeof item === "string" && item));
}

// True when this bob can list and keep every eligible kind.
function snapshotServiceSupported(capabilities) {
  return Array.isArray(capabilities)
    && capabilities.includes(SNAPSHOT_SERVICE_READ_CAPABILITY)
    && capabilities.includes(SNAPSHOT_SERVICE_WRITE_CAPABILITY);
}

function snapshotServiceUnsupportedStderr(stderr) {
  return /unrecognized subcommand|unexpected argument|invalid value .*snapshots/i.test(String(stderr || ""));
}

// `bob snapshots list -f json` for bobSpawnJson. An older bob has no such
// command: that is `unsupported`, an answer, not an error to retry.
function snapshotServiceDecodeList(stdout, stderr = "", exitCode = null) {
  const raw = String(stdout === undefined || stdout === null ? "" : stdout);
  let body = null;
  try {
    body = JSON.parse(raw);
  } catch (_) {
    if (snapshotServiceUnsupportedStderr(stderr)) {
      return { ok: false, code: "unsupported", message: "This bob has no `bob snapshots`.", detail: statsFirstLine(stderr) };
    }
    return { ok: false, code: "bad-json", message: "bob snapshots list returned output that is not JSON.", detail: statsFirstLine(stderr) };
  }
  if (!snapshotServiceObject(body) || body.command !== "snapshots.list") {
    return { ok: false, code: "bad-shape", message: "bob snapshots list returned an unexpected JSON shape.", detail: statsFirstLine(stderr) };
  }
  if (body.schema_version !== SNAPSHOT_SERVICE_LIST_SCHEMA_VERSION) {
    return {
      ok: false,
      code: "schema-mismatch",
      message: `bob snapshots list returned schema ${String(body.schema_version)}; this plugin reads schema ${SNAPSHOT_SERVICE_LIST_SCHEMA_VERSION}.`,
      detail: "",
    };
  }
  const capabilities = snapshotServiceCapabilities(body.capabilities);
  if (snapshotServiceObject(body.error)) {
    return {
      ok: false,
      code: typeof body.error.code === "string" && body.error.code ? body.error.code : "bob-error",
      message: typeof body.error.message === "string" && body.error.message ? body.error.message : "bob snapshots list failed.",
      detail: "",
      capabilities,
    };
  }
  if (!Array.isArray(body.subjects)) {
    return { ok: false, code: "bad-shape", message: "bob snapshots list returned no subjects.", detail: "" };
  }
  const subjects = [];
  let dropped = 0;
  for (const item of body.subjects) {
    const subject = snapshotServiceDecodeSubject(item);
    if (subject) subjects.push(subject);
    else dropped += 1;
  }
  void exitCode;
  return { ok: true, raw, report: snapshotServiceIndex({ capabilities, subjects, dropped }) };
}

// The cached list with its lookups. `subjectFor` and `readingFor` read only
// these maps, so a card can ask on every paint.
function snapshotServiceIndex({ capabilities = [], subjects = [], dropped = 0 } = {}) {
  const bySubject = new Map();
  const byRoute = new Map();
  const albumDirs = new Map();
  const byReading = new Map();
  for (const subject of subjects) {
    bySubject.set(subject.subject, subject);
    byRoute.set(subject.route, subject);
    if (subject.kind === "album") albumDirs.set(`${subject.route}/`, subject);
    for (const version of subject.versions) {
      for (const reading of version.readings) {
        byReading.set(reading.path, Object.freeze({ subject, version, reading }));
      }
    }
  }
  return Object.freeze({
    capabilities: snapshotServiceCapabilities(capabilities),
    subjects: Object.freeze([...subjects]),
    dropped,
    bySubject,
    byRoute,
    albumDirs,
    byReading,
  });
}

// The subject whose history covers this note: the note itself, or the album
// whose folder holds it (a track page or a record). Never spawns.
function snapshotServiceSubjectFor(report, value) {
  if (!report) return null;
  const route = snapshotServiceRoute(value);
  if (!route) return null;
  const direct = report.byRoute.get(route);
  if (direct) return direct;
  if (!report.albumDirs.size) return null;
  const parts = route.split("/");
  for (let end = parts.length - 1; end > 0; end -= 1) {
    const album = report.albumDirs.get(`${parts.slice(0, end).join("/")}/`);
    if (album) return album;
  }
  return null;
}

// The version a reading copy was printed from, by the reference note's path.
function snapshotServiceReadingFor(report, value) {
  if (!report) return null;
  const path = snapshotServicePath(value);
  return path ? report.byReading.get(path) || null : null;
}
