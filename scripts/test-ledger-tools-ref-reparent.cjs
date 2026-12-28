// api.refReparent v1 (reparent-service phase of
// plan:202612/ref_reparent_obsidian_gestures.md): argv and environment,
// mobile and old-binary refusals, the landed schema-1 envelope with its
// partial-success semantics through the real bobSpawnJson wrapper,
// capability settlement on the per-bob-path cache, and the cached residence
// candidates with their filtering, ranking, and current row.
const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");

class TestPlugin {
  constructor(app) { this.app = app; }
  registerEditorExtension() {}
  registerMarkdownPostProcessor() {}
  registerEvent(ref) { return ref; }
}

const Platform = { isDesktopApp: true };
const StateEffect = { define: () => { const type = { of(value) { return { type, value, is: (other) => other === type }; } }; return type; } };
const StateField = { define: (spec) => ({ stateField: true, spec }) };
class WidgetType {}
class RangeSetBuilder { add() {} finish() { return []; } }
const Decoration = { none: [], widget: (o) => o, replace: (spec) => ({ spec, range: (from, to) => ({ from, to }) }), set: (r) => r };
const EditorView = {
  decorations: { from: () => ({}) },
  editorAttributes: { of: (v) => v, from: () => ({}) },
};
const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Notice: class {}, Plugin: TestPlugin, Platform,
    normalizePath: (value) => value, editorInfoField: {}, editorLivePreviewField: {},
  };
  if (request === "@codemirror/state") return { Prec: { highest: (v) => v }, StateEffect, StateField, RangeSetBuilder };
  if (request === "@codemirror/view") return { Decoration, WidgetType, EditorView, ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

async function flush() {
  for (let i = 0; i < 48; i += 1) await Promise.resolve();
}

function makeApp() {
  return {
    vault: {
      adapter: { basePath: "/fixture-vault" },
      getMarkdownFiles: () => [],
      getAbstractFileByPath: () => null,
      on: () => ({}),
    },
    metadataCache: { on: () => ({}), getFileCache: () => null },
    workspace: { on: () => ({}), onLayoutReady: () => {}, getLeavesOfType: () => [], activeLeaf: null },
  };
}

function makePlugin({ bobPath = "/fixture/bin/bob" } = {}) {
  const plugin = new LedgerToolsPlugin(makeApp(), {});
  plugin.registerEvent = () => {};
  plugin.registerInterval = () => {};
  plugin.__bobPath = bobPath;
  plugin.apiStatsBobPath = () => ({ path: plugin.__bobPath, source: "candidate" });
  plugin.statsVaultBasePath = () => "/fixture-vault";
  plugin.propertyEditorRefreshDrawers = () => {};
  plugin.setupPropertyUpdate();
  const realSpawn = plugin.propertySpawnJson;
  plugin.propertySpawnJson = () => new Promise(() => {});
  plugin.setupPropertyCapabilityRouting();
  plugin.propertySpawnJson = realSpawn;
  plugin.propertyCapabilityFlight = null;
  plugin.propertyCapabilityContractFlight = null;
  plugin.propertyCapabilityByBobPath.clear();
  return plugin;
}

function teardown(plugin) {
  try { plugin.teardownPropertyCapabilityRouting(); } catch (_) {}
  try { plugin.teardownRefReparent(); } catch (_) {}
  try { plugin.teardownPropertyUpdate(); } catch (_) {}
}

// Confirm the capability on the current bob path without spawning.
function confirmCapability(plugin) {
  const { entry } = plugin.propertyCapabilityEntry();
  entry.refReparent = "confirmed";
}

// --- Fixtures in the landed schema-1 shape ---

function referenceResult(overrides = {}) {
  return {
    requested: "ref/papers/attention.md",
    path: "ref/papers/attention.md",
    title: "Attention Is All You Need",
    outcome: "moved",
    ownership: "live_task",
    from: { route: "reading", kind: "area", label: "reading.md", matched: "stem" },
    to: { route: "sase_blog", kind: "project", label: "sase_blog.md", matched: "stem" },
    task: { from: "reading.md", to: "sase_blog.md", block_id: "ref-attention", from_line: 4, to_line: 9 },
    note: { path: "ref/papers/attention.md", parent_before: "[[reading]]", parent_after: "[[sase_blog]]", embed_before: null, embed_after: null },
    follow_ups: { moved: [], stayed: [] },
    marker: null,
    repaired_files: [],
    relocated: false,
    needs_reconcile: false,
    related_family: [],
    undo: { label: "move back", argv: ["bob", "ref", "reparent", "ref/papers/attention.md", "reading"] },
    undo_hint: null,
    ...overrides,
  };
}

function envelope(overrides = {}) {
  return {
    ok: true,
    schema_version: 1,
    command: "ref reparent",
    mode: "live",
    changed: true,
    applied: true,
    committed: true,
    references: [referenceResult()],
    commit: { sha: "abc123", subject: "bob ref reparent attention -> sase_blog", paths: [] },
    sync: { ok: true, files_committed: 0, pushed: true, conflicts: [], error: null },
    warnings: [],
    error: null,
    applied_paths: ["reading.md", "sase_blog.md", "ref/papers/attention.md"],
    deferred_paths: [],
    recovery: "/fixture-vault/.bob/recovery/1",
    ...overrides,
  };
}

function capture(body, { exitCode = null, stderr = "" } = {}) {
  return H.refReparentCaptureOutput(typeof body === "string" ? body : JSON.stringify(body), stderr, exitCode);
}

function execStub(handler) {
  const calls = [];
  const execFile = (command, args, options, callback) => {
    calls.push({ command, args, options });
    handler(callback, args);
    return { stdin: { write() {}, end() {}, on() {} }, on() {} };
  };
  return { calls, execFile };
}

// --- argv ---

test("argv is the single form with -f json, -d only for previews, never -o", () => {
  const live = H.refReparentArgs("ref/papers/attention.md", "sase_blog");
  assert.deepEqual(live.args, ["ref", "reparent", "ref/papers/attention.md", "sase_blog", "-f", "json"]);
  const dry = H.refReparentArgs({ path: "ref/papers/attention.md" }, "[[sase_blog]]", { dryRun: true });
  assert.deepEqual(dry.args, ["ref", "reparent", "ref/papers/attention.md", "sase_blog", "-f", "json", "-d"]);
  assert.ok(!live.args.includes("-o") && !live.args.includes("--offline"));
  assert.equal(H.refReparentArgs("ref/a.md", "\"[[sase_blog|Blog]]\"").route, "sase_blog");
  assert.equal(H.refReparentArgs("ref/a.md", "sase_blog.md").route, "sase_blog");
  assert.equal(H.refReparentArgs("", "sase_blog").code, "missing");
  assert.equal(H.refReparentArgs("ref/a.md", "").code, "missing");
  assert.equal(H.refReparentArgs("/abs/ref/a.md", "x").code, "invalid_path");
  assert.equal(H.refReparentArgs("../a.md", "x").code, "invalid_path");
  assert.equal(H.refReparentArgs("-rf.md", "x").code, "invalid_path");
  assert.equal(H.refReparentArgs("ref/a.pdf", "x").code, "invalid_path");
  assert.equal(H.refReparentArgs("ref/a.md", "-o").code, "invalid_route", "flag-like routes never reach argv");
  assert.equal(H.refReparentArgs("ref/a.md", "adventures/").code, "invalid_route");
  assert.equal(H.refReparentArgs("ref/a.md", "a b").code, "invalid_route");
  assert.equal(H.refReparentArgs("ref/a.md", "root").code, "invalid_route", "the vault root hub is never a residence");
});

// --- Envelope decode and classification ---

test("the landed envelope decodes; versions and shapes are named failures", () => {
  assert.equal(H.refReparentDecodeEnvelope(envelope()).ok, true);
  assert.equal(H.refReparentDecodeEnvelope(envelope({ schema_version: 2 })).code, "bad-version");
  assert.equal(H.refReparentDecodeEnvelope(envelope({ command: "task merge" })).code, "bad-shape");
  assert.equal(H.refReparentDecodeEnvelope(envelope({ applied: ["a.md"] })).code, "bad-shape", "applied is a boolean here");
  assert.equal(H.refReparentDecodeEnvelope(envelope({ references: [{ path: "x" }] })).code, "bad-shape");
  assert.equal(H.refReparentDecodeEnvelope(envelope({ ok: false, error: null })).code, "bad-shape");
  assert.equal(H.refReparentDecodeEnvelope([]).code, "bad-shape");
});

test("previews and applies classify from bob's own report", () => {
  const preview = H.refReparentClassify(capture(envelope({ mode: "dry_run", applied: false, committed: false })), { dryRun: true, notePath: "ref/papers/attention.md" });
  assert.equal(preview.status, "previewed");
  assert.equal(preview.ok, true);
  assert.equal(preview.nothingWritten, true);
  assert.equal(preview.refresh, false);
  assert.equal(preview.reference.to.route, "sase_blog");

  const applied = H.refReparentClassify(capture(envelope()), { notePath: "ref/papers/attention.md" });
  assert.equal(applied.status, "applied");
  assert.equal(applied.ok, true);
  assert.equal(applied.refresh, true);
  assert.equal(applied.nothingWritten, false);
  assert.deepEqual(applied.moveBack, { label: "move back", route: "reading" });
  assert.equal(applied.report.commit.sha, "abc123", "the full report is preserved");

  const same = H.refReparentClassify(capture(envelope({ changed: false, applied: false, committed: false, references: [referenceResult({ outcome: "unchanged" })] })), {});
  assert.equal(same.status, "unchanged");
  assert.equal(same.nothingWritten, true);
  assert.equal(same.moveBack, null);
});

test("refusals keep the offer; applied failures never look like refusals", () => {
  const refused = H.refReparentClassify(capture(envelope({
    ok: false, changed: false, applied: false, committed: false, references: [],
    error: { code: "terminal_project", message: "project 'old' is done", hint: "choose an eligible root area, open project, or inbox", candidates: [] },
  }), { exitCode: 1 }), {});
  assert.equal(refused.status, "refused");
  assert.equal(refused.code, "terminal_project");
  assert.equal(refused.hint, "choose an eligible root area, open project, or inbox");
  assert.equal(refused.nothingWritten, true);
  assert.equal(refused.refresh, false);

  const partial = H.refReparentClassify(capture(envelope({
    ok: false, committed: false, deferred_paths: ["ref/papers/attention.md"],
    error: { code: "partial_apply", message: "vault changed; applied [reading.md]", hint: null, candidates: [] },
  }), { exitCode: 1 }), {});
  assert.equal(partial.status, "partial");
  assert.equal(partial.applied, true);
  assert.equal(partial.refresh, true);
  assert.equal(partial.nothingWritten, false);
  assert.deepEqual(partial.deferredPaths, ["ref/papers/attention.md"]);

  const uncommitted = H.refReparentClassify(capture(envelope({
    ok: false, committed: false,
    error: { code: "commit_failed", message: "files were applied, but the local commit failed: lock", hint: "do not replay the move automatically", candidates: [] },
  }), { exitCode: 1 }), {});
  assert.equal(uncommitted.status, "uncommitted");
  assert.equal(uncommitted.ok, false);
  assert.equal(uncommitted.refresh, true);

  const syncFailed = H.refReparentClassify(capture(envelope({
    ok: false, sync: { ok: false, files_committed: 0, pushed: false, conflicts: ["reading.md"], error: null },
    error: { code: "post_sync_conflict", message: "post-sync conflict in reading.md", hint: "run bob vault-sync", candidates: [] },
  }), { exitCode: 1 }), {});
  assert.equal(syncFailed.status, "sync_failed");
  assert.equal(syncFailed.committed, true);
  assert.equal(syncFailed.sync.conflicts[0], "reading.md");
  assert.equal(syncFailed.nothingWritten, false);
});

test("unreadable or versioned output after an apply is uncertain, never 'nothing changed'", () => {
  const junk = H.refReparentClassify(capture("panicked at plan.rs", { exitCode: 101 }), {});
  assert.equal(junk.status, "unknown");
  assert.equal(junk.uncertain, true);
  assert.equal(junk.refresh, true);
  assert.equal(junk.nothingWritten, false);

  const junkPreview = H.refReparentClassify(capture("garbage"), { dryRun: true });
  assert.equal(junkPreview.status, "failed");
  assert.equal(junkPreview.nothingWritten, true);

  const future = H.refReparentClassify(capture(envelope({ schema_version: 2 })), {});
  assert.equal(future.code, "bad-version");
  assert.equal(future.applied, true, "a readable applied flag survives a version mismatch");
  assert.equal(future.refresh, true);

  const futureNoWrite = H.refReparentClassify(capture(envelope({ schema_version: 2, applied: false })), {});
  assert.equal(futureNoWrite.nothingWritten, true);

  const timeout = H.refReparentClassify({ ok: false, code: "timeout", message: "timed out" }, {});
  assert.equal(timeout.status, "unknown");
  assert.equal(timeout.refresh, true);
  assert.match(timeout.message, /may still have applied/);
  const timeoutPreview = H.refReparentClassify({ ok: false, code: "timeout" }, { dryRun: true });
  assert.equal(timeoutPreview.nothingWritten, true);
});

test("an old binary's clap refusal reads as update-bob, not as an uncertain write", () => {
  const old = H.refReparentClassify(capture("", { exitCode: 2, stderr: "error: unrecognized subcommand 'reparent'" }), {});
  assert.equal(old.status, "unavailable");
  assert.equal(old.code, "unsupported");
  assert.equal(old.message, H.REF_REPARENT_UPDATE_BOB_MESSAGE);
  assert.equal(old.nothingWritten, true);
  const missing = H.refReparentClassify({ ok: false, code: "bob-not-found", message: "bob was not found" }, {});
  assert.equal(missing.status, "unavailable");
  assert.equal(missing.nothingWritten, true);
});

// --- The real spawn wrapper ---

test("the real spawn wrapper keeps a nonzero-exit failure report intact", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    confirmCapability(plugin);
    const body = envelope({
      ok: false, committed: true,
      sync: { ok: false, files_committed: 0, pushed: false, conflicts: [], error: "push rejected" },
      error: { code: "post_sync_failed", message: "push rejected", hint: "run bob vault-sync", candidates: [] },
    });
    const stub = execStub((callback) => callback({ code: 1 }, JSON.stringify(body), "warning: push rejected\n"));
    const result = await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: stub.execFile });
    assert.equal(stub.calls.length, 1);
    assert.equal(stub.calls[0].command, "/fixture/bin/bob");
    assert.deepEqual(stub.calls[0].args, ["ref", "reparent", "ref/papers/attention.md", "sase_blog", "-f", "json"]);
    assert.equal(stub.calls[0].options.env.BOB_DIR, "/fixture-vault");
    assert.equal(stub.calls[0].options.env.NO_COLOR, "1");
    assert.equal(stub.calls[0].options.timeout, H.REF_REPARENT_APPLY_TIMEOUT_MS);
    assert.equal(result.status, "sync_failed");
    assert.equal(result.exitCode, 1);
    assert.equal(result.applied, true);
    assert.equal(result.refresh, true);
    assert.deepEqual(result.report, body, "nothing is dropped between decoder and API");
    assert.equal(result.reference.title, "Attention Is All You Need");

    const dryStub = execStub((callback) => callback(null, JSON.stringify(envelope({ mode: "dry_run", applied: false, committed: false })), ""));
    const preview = await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", { dryRun: true }, { execFile: dryStub.execFile });
    assert.equal(preview.status, "previewed");
    assert.equal(dryStub.calls[0].args.at(-1), "-d");
    assert.equal(dryStub.calls[0].options.timeout, H.REF_REPARENT_PREVIEW_TIMEOUT_MS);
  } finally {
    teardown(plugin);
  }
});

