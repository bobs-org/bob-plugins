// Agent chips and the alias glyph: AC vectors for the display-only chip after
// `[[agents/<YYYY>/<stem>|🤖 …]]` links (bob-cli `docs/agents.md` v1 notes).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");

const editorInfoField = { _agentField: "info" };
const editorLivePreviewField = { _agentField: "live" };

class StubWidgetType {}
class StubRangeSetBuilder {
  constructor() { this.adds = []; }
  add(from, to, value) {
    const last = this.adds[this.adds.length - 1];
    if (last && from < last.from) throw new Error("RangeSetBuilder ranges must be sorted");
    this.adds.push({ from, to, value });
  }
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
const StubViewPlugin = { fromClass: (cls, options) => ({ cls, options }) };
class FakePlugin {
  constructor(app) { this.app = app; }
}
class TestNotice {
  constructor(message) { TestNotice.messages.push(String(message)); }
}
TestNotice.messages = [];

const originalLoad = Module._load;
Module._load = function loadAgentChipStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      Notice: TestNotice,
      Plugin: FakePlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField,
      editorLivePreviewField,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value },
      StateEffect: StubStateEffect,
      RangeSetBuilder: StubRangeSetBuilder,
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: StubViewPlugin,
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
const ROOT = path.join(__dirname, "..", "plugins", "bob-ledger-tools");
const LINK = "[[agents/2026/bob-cli-k3|🤖 bob-cli-k3]]";
const TASK = `- [/] #task Fix images from Google Keep! ${LINK}`;
const NOW = new Date("2026-12-14T18:45:30-05:00");
const RUNNING = Object.freeze({
  parent: "[[work]]",
  agent: "bob-cli-k3",
  run: "run-7f3a",
  task: "[[work#^gkeep-images]]",
  project: "bob-cli",
  mode: "manual",
  origin: "bind",
  state: "running",
  state_since: "2026-12-14T18:33:00-05:00",
  model: "opus",
  host: "athena",
  launched_at: "2026-12-14T18:33:00-05:00",
  ended_at: null,
  outcome: null,
  summary: null,
  verify: null,
  evidence: 0,
  content: "agent-authored",
});
const REVIEW = Object.freeze({
  ...RUNNING,
  state: "review",
  state_since: "2026-12-14T19:05:00-05:00",
  ended_at: "2026-12-14T19:05:00-05:00",
  outcome: "done",
  summary: "Pictures copy into img/",
  verify: "Run bob gkeep pull on a note with a picture",
  evidence: 3,
});

// A claimed dispatch note (bob-cli bob-claim): the seven dispatch keys are
// sparse and follow `content`; `run` is the request ID.
const DISPATCH = Object.freeze({
  ...RUNNING,
  agent: "sase-1yx.9",
  run: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  mode: "direct",
  origin: "dispatch",
  state: "claimed",
  host: null,
  launched_at: null,
  request: "8d3f0c2a-6b1e-4f7a-9c55-2e7d1b0a4c19",
  bead: "sase-1yx.9",
});
const OBSERVED = (minutesAgo) => new Date(NOW.getTime() - minutesAgo * 60000).toISOString();

function factsFor(frontmatter) {
  return h.agentNoteFactsFromFrontmatter(frontmatter);
}
function modelFor(frontmatter, now = NOW) {
  return h.agentChipModel(factsFor(frontmatter), now, "bob-cli-k3");
}

// --- Tokenizer -----------------------------------------------------------------

test("AC1: the tokenizer finds agent links and the alias's robot range", () => {
  const tokens = h.agentLinkTokens(TASK);
  assert.equal(tokens.length, 1);
  const [token] = tokens;
  assert.equal(TASK.slice(token.start, token.end), LINK);
  assert.equal(token.pathPart, "agents/2026/bob-cli-k3");
  assert.equal(token.stem, "bob-cli-k3");
  assert.equal(TASK.slice(token.glyph.from, token.glyph.to), "🤖");

  const vs16 = "- [ ] #task Go [[agents/2026/a1|🤖️ a1]]";
  const [withVs16] = h.agentLinkTokens(vs16);
  assert.equal(vs16.slice(withVs16.glyph.from, withVs16.glyph.to), "🤖️");

  const md = h.agentLinkTokens("- [ ] #task [[agents/2026/a2.md|🤖 a2]]");
  assert.equal(md[0].pathPart, "agents/2026/a2");

  const two = h.agentLinkTokens("- [ ] #task [[agents/2026/a|🤖 a]] then [[agents/2026/b]]");
  assert.deepEqual(two.map((entry) => entry.stem), ["a", "b"]);
  assert.equal(two[1].glyph, null, "a bare agent link has no alias glyph");
});

test("AC2: non-agent links, embeds, inline code, and bare robots yield no glyph or token", () => {
  assert.deepEqual(h.agentLinkTokens("- [ ] #task [[mail/2026/note|✉️ Ada]]"), []);
  assert.deepEqual(h.agentLinkTokens("- [ ] #task [[agents]] [[agents/README]] [[agents/26/x]]"), []);
  assert.deepEqual(h.agentLinkTokens(`- [ ] #task !${LINK}`), []);
  assert.deepEqual(h.agentLinkTokens("- [ ] #task `[[agents/2026/x|🤖 x]]`"), []);
  assert.equal(h.agentLinkTokens("- [ ] #task [[agents/2026/x|🤖]]")[0].glyph, null);
  assert.equal(h.agentLinkTokens("- [ ] #task [[agents/2026/x|robot 🤖 x]]")[0].glyph, null);
  assert.equal(h.agentLinkTokens("- [ ] #task [[agents/2026/x#^frag|🤖 x]]")[0].pathPart, "agents/2026/x");
  assert.deepEqual(h.agentLinkTokens(null), []);
});

// --- Frontmatter → facts -------------------------------------------------------

test("AC3: frontmatter becomes facts; missing identity keys are damaged", () => {
  const facts = factsFor(REVIEW);
  assert.equal(facts.damaged, false);
  assert.equal(facts.agent, "bob-cli-k3");
  assert.equal(facts.run, "run-7f3a");
  assert.equal(facts.state, "review");
  assert.equal(facts.stateSince, "2026-12-14T19:05:00-05:00");
  assert.equal(facts.evidence, 3);
  assert.equal(facts.summary, "Pictures copy into img/");
  assert.equal(factsFor({ ...REVIEW, evidence: "2" }).evidence, 2, "a quoted count still parses");
  assert.equal(factsFor({ ...REVIEW, state: "Review" }).state, "review");
  for (const key of ["agent", "run", "state", "evidence"]) {
    const broken = { ...REVIEW };
    delete broken[key];
    assert.equal(factsFor(broken).damaged, true, `missing ${key} is damaged`);
  }
  assert.equal(factsFor({ ...REVIEW, evidence: -1 }).damaged, true);
  assert.equal(factsFor(null), null);
  assert.equal(factsFor(["agent"]), null);
});

// --- Labels --------------------------------------------------------------------

test("AC4: every v1 state renders its label", () => {
  assert.equal(modelFor(RUNNING).text, "● 12m");
  assert.equal(modelFor(REVIEW).text, "✓ review · 3");
  const thin = modelFor({ ...REVIEW, state: "review_thin", evidence: 0 });
  assert.equal(thin.text, "✓ review · no evidence");
  assert.equal(thin.tone, "thin", "review_thin is the amber tone");
  assert.equal(modelFor({ ...REVIEW, state: "declined", outcome: "declined" }).text, "⊘ declined");
  assert.equal(modelFor({ ...REVIEW, state: "failed" }).text, "✕ failed");
  assert.equal(modelFor({ ...REVIEW, state: "unknown" }).text, "? unknown");
});

test("AC5: dispatch-only states render their dispatch words; accepted stays reserved", () => {
  const claimed = modelFor({ ...DISPATCH, state: "claimed" });
  assert.equal(claimed.text, "◌ Queued");
  assert.equal(claimed.tone, "pending");
  assert.equal(claimed.state, "claimed", "the note state is kept for the card and CSS");
  assert.equal(modelFor({ ...DISPATCH, state: "queued" }).text, "◌ Queued");
  assert.equal(modelFor({ ...DISPATCH, state: "held" }).text, "◌ Held");
  const asks = modelFor({ ...DISPATCH, state: "needs_you" });
  assert.equal(asks.text, "? Needs you");
  assert.equal(asks.tone, "asks");
  assert.equal(asks.tooltip, "sase-1yx.9 · Needs you");
  assert.equal(modelFor({ ...REVIEW, state: "accepted" }).text, "✓ accepted");
  assert.equal(modelFor({ ...REVIEW, state: "dropped" }).text, "⊘ dropped");
});

