// Moving-label commit through `bob task relate` (phase commit of
// plan:202612/obsidian_moving_relations.md). Exercises the 429b entrypoint
// with a ledger bridge stub and in-memory disk/editor divergence.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");
const { parseRelationConfigYaml: parseYaml } = require("./relation-config-yaml-test-helper.cjs");
const vectors = require("../plugins/bob-navigation-hotkeys/scripts/fixtures/dependent_moves/vectors.json");

global.window = global.window || { setTimeout: (callback) => callback() };

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownView: EmptyClass,
      Modal: class extends ModalStub {},
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Platform: { isDesktopApp: true },
      Plugin: EmptyClass,
      normalizePath: (value) => String(value || ""),
      parseYaml,
    };
  }
  if (request === "@codemirror/view") return { EditorView: class {} };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

function sha(text) {
  return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

function mix(target, Mixin) {
  const proto = Mixin.prototype;
  for (const name of Object.getOwnPropertyNames(proto)) {
    if (name === "constructor") continue;
    const desc = Object.getOwnPropertyDescriptor(proto, name);
    if (desc && typeof desc.value === "function") target[name] = desc.value;
  }
  return target;
}

const OPEN_SOURCE = {
  path: "inbox.md",
  line: 1,
  blockId: "open1",
  text: "Open source",
  displayText: "Open source",
  rawLine: "- [ ] #task Open source ^open1",
};
const CLOSED_SOURCE = {
  path: "inbox.md",
  line: 2,
  blockId: "closed1",
  text: "Closed source",
  rawLine: "- [-] #task Closed source ^closed1",
};
const SECOND_SOURCE = {
  path: "work.md",
  line: 0,
  blockId: "open2",
  text: "Second source",
  displayText: "Second source",
  rawLine: "- [ ] #task Second source ^open2",
};
const TARGET = {
  path: "db.md",
  line: 3,
  blockId: "tgt",
  text: "Target",
  displayText: "Target",
  rawLine: "- [ ] #task Target ^tgt",
};
const DEP = {
  path: "dep.md",
  line: 0,
  blockId: "d1",
  text: "Dependent",
};

function cancelReport(overrides = {}) {
  const before = overrides.beforeText || {
    "inbox.md": "- [ ] #task Open source ^open1",
    "dep.md": "- [?] #task Dependent ^d1",
    "db.md": "- [ ] #task Target ^tgt",
  };
  const after = overrides.afterText || {
    "inbox.md": "- [-] #task Open source ^open1",
    "dep.md": "- [?] #task Dependent ^d1\n  - 🧱 **MOVED:** [[dep#^d1]] → [[db#^tgt]]",
    "db.md": "- [ ] #task Target ^tgt",
  };
  const planned = overrides.planned_paths || ["inbox.md", "dep.md", "db.md"];
  const moved = overrides.moved || [{
    path: DEP.path, line: DEP.line, block_id: DEP.blockId, text: DEP.text,
    target: { path: TARGET.path, block_id: TARGET.blockId, text: TARGET.text },
    message: "",
  }];
  const report = {
    schema_version: 1,
    ok: true,
    dry_run: false,
    relation_updates: [],
    relation_cancels: [{
      source: { path: OPEN_SOURCE.path, line: OPEN_SOURCE.line, block_id: OPEN_SOURCE.blockId, text: OPEN_SOURCE.text },
      target: { path: TARGET.path, line: TARGET.line, block_id: TARGET.blockId, text: TARGET.text },
      dependents: {
        target_verdict: "accepts",
        moved,
        stayed: overrides.stayed || [],
        moved_lines: ["  - 🧱 **MOVED:** [[dep#^d1]] → [[db#^tgt]]"],
        message: "· moved 1 dependent to “Target”",
      },
    }],
    relation_completes: [],
    merges: [],
    pull_in: overrides.pull_in || {
      supported: true,
      choice: "none",
      offer_count: 0,
      picked_count: 0,
      close: { supported: true, done_count: 0, cancelled_count: 0 },
      jump: { supported: true },
      groups: [],
    },
    warnings: overrides.warnings || [],
    applied: overrides.applied || planned,
    planned_paths: planned,
    write_images: planned.map((path) => ({
      path,
      before_sha256: sha(before[path] || ""),
      after_sha256: sha(after[path] || ""),
    })),
    error: null,
    ...overrides.report,
  };
  return { report, before, after };
}

function schemaOfferRow(offer, index = 0) {
  const key = String((offer && offer.key) || `stay.md#^stay${index}`);
  const dest = offer && offer.destination && typeof offer.destination === "object"
    ? offer.destination
    : { day_file: "day.md", entry_name: (offer && offer.entry_name) || "BUILD", entry_role: "next", fallback: false };
  return {
    note_path: String((offer && (offer.note_path || offer.path)) || "stay.md"),
    block_id: String((offer && (offer.block_id || offer.blockId)) || "stay"),
    line: Number.isInteger(offer && offer.line) ? offer.line : 0,
    text: String((offer && offer.text) || "Stay"),
    previous_status_symbol: "?",
    previous_status_name: "Blocked",
    status_symbol: " ",
    status_name: "Todo",
    inbox: false,
    unblocked_by: [],
    trigger: "complete",
    hide_removed: false,
    offer: {
      key,
      n: Number.isInteger(offer && offer.n) ? offer.n : index + 1,
      group: String((offer && offer.group) || "hand_off"),
      selected: false,
      block_id_needed: offer && offer.block_id_needed === true,
      destination: dest,
    },
  };
}

function completeReport(overrides = {}) {
  const base = cancelReport(overrides);
  const cancelRow = base.report.relation_cancels[0];
  base.report.relation_cancels = [];
  const offers = Array.isArray(overrides.offers) ? overrides.offers : [];
  const unblocked = offers.map((offer, index) => schemaOfferRow(offer, index));
  base.report.relation_completes = [{
    ...cancelRow,
    task_complete: {
      unblocked,
      keep_moving: Array.isArray(overrides.keep_moving) ? overrides.keep_moving : [],
      relation_successors: Array.isArray(overrides.relation_successors) ? overrides.relation_successors : [],
    },
  }];
  base.report.pull_in = {
    supported: true,
    choice: "none",
    offer_count: offers.length,
    picked_count: 0,
    close: { supported: true, done_count: 0, cancelled_count: 0 },
    jump: { supported: true },
    groups: offers.length > 0 ? [{
      group: "hand_off",
      copy: { title: "Hand off", glyph: "↪" },
      rows: [],
    }] : [],
  };
  return base;
}

function makePicker(overrides = {}) {
  const calls = { preview: [], apply: [], picker: [], undo: [], walk: [], commits: [], hide: [] };
  const fixture = overrides.fixture || cancelReport();
  const diskTexts = { ...(overrides.diskText || fixture.before) };
  const editorTexts = { ...(overrides.editorText || {}) };
  const api = overrides.api === undefined
    ? {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async (sources, target, label, picks) => {
        calls.preview.push({ sources, target, label, picks });
        return overrides.previewResult !== undefined
          ? overrides.previewResult
          : { ok: true, report: fixture.report };
      },
      apply: async (sources, target, label, picks) => {
        calls.apply.push({ sources, target, label, picks });
        if (typeof overrides.onApply === "function") overrides.onApply(diskTexts);
        else Object.assign(diskTexts, fixture.after);
        return overrides.applyResult !== undefined
          ? overrides.applyResult
          : { ok: true, report: { ...fixture.report, dry_run: false } };
      },
    }
    : overrides.api;
  async function readDisk(path) {
    if (Object.prototype.hasOwnProperty.call(diskTexts, path)) return String(diskTexts[path]);
    throw new Error(`missing ${path}`);
  }
  const sources = overrides.sources || [OPEN_SOURCE];
  const targets = overrides.targets || [TARGET];
  const effect = overrides.effect || "cancel";
  const estimateCount = overrides.estimateCount === undefined ? 1 : overrides.estimateCount;
  const inputKey = overrides.inputKey || "move-key";
  const state = overrides.state || {
    configured: true,
    effect,
    sources,
    target: targets[0],
    estimate: {
      available: overrides.estimateAvailable !== false,
      count: estimateCount,
    },
    capability: overrides.capability || { status: "ready", code: "ok" },
    inputKey,
    refusal: overrides.refusal || "",
  };
  const picker = {};
  mix(picker, helpers.BulletPropertyPickerRelationMovePreviewMixin);
  mix(picker, helpers.BulletPropertyPickerRelationMoveCommitMixin);
  Object.assign(picker, {
    app: {
      plugins: { plugins: api ? { "bob-ledger-tools": { api: { taskRelate: api } } } : {} },
      vault: {
        getAbstractFileByPath: (path) => ({ path }),
        cachedRead: async (file) => String(diskTexts[file.path] || ""),
        read: async (file) => readDisk(file.path),
        adapter: {
          exists: async (path) => Object.prototype.hasOwnProperty.call(diskTexts, path),
          read: async (path) => readDisk(path),
          readBinary: async (path) => Buffer.from(String(await readDisk(path)), "utf8"),
        },
      },
      workspace: {
        iterateAllLeaves(callback) {
          for (const [path, text] of Object.entries(editorTexts)) {
            callback({
              view: {
                file: { path },
                editor: { getValue: () => String(text) },
                save: async () => {},
              },
            });
          }
        },
      },
    },
    plugin: {
      pickSuccessorOffers: async (model, options) => {
        calls.picker.push({ model, options });
        return overrides.pickerResult !== undefined ? overrides.pickerResult : null;
      },
      showGuardedUndoNotice: (...args) => {
        calls.undo.push(args);
      },
    },
    filePath: "inbox.md",
    relationLabelMode: overrides.mode || "add",
    relationLabelTargets: targets,
    relationLabelOneOff: overrides.oneOff === true,
    stageSources: sources,
    linkedFrom: overrides.linkedFrom === true,
    reviewOrigin: overrides.reviewOrigin === undefined ? { id: "walk" } : overrides.reviewOrigin,
    relationMoveBusy: false,
    relationMovePendingPicks: overrides.pendingPicks === undefined ? null : overrides.pendingPicks,
    relationMovePendingJump: null,
    relationMoveAuthoritativePreview: null,
    relationMoveConfirmNonce: null,
    relationMoveArmedInputKey: null,
    isLinkedFromSession() { return this.linkedFrom; },
    relationStageSourceRefs() { return this.stageSources; },
    relationMoveStateForLabel() { return state; },
    relationCancelPreviewForLabel() {
      return effect === "complete"
        ? { completes: sources, cancels: [] }
        : { cancels: sources, completes: [] };
    },
    relationCancelContentForRef(ref) { return String((ref && ref.rawLine) || ""); },
    relationLabelsApi() {
      return {
        hide: async (label) => {
          calls.hide.push(label);
          return { ok: true };
        },
      };
    },
    async settleReviewOrigin(kind, extra) {
      calls.walk.push({ kind, extra });
      return true;
    },
    async commitRelationEdit(groups) {
      calls.commits.push(groups);
      return true;
    },
    getRawQuery() { return overrides.rawQuery || "superseded by"; },
    refreshRelationConsequenceStrip() {},
    renderResults() {},
    clearPendingBatch() {},
    showRelationLabelStage() {},
    promptNextRelationTargetId() {
      calls.prompt = (calls.prompt || 0) + 1;
      return false;
    },
  });
  mix(picker, helpers.BulletPropertyPickerRelationLabelQuestionMixin);
  picker.resetRelationMoveCommit();
  if (overrides.pendingPicks !== undefined) picker.relationMovePendingPicks = overrides.pendingPicks;
  if (overrides.liveState === true) {
    picker.relationMoveStateForLabel =
      helpers.BulletPropertyPickerRelationMovePreviewMixin.prototype.relationMoveStateForLabel;
    picker.relationCloseLabelsConfig = () => {
      helpers.resetRelationsCloseLabelsConfigCache();
      try {
        const yaml = `relations:
  cancel_labels:
    - {label: superseded by, dependents: move}
  complete_labels:
    - {label: implemented by, dependents: move}
`;
        return helpers.loadRelationsCloseLabels({
          configPath: "/test/config.yml",
          fsModule: {
            statSync: () => ({ mtimeMs: 1, size: yaml.length }),
            readFileSync: () => yaml,
          },
          parseYaml,
          warn: () => {},
        });
      } finally {
        helpers.resetRelationsCloseLabelsConfigCache();
      }
    };
    picker.relationMoveCapabilityState = overrides.capability || { status: "ready", code: "ok" };
    picker.relationMoveEstimateStage = overrides.stage || {
      cacheReady: true,
      edges: new Map(),
      index: { byKey: new Map(), byIdField: new Map() },
      candidates: [],
    };
    picker.plugin.buildVaultDependencyStage = () => picker.relationMoveEstimateStage;
  }
  return { picker, calls, diskTexts, fixture, state };
}

function makeStagePicker(overrides = {}) {
  const calls = { commits: [], move: [] };
  const picker = {};
  mix(picker, helpers.BulletPropertyPickerRelationStageMixin);
  mix(picker, helpers.BulletPropertyPickerRelationLabelQuestionMixin);
  picker.relationLabelsApi = () => null;
  Object.assign(picker, {
    app: { plugins: { plugins: {} } },
    plugin: {},
    filePath: "inbox.md",
    relationLabelMode: "add",
    relationLabelTargets: overrides.targets || [TARGET],
    stageSources: overrides.sources || [OPEN_SOURCE],
    linkedFrom: false,
    rawQuery: overrides.rawQuery || "",
    isLinkedFromSession() { return false; },
    relationStageSourceRefs() { return this.stageSources; },
    relationCloseLabelsConfig() {
      helpers.resetRelationsCloseLabelsConfigCache();
      try {
        const yaml = `relations:
  cancel_labels:
    - {label: superseded by, dependents: move}
  complete_labels:
    - {label: implemented by, dependents: move}
`;
        return helpers.loadRelationsCloseLabels({
          configPath: "/test/config.yml",
          fsModule: {
            statSync: () => ({ mtimeMs: 1, size: yaml.length }),
            readFileSync: () => yaml,
          },
          parseYaml,
          warn: () => {},
        });
      } finally {
        helpers.resetRelationsCloseLabelsConfigCache();
      }
    },
    relationCancelContentForRef(ref) { return String((ref && ref.rawLine) || ""); },
    relationCancelPreviewForLabel() { return null; },
    relationLabelCloseCounts() { return { closeCount: 1 }; },
    relationLabelCloseNonce() { return null; },
    getRawQuery() { return this.rawQuery; },
    async commitRelationEdit(groups) {
      calls.commits.push(groups);
      return true;
    },
    refreshRelationConsequenceStrip() {},
    renderResults() {},
  });
  return { picker, calls };
}

test("MD-P32 success notice names the moved count", () => {
  const byId = new Map(vectors.copy.map((row) => [row.id, row]));
  const summary = {
    effect: "cancel",
    label: "superseded by",
    sources: [{ text: "Ship v1 via REST" }],
    target: { text: "GraphQL API" },
    sourceReports: [{ source: { text: "Ship v1 via REST" }, target: { text: "GraphQL API" }, moved: [{}] }],
    moved: [{}],
    warnings: [],
  };
  assert.equal(
    helpers.formatRelationMoveSuccessNotice(summary, "superseded by"),
    byId.get("MD-P32").expected.text,
  );
});

test("moving cancel previews with none, applies, and offers Undo relate", async () => {
  notices.length = 0;
  const { picker, calls, fixture } = makePicker();
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, true);
  assert.equal(calls.preview[0].picks, "none");
  assert.equal(calls.apply.length, 1);
  assert.equal(calls.apply[0].picks, "none");
  assert.equal(calls.apply[0].label, "superseded by");
  assert.equal(calls.undo.length, 1);
  const [message, restores, options] = calls.undo[0];
  assert.match(message, /⛓ moved 1 to “Target”/);
  assert.equal(options.actionLabel, helpers.RELATION_MOVE_UNDO_ACTION);
  assert.deepEqual(
    restores.map((row) => row.path).sort(),
    ["dep.md", "inbox.md"],
  );
  assert.equal(calls.walk.length, 1);
  assert.equal(calls.walk[0].kind, "complete");
  assert.equal(calls.commits.length, 0);
});

