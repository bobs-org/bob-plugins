// Agent-link stripper twin (bob-agent-links-twin-v1) and the task-title
// helpers that call it. bob-cli `strip_agent_links_in`
// (`src/native/agents/links.rs`) is the contract: an agent link names who
// works a task, never what it is, so no derived title reads `🤖 <name>`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: blockId } = require("./block-id-prompt-harness.cjs");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const ledgerHarness = require("./ledger-tools-harness.cjs");

const ledger = ledgerHarness.helpers;
const PLUGINS = path.join(__dirname, "..", "plugins");
const TWIN = "014a-agent-links-twin.js";
const PLUGINS_UNDER_TEST = [
  {
    id: "block-id-prompt",
    readers: ["015-prompt-block-id-naming.js", "030-tasks-and-dependencies.js"],
    exports: "176-agent-links-exports.js",
    helpers: blockId,
  },
  {
    id: "bob-navigation-hotkeys",
    readers: ["015-prompt-block-id-naming.js", "020-config-load-and-tasks.js"],
    exports: "756-agent-links-exports.js",
    helpers: nav,
  },
  {
    id: "bob-ledger-tools",
    readers: ["036-pomodoro-clock.js", "140-dependency-model.js", "160-widgets-and-row.js"],
    exports: "395-agent-links-exports.js",
    helpers: ledger,
  },
  {
    id: "task-status-cycler",
    readers: ["062-pomodoro-clock.js", "085d-successor-relation-merge.js"],
    exports: "218-agent-links-exports.js",
    helpers: cycler,
  },
];
const fragmentPath = (plugin, file) => path.join(PLUGINS, plugin, "src", file);
const manifestOf = (plugin) => JSON.parse(fs.readFileSync(fragmentPath(plugin, "fragments.json"), "utf8"));

const BOUND = "- [ ] #task Fix images [[agents/2026/k3|🤖 k3]] ^fix-images";
const UNBOUND = "- [ ] #task Fix images ^fix-images";
const EMBED = "- [ ] #task Fix images ![[agents/2026/k3]] ^fix-images";
const OTHER = "- [ ] #task Read [[work#^a|the design]] [[agents/2026/k3|🤖 k3]] ^read";
const LEADING = "- [ ] [[agents/2026/k3|🤖 k3]] Fix images";
const ONLY_AGENT = "- [ ] #task [[agents/2026/k3|🤖 k3]]";
const IN_CODE = "- [ ] #task Fix `[[agents/2026/k3]]` now";

test("four source twins, manifests, bundles, and exports stay in sync", () => {
  const canonical = fs.readFileSync(fragmentPath("block-id-prompt", TWIN));
  for (const entry of PLUGINS_UNDER_TEST) {
    const manifest = manifestOf(entry.id);
    const twinAt = manifest.indexOf(TWIN);
    assert.notEqual(twinAt, -1, `${entry.id} lists the agent-link twin`);
    for (const reader of entry.readers) {
      const readerAt = manifest.indexOf(reader);
      assert.notEqual(readerAt, -1, `${entry.id} lists ${reader}`);
      assert.ok(twinAt < readerAt, `${entry.id} loads the twin before ${reader}`);
      assert.match(
        fs.readFileSync(fragmentPath(entry.id, reader), "utf8"),
        /stripAgentLinks\(/,
        `${entry.id} ${reader} calls the stripper`,
      );
    }
    assert.ok(manifest.indexOf(entry.exports) > twinAt, `${entry.id} exports the twin after it is defined`);
    assert.ok(
      fs.readFileSync(fragmentPath(entry.id, TWIN)).equals(canonical),
      `${entry.id} source matches block-id-prompt byte for byte`,
    );
    const source = fs.readFileSync(fragmentPath(entry.id, TWIN), "utf8");
    const bundle = fs.readFileSync(path.join(PLUGINS, entry.id, "main.js"), "utf8");
    assert.match(source, /bob-agent-links-twin-v1/);
    assert.ok(
      bundle.includes(`// ---- src/${TWIN} ----\n${source}`),
      `${entry.id} bundle contains its built twin`,
    );
    assert.equal(typeof entry.helpers.stripAgentLinks, "function", `${entry.id} exports stripAgentLinks`);
  }
  const twinPlugins = fs
    .readdirSync(PLUGINS)
    .filter((id) => fs.existsSync(fragmentPath(id, TWIN)))
    .sort();
  assert.deepEqual(
    twinPlugins,
    PLUGINS_UNDER_TEST.map((entry) => entry.id).sort(),
    "every plugin carrying the twin is under test",
  );
  assert.ok(
    fs
      .readFileSync(fragmentPath("block-id-prompt", "015-prompt-block-id-naming.js"))
      .equals(fs.readFileSync(fragmentPath("bob-navigation-hotkeys", "015-prompt-block-id-naming.js"))),
    "both block-ID naming copies stay byte-identical",
  );
});

test("agent-chip fragments still tokenize the raw line", () => {
  for (const file of ["142m-agent-chips.js", "271j-plugin-agent-chips.js", "271k-plugin-agent-chips-reading.js"]) {
    assert.doesNotMatch(
      fs.readFileSync(fragmentPath("bob-ledger-tools", file), "utf8"),
      /stripAgentLinks/,
      `${file} never strips the links it decorates`,
    );
  }
  const tokens = ledger.agentLinkTokens(BOUND);
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].stem, "k3");
});

