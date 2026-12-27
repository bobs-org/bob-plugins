// The agents a cancel stops, as the Cancel step, the project preview, and the
// merge and cancel labels show them. The notes go through the real
// `api.agentStops` of Bob Ledger Tools, so both plugins agree on its shape.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const {
  helpers,
  buildScheduleReasonConfig,
  createBulletPropertyPickerHarness,
} = require("./navigation-hotkeys-harness.cjs");
const { ElementStub } = require("./modal-harness.cjs");

const originalLoad = Module._load;
Module._load = function loadLedgerStubs(request, parent, isMain) {
  if (request === "obsidian") return { Plugin: class {}, Notice: class {}, parseYaml: () => ({}) };
  if (request.startsWith("@codemirror/")) return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const NOW = new Date("2026-12-24T18:45:30-05:00");

function note(agent, state, extra = {}) {
  return {
    agent,
    bead: agent,
    run: `run-${agent}`,
    origin: "dispatch",
    state,
    state_since: "2026-12-24T18:33:00-05:00",
    evidence: 0,
    ...extra,
  };
}

const link = (agent) => `[[agents/2026/${agent}|🤖 ${agent}]]`;

// `notes` maps an agent to its frontmatter; null is a note with no metadata.
function ledgerApi(notes) {
  const ledger = Object.create(LedgerToolsPlugin.prototype);
  ledger.agentChipsNow = () => NOW;
  ledger.agentMachines = () => null;
  ledger.app = {
    metadataCache: {
      getFirstLinkpathDest(linkpath) {
        const agent = String(linkpath).split("/").pop();
        return Object.hasOwn(notes, agent) ? { path: `${linkpath}.md`, agent } : null;
      },
      getFileCache: (file) => (notes[file.agent] ? { frontmatter: notes[file.agent] } : null),
    },
  };
  return ledger.agentStopsApi();
}

function ledgerApp(notes, extraApi = {}) {
  const api = { ...(notes ? { agentStops: ledgerApi(notes) } : {}), ...extraApi };
  return { plugins: { plugins: { "bob-ledger-tools": { api } } } };
}

function openCancelStep(content, app, open = {}) {
  const harness = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    baseDate: new Date(2026, 11, 24),
    content,
    // The first task: line 0, or the line after the frontmatter.
    cursor: { line: content.startsWith("---") ? content.split("\n").length - 1 : 0, ch: 0 },
    app,
  });
  assert.equal(harness.open(open), true);
  const picker = harness.plugin.activeBulletPropertyPicker;
  picker.showCancelReasonStage(picker.propertyItems.find((row) => row.kind === "cancel-task"));
  assert.equal(picker.stage, "cancel-reason");
  return picker;
}

// The subtitle's lines, as `updateSubtitle` paints them.
function subtitleLines(picker) {
  picker.subtitleEl = new ElementStub();
  picker.updateSubtitle();
  return picker.subtitleEl.children.length > 0
    ? picker.subtitleEl.children.map((child) => child.textContent)
    : [picker.subtitleEl.textContent];
}

const SUMMARY = "Ready → Cancelled · Thu 2026-12-24 · nothing written yet";

test("the wording for one agent, several, many, and none", () => {
  const stops = ["a", "b", "c", "d", "e"].map((name) => ({ name, status: "running 12m" }));
  assert.equal(helpers.formatCancelAgentStopsLine(stops.slice(0, 1)), "Also stops 🤖 a · running 12m");
  assert.equal(helpers.formatCancelAgentStopsLine(stops.slice(0, 2)), "Also stops 2 agents · 🤖 a · 🤖 b");
  assert.equal(helpers.formatCancelAgentStopsLine(stops), "Also stops 5 agents · 🤖 a · 🤖 b · 🤖 c +2 more");
  assert.equal(helpers.formatCancelAgentStopsLine([]), "");
  assert.equal(helpers.formatCancelAgentStopsLine(null), "");
  assert.equal(helpers.formatProjectCancelAgentRow([]), null);
  const row = helpers.formatProjectCancelAgentRow(stops.slice(0, 1));
  assert.equal(row.title, "🤖 Stops 1 agent");
  assert.equal(row.detail, "a running 12m");
});

