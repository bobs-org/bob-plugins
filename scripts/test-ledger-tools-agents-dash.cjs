// Agents dash: pure model, grouping, ordering, zero state, and off-switch.
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) { this.adds.push({ from, to, value }); }
  finish() { return { adds: this.adds.slice() }; }
}
const StubDecoration = {
  none: { none: true },
  widget: (spec) => ({ ...spec, widgetDecoration: true }),
  mark: (spec) => ({ ...spec, markDecoration: true }),
};
const StubStateEffect = {
  define() {
    const type = {};
    type.of = (value) => ({ value, is: (other) => other === type });
    return type;
  },
};
class FakePlugin {
  constructor(app) { this.app = app; }
}

const originalLoad = Module._load;
Module._load = function loadAgentsDashStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: class {},
      Plugin: FakePlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField: { _agentField: "info" },
      editorLivePreviewField: { _agentField: "live" },
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value }, StateEffect: StubStateEffect, RangeSetBuilder: StubRangeSetBuilder };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: StubDecoration,
      WidgetType: StubWidgetType,
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: () => null }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const h = LedgerToolsPlugin.helpers;
const NOW = new Date("2026-12-17T19:00:00-05:00");

function fm(overrides = {}) {
  return Object.freeze({
    agent: "sase-1yx.8.1.7",
    run: "req-1",
    state: "running",
    state_since: "2026-12-17T18:00:00-05:00",
    evidence: 0,
    origin: "dispatch",
    request: "req-1",
    bead: "sase-1yx.8.1.7",
    project: "sase",
    mode: "direct",
    visibility: "private",
    ...overrides,
  });
}

function entry(stem, frontmatter, extra = {}) {
  return { stem, path: `agents/2026/${stem}.md`, frontmatter, taskClosed: false, taskLine: "", ...extra };
}

test("DASH1: exact five-section order, newest first with stem tie-break", () => {
  const model = h.agentsDashModelFromEntries([
    entry("run-a", fm({ agent: "run-a", state: "queued", state_since: "2026-12-17T17:00:00-05:00", bead: "b-a", request: "r-a" })),
    entry("held-a", fm({ agent: "held-a", state: "held", state_since: "2026-12-17T16:00:00-05:00", bead: "b-h", request: "r-h" })),
    entry("rev-a", fm({ agent: "rev-a", state: "review", state_since: "2026-12-17T15:00:00-05:00", bead: "b-r", request: "r-r" })),
    entry("fail-a", fm({ agent: "fail-a", state: "failed", state_since: "2026-12-17T14:00:00-05:00", bead: "b-f", request: "r-f" })),
    entry("need-a", fm({ agent: "need-a", state: "needs_you", state_since: "2026-12-17T13:00:00-05:00", bead: "b-n", request: "r-n" })),
  ], NOW);
  assert.equal(model.empty, false);
  assert.deepEqual(model.sections.map((s) => s.id), ["needs_you", "failed", "review", "held", "running"]);
  assert.deepEqual(model.sections.map((s) => s.name), ["Needs you", "Failed", "Ready to review", "Held", "Running"]);
  const running = model.sections.find((s) => s.id === "running");
  assert.equal(running.rows[0].pillText, "◌ Queued");
});

test("DASH2: redo next: chain folds into one delegation with a generation count", () => {
  const oldFm = fm({ agent: "gen-1", state: "running", bead: "b-1", request: "r-1", next: "gen-2" });
  const headFm = fm({ agent: "gen-2", state: "running", bead: "b-1", request: "r-1" });
  const model = h.agentsDashModelFromEntries([entry("gen-1", oldFm), entry("gen-2", headFm)], NOW);
  assert.equal(model.count, 1);
  assert.equal(model.sections.length, 1);
  assert.equal(model.sections[0].rows[0].stem, "gen-2");
  assert.equal(model.sections[0].rows[0].generations, 2);
});