test("verified zero candidates keep the JS close path", async () => {
  const { picker, calls } = makePicker({ estimateCount: 0 });
  const result = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(result, "legacy");
  assert.equal(calls.preview.length, 0);
  assert.equal(calls.apply.length, 0);
});

test("already-closed sources keep the JS close path", async () => {
  const { picker, calls } = makePicker({ sources: [CLOSED_SOURCE] });
  const result = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(result, "legacy");
  assert.equal(calls.apply.length, 0);
});

test("dispatch falls through to JS when the handler returns legacy", async () => {
  notices.length = 0;
  const { picker, calls } = makeStagePicker({ sources: [OPEN_SOURCE] });
  picker.relationMoveStateForLabel = () => ({ refusal: "" });
  picker.commitRelationMoveLabel = async () => {
    calls.move.push("legacy");
    return "legacy";
  };
  const committed = await picker.commitRelationLabel({
    kind: "relation-label", label: "superseded by", typed: false,
  });
  assert.equal(committed, true);
  assert.deepEqual(calls.move, ["legacy"]);
  assert.equal(calls.commits.length, 1);
});

test("a typed moving close reaches the handler", async () => {
  const { picker, calls } = makeStagePicker({
    sources: [OPEN_SOURCE],
    rawQuery: "superseded by",
  });
  picker.relationMoveStateForLabel = () => ({ refusal: "" });
  picker.commitRelationMoveLabel = async (_item, label) => {
    calls.move.push(label);
    return true;
  };
  const committed = await picker.commitRelationLabel(null);
  assert.equal(committed, true);
  assert.deepEqual(calls.move, ["superseded by"]);
  assert.equal(calls.commits.length, 0);
});