const MACHINES = Object.freeze({
  machines: [{ name: "athena", label: "home", color: "blue" }, { name: "apollo", label: "rendezvous", color: "orange" }],
  defaultName: "athena",
  invalid: false,
});
function machineModelFor(frontmatter, config = MACHINES) {
  return h.agentChipModel(h.agentFactsWithMachine(factsFor(frontmatter), config), NOW, "x");
}

test("AC5a: a dispatch chip names its assigned machine right after the state word", () => {
  const on = (state, extra = {}) => machineModelFor({ ...DISPATCH, dispatch_host: "apollo", state, ...extra });
  const running = { observed_at: OBSERVED(1) };
  const cases = [
    [on("claimed"), "◌ Queued for apollo"],
    [on("queued"), "◌ Queued for apollo"],
    [on("running", running), "● Running on apollo · 12m"],
    [on("running"), "● Running on apollo · 12m"],
    [on("running", { ...running, progress: "Epic · 2/5" }), "● apollo · Epic · 2/5"],
    [on("running", { observed_at: OBSERVED(26) }), "◌ Checking apollo · seen 26m ago"],
    [on("running", { observed_at: "later" }), "◌ Checking apollo"],
    [on("needs_you"), "? Needs you · apollo"],
    [on("review"), "✓ Review · apollo"],
    [on("review", { evidence: 3 }), "✓ Review · apollo · 3"],
    [on("review_thin"), "✓ Review · apollo · no evidence"],
    [on("held", { reason: "waiting for the weekly budget to reset" }), "◌ Held · apollo · waiting for the weekly…"],
    [on("failed", { reason: "launch failed" }), "✕ Failed · apollo · launch failed"],
    [on("dropped"), "⊘ Dropped · apollo"],
  ];
  for (const [model, text] of cases) {
    assert.equal(model.text, text);
    assert.equal(model.textParts.join(""), text);
    assert.equal(model.textParts[1], "apollo", "only the name takes the hue");
    assert.equal(model.machine.color, "orange");
    assert.ok(h.agentChipWordCount(text) <= h.AGENT_CHIP_MAX_WORDS, text);
  }
  assert.equal(on("running", running).tooltip, "sase-1yx.9 · Running on apollo for 12m · seen 1m ago");
  assert.equal(on("running", { observed_at: OBSERVED(26) }).tooltip, "sase-1yx.9 · Checking apollo · last seen running 26m ago");
});

test("AC5b: dispatch_host names a dispatched run's machine, host never does, and no list means no name", () => {
  const seenElsewhere = machineModelFor({ ...DISPATCH, state: "queued", dispatch_host: "apollo", host: "athena" });
  assert.equal(seenElsewhere.text, "◌ Queued for apollo");
  const unstamped = machineModelFor({ ...DISPATCH, state: "queued", host: "apollo" });
  assert.equal(unstamped.text, "◌ Queued for athena", "no dispatch_host is the default machine");
  assert.equal(unstamped.machine.kind, "default");
  const gone = machineModelFor({ ...DISPATCH, state: "queued", dispatch_host: "Zeus.Local" });
  assert.equal(gone.text, "◌ Queued for zeus-local");
  assert.equal(gone.machine.kind, "unknown");
  assert.match(gone.tooltip, /zeus-local is not a configured machine/);

  // The list is the switch: without it nothing changes.
  const stamped = { ...DISPATCH, state: "queued", dispatch_host: "apollo" };
  for (const config of [null, { machines: [], defaultName: null, invalid: true }]) {
    assert.deepEqual(machineModelFor(stamped, config), h.agentChipModel(factsFor(stamped), NOW, "x"));
    assert.equal(machineModelFor(stamped, config).text, "◌ Queued");
  }
  assert.equal(h.agentMachineSlug("Athena.Local"), "athena-local");
  assert.equal(h.agentMachineSlug("-mac_mini-"), "mac_mini");
  assert.equal(h.agentMachineSlug("..."), "");
});

test("AC5b2: a run stamped with a machine's old name shows the name it has now", () => {
  const config = {
    ...MACHINES, machines: [...MACHINES.machines, { name: "hypnos", hosts: ["mac", "mac-local"], label: "laptop", color: "green" }],
  };
  for (const dispatchHost of ["mac", "Mac.local", "hypnos"]) {
    const model = machineModelFor({ ...DISPATCH, state: "queued", dispatch_host: dispatchHost }, config);
    assert.equal(model.text, "◌ Queued for hypnos", dispatchHost);
    assert.deepEqual({ ...model.machine }, { name: "hypnos", kind: "named", color: "green" });
  }
  assert.equal(machineModelFor({ ...RUNNING, host: "mac" }, config).text, "● Running on hypnos · 12m", "a manual bind too");
  assert.equal(h.agentMachineFor("macs", config).kind, "unknown");
  assert.equal(h.agentMachineFor("", config).name, "athena");
});

test("AC5c: a manual bind names the configured machine it was seen on, and nothing else", () => {
  assert.equal(RUNNING.origin, "bind");
  const seenOn = (host, extra = {}) => machineModelFor({ ...RUNNING, host, ...extra });
  assert.equal(seenOn("athena").text, "● Running on athena · 12m");
  assert.equal(seenOn("Apollo").text, "● Running on apollo · 12m");
  assert.deepEqual({ ...seenOn("apollo").machine }, { name: "apollo", kind: "named", color: "orange" });
  assert.equal(machineModelFor({ ...REVIEW, host: "athena" }).text, "✓ Review · athena · 3");
  assert.equal(seenOn("apollo").card, false, "a manual chip stays passive");
  // A laptop is no mistake, a missing host is no default, and a stray dispatch
  // stamp is no assignment.
  const plain = h.agentChipModel(factsFor({ ...RUNNING, host: "" }), NOW, "x");
  for (const model of [seenOn("work-laptop"), seenOn(""), seenOn("", { dispatch_host: "apollo" })]) {
    assert.equal(model.text, plain.text);
    assert.equal(model.machine, plain.machine);
  }
  assert.equal(seenOn("athena", { dispatch_host: "apollo" }).machine.name, "athena");
  assert.equal(machineModelFor({ ...RUNNING, host: "athena" }, null).text, "● 12m");
});

test("AC6: the state word is always in the label or tooltip, and shapes differ by state", () => {
  for (const [state, spec] of Object.entries(h.AGENT_CHIP_STATES)) {
    const model = modelFor({ ...REVIEW, state });
    assert.ok(model, state);
    assert.equal(model.state, state);
    assert.ok(model.text.startsWith(spec.shape + " "), `${state} leads with its shape`);
    assert.ok(model.tooltip.includes(spec.word), `${state} tooltip names "${spec.word}"`);
    assert.ok(model.tooltip.startsWith("bob-cli-k3 · "), `${state} tooltip names the agent`);
  }
  const shapes = new Set(["running", "review", "declined", "failed", "unknown"].map((state) => h.AGENT_CHIP_STATES[state].shape));
  assert.equal(shapes.size, 5, "the v1 terminal and live states have distinct shapes");
  assert.equal(modelFor(RUNNING).tooltip, "bob-cli-k3 · running for 12m");
  assert.equal(modelFor(REVIEW).tooltip, "bob-cli-k3 · review · 3 evidence items · Pictures copy into img/");
  assert.equal(modelFor({ ...REVIEW, evidence: 1 }).tooltip, "bob-cli-k3 · review · 1 evidence item · Pictures copy into img/");
});

test("AC7: untruthful data shows the neutral chip, never a guessed state", () => {
  const missing = h.agentChipModel(null, NOW, "bob-cli-k3");
  assert.equal(missing.text, "⋯ no status");
  assert.equal(missing.tone, "neutral");
  assert.equal(missing.neutral, "missing");
  assert.equal(missing.state, "");
  assert.match(missing.tooltip, /^bob-cli-k3 · no status · Agent note not found$/);
  assert.equal(h.agentChipModel({ unindexed: true }, NOW, "x").neutral, "unindexed");
  const damaged = { ...RUNNING };
  delete damaged.run;
  assert.equal(modelFor(damaged).neutral, "damaged");
  assert.equal(modelFor(damaged).text, "⋯ no status");
  const future = modelFor({ ...RUNNING, state: "paused" });
  assert.equal(future.neutral, "unrecognized");
  assert.match(future.tooltip, /unrecognized state: paused/);
});

test("AC8: running without a usable state_since keeps the word, never a wrong time", () => {
  assert.equal(modelFor({ ...RUNNING, state_since: null }).text, "● running");
  assert.equal(modelFor({ ...RUNNING, state_since: "yesterday" }).text, "● running");
  assert.equal(modelFor({ ...RUNNING, state_since: "2026-12-14T20:00:00-05:00" }).text, "● running");
  assert.equal(modelFor({ ...REVIEW, evidence: 0 }).text, "✓ review", "an inconsistent zero count is dropped, not shown");
});

