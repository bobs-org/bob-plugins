// Reference reparent model (reparent-service phase of
// plan:202612/ref_reparent_obsidian_gestures.md). Pure helpers behind
// `api.refReparent`: the `bob ref reparent` argv, the landed schema-1
// envelope decoder (bob-cli `src/native/highlights_ref/reparent/report.rs`),
// result classification, residence candidate filtering and ranking, and the
// consequence and toast wording. Nothing here spawns bob or writes the vault.
//
// The envelope keeps bob's partial-success semantics: `applied` and
// `committed` are booleans, a report can carry `ok: false` after files were
// applied, and the process exits nonzero in that case. Classification keeps
// the full report and separates a refusal (nothing written) from applied but
// uncommitted, partially applied, and sync-failed outcomes, so callers
// refresh and never retry or restore over an applied move.
const REF_REPARENT_API_VERSION = 1;
const REF_REPARENT_SCHEMA_VERSION = 1;
const REF_REPARENT_COMMAND = "ref reparent";
const REF_REPARENT_LABEL = "bob ref reparent";
const REF_REPARENT_CAPABILITY = "props_ref_reparent_v1";
const REF_REPARENT_MOBILE_MESSAGE = "↗ changing where a reference lives needs the desktop app";
const REF_REPARENT_UPDATE_BOB_MESSAGE = "Update bob to change where a reference lives.";
// Literal rather than BOB_SPAWN_TIMEOUT_MS: that constant is declared in a
// later fragment and is not initialized when this one loads.
const REF_REPARENT_PREVIEW_TIMEOUT_MS = 20000;
// Online applies wait for the vault maintenance lock (up to a minute in
// bob) and run both sync cycles, so they get a longer budget than reads.
const REF_REPARENT_APPLY_TIMEOUT_MS = 120000;
const REF_REPARENT_CANDIDATE_KINDS = Object.freeze(["inbox", "area", "project"]);
const REF_REPARENT_TERMINAL_STATUSES = Object.freeze(["done", "canceled", "cancelled"]);
// The vault root note is a hub every parent chain ends at, never a residence.
const REF_REPARENT_ROOT_HUB_ROUTES = Object.freeze([vaultRootStem()]);
const REF_REPARENT_CANDIDATE_TTL_MS = 5 * 60 * 1000;
const REF_REPARENT_ROUTE_PATTERN = /^[a-z0-9_][a-z0-9_-]*$/;
// Statuses whose result reports success to the caller.
const REF_REPARENT_OK_STATUSES = Object.freeze(["previewed", "unchanged", "applied"]);

function refReparentIsObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function refReparentText(value) {
  return typeof value === "string" ? value : "";
}

// A vault-relative Markdown path for the reference note, or "" when the
// input cannot be one. Accepts a path string or a file-like `{ path }`.
function refReparentNotePath(value) {
  try {
    const raw = typeof value === "string" ? value : refReparentText(value && value.path);
    const path = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!path) return "";
    if (path.startsWith("/") || path.startsWith("-") || path.startsWith("~")) return "";
    if (/^[a-zA-Z]:/.test(path) || path.includes("\0")) return "";
    if (!/\.md$/i.test(path)) return "";
    if (path.split("/").some((part) => !part || part === "." || part === "..")) return "";
    return path;
  } catch (_error) {
    return "";
  }
}