test("relabel into a moving label still delegates", async () => {
  const { picker, calls } = makePicker({ mode: "relabel" });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, true);
  assert.equal(calls.apply[0].label, "superseded by");
});

test("mobile with candidates refuses and never applies", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => ({ ok: false, code: "desktop_only", message: helpers.RELATION_MOVE_MOBILE_MESSAGE }),
      apply: async () => { throw new Error("must not apply"); },
    },
  });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, false);
  assert.equal(calls.apply.length, 0);
  assert.ok(notices.includes(helpers.RELATION_MOVE_MOBILE_MESSAGE));
});

test("missing API and old bob refuse without a JS close", async () => {
  notices.length = 0;
  const missing = makePicker({ api: null, refusal: helpers.RELATION_MOVE_UPDATE_LEDGER_MESSAGE });
  missing.state.refusal = helpers.RELATION_MOVE_UPDATE_LEDGER_MESSAGE;
  missing.state.configured = true;
  const refused = await missing.picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(refused, false);
  assert.ok(notices.includes(helpers.RELATION_MOVE_UPDATE_LEDGER_MESSAGE));

  notices.length = 0;
  const old = makePicker({
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => ({ ok: false, code: "unsupported", message: helpers.RELATION_MOVE_UPDATE_BOB_MESSAGE }),
      apply: async () => { throw new Error("must not apply"); },
    },
  });
  const oldResult = await old.picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(oldResult, false);
  assert.equal(old.calls.apply.length, 0);
  assert.ok(notices.includes(helpers.RELATION_MOVE_UPDATE_BOB_MESSAGE));
});