test("one apply per reference at a time; previews never take the lock", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    confirmCapability(plugin);
    let release = null;
    const stub = execStub((callback) => { release = () => callback(null, JSON.stringify(envelope()), ""); });
    const first = plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: stub.execFile });
    await flush();
    const second = await plugin.apiRefReparent("ref/papers/attention.md", "other", {}, { execFile: stub.execFile });
    assert.equal(second.status, "busy");
    assert.equal(second.nothingWritten, true);
    assert.equal(stub.calls.length, 1, "the second gesture never spawned");
    release();
    assert.equal((await first).status, "applied");
    const again = execStub((callback) => callback(null, JSON.stringify(envelope()), ""));
    assert.equal((await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: again.execFile })).status, "applied");
  } finally {
    teardown(plugin);
  }
});

test("mobile and known-old binaries refuse without spawning", async () => {
  const plugin = makePlugin();
  try {
    const stub = execStub(() => assert.fail("must not spawn"));
    Platform.isDesktopApp = false;
    const mobile = await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: stub.execFile });
    assert.equal(mobile.status, "unavailable");
    assert.equal(mobile.code, "desktop_only");
    assert.equal(mobile.message, H.REF_REPARENT_MOBILE_MESSAGE);
    assert.equal(plugin.refReparentAvailability().status, "desktop_only");
    assert.equal((await plugin.refReparentLoadCandidates({}, { execFile: stub.execFile })).status, "unavailable");

    Platform.isDesktopApp = true;
    const { entry } = plugin.propertyCapabilityEntry();
    entry.refReparent = "absent";
    const old = await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: stub.execFile });
    assert.equal(old.code, "unsupported");
    assert.equal(old.message, H.REF_REPARENT_UPDATE_BOB_MESSAGE);
    const invalid = await plugin.apiRefReparent("ref/papers/attention.md", "-o", {}, { execFile: stub.execFile });
    assert.equal(invalid.status, "invalid");
    assert.equal(stub.calls.length, 0);
  } finally {
    Platform.isDesktopApp = true;
    teardown(plugin);
  }
});