// [id, input, folder, expected]. The `rust-*` rows are the bob-cli
// `links.rs` test vectors verbatim.
const STRIP_VECTORS = [
  ["rust-strip-trailing", "Fix images [[agents/2026/k3|🤖 k3]] [due:: 2026-12-20]", undefined, "Fix images [due:: 2026-12-20]"],
  ["rust-strip-folder-leading", "[[bots/2026/k3|🤖 k3]] Fix", "bots", " Fix"],
  ["rust-strip-other-wikilink", "Read [[work#^a|the design]]", undefined, "Read [[work#^a|the design]]"],
  [
    "rust-spans-skip-embed-code-folder",
    "- [/] #task Fix [[agents/2026/k3|🤖 k3]] ![[agents/2026/embed]] `[[agents/2026/code]]` [[agentsx/2026/no]] [[agents/2026/bare]] ^id",
    "agents",
    "- [/] #task Fix ![[agents/2026/embed]] `[[agents/2026/code]]` [[agentsx/2026/no]] ^id",
  ],
  ["only-link", "[[agents/2026/k3|🤖 k3]]", undefined, ""],
  ["two-links", "Fix [[agents/2026/a|🤖 a]] [[agents/2026/b|🤖 b]] now", undefined, "Fix now"],
  ["one-space-only", "Fix  [[agents/2026/k3|🤖 k3]]", undefined, "Fix "],
  ["tab-kept", "Fix\t[[agents/2026/k3|🤖 k3]]", undefined, "Fix\t"],
  ["fragment-and-padded-target", "Fix [[ agents/2026/k3#Log |🤖 k3]]", undefined, "Fix"],
  ["md-suffix", "Fix [[agents/2026/k3.md|🤖 k3]]", undefined, "Fix"],
  ["bare-link", "Fix [[agents/2026/k3]] now", undefined, "Fix now"],
  ["case-sensitive-folder", "Fix [[Agents/2026/k3|🤖 k3]]", undefined, "Fix [[Agents/2026/k3|🤖 k3]]"],
  ["folder-trailing-slash", "Fix [[agents/2026/k3]]", "agents/", "Fix"],
  ["custom-folder-keeps-default", "Fix [[agents/2026/k3|🤖 k3]]", "bots", "Fix [[agents/2026/k3|🤖 k3]]"],
  ["empty-folder-is-default", "Fix [[agents/2026/k3|🤖 k3]]", "", "Fix"],
  ["unclosed", "Fix [[agents/2026/k3", undefined, "Fix [[agents/2026/k3"],
  ["prefix-outside-link", "agents/ notes [[work]]", undefined, "agents/ notes [[work]]"],
  ["no-link", "Fix images", undefined, "Fix images"],
];

for (const entry of PLUGINS_UNDER_TEST) {
  test(`${entry.id} stripAgentLinks matches bob-cli strip_agent_links_in`, () => {
    const strip = entry.helpers.stripAgentLinks;
    for (const [id, input, folder, expected] of STRIP_VECTORS) {
      assert.equal(strip(input, folder), expected, id);
    }
    assert.equal(strip(null), "");
    assert.equal(strip(undefined), "");
    assert.equal(strip(42), "42");
  });
}