test("the Cancel step names the task's unfinished agent under its summary", () => {
  const content = `- [ ] #task Fix images ${link("sase-249")} ^fix`;
  const cases = [
    [note("sase-249", "running"), "Also stops 🤖 sase-249 · running 12m"],
    [note("sase-249", "queued"), "Also stops 🤖 sase-249 · queued"],
    [note("sase-249", "held"), "Also stops 🤖 sase-249 · held"],
    [note("sase-249", "needs_you"), "Also stops 🤖 sase-249 · needs you"],
  ];
  for (const [frontmatter, line] of cases) {
    const picker = openCancelStep(content, ledgerApp({ "sase-249": frontmatter }));
    assert.deepEqual(subtitleLines(picker), [SUMMARY, line]);
    picker.close();
  }
});

test("the Cancel step is unchanged when no agent would stop", () => {
  const content = `- [ ] #task Fix images ${link("sase-249")} ^fix`;
  const apps = {
    finished: ledgerApp({ "sase-249": note("sase-249", "review") }),
    failed: ledgerApp({ "sase-249": note("sase-249", "failed") }),
    "manual bind": ledgerApp({ "sase-249": note("sase-249", "running", { origin: "bind" }) }),
    "unindexed note": ledgerApp({ "sase-249": null }),
    "damaged note": ledgerApp({ "sase-249": note("sase-249", "running", { run: "" }) }),
    "missing note": ledgerApp({}),
    "older Ledger Tools": ledgerApp(null),
    "throwing API": ledgerApp(null, { agentStops: { version: 1, forTasks() { throw new Error("x"); } } }),
    "no Ledger Tools": {},
  };
  for (const [name, app] of Object.entries(apps)) {
    const picker = openCancelStep(content, app);
    assert.deepEqual(subtitleLines(picker), [SUMMARY], name);
    picker.close();
  }
  const plain = openCancelStep("- [ ] #task Fix images ^fix", ledgerApp({}));
  assert.deepEqual(subtitleLines(plain), [SUMMARY]);
  plain.close();
});

test("a counted cancel lists the agents of its open tasks once each", () => {
  const content = [
    `- [ ] #task One ${link("a")} ^one`,
    `- [/] #task Two ${link("b")} ${link("a")} ^two`,
    `- [x] #task Three ${link("c")} ^three`,
    `- [ ] #task Four ^four`,
  ].join("\n");
  const notes = { a: note("a", "running"), b: note("b", "queued"), c: note("c", "running") };
  const picker = openCancelStep(content, ledgerApp(notes), { countExplicit: true, additionalTaskCount: 3 });
  assert.ok(picker.pendingCancel.openCount > 1, "the batch is counted");
  assert.equal(subtitleLines(picker)[1], "Also stops 2 agents · 🤖 a · 🤖 b");
  picker.close();
});

test("a Task Link cancel reads each task beside its own note", () => {
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  Object.assign(picker, {
    app: ledgerApp({ a: note("a", "running"), b: note("b", "queued") }),
    pendingCancel: { cancelKind: "link" },
    isLinkSession: () => true,
    linkSession: {
      resolved: [
        { path: "work.md", rawLine: `- [ ] #task One ${link("a")} ^one` },
        { path: "home.md", rawLine: `- [-] #task Two ${link("b")} ^two` },
      ],
    },
  });
  assert.deepEqual(helpers.agentStopsForTasks(picker, helpers.cancelStageTasks(picker)).map((stop) => stop.name), ["a"]);
});

test("the project Cancel step counts the agents on the tasks bob would cancel", async () => {
  const rows = [
    // bob's `text` is the task without its list marker and block ID.
    { path: "ship.md", line: 6, text: `One ${link("a")}`, lane: "in_progress" },
    { path: "ship.md", line: 7, text: `Two ${link("b")}`, lane: "ready" },
    { path: "sub.md", line: 3, text: `Three ${link("c")}`, lane: "ready" },
    { path: "sub.md", line: 4, text: "Four", lane: "ready" },
  ];
  const report = {
    ok: true,
    project: { name: "Ship", path: "Tasks.md" },
    cascade: { tasks: 4, in_progress: 1, next: 0, notes: 2, subprojects: ["Sub"], rows },
  };
  const notes = { a: note("a", "running"), b: note("b", "queued"), c: note("c", "review") };
  const lifecycle = {
    version: 1,
    capability: async () => ({ ok: true }),
    preview: async () => ({ ok: true, report }),
    cancel: async () => ({ ok: true, report }),
  };
  const content = '---\ntype: "[[project]]"\n---\n- [ ] #task Ship it ^prj';
  const picker = openCancelStep(content, ledgerApp(notes, { projectLifecycle: lifecycle }));
  await picker.projectCancelPreviewPromise;
  const titles = picker.getFilteredItems().map((item) => item.title).filter(Boolean);
  assert.deepEqual(titles, [
    "📁 Takes 4 open tasks with it",
    "🧩 Across 1 sub-project",
    "🤖 Stops 2 agents",
    "Each logs 📁 project canceled · Ship",
  ]);
  const row = picker.getFilteredItems().find((item) => /Stops/.test(item.title));
  assert.equal(row.detail, "a running 12m · b queued");
  assert.equal(subtitleLines(picker).length, 1, "the row says it; the subtitle does not repeat it");
  picker.close();

  const quiet = openCancelStep(content, ledgerApp({}, { projectLifecycle: lifecycle }));
  await quiet.projectCancelPreviewPromise;
  assert.equal(quiet.getFilteredItems().some((item) => /Stops/.test(item.title || "")), false);
  quiet.close();
});