test("the ledger api exposes a callable, versioned refReparent namespace", () => {
  const plugin = makePlugin();
  try {
    const api = plugin.refReparentApi();
    assert.equal(typeof api, "function");
    assert.equal(api.version, 1);
    assert.equal(api.capability, "props_ref_reparent_v1");
    for (const name of ["available", "probe", "preview", "apply", "candidates", "candidatesSnapshot", "invalidateCandidates", "rows", "describe"]) {
      assert.equal(typeof api[name], "function", name);
    }
    assert.ok(Object.isFrozen(api));
    assert.equal(plugin.refReparentApi(), api, "one stable namespace");
    assert.equal(api.available().available, false, "unknown capability is not available");
  } finally {
    teardown(plugin);
  }
});

// --- Capability ---

function catalogBody(features) {
  return { schema_version: 1, ok: true, protocol: 1, bob_version: "0.0.0-test", features, sections: [], roots: [], aliases: [], entries: [], excluded: [] };
}
const ALL_FEATURES = ["props_v1", "props_contract_v1", "props_ref_contract_v1", "props_prose_contract_v1", "props_ref_reparent_v1"];
const PRE_REPARENT = ["props_v1", "props_contract_v1", "props_ref_contract_v1", "props_prose_contract_v1"];
const catalogStub = (features) => execStub((callback) => callback(null, JSON.stringify(catalogBody(features)), ""));