test("DASH3: closed tasks and resolved-terminal notes are omitted", () => {
  const model = h.agentsDashModelFromEntries([
    entry("closed-1", fm({ agent: "closed-1", state: "running", bead: "b-c", request: "r-c" }), { taskClosed: true }),
    entry("acc-1", fm({ agent: "acc-1", state: "accepted", bead: "b-a", request: "r-a" })),
    entry("drop-1", fm({ agent: "drop-1", state: "dropped", bead: "b-d", request: "r-d" })),
    entry("dec-1", fm({ agent: "dec-1", state: "declined", bead: "b-x", request: "r-x" })),
    entry("unk-1", fm({ agent: "unk-1", state: "unknown", bead: "b-u", request: "r-u" })),
    entry("live-1", fm({ agent: "live-1", state: "needs_you", bead: "b-live", request: "r-live" })),
  ], NOW);
  assert.equal(model.count, 1);
  assert.equal(model.sections[0].rows[0].stem, "live-1");
});

test("DASH4: Epic k/n, stale Checking, Review thin, and gh_* suppression", () => {
  const fresh = NOW.getTime() - 60 * 1000;
  const stale = NOW.getTime() - 10 * 60 * 1000;
  const epic = h.agentsDashModelFromEntries([
    entry("epic-1", fm({
      agent: "epic-1", state: "running", bead: "b-e", request: "r-e",
      observed_at: new Date(fresh).toISOString(), progress: "Epic · 1/2", project: "gh_sase",
    })),
  ], NOW);
  assert.match(epic.sections[0].rows[0].pillText, /Epic · 1\/2/);
  assert.equal(epic.sections[0].rows[0].projectLabel, "", "gh_* keys never render");

  const checking = h.agentsDashModelFromEntries([
    entry("old-1", fm({
      agent: "old-1", state: "running", bead: "b-o", request: "r-o",
      observed_at: new Date(stale).toISOString(), progress: "Epic · 2/5",
    })),
  ], NOW);
  assert.match(checking.sections[0].rows[0].pillText, /Checking/);

  const thin = h.agentsDashModelFromEntries([
    entry("thin-1", fm({ agent: "thin-1", state: "review_thin", bead: "b-t", request: "r-t" })),
  ], NOW);
  assert.equal(thin.sections[0].id, "review");
  assert.equal(thin.sections[0].rows[0].pillText, "✓ Review · thin");
});

test("DASH5: real zero state carries no badge", () => {
  const model = h.agentsDashModelFromEntries([], NOW);
  assert.equal(model.empty, true);
  assert.equal(model.count, 0);
  assert.deepEqual(model.sections, []);
  assert.equal(h.AGENTS_DASH_ZERO_TEXT, "No active delegations");
});

test("DASH6: dash stays inert until agents_dash.enabled is true", () => {
  assert.equal(h.agentsDashEnabled({ fsModule: null }), false);
  const fsModule = { readFileSync: () => "agents_dash:\n  enabled: true\n", statSync: () => ({ mtimeMs: 1, size: 10 }) };
  const enabled = h.agentsDashEnabled({ fsModule, parseYaml: () => ({ agents_dash: { enabled: true } }), configPath: "/tmp/bob/config.yml" });
  assert.equal(enabled, true);
  const disabled = h.agentsDashEnabled({ fsModule, parseYaml: () => ({}), configPath: "/tmp/bob/config.yml" });
  assert.equal(disabled, false);
});

test("DASH7: keyboard map covers Enter, t, and o with focusable rows", () => {
  const proto = h.BobLedgerToolsAgentsDashMixin.prototype;
  assert.equal(typeof proto.agentsDashKeydown, "function");
  assert.equal(typeof proto.agentsDashOpenCard, "function");
  const src = proto.agentsDashKeydown.toString();
  assert.match(src, /enter/i);
  assert.match(src, /"t"/);
  assert.match(src, /"o"/);
  const rowSrc = proto.agentsDashBuildRow.toString();
  assert.match(rowSrc, /tabindex/);
  assert.match(rowSrc, /data-bob-agents-row/);
});