function labelPicker(overrides) {
  const strip = new ElementStub();
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  Object.assign(picker, {
    app: ledgerApp({ a: note("a", "running"), b: note("b", "queued") }),
    stage: "relation-label",
    selectedIndex: 0,
    ensureRelationConsequenceStrip: () => strip,
    isLinkedFromSession: () => false,
    relationStageSourceRefs: () => [
      { path: "work.md", line: 0, rawLine: `- [/] #task Source ${link("a")} ^src` },
    ],
    relationLabelTargets: [
      { path: "home.md", line: 0, rawLine: `- [ ] #task Target ${link("b")} ^dst` },
    ],
    ...overrides,
  });
  return {
    picker,
    text() {
      picker.refreshRelationConsequenceStrip();
      return strip.children.map((child) => child.textContent).join("");
    },
  };
}

const MERGE_ROW = { kind: "relation-label", label: "merged into", configuredMerge: true };
const MERGE_REPORT = {
  merges: [{
    source: { path: "work.md", block_id: "src", title: "Source" },
    target: { path: "home.md", block_id: "dst", title: "Target", kind: "task" },
    outcome: "merged",
    moved_notes: 2,
  }],
};

test("the merge preview names the agent of the merged task, not the target's", () => {
  const { picker, text } = labelPicker({ visibleItems: [MERGE_ROW] });
  assert.equal(text(), "⤵ merges source · ↵ link & merge · stops 🤖 a · running 12m");
  picker.relationMergePreview = helpers.taskMergePreviewSummary(MERGE_REPORT);
  assert.equal(
    text(),
    "⤵ Merges “Source” into “Target” · copies 2 notes · cancels “Source” · stops 🤖 a · running 12m",
  );

  const reversed = labelPicker({ visibleItems: [MERGE_ROW], isLinkedFromSession: () => true });
  assert.match(reversed.text(), / · stops 🤖 b · queued$/, "Linked-from merges the picked task");
  const closed = labelPicker({
    visibleItems: [MERGE_ROW],
    relationStageSourceRefs: () => [{ path: "work.md", line: 0, rawLine: `- [-] #task Source ${link("a")} ^src` }],
  });
  assert.equal(closed.text(), "⤵ merges source · ↵ link & merge", "a closed source is not canceled again");
  const both = labelPicker({
    visibleItems: [MERGE_ROW],
    relationStageSourceRefs: () => ["a", "b"].map((agent, line) => (
      { path: "work.md", line, rawLine: `- [ ] #task ${agent} ${link(agent)} ^${agent}` }
    )),
  });
  assert.match(both.text(), / · stops 2 agents · 🤖 a · 🤖 b$/);
});

test("a cancel label names the agent it stops; a complete label lets it finish", () => {
  const source = { text: "Source", blockId: "src", cancels: true };
  const row = { kind: "relation-label", label: "duplicate of" };
  const cancels = labelPicker({
    visibleItems: [{ ...row, cancelPreview: { sources: [source], cancels: [source], completes: [] } }],
  });
  assert.match(cancels.text(), /^⊘ Cancels “Source”.* · stops 🤖 a · running 12m$/);
  const completes = labelPicker({
    visibleItems: [{ ...row, label: "done by", cancelPreview: { cancels: [], completes: [source] } }],
  });
  assert.doesNotMatch(completes.text(), /stops/);
  const plain = labelPicker({ visibleItems: [{ ...row, label: "see also", cancelPreview: { cancels: [], completes: [] } }] });
  assert.doesNotMatch(plain.text(), /stops/);
});