test("capability helpers classify catalogs and positive-only show evidence", () => {
  assert.deepEqual(H.refReparentClassifyCatalogOutcome({ ok: true, report: catalogBody(ALL_FEATURES) }), { status: "confirmed" });
  assert.equal(H.refReparentClassifyCatalogOutcome({ ok: true, report: catalogBody(PRE_REPARENT) }).status, "absent");
  assert.equal(H.refReparentClassifyCatalogOutcome({ ok: false, code: "timeout" }).status, "unconfirmed");
  assert.equal(H.refReparentReportHasCapability({ capabilities: ["props_v1", "props_ref_contract_v1", "props_ref_reparent_v1"] }), true);
  assert.equal(H.refReparentReportHasCapability({ capabilities: ["props_v1"] }), false);
  assert.equal(H.refReparentReportHasCapability(null), false);
});

test("one lifecycle catalog probe confirms reparent beside both contracts", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    const stub = catalogStub(ALL_FEATURES);
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("setup", { execFile: stub.execFile }), "probing");
    await flush();
    const state = plugin.propertyCapabilityState();
    assert.equal(state.contract, "confirmed");
    assert.equal(state.refContract, "confirmed");
    assert.equal(state.refReparent, "confirmed");
    assert.deepEqual(plugin.refReparentAvailability(), { available: true, status: "confirmed", message: "", key: "candidate:/fixture/bin/bob" });
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("file-open", { execFile: stub.execFile }), "confirmed");
    assert.equal(stub.calls.length, 1, "settled paths never re-probe");
  } finally {
    teardown(plugin);
  }
});