for (const [label, helpers] of [["block-id-prompt", blockId], ["bob-navigation-hotkeys", nav]]) {
  test(`${label} cleanTaskDisplayText drops agent links only`, () => {
    const clean = helpers.cleanTaskDisplayText;
    assert.equal(clean(BOUND), "Fix images");
    assert.equal(clean(UNBOUND), "Fix images");
    assert.equal(clean(LEADING), "Fix images");
    assert.equal(clean(ONLY_AGENT), "(untitled task)");
    assert.match(clean(EMBED), /!\[\[agents\/2026\/k3\]\]$/, "an embed stays");
    assert.equal(clean(OTHER), "Read [[work#^a|the design]]");
    assert.equal(clean(IN_CODE), "Fix `[[agents/2026/k3]]` now");
  });

  test(`${label} promptBlockIdCleanHeadline drops agent links only`, () => {
    const headline = helpers.promptBlockIdCleanHeadline;
    assert.equal(headline(BOUND), "Fix images");
    assert.equal(headline(UNBOUND), "Fix images");
    assert.equal(headline(LEADING), "Fix images");
    assert.equal(headline(ONLY_AGENT), "");
    assert.match(headline(EMBED), /!\[\[agents\/2026\/k3\]\]$/, "an embed stays");
    assert.equal(headline(OTHER), "Read [[work#^a|the design]]");
    assert.equal(
      helpers.suggestPromptBlockId("- [ ] #task Fix images [[agents/2026/k3|🤖 k3]]", ""),
      helpers.suggestPromptBlockId("- [ ] #task Fix images", ""),
      "binding an agent never changes the suggested block ID",
    );
    assert.equal(helpers.suggestPromptBlockId("- [ ] #task [[agents/2026/k3|🤖 k3]]", ""), "task");
  });
}

test("block-id-prompt task pickers list clean titles", () => {
  const content = [BOUND, "- [ ] #task Read [[work#^a|the design]] [[agents/2026/k3|🤖 k3]]"].join("\n");
  assert.deepEqual(
    blockId.collectTaskPickerItems(content).map((task) => task.displayText),
    ["Fix images", "Read [[work#^a|the design]]"],
  );
});

test("navigation project-promotion digests ignore agent links", () => {
  const digest = (line) => nav.promotionSuccessorFnv1aHex(nav.cleanTaskDisplayText(line));
  assert.equal(digest(BOUND), digest(UNBOUND));
  assert.notEqual(digest(OTHER), digest(UNBOUND));
});

test("ledger-tools dependencyCleanTaskText drops agent links only", () => {
  const clean = ledger.dependencyCleanTaskText;
  assert.equal(clean("Fix images [[agents/2026/k3|🤖 k3]] #task"), "Fix images");
  assert.equal(clean("Fix images #task"), "Fix images");
  assert.equal(clean("[[agents/2026/k3|🤖 k3]] Fix images"), "Fix images");
  // The stripper leaves an embed; the chip cleaner reduces it as before.
  assert.equal(clean("Fix images ![[agents/2026/k3]]"), "Fix images k3");
  assert.equal(clean("Read [[work#^a|the design]] [[agents/2026/k3|🤖 k3]]"), "Read the design");
  assert.equal(ledger.keepMovingMarkRowTitle(BOUND), "Fix images");
  assert.equal(ledger.keepMovingMarkRowTitle(UNBOUND), "Fix images");
});

test("ledger-tools pomodoroClockTaskLabel drops agent links only", () => {
  const label = ledger.pomodoroClockTaskLabel;
  assert.equal(label(BOUND), "Fix images");
  assert.equal(label(UNBOUND), "Fix images");
  assert.equal(label(LEADING), "Fix images");
  assert.equal(label(EMBED), "Fix images ![[agents/2026/k3]]");
  // The label already drops `[`-led tokens; the agent link adds nothing.
  assert.equal(label("- [ ] #task Read [[work]] [[agents/2026/k3|🤖 k3]] ^read"), label("- [ ] #task Read [[work]] ^read"));
  const lines = [
    "## Tasks",
    "- [ ] #task Walk the dog #off-clock ^walk",
    "",
    "## Pomodoros",
    "- [ ] (**1200-1300**) — LUNCH",
    "  - [[#^walk]]",
    "  - [[bob#^elsewhere]]",
  ];
  const resolver = (link) =>
    link.pathPart === "bob" && link.blockId === "elsewhere"
      ? "- [ ] #task Fix the parser [[agents/2026/k3|🤖 k3]] ^elsewhere"
      : null;
  assert.equal(
    ledger.pomodoroLineupClock(lines, 4, resolver, "LUNCH").notice.message,
    "◌ LUNCH stays on the clock: it also links Fix the parser",
  );
});