// The route stem named by a parent value: a bare route, `route.md`, or a
// `[[route]]` / `[[route|alias]]` link. Returns "" for empty input. The
// stem is returned as written; `refReparentRouteValid` decides eligibility.
function refReparentRouteOf(value) {
  try {
    let text = typeof value === "string" ? value.trim() : "";
    if (!text) return "";
    text = text.replace(/^["']|["']$/g, "").trim();
    const wiki = text.match(/^\[\[([^\]]*)\]\]$/);
    if (wiki) text = wiki[1];
    text = text.split("|")[0].split("#")[0].trim();
    text = text.replace(/\.md$/i, "").trim();
    return text;
  } catch (_error) {
    return "";
  }
}

// Residences are root-level route tokens: lowercase letters, digits, `_`,
// and `-`, never a nested path, a flag-like token, or the vault root hub.
function refReparentRouteValid(route) {
  return typeof route === "string"
    && REF_REPARENT_ROUTE_PATTERN.test(route)
    && !REF_REPARENT_ROOT_HUB_ROUTES.includes(route);
}

// argv for one single-form reparent. Never a shell string: bobSpawnJson
// passes the array to execFile. Online applies follow bob's normal sync
// behavior (no `-o`); previews add `-d`.
function refReparentArgs(notePath, route, options = {}) {
  const opts = refReparentIsObject(options) ? options : {};
  const rawPath = typeof notePath === "string" ? notePath : refReparentText(notePath && notePath.path);
  const path = refReparentNotePath(notePath);
  const target = refReparentRouteOf(route);
  if (!rawPath.trim() || !target) {
    return { ok: false, code: "missing", message: "Changing where a reference lives needs the reference and a parent." };
  }
  if (!path) {
    return { ok: false, code: "invalid_path", message: "That reference path is not a vault Markdown note." };
  }
  if (!refReparentRouteValid(target)) {
    return { ok: false, code: "invalid_route", message: `${target} is not a root area, project, or inbox route.` };
  }
  const args = ["ref", "reparent", path, target, "-f", "json"];
  if (opts.dryRun === true) args.push("-d");
  return { ok: true, args, notePath: path, route: target };
}

// Spawn adapter: bobSpawnJson's failure path keeps only a few named fields,
// so this decoder never fails. It hands the parsed body (or the parse
// failure) to `refReparentClassify`, which owns every verdict. A full
// report therefore survives a nonzero exit and `ok: false`.
function refReparentCaptureOutput(stdout, stderr, exitCode = null) {
  const text = String(stdout === undefined || stdout === null ? "" : stdout);
  const errText = String(stderr === undefined || stderr === null ? "" : stderr);
  let body = null;
  let parsed = false;
  try {
    if (text.trim()) {
      body = JSON.parse(text);
      parsed = true;
    }
  } catch (_error) {
    parsed = false;
    body = null;
  }
  return {
    ok: true,
    report: {
      parsed,
      body,
      stdoutEmpty: !text.trim(),
      stderr: errText.slice(0, 4000),
      detail: statsFirstLine(errText),
      exitCode: Number.isInteger(exitCode) ? exitCode : null,
    },
  };
}

// Old binaries reject the subcommand through clap before writing anything.
function refReparentLooksUnsupported(stderr) {
  return /unrecognized subcommand|unknown subcommand|unexpected argument|invalid subcommand/i.test(String(stderr || ""));
}

function refReparentReferenceValid(item) {
  return refReparentIsObject(item)
    && typeof item.path === "string" && item.path
    && typeof item.outcome === "string" && item.outcome
    && typeof item.ownership === "string"
    && refReparentIsObject(item.to) && typeof item.to.route === "string";
}

// Validate one parsed body against the landed schema-1 envelope.
function refReparentDecodeEnvelope(body) {
  if (!refReparentIsObject(body)) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned an unexpected JSON shape.` };
  }
  if (body.schema_version !== REF_REPARENT_SCHEMA_VERSION) {
    return { ok: false, code: "bad-version", message: `${REF_REPARENT_LABEL} returned an unsupported schema version.` };
  }
  if (body.command !== REF_REPARENT_COMMAND) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned another command's report.` };
  }
  for (const key of ["ok", "changed", "applied", "committed"]) {
    if (typeof body[key] !== "boolean") {
      return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned a report without ${key}.` };
    }
  }
  if (!Array.isArray(body.references) || !body.references.every(refReparentReferenceValid)) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned malformed references.` };
  }
  if (body.sync !== undefined && body.sync !== null && !refReparentIsObject(body.sync)) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned a malformed sync report.` };
  }
  if (body.error !== undefined && body.error !== null && !refReparentIsObject(body.error)) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} returned a malformed error.` };
  }
  if (body.ok === false && !refReparentIsObject(body.error)) {
    return { ok: false, code: "bad-shape", message: `${REF_REPARENT_LABEL} reported a failure without an error.` };
  }
  return { ok: true, envelope: body };
}