test("a pre-reparent binary re-probes only to the bound; an explicit probe finds an upgrade", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    const old = catalogStub(PRE_REPARENT);
    for (let i = 0; i < H.PROPERTY_CAPABILITY_MAX_PROBE_ATTEMPTS; i += 1) {
      assert.equal(plugin.schedulePropertyCapabilityContractProbe(`event-${i}`, { execFile: old.execFile }), "probing");
      await flush();
    }
    assert.equal(plugin.propertyCapabilityState().refReparent, "absent");
    assert.equal(plugin.propertyCapabilityState().refContract, "confirmed", "the reference contract stays confirmed");
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("later", { execFile: old.execFile }), "confirmed");
    assert.equal(old.calls.length, H.PROPERTY_CAPABILITY_MAX_PROBE_ATTEMPTS, "no endless lifecycle probing");
    const availability = plugin.refReparentAvailability();
    assert.equal(availability.available, false);
    assert.equal(availability.message, H.REF_REPARENT_UPDATE_BOB_MESSAGE);

    const upgraded = catalogStub(ALL_FEATURES);
    const probed = await plugin.refReparentProbeCapability({ execFile: upgraded.execFile });
    assert.equal(upgraded.calls.length, 1);
    assert.equal(probed.available, true);
  } finally {
    teardown(plugin);
  }
});

test("transient failures stay unconfirmed and never revoke a confirmed path", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    const bad = execStub((callback) => callback(null, "not json", ""));
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("setup", { execFile: bad.execFile }), "probing");
    await flush();
    assert.equal(plugin.propertyCapabilityState().refReparent, "unconfirmed");
    assert.equal(plugin.refReparentAvailability().available, false);

    const { entry } = plugin.propertyCapabilityEntry();
    entry.refReparent = "confirmed";
    entry.refContract = "absent"; // keeps the schedule probing
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("again", { execFile: bad.execFile }), "probing");
    await flush();
    assert.equal(plugin.propertyCapabilityState().refReparent, "confirmed");
    assert.equal(plugin.refReparentAvailability().available, true);
  } finally {
    teardown(plugin);
  }
});

test("bob path changes invalidate availability and discard stale responses", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    let release = null;
    const held = execStub((callback) => { release = () => callback(null, JSON.stringify(catalogBody(ALL_FEATURES)), ""); });
    assert.equal(plugin.schedulePropertyCapabilityContractProbe("setup", { execFile: held.execFile }), "probing");
    plugin.__bobPath = "/fixture/bin/bob-b";
    release();
    await flush();
    assert.equal(plugin.propertyCapabilityState().refReparent, "unknown", "another binary's answer is discarded");
    assert.equal(plugin.propertyCapabilityState("candidate:/fixture/bin/bob").refReparent, "unknown");
    confirmCapability(plugin);
    assert.equal(plugin.refReparentAvailability().available, true);
    plugin.__bobPath = "/fixture/bin/bob-c";
    assert.equal(plugin.refReparentAvailability().available, false, "a new bob path starts unconfirmed");
  } finally {
    teardown(plugin);
  }
});

test("show reports add positive evidence; needs-bob records absence", () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    plugin.propertyCapabilityNoteShowOutcome({ ok: true, report: { ok: true, schema_version: 1, capabilities: ["props_v1"] } });
    assert.equal(plugin.propertyCapabilityState().refReparent, "unknown", "ordinary notes never establish absence");
    plugin.propertyCapabilityNoteShowOutcome({ ok: true, report: { ok: true, schema_version: 1, note_kind: "reference", capabilities: ["props_v1", "props_ref_contract_v1", "props_ref_reparent_v1"] } });
    assert.equal(plugin.propertyCapabilityState().refReparent, "confirmed");
    plugin.propertyCapabilityNoteShowOutcome({ ok: false, code: "needs-bob" });
    assert.equal(plugin.propertyCapabilityState().refReparent, "absent");
  } finally {
    teardown(plugin);
  }
});