test("links-to refuses several picked targets", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({
    targets: [TARGET, { ...TARGET, blockId: "other" }],
  });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", []);
  assert.equal(committed, false);
  assert.equal(calls.apply.length, 0);
  assert.ok(notices.includes(helpers.RELATION_MOVE_MULTI_TARGET_MESSAGE));
});

test("linked-from uses selected rows as sources and the cursor as target", async () => {
  const { picker, calls } = makePicker({
    linkedFrom: true,
    sources: [TARGET],
    targets: [OPEN_SOURCE],
  });
  picker.relationMoveStateForLabel = () => ({
    configured: true,
    effect: "cancel",
    sources: [OPEN_SOURCE],
    target: TARGET,
    linkedFrom: true,
    estimate: { available: true, count: 1 },
    capability: { status: "ready", code: "ok" },
    inputKey: "from-key",
    refusal: "",
  });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...OPEN_SOURCE, label: "superseded by" }]);
  assert.equal(committed, true);
  assert.deepEqual(calls.preview[0].sources.map((row) => row.blockId), ["open1"]);
  assert.equal(calls.preview[0].target.blockId, "tgt");
});

test("two closing sources require a second Return before apply", async () => {
  const fixture = cancelReport();
  fixture.report.relation_cancels.push({
    ...fixture.report.relation_cancels[0],
    source: { path: SECOND_SOURCE.path, line: SECOND_SOURCE.line, block_id: SECOND_SOURCE.blockId, text: SECOND_SOURCE.text },
  });
  const { picker, calls } = makePicker({
    sources: [OPEN_SOURCE, SECOND_SOURCE],
    fixture,
    estimateCount: 1,
  });
  const first = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(first, false);
  assert.equal(calls.apply.length, 0);
  assert.ok(picker.relationMoveConfirmNonce);
  const second = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(second, true);
  assert.equal(calls.apply.length, 1);
});

test("authoritative moved count differing from the estimate re-arms", async () => {
  const { picker, calls } = makePicker({ estimateCount: 4 });
  const first = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(first, false);
  assert.equal(calls.apply.length, 0);
  const second = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(second, true);
  assert.equal(calls.apply.length, 1);
});

test("duplicate Return while a preview is in flight does not apply twice", async () => {
  let release;
  const hanging = new Promise((resolve) => { release = resolve; });
  const { picker, calls } = makePicker({
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async (...args) => {
        calls.preview.push(args);
        await hanging;
        return { ok: true, report: cancelReport().report };
      },
      apply: async () => { calls.apply.push("applied"); return { ok: true, report: cancelReport().report }; },
    },
  });
  const first = picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  const second = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(second, false);
  release();
  await first;
  assert.equal(calls.apply.length <= 1, true);
});

test("moving close progress updates the strip and footer and clears on success, refusal, and stale exit", async () => {
  const observationsFor = (picker) => {
    const observations = [];
    const footers = [];
    picker.refreshRelationConsequenceStrip = function refresh() {
      const state = {
        configured: true,
        estimate: { available: true, count: 1 },
        target: { displayText: "Target" },
        inFlight: this.relationMoveInFlight,
      };
      const text = helpers.relationMoveCloseConsequenceText(
        { cancels: [OPEN_SOURCE], completes: [] },
        state,
        "cancel",
      );
      const footer = helpers.relationMoveFooterEnterLabel({
        cancelCount: 1,
        movesDependents: true,
        working: Boolean(this.relationMoveInFlight),
      });
      observations.push({ phase: this.relationMoveInFlight, text, footer });
    };
    picker.getRelationLabelFooterHints = () => [{
      keys: ["↵"],
      label: helpers.relationMoveFooterEnterLabel({
        cancelCount: 1,
        movesDependents: true,
        working: Boolean(picker.relationMoveInFlight),
      }),
    }];
    picker.renderFooter = () => footers.push(picker.footerHints[0].label);
    return { observations, footers };
  };

  let releaseApply;
  let applyStarted;
  const started = new Promise((resolve) => { applyStarted = resolve; });
  const applying = new Promise((resolve) => { releaseApply = resolve; });
  const success = makePicker();
  const successProgress = observationsFor(success.picker);
  const applyRelationMove = success.picker.applyRelationMove.bind(success.picker);
  success.picker.applyRelationMove = async (...args) => {
    applyStarted();
    await applying;
    return applyRelationMove(...args);
  };
  const running = success.picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  await started;
  assert.ok(successProgress.observations.some((row) => row.phase === "preview" && row.text === "⛓ checking with bob…"));
  assert.ok(successProgress.observations.some((row) => row.phase === "apply" && row.text === "⛓ moving dependents…"));
  assert.ok(successProgress.footers.includes("working…"));
  releaseApply();
  assert.equal(await running, true);
  assert.equal(success.picker.relationMoveInFlight, null);
  assert.notEqual(successProgress.footers.at(-1), "working…");

  const refusal = makePicker({ applyResult: { ok: false, error: "apply refused" } });
  const refusalProgress = observationsFor(refusal.picker);
  assert.equal(
    await refusal.picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]),
    false,
  );
  assert.ok(refusalProgress.observations.some((row) => row.phase === "apply" && row.text === "⛓ moving dependents…"));
  assert.equal(refusal.picker.relationMoveInFlight, null);
  assert.notEqual(refusalProgress.footers.at(-1), "working…");

  let releasePreview;
  const previewGate = new Promise((resolve) => { releasePreview = resolve; });
  const stale = makePicker({
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        await previewGate;
        return { ok: true, report: cancelReport().report };
      },
      apply: async () => ({ ok: true, report: cancelReport().report }),
    },
  });
  const staleProgress = observationsFor(stale.picker);
  const staleRun = stale.picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(stale.picker.relationMoveInFlight, "preview");
  stale.picker.clearRelationMoveConfirmation();
  releasePreview();
  assert.equal(await staleRun, false);
  assert.equal(stale.picker.relationMoveInFlight, null);
  assert.notEqual(staleProgress.footers.at(-1), "working…");
});

test("an id-less source starts the block-ID prompt with no notice", async () => {
  notices.length = 0;
  const source = { ...OPEN_SOURCE, blockId: "", rawLine: "- [ ] #task Open source" };
  const { picker, calls } = makePicker({ sources: [source] });
  picker.showBlockIdStage = () => false;
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, false);
  assert.equal(calls.apply.length, 0);
  assert.equal(notices.length, 0);
  assert.ok(picker.pendingRelation);
  assert.equal(picker.pendingRelation.move.label, "superseded by");
  assert.equal(calls.prompt, 1);
});