// --- Elapsed -------------------------------------------------------------------

test("AC9: elapsed formatting", () => {
  const since = "2026-12-14T10:00:00-05:00";
  const at = (minutes) => new Date(Date.parse(since) + minutes * 60000);
  assert.equal(h.agentChipElapsed(since, at(0)), "<1m");
  assert.equal(h.agentChipElapsed(since, at(0.9)), "<1m");
  assert.equal(h.agentChipElapsed(since, at(1)), "1m");
  assert.equal(h.agentChipElapsed(since, at(12.99)), "12m", "elapsed floors, never rounds up");
  assert.equal(h.agentChipElapsed(since, at(59)), "59m");
  assert.equal(h.agentChipElapsed(since, at(60)), "1h");
  assert.equal(h.agentChipElapsed(since, at(65)), "1h 5m");
  assert.equal(h.agentChipElapsed(since, at(24 * 60)), "1d");
  assert.equal(h.agentChipElapsed(since, at(27 * 60 + 30)), "1d 3h");
  assert.equal(h.agentChipElapsed(since, at(-3)), "<1m", "small clock skew reads as just started");
  assert.equal(h.agentChipElapsed(since, at(-30)), "", "a far-future stamp is untruthful");
  assert.equal(h.agentChipElapsed("not a time", at(5)), "");
  assert.equal(h.agentChipElapsed("", at(5)), "");
});

// --- Closed owners -------------------------------------------------------------

test("AC10: closed owners suppress the chip", () => {
  for (const status of ["x", "X", "-"]) {
    assert.equal(h.agentChipLineClosed(`- [${status}] #task Done ${LINK}`), true, status);
  }
  for (const status of [" ", "/", "*", "?"]) {
    assert.equal(h.agentChipLineClosed(`- [${status}] #task Open ${LINK}`), false, status);
  }
  assert.equal(h.agentChipLineClosed(`- note ${LINK}`), false);
  assert.equal(h.agentChipLineClosed(`Prose ${LINK}`), false);
});

// --- Live Preview --------------------------------------------------------------

function docFromText(text) {
  const lines = text.split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }
  return {
    length: text.length,
    lines: lines.length,
    line(number) {
      const from = starts[number - 1];
      return { from, to: from + lines[number - 1].length, number, text: lines[number - 1] };
    },
    lineAt(pos) {
      let index = 0;
      while (index + 1 < starts.length && starts[index + 1] <= pos) index += 1;
      const from = starts[index];
      return { from, to: from + lines[index].length, number: index + 1, text: lines[index] };
    },
    toString() { return text; },
  };
}
function makeView(text, live = true) {
  const doc = docFromText(text);
  return {
    visibleRanges: [{ from: 0, to: text.length }],
    state: {
      doc,
      field(field) {
        if (field === editorLivePreviewField) return live;
        if (field === editorInfoField) return { file: { path: "work.md" } };
        return null;
      },
    },
  };
}
function metadataCacheFor(notes) {
  const lookups = [];
  return {
    lookups,
    getFirstLinkpathDest(linkpath) {
      lookups.push(linkpath);
      const key = `${linkpath}.md`;
      return Object.prototype.hasOwnProperty.call(notes, key) ? { path: key } : null;
    },
    getFileCache(file) {
      const frontmatter = notes[file.path];
      return frontmatter === undefined ? null : { frontmatter };
    },
  };
}
function pluginWith(notes) {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.agentChipsEnabled = true;
  plugin.agentChipsNow = () => NOW;
  plugin.app = { metadataCache: metadataCacheFor(notes) };
  return plugin;
}

test("AC11: Live Preview puts the glyph mark on the robot and the chip after ]]", () => {
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": RUNNING });
  const decorations = plugin.buildAgentChipDecorations(makeView(TASK));
  assert.equal(decorations.adds.length, 2);
  const [glyph, chip] = decorations.adds;
  assert.equal(glyph.value.markDecoration, true);
  assert.equal(glyph.value.class, h.AGENT_GLYPH_CLASS);
  assert.equal(glyph.value.attributes[h.AGENT_GLYPH_ATTR], "true");
  assert.equal(TASK.slice(glyph.from, glyph.to), "🤖");
  assert.equal(chip.from, TASK.indexOf("]]") + 2);
  assert.equal(chip.to, chip.from);
  assert.equal(chip.value.side, 1);
  assert.ok(chip.value.widget instanceof h.AgentChipWidget);
  assert.equal(chip.value.widget.model.text, "● 12m");
  assert.ok(plugin.agentChipsLiveAt > 0, "a painted running chip keeps the minute tick eligible");
});

test("AC12: a closed task keeps the glyph but drops the chip", () => {
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": REVIEW });
  const line = `- [x] #task Fix images ${LINK}`;
  const decorations = plugin.buildAgentChipDecorations(makeView(line));
  assert.equal(decorations.adds.length, 1);
  assert.equal(decorations.adds[0].value.markDecoration, true);
});

const CANCELED = `- [-] #task Fix images ${LINK} [cancelled:: 2026-12-14]`;
const NOTE = "agents/2026/bob-cli-k3.md";
const editorChips = (plugin, text) => plugin.buildAgentChipDecorations(makeView(text)).adds
  .filter((add) => add.value.widgetDecoration)
  .map((add) => add.value.widget.model.text);

test("AC33: a canceled line shows ◌ stopping until the run has ended", () => {
  for (const state of ["claimed", "queued", "held", "running", "needs_you"]) {
    const plugin = pluginWith({ [NOTE]: { ...DISPATCH, state, observed_at: OBSERVED(1), reason: "waiting" } });
    assert.deepEqual(editorChips(plugin, CANCELED), ["◌ stopping"], state);
  }
  for (const state of ["review", "review_thin", "declined", "failed", "unknown", "accepted", "dropped", "paused"]) {
    const plugin = pluginWith({ [NOTE]: { ...DISPATCH, state } });
    assert.deepEqual(editorChips(plugin, CANCELED), [], state);
  }
  const running = { ...DISPATCH, state: "running" };
  assert.deepEqual(editorChips(pluginWith({ [NOTE]: running }), CANCELED.replace("[-]", "[x]")), [], "a done task lets it finish");
  assert.deepEqual(editorChips(pluginWith({ [NOTE]: RUNNING }), CANCELED), [], "nothing stops a manual bind");
  assert.deepEqual(editorChips(pluginWith({ [NOTE]: { ...running, next: "[[agents/2026/later]]" } }), CANCELED), []);

  const model = h.agentStoppingChipModel(factsFor(running), NOW);
  assert.equal(model.tooltip, "sase-1yx.9 · stopping · task canceled");
  assert.equal(model.tone, "pending");
  assert.equal(model.card, true, "the chip still opens the Agent Card");
  assert.equal(pluginWith({ [NOTE]: running }).agentChipsTickEligible(), false, "no clock runs for it");
});

test("AC34: a canceled line stays silent about a note it cannot read, and waits for its index", () => {
  const damaged = { ...DISPATCH, state: "running", run: "" };
  assert.deepEqual(editorChips(pluginWith({ [NOTE]: damaged }), CANCELED), []);
  assert.deepEqual(editorChips(pluginWith({}), CANCELED), []);
  const notes = { [NOTE]: undefined };
  const plugin = pluginWith(notes);
  assert.deepEqual(editorChips(plugin, CANCELED), []);
  assert.equal(plugin.agentChipsAwaitingIndex, true);
  notes[NOTE] = { ...DISPATCH, state: "running" };
  assert.deepEqual(editorChips(plugin, CANCELED), ["◌ stopping"]);
});

test("AC35: a stopping chip names its machine like any other, and keeps to the word limit", () => {
  const model = h.agentStoppingChipModel(
    h.agentFactsWithMachine(factsFor({ ...DISPATCH, state: "running", dispatch_host: "apollo" }), MACHINES), NOW,
  );
  assert.equal(model.text, "◌ Stopping on apollo");
  assert.equal(model.textParts.join(""), model.text);
  assert.equal(model.textParts[1], "apollo");
  assert.equal(model.tooltip, "sase-1yx.9 · Stopping on apollo · task canceled");
  assert.ok(h.agentChipWordCount(model.text) <= h.AGENT_CHIP_MAX_WORDS);
});