// --- Residence candidates ---

function targetsReport() {
  return {
    ok: true,
    bob_dir: "/fixture-vault",
    count: 10,
    targets: [
      { route: "mac_inbox", name: "mac_inbox", label: "mac_inbox.md", kind: "inbox", is_default: true, status: null, relative_path: "mac_inbox.md", project_name_aliases: [] },
      { route: "reading", name: "reading", label: "reading.md", kind: "area", is_default: false, status: null, relative_path: "reading.md", project_name_aliases: [], parent: "root" },
      { route: "writing", name: "writing", label: "writing.md", kind: "area", is_default: false, status: null, relative_path: "writing.md", project_name_aliases: [] },
      { route: "alpha", name: "alpha", label: "alpha.md", kind: "project", is_default: false, status: "wip", relative_path: "alpha.md", project_name_aliases: [], parent: "writing" },
      { route: "sase_blog", name: "sase_blog", label: "sase_blog.md", kind: "project", is_default: false, status: "waiting", relative_path: "sase_blog.md", project_name_aliases: ["blog"], parent: "reading" },
      { route: "zeta", name: "zeta", label: "zeta.md", kind: "project", is_default: false, status: "wip", relative_path: "zeta.md", project_name_aliases: [], parent: "[[reading]]" },
      { route: "shipped", name: "shipped", label: "shipped.md", kind: "project", is_default: false, status: "done", relative_path: "shipped.md", project_name_aliases: [] },
      { route: "about_abby", name: "about_abby", label: "about_abby.md", kind: "notebook", is_default: false, status: null, relative_path: "about_abby.md", project_name_aliases: [], title: "About Abby" },
      { route: "adventures/", name: "adventures/", label: "Adventure", kind: "record", is_default: false, status: null, relative_path: "adventures/", project_name_aliases: [], type: "adventure" },
      { route: "root", name: "root", label: "root.md", kind: "area", is_default: false, status: null, relative_path: "root.md", project_name_aliases: [] },
    ],
  };
}

test("only root inbox, area, and open project residences are candidates", () => {
  const { all, targets } = H.refReparentCandidatesFromReport(targetsReport());
  assert.equal(all.length, 10);
  assert.deepEqual(targets.map((row) => row.route), ["mac_inbox", "reading", "writing", "alpha", "sase_blog", "zeta"]);
  assert.equal(H.refReparentTargetEligible({ route: "x", kind: "project", status: "canceled", relative_path: "x.md" }), false);
  assert.equal(H.refReparentTargetEligible({ route: "x", kind: "project", status: "wip", relative_path: "nested/x.md" }), false);
  assert.equal(H.refReparentTargetEligible({ route: "X Y", kind: "area" }), false);
  assert.equal(targets.find((row) => row.route === "zeta").parent, "reading", "parent links normalize to routes");
});

test("rows pin a disabled current parent, rank its project children, then keep bob's order", () => {
  const snapshot = H.refReparentCandidatesFromReport(targetsReport());
  const ranked = H.refReparentCandidateRows(snapshot, { currentParent: "[[reading]]" });
  assert.deepEqual(ranked.rows.map((row) => row.route), ["reading", "sase_blog", "zeta", "mac_inbox", "writing", "alpha"]);
  assert.equal(ranked.rows[0].current, true);
  assert.equal(ranked.rows[0].disabled, true);
  assert.equal(ranked.rows[0].eligible, true);
  assert.equal(ranked.rows[1].child, true);
  assert.equal(ranked.total, 5, "the current row is not counted as a choice");

  const ineligible = H.refReparentCandidateRows(snapshot, { currentParent: "shipped" });
  assert.equal(ineligible.rows[0].route, "shipped");
  assert.equal(ineligible.rows[0].eligible, false, "a terminal current parent still pins");
  assert.equal(ineligible.rows[0].kind, "project");
  const gone = H.refReparentCandidateRows(snapshot, { currentParent: "deleted_note" });
  assert.equal(gone.rows[0].route, "deleted_note");
  assert.equal(gone.rows[0].kind, null);

  const query = H.refReparentCandidateRows(snapshot, { currentParent: "reading", query: "BLOG" });
  assert.deepEqual(query.rows.map((row) => row.route), ["reading", "sase_blog"], "aliases match case-insensitively");
  const limited = H.refReparentCandidateRows(snapshot, { currentParent: "reading", limit: 2 });
  assert.deepEqual(limited.rows.map((row) => row.route), ["reading", "sase_blog", "zeta"]);
  assert.equal(limited.total, 5);
  const none = H.refReparentCandidateRows(snapshot, {});
  assert.equal(none.current, null);
  assert.deepEqual(none.rows.map((row) => row.route), ["mac_inbox", "reading", "writing", "alpha", "sase_blog", "zeta"]);
});