test("a resumed commit without IDs refuses without prompting again", async () => {
  notices.length = 0;
  const source = { ...OPEN_SOURCE, blockId: "", rawLine: "- [ ] #task Open source" };
  const { picker, calls } = makePicker({ sources: [source] });
  const committed = await picker.commitRelationMoveLabel(
    {},
    "superseded by",
    [{ ...TARGET, label: "superseded by" }],
    { resumed: true },
  );
  assert.equal(committed, false);
  assert.equal(calls.prompt, undefined);
  assert.ok(notices.includes(helpers.RELATION_MOVE_MISSING_ID_MESSAGE));
});

test("ID resume overlays minted ids and commits", async () => {
  const { picker, calls } = makePicker();
  picker.vaultStage = { sources: [{ ...OPEN_SOURCE, blockId: "" }] };
  picker.pendingRelation = {
    overrides: new Map([["inbox.md\x00 1", { blockId: "minted", rawLine: "- [ ] #task Open source ^minted" }]]),
  };
  const pending = {
    move: {
      label: "superseded by",
      mode: "add",
      targets: [TARGET],
      query: "superseded by",
      total: 1,
    },
    overrides: new Map([[`${OPEN_SOURCE.path}\x00${OPEN_SOURCE.line}`, { blockId: "minted", rawLine: "- [ ] #task Open source ^minted" }]]),
  };
  const committed = await picker.resumeRelationMoveAfterIds(pending);
  assert.equal(committed, true);
  assert.equal(calls.apply.length, 1);
});

test("complete offers open the picker with no defaults and pass none when dismissed", async () => {
  const fixture = completeReport({
    offers: [{ key: "dep.md#^d1", text: "Dependent", note_path: "dep.md", block_id: "d1" }],
  });
  const { picker, calls } = makePicker({
    effect: "complete",
    fixture,
    pickerResult: null,
  });
  const committed = await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]);
  assert.equal(committed, true);
  assert.equal(calls.picker.length, 1);
  assert.equal(calls.picker[0].model.jump.supported, true);
  assert.equal(calls.picker[0].options.retarget, false);
  assert.equal(calls.apply[0].picks, "none");
});

test("picked successors re-preview and ride into apply, parking a jump", async () => {
  const offer = {
    key: "stay.md#^stay",
    text: "Stay",
    note_path: "stay.md",
    block_id: "stay",
  };
  const fixture = completeReport({ offers: [offer] });
  const { picker, calls } = makePicker({
    effect: "complete",
    fixture,
    pickerResult: { picks: [{ key: offer.key }], jump: { key: offer.key } },
  });
  const committed = await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]);
  assert.equal(committed, true);
  assert.equal(calls.preview.length >= 2, true);
  assert.deepEqual(calls.apply[0].picks, [{ key: offer.key }]);
  assert.equal(calls.walk[0].extra.follow.key, offer.key);
  assert.equal(calls.walk[0].extra.follow.path, "stay.md");
});

test("a later preview with a new moved identity re-arms instead of applying", async () => {
  const first = cancelReport();
  const second = cancelReport({
    moved: [{
      path: "other.md", line: 4, block_id: "d9", text: "Other",
      target: { path: TARGET.path, block_id: TARGET.blockId, text: TARGET.text },
      message: "",
    }],
  });
  let n = 0;
  const { picker, calls } = makePicker({
    estimateCount: 4,
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        n += 1;
        return { ok: true, report: n === 1 ? first.report : second.report };
      },
      apply: async () => {
        calls.apply.push("applied");
        Object.assign(picker.app.vault, {});
        return { ok: true, report: second.report };
      },
    },
  });
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), false);
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), false);
  assert.equal(calls.apply.length, 0);
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), true);
  assert.equal(calls.apply.length, 1);
});

test("API errors and partial reports never settle the walk", async () => {
  notices.length = 0;
  const { picker, calls } = makePicker({
    previewResult: { ok: true, report: cancelReport().report },
    applyResult: {
      ok: false,
      message: "bob task relate failed.",
      result: { applied: ["inbox.md"], error: { code: "partial", message: "stopped" } },
    },
  });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, false);
  assert.equal(calls.walk.length, 0);
  assert.equal(calls.undo.length, 0);
  assert.ok(notices.includes("bob task relate failed."));
});

test("an edited dependent withholds every restore", async () => {
  const fixture = cancelReport();
  const { picker, calls } = makePicker({ fixture });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, true);
  const restores = calls.undo[0][1];
  const files = new Map(restores.map((row) => [row.path, { path: row.path, content: String(row.after) }]));
  for (const restore of restores) restore.file = files.get(restore.path);
  files.get("dep.md").content = "human edited the dependent";
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    vault: {
      getAbstractFileByPath: (path) => files.get(path) || null,
      cachedRead: async (file) => file.content,
      process: async (file, transform) => { file.content = transform(file.content); },
      delete: async (file) => { files.delete(file.path); },
    },
  };
  plugin.getOpenMarkdownEditorForPath = () => null;
  const refused = await plugin.restoreGuardedUndoChanges(restores, {
    failureLabel: helpers.RELATION_MOVE_UNDO_FAILURE,
  });
  assert.equal(refused, false);
  assert.equal(files.get("inbox.md").content, fixture.after["inbox.md"]);
  assert.equal(files.get("dep.md").content, "human edited the dependent");
});

test("cross-note Undo restores every applied path when postimages still match", async () => {
  const fixture = cancelReport();
  const { picker, calls } = makePicker({ fixture });
  await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  const restores = calls.undo[0][1];
  const files = new Map(restores.map((row) => [row.path, { path: row.path, content: String(row.after) }]));
  for (const restore of restores) restore.file = files.get(restore.path);
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    vault: {
      getAbstractFileByPath: (path) => files.get(path) || null,
      cachedRead: async (file) => String(file.content),
      process: async (file, transform) => { file.content = transform(file.content); },
      delete: async (file) => { files.delete(file.path); },
      create: async (path, content) => {
        const file = { path, content };
        files.set(path, file);
        return file;
      },
    },
  };
  plugin.getOpenMarkdownEditorForPath = () => null;
  const undone = await plugin.restoreGuardedUndoChanges(restores, {
    successMessage: helpers.RELATION_MOVE_UNDO_SUCCESS,
    failureLabel: helpers.RELATION_MOVE_UNDO_FAILURE,
  });
  assert.equal(undone, true);
  for (const restore of restores) {
    assert.equal(files.get(restore.path).content, restore.before);
  }
});

test("a successful one-off hide still runs after a moving close", async () => {
  const { picker, calls } = makePicker({ oneOff: true });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, true);
  assert.deepEqual(calls.hide, ["superseded by"]);
});