test("AC36: several tasks at once each follow their own line and note", () => {
  const line = (box, stem) => `- [${box}] #task Work [[agents/2026/${stem}|🤖 ${stem}]]`;
  const plugin = pluginWith({
    "agents/2026/a.md": { ...DISPATCH, agent: "a", state: "running" },
    "agents/2026/b.md": { ...DISPATCH, agent: "b", state: "dropped", reason: "task canceled" },
    "agents/2026/c.md": { ...DISPATCH, agent: "c", state: "queued" },
  });
  const text = [line("-", "a"), line("-", "b"), line("-", "c"), line("/", "a"), line("x", "a"), line(" ", "b")].join("\n");
  assert.deepEqual(editorChips(plugin, text), ["◌ stopping", "◌ stopping", "● 12m", "⊘ Dropped · task canceled"]);
  const two = `- [-] #task Work [[agents/2026/b|🤖 b]] [[agents/2026/c|🤖 c]]`;
  assert.deepEqual(editorChips(plugin, two), ["◌ stopping"], "only the unfinished run of a line");
});

test("AC37: agentStops lists each unfinished dispatch run once, with what it does now", () => {
  const run = (name, state, extra = {}) => ({ ...DISPATCH, agent: name, bead: name, run: `run-${name}`, state, ...extra });
  const plugin = pluginWith({
    "agents/2026/a.md": run("a", "running"),
    "agents/2026/b.md": run("b", "running", { observed_at: OBSERVED(29) }),
    "agents/2026/c.md": run("c", "needs_you"),
    "agents/2026/d.md": run("d", "failed"),
    "agents/2026/e.md": { ...RUNNING, agent: "e" },
  });
  plugin.agentMachines = () => null;
  const api = plugin.agentStopsApi();
  assert.equal(api.version, 1);
  const link = (stem) => `[[agents/2026/${stem}|🤖 ${stem}]]`;
  const stops = api.forTasks([
    { path: "work.md", text: `- [ ] #task One ${link("a")} ${link("d")} ${link("e")}` },
    { path: "work.md", text: `Two ${link("b")} ${link("a")}` },
    { path: "home.md", text: `Three ${link("c")} ${link("gone")} \`${link("a")}\`` },
    { path: "home.md" },
    null,
  ]);
  assert.deepEqual(stops.map((stop) => [stop.name, stop.status]), [
    ["a", "running 12m"], ["b", "checking · seen 29m ago"], ["c", "needs you"],
  ]);
  assert.deepEqual(api.forTasks(null), []);
  plugin.app = null;
  assert.deepEqual(api.forTasks([{ path: "work.md", text: link("a") }]), []);

  const on = (state, extra) => h.agentStopStatus(
    h.agentFactsWithMachine(factsFor(run("a", state, { dispatch_host: "apollo", ...extra })), MACHINES), NOW,
  );
  assert.equal(on("running"), "running on apollo · 12m");
  assert.equal(on("running", { observed_at: OBSERVED(29) }), "checking apollo · seen 29m ago");
  assert.equal(on("queued"), "queued for apollo");
  assert.equal(on("held"), "held · apollo");
});

test("AC13: toggle off, Source mode, and inline code yield no decorations", () => {
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": RUNNING });
  plugin.agentChipsEnabled = false;
  assert.equal(plugin.buildAgentChipDecorations(makeView(TASK)), StubDecoration.none);
  plugin.agentChipsEnabled = true;
  assert.equal(plugin.buildAgentChipDecorations(makeView(TASK, false)), StubDecoration.none);
  assert.equal(plugin.buildAgentChipDecorations(makeView("- [ ] #task `[[agents/2026/bob-cli-k3|🤖 x]]`")).adds.length, 0);
  assert.equal(plugin.buildAgentChipDecorations(makeView("- [ ] #task No agent here")).adds.length, 0);
});

test("AC14: a missing or unindexed note paints the neutral chip and waits for the index", () => {
  const plugin = pluginWith({ "agents/2026/indexing.md": undefined });
  const missing = plugin.buildAgentChipDecorations(makeView(TASK));
  assert.equal(missing.adds[1].value.widget.model.text, "⋯ no status");
  assert.equal(missing.adds[1].value.widget.model.neutral, "missing");
  assert.equal(plugin.agentChipsAwaitingIndex, true);
  const cache = metadataCacheFor({});
  cache.getFirstLinkpathDest = () => ({ path: "agents/2026/indexing.md" });
  plugin.app = { metadataCache: cache };
  assert.deepEqual(plugin.agentNoteFacts("agents/2026/indexing", "work.md"), { unindexed: true });
});

test("AC15: one build looks each agent note up once", () => {
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": REVIEW });
  const text = [TASK, `- [ ] #task Again ${LINK}`, `- [ ] #task Third ${LINK}`].join("\n");
  const decorations = plugin.buildAgentChipDecorations(makeView(text));
  assert.equal(decorations.adds.filter((entry) => entry.value.widgetDecoration).length, 3);
  assert.equal(plugin.app.metadataCache.lookups.length, 1);
});

test("AC16: the refresh effect, Live Preview flips, and file switches rebuild; selection does not", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const refresh = h.ensureAgentChipsRefresh();
  const state = (live, file) => ({
    field(field) {
      if (field === editorLivePreviewField) return live;
      if (field === editorInfoField) return { file: { path: file } };
      return null;
    },
  });
  const base = { docChanged: false, viewportChanged: false, transactions: [] };
  assert.equal(plugin.agentChipsShouldRebuild({ ...base, selectionSet: true, startState: state(true, "a.md"), state: state(true, "a.md") }), false);
  assert.equal(plugin.agentChipsShouldRebuild({ ...base, transactions: [{ effects: [refresh.of(null)] }] }), true);
  assert.equal(plugin.agentChipsShouldRebuild({ ...base, startState: state(false, "a.md"), state: state(true, "a.md") }), true);
  assert.equal(plugin.agentChipsShouldRebuild({ ...base, startState: state(true, "a.md"), state: state(true, "b.md") }), true);
  assert.equal(plugin.agentChipsShouldRebuild({ ...base, docChanged: true }), true);
});

// --- Widget and host ---------------------------------------------------------

function fakeEl(tag) {
  const attrs = {};
  return {
    tagName: String(tag).toUpperCase(),
    textContent: "",
    setAttribute(name, value) { attrs[name] = String(value); },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
  };
}

test("AC17: the chip host is listener-free, labelled, and carries state and tone", () => {
  const model = modelFor({ ...REVIEW, state: "review_thin", evidence: 0 });
  const host = h.buildAgentChipElement({ createElement: fakeEl }, model);
  assert.equal(host.getAttribute("class"), "bob-agent-chip");
  assert.equal(host.getAttribute("role"), "img");
  assert.equal(host.getAttribute("aria-label"), model.tooltip);
  assert.equal(host.getAttribute("data-tooltip-position"), "top");
  assert.equal(host.getAttribute("data-bob-agent-state"), "review_thin");
  assert.equal(host.getAttribute("data-bob-agent-tone"), "thin");
  assert.equal(host.getAttribute("title"), null);
  assert.equal(host.textContent, "✓ review · no evidence");
  const a = new h.AgentChipWidget(modelFor(RUNNING));
  assert.equal(a.eq(new h.AgentChipWidget(modelFor(RUNNING))), true);
  assert.equal(a.eq(new h.AgentChipWidget(modelFor(RUNNING, new Date(NOW.getTime() + 60000)))), false);
});

// --- Reading view ------------------------------------------------------------

function makeDom() {
  const doc = {};
  const attrsOf = (node) => node._attrs;
  const classesOf = (node) => String(node._attrs.class || "").split(/\s+/).filter(Boolean);
  function attach(parent, child, before) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = before ? parent.childNodes.indexOf(before) : -1;
    if (index === -1) parent.childNodes.push(child);
    else parent.childNodes.splice(index, 0, child);
    child.parentNode = parent;
    return child;
  }
  function textNode(value) {
    const node = {
      nodeType: 3,
      nodeValue: String(value),
      parentNode: null,
      get textContent() { return this.nodeValue; },
      get nextSibling() { return sibling(this, 1); },
      splitText(offset) {
        const rest = textNode(this.nodeValue.slice(offset));
        this.nodeValue = this.nodeValue.slice(0, offset);
        const parent = this.parentNode;
        if (parent) attach(parent, rest, sibling(this, 1));
        return rest;
      },
    };
    return node;
  }
  function sibling(node, step) {
    const parent = node.parentNode;
    if (!parent) return null;
    return parent.childNodes[parent.childNodes.indexOf(node) + step] || null;
  }
  function matches(node, selector) {
    if (node.nodeType !== 1) return false;
    if (selector.startsWith(".")) return classesOf(node).includes(selector.slice(1));
    const tagged = /^([a-z]+)\.([\w-]+)$/.exec(selector);
    if (tagged) return node.tagName === tagged[1].toUpperCase() && classesOf(node).includes(tagged[2]);
    const attr = /^([a-z]+)\[([\w-]+)="([^"]*)"\]$/.exec(selector);
    if (attr) return node.tagName === attr[1].toUpperCase() && attrsOf(node)[attr[2]] === attr[3];
    throw new Error(`unsupported selector ${selector}`);
  }
  function element(tag) {
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      ownerDocument: doc,
      parentNode: null,
      childNodes: [],
      _attrs: {},
      setAttribute(name, value) { this._attrs[name] = String(value); },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null; },
      appendChild(child) { return attach(this, child, null); },
      insertBefore(child, before) { return attach(this, child, before); },
      removeChild(child) {
        this.childNodes = this.childNodes.filter((entry) => entry !== child);
        child.parentNode = null;
        return child;
      },
      get firstChild() { return this.childNodes[0] || null; },
      get nextSibling() { return sibling(this, 1); },
      get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
      set textContent(value) {
        for (const child of this.childNodes) child.parentNode = null;
        this.childNodes = [];
        if (value !== "") attach(this, textNode(value), null);
      },
      querySelectorAll(selector) {
        const found = [];
        const walk = (parent) => {
          for (const child of parent.childNodes) {
            if (matches(child, selector)) found.push(child);
            if (child.nodeType === 1) walk(child);
          }
        };
        walk(this);
        return found;
      },
      querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    };
    return node;
  }
  doc.createElement = element;
  doc.createTextNode = textNode;
  return doc;
}