test("task-status-cycler pomodoroClockTaskLabel and the mixed notice drop agent links only", async () => {
  const label = cycler.pomodoroClockTaskLabel;
  assert.equal(label(BOUND), "Fix images");
  assert.equal(label(UNBOUND), "Fix images");
  assert.equal(label(LEADING), "Fix images");
  assert.equal(label(EMBED), "Fix images ![[agents/2026/k3]]");
  assert.equal(label("- [ ] #task Read [[work]] [[agents/2026/k3|🤖 k3]] ^read"), label("- [ ] #task Read [[work]] ^read"));
  for (const line of [BOUND, UNBOUND, LEADING, EMBED, OTHER, IN_CODE]) {
    assert.equal(label(line), ledger.pomodoroClockTaskLabel(line), `cycler and ledger-tools labels agree: ${line}`);
  }
  const lines = [
    "- [ ] (**0800-0900** [t:: 60m]) — HOME",
    "  - [[bob#^a]]",
    "  - [[bob#^b]]",
  ];
  const resolver = (map) => async (link) => map[link.blockId] ?? null;
  const mixed = await cycler.planPomodoroCloseClock(lines, 0, "HOME", resolver({
    a: "- [*] #task A #offclock ^a",
    b: "- [*] #task Fix the parser [[agents/2026/k3|🤖 k3]] ^b",
  }));
  assert.equal(mixed.message, "◌ HOME stays on the clock: it also links Fix the parser");
});

test("task-status-cycler successorDisplayText drops agent links only", () => {
  const display = (line, blockId = null) => cycler.successorDisplayText({ rawLine: line, blockId });
  assert.equal(display(BOUND, "fix-images"), "Fix images");
  assert.equal(display(UNBOUND, "fix-images"), "Fix images");
  assert.equal(display(LEADING), "Fix images");
  assert.equal(display(ONLY_AGENT), "");
  assert.match(display(EMBED, "fix-images"), /!\[\[agents\/2026\/k3\]\]$/, "an embed stays");
  assert.equal(display(OTHER, "read"), "Read [[work#^a|the design]]");
  assert.equal(display(IN_CODE), "Fix `[[agents/2026/k3]]` now");
  assert.equal(display("- [ ] #task Fix images [[agents/2026/k3|🤖 k3]] #urgent"), "Fix images #urgent");
  assert.equal(cycler.successorDisplayText({ text: "Fix images [[agents/2026/k3|🤖 k3]]" }), "Fix images");
  assert.equal(cycler.successorDisplayText({ text: "[[agents/2026/k3|🤖 k3]] Fix images" }), "Fix images");
  assert.equal(cycler.successorDisplayText({ text: " Fix  images " }), " Fix  images ", "unbound text is untouched");
  assert.equal(cycler.successorDisplayText({ lineText: BOUND, blockId: "fix-images" }), "Fix images");
});

function freshnessTask(description, originalMarkdown, overrides = {}) {
  return {
    status: { type: "TODO", name: "Todo", symbol: " " },
    tags: ["#task"],
    path: "notes/a.md",
    lineNumber: 2,
    description,
    originalMarkdown,
    isBlocked: () => false,
    ...overrides,
  };
}

function freshnessRow(task) {
  return ledger.freshnessRowFromTask(task, task.lineNumber, {
    list: [task],
    todayDay: 20261008,
    isToday: () => false,
  });
}

test("ledger-tools freshness rows carry a clean text and the raw line", () => {
  const bound = freshnessRow(freshnessTask("Fix images [[agents/2026/k3|🤖 k3]]", BOUND));
  assert.equal(bound.text, "Fix images");
  assert.equal(bound.originalMarkdown, BOUND, "row identity keeps the raw line");
  assert.equal(freshnessRow(freshnessTask("Fix images", UNBOUND)).text, "Fix images");
  assert.equal(freshnessRow(freshnessTask("[[agents/2026/k3|🤖 k3]] Fix images", LEADING)).text, "Fix images");
  assert.equal(freshnessRow(freshnessTask("Fix images ![[agents/2026/k3]]", EMBED)).text, "Fix images ![[agents/2026/k3]]");
  assert.equal(
    freshnessRow(freshnessTask("Read [[work#^a|the design]] [[agents/2026/k3|🤖 k3]]", OTHER)).text,
    "Read [[work#^a|the design]]",
  );
  assert.equal(freshnessRow(freshnessTask(" Fix  images ", UNBOUND)).text, " Fix  images ", "unbound text is untouched");

  const queue = ledgerHarness.freshnessQueue([bound], "2026-10-08", ledgerHarness.defaultFreshnessConfig());
  assert.equal(queue.length, 1);
  assert.equal(queue[0].text, "Fix images");
  assert.equal(queue[0].originalMarkdown, BOUND);

  const pending = BOUND.replace("[ ]", "[/]");
  const walk = ledger.laneWalkQueueFromTasks(
    [
      freshnessTask("Fix images [[agents/2026/k3|🤖 k3]]", pending, {
        status: { type: "IN_PROGRESS", name: "In Progress", symbol: "/" },
      }),
    ],
    new Date(2026, 9, 8),
    () => false,
  );
  assert.deepEqual(
    walk.entries.map((entry) => [entry.lane, entry.text, entry.originalMarkdown]),
    [["pending", "Fix images", pending]],
  );
});