test("previews, refusals, and failed apply never advance the walk", async () => {
  const { picker, calls } = makePicker({ estimateCount: 9 });
  const armed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(armed, false);
  assert.equal(calls.walk.length, 0);
});

test("schema-shaped complete offers open the picker; req rows do not", async () => {
  const fixture = completeReport({
    offers: [{ key: "stay.md#^stay", text: "Stay", note_path: "stay.md", block_id: "stay" }],
  });
  fixture.report.pull_in.groups = [{
    group: "hand_off",
    copy: { title: "Hand off", glyph: "↪" },
    rows: [{ offer: { key: "req-as-offer", n: 1 }, text: "requirement" }],
  }];
  const { picker, calls } = makePicker({
    effect: "complete",
    fixture,
    pickerResult: null,
  });
  const committed = await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]);
  assert.equal(committed, true);
  assert.equal(calls.picker.length, 1);
  assert.equal(calls.picker[0].model.groups[0].rows.length, 1);
  assert.equal(calls.picker[0].model.groups[0].rows[0].key, "stay.md#^stay");
  assert.equal(calls.apply[0].picks, "none");
});

test("equal-count changed identities re-arm instead of applying", async () => {
  const first = cancelReport({
    moved: [
      { path: "a.md", line: 0, block_id: "a", text: "A", target: { path: TARGET.path, block_id: TARGET.blockId, text: TARGET.text }, message: "" },
      { path: "b.md", line: 0, block_id: "b", text: "B", target: { path: TARGET.path, block_id: TARGET.blockId, text: TARGET.text }, message: "" },
    ],
  });
  const second = cancelReport({
    moved: [{
      path: "c.md", line: 0, block_id: "c", text: "C",
      target: { path: TARGET.path, block_id: TARGET.blockId, text: TARGET.text },
      message: "",
    }],
  });
  let n = 0;
  const { picker, calls } = makePicker({
    estimateCount: 1,
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        n += 1;
        return { ok: true, report: n === 1 ? first.report : second.report };
      },
      apply: async () => {
        calls.apply.push("applied");
        return { ok: true, report: second.report };
      },
    },
  });
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), false);
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), false);
  assert.equal(calls.apply.length, 0);
  assert.equal(await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]), true);
  assert.equal(calls.apply.length, 1);
});

test("authoritative zero stays delegated after the estimate drops to zero", async () => {
  const fixture = cancelReport({ moved: [] });
  const { picker, calls, state } = makePicker({ estimateCount: 1, fixture });
  const first = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(first, false);
  assert.equal(calls.apply.length, 0);
  state.estimate = { available: true, count: 0 };
  const second = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.notEqual(second, "legacy");
  assert.equal(second, true);
  assert.equal(calls.apply.length, 1);
});

test("clearing confirmation during a preview aborts apply and keeps the busy lock owned", async () => {
  let release;
  const hanging = new Promise((resolve) => { release = resolve; });
  const { picker, calls } = makePicker({
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        calls.preview.push("preview");
        await hanging;
        return { ok: true, report: cancelReport().report };
      },
      apply: async () => { calls.apply.push("applied"); return { ok: true, report: cancelReport().report }; },
    },
  });
  const first = picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  picker.clearRelationMoveConfirmation();
  assert.equal(picker.relationMoveBusy, true);
  release();
  assert.equal(await first, false);
  assert.equal(calls.apply.length, 0);
  assert.equal(picker.relationMoveBusy, false);
});

test("Undo withholds the whole restore when an applied path has no preimage", async () => {
  const fixture = cancelReport();
  const undo = await helpers.buildVaultUndoRestores(
    {
      vault: {
        adapter: {
          exists: async () => true,
          readBinary: async (path) => Buffer.from(String(fixture.after[path] || ""), "utf8"),
        },
        getAbstractFileByPath: (path) => ({ path }),
      },
    },
    [{
      path: "inbox.md",
      text: fixture.before["inbox.md"],
      sha256: sha(fixture.before["inbox.md"]),
      missing: false,
    }],
    fixture.report,
  );
  assert.equal(undo.ok, false);
  assert.equal(undo.code, "unlisted");
  assert.deepEqual(undo.restores, []);
});

test("empty applied closes skip Undo and walk settle", async () => {
  const empty = cancelReport();
  empty.report.applied = [];
  empty.report.relation_cancels = [];
  empty.report.relation_completes = [];
  const { picker, calls } = makePicker({
    applyResult: { ok: true, report: empty.report },
  });
  const committed = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.equal(committed, true);
  assert.equal(calls.undo.length, 0);
  assert.equal(calls.walk.length, 0);
});

test("live picker does not treat a stubbed state as the commit entrypoint", async () => {
  const { picker, calls } = makePicker({ liveState: true, estimateCount: 1 });
  assert.equal(typeof picker.relationMoveStateForLabel, "function");
  const state = picker.relationMoveStateForLabel("superseded by", {
    cancels: [OPEN_SOURCE],
    completes: [],
  });
  assert.equal(state.configured, true);
  assert.equal(state.effect, "cancel");
  assert.equal(calls.apply.length, 0);
});

test("an unavailable estimate never falls through as verified zero", async () => {
  const { picker, calls } = makePicker({
    liveState: true,
    stage: { cacheReady: false, edges: new Map(), index: null, candidates: [] },
  });
  const result = await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]);
  assert.notEqual(result, "legacy");
  assert.equal(calls.preview.length > 0, true);
});

test("picked jump lands from the applied report's minted identity", async () => {
  const offer = {
    key: "stay.md#^stay",
    text: "Stay",
    note_path: "stay.md",
    block_id: "",
  };
  const previewFix = completeReport({ offers: [offer] });
  const appliedFix = completeReport({
    offers: [{ ...offer, block_id: "minted" }],
  });
  appliedFix.report.relation_completes[0].task_complete.unblocked[0].block_id = "minted";
  const { picker, calls } = makePicker({
    effect: "complete",
    fixture: previewFix,
    pickerResult: { picks: [{ key: offer.key }], jump: { key: offer.key } },
    applyResult: { ok: true, report: { ...appliedFix.report, dry_run: false } },
  });
  const committed = await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]);
  assert.equal(committed, true);
  assert.equal(calls.walk[0].extra.follow.blockId, "minted");
});