function readingTask(doc, { status = "/", href = "agents/2026/bob-cli-k3", text = "🤖 bob-cli-k3" } = {}) {
  const root = doc.createElement("div");
  const ul = root.appendChild(doc.createElement("ul"));
  const li = ul.appendChild(doc.createElement("li"));
  li.setAttribute("class", "task-list-item");
  li.setAttribute("data-task", status);
  li.appendChild(doc.createTextNode("Fix images "));
  const anchor = li.appendChild(doc.createElement("a"));
  anchor.setAttribute("class", "internal-link");
  anchor.setAttribute("data-href", href);
  anchor.setAttribute("href", href);
  anchor.appendChild(doc.createTextNode(text));
  li.appendChild(doc.createTextNode(" "));
  return { root, li, anchor };
}

test("AC18: Reading view wraps the robot in the glyph span and adds the chip after the anchor", () => {
  const doc = makeDom();
  const { root, li, anchor } = readingTask(doc);
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": REVIEW });
  plugin.agentChipsReadingViews = new Map();
  const record = { el: root, sourcePath: "work.md", ctx: {} };
  assert.equal(plugin.sweepAgentChipsReadingView(record), true);
  const glyph = anchor.firstChild;
  assert.equal(glyph.getAttribute("class"), "bob-agent-glyph");
  assert.equal(glyph.getAttribute("data-bob-agent-glyph"), "true");
  assert.equal(glyph.textContent, "🤖");
  assert.equal(anchor.textContent, "🤖 bob-cli-k3", "the anchor's text is unchanged");
  const chip = anchor.nextSibling;
  assert.equal(chip.getAttribute("class"), "bob-agent-chip");
  assert.equal(chip.textContent, "✓ review · 3");
  // A second sweep is idempotent.
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(li.querySelectorAll(".bob-agent-chip").length, 1);
  assert.equal(anchor.querySelectorAll("span[data-bob-agent-glyph=\"true\"]").length, 1);
});

test("AC19: Reading view drops the chip on closed owners and when toggled off", () => {
  const doc = makeDom();
  const closed = readingTask(doc, { status: "x" });
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": REVIEW });
  plugin.sweepAgentChipsReadingView({ el: closed.root, sourcePath: "work.md", ctx: {} });
  assert.equal(closed.root.querySelectorAll(".bob-agent-chip").length, 0);
  assert.equal(closed.anchor.querySelectorAll("span[data-bob-agent-glyph=\"true\"]").length, 1);

  const open = readingTask(doc);
  const record = { el: open.root, sourcePath: "work.md", ctx: {} };
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(open.root.querySelectorAll(".bob-agent-chip").length, 1);
  plugin.agentChipsEnabled = false;
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(open.root.querySelectorAll(".bob-agent-chip").length, 0);
});

test("AC38: Reading view shows ◌ stopping on a canceled owner until the note says Dropped", () => {
  const doc = makeDom();
  const { root, anchor } = readingTask(doc, { status: "-" });
  const notes = { [NOTE]: { ...DISPATCH, state: "running" } };
  const plugin = pluginWith(notes);
  const record = { el: root, sourcePath: "work.md", ctx: {} };
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(anchor.nextSibling.textContent, "◌ stopping");
  assert.equal(anchor.nextSibling.getAttribute("data-bob-agent-state"), "stopping");
  const opened = [];
  plugin.openAgentCard = (request) => opened.push(request);
  plugin.openAgentCardFromReading({ path: "agents/2026/bob-cli-k3", stem: "bob-cli-k3", sourcePath: "work.md", canceled: true });
  assert.equal(opened[0].canceled, true, "the card knows without the raw line");

  notes[NOTE] = { ...DISPATCH, state: "dropped", reason: "task canceled" };
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(root.querySelectorAll(".bob-agent-chip").length, 0);

  for (const [status, frontmatter] of [["-", RUNNING], ["x", { ...DISPATCH, state: "running" }], ["-", undefined]]) {
    const silent = readingTask(doc, { status });
    pluginWith({ [NOTE]: frontmatter }).sweepAgentChipsReadingView({ el: silent.root, sourcePath: "work.md", ctx: {} });
    assert.equal(silent.root.querySelectorAll(".bob-agent-chip").length, 0);
  }
});

test("AC39: a row's text that Tasks renders on its own follows the status of the item it joins", () => {
  const doc = makeDom();
  const line = readingTask(doc, { status: null });
  const plugin = pluginWith({ [NOTE]: { ...DISPATCH, state: "running" } });
  const frames = [];
  plugin.taskLinkMarkReadingRequestFrame = (callback) => frames.push(callback);
  const chips = (root) => root.querySelectorAll(".bob-agent-chip").map((chip) => chip.textContent);
  // Tasks hands the bare text to the post-processor before it has a row.
  const span = doc.createElement("span");
  span.isConnected = false;
  span.appendChild(line.anchor);
  plugin.renderAgentChipsIn(span, { sourcePath: "work.md" });
  assert.deepEqual(chips(span), ["● 12m"], "without a row it reads as an open line");
  assert.equal(frames.length, 1);

  const item = doc.createElement("li");
  item.appendChild(span);
  frames.shift()();
  assert.equal(frames.length, 1, "the row has no status yet");
  item.setAttribute("data-task", "x");
  frames.shift()();
  assert.deepEqual(chips(item), [], "a done task shows nothing");
  assert.equal(frames.length, 0, "and nothing keeps polling");
  item.setAttribute("data-task", "-");
  plugin.refreshAgentChipsReadingViews();
  assert.deepEqual(chips(item), ["◌ stopping"]);

  // Text that never joins a row stops asking.
  const loose = doc.createElement("span");
  loose.isConnected = false;
  loose.appendChild(readingTask(doc, { status: null }).anchor);
  plugin.renderAgentChipsIn(loose, { sourcePath: "work.md" });
  let turns = 0;
  while (frames.length > 0 && turns < 100) { frames.shift()(); turns += 1; }
  assert.equal(turns, 3);

  // An embedded note's links do not belong to the task that embeds it.
  const outer = doc.createElement("li");
  outer.setAttribute("data-task", "x");
  const embed = outer.appendChild(doc.createElement("div"));
  embed.setAttribute("class", "internal-embed markdown-embed is-loaded");
  const { root, anchor } = readingTask(doc, { status: " " });
  embed.appendChild(root);
  assert.equal(plugin.agentChipReadingOwnerItem(root), null);
  assert.equal(plugin.agentChipReadingOwnerItem(anchor).getAttribute("data-task"), " ");
});

const LOGGED = Object.freeze({ ...DISPATCH, state: "dropped", logged_at: "2026-12-14T18:44:00-05:00" });
const SETTLED = Object.freeze({ ...LOGGED, log_settled_at: "2026-12-14T18:45:00-05:00" });

test("AC40: an Agent Log link has no live chip, only ◌ stopping until the run is settled", () => {
  const run = `\t\t- *2026-12-14 18:44* — ✓ Done · ${LINK} · Images load`;
  for (const status of ["/", "x", "-"]) {
    const text = `- [${status}] #task Fix images\n\t- 🤖 **AGENT LOG**\n${run}`;
    for (const [note, chips] of [[LOGGED, ["◌ stopping"]], [SETTLED, []], [REVIEW, []], [undefined, []]]) {
      assert.deepEqual(editorChips(pluginWith({ [NOTE]: note }), text), chips, status);
    }
  }
  assert.deepEqual(editorChips(pluginWith({ [NOTE]: SETTLED }), `- [/] #task Fix images\n\t- 🛠️ **WORK LOG**\n${run}`),
    ["⊘ dropped"], "any other list keeps the live chip");
  const model = h.agentLoggedChipModel(factsFor(LOGGED), NOW);
  assert.match(model.tooltip, / · stopping · run logged$/);
  assert.equal(h.agentLoggedChipModel(factsFor(SETTLED), NOW), null);
  assert.equal(h.agentLoggedChipModel(null, NOW), null);
});