test("candidates load once per explicit open, filter from cache, and refetch only on demand", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    const stub = execStub((callback) => callback(null, JSON.stringify(targetsReport()), ""));
    assert.equal(plugin.refReparentCandidatesSnapshot().status, "cold");
    const first = plugin.refReparentLoadCandidates({}, { execFile: stub.execFile });
    const dup = plugin.refReparentLoadCandidates({}, { execFile: stub.execFile });
    assert.equal(first, dup, "one flight per bob path");
    assert.equal(plugin.refReparentCandidatesSnapshot().status, "loading");
    const ready = await first;
    assert.equal(ready.status, "ready");
    assert.equal(ready.targets.length, 6);
    assert.equal(stub.calls.length, 1);
    assert.deepEqual(stub.calls[0].args, ["capture-targets", "-f", "json"]);
    assert.equal(stub.calls[0].options.env.BOB_DIR, "/fixture-vault");

    plugin.refReparentApi().rows(plugin.refReparentCandidatesSnapshot(), { query: "zeta" });
    await plugin.refReparentLoadCandidates({}, { execFile: stub.execFile });
    assert.equal(stub.calls.length, 1, "a fresh cache and filtering never spawn");

    plugin.refReparentInvalidateCandidates();
    assert.equal(plugin.refReparentCandidatesSnapshot().stale, true);
    await plugin.refReparentLoadCandidates({}, { execFile: stub.execFile });
    assert.equal(stub.calls.length, 2);
    await plugin.refReparentLoadCandidates({ force: true }, { execFile: stub.execFile });
    assert.equal(stub.calls.length, 3);

    const failing = execStub((callback) => callback({ code: 1 }, "", "boom"));
    const kept = await plugin.refReparentLoadCandidates({ force: true }, { execFile: failing.execFile });
    assert.equal(kept.status, "ready", "a failed reload keeps the last good rows");
    assert.equal(kept.targets.length, 6);
    assert.equal(kept.error.code, "bad-json");
  } finally {
    teardown(plugin);
  }
});

test("candidate loads from a switched bob path or a torn-down session are discarded", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    let release = null;
    const held = execStub((callback) => { release = () => callback(null, JSON.stringify(targetsReport()), ""); });
    const pending = plugin.refReparentLoadCandidates({}, { execFile: held.execFile });
    await flush();
    plugin.__bobPath = "/fixture/bin/bob-b";
    release();
    const result = await pending;
    assert.equal(result.status, "cold", "rows from another binary never land");

    const again = execStub((callback) => { release = () => callback(null, JSON.stringify(targetsReport()), ""); });
    const second = plugin.refReparentLoadCandidates({}, { execFile: again.execFile });
    await flush();
    plugin.teardownRefReparent();
    release();
    await second;
    assert.equal(plugin.refReparentCandidatesSnapshot().status, "cold");
  } finally {
    teardown(plugin);
  }
});

test("an applied reparent invalidates cached candidates; a refusal does not", async () => {
  Platform.isDesktopApp = true;
  const plugin = makePlugin();
  try {
    confirmCapability(plugin);
    const targets = execStub((callback) => callback(null, JSON.stringify(targetsReport()), ""));
    await plugin.refReparentLoadCandidates({}, { execFile: targets.execFile });
    const refuse = execStub((callback) => callback({ code: 1 }, JSON.stringify(envelope({
      ok: false, changed: false, applied: false, committed: false, references: [],
      error: { code: "unknown_parent", message: "no area or project named 'x'", hint: null, candidates: [] },
    })), ""));
    await plugin.apiRefReparent("ref/papers/attention.md", "x", {}, { execFile: refuse.execFile });
    assert.equal(plugin.refReparentCandidatesSnapshot().stale, false);
    const apply = execStub((callback) => callback(null, JSON.stringify(envelope()), ""));
    await plugin.apiRefReparent("ref/papers/attention.md", "sase_blog", {}, { execFile: apply.execFile });
    assert.equal(plugin.refReparentCandidatesSnapshot().stale, true);
  } finally {
    teardown(plugin);
  }
});

// --- Consequence and toast wording ---