test("moving block-ID copy pins subtitle and footer labels", () => {
  assert.equal(
    helpers.relationMoveBlockIdSubtitle(1, 2, 7),
    "⛓ Moving dependents needs an ID · 1 of 2 · line 7",
  );
  assert.equal(
    helpers.relationMoveBlockIdSubtitle(1, 1, 7),
    "⛓ Moving dependents needs an ID · line 7",
  );
  assert.deepEqual(helpers.getBulletPropertyBlockIdHints({ move: true, last: false }), [
    { keys: ["↵"], label: "Next" },
    { keys: ["esc"], label: "Cancel" },
  ]);
  assert.deepEqual(helpers.getBulletPropertyBlockIdHints({ move: true, last: true }), [
    { keys: ["↵"], label: "Create & relate" },
    { keys: ["esc"], label: "Cancel" },
  ]);
});

test("delegated complete shows bob's close-after message once on the landing", async () => {
  const fixture = completeReport();
  const message = "✓ Source · also closed “Some report”";
  fixture.report.close_after = { message };
  const { picker, calls } = makePicker({ effect: "complete", fixture });
  assert.equal(await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]), true);
  assert.equal(calls.apply.length, 1);
  assert.equal(calls.walk.length, 1);
  assert.ok(calls.walk[0].extra.notice.endsWith(message));
  assert.equal(calls.undo[0][0].includes(message), false);
});

const AGENT_START_ONE = {
  note_path: "work.md",
  block_id: "docs",
  line: 4,
  text: "Write the docs",
  after: [{ note_path: "work.md", block_id: "lexer", text: "Fix the lexer" }],
};
const AGENT_START_TWO = {
  note_path: "work.md",
  block_id: "bench",
  line: 8,
  text: "Benchmark the parser",
  after: [{ note_path: "work.md", block_id: "lexer", text: "Fix the lexer" }],
};

test("complete relate notice adds starts count right after ✓ completed for zero, one, and two starts", async () => {
  const lexer = { path: "work.md", line: 1, blockId: "lexer", text: "Fix the lexer" };
  const parser = { path: "work.md", line: 2, blockId: "parser", text: "Write the parser" };
  const context = {
    label: "implemented by",
    effect: "complete",
    sources: [lexer],
    target: parser,
    direction: "to",
    inputKey: "k",
    capabilityKey: "ready:ok",
  };
  const makeComplete = (agentStarts, moved = [], warnings = []) => completeReport({
    moved,
    warnings,
    report: agentStarts === undefined ? {} : { agent_starts: agentStarts },
  }).report;

  const zero = helpers.relationMovePreviewSummary(makeComplete([]), context);
  assert.equal(zero.agentStarts, 0);
  assert.equal(
    helpers.formatRelationMoveSuccessNotice(
      { ...zero, sourceReports: [], sources: [lexer], target: parser, moved: [] },
      "implemented by",
    ),
    "🪢 Fix the lexer — implemented by → Write the parser · ✓ completed",
  );

  const oneNoMove = helpers.relationMovePreviewSummary(makeComplete([AGENT_START_ONE]), context);
  assert.equal(oneNoMove.agentStarts, 1);
  assert.equal(
    helpers.formatRelationMoveSuccessNotice(
      { ...oneNoMove, sourceReports: [], sources: [lexer], target: parser, moved: [] },
      "implemented by",
    ),
    "🪢 Fix the lexer — implemented by → Write the parser · ✓ completed · starts 1 agent",
  );

  const oneMoved = helpers.relationMovePreviewSummary(
    makeComplete([AGENT_START_ONE], [{ path: DEP.path, line: 0, block_id: DEP.blockId, text: DEP.text }]),
    context,
  );
  assert.equal(
    helpers.formatRelationMoveSuccessNotice(
      { ...oneMoved, sourceReports: [], sources: [lexer], target: parser },
      "implemented by",
    ),
    "🪢 Fix the lexer — implemented by → Write the parser · ✓ completed · starts 1 agent · ⛓ moved 1 to “Write the parser”",
  );

  const twoWithWarning = helpers.relationMovePreviewSummary(
    makeComplete(
      [AGENT_START_ONE, AGENT_START_TWO],
      [{ path: DEP.path, line: 0, block_id: DEP.blockId, text: DEP.text }],
      [{ code: "warn", message: "⚠ Checked" }],
    ),
    context,
  );
  assert.equal(twoWithWarning.agentStarts, 2);
  assert.equal(
    helpers.formatRelationMoveSuccessNotice(
      { ...twoWithWarning, sourceReports: [], sources: [lexer], target: parser },
      "implemented by",
    ),
    "🪢 Fix the lexer — implemented by → Write the parser · ✓ completed · starts 2 agents · ⛓ moved 1 to “Write the parser” · ⚠ Checked",
  );

  for (const [starts, expected] of [
    [[], "🪢 Open source — implemented by → Target · ✓ completed · ⛓ moved 1 to “Target”"],
    [[AGENT_START_ONE], "🪢 Open source — implemented by → Target · ✓ completed · starts 1 agent · ⛓ moved 1 to “Target”"],
    [[AGENT_START_ONE, AGENT_START_TWO], "🪢 Open source — implemented by → Target · ✓ completed · starts 2 agents · ⛓ moved 1 to “Target”"],
  ]) {
    const fixture = completeReport({ report: { agent_starts: starts } });
    const { picker, calls } = makePicker({ effect: "complete", fixture });
    assert.equal(
      await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
      true,
    );
    assert.equal(calls.undo[0][0], expected);
    assert.equal(calls.walk[0].extra.notice, expected);
  }
});

test("missing or malformed agent_starts key adds nothing to the relate notice", async () => {
  const context = {
    label: "implemented by",
    effect: "complete",
    sources: [OPEN_SOURCE],
    target: TARGET,
  };
  const expected = "🪢 Open source — implemented by → Target · ✓ completed · ⛓ moved 1 to “Target”";

  const omitted = helpers.relationMovePreviewSummary(completeReport().report, context);
  assert.equal(omitted.agentStarts, 0);
  assert.equal(helpers.formatRelationMoveSuccessNotice(omitted, "implemented by"), expected);

  for (const malformed of [null, 1, "1", {}, true, [null, "bad", 42, []]]) {
    const report = completeReport({ report: { agent_starts: malformed } }).report;
    const summary = helpers.relationMovePreviewSummary(report, context);
    assert.equal(summary.agentStarts, 0);
    assert.equal(helpers.formatRelationMoveSuccessNotice(summary, "implemented by"), expected);
  }

  const mixed = helpers.relationMovePreviewSummary(
    completeReport({ report: { agent_starts: [AGENT_START_ONE, null, "bad", []] } }).report,
    context,
  );
  assert.equal(mixed.agentStarts, 1);

  for (const badCount of [undefined, null, "1", NaN, -1, Infinity, {}]) {
    assert.equal(
      helpers.formatRelationMoveSuccessNotice({ ...omitted, agentStarts: badCount }, "implemented by"),
      expected,
    );
  }

  for (const extra of [{}, { agent_starts: "1" }, { agent_starts: null }]) {
    const fixture = completeReport({ report: extra });
    const { picker, calls } = makePicker({ effect: "complete", fixture });
    assert.equal(
      await picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
      true,
    );
    assert.equal(calls.undo[0][0], expected);
    assert.equal(calls.walk[0].extra.notice, expected);
  }
});