test("AC41: Reading view follows the same rule, also without a source section", () => {
  for (const [frontmatter, chips] of [[LOGGED, ["◌ stopping"]], [SETTLED, []], [REVIEW, []]]) {
    for (const status of ["/", "x", "-"]) {
      const doc = makeDom();
      const { root, li, anchor } = readingTask(doc, { status });
      // Task > Agent Log header > entry with the link.
      const nest = (parent) => parent.appendChild(doc.createElement("ul")).appendChild(doc.createElement("li"));
      const header = nest(li);
      header.appendChild(doc.createTextNode("🤖 "));
      header.appendChild(doc.createElement("strong")).appendChild(doc.createTextNode("AGENT LOG"));
      const entry = nest(header);
      entry.appendChild(anchor);
      assert.equal(h.agentLogOwnsItem(entry), true);
      assert.equal(h.agentLogOwnsItem(header), false);
      assert.equal(h.agentLogOwnsItem(li), false);
      pluginWith({ [NOTE]: frontmatter }).sweepAgentChipsReadingView({ el: root, sourcePath: "work.md", ctx: {} });
      assert.deepEqual(root.querySelectorAll(".bob-agent-chip").map((node) => node.textContent), chips, status);
    }
  }
});

test("AC20: Reading view repaints a reused chip host in place", () => {
  const doc = makeDom();
  const { root, anchor } = readingTask(doc);
  const notes = { "agents/2026/bob-cli-k3.md": RUNNING };
  const plugin = pluginWith(notes);
  const record = { el: root, sourcePath: "work.md", ctx: {} };
  plugin.sweepAgentChipsReadingView(record);
  const host = anchor.nextSibling;
  assert.equal(host.textContent, "● 12m");
  notes["agents/2026/bob-cli-k3.md"] = { ...REVIEW, state: "failed" };
  plugin.sweepAgentChipsReadingView(record);
  assert.equal(anchor.nextSibling, host);
  assert.equal(host.textContent, "✕ failed");
  assert.equal(host.getAttribute("data-bob-agent-state"), "failed");
});

test("AC21: only sections with an agent link are remembered for repaint", () => {
  const doc = makeDom();
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": REVIEW });
  plugin.agentChipsReadingViews = new Map();
  const plain = readingTask(doc, { href: "mail/2026/note", text: "✉️ Ada" });
  plugin.renderAgentChipsIn(plain.root, { sourcePath: "work.md" });
  assert.equal(plugin.agentChipsReadingViews.size, 0);
  assert.equal(plain.root.querySelectorAll(".bob-agent-chip").length, 0);
  const agent = readingTask(doc);
  plugin.renderAgentChipsIn(agent.root, { sourcePath: "work.md" });
  assert.equal(plugin.agentChipsReadingViews.size, 1);
});

// --- Toggle, liveness, and listeners -------------------------------------------

test("AC22: toggle-agent-chips flips the gate and Notice", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.agentChipsEnabled = true;
  plugin.applyMarkGateClass = (name, on) => { plugin.gate = [name, on]; };
  plugin.refreshAgentChips = () => { plugin.refreshed = (plugin.refreshed || 0) + 1; };
  TestNotice.messages = [];
  assert.equal(plugin.toggleAgentChips(), false);
  assert.deepEqual(plugin.gate, ["bob-agent-chips", false]);
  assert.equal(plugin.refreshed, 1);
  assert.deepEqual(TestNotice.messages, ["Agent chips and agent marks off"]);
  assert.equal(plugin.toggleAgentChips(), true);
  assert.equal(TestNotice.messages[1], "Agent chips and agent marks on");
});

test("AC23: setup registers the command, extension, post-processor, listeners, and minute tick", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const events = {};
  const ticks = [];
  plugin.app = {
    metadataCache: { on(name, fn) { (events[`meta:${name}`] ||= []).push(fn); return fn; } },
    vault: { on(name, fn) { (events[`vault:${name}`] ||= []).push(fn); return fn; } },
  };
  plugin.applyMarkGateClass = (name, on) => { plugin.gate = [name, on]; };
  plugin.registerMarkGatePopoutSync = () => {};
  plugin.addCommand = (command) => { (plugin.commands ||= []).push(command); };
  plugin.registerEditorExtension = (extension) => { (plugin.extensions ||= []).push(extension); };
  plugin.registerMarkdownPostProcessor = (handler, order) => { (plugin.processors ||= []).push(order); };
  plugin.registerEvent = (event) => event;
  plugin.register = (fn) => { (plugin.cleanups ||= []).push(fn); };
  plugin.subscribeMinuteTick = (name, callback, options) => { ticks.push({ name, callback, options }); };
  plugin.unsubscribeMinuteTick = (name) => { plugin.unsubscribed = name; };
  plugin.setupAgentChips();
  assert.deepEqual(plugin.gate, ["bob-agent-chips", true]);
  assert.deepEqual(plugin.commands.map((command) => [command.id, command.name]), [
    ["toggle-agent-chips", "Toggle agent chips"],
    ["open-agent-card", "Open agent card"],
    ["pair-sase-gateway", "Pair SASE gateway"],
    ["clear-sase-gateway", "Clear SASE gateway pairing"],
  ]);
  assert.equal(typeof plugin.commands[1].editorCheckCallback, "function", "the card opens from the caret line only");
  assert.equal(plugin.extensions.length, 1);
  assert.deepEqual(plugin.processors, [63]);
  assert.deepEqual(Object.keys(events).sort(), ["meta:changed", "meta:resolved", "vault:delete", "vault:rename"]);
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].name, h.AGENT_CHIPS_TICK_NAME);

  // `changed` on unrelated notes never repaints; agent notes do.
  let scheduled = 0;
  plugin.scheduleAgentChipsRefresh = () => { scheduled += 1; };
  events["meta:changed"][0]({ path: "notes/plain.md" });
  assert.equal(scheduled, 0);
  events["meta:changed"][0]({ path: "agents/2026/bob-cli-k3.md" });
  assert.equal(scheduled, 1);
  // `resolved` repaints only while a chip waits for its note's index.
  events["meta:resolved"][0]();
  assert.equal(scheduled, 1);
  plugin.agentChipsAwaitingIndex = true;
  events["meta:resolved"][0]();
  assert.equal(scheduled, 2);
  events["vault:rename"][0]({ path: "notes/x.md" }, "agents/2026/old.md");
  assert.equal(scheduled, 3);

  // The tick is eligible only while a running chip was painted recently.
  const eligible = ticks[0].options.eligible;
  plugin.agentChipsLiveAt = 0;
  assert.equal(eligible(), false);
  plugin.agentChipsLiveAt = Date.now();
  assert.equal(eligible(), true);
  plugin.agentChipsLiveAt = Date.now() - h.AGENT_CHIPS_LIVE_WINDOW_MS - 1000;
  assert.equal(eligible(), false);
  plugin.agentChipsLiveAt = Date.now();
  plugin.agentChipsEnabled = false;
  assert.equal(eligible(), false);

  for (const cleanup of plugin.cleanups) cleanup();
  assert.equal(plugin.unsubscribed, h.AGENT_CHIPS_TICK_NAME);
  assert.deepEqual(plugin.gate, ["bob-agent-chips", false]);
});

test("AC24: a refresh dispatches the effect to every Markdown editor and sweeps Reading views", () => {
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  const dispatched = [];
  const leaf = (id) => ({ view: { editor: { cm: { dispatch(tr) { dispatched.push({ id, tr }); } } } } });
  plugin.app = { workspace: { getLeavesOfType: (type) => (type === "markdown" ? [leaf("a"), leaf("b")] : []) } };
  let swept = 0;
  plugin.refreshAgentChipsReadingViews = () => { swept += 1; };
  plugin.agentChipsAwaitingIndex = true;
  plugin.refreshAgentChips();
  assert.equal(dispatched.length, 2);
  for (const { tr } of dispatched) {
    assert.equal(plugin.agentChipsShouldRebuild({ docChanged: false, viewportChanged: false, transactions: [tr] }), true);
  }
  assert.equal(swept, 1);
  assert.equal(plugin.agentChipsAwaitingIndex, false, "liveness is re-derived by the repaint");
});