function refReparentStrings(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

// The reference result matching the requested note, else the first one.
function refReparentPickReference(envelope, notePath) {
  const list = envelope && Array.isArray(envelope.references) ? envelope.references : [];
  return list.find((item) => item && item.path === notePath) || list[0] || null;
}

function refReparentResultBase(context) {
  const ctx = refReparentIsObject(context) ? context : {};
  return {
    ok: false,
    status: "failed",
    code: "failed",
    message: `${REF_REPARENT_LABEL} failed.`,
    hint: null,
    detail: "",
    dryRun: ctx.dryRun === true,
    notePath: refReparentText(ctx.notePath),
    route: refReparentText(ctx.route),
    changed: false,
    applied: false,
    committed: false,
    uncertain: false,
    nothingWritten: true,
    refresh: false,
    reference: null,
    report: null,
    candidates: [],
    warnings: [],
    appliedPaths: [],
    deferredPaths: [],
    recovery: null,
    sync: null,
    moveBack: null,
    exitCode: null,
  };
}

function refReparentFinish(result) {
  const out = result;
  out.ok = REF_REPARENT_OK_STATUSES.includes(out.status);
  out.nothingWritten = !out.applied && !out.uncertain;
  out.refresh = out.applied || out.uncertain;
  return out;
}

// Classify one spawn outcome into the API result. `outcome` is the
// bobSpawnJson result (`{ ok: true, report: capture }` from the adapter, or
// a transport failure). Never throws.
function refReparentClassify(outcome, context = {}) {
  const result = refReparentResultBase(context);
  try {
    const live = !result.dryRun;
    if (!refReparentIsObject(outcome)) {
      result.status = live ? "unknown" : "failed";
      result.uncertain = live;
      return refReparentFinish(result);
    }
    result.exitCode = Number.isInteger(outcome.exitCode) ? outcome.exitCode : null;
    if (outcome.ok !== true) {
      const code = refReparentText(outcome.code) || "failed";
      result.code = code;
      result.detail = refReparentText(outcome.detail);
      result.message = refReparentText(outcome.message) || result.message;
      if (code === "desktop_only") {
        result.status = "unavailable";
        result.message = REF_REPARENT_MOBILE_MESSAGE;
      } else if (code === "bob-not-found" || code === "unsupported") {
        result.status = "unavailable";
      } else if (code === "timeout" && live) {
        // A killed apply may already have written: never claim it did not.
        result.status = "unknown";
        result.uncertain = true;
        result.message = `${REF_REPARENT_LABEL} timed out; the move may still have applied.`;
        result.hint = "Refresh before trying again.";
      } else {
        result.status = "failed";
      }
      return refReparentFinish(result);
    }
    const capture = refReparentIsObject(outcome.report) ? outcome.report : {};
    result.exitCode = Number.isInteger(capture.exitCode) ? capture.exitCode : result.exitCode;
    result.detail = refReparentText(capture.detail);
    if (capture.parsed !== true) {
      if (refReparentLooksUnsupported(capture.stderr) || (capture.stdoutEmpty === true && capture.exitCode === 2)) {
        result.status = "unavailable";
        result.code = "unsupported";
        result.message = REF_REPARENT_UPDATE_BOB_MESSAGE;
        return refReparentFinish(result);
      }
      result.code = "bad-json";
      result.message = `${REF_REPARENT_LABEL} returned output that is not JSON.`;
      result.status = live ? "unknown" : "failed";
      result.uncertain = live;
      if (live) result.hint = "Refresh before trying again.";
      return refReparentFinish(result);
    }
    const decoded = refReparentDecodeEnvelope(capture.body);
    if (!decoded.ok) {
      const body = refReparentIsObject(capture.body) ? capture.body : {};
      result.code = decoded.code;
      result.message = decoded.message;
      result.applied = body.applied === true;
      // An unreadable report from an apply proves nothing unless bob said
      // outright that it applied nothing.
      result.uncertain = live && body.applied !== false;
      result.status = result.applied || result.uncertain ? "unknown" : "failed";
      if (result.applied || result.uncertain) result.hint = "Refresh before trying again.";
      return refReparentFinish(result);
    }
    const envelope = decoded.envelope;
    const reference = refReparentPickReference(envelope, result.notePath);
    result.report = envelope;
    result.reference = reference;
    result.changed = envelope.changed;
    result.applied = envelope.applied;
    result.committed = envelope.committed;
    result.warnings = refReparentStrings(envelope.warnings);
    result.appliedPaths = refReparentStrings(envelope.applied_paths);
    result.deferredPaths = refReparentStrings(envelope.deferred_paths);
    result.recovery = typeof envelope.recovery === "string" && envelope.recovery ? envelope.recovery : null;
    result.sync = refReparentIsObject(envelope.sync) ? envelope.sync : null;
    if (envelope.ok === true) {
      result.code = "";
      result.message = "";
      if (result.dryRun) result.status = envelope.changed ? "previewed" : "unchanged";
      else result.status = envelope.applied ? "applied" : "unchanged";
    } else {
      const error = envelope.error;
      result.code = refReparentText(error.code) || "bob-error";
      result.message = refReparentText(error.message) || `${REF_REPARENT_LABEL} reported an error.`;
      result.hint = typeof error.hint === "string" && error.hint ? error.hint : null;
      result.candidates = Array.isArray(error.candidates) ? error.candidates : [];
      if (!envelope.applied) result.status = "refused";
      else if (result.code === "partial_apply") result.status = "partial";
      else if (!envelope.committed) result.status = "uncommitted";
      else result.status = "sync_failed";
    }
    if (envelope.applied && reference && reference.undo && reference.from && typeof reference.from.route === "string") {
      result.moveBack = { label: "move back", route: reference.from.route };
    }
    return refReparentFinish(result);
  } catch (_error) {
    result.status = result.dryRun ? "failed" : "unknown";
    result.uncertain = !result.dryRun;
    return refReparentFinish(result);
  }
}

// A local refusal that never spawned (bad input, busy, capability absent).
function refReparentLocalResult(status, code, message, context = {}) {
  const result = refReparentResultBase(context);
  result.status = status;
  result.code = code;
  result.message = message;
  return refReparentFinish(result);
}

// --- Capability evidence (shared with 298v's per-bob-path cache) ---

// A successful catalog decides presence or absence; any failure stays
// unconfirmed so a transient problem never revokes a confirmed path.
function refReparentClassifyCatalogOutcome(outcome) {
  try {
    if (!refReparentIsObject(outcome)) return { status: "unconfirmed", reason: "no-outcome" };
    if (outcome.ok === true && refReparentIsObject(outcome.report)) {
      const features = Array.isArray(outcome.report.features) ? outcome.report.features : [];
      return features.includes(REF_REPARENT_CAPABILITY)
        ? { status: "confirmed" }
        : { status: "absent", reason: "missing-capability" };
    }
    return { status: "unconfirmed", reason: refReparentText(outcome.code) || "probe-failed" };
  } catch (_error) {
    return { status: "unconfirmed", reason: "classify-failed" };
  }
}

// Positive-only evidence from a reference note's `props show` report.
function refReparentReportHasCapability(report) {
  try {
    return Boolean(refReparentIsObject(report)
      && Array.isArray(report.capabilities)
      && report.capabilities.includes(REF_REPARENT_CAPABILITY));
  } catch (_error) {
    return false;
  }
}

// --- Residence candidates from `bob capture-targets -f json` ---

function refReparentCandidateArgs() {
  return ["capture-targets", "-f", "json"];
}

function refReparentDecodeTargets(stdout, stderr, exitCode = null) {
  let body = null;
  try {
    body = JSON.parse(String(stdout === undefined || stdout === null ? "" : stdout));
  } catch (_error) {
    return { ok: false, code: "bad-json", message: "bob capture-targets returned output that is not JSON.", detail: statsFirstLine(stderr) };
  }
  if (!refReparentIsObject(body) || body.ok !== true || !Array.isArray(body.targets)) {
    return { ok: false, code: "bad-shape", message: "bob capture-targets returned an unexpected JSON shape.", detail: statsFirstLine(stderr) };
  }
  return { ok: true, report: body, exitCode };
}

// The root-level residence classes `src/native/parent_notes.rs` resolves:
// the inbox, root areas, and non-terminal root projects. Notebooks,
// records, the root hub, and nested routes never qualify. The CLI dry run
// stays the authority for every other refusal.
function refReparentTargetEligible(target) {
  try {
    if (!refReparentIsObject(target)) return false;
    if (!REF_REPARENT_CANDIDATE_KINDS.includes(target.kind)) return false;
    if (!refReparentRouteValid(target.route)) return false;
    const relative = refReparentText(target.relative_path);
    if (relative && relative.includes("/")) return false;
    if (target.kind === "project") {
      const status = refReparentText(target.status).trim().toLowerCase();
      if (REF_REPARENT_TERMINAL_STATUSES.includes(status)) return false;
    }
    return true;
  } catch (_error) {
    return false;
  }
}

function refReparentNormalizeTarget(target, index) {
  const route = refReparentText(target && target.route);
  const label = refReparentText(target && target.label) || `${route}.md`;
  return {
    route,
    path: refReparentText(target && target.relative_path) || `${route}.md`,
    basename: route,
    label,
    kind: refReparentText(target && target.kind) || null,
    status: typeof (target && target.status) === "string" ? target.status : null,
    parent: refReparentRouteOf(target && target.parent) || null,
    aliases: refReparentStrings(target && target.project_name_aliases),
    eligible: refReparentTargetEligible(target),
    index: Number.isInteger(index) ? index : 0,
  };
}

// Normalize a capture-targets report into `{ all, targets }`: every routed
// row in bob's order, and the eligible residences among them.
function refReparentCandidatesFromReport(report) {
  const rows = refReparentIsObject(report) && Array.isArray(report.targets) ? report.targets : [];
  const all = [];
  rows.forEach((target, index) => {
    if (refReparentIsObject(target) && typeof target.route === "string" && target.route) {
      all.push(refReparentNormalizeTarget(target, index));
    }
  });
  return { all, targets: all.filter((row) => row.eligible) };
}

function refReparentRowMatches(row, tokens) {
  if (!tokens.length) return true;
  const hay = [row.route, row.label.replace(/\.md$/i, ""), ...row.aliases].join(" ").toLowerCase();
  return tokens.every((token) => hay.includes(token));
}

// Pure ranking over cached candidates; filtering never spawns bob. The
// current parent is pinned first as a disabled `current` row even when it
// is no longer eligible, then its direct project children (by each target's
// own `parent`), then the remaining matches in bob's stable order.
function refReparentCandidateRows(source, options = {}) {
  const opts = refReparentIsObject(options) ? options : {};
  const snapshot = refReparentIsObject(source) ? source : { targets: Array.isArray(source) ? source : [] };
  const targets = (Array.isArray(snapshot.targets) ? snapshot.targets : []).filter((row) => refReparentIsObject(row) && row.eligible !== false);
  const all = Array.isArray(snapshot.all) ? snapshot.all : targets;
  const current = refReparentRouteOf(opts.currentParent);
  const tokens = String(opts.query == null ? "" : opts.query).toLowerCase().split(/\s+/).filter(Boolean);
  const limit = Number.isInteger(opts.limit) && opts.limit > 0 ? opts.limit : Infinity;
  let currentRow = null;
  if (current && opts.pinCurrent !== false) {
    const known = targets.find((row) => row.route === current) || all.find((row) => row.route === current) || null;
    currentRow = known
      ? { ...known, current: true, disabled: true, child: false, eligible: targets.includes(known) }
      : { route: current, path: `${current}.md`, basename: current, label: `${current}.md`, kind: null, status: null, parent: null, aliases: [], index: -1, current: true, disabled: true, child: false, eligible: false };
  }
  const children = [];
  const rest = [];
  for (const row of targets) {
    if (current && row.route === current) continue;
    if (!refReparentRowMatches(row, tokens)) continue;
    const child = Boolean(current) && row.kind === "project" && row.parent === current;
    (child ? children : rest).push({ ...row, current: false, disabled: false, child });
  }
  const byIndex = (a, b) => (a.index - b.index) || (a.route < b.route ? -1 : a.route > b.route ? 1 : 0);
  children.sort(byIndex);
  rest.sort(byIndex);
  const ranked = [...children, ...rest];
  const rows = ranked.slice(0, limit);
  return {
    rows: currentRow ? [currentRow, ...rows] : rows,
    current: currentRow,
    total: ranked.length,
    query: tokens.join(" "),
  };
}

// --- Consequence and toast wording ---

function refReparentCount(count, singular, plural) {
  return `${count} ${count === 1 ? singular : plural}`;
}

// Consequence lines for one reference result. `tense` is "preview" for a
// dry run and "applied" after bob wrote.
function refReparentConsequenceLines(reference, tense = "preview") {
  const lines = [];
  if (!refReparentIsObject(reference)) return lines;
  const past = tense === "applied";
  const to = refReparentText(reference.to && reference.to.route);
  const from = refReparentText(reference.from && reference.from.route);
  const outcome = refReparentText(reference.outcome);
  const ownership = refReparentText(reference.ownership);
  if (outcome === "moved" && ownership === "archived_task") {
    lines.push(past ? `Moved the closed reading task into ${to}'s archive.` : `Moves the closed reading task into ${to}'s archive.`);
  } else if (outcome === "moved") {
    lines.push(past ? `Moved the reading task to ${to}; the embed and parent followed.` : `Moves the reading task to ${to}; the embed and parent follow.`);
  } else if (outcome === "frontmatter_updated") {
    lines.push(past ? "Updated parent: only; no live reading task." : "Updates parent: only; no live reading task.");
  } else if (outcome === "repaired") {
    lines.push(past ? `Repaired the reading-task embed and parent under ${to}.` : `Repairs the reading-task embed and parent under ${to}.`);
  }
  const followUps = refReparentIsObject(reference.follow_ups) ? reference.follow_ups : {};
  const moved = refReparentStrings(followUps.moved).length;
  const stayed = refReparentStrings(followUps.stayed).length;
  const agree = (count, verb) => (count === 1 ? `${verb}s` : verb);
  if (moved) lines.push(`${refReparentCount(moved, "follow-up", "follow-ups")} ${past ? "moved" : agree(moved, "move")} too.`);
  if (stayed) lines.push(`${refReparentCount(stayed, "follow-up", "follow-ups")} ${past ? "stayed" : agree(stayed, "stay")} in ${from || "the old parent"}.`);
  if (reference.relocated === true) lines.push(past ? "Relocated today's Pomodoro link." : "Relocates today's Pomodoro link.");
  // `repaired_files` lists every file whose bytes change, including the
  // reference and the task's source and destination; only name the rest.
  const task = refReparentIsObject(reference.task) ? reference.task : {};
  const note = refReparentIsObject(reference.note) ? reference.note : {};
  const own = new Set([reference.path, note.path, task.from, task.to]
    .filter((path) => typeof path === "string" && path)
    .map((path) => (/\.md$/i.test(path) ? path : `${path}.md`)));
  const others = refReparentStrings(reference.repaired_files).filter((path) => !own.has(path)).length;
  if (others && outcome !== "repaired") lines.push(`${past ? "Also updated" : "Also updates"} ${refReparentCount(others, "other file", "other files")}.`);
  return lines;
}

function refReparentTitleOf(result) {
  const reference = result && result.reference;
  const title = refReparentText(reference && reference.title).trim();
  if (title) return title;
  const path = refReparentText(result && result.notePath);
  return path ? path.split("/").pop().replace(/\.md$/i, "") : "This reference";
}

// Honest, report-driven wording for one API result: `{ tone, headline,
// lines, toast, refresh, moveBack }`. Success says "now lives under X";
// the only reverse action ever named is "move back", never undo.
function refReparentDescribe(result) {
  const res = refReparentIsObject(result) ? result : refReparentLocalResult("failed", "failed", `${REF_REPARENT_LABEL} failed.`);
  const title = refReparentTitleOf(res);
  const reference = res.reference;
  const to = refReparentText(reference && reference.to && reference.to.route) || refReparentText(res.route);
  const warnings = refReparentStrings(res.warnings);
  let tone = "error";
  let headline = res.message || `${REF_REPARENT_LABEL} failed.`;
  let lines = [];
  switch (res.status) {
    case "previewed":
      tone = "info";
      headline = `${title} will live under ${to}.`;
      lines = refReparentConsequenceLines(reference, "preview");
      break;
    case "applied":
      tone = "success";
      headline = `${title} now lives under ${to}.`;
      lines = refReparentConsequenceLines(reference, "applied");
      break;
    case "unchanged":
      tone = "info";
      headline = `${title} already lives under ${to}.`;
      break;
    case "refused":
      headline = `Couldn't move ${title}: ${res.message}`;
      if (res.hint) lines.push(res.hint);
      break;
    case "partial":
      tone = "warning";
      headline = `${title} only partly moved: ${res.message}`;
      lines.push(res.recovery ? `Check ${res.recovery} before retrying; bob does not replay the move.` : "Check the applied files before retrying; bob does not replay the move.");
      break;
    case "uncommitted":
      tone = "warning";
      headline = `${title} now lives under ${to}, but the local commit failed.`;
      lines = [...refReparentConsequenceLines(reference, "applied"), res.message];
      if (res.hint) lines.push(res.hint);
      break;
    case "sync_failed":
      tone = "warning";
      headline = `${title} now lives under ${to}, but vault sync failed.`;
      lines = [...refReparentConsequenceLines(reference, "applied"), res.message];
      if (res.hint) lines.push(res.hint);
      break;
    case "unknown":
      tone = "warning";
      headline = res.message || `${REF_REPARENT_LABEL} did not report back; the move may have applied.`;
      lines.push(res.hint || "Refresh before trying again.");
      break;
    default:
      tone = "error";
      headline = res.message || `${REF_REPARENT_LABEL} failed.`;
      if (res.hint) lines.push(res.hint);
  }
  if (["applied", "partial", "uncommitted", "sync_failed"].includes(res.status)) lines.push(...warnings);
  lines = lines.filter((line) => typeof line === "string" && line.trim());
  return {
    tone,
    headline,
    lines,
    toast: [headline, ...lines].join("\n"),
    refresh: res.refresh === true,
    moveBack: res.moveBack || null,
  };
}