test("cancel relate notice never adds agent starts", async () => {
  const expected = "🪢 Open source — superseded by → Target · ⊘ cancelled · ⛓ moved 1 to “Target”";
  const fixture = cancelReport({ report: { agent_starts: [AGENT_START_ONE] } });
  const summary = helpers.relationMovePreviewSummary(fixture.report, {
    label: "superseded by",
    effect: "cancel",
    sources: [OPEN_SOURCE],
    target: TARGET,
  });
  assert.equal(summary.agentStarts, 0);
  assert.equal(helpers.formatRelationMoveSuccessNotice(summary, "superseded by"), expected);
  assert.equal(
    helpers.formatRelationMoveSuccessNotice({ ...summary, agentStarts: 2 }, "superseded by"),
    expected,
  );

  const { picker, calls } = makePicker({ effect: "cancel", fixture });
  assert.equal(
    await picker.commitRelationMoveLabel({}, "superseded by", [{ ...TARGET, label: "superseded by" }]),
    true,
  );
  assert.equal(calls.undo[0][0], expected);
  assert.equal(calls.walk[0].extra.notice, expected);
});

test("agent_starts changes after preview never re-arm confirmation and use the applied report", async () => {
  const context = {
    label: "implemented by",
    effect: "complete",
    sources: [OPEN_SOURCE],
    target: TARGET,
    direction: "to",
    inputKey: "same-key",
    capabilityKey: "ready:ok",
  };
  const noneNonce = helpers.relationMovePreviewSummary(completeReport().report, context).nonce;
  const emptyNonce = helpers.relationMovePreviewSummary(
    completeReport({ report: { agent_starts: [] } }).report,
    context,
  ).nonce;
  const oneNonce = helpers.relationMovePreviewSummary(
    completeReport({ report: { agent_starts: [AGENT_START_ONE] } }).report,
    context,
  ).nonce;
  const twoNonce = helpers.relationMovePreviewSummary(
    completeReport({ report: { agent_starts: [AGENT_START_ONE, AGENT_START_TWO] } }).report,
    context,
  ).nonce;
  assert.equal(noneNonce, emptyNonce);
  assert.equal(noneNonce, oneNonce);
  assert.equal(noneNonce, twoNonce);

  // Preview starts at 0, drift check sees 1, apply sees 2 -> no re-arm, notice says 2.
  const previewZero = completeReport();
  const previewOne = completeReport({ report: { agent_starts: [AGENT_START_ONE] } });
  const appliedTwo = completeReport({ report: { agent_starts: [AGENT_START_ONE, AGENT_START_TWO] } });
  let previewCalls = 0;
  const growing = makePicker({
    effect: "complete",
    fixture: previewZero,
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        previewCalls += 1;
        return { ok: true, report: previewCalls === 1 ? previewZero.report : previewOne.report };
      },
      apply: async () => {
        Object.assign(growing.diskTexts, appliedTwo.after);
        return { ok: true, report: { ...appliedTwo.report, dry_run: false } };
      },
    },
  });
  assert.equal(
    await growing.picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
    true,
  );
  assert.equal(previewCalls, 2);
  assert.equal(
    growing.calls.undo[0][0],
    "🪢 Open source — implemented by → Target · ✓ completed · starts 2 agents · ⛓ moved 1 to “Target”",
  );
  assert.equal(growing.calls.walk[0].extra.notice, growing.calls.undo[0][0]);

  // Preview sees 1 start, apply sees 0 -> notice omits starts.
  const shrinking = makePicker({
    effect: "complete",
    fixture: previewOne,
    applyResult: { ok: true, report: { ...previewZero.report, dry_run: false } },
  });
  assert.equal(
    await shrinking.picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
    true,
  );
  assert.equal(
    shrinking.calls.undo[0][0],
    "🪢 Open source — implemented by → Target · ✓ completed · ⛓ moved 1 to “Target”",
  );
  assert.equal(shrinking.calls.walk[0].extra.notice, shrinking.calls.undo[0][0]);

  // Two-source confirmation: first Return arms with 0 starts; second Return sees 1 start
  // and applies directly without asking for a third confirmation.
  const twoPreviewZero = completeReport();
  twoPreviewZero.report.relation_completes.push({
    ...twoPreviewZero.report.relation_completes[0],
    source: { path: SECOND_SOURCE.path, line: SECOND_SOURCE.line, block_id: SECOND_SOURCE.blockId, text: SECOND_SOURCE.text },
  });
  const twoPreviewOne = completeReport({ report: { agent_starts: [AGENT_START_ONE] } });
  twoPreviewOne.report.relation_completes.push({
    ...twoPreviewOne.report.relation_completes[0],
    source: { path: SECOND_SOURCE.path, line: SECOND_SOURCE.line, block_id: SECOND_SOURCE.blockId, text: SECOND_SOURCE.text },
  });
  let twoCalls = 0;
  const confirmed = makePicker({
    effect: "complete",
    sources: [OPEN_SOURCE, SECOND_SOURCE],
    fixture: twoPreviewZero,
    estimateCount: 1,
    api: {
      version: 1,
      capability: async () => ({ ok: true }),
      preview: async () => {
        twoCalls += 1;
        return { ok: true, report: twoCalls === 1 ? twoPreviewZero.report : twoPreviewOne.report };
      },
      apply: async () => {
        confirmed.calls.apply.push("applied");
        Object.assign(confirmed.diskTexts, twoPreviewOne.after);
        return { ok: true, report: { ...twoPreviewOne.report, dry_run: false } };
      },
    },
  });
  assert.equal(
    await confirmed.picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
    false,
  );
  assert.equal(confirmed.calls.apply.length, 0);
  assert.equal(
    await confirmed.picker.commitRelationMoveLabel({}, "implemented by", [{ ...TARGET, label: "implemented by" }]),
    true,
  );
  assert.equal(confirmed.calls.apply.length, 1);
  assert.equal(
    confirmed.calls.undo[0][0],
    "🪢 2 tasks — implemented by → Target · ✓ completed · starts 1 agent · ⛓ moved 2 to “Target”",
  );
});