// --- Dispatch facts, reasons, and Checking ----------------------------------------

test("AC27: facts read the seven dispatch keys, and a missing one is never damage", () => {
  const facts = factsFor({
    ...DISPATCH,
    state: "review",
    reason: "  needs a   second look ",
    observed_at: "2026-12-14T18:44:00-05:00",
    host_outcome: "Completed",
    host_commits: 2,
    host_artifacts: "1",
  });
  assert.equal(facts.damaged, false);
  assert.equal(facts.origin, "dispatch");
  assert.equal(facts.request, DISPATCH.request);
  assert.equal(facts.bead, "sase-1yx.9");
  assert.equal(facts.reason, "needs a second look");
  assert.equal(facts.observedAt, "2026-12-14T18:44:00-05:00");
  assert.equal(facts.hostOutcome, "completed");
  assert.equal(facts.hostCommits, 2);
  assert.equal(facts.hostArtifacts, 1);
  const bare = factsFor(RUNNING);
  assert.equal(bare.damaged, false, "an epic 1 note has none of the dispatch keys");
  assert.equal(bare.origin, "bind");
  for (const key of ["request", "bead", "reason", "observedAt", "hostOutcome"]) assert.equal(bare[key], "", key);
  assert.equal(bare.hostCommits, null);
  assert.equal(bare.hostArtifacts, null);
  const odd = factsFor({ ...RUNNING, reason: ["x"], observed_at: { at: 1 }, host_commits: -2, host_artifacts: "many" });
  assert.equal(odd.damaged, false, "unreadable dispatch keys are unknown, not damage");
  assert.equal(odd.reason, "");
  assert.equal(odd.observedAt, "");
  assert.equal(odd.hostCommits, null);
  assert.equal(odd.hostArtifacts, null);
  assert.equal(modelFor({ ...RUNNING, host_commits: 4, host_outcome: "completed" }).text, "● 12m", "host facts alone change no chip");
});

test("AC28: held, failed, declined, and dropped show a reason; failed and declined without one are unchanged", () => {
  assert.equal(modelFor({ ...DISPATCH, state: "held", reason: "changed" }).text, "◌ Held · changed");
  assert.equal(modelFor({ ...DISPATCH, state: "held" }).text, "◌ Held");
  const failed = modelFor({ ...DISPATCH, state: "failed", reason: "launch failed", summary: "Stopped early" });
  assert.equal(failed.text, "✕ Failed · launch failed");
  assert.equal(failed.tone, "failed");
  assert.equal(failed.tooltip, "sase-1yx.9 · Failed · launch failed · Stopped early");
  assert.equal(modelFor({ ...DISPATCH, state: "failed" }).text, "✕ failed");
  assert.equal(modelFor({ ...REVIEW, state: "failed" }).text, "✕ failed");
  assert.equal(modelFor({ ...DISPATCH, state: "declined", reason: "out of scope" }).text, "⊘ Declined · out of scope");
  assert.equal(modelFor({ ...REVIEW, state: "declined" }).text, "⊘ declined");
  assert.equal(modelFor({ ...DISPATCH, state: "dropped", reason: "task closed" }).text, "⊘ Dropped · task closed");
  const gated = modelFor({ ...DISPATCH, state: "needs_you", reason: "launch" });
  assert.equal(gated.text, "? Needs you", "Needs you keeps its reason in the tooltip only");
  assert.equal(gated.tooltip, "sase-1yx.9 · Needs you · launch");
  assert.equal(modelFor({ ...DISPATCH, state: "review", evidence: 2, reason: "x" }).text, "✓ review · 2");
  assert.equal(modelFor({ ...DISPATCH, state: "held", reason: "   " }).text, "◌ Held", "a blank reason is no reason");
  const host = h.buildAgentChipElement({ createElement: fakeEl }, failed);
  assert.equal(host.getAttribute("aria-label"), failed.tooltip, "aria-label carries the full reason");
  assert.equal(host.textContent, "✕ Failed · launch failed");
});

test("AC29: chip text stays within six words; the tooltip keeps the whole reason", () => {
  const long = "launch unproven after the second retry window closed";
  const held = modelFor({ ...DISPATCH, state: "held", reason: long });
  assert.equal(held.text, "◌ Held · launch unproven after the…");
  assert.ok(held.tooltip.includes(long));
  const word = "supercalifragilisticexpialidocious-and-more-text-here";
  assert.equal(modelFor({ ...DISPATCH, state: "failed", reason: word }).text, "✕ Failed · supercalifragilisticexpialidoci…");
  assert.equal(h.agentChipReasonText("one two three four five six seven", 5), "one two three four five…");
  assert.equal(h.agentChipReasonText("one two", 5), "one two");
  assert.equal(h.agentChipReasonText("one two", 0), "");
  assert.equal(h.agentChipReasonText("", 5), "");
  const reasons = [long, word, "a b c d e f g h i j", "x".repeat(60), "changed"];
  for (const state of h.AGENT_CHIP_REASON_STATES) {
    for (const reason of reasons) {
      const model = modelFor({ ...DISPATCH, state, reason });
      assert.ok(h.agentChipWordCount(model.text) <= h.AGENT_CHIP_MAX_WORDS, `${state}: ${model.text}`);
      assert.ok(model.text.startsWith(h.AGENT_CHIP_STATES[state].shape + " "), `${state} keeps its shape`);
      assert.ok(model.tooltip.includes(reason), `${state} tooltip keeps the reason`);
    }
  }
  for (const minutes of [26, 125, 27 * 60 + 30]) {
    const model = modelFor({ ...DISPATCH, state: "running", observed_at: OBSERVED(minutes) });
    assert.ok(h.agentChipWordCount(model.text) <= h.AGENT_CHIP_MAX_WORDS, model.text);
  }
  assert.equal(h.agentChipWordCount("◌ Checking · seen 2h 5m ago"), 5);
});

test("AC30: a running note with observed_at shows Running for 25 minutes, then Checking", () => {
  const running = (minutesAgo) => modelFor({ ...DISPATCH, state: "running", observed_at: OBSERVED(minutesAgo) });
  const fresh = running(1);
  assert.equal(fresh.text, "● Running · 12m");
  assert.equal(fresh.tone, "live");
  assert.equal(fresh.checking, false);
  assert.equal(fresh.tooltip, "sase-1yx.9 · Running for 12m · seen 1m ago");
  assert.equal(running(0).text, "● Running · 12m");
  assert.equal(running(10).text, "● Running · 12m", "a heartbeat every 10 minutes keeps it Running");
  assert.equal(running(25).text, "● Running · 12m", "exactly 25 minutes is still within the window");
  const stale = running(26);
  assert.equal(stale.text, "◌ Checking · seen 26m ago");
  assert.equal(stale.tone, "checking");
  assert.equal(stale.checking, true);
  assert.equal(stale.state, "running", "the note state stays running so the minute tick keeps it current");
  assert.equal(stale.tooltip, "sase-1yx.9 · Checking · last seen running 26m ago");
  assert.equal(running(25.05).text, "◌ Checking · seen 25m ago");
  assert.equal(running(125).text, "◌ Checking · seen 2h 5m ago");
  assert.equal(running(-2).text, "● Running · 12m", "small clock skew reads as just seen");
  const future = modelFor({ ...DISPATCH, state: "running", observed_at: OBSERVED(-30) });
  assert.equal(future.text, "◌ Checking", "a far-future observation proves nothing");
  const unreadable = modelFor({ ...DISPATCH, state: "running", observed_at: "soon" });
  assert.equal(unreadable.text, "◌ Checking");
  assert.equal(unreadable.tooltip, "sase-1yx.9 · Checking · last seen time unreadable");
  assert.equal(
    modelFor({ ...DISPATCH, state: "running", state_since: null, observed_at: OBSERVED(1) }).text,
    "● Running",
    "no usable state_since keeps the word, never a wrong time",
  );
  assert.equal(modelFor({ ...DISPATCH, state: "running" }).text, "● 12m", "no observed_at renders as today");
  assert.equal(modelFor({ ...DISPATCH, state: "held", observed_at: OBSERVED(29) }).text, "◌ Held", "observed_at only matters while running");
  assert.equal(h.AGENT_CHIP_CHECKING_AFTER_MS, 25 * 60 * 1000);

  // Live Preview: a Checking chip keeps the minute tick eligible, so it
  // flips from Running and its "seen" time advances without a note edit.
  const plugin = pluginWith({ "agents/2026/bob-cli-k3.md": { ...DISPATCH, state: "running", observed_at: OBSERVED(29) } });
  const decorations = plugin.buildAgentChipDecorations(makeView(TASK));
  assert.equal(decorations.adds[1].value.widget.model.text, "◌ Checking · seen 29m ago");
  assert.ok(plugin.agentChipsLiveAt > 0);
  const host = h.buildAgentChipElement({ createElement: fakeEl }, stale);
  assert.equal(host.getAttribute("data-bob-agent-state"), "running");
  assert.equal(host.getAttribute("data-bob-agent-tone"), "checking");
});