test("wording follows bob's report: now lives under, move back, honest partials", () => {
  const applied = H.refReparentDescribe(H.refReparentClassify(capture(envelope({
    references: [referenceResult({ follow_ups: { moved: [], stayed: ["^fu-1", "^fu-2"] }, relocated: true })],
  })), { notePath: "ref/papers/attention.md" }));
  assert.equal(applied.tone, "success");
  assert.equal(applied.headline, "Attention Is All You Need now lives under sase_blog.");
  assert.ok(applied.lines.includes("Moved the reading task to sase_blog; the embed and parent followed."));
  assert.ok(applied.lines.includes("2 follow-ups stayed in reading."));
  assert.ok(applied.lines.includes("Relocated today's Pomodoro link."));
  assert.deepEqual(applied.moveBack, { label: "move back", route: "reading" });
  assert.ok(!/undo/i.test(applied.toast), "never promises exact undo");

  const frontmatter = H.refReparentDescribe(H.refReparentClassify(capture(envelope({
    mode: "dry_run", applied: false, committed: false,
    references: [referenceResult({ outcome: "frontmatter_updated", ownership: "frontmatter_owned", task: null, undo: null })],
  })), { dryRun: true }));
  assert.equal(frontmatter.tone, "info");
  assert.deepEqual(frontmatter.lines, ["Updates parent: only; no live reading task."]);

  assert.deepEqual(
    H.refReparentConsequenceLines(referenceResult({ follow_ups: { moved: ["^a"], stayed: ["^b"] } }), "preview").slice(1),
    ["1 follow-up moves too.", "1 follow-up stays in reading."],
  );
  assert.deepEqual(
    H.refReparentConsequenceLines(referenceResult({ follow_ups: { moved: [], stayed: ["^b", "^c"] } }), "preview").slice(1),
    ["2 follow-ups stay in reading."],
  );
  const archived = H.refReparentConsequenceLines(referenceResult({ ownership: "archived_task" }), "preview");
  assert.deepEqual(archived, ["Moves the closed reading task into sase_blog's archive."]);
  assert.deepEqual(
    H.refReparentConsequenceLines(referenceResult({ repaired_files: ["reading.md", "ref/papers/attention.md", "sase_blog.md"] }), "preview"),
    ["Moves the reading task to sase_blog; the embed and parent follow."],
    "the moved files themselves are not reported as extra repairs",
  );
  assert.deepEqual(
    H.refReparentConsequenceLines(referenceResult({ repaired_files: ["reading.md", "sase_blog.md", "ref/papers/sibling.md"] }), "applied").at(-1),
    "Also updated 1 other file.",
  );
  const repaired = H.refReparentConsequenceLines(referenceResult({ outcome: "repaired", repaired_files: ["sase_blog.md"] }), "applied");
  assert.deepEqual(repaired, ["Repaired the reading-task embed and parent under sase_blog."]);

  const unchanged = H.refReparentDescribe(H.refReparentClassify(capture(envelope({ changed: false, applied: false, committed: false, references: [referenceResult({ outcome: "unchanged" })] })), {}));
  assert.equal(unchanged.headline, "Attention Is All You Need already lives under sase_blog.");

  const refused = H.refReparentDescribe(H.refReparentClassify(capture(envelope({
    ok: false, changed: false, applied: false, committed: false, references: [],
    error: { code: "open_archived_task", message: "the reading task is archived but open", hint: "reopen or close it first", candidates: [] },
  })), { notePath: "ref/papers/attention.md" }));
  assert.equal(refused.tone, "error");
  assert.equal(refused.headline, "Couldn't move attention: the reading task is archived but open");
  assert.equal(refused.refresh, false);

  const partial = H.refReparentDescribe(H.refReparentClassify(capture(envelope({
    ok: false, committed: false, warnings: ["partial files remain uncommitted: lock"],
    error: { code: "partial_apply", message: "vault changed", hint: null, candidates: [] },
  })), {}));
  assert.equal(partial.tone, "warning");
  assert.equal(partial.refresh, true);
  assert.match(partial.toast, /recovery\/1/);
  assert.match(partial.toast, /partial files remain uncommitted/);

  const synced = H.refReparentDescribe(H.refReparentClassify(capture(envelope({
    ok: false, error: { code: "post_sync_failed", message: "push rejected", hint: "run bob vault-sync", candidates: [] },
  })), {}));
  assert.equal(synced.headline, "Attention Is All You Need now lives under sase_blog, but vault sync failed.");

  const unknown = H.refReparentDescribe(H.refReparentClassify({ ok: false, code: "timeout" }, {}));
  assert.equal(unknown.tone, "warning");
  assert.equal(unknown.refresh, true);
  assert.match(unknown.toast, /Refresh before trying again/);
});

test("ref reparent excludes configured vault.root_file=life and treats decoy root as an ordinary route", () => {
  const { helpers: L } = require("./vault-root-test-helper.cjs").loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  assert.equal(L.refReparentArgs("ref/a.md", "life").code, "invalid_route");
  assert.equal(L.refReparentArgs("ref/a.md", "root").ok, true);
  assert.equal(L.refReparentTargetEligible({ route: "life", kind: "area", relative_path: "life.md" }), false);
  assert.equal(L.refReparentTargetEligible({ route: "root", kind: "area", relative_path: "root.md" }), true);
  assert.equal(L.refReparentTargetEligible({ route: "life", kind: "area", relative_path: "sub/life.md" }), false);
  const report = targetsReport();
  report.targets.push({
    route: "life", name: "life", label: "life.md", kind: "area",
    is_default: false, status: null, relative_path: "life.md", project_name_aliases: [],
  });
  const { targets } = L.refReparentCandidatesFromReport(report);
  assert.equal(targets.some((row) => row.route === "life"), false);
  assert.equal(targets.some((row) => row.route === "root"), true);
});