test("AC31: epic 1 notes render byte-identically", () => {
  // Pinned from the build before dispatch states existed.
  const EPIC1 = [
    [RUNNING, "running", "● 12m", "bob-cli-k3 · running for 12m", "live"],
    [RUNNING, "review", "✓ review", "bob-cli-k3 · review", "review"],
    [RUNNING, "review_thin", "✓ review · no evidence", "bob-cli-k3 · review · no evidence", "thin"],
    [RUNNING, "declined", "⊘ declined", "bob-cli-k3 · declined", "settled"],
    [RUNNING, "failed", "✕ failed", "bob-cli-k3 · failed", "failed"],
    [RUNNING, "unknown", "? unknown", "bob-cli-k3 · unknown", "settled"],
    [RUNNING, "accepted", "✓ accepted", "bob-cli-k3 · accepted", "settled"],
    [RUNNING, "dropped", "⊘ dropped", "bob-cli-k3 · dropped", "settled"],
    [REVIEW, "running", "● running", "bob-cli-k3 · running", "live"],
    [REVIEW, "review", "✓ review · 3", "bob-cli-k3 · review · 3 evidence items · Pictures copy into img/", "review"],
    [REVIEW, "review_thin", "✓ review · no evidence", "bob-cli-k3 · review · no evidence · Pictures copy into img/", "thin"],
    [REVIEW, "declined", "⊘ declined", "bob-cli-k3 · declined · Pictures copy into img/", "settled"],
    [REVIEW, "failed", "✕ failed", "bob-cli-k3 · failed · Pictures copy into img/", "failed"],
    [REVIEW, "unknown", "? unknown", "bob-cli-k3 · unknown · Pictures copy into img/", "settled"],
    [REVIEW, "accepted", "✓ accepted", "bob-cli-k3 · accepted · Pictures copy into img/", "settled"],
    [REVIEW, "dropped", "⊘ dropped", "bob-cli-k3 · dropped · Pictures copy into img/", "settled"],
  ];
  for (const [base, state, text, tooltip, tone] of EPIC1) {
    const model = modelFor({ ...base, state });
    assert.equal(model.text, text, `${state} text`);
    assert.equal(model.tooltip, tooltip, `${state} tooltip`);
    assert.equal(model.tone, tone, `${state} tone`);
    assert.equal(model.state, state);
    assert.equal(model.key, [state, text, tooltip].join("\u0000"), `${state} widget key`);
    assert.equal(model.checking, false);
  }
});

// --- Contracts -----------------------------------------------------------------

test("AC25: chips never spawn and optional Agent Card verbs use bobSpawnJson", () => {
  for (const name of [
    "142m-agent-chips.js",
    "142n-agent-card-model.js",
    "271j-plugin-agent-chips.js",
    "271k-plugin-agent-chips-reading.js",
    "271l-plugin-agent-card.js",
  ]) {
    const source = fs.readFileSync(path.join(ROOT, "src", name), "utf8");
    const forbiddenNames = name === "271l-plugin-agent-card.js"
      ? ["child_process", "execFile", "vault.modify", "vault.process", "vault.create"]
      : ["bobSpawn", "child_process", "spawn(", "execFile", "vault.modify", "vault.process", "vault.create"];
    for (const forbidden of forbiddenNames) {
      assert.equal(source.indexOf(forbidden), -1, `${name} must not use ${forbidden}`);
    }
    if (name === "271l-plugin-agent-card.js") {
      assert.match(source, /agentCardActionsEnabled/, "card actions have an off-by-default switch");
      assert.match(source, /bobSpawnJson/, "enabled card actions use the shared Bob boundary");
    }
  }
});

test("AC26: styles.css contract: gate, glyph family, caret reveal, amber, a11y media", () => {
  const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
  assert.ok(css.indexOf("body.bob-agent-chips .bob-agent-chip {") !== -1);
  assert.ok(css.indexOf("body:not(.bob-agent-chips) .bob-agent-chip {") !== -1);
  const property = /--bob-anatomy-glyph-agent: url\("data:image\/svg\+xml,[^"]+"\);/.exec(css);
  assert.ok(property, "the glyph is a mask custom property in the anatomy glyph family");
  assert.match(property[0], /viewBox='0 0 16 16'/);
  assert.match(property[0], /stroke-width='1\.75'/);
  assert.match(property[0], /fill='none'/);
  assert.ok(css.indexOf(".cm-line:not(.cm-active):not(.cm-activeLine) .bob-agent-glyph") !== -1, "the caret line reveals the emoji");
  assert.ok(css.indexOf("mask: var(--bob-anatomy-glyph-agent)") !== -1);
  assert.ok(/\.bob-agent-chip\[data-bob-agent-tone="thin"\] \{[^}]*--text-warning/.test(css), "review_thin is amber");
  const block = css.slice(css.indexOf("/* Agent chips"));
  const end = block.indexOf("/* No-reply pill");
  const section = block.slice(0, end);
  assert.ok(section.indexOf("@media (forced-colors: active)") !== -1);
  assert.ok(section.indexOf("@media (prefers-reduced-motion: reduce)") !== -1);
  assert.equal(/animation:(?!\s*none\b)/.test(section), false, "chips never animate");
  assert.equal(/transition:(?!\s*none\b)/.test(section), false, "chips never transition");
  for (const tone of ["pending", "asks", "checking"]) {
    assert.ok(section.indexOf(`.bob-agent-chip[data-bob-agent-tone="${tone}"] {`) !== -1, `${tone} has a style`);
  }
  assert.match(section, /\[data-bob-agent-tone="checking"\] \{[^}]*outline: 1px dashed/, "Checking is dashed");
  const forced = section.slice(section.indexOf("@media (forced-colors: active)"), section.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(forced, /\[data-bob-agent-tone="checking"\] \{[^}]*outline: 1px dashed CanvasText/, "forced colors keep Checking dashed");
  assert.match(forced, /\[data-bob-agent-tone="pending"\], \[data-bob-agent-tone="asks"\]\) \{[^}]*CanvasText/, "forced colors redraw the dispatch tints");
});

test("AC32: live dispatch progress overrides fresh Running text within the word budget", () => {
  const fresh = modelFor({
    ...DISPATCH,
    state: "running",
    observed_at: OBSERVED(1),
    progress: "Epic · 2/5",
    report_artifact: "file:explicit:plan-7",
  });
  assert.equal(fresh.text, "● Epic · 2/5");
  assert.equal(fresh.tone, "live");
  assert.equal(fresh.checking, false);
  assert.ok(h.agentChipWordCount(fresh.text) <= h.AGENT_CHIP_MAX_WORDS);
  assert.equal(fresh.tooltip, "sase-1yx.9 · Running for 12m · Epic · 2/5 · seen 1m ago");

  const long = modelFor({
    ...DISPATCH,
    state: "running",
    observed_at: OBSERVED(1),
    progress: "Investigating one two three four five six seven eight",
  });
  assert.ok(long.text.startsWith("● "));
  assert.ok(long.text.endsWith("…"));
  assert.ok(h.agentChipWordCount(long.text) <= h.AGENT_CHIP_MAX_WORDS, long.text);
  assert.ok(long.tooltip.includes("Running for 12m"));
  assert.ok(long.tooltip.includes("Investigating one two three four five six seven eight"));

  const stale = modelFor({
    ...DISPATCH,
    state: "running",
    observed_at: OBSERVED(35),
    progress: "Epic · 2/5",
  });
  assert.equal(stale.text, "◌ Checking · seen 35m ago");
  assert.equal(stale.tone, "checking");
  assert.equal(stale.checking, true);
  assert.ok(stale.tooltip.includes("running for 12m"));
  assert.ok(stale.tooltip.includes("Epic · 2/5"));
  assert.ok(stale.tooltip.includes("last seen running 35m ago"));

  const unreadable = modelFor({
    ...DISPATCH,
    state: "running",
    observed_at: "later",
    progress: "Epic · 2/5",
  });
  assert.equal(unreadable.text, "◌ Checking");
  assert.ok(unreadable.tooltip.includes("Epic · 2/5"));

  const facts = factsFor({
    ...DISPATCH,
    progress: "  Epic  ·  2/5  ",
    report_artifact: "file:explicit:report-1",
  });
  assert.equal(facts.progress, "Epic · 2/5");
  assert.equal(facts.reportArtifact, "file:explicit:report-1");
});
